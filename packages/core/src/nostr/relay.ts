/**
 * A single relay WebSocket connection: NIP-01 EVENT/REQ/CLOSE, NIP-42 AUTH,
 * and NIP-11 relay information document fetches (§11.8, §16.1, §17.3, §19.2).
 */
import { signNostrEvent, type NostrEvent } from "./event.js";
import { checkedOnce } from "./checkedOnce.js";
import { KIND_AUTH } from "./kinds.js";
import { getPublicKeyHex } from "../crypto/secp256k1.js";
import { randomBytes } from "../crypto/random.js";
import { bytesToHex } from "../crypto/encoding.js";
import { isAllowedRelayUrl } from "./relayUrl.js";

export interface NostrFilter {
  ids?: string[];
  authors?: string[];
  kinds?: number[];
  since?: number;
  until?: number;
  limit?: number;
  "#d"?: string[];
  "#e"?: string[];
  [key: string]: string[] | number[] | number | undefined;
}

export interface Nip11Info {
  name?: string;
  max_content_length?: number;
  max_message_length?: number;
  [key: string]: unknown;
}

export interface PublishResult {
  ok: boolean;
  message: string;
}

type WebSocketLike = InstanceType<typeof WebSocket>;

function webSocketCtor(): typeof WebSocket {
  const ctor = (globalThis as { WebSocket?: typeof WebSocket }).WebSocket;
  if (!ctor)
    throw new Error(
      "No global WebSocket implementation is available in this environment.",
    );
  return ctor;
}

export interface RelayConnectionOptions {
  /** If provided, the connection answers NIP-42 AUTH challenges by signing with this identity. */
  authPrivateKey?: Uint8Array;
  connectTimeoutMs?: number;
  /**
   * Ask again, once the relay has taken this connection's sign-in, for everything still open: a relay that gives
   * private messages only to their reader closes the first asking and says so (NIP-42).
   */
  askAgainSignedIn?: boolean;
  /**
   * In place of `authPrivateKey`: no challenge is answered by itself. Asked only once this relay has refused a record
   * for want of a sign-in, with the key that signed it; answers that key, or null for "not signed in to".
   */
  signInAs?: (pubkey: string) => Promise<Uint8Array | null>;
}

/** Hard ceiling on events buffered per query, regardless of the requested
 *  limit -- the local backstop against an adversarial relay spraying events
 *  before EOSE. Far above any legitimate BitLogin query (capsules and lists
 *  are single-digit result sets). */
const MAX_BUFFERED_EVENTS = 1000;

/** How long a relay's challenge, and then its answer to the sign-in, are waited for. */
const SIGN_IN_WAIT_MS = 3000;

/** Frame-size ceiling (UTF-16 code units) applied before JSON.parse. The
 *  largest legitimate BitLogin events (padded capsules, recovery payloads)
 *  sit far below this. */
const MAX_MESSAGE_CHARS = 262_144;

/** How many signature verifications one buffered query will pay for before
 *  writing the relay off as hostile. Scales with the requested limit; the
 *  floor covers replaceable-event churn on tiny queries. */
function verifyBudgetFor(filter: NostrFilter): number {
  const cap = Math.min(filter.limit ?? MAX_BUFFERED_EVENTS, MAX_BUFFERED_EVENTS);
  return Math.max(50, cap * 3);
}

/** Live-subscription protections (BL-25): a bounded already-seen id cache
 *  (replaying one retained valid event must cost one verification and one
 *  delivery, ever) and a fixed-window verification rate budget (a relay
 *  spraying DISTINCT events gets quarantined for the rest of the window
 *  rather than burning CPU). Legitimate NIP-46 traffic -- responses to our
 *  own requests plus the odd auth_url -- sits orders of magnitude below
 *  the budget. */
const LIVE_SEEN_CAP = 2048;
const LIVE_WINDOW_MS = 10_000;
const LIVE_VERIFIES_PER_WINDOW = 100;

function rememberSeen(seenIds: Set<string>, id: string): void {
  if (seenIds.size >= LIVE_SEEN_CAP) {
    // Sets iterate in insertion order; evict the oldest.
    const oldest = seenIds.values().next().value;
    if (oldest !== undefined) seenIds.delete(oldest);
  }
  seenIds.add(id);
}

/**
 * How many connections are opened from here at a time. Brave lets one site hold thirty, across its pages and workers,
 * and refuses the next at once (measured 2026-12-22). A place is free only once the relay has answered the close, so a
 * pool opened right after another was closed counts beside it. Past this many, a connection waits for one to close; it
 * waits only so long, since what holds them may be meant to stay open.
 */
export const CONNECTIONS_MOST = 28;
const ROOM_WAIT_MS = 3000;
const held = new Set<WebSocketLike>();
const waitingForRoom: (() => void)[] = [];
const letGo = (socket: WebSocketLike): void => {
  if (held.delete(socket)) waitingForRoom.shift()?.();
};
const roomSoon = (): Promise<void> =>
  new Promise((resolve) => {
    const go = () => {
      clearTimeout(timer);
      const at = waitingForRoom.indexOf(go);
      if (at >= 0) waitingForRoom.splice(at, 1);
      resolve();
    };
    const timer = setTimeout(go, ROOM_WAIT_MS);
    waitingForRoom.push(go);
  });

/** The connection was refused before it opened: nothing was asked or sent on it, so it may be tried afresh. */
export class RelayRefusedError extends Error {}

const isKeyOf = (key: Uint8Array, pubkey: string): boolean => {
  try {
    return getPublicKeyHex(key) === pubkey;
  } catch {
    return false;
  }
};

export class RelayConnection {
  readonly url: string;
  private ws: WebSocketLike | null = null;
  private connectPromise: Promise<void> | null = null;
  private subs = new Map<
    string,
    {
      events: NostrEvent[];
      /** Ids already buffered, for replay dedup (buffered queries only). */
      seenIds: Set<string>;
      /** Remaining signature verifications this subscription will pay for;
       *  Infinity for live subscriptions (BL-21). */
      verifyBudget: number;
      /** Fixed-window verification rate state for live subscriptions (BL-25). */
      liveWindowStart: number;
      liveVerifies: number;
      filter: NostrFilter;
      onEose: () => void;
      /** Present on live subscriptions (subscribeLive): each verified,
       *  filter-matching event is delivered here instead of buffered. */
      onEvent?: (event: NostrEvent) => void;
    }
  >();
  private pendingPublishes = new Map<string, (result: PublishResult) => void>();
  private readonly authPrivateKey?: Uint8Array;
  private readonly connectTimeoutMs: number;
  private readonly askAgainSignedIn: boolean;
  private readonly signInAs?: (pubkey: string) => Promise<Uint8Array | null>;
  /** The relay's last challenge on this socket, and whose sign-in `signIn` is: with `signInAs` alone. */
  private challenge: string | null = null;
  private asked: { pubkey: string; done: Promise<boolean> } | null = null;
  private authenticated = false;
  /** Settles when the relay has answered the last sign-in sent on this socket. */
  private signIn: Promise<boolean> | null = null;

  constructor(url: string, options: RelayConnectionOptions = {}) {
    if (!isAllowedRelayUrl(url)) {
      throw new Error(
        "Relay URL must use secure WebSockets, except for an explicit loopback development endpoint.",
      );
    }
    this.url = url;
    this.authPrivateKey = options.authPrivateKey;
    this.connectTimeoutMs = options.connectTimeoutMs ?? 8000;
    this.askAgainSignedIn = options.askAgainSignedIn === true;
    this.signInAs = options.signInAs;
  }

  async connect(): Promise<void> {
    if (this.connectPromise) return this.connectPromise;
    if (held.size < CONNECTIONS_MOST) return (this.connectPromise = this.open());
    const waiting: Promise<void> = roomSoon().then(() => {
      if (this.connectPromise !== waiting) throw new Error(`Closed before it connected to relay ${this.url}`);
      return this.open();
    });
    return (this.connectPromise = waiting);
  }

  private open(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const Ctor = webSocketCtor();
      const socket = new Ctor(this.url);
      this.ws = socket;
      held.add(socket);
      const timer = setTimeout(() => {
        reject(new Error(`Timed out connecting to relay ${this.url}`));
      }, this.connectTimeoutMs);

      socket.addEventListener("open", () => {
        clearTimeout(timer);
        // Re-issue REQ for every subscription that predates this (re)connection.
        // A socket that dropped and reopened lost its server-side subscriptions;
        // without this, a live subscription (subscribeLive) would appear open
        // client-side while the relay no longer delivers anything to it.
        for (const [subId, sub] of this.subs) {
          socket.send(JSON.stringify(["REQ", subId, sub.filter]));
        }
        resolve();
      });
      socket.addEventListener("error", () => {
        clearTimeout(timer);
        // Not every engine says "close" after a refusal: the place is free, and the next connect starts afresh.
        if (socket.readyState !== socket.OPEN) {
          letGo(socket);
          if (this.ws === socket) this.connectPromise = null;
        }
        reject(new RelayRefusedError(`WebSocket error connecting to relay ${this.url}`));
      });
      socket.addEventListener("close", () => {
        letGo(socket);
        this.signIn = null;
        this.challenge = null;
        this.asked = null;
        this.connectPromise = null;
      });
      socket.addEventListener("message", (ev: MessageEvent) => {
        this.handleMessage(String(ev.data));
      });
    });
  }

  close(): void {
    this.ws?.close();
    this.ws = null;
    this.connectPromise = null;
    this.subs.clear();
    this.pendingPublishes.clear();
  }

  /** Closed, and waited for until the relay has answered the close, `mostMs` at most: its place is free only then. */
  async closeAndWait(mostMs = 1000): Promise<void> {
    const socket = this.ws;
    const gone =
      socket && socket.readyState !== socket.CLOSED
        ? new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, mostMs);
            socket.addEventListener("close", () => (clearTimeout(timer), resolve()));
          })
        : null;
    this.close();
    await gone;
  }

  private send(payload: unknown): void {
    if (!this.ws) throw new Error("Not connected to relay.");
    this.ws.send(JSON.stringify(payload));
  }

  private handleMessage(raw: string): void {
    // Size ceiling BEFORE parsing: an adversarial relay must not buy a large
    // JSON.parse (let alone verification) with an oversized frame (BL-21).
    // Generously above the largest legitimate BitLogin event; relays
    // themselves commonly cap frames well below this.
    if (raw.length > MAX_MESSAGE_CHARS) return;
    let msg: unknown;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!Array.isArray(msg) || typeof msg[0] !== "string") return;
    const [type, ...rest] = msg as [string, ...unknown[]];

    if (type === "EVENT") {
      const [subId, event] = rest;
      if (typeof subId !== "string") return;
      const sub = this.subs.get(subId);
      if (!sub) return;
      // Relays are untrusted and are not entitled to define the result set.
      // Verify both the event and the full requested NIP-01 filter centrally;
      // callers may still re-check security-sensitive identity constraints.
      // Every CHEAP check runs before Schnorr verification, so replayed or
      // over-limit spam cannot buy signature checks (BL-21, BL-25).
      const claimedId = (event as { id?: unknown } | null | undefined)?.id;
      if (typeof claimedId !== "string" || sub.seenIds.has(claimedId)) return;
      if (sub.onEvent) {
        // Live subscription: bounded dedup plus a rate-limited verification
        // window (BL-25). Exceeding the window quarantines further delivery
        // from this relay until it rolls over.
        const now = Date.now();
        if (now - sub.liveWindowStart >= LIVE_WINDOW_MS) {
          sub.liveWindowStart = now;
          sub.liveVerifies = 0;
        }
        if (sub.liveVerifies >= LIVE_VERIFIES_PER_WINDOW) return;
        sub.liveVerifies++;
        const live = checkedOnce.check(event);
        if (!live || !matchesNostrFilter(live, sub.filter)) return;
        rememberSeen(sub.seenIds, live.id);
        sub.onEvent(live);
        return;
      }
      // Buffered query: replayed copies of an accepted id cost one Set
      // lookup; events past capacity cost nothing; and a hostile relay
      // spraying distinct invalid events runs out of verification budget
      // rather than our CPU.
      const cap = Math.min(sub.filter.limit ?? MAX_BUFFERED_EVENTS, MAX_BUFFERED_EVENTS);
      if (sub.events.length >= cap) return;
      if (sub.verifyBudget <= 0) return;
      sub.verifyBudget--;
      // Each id's signature is checked once in this page, and the copy that passed is what is kept (checkedOnce.ts).
      const found = checkedOnce.check(event);
      if (!found || !matchesNostrFilter(found, sub.filter)) return;
      sub.seenIds.add(found.id);
      sub.events.push(found);
      return;
    }
    if (type === "EOSE") {
      const [subId] = rest as [string];
      if (typeof subId !== "string") return;
      this.subs.get(subId)?.onEose();
      return;
    }
    if (type === "OK") {
      const [eventId, ok, message] = rest as [string, boolean, string];
      if (
        typeof eventId !== "string" ||
        typeof ok !== "boolean" ||
        (message !== undefined && typeof message !== "string")
      ) {
        return;
      }
      const resolver = this.pendingPublishes.get(eventId);
      resolver?.({ ok, message: message ?? "" });
      this.pendingPublishes.delete(eventId);
      return;
    }
    if (type === "AUTH") {
      const [challenge] = rest as [string];
      if (typeof challenge !== "string") return;
      this.challenge = challenge;
      if (this.authPrivateKey) this.respondToAuthChallenge(challenge, this.authPrivateKey);
      return;
    }
  }

  private respondToAuthChallenge(challenge: string, key: Uint8Array): void {
    const pubkey = getPublicKeyHex(key);
    const event = signNostrEvent(
      {
        pubkey,
        created_at: Math.floor(Date.now() / 1000),
        kind: KIND_AUTH,
        tags: [
          ["relay", this.url],
          ["challenge", challenge],
        ],
        content: "",
      },
      key,
    );
    this.authenticated = true;
    this.signIn = new Promise((resolve) => {
      const timer = setTimeout(() => (this.pendingPublishes.delete(event.id), resolve(false)), SIGN_IN_WAIT_MS);
      this.pendingPublishes.set(event.id, ({ ok }) => {
        clearTimeout(timer);
        if (ok && this.askAgainSignedIn) for (const [subId, sub] of this.subs) this.send(["REQ", subId, sub.filter]);
        resolve(ok);
      });
    });
    this.send(["AUTH", event]);
  }

  isAuthenticated(): boolean {
    return this.authenticated;
  }

  /**
   * Send a record. A relay that asks for a sign-in first, as BitRelay does for the room it keeps for login records, is
   * signed in to as the record's own key, where that is this connection's, and sent the same record once more. Once
   * only: a second refusal is its answer. Never signed in as any other key.
   */
  async publish(event: NostrEvent, timeoutMs = 8000): Promise<PublishResult> {
    const said = await this.sendOnce(event, timeoutMs);
    if (said.ok || !said.message.startsWith("auth-required:")) return said;
    if (this.signInAs) return (await this.signInFor(event.pubkey)) ? this.sendOnce(event, timeoutMs) : said;
    if (!this.authPrivateKey || getPublicKeyHex(this.authPrivateKey) !== event.pubkey) return said;
    // The challenge may come with the refusal, or just behind it.
    for (let waited = 0; !this.signIn && waited < SIGN_IN_WAIT_MS; waited += 50) await new Promise((resolve) => setTimeout(resolve, 50));
    return (await this.signIn) ? this.sendOnce(event, timeoutMs) : said;
  }

  /** Signed in as `pubkey` on this socket, by `signInAs`: once for every record waiting on it, afresh after a failure. */
  private signInFor(pubkey: string): Promise<boolean> {
    if (this.asked?.pubkey === pubkey) return this.asked.done;
    const socket = this.ws;
    const mine = { pubkey, done: Promise.resolve(false) };
    mine.done = (async () => {
      const key = await this.signInAs!(pubkey);
      for (let waited = 0; !this.challenge && waited < SIGN_IN_WAIT_MS; waited += 50) await new Promise((resolve) => setTimeout(resolve, 50));
      // The session may have gone meanwhile, and its key been wiped with it: then it isn't that key any more.
      if (!key || !this.challenge || this.ws !== socket || !isKeyOf(key, pubkey)) return false;
      this.respondToAuthChallenge(this.challenge, key);
      return (await this.signIn) === true;
    })()
      .catch(() => false)
      .then((ok) => {
        if (!ok && this.asked === mine) this.asked = null;
        return ok;
      });
    this.asked = mine;
    return mine.done;
  }

  private async sendOnce(event: NostrEvent, timeoutMs: number): Promise<PublishResult> {
    await this.connect();
    return new Promise<PublishResult>((resolve) => {
      const timer = setTimeout(() => {
        this.pendingPublishes.delete(event.id);
        resolve({ ok: false, message: "timeout: no OK received from relay" });
      }, timeoutMs);
      this.pendingPublishes.set(event.id, (result) => {
        clearTimeout(timer);
        resolve(result);
      });
      this.send(["EVENT", event]);
    });
  }

  /**
   * Opens a subscription that stays live past EOSE: every verified,
   * filter-matching event is delivered to `onEvent` as it arrives, until the
   * returned handle is closed. Survives socket drops -- connect() re-issues
   * REQ for all open subscriptions on reopen -- though events published while
   * the socket was down are only seen if the relay replays them on the new REQ.
   */
  async subscribeLive(
    filter: NostrFilter,
    onEvent: (event: NostrEvent) => void,
  ): Promise<{ close: () => void }> {
    await this.connect();
    const subId = bytesToHex(randomBytes(8));
    this.subs.set(subId, {
      events: [],
      seenIds: new Set(),
      verifyBudget: Number.POSITIVE_INFINITY,
      liveWindowStart: Date.now(),
      liveVerifies: 0,
      filter,
      onEose: () => {},
      onEvent
    });
    this.send(["REQ", subId, filter]);
    return {
      close: () => {
        if (!this.subs.delete(subId)) return;
        try {
          this.send(["CLOSE", subId]);
        } catch {
          // Socket already gone; the relay-side subscription died with it.
        }
      },
    };
  }

  async queryOnce(
    filter: NostrFilter,
    timeoutMs = 8000,
  ): Promise<NostrEvent[]> {
    await this.connect();
    // Subscription ids are public wire identifiers scoped to one socket, not
    // secrets — collision is the only failure mode. Drawn from the CSPRNG
    // regardless, so `Math.random` stays banned package-wide (.semgrep.yml)
    // with no standing exception to reason about at review time.
    const subId = bytesToHex(randomBytes(8));

    return new Promise<NostrEvent[]>((resolve, reject) => {
      const events: NostrEvent[] = [];
      const settle = (fail?: Error) => {
        clearTimeout(timer);
        this.subs.delete(subId);
        try {
          this.send(["CLOSE", subId]);
        } catch {
          // The socket died mid-query. The relay-side subscription died with
          // it; what matters is settling the promise below REGARDLESS -- an
          // unreliable relay must not strand a query (and with it everything
          // queued behind the worker's serial queue) until reload.
        }
        if (fail) reject(fail);
        else resolve(events);
      };
      // A relay that opened a socket and then said NOTHING for the whole
      // window has not answered, and must not be counted toward quorum:
      // quorumMet was measuring reachability, not participation, which made
      // every "not enough relays answered" guard -- login, recovery,
      // rotation, and the registration collision check -- near-vacuous
      // against a set of connectable-but-silent relays. Only EOSE is an
      // answer; the timeout is a failure.
      const timer = setTimeout(
        () =>
          settle(
            new Error(
              "relay did not answer the subscription before the timeout",
            ),
          ),
        timeoutMs,
      );
      this.subs.set(subId, {
        events,
        seenIds: new Set(),
        verifyBudget: verifyBudgetFor(filter),
        liveWindowStart: 0,
        liveVerifies: 0,
        filter,
        onEose: () => settle()
      });
      this.send(["REQ", subId, filter]);
    });
  }
}

/** Applies every NIP-01 subscription filter dimension supported by the client. */
export function matchesNostrFilter(
  event: NostrEvent,
  filter: NostrFilter,
): boolean {
  if (filter.ids && !filter.ids.some((prefix) => event.id.startsWith(prefix)))
    return false;
  if (
    filter.authors &&
    !filter.authors.some((prefix) => event.pubkey.startsWith(prefix))
  )
    return false;
  if (filter.kinds && !filter.kinds.includes(event.kind)) return false;
  if (filter.since !== undefined && event.created_at < filter.since)
    return false;
  if (filter.until !== undefined && event.created_at > filter.until)
    return false;

  for (const [key, values] of Object.entries(filter)) {
    if (!key.startsWith("#") || !Array.isArray(values)) continue;
    const tagName = key.slice(1);
    const tagValues = values as unknown[];
    if (
      !event.tags.some(
        (tag) =>
          tag[0] === tagName &&
          tagValues.some((value) => value === (tag[1] ?? "")),
      )
    )
      return false;
  }
  return true;
}

function toHttpUrl(relayUrl: string): string {
  return relayUrl.replace(/^ws/u, "http");
}

/** Fetches and validates a relay's NIP-11 document, used to check size limits before selecting a vault relay (§11.8, §19.2). */
export async function fetchRelayInfo(
  relayUrl: string,
  timeoutMs = 5000,
): Promise<Nip11Info | null> {
  if (!isAllowedRelayUrl(relayUrl)) return null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const response = await fetch(toHttpUrl(relayUrl), {
      headers: { Accept: "application/nostr+json" },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!response.ok) return null;
    return (await response.json()) as Nip11Info;
  } catch {
    return null;
  }
}

/** Checks that a relay's advertised NIP-11 limits can carry the largest BitLogin capsule event (§11.8). */
export function relaySupportsCapsuleSize(
  info: Nip11Info | null,
  requiredBytes: number,
): boolean {
  if (!info) return true; // no NIP-11 document: cannot rule it out, caller may still choose to accept
  const contentOk =
    info.max_content_length === undefined ||
    info.max_content_length >= requiredBytes;
  const messageOk =
    info.max_message_length === undefined ||
    info.max_message_length >= requiredBytes;
  return contentOk && messageOk;
}
