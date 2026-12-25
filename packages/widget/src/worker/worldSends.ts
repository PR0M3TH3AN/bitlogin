/**
 * A world's records for its visitor, sent to BitRelay signed in as them (docs/bitrelay-enroll.md, "A world's saves").
 *
 * BitRelay counts the room a person claimed only on a connection signed in as them, and a world's never is. So the
 * world hands over a record this frame signed for it a moment ago, and it is sent from here. The world is never given
 * the sign-in, and hears only how it went. "ok" is BitRelay's own word for this record, and nothing else is.
 *
 * Some room is left for BitLogin's own records: the last of the storage, and a fifth of the day's.
 */
import { RelayConnection, KIND_DELETION_REQUEST, type NostrEvent } from "@bitlogin/core/nostr";

export const NOT_SENT = ["offline", "limited", "unclaimed", "not-ours", "full"] as const;
export type RelaySent = { ok: true } | { ok: false; said?: string; why?: (typeof NOT_SENT)[number] };

/** Storage no world's record may use up. */
export const LEAVE_BYTES = 1_000_000;
/** Of the day's records, the part worlds' may use. */
export const DAY_SHARE = 0.8;
/** The same record is asked for this often at most. */
export const SAME_MOST = 3;
/** BitRelay's count is read again after this long, and before any no that rests on it. */
const COUNT_FRESH_MS = 60_000;
const SEND_MS = 4000;
const CONNECT_MS = 3000;
/** A connection that fails or drops is opened afresh this often for one record. */
const OPEN_MOST = 3;
const SLOW_MS = 1000;
/** Closed when nothing was sent for this long. */
const IDLE_MS = 30_000;
const SAID_MOST = 160;
const REMEMBERED = 500;

/** Never sent this way: a sealed private message, and live kinds, a relay's sign-in among them. */
export const neverSent = (kind: number): boolean => kind === 1059 || (kind >= 20_000 && kind < 30_000);

const plain = (said: string): string => said.replace(/\p{C}+/gu, " ").trim().slice(0, SAID_MOST);
/** Whether `event` is still the one at its address, by what relays hold there and the person's deletions. */
export function stillStands(event: NostrEvent, there: readonly NostrEvent[], deletions: readonly NostrEvent[]): boolean {
  const d = event.tags.find((t) => t[0] === "d")?.[1] ?? "";
  const address = `${event.kind}:${event.pubkey}:${d}`;
  const mine = (e: NostrEvent) => e.pubkey === event.pubkey;
  const newer = there.some((e) => mine(e) && e.kind === event.kind && (e.tags.find((t) => t[0] === "d")?.[1] ?? "") === d && (e.created_at > event.created_at || (e.created_at === event.created_at && e.id < event.id)));
  const deleted = deletions.some((e) => mine(e) && e.kind === KIND_DELETION_REQUEST && e.tags.some((t) => (t[0] === "e" && t[1] === event.id) || (t[0] === "a" && t[1] === address && e.created_at >= event.created_at)));
  return !newer && !deleted;
}
export const bytesOf = (event: NostrEvent): number => new TextEncoder().encode(JSON.stringify(event)).length;

interface Count {
  at: number;
  /** Storage left, and worlds' records left today. */
  bytes: number;
  today: number;
}
/** What BitRelay's count (`/v1/me/usage`) leaves for worlds. Null where it can't be read. */
export function readCount(usage: unknown, at: number): Count | "unclaimed" | null {
  const u = (usage && typeof usage === "object" ? usage : {}) as { account?: { enrolled?: unknown }; paid?: { plan?: unknown }; live?: { bytes?: unknown; limitBytes?: unknown }; daily?: { events?: unknown; limit?: unknown } };
  if (u.account?.enrolled !== true && !u.paid?.plan) return u.account?.enrolled === false ? "unclaimed" : null;
  const [used, most, events, limit] = [u.live?.bytes, u.live?.limitBytes, u.daily?.events, u.daily?.limit];
  if (typeof used !== "number" || typeof most !== "number" || typeof events !== "number" || typeof limit !== "number") return null;
  return { at, bytes: most - used, today: Math.floor(limit * DAY_SHARE) - events };
}

export interface WorldSendsDeps {
  url: string;
  /** The person's key, where BitRelay may be signed in to for a record signed by `pubkey` (bitRelayRoom.ts). */
  signInAs: (pubkey: string) => Promise<Uint8Array | null>;
  usage: () => Promise<unknown>;
  /** The size of what BitRelay holds at this record's address: 0 for nothing, null where it didn't say. */
  there: (event: NostrEvent) => Promise<number | null>;
  /** Whether a save signed earlier is still the newest at its address, and not deleted, on the person's relays. Null: not known. */
  stands: (event: NostrEvent) => Promise<boolean | null>;
}

export class WorldSends {
  private line: Promise<unknown> = Promise.resolve();
  private connection: RelayConnection | null = null;
  private idle: ReturnType<typeof setTimeout> | null = null;
  private count: Count | null = null;
  private asked = new Map<string, { times: number; full: boolean }>();
  /** Raised as the session goes: what waits for the one before is not sent. */
  private round = 0;

  constructor(private readonly deps: WorldSendsDeps) {}

  /** The session is gone. */
  clear(): void {
    this.round++;
    this.close();
    this.count = null;
    this.asked.clear();
  }

  /** One after another, in the order asked. `earlier`: a world's own save from before its page was loaded. */
  send(event: NostrEvent, earlier = false): Promise<RelaySent> {
    const round = this.round;
    const mine = this.line.then(() => this.turn(event, round, earlier)).catch((): RelaySent => ({ ok: false, why: "offline" }));
    this.line = mine;
    return mine;
  }

  private async turn(event: NostrEvent, round: number, earlier: boolean): Promise<RelaySent> {
    const gone = () => this.round !== round;
    const offline: RelaySent = { ok: false, why: "offline" };
    if (gone()) return offline;
    const had = this.asked.get(event.id) ?? { times: 0, full: false };
    if (had.times >= SAME_MOST) return { ok: false, why: "limited" };
    had.times++;
    this.asked.set(event.id, had);
    if (this.asked.size > REMEMBERED) this.asked.delete(this.asked.keys().next().value!);
    if (!(await this.deps.signInAs(event.pubkey)) || gone()) return offline;

    if (earlier) {
      const stands = await this.deps.stands(event).catch(() => null);
      if (gone() || stands === null) return offline;
      if (!stands) return { ok: false, why: "not-ours" };
    }

    // A deletion takes no room, and has a count of its own there.
    const counts = event.kind !== KIND_DELETION_REQUEST;
    const bytes = bytesOf(event);
    let adds = counts ? bytes : 0;
    if (counts) {
      let count = this.count && !had.full && Date.now() - this.count.at < COUNT_FRESH_MS ? this.count : null;
      let fresh = !count;
      for (;;) {
        if (!count) {
          const read = readCount(await this.deps.usage().catch(() => null), Date.now());
          if (gone() || read === null) return offline;
          if (read === "unclaimed") return { ok: false, why: "unclaimed" };
          this.count = count = read;
        }
        let no: "limited" | "full" | null = count.today <= 0 ? "limited" : null;
        if (!no && count.bytes - bytes < LEAVE_BYTES) {
          // One that replaces another and doesn't grow always goes.
          const old = await this.deps.there(event).catch(() => null);
          if (gone() || old === null) return offline;
          adds = bytes - old;
          if (adds > 0 && count.bytes - adds < LEAVE_BYTES) no = "full";
        }
        if (!no) break;
        if (fresh) {
          had.full = no === "full";
          return { ok: false, why: no };
        }
        // What was worked out since the last reading may be too little: a no rests on BitRelay's own count.
        fresh = true;
        count = null;
      }
    }

    const said = await this.give(event, gone);
    if (!said) return offline;
    if (said.ok) {
      had.full = false;
      if (counts && this.count) (this.count.bytes -= adds), this.count.today--;
      return { ok: true };
    }
    const words = plain(said.message);
    // Still not signed in there: the world hears no more than that it wasn't sent.
    if (words.startsWith("auth-required:")) return offline;
    // Only the person's own room is "full": the relay itself can be too, and making room wouldn't help there.
    if (/^restricted: your .*\bfull\b/iu.test(words)) {
      this.count = null;
      had.full = true;
      return { ok: false, said: words, why: "full" };
    }
    if (/^(?:rate-limited|restricted):.*\btoday\b/iu.test(words)) return { ok: false, said: words, why: "limited" };
    if (/^restricted: the relay is full\b/iu.test(words)) return { ok: false, said: words, why: "offline" };
    return { ok: false, said: words };
  }

  /** BitRelay's answer to one record; null where none came. A dropped connection is opened again and it is sent again. */
  private async give(event: NostrEvent, gone: () => boolean): Promise<{ ok: boolean; message: string } | null> {
    let slowed = false;
    for (let opened = 1; ; ) {
      if (gone()) return null;
      const said = await this.open().publish(event, SEND_MS).catch(() => null);
      if (gone()) return null;
      if (!said || (!said.ok && said.message.startsWith("timeout:"))) {
        this.close();
        if (opened++ >= OPEN_MOST) return null;
        continue;
      }
      if (!said.ok && !slowed && said.message.startsWith("rate-limited: slow down")) {
        slowed = true;
        await new Promise((resolve) => setTimeout(resolve, SLOW_MS));
        continue;
      }
      this.rest();
      return said.ok || said.message.startsWith("duplicate:") ? { ok: true, message: "" } : said;
    }
  }

  private open(): RelayConnection {
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
    return (this.connection ??= new RelayConnection(this.deps.url, { connectTimeoutMs: CONNECT_MS, signInAs: this.deps.signInAs }));
  }
  private rest(): void {
    if (this.idle) clearTimeout(this.idle);
    this.idle = setTimeout(() => this.close(), IDLE_MS);
  }
  private close(): void {
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
    this.connection?.close();
    this.connection = null;
  }
}
