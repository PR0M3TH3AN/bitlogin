/**
 * Your sessions relay (docs/sessions-relay.md): one relay on the person's own network, set on BitLogin's own account
 * page, that a world served from that relay's own address may sign in to as them (NIP-42) and exchange its threads'
 * private messages on (NIP-17), with their Claude Code sessions. Nothing here widens what any other page may ask.
 *
 * The pure parts, and the setting kept with the account. The worker holds the key; the frame checks the site.
 */
import { computeEventId, countAcknowledgements, verifyNostrEvent, type NostrEvent, type NostrFilter, type RelayPublishOutcome } from "@bitlogin/core/nostr";
import type { KeyValueStore } from "@bitlogin/core/storage";
import type { MessageKey } from "../embedded/messages.js";

export const RELAY_AUTH_KIND = 22242;
export const SESSIONS_RELAY_KIND = 30078;
export const SESSIONS_RELAY_D = "bitlogin-sessions-relay";
const MESSAGE_KIND = 14;
const SEAL_KIND = 13;
const WRAP_KIND = 1059;
const HEX64 = /^[0-9a-f]{64}$/u;

export const SESSIONS_LIMITS = {
  /** The most characters in one message either way: a session's replies can be long. */
  chars: 64_000,
  /** A wrap handed over to be opened is not read past this many characters (the relay closes past 256 KB). */
  wrapChars: 262_144,
  /** A challenge's length, at most. */
  challengeChars: 256
} as const;
/** Sign-ins: a connection each, and a few again after a drop. */
export const SESSIONS_AUTH_LIMITS = { burst: 10, perMs: 60_000, hourly: 60 } as const;
/** Messages sent: the pace of a person talking. */
export const SESSIONS_SEND_LIMITS = { burst: 20, perMs: 60_000, hourly: 120 } as const;
/** Messages opened: a first look reads every thread. */
export const SESSIONS_OPEN_LIMITS = { burst: 600, perMs: 60_000, hourly: 12_000 } as const;

/** Whether a host is on the person's own network: this machine, a private IPv4 address, or a local name. */
function ownNetwork(host: string): boolean {
  if (host === "localhost" || host.endsWith(".localhost") || host === "[::1]") return true;
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)*\.(local|lan|home\.arpa)$/u.test(host)) return true;
  const parts = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/u.exec(host)?.slice(1).map(Number);
  if (!parts || parts.some((n) => n > 255)) return false;
  const [a, b] = parts as [number, number, number, number];
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

/**
 * A sessions relay's address in its one form, or "" where it can't be one: `wss://`, a host on the person's own
 * network, no user or password, no query, no fragment; scheme and host in lower case, the default port dropped, no
 * trailing `/`. Two addresses are the same relay only when their forms are equal.
 */
export function cleanSessionsRelay(url: unknown): string {
  if (typeof url !== "string" || url.length > 300) return "";
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return "";
  }
  if (u.protocol !== "wss:" || u.username || u.password || u.search || u.hash || url.includes("?") || url.includes("#")) return "";
  const host = u.hostname.toLowerCase();
  if (!ownNetwork(host)) return "";
  const path = u.pathname.replace(/\/+$/u, "");
  return `wss://${host}${u.port ? `:${u.port}` : ""}${path}`;
}

/** The only site that may use the relay: https, the relay's own host and port. "" for an address that isn't one. */
export function sessionsRelaySite(relay: unknown): string {
  const clean = cleanSessionsRelay(relay);
  if (!clean) return "";
  const u = new URL(clean);
  return `https://${u.hostname}${u.port ? `:${u.port}` : ""}`;
}

/** A relay's challenge as it may be signed: 1 to 256 printable characters. "" otherwise. */
export function cleanChallenge(challenge: unknown): string {
  if (typeof challenge !== "string" || challenge.length < 1 || challenge.length > SESSIONS_LIMITS.challengeChars) return "";
  return /^[\x21-\x7e]+$/u.test(challenge) ? challenge : "";
}

/**
 * The sign-in to the relay held, built whole here: kind 22242, exactly its `relay` and `challenge` tags, no words, the
 * signer's own time. Null where the asked relay isn't the one held, or the challenge isn't one.
 */
export function buildRelayAuth(held: string, ask: { relay: unknown; challenge: unknown }, nowSeconds: number): { kind: number; created_at: number; tags: string[][]; content: string } | null {
  const relay = cleanSessionsRelay(held);
  const challenge = cleanChallenge(ask.challenge);
  if (!relay || !challenge || cleanSessionsRelay(ask.relay) !== relay) return null;
  return { kind: RELAY_AUTH_KIND, created_at: Math.floor(nowSeconds), tags: [["relay", relay], ["challenge", challenge]], content: "" };
}

/** A message of the threads, as written (never signed). */
export interface SessionsMessage {
  id: string;
  kind: number;
  pubkey: string;
  created_at: number;
  tags: string[][];
  content: string;
}

/** Whether a message is a session's announcement of itself (nswp-agents `docs/sessions-thread-format.md`). */
export const isAnnouncement = (m: { tags: string[][] }): boolean => m.tags.some((t) => t[0] === "nswp-session" && t[1] === "start");

/**
 * The sessions this frame has heard announce themselves, for the visit. A key is one only once its own announcement,
 * sealed by it, was opened here. Messages go only to these, and only these and the person's own copies are read.
 */
export class KnownSessions {
  private readonly keys = new Set<string>();
  has(key: string): boolean {
    return this.keys.has(key);
  }
  add(key: string): void {
    if (this.keys.size < 200) this.keys.add(key);
  }
  clear(): void {
    this.keys.clear();
  }
}

/**
 * A message to a session, written and sealed twice (to it, and to the writer to read back), as NIP-17 asks. Its words
 * as given, up to 64,000 characters; its tags only `p` and, where it answers one, `e`. Null where `to` isn't a session
 * heard, or there are no words.
 */
export function sealToSession(key: MessageKey, known: KnownSessions, o: { to: unknown; text: unknown; replyTo?: unknown; nowSeconds: number }): { message: SessionsMessage; seals: [NostrEvent, NostrEvent] } | null {
  const from = key.getPublicKey();
  if (typeof o.to !== "string" || !HEX64.test(o.to) || o.to === from || !known.has(o.to)) return null;
  if (typeof o.text !== "string" || o.text.trim() === "" || o.text.length > SESSIONS_LIMITS.chars) return null;
  if (o.replyTo !== undefined && (typeof o.replyTo !== "string" || !HEX64.test(o.replyTo))) return null;
  const tags = [["p", o.to], ...(typeof o.replyTo === "string" ? [["e", o.replyTo, "", "reply"]] : [])];
  const written = { kind: MESSAGE_KIND, pubkey: from, created_at: Math.floor(o.nowSeconds), tags, content: o.text };
  const message = { ...written, id: computeEventId(written) };
  const inside = JSON.stringify(message);
  // A seal has no tags, so nothing on it says who it is for.
  const seal = (reader: string) => key.signEvent({ kind: SEAL_KIND, created_at: Math.floor(o.nowSeconds), tags: [], content: key.nip44Encrypt(reader, inside) });
  return { message, seals: [seal(o.to), seal(from)] };
}

/** Why a wrap wasn't opened: not one at all, or one that isn't of the threads (and so stays unread). */
export type OpenRefusal = "not-a-wrap" | "not-sessions";

/**
 * Open a wrap for the person, and give its message back only where it is of the threads: from a session heard, or a
 * session's announcement (which makes its writer one), or the person's own copy of a message to a session heard.
 * Anything else, such as a friend's message, is not given back: the page learns only that it isn't one.
 */
export function openFromSession(key: MessageKey, known: KnownSessions, wrap: unknown): { message: SessionsMessage } | { refused: OpenRefusal } {
  const me = key.getPublicKey();
  if (!wrap || typeof wrap !== "object") return { refused: "not-a-wrap" };
  const w = wrap as { kind?: unknown; content?: unknown; tags?: unknown };
  if (w.kind !== WRAP_KIND || typeof w.content !== "string" || w.content.length > SESSIONS_LIMITS.wrapChars || !Array.isArray(w.tags) || w.tags.length > 20) return { refused: "not-a-wrap" };
  if (!verifyNostrEvent(wrap) || !wrap.tags.some((t) => t[0] === "p" && t[1] === me)) return { refused: "not-a-wrap" };
  let seal: unknown;
  let inside: unknown;
  try {
    seal = JSON.parse(key.nip44Decrypt(wrap.pubkey, wrap.content));
    if (!verifyNostrEvent(seal) || seal.kind !== SEAL_KIND || seal.tags.length !== 0) return { refused: "not-a-wrap" };
    inside = JSON.parse(key.nip44Decrypt(seal.pubkey, seal.content));
  } catch {
    return { refused: "not-a-wrap" };
  }
  const m = inside as { kind?: unknown; pubkey?: unknown; created_at?: unknown; tags?: unknown; content?: unknown };
  // A message that says it is from one key, sealed by another, is somebody passing themselves off.
  if (!m || typeof m !== "object" || m.kind !== MESSAGE_KIND || m.pubkey !== (seal as NostrEvent).pubkey || typeof m.pubkey !== "string") return { refused: "not-a-wrap" };
  if (typeof m.content !== "string" || m.content.length > SESSIONS_LIMITS.chars || typeof m.created_at !== "number" || !Number.isInteger(m.created_at) || !Array.isArray(m.tags) || m.tags.length > 50) return { refused: "not-a-wrap" };
  if (!m.tags.every((t): t is string[] => Array.isArray(t) && t.length <= 8 && t.every((item) => typeof item === "string" && item.length <= 1000))) return { refused: "not-a-wrap" };
  const message: SessionsMessage = { kind: MESSAGE_KIND, pubkey: m.pubkey, created_at: m.created_at, tags: m.tags, content: m.content, id: "" };
  message.id = computeEventId({ kind: message.kind, pubkey: message.pubkey, created_at: message.created_at, tags: message.tags, content: message.content });
  const to = m.tags.filter((t) => t[0] === "p").map((t) => t[1]);
  if (m.pubkey === me) {
    // The person's own copy: only of a message to a session heard.
    return to.length > 0 && to.every((k) => typeof k === "string" && known.has(k)) ? { message } : { refused: "not-sessions" };
  }
  if (!to.includes(me)) return { refused: "not-a-wrap" };
  if (known.has(m.pubkey)) return { message };
  if (isAnnouncement(message)) {
    known.add(m.pubkey);
    return { message };
  }
  return { refused: "not-sessions" };
}

// ---- The setting, kept with the account

export interface SessionsRelaySetting {
  /** The relay, in its one form; "" where none was set. */
  relay: string;
  on: boolean;
  /** When it was set, in seconds: the newest wins. */
  at: number;
}

export interface SessionsRelayRelays {
  queryQuorum(filter: NostrFilter, timeoutMs?: number): Promise<{ outcomes: { events: NostrEvent[] }[]; respondedCount: number }>;
  publishAll(event: NostrEvent, timeoutMs?: number): Promise<RelayPublishOutcome[]>;
  relayUrls: string[];
}

type Deps = { signer: MessageKey; store: KeyValueStore; relays: SessionsRelayRelays; now?: number };
const LOCAL = "bitlogin:sessions-relay:v1:";
const OFF: SessionsRelaySetting = { relay: "", on: false, at: 0 };

function readBody(body: unknown, at: number): SessionsRelaySetting | null {
  if (!body || typeof body !== "object") return null;
  const b = body as { relay?: unknown; on?: unknown; at?: unknown };
  const relay = b.relay === "" ? "" : cleanSessionsRelay(b.relay);
  if (b.relay !== "" && !relay) return null;
  return { relay, on: b.on === true && relay !== "", at: typeof b.at === "number" && Number.isFinite(b.at) ? b.at : at };
}

async function readLocal({ signer, store }: Deps): Promise<SessionsRelaySetting | null> {
  const me = signer.getPublicKey();
  try {
    const sealed = await store.get(LOCAL + me);
    return sealed ? readBody(JSON.parse(signer.nip44Decrypt(me, sealed)), 0) : null;
  } catch {
    return null;
  }
}
const writeLocal = ({ signer, store }: Deps, s: SessionsRelaySetting): Promise<void> => store.set(LOCAL + signer.getPublicKey(), signer.nip44Encrypt(signer.getPublicKey(), JSON.stringify(s)));

/**
 * The setting: the newer of what this browser holds and what relays hold. Off where neither has one, or none can be
 * read. A frame reads it when a page first asks, and again before each sign-in.
 */
export async function loadSessionsRelay(deps: Deps): Promise<SessionsRelaySetting> {
  const { signer, relays } = deps;
  const me = signer.getPublicKey();
  let local = await readLocal(deps);
  const found = await relays.queryQuorum({ kinds: [SESSIONS_RELAY_KIND], authors: [me], "#d": [SESSIONS_RELAY_D], limit: 2 }, 3000).catch(() => null);
  const newest = found?.outcomes
    .flatMap((o) => o.events)
    .filter((e) => e.kind === SESSIONS_RELAY_KIND && e.pubkey === me && e.tags.some((t) => t[0] === "d" && t[1] === SESSIONS_RELAY_D) && verifyNostrEvent(e))
    .sort((a, b) => b.created_at - a.created_at)[0];
  if (newest) {
    let theirs: SessionsRelaySetting | null = null;
    try {
      theirs = readBody(JSON.parse(signer.nip44Decrypt(me, newest.content)), newest.created_at);
    } catch {
      theirs = null;
    }
    if (theirs && (!local || theirs.at > local.at)) {
      local = theirs;
      await writeLocal(deps, local).catch(() => {});
    }
  }
  return local ?? OFF;
}

/** Set the relay, or turn it off (`relay` ""), on BitLogin's own page: this browser at once, then the relays. */
export async function saveSessionsRelay(deps: Deps, input: { relay?: unknown; on?: unknown }): Promise<SessionsRelaySetting & { saved: boolean }> {
  const was = await readLocal(deps);
  const at = Math.max(deps.now ?? Date.now() / 1000, (was?.at ?? 0) + 1);
  let next: SessionsRelaySetting;
  if (input.on === false) next = { relay: was?.relay ?? "", on: false, at };
  else {
    const relay = cleanSessionsRelay(input.relay);
    if (!relay) throw new Error("BitLogin keeps this to a wss:// relay on your own network.");
    next = { relay, on: true, at };
  }
  await writeLocal(deps, next);
  const { signer, relays } = deps;
  const me = signer.getPublicKey();
  const record = signer.signEvent({ kind: SESSIONS_RELAY_KIND, created_at: Math.floor(at), tags: [["d", SESSIONS_RELAY_D]], content: signer.nip44Encrypt(me, JSON.stringify({ v: 1, ...next })) });
  const saved = countAcknowledgements(await relays.publishAll(record, 5000).catch(() => [])) >= Math.min(2, relays.relayUrls.length);
  return { ...next, saved };
}
