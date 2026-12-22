/**
 * The relays that keep a person's account (the owner, 2026-12-22): which they stopped using, which they added, and
 * what this browser has seen each do. "Stop using" changes only where the account's copies are SENT. Every shipped
 * relay is still asked when an account is looked for, since a new device can't know this before it has found it, and
 * the marker that ends an old password still goes everywhere (core's changePassword.ts).
 */
import { RESTING_VAULT_RELAYS, UNCOUNTED_VAULT_RELAYS, countAcknowledgements, isAllowedRelayUrl, verifyNostrEvent, type NostrEvent, type NostrFilter, type RelayPublishOutcome } from "@bitlogin/core/nostr";
import type { RebroadcastResult, ReplicaHealthResult } from "@bitlogin/core/account";
import type { KeyValueStore } from "@bitlogin/core/storage";
import type { MessageKey } from "../embedded/messages.js";

export const RELAY_CHOICES_KIND = 30078;
export const RELAY_CHOICES_D = "bitlogin-relays";
/** At most this many of a person's own, and this many stopped. */
export const RELAYS_ADDED_MOST = 6;
const STOPPED_MOST = 60;
const LEFT_MOST = 12;
/** Fewer good copies than this, not counting BitRelay's, and none may be stopped. */
export const GOOD_FEWEST = 4;

export interface RelayChoices {
  stopped: string[];
  added: string[];
  /** Their own that they stopped using: sent nothing but the end of an old password, whose copy may still be there. */
  left: string[];
  /** When it was set, in seconds: the newest wins. 0 where nothing was chosen. */
  at: number;
}
const NONE: RelayChoices = { stopped: [], added: [], left: [], at: 0 };

/** A relay's address in one form, or "" where it can't be one: `wss://` (or this machine, for tests), no query. */
export function cleanRelayUrl(url: unknown): string {
  if (typeof url !== "string" || url.length > 200) return "";
  const typed = url.trim();
  const full = /^[a-z][a-z0-9+.-]*:\/\//iu.test(typed) ? typed : `wss://${typed}`;
  if (/[\s?#]/u.test(typed) || !isAllowedRelayUrl(full)) return "";
  const u = new URL(full);
  return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/u, "")}`;
}

const cleanList = (value: unknown, most: number): string[] =>
  Array.isArray(value) ? [...new Set(value.map(cleanRelayUrl).filter(Boolean))].slice(0, most) : [];

function readBody(body: unknown): RelayChoices | null {
  if (!body || typeof body !== "object") return null;
  const b = body as { stopped?: unknown; added?: unknown; left?: unknown; at?: unknown };
  if (typeof b.at !== "number" || !Number.isFinite(b.at)) return null;
  return { stopped: cleanList(b.stopped, STOPPED_MOST), added: cleanList(b.added, RELAYS_ADDED_MOST), left: cleanList(b.left, LEFT_MOST), at: b.at };
}

export interface ChoiceRelays {
  queryQuorum(filter: NostrFilter, timeoutMs?: number): Promise<{ outcomes: { events: NostrEvent[] }[]; respondedCount: number }>;
  publishAll(event: NostrEvent, timeoutMs?: number): Promise<RelayPublishOutcome[]>;
  relayUrls: string[];
}
type Kept = { signer: MessageKey; store: KeyValueStore };
type Deps = Kept & { relays: ChoiceRelays; now?: number };

const LOCAL = "bitlogin:relays:v1:";
const NOTES = "bitlogin:relays-seen:v1:";

async function readSealed({ signer, store }: Kept, name: string): Promise<unknown> {
  const me = signer.getPublicKey();
  try {
    const sealed = await store.get(name + me);
    return sealed ? JSON.parse(signer.nip44Decrypt(me, sealed)) : null;
  } catch {
    return null;
  }
}
const writeSealed = ({ signer, store }: Kept, name: string, value: unknown): Promise<void> =>
  store.set(name + signer.getPublicKey(), signer.nip44Encrypt(signer.getPublicKey(), JSON.stringify(value)));

/** The choices: the newer of what this browser holds and what relays hold. `sure` where a relay answered. */
export async function loadRelayChoices(deps: Deps): Promise<RelayChoices & { sure: boolean }> {
  const { signer, relays } = deps;
  const me = signer.getPublicKey();
  let choices = readBody(await readSealed(deps, LOCAL));
  const found = await relays.queryQuorum({ kinds: [RELAY_CHOICES_KIND], authors: [me], "#d": [RELAY_CHOICES_D], limit: 2 }, 3000).catch(() => null);
  const newest = found?.outcomes
    .flatMap((o) => o.events)
    .filter((e) => e.kind === RELAY_CHOICES_KIND && e.pubkey === me && e.tags.some((t) => t[0] === "d" && t[1] === RELAY_CHOICES_D) && verifyNostrEvent(e))
    .sort((a, b) => b.created_at - a.created_at)[0];
  if (newest) {
    let theirs: RelayChoices | null = null;
    try {
      theirs = readBody(JSON.parse(signer.nip44Decrypt(me, newest.content)));
    } catch {
      theirs = null;
    }
    if (theirs && theirs.at > (choices?.at ?? 0)) {
      choices = theirs;
      await writeSealed(deps, LOCAL, choices).catch(() => {});
    }
  }
  return { ...(choices ?? NONE), sure: (found?.respondedCount ?? 0) > 0 };
}

export interface RelayChange {
  stop?: string[];
  use?: string[];
  add?: string[];
}

/** One change made to what is there now, read first: a choice made on another device isn't undone by this one. */
export async function changeRelayChoices(deps: Deps, change: RelayChange): Promise<RelayChoices> {
  const { sure, ...was } = await loadRelayChoices(deps);
  if (!sure) throw new Error("No relay answered, so your choice couldn't be kept. Nothing was changed. Try again in a moment.");
  const use = cleanList([...(change.use ?? []), ...(change.add ?? [])], STOPPED_MOST);
  const stop = cleanList(change.stop, STOPPED_MOST);
  const added = [...new Set([...was.added, ...cleanList(change.add, RELAYS_ADDED_MOST)])];
  if (added.length > RELAYS_ADDED_MOST) throw new Error(`You can add ${RELAYS_ADDED_MOST} relays of your own. Stop using one of them first.`);
  const at = Math.max(Math.floor(deps.now ?? Date.now() / 1000), Math.floor(was.at) + 1);
  const next: RelayChoices = {
    // One of their own that is stopped isn't asked any more, and is remembered only to end an old password there.
    stopped: [...new Set([...was.stopped, ...stop.filter((url) => !added.includes(url))])].filter((url) => !use.includes(url)).slice(-STOPPED_MOST),
    added: added.filter((url) => !stop.includes(url)),
    left: [...new Set([...was.left, ...added.filter((url) => stop.includes(url))])].filter((url) => !added.includes(url) || stop.includes(url)).slice(-LEFT_MOST),
    at
  };
  const { signer, relays } = deps;
  const me = signer.getPublicKey();
  const record = signer.signEvent({ kind: RELAY_CHOICES_KIND, created_at: at, tags: [["d", RELAY_CHOICES_D]], content: signer.nip44Encrypt(me, JSON.stringify(next)) });
  const took = countAcknowledgements(await relays.publishAll(record, 5000).catch(() => []));
  if (took === 0) throw new Error("No relay kept your choice. Nothing was changed. Try again in a moment.");
  await writeSealed(deps, LOCAL, next);
  return next;
}

/** The relays an account's copies are looked for on, for its own page: the shipped ones and the person's own, less the stopped. */
export const relaysUsed = (shipped: readonly string[], choices: RelayChoices): string[] => {
  const used = [...new Set([...shipped, ...choices.added])].filter((url) => !choices.stopped.includes(url));
  return used.length > 0 ? used : [...shipped];
};
/** Of these relays, the person's own: those not shipped. A new device doesn't look there, so each is one more copy. */
export const ownRelays = (shipped: readonly string[], urls: readonly string[]): string[] => {
  const plain = (url: string): string => cleanRelayUrl(url) || url;
  const ours = new Set(shipped.map(plain));
  return urls.filter((url) => !ours.has(plain(url)));
};
/** What a password change and a re-send leave out. */
export const notWrittenTo = (choices: RelayChoices): string[] => [...new Set([...choices.stopped, ...RESTING_VAULT_RELAYS])];

// ---- What this browser has seen each relay do

export interface RelayNote {
  /** The days, one entry each, on which it didn't answer, since it last did. */
  silent: string[];
  /** When it last answered, in seconds. */
  answered?: number;
  /** When it last said it took both copies, until a later look has found whether it kept them. */
  took?: number;
  /** How many times it said yes and no longer had a copy later. */
  lost: number;
  /** Its words, where it refuses by its own rules. */
  refused?: string;
}
export type RelayNotes = Record<string, RelayNote>;
const dayOf = (now: number): string => new Date(now * 1000).toISOString().slice(0, 10);
/** Asked sooner than this after a re-send, a relay may only not have it ready yet. */
const LATER_S = 600;

export async function loadRelayNotes(kept: Kept): Promise<RelayNotes> {
  const read = await readSealed(kept, NOTES);
  if (!read || typeof read !== "object" || Array.isArray(read)) return {};
  return Object.fromEntries(
    Object.entries(read as Record<string, Partial<RelayNote> | null>)
      .filter(([, note]) => note && typeof note === "object" && Array.isArray(note.silent))
      .slice(0, 60)
      .map(([url, note]) => [url, { ...note, silent: note!.silent!.map(String).slice(-5), lost: Number(note!.lost) || 0 }])
  );
}
export const saveRelayNotes = (kept: Kept, notes: RelayNotes): Promise<void> => writeSealed(kept, NOTES, notes);

/** After a look. One in which no relay answered says something of this device's connection, and nothing of any relay. */
export function noteLook(notes: RelayNotes, look: ReplicaHealthResult, now: number): RelayNotes {
  if (look.relays.every((r) => r.credential === "unreachable" && r.recovery === "unreachable")) return notes;
  const next = { ...notes };
  for (const { relayUrl, credential, recovery } of look.relays) {
    const note: RelayNote = { ...(next[relayUrl] ?? { silent: [], lost: 0 }) };
    if (credential === "unreachable" && recovery === "unreachable") note.silent = [...new Set([...note.silent, dayOf(now)])].slice(-5);
    else {
      note.silent = [];
      note.answered = Math.floor(now);
      if (note.took !== undefined && now - note.took >= LATER_S && credential !== "unreachable" && recovery !== "unreachable") {
        if (credential === "missing" || recovery === "missing") note.lost++;
        delete note.took;
      }
    }
    next[relayUrl] = note;
  }
  return next;
}

/** A refusal that is the relay's rule, and will be the same tomorrow; not "too fast", or a fault of its own. */
const byItsRules = (message: string): boolean => /^(blocked|restricted|pow|auth-required)\b/iu.test(message.trim()) || /\b(paid|payment|whitelist|web of trust)\b/iu.test(message);

/** After a re-send. BitRelay's "not today" is a full room, not a rule. */
export function noteSent(notes: RelayNotes, sent: RebroadcastResult, now: number): RelayNotes {
  const next = { ...notes };
  for (const { relayUrl, credential, recovery } of sent.relays) {
    const note: RelayNote = { ...(next[relayUrl] ?? { silent: [], lost: 0 }) };
    const no = [credential, recovery].find((reply) => !reply.ok && byItsRules(reply.message));
    if (credential.ok && recovery.ok) {
      note.took = Math.floor(now);
      delete note.refused;
    } else if (no && !UNCOUNTED_VAULT_RELAYS.includes(relayUrl)) note.refused = no.message.slice(0, 200);
    next[relayUrl] = note;
  }
  return next;
}

export type RelayAdvice = { why: "silent"; since?: number; days?: number } | { why: "loses" } | { why: "refuses"; said: string };
/** The first day the resting relays were looked at and didn't connect. */
const RESTING_SINCE = Date.UTC(2026, 10, 18, 12) / 1000;

/** Whether to advise a person to stop using a relay. Never from one bad look. */
export function adviceFor(relayUrl: string, note: RelayNote | undefined): RelayAdvice | null {
  if (RESTING_VAULT_RELAYS.includes(relayUrl) && !note?.answered) return { why: "silent", since: RESTING_SINCE };
  if (!note) return null;
  if (note.silent.length >= 3) return { why: "silent", days: note.silent.length, ...(note.answered ? { since: note.answered } : {}) };
  if (note.lost >= 2) return { why: "loses" };
  if (note.refused) return { why: "refuses", said: note.refused };
  return null;
}

/** How many relays hold both copies, not counting BitRelay's, nor any of `without`: what "good" is measured by. */
export const goodCopies = (look: ReplicaHealthResult, without: readonly string[] = []): number =>
  look.relays.filter((r) => r.credential === "current" && r.recovery === "current" && !UNCOUNTED_VAULT_RELAYS.includes(r.relayUrl) && !without.includes(r.relayUrl)).length;

/** Why these may not be stopped, or "" where they may. `own`: the person's own relays. */
export function whyNotStop(look: ReplicaHealthResult, stop: readonly string[], own: readonly string[]): string {
  // One of their own was never counted on.
  if (stop.every((url) => own.includes(url))) return "";
  return goodCopies(look, [...stop, ...own]) < GOOD_FEWEST ? "Then fewer than four of BitLogin's own relays would keep your account, and a new device looks only there. Send your account to more of them first." : "";
}

/** How many of the shipped relays a short public list names. */
const LISTED_FEW = 4;
/**
 * The public list made short: every relay the person or another app put there stays, as it is; of the ones BitLogin
 * put there, only a few that keep things, BitRelay first. Null where it would change nothing, or fewer than two of
 * ours are known to be good: then there is nothing better to offer.
 */
export function shortRelayList(now: string[][], good: readonly string[], shipped: readonly string[]): string[][] | null {
  const listed = now.filter((t) => t[0] === "r" && typeof t[1] === "string");
  const ours = new Set(shipped.map(cleanRelayUrl));
  const theirs = listed.filter((t) => !ours.has(cleanRelayUrl(t[1])));
  const few = shipped.filter((url, i) => good.includes(url) && shipped.indexOf(url) === i).slice(0, LISTED_FEW);
  /** One of ours as it is listed now, with how it is marked ("read", "write"). */
  const asListed = (url: string): string[] => listed.find((t) => cleanRelayUrl(t[1]) === cleanRelayUrl(url)) ?? ["r", url];
  if (few.length < 2 || listed.length - theirs.length <= few.length) return null;
  return [...few.map(asListed), ...theirs];
}

/** What a tried relay did, in words, or "" where it passed. */
export function trialWords(sent: { ok: boolean; message: string } | null, readBack: boolean): string {
  if (!sent) return "That relay didn't answer. Nothing was changed.";
  if (!sent.ok) return /^timeout/u.test(sent.message) ? "That relay didn't answer. Nothing was changed." : `That relay won't take an account's copies${sent.message ? `: “${sent.message.replace(/[\p{C}\s]+/gu, " ").trim().slice(0, 140)}”` : ""}. Nothing was changed.`;
  return readBack ? "" : "That relay takes records, but doesn't keep them. Nothing was changed.";
}
