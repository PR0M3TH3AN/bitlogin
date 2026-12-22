/**
 * Your relays (docs/relays.md; the owner, 2026-12-22): what the page says of an account's copies. The answer first,
 * then the relays in three groups by what a person can do about each. Pure, so the words and the thresholds are
 * tested without a page. Everything a relay says is untrusted: cleaned here, escaped by the caller.
 */
import type { RebroadcastResult, RelayReplicaHealth, ReplicaHealthResult } from "@bitlogin/core/account";
import type { RelayAdvice, RelaysLook } from "./worker/protocol.js";
import { cleanRelayText } from "./replicaHealth.js";

const BITRELAY = "wss://relay.bitblocks.network";
const isBitRelay = (url: string): boolean => url === BITRELAY;
/** Both copies on this many relays, besides BitRelay, is safe. */
const SAFE_COPIES = 4;
const THIN_COPIES = 2;

export const relayName = (url: string): string => (isBitRelay(url) ? "BitRelay" : url.replace(/^wss?:\/\//u, ""));

export interface RelaysAnswer {
  level: "safe" | "thin" | "danger" | "gone" | "stale" | "unknown";
  headline: string;
  detail: string;
}
const relays = (n: number): string => (n === 1 ? "1 relay keeps" : `${n} relays keep`);

/** How many relays hold the copy that fewest hold: with either one gone, one way in is gone. */
const weakest = (look: ReplicaHealthResult, counted: (r: RelayReplicaHealth) => boolean = () => true): number =>
  Math.min(...(["credential", "recovery"] as const).map((copy) => look.relays.filter((r) => counted(r) && r[copy] === "current").length));

/** `added`: the person's own relays. A new device doesn't look there, so like BitRelay's each is one more copy. */
export function relaysAnswer(look: ReplicaHealthResult & { added?: readonly string[] }): RelaysAnswer {
  if (look.relays.every((r) => r.credential === "unreachable" && r.recovery === "unreachable"))
    return { level: "unknown", headline: "No relay answered.", detail: "That says nothing about your account. Check your connection, then try again." };
  if (look.credentialCurrentCount === 0 && look.relays.some((r) => r.credential === "newer"))
    return { level: "stale", headline: "This device is out of date.", detail: "Your password was probably changed on another device. Log out here, and sign in with the new one." };
  const isOwn = (r: RelayReplicaHealth): boolean => (look.added ?? []).includes(r.relayUrl);
  const all = weakest(look);
  if (weakest(look, (r) => !isOwn(r)) === 0) {
    // Where a new device looks, one of the copies is nowhere.
    const asked = look.relays.filter((r) => !isOwn(r));
    const answered = asked.filter((r) => r.credential !== "unreachable" && r.recovery !== "unreachable").length;
    if (answered < Math.ceil(asked.length / 2)) return { level: "unknown", headline: "Too few relays answered.", detail: "It isn't known yet whether your account is kept. Check your connection, then try again." };
    const headline = "Your account needs sending again.";
    if (all > 0) return { level: "gone", headline, detail: "Only relays of your own have every copy, and a new device doesn't look there. Send it to the others now." };
    const there = (copy: "credential" | "recovery"): boolean => asked.some((r) => r[copy] === "current");
    const lost = there("credential") ? "your recovery phrase" : there("recovery") ? "your password" : "your password or your recovery phrase";
    return { level: "gone", headline, detail: `No relay that answered has every copy, so a new device can't find your account with ${lost}. This device still has it. Send it now.` };
  }
  const counted = weakest(look, (r) => !isBitRelay(r.relayUrl) && !isOwn(r));
  if (counted >= SAFE_COPIES) return { level: "safe", headline: "Your account is safe.", detail: `${relays(all)} a copy.` };
  // The extra ones, named: they are in the number, and don't make it safe.
  const holds = (r: RelayReplicaHealth): boolean => r.credential === "current" && r.recovery === "current";
  const bitrelay = look.relays.some((r) => isBitRelay(r.relayUrl) && holds(r));
  const own = look.relays.filter((r) => isOwn(r) && holds(r)).length;
  const extras = [...(bitrelay ? ["BitRelay"] : []), ...(own > 0 ? [`${own} of your own`] : [])];
  const among = all > counted && extras.length > 0 ? `, ${extras.join(" and ")} among them` : "";
  const besides = extras.length > 1 ? "those" : own > 0 ? "your own" : "BitRelay";
  if (counted >= THIN_COPIES) return { level: "thin", headline: "Kept, but thinly.", detail: `${relays(all)} a copy${among}. ${SAFE_COPIES} or more besides ${besides} is safe.` };
  return { level: "danger", headline: "Too few relays keep your account.", detail: `Only ${relays(all)} a copy${among}. Send it to more of them now.` };
}

export interface RelayRow {
  url: string;
  name: string;
  /** One line, in plain words. */
  says: string;
  /** Advised to stop using it. */
  advised: boolean;
  /** What a developer would ask: shown only once the row is opened. */
  technical: string[];
}

const dayWords = (seconds: number): string => new Date(seconds * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });

function adviceWords(advice: RelayAdvice): string {
  const suggest = "We suggest you stop using it.";
  if (advice.why === "loses") return `Took it twice, but didn't keep it. ${suggest}`;
  if (advice.why === "refuses") return `Won't take your account. ${suggest}`;
  return `${advice.since ? `Hasn't answered since ${dayWords(advice.since)}` : `Didn't answer on ${advice.days ?? 3} different days`}. ${suggest}`;
}

/** A relay's own no, not a connection that failed. */
const refused = (reply: { ok: boolean; message: string }): boolean => !reply.ok && !/^(timeout|no reply|held back|WebSocket|Timed out|Not )/u.test(reply.message);

function rowWords(r: RelayReplicaHealth, sent: RebroadcastResult["relays"][number] | undefined, notKept: number): string {
  if (r.credential === "unreachable" && r.recovery === "unreachable") return "Didn't answer just now.";
  const lacks = (["credential", "recovery"] as const).filter((copy) => r[copy] !== "current");
  if (lacks.length === 0) return "Keeps both copies";
  const no = sent && [sent.credential, sent.recovery].some(refused);
  if (no) return "Won't take your account.";
  if (notKept > 0) return "Took it, but didn't keep it.";
  const names = { credential: "sign-in copy", recovery: "recovery copy" };
  if (lacks.some((copy) => r[copy] === "newer" || r[copy] === "older")) return "Has a different copy";
  if (lacks.length === 2 && lacks.every((copy) => r[copy] === "missing")) return "Has no copy";
  const [copy] = lacks.filter((c) => r[c] === "missing");
  return copy ? `Has no ${names[copy]}` : `Didn't answer about your ${names[lacks[0]!]}`;
}

export interface RelayGroups {
  keeping: RelayRow[];
  missing: RelayRow[];
  notWorking: RelayRow[];
  /** BitRelay, where it had no room today: BitLogin asks again by itself, and there is nothing to press. */
  later: RelayRow[];
}

/**
 * How often in this visit each relay said yes to a copy it then didn't have. Counted on from `before`, after a send
 * and a new look: a relay that didn't answer the look counts for nothing.
 */
export function notKeptNow(before: ReadonlyMap<string, number>, sent: RebroadcastResult["relays"], look: ReplicaHealthResult): Map<string, number> {
  const next = new Map(before);
  for (const reply of sent) {
    const now = look.relays.find((r) => r.relayUrl === reply.relayUrl);
    if (now && (["credential", "recovery"] as const).some((copy) => reply[copy].ok && now[copy] === "missing")) next.set(reply.relayUrl, (next.get(reply.relayUrl) ?? 0) + 1);
  }
  return next;
}

export function relayGroups(look: RelaysLook, sent?: RebroadcastResult["relays"] | null, notKept: ReadonlyMap<string, number> = new Map()): RelayGroups {
  const groups: RelayGroups = { keeping: [], missing: [], notWorking: [], later: [] };
  const state = { current: "there", newer: "a newer one there", older: "an older one there", missing: "not there", unreachable: "no answer" };
  for (const r of look.relays) {
    const reply = sent?.find((one) => one.relayUrl === r.relayUrl);
    const keeps = r.credential === "current" && r.recovery === "current";
    // One that keeps both now is never advised against, whatever it did before.
    const times = notKept.get(r.relayUrl) ?? 0;
    const advice: RelayAdvice | undefined = keeps ? undefined : (look.advice[r.relayUrl] ?? (times >= 2 ? { why: "loses" } : undefined));
    const row: RelayRow = {
      url: r.relayUrl,
      name: relayName(r.relayUrl),
      says: advice ? adviceWords(advice) : rowWords(r, reply, times),
      advised: Boolean(advice),
      technical: [
        r.relayUrl,
        `Sign-in copy: ${state[r.credential]}. Recovery copy: ${state[r.recovery]}.`,
        ...(r.error ? [cleanRelayText(r.error)] : []),
        ...(reply ? [...new Set([reply.credential, reply.recovery].filter((one) => !one.ok && one.message).map((one) => cleanRelayText(one.message)))] : []),
        ...(advice?.why === "refuses" && !reply ? [cleanRelayText(advice.said) || "It gave no reason."] : [])
      ]
    };
    const silent = r.credential === "unreachable" && r.recovery === "unreachable";
    const full = isBitRelay(r.relayUrl) && !silent && reply !== undefined && [reply.credential, reply.recovery].some(refused);
    (keeps ? groups.keeping : full ? groups.later : advice || silent ? groups.notWorking : groups.missing).push(row);
  }
  for (const list of Object.values(groups) as RelayRow[][]) list.sort((a, b) => Number(isBitRelay(b.url)) - Number(isBitRelay(a.url)));
  return groups;
}

/** The one press that does it all, or null where there are not both kinds of thing to do. */
export function tidyUp(groups: RelayGroups): { stop: string[]; send: string[]; words: string } | null {
  const stop = groups.notWorking.filter((row) => row.advised).map((row) => row.url);
  const send = groups.missing.map((row) => row.url);
  return stop.length > 0 && send.length > 0 ? { stop, send, words: `Tidy up: stop using ${stop.length}, send to ${send.length}` } : null;
}

/** What a re-send came to, once the relays were looked at again: copies found there, never "yes" counted as one. */
export function sentWords(to: readonly string[], look: ReplicaHealthResult): string {
  const kept = look.relays.filter((r) => to.includes(r.relayUrl) && r.credential === "current" && r.recovery === "current").length;
  if (to.length === 1) return kept === 1 ? `Sent. ${relayName(to[0]!)} keeps it now.` : `Sent, but ${relayName(to[0]!)} doesn't keep it.`;
  return kept === to.length ? `Sent. All ${kept} keep it now.` : `Sent your account to ${to.length}. ${kept} of them ${kept === 1 ? "keeps" : "keep"} it now.`;
}
