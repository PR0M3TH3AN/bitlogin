/**
 * Taking a site back (docs/take-back.md): the pure parts.
 *
 * What lets a site sign is a grant kept where no page of the sign-in address
 * can reach it (§SW11). So a user takes a site back by publishing a small
 * record that every embedded signer reads and obeys:
 *
 *   kind 30078, d = "bitlogin:taken-back:v1", content NIP-44 to their own key:
 *   { v: 1, all_before, sites: [{ site, before }] }
 *
 * A grant made at time t for a site is ended if `all_before >= t`, or if the
 * site is listed with `before >= t`. Allowing the site again makes a grant
 * with a later time, which the old entry does not touch.
 *
 * A family of sites (docs/site-family.md) is listed as `https://*.domain`. It
 * ends a site's own grant for any site in it, and the family's grant; a site
 * of the family that is listed ends the family's grant too (SF6).
 *
 * Nothing here signs, encrypts or contacts anything.
 */
import { isAllowedRelayUrl, verifyNostrEvent, type NostrEvent } from "@bitlogin/core/nostr";
import { inFamily, readFamily } from "./family.js";
import { cleanOrigin } from "./policy.js";

/** A site as a record lists it: an exact origin, or a family. "" for anything else. */
const listedSite = (input: unknown): string => (typeof input === "string" && input.includes("*") ? readFamily(input) : cleanOrigin(input));

export const TAKE_BACK_KIND = 30078;
export const TAKE_BACK_D = "bitlogin:taken-back:v1";
export const RELAY_LIST_KIND = 10002;

export const TAKE_BACK_LIMITS = {
  /** No more sites than this are listed. */
  sites: 200,
  /**
   * A headset's entry older than the longest its own grant can live (Way 2: thirty days) ends nothing left, and may be
   * dropped. In seconds. A site's entry is never dropped by age: a remembered site has no end (2026-12-04), so its
   * entry stays until "everything before" covers it or the list is full.
   */
  entrySec: 31 * 24 * 3600,
  /**
   * A grant is checked when its last check is older than this, in seconds: so on every page load, and hourly while
   * one stays open (2026-12-04, the owner: the take-back check on every load, not once a day). It is also how long one
   * round of asking the relays is shared (takeBackRoundKey). Ten seconds covers frames that load together, such as
   * the worlds under one shell, and no more: a load past it asks afresh, so someone who takes a site back and
   * reloads it sees it stop (2026-12-04, the orchestrator: a minute was too long).
   */
  checkEverySec: 10,
  /** A grant that has gone this long without a check that succeeded is locked until one does. In seconds. */
  staleSec: 3 * 24 * 3600,
  /** How many of the user's own write relays are carried to a signer. */
  relays: 4,
  /** How far ahead of this clock a record may be dated and still be believed. In seconds. */
  skewSec: 600
} as const;

export interface TakenBack {
  /** Every grant made at or before this moment is ended. 0 for none. */
  allBefore: number;
  /** Sites taken back, and when. */
  sites: { site: string; before: number }[];
  /**
   * Devices taken back, and when (docs/pair-a-headset.md P5): a headset signed in from a phone is named by the
   * random `device` id its hand-off carried, so it can be signed out alone. Absent in a record that names none.
   */
  devices?: { device: string; before: number }[];
  /**
   * VR way turned off, for a site or a family, and when (NSWP everything-in-vr; the take-back's `vr` scope): the grant
   * stays, signed in, and its VR way ends. Absent in a record that names none.
   */
  vr?: { site: string; before: number }[];
}

export const NOTHING_TAKEN_BACK: TakenBack = { allBefore: 0, sites: [] };
const DEVICE = /^[0-9a-f]{32}$/u;

const time = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

/** A record's content, read again: anything that is not an entry is dropped. Null when it is not a record at all. */
export function readTakenBack(input: unknown): TakenBack | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const r = input as Record<string, unknown>;
  if (r.v !== 1 || !Array.isArray(r.sites)) return null;
  const newest = new Map<string, number>();
  for (const entry of r.sites.slice(0, TAKE_BACK_LIMITS.sites * 2)) {
    if (!entry || typeof entry !== "object") continue;
    const e = entry as Record<string, unknown>;
    const site = listedSite(e.site);
    const before = time(e.before);
    if (!site || site !== e.site || !before) continue;
    newest.set(site, Math.max(newest.get(site) ?? 0, before));
  }
  const devices = new Map<string, number>();
  for (const entry of Array.isArray(r.devices) ? r.devices.slice(0, TAKE_BACK_LIMITS.sites * 2) : []) {
    const e = (entry ?? {}) as Record<string, unknown>;
    const before = time(e.before);
    if (typeof e.device !== "string" || !DEVICE.test(e.device) || !before) continue;
    devices.set(e.device, Math.max(devices.get(e.device) ?? 0, before));
  }
  const vr = new Map<string, number>();
  for (const entry of Array.isArray(r.vr) ? r.vr.slice(0, TAKE_BACK_LIMITS.sites * 2) : []) {
    const e = (entry ?? {}) as Record<string, unknown>;
    const site = listedSite(e.site);
    const before = time(e.before);
    if (!site || site !== e.site || !before) continue;
    vr.set(site, Math.max(vr.get(site) ?? 0, before));
  }
  return { allBefore: time(r.all_before), sites: [...newest].map(([site, before]) => ({ site, before })), ...(devices.size ? { devices: [...devices].map(([device, before]) => ({ device, before })) } : {}), ...(vr.size ? { vr: [...vr].map(([site, before]) => ({ site, before })) } : {}) };
}

export const writeTakenBack = (record: TakenBack): string => JSON.stringify({ v: 1, all_before: record.allBefore, sites: record.sites, ...(record.devices?.length ? { devices: record.devices } : {}), ...(record.vr?.length ? { vr: record.vr } : {}) });

/**
 * Two records as one: nothing either says is taken back is ever given back
 * by the other. This is what a writer publishes, so a record built from an
 * older copy cannot undo a newer one.
 */
export function mergeTakenBack(a: TakenBack, b: TakenBack, nowSeconds: number): TakenBack {
  const joined = Math.max(a.allBefore, b.allBefore);
  // One entry per site (or device), the latest: a later take-back of the same site replaces an earlier one.
  const newestOf = <K extends "site" | "device">(key: K, entries: readonly ({ before: number } & Record<K, string>)[]) => {
    const newest = new Map<string, number>();
    for (const entry of entries) newest.set(entry[key], Math.max(newest.get(entry[key]) ?? 0, entry.before));
    return [...newest].map(([name, before]) => ({ [key]: name, before }) as { before: number } & Record<K, string>).sort((x, y) => y.before - x.before);
  };
  // Covered by "everything before": not worth the room. A site's never by age: a grant it ends may be any age. A
  // headset's after thirty days, its own grant's longest.
  const sitesAll = newestOf("site", [...a.sites, ...b.sites]).filter((entry) => entry.before > joined);
  const devicesAll = newestOf("device", [...(a.devices ?? []), ...(b.devices ?? [])]).filter((entry) => entry.before > joined && entry.before + TAKE_BACK_LIMITS.entrySec > nowSeconds);
  const vrAll = newestOf("site", [...(a.vr ?? []), ...(b.vr ?? [])]).filter((entry) => entry.before > joined);
  // Full: the oldest go, and fail closed (2026-12-04, the orchestrator). "Everything before" rises to the newest
  // entry pushed out, so every grant made before it counts as taken back and needs its one press again. Nothing a
  // dropped entry ended can come back in a browser that hasn't loaded since; and an older BitLogin, which knows
  // "everything before", is held to it too.
  const cap = TAKE_BACK_LIMITS.sites;
  const pushedOut = [...sitesAll.slice(cap), ...devicesAll.slice(cap), ...vrAll.slice(cap)].map((entry) => entry.before);
  const allBefore = Math.max(joined, ...pushedOut);
  const sites = sitesAll.slice(0, cap).filter((entry) => entry.before > allBefore);
  const devices = devicesAll.slice(0, cap).filter((entry) => entry.before > allBefore);
  const vr = vrAll.slice(0, cap).filter((entry) => entry.before > allBefore);
  return { allBefore, sites, ...(devices.length ? { devices } : {}), ...(vr.length ? { vr } : {}) };
}

/** Take one site back, a family, or everything, as of now. */
export function takeBack(record: TakenBack, what: { site: string; vr?: true } | { all: true } | { device: string }, nowSeconds: number): TakenBack {
  const now = Math.floor(nowSeconds);
  if ("site" in what && what.vr === true) {
    const site = listedSite(what.site);
    return site ? mergeTakenBack(record, { allBefore: 0, sites: [], vr: [{ site, before: now }] }, now) : record;
  }
  if ("all" in what) return mergeTakenBack(record, { allBefore: now, sites: [] }, now);
  if ("device" in what) return DEVICE.test(what.device) ? mergeTakenBack(record, { allBefore: 0, sites: [], devices: [{ device: what.device, before: now }] }, now) : record;
  const site = listedSite(what.site);
  if (!site) return record;
  return mergeTakenBack(record, { allBefore: 0, sites: [{ site, before: now }] }, now);
}

/**
 * The rule: whether a grant made at `grantedAt`, kept for `site` (an origin or
 * a family), is ended by this record. An entry ends it when it names the same
 * thing, when it is a family the site is in, or, for a family's grant, when
 * it is a site of that family.
 */
/** Whether VR way, in a grant made at `grantedAt` and kept for `site` (an origin or a family), is turned off by this record. */
export function isVrTakenBack(record: TakenBack, site: string, grantedAt: number): boolean {
  const family = readFamily(site);
  return (record.vr ?? []).some((entry) => entry.before >= grantedAt && (entry.site === site || (family ? inFamily(entry.site, family) : !!readFamily(entry.site) && inFamily(site, entry.site))));
}

export function isTakenBack(record: TakenBack, site: string, grantedAt: number, device?: string): boolean {
  if (record.allBefore >= grantedAt) return true;
  // A device signed out alone, where the grant names that device.
  if (device && (record.devices ?? []).some((entry) => entry.device === device && entry.before >= grantedAt)) return true;
  const family = readFamily(site);
  return record.sites.some(
    (entry) => entry.before >= grantedAt && (entry.site === site || (family ? inFamily(entry.site, family) : !!readFamily(entry.site) && inFamily(site, entry.site)))
  );
}

/** The newest validly signed take-back event by `pubkey` among what relays returned, or null. Its content is still sealed. */
export function newestTakeBackEvent(events: readonly unknown[], pubkey: string, nowSeconds: number): NostrEvent | null {
  let best: NostrEvent | null = null;
  for (const event of events) {
    if (!verifyNostrEvent(event) || event.kind !== TAKE_BACK_KIND || event.pubkey !== pubkey) continue;
    if (!event.tags.some((tag) => tag[0] === "d" && tag[1] === TAKE_BACK_D)) continue;
    // A record dated far ahead would outrank every honest one for as long as it was dated ahead.
    if (event.created_at > nowSeconds + TAKE_BACK_LIMITS.skewSec) continue;
    if (!best || event.created_at > best.created_at) best = event;
  }
  return best;
}

/**
 * Whether a host is one a signer may be sent to on a user's say: a public
 * name. Not an address written as numbers, not this machine, and not a name
 * that only means something inside a private network. A relay list is input
 * from whoever wrote it, and the page that follows it holds a key: it is not
 * to be pointed at a router or a service on the user's own network.
 *
 * It cannot tell where a public-looking name really leads. That is the
 * browser's and the network's to refuse.
 */
export function isPublicRelayHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/u, "");
  if (!host.includes(".") || host.startsWith("[") || host.includes(":")) return false;
  if (/^[0-9.]+$/u.test(host) || /^0x/u.test(host)) return false;
  // Every label an ordinary one, and the last not a number: "1.2.3.4" in any spelling is not a name.
  const labels = host.split(".");
  if (!labels.every((label) => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/u.test(label)) || /^[0-9]+$/u.test(labels[labels.length - 1]!)) return false;
  return !["localhost", "local", "internal", "lan", "home", "intranet", "private", "corp", "test", "invalid", "onion"].includes(labels[labels.length - 1]!);
}

/** A relay address as a signer may be handed one: `wss://` to a public name, with nothing odd in it. */
export function cleanRelays(input: unknown, limit: number = TAKE_BACK_LIMITS.relays): string[] {
  if (!Array.isArray(input)) return [];
  const out: string[] = [];
  for (const value of input) {
    if (typeof value !== "string" || value.length > 200 || !isAllowedRelayUrl(value)) continue;
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      continue;
    }
    if (url.protocol !== "wss:" || url.search || !isPublicRelayHost(url.hostname)) continue;
    const clean = `${url.protocol}//${url.host}${url.pathname === "/" ? "" : url.pathname}`;
    if (!out.includes(clean)) out.push(clean);
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * Where a user writes, from their own signed relay list (NIP-65, kind
 * 10002): `r` tags with no marker, or marked "write". The newest validly
 * signed list by `pubkey` is the one used. [] when there is none.
 */
export function writeRelaysFrom(events: readonly unknown[], pubkey: string, limit: number = TAKE_BACK_LIMITS.relays): string[] {
  let best: NostrEvent | null = null;
  for (const event of events) {
    if (!verifyNostrEvent(event) || event.kind !== RELAY_LIST_KIND || event.pubkey !== pubkey) continue;
    if (!best || event.created_at > best.created_at) best = event;
  }
  if (!best) return [];
  return cleanRelays(
    best.tags.filter((tag) => tag[0] === "r" && (tag[2] === undefined || tag[2] === "write")).map((tag) => tag[1]),
    limit
  );
}

/**
 * Whether a round of asking relays told a signer anything it can rely on,
 * given that it found no record that ends the grant. Not every answer does:
 *
 *  - one relay alone saying "nothing" is not "nothing was taken back": two
 *    must answer (or the one, where only one was asked);
 *  - once a record has been seen, a round that returns none at all, or only
 *    an older one, did not find what is known to exist: a record cannot
 *    stop existing, so it is being held back or has been dropped;
 *  - a newest record that cannot be read says nothing either way.
 *
 * A round that told it nothing is not a check, and the three-day clock
 * keeps running.
 */
export function checkLearned(round: { asked: number; answered: number; seenAt: number; newestAt: number | null; readable: boolean }): boolean {
  if (round.answered < Math.min(2, round.asked) || round.answered === 0) return false;
  if (round.newestAt === null) return round.seenAt === 0;
  return round.readable && round.newestAt >= round.seenAt;
}

/**
 * Whether what was allowed at `at` is known to stand, before a site is handed it again: the round could have found a
 * take-back (`checkLearned`, and one seen here before must be found again), and nothing read on relays, seen here before
 * or taken back in this browser ends the site's or the family's. What isn't known doesn't stand.
 */
export function stillAllowed(
  what: { site: string; family?: string; at: number },
  found: { asked: number; answered: number; newestAt: number | null; record: TakenBack | null; seen: TakenBack | null; here: TakenBack; now: number }
): boolean {
  if (!checkLearned({ asked: found.asked, answered: found.answered, seenAt: found.seen ? 1 : 0, newestAt: found.newestAt, readable: found.record !== null })) return false;
  return [found.record, found.seen, found.here].every((record) => !record || (!isTakenBack(record, what.site, what.at) && !(what.family && isTakenBack(record, what.family, what.at))));
}

/**
 * One round of asking the relays about an account's take-back, shared by every signer frame that keeps its grants in
 * the same storage (the worlds under one shell, each with its frame): so frames that load together, within ten
 * seconds of the round's start (`checkEverySec`), cost the relays one round, however many worlds load (2026-12-04,
 * the orchestrator). `pending` while one frame
 * is asking, so the others wait for its answer rather than ask beside it. Only signed, public events are kept, and
 * each is checked again where it is used.
 */
export const takeBackRoundKey = (pubkey: string): string => `bitlogin:take-back-round:v1:${pubkey}`;
export interface TakeBackRound {
  /** When it was asked, in seconds. */
  at: number;
  /** Being asked now, by another frame. */
  pending?: true;
  asked: number;
  answered: number;
  records: unknown[];
  lists: unknown[];
}
/** A round still fresh enough to use (or to wait for), or null: none, unreadable, dated ahead, or older than `checkEverySec`. */
export function readTakeBackRound(raw: unknown, nowSeconds: number): TakeBackRound | null {
  if (typeof raw !== "string" || raw.length > 200_000) return null;
  let r: Partial<TakeBackRound>;
  try {
    r = JSON.parse(raw) as Partial<TakeBackRound>;
  } catch {
    return null;
  }
  if (!r || typeof r.at !== "number" || !Number.isFinite(r.at) || r.at > nowSeconds + 5 || nowSeconds - r.at >= TAKE_BACK_LIMITS.checkEverySec) return null;
  if (r.pending === true) return { at: r.at, pending: true, asked: 0, answered: 0, records: [], lists: [] };
  if (typeof r.asked !== "number" || typeof r.answered !== "number" || !Array.isArray(r.records) || !Array.isArray(r.lists)) return null;
  return { at: r.at, asked: r.asked, answered: r.answered, records: r.records.slice(0, 24), lists: r.lists.slice(0, 24) };
}

/** What to do about a kept grant now: nothing, check behind the answer, or check before answering. */
export function checkDue(nowSeconds: number, grantedAt: number, checkedAt: number): "fresh" | "due" | "overdue" {
  const last = Math.max(checkedAt, 0);
  if (last && nowSeconds - last < TAKE_BACK_LIMITS.checkEverySec) return "fresh";
  // Never checked: the moment it was made counts as the last time anything was known about it.
  return nowSeconds - Math.max(last, grantedAt) >= TAKE_BACK_LIMITS.staleSec ? "overdue" : "due";
}

/**
 * What a visible page asks its own write relays for, to learn of a take-back within seconds (2026-12-04, the owner):
 * new take-back records by this account, from a little before now.
 */
export function takeBackWatchFilter(pubkey: string, sinceSeconds: number): { kinds: number[]; authors: string[]; "#d": string[]; since: number } {
  return { kinds: [TAKE_BACK_KIND], authors: [pubkey], "#d": [TAKE_BACK_D], since: Math.floor(sinceSeconds) };
}

/**
 * The widget inside an application (2026-12-09, docs/take-back.md TB11): a full session at the application's own
 * address, checked against the take-back record as a signer's grant is. Kept per account in that address's storage:
 * when the session signed in (`at`), when it was last checked, and the newest record's time seen.
 */
export const widgetCheckKey = (pubkey: string): string => `bitlogin:widget-take-back:v1:${pubkey}`;
export interface WidgetCheck {
  /** When this session signed in here, in seconds. A session kept from before this was built is taken as made at 1. */
  at: number;
  /** When it was last checked, in seconds. */
  checkedAt: number;
  /** The newest record's time seen in a check, in seconds. */
  seenAt: number;
}
/**
 * A session kept from before its sign-in time was: taken as made at the start of time, so any entry naming its address,
 * or any "sign out of every site", ends it (TB11.1). At 1, not 0: an empty record says "everything before 0".
 */
export const SIGNED_IN_BEFORE_THIS = 1;
export function readWidgetCheck(raw: unknown): WidgetCheck | null {
  let r: unknown = raw;
  if (typeof raw === "string") {
    try {
      r = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!r || typeof r !== "object") return null;
  const o = r as Record<string, unknown>;
  const at = time(o.at);
  if (!at) return null;
  return { at, checkedAt: time(o.checkedAt), seenAt: time(o.seenAt) };
}
export const writeWidgetCheck = (check: WidgetCheck): string => JSON.stringify(check);

/**
 * What this browser has seen taken back, per account (TB11.3): every record a check reads is joined with it, and the
 * rule is applied to the join. So a newer record with an entry left out (one an application holding the key could
 * publish) can't undo a take-back this browser has already seen.
 */
export const takeBackSeenKey = (pubkey: string): string => `bitlogin:take-back-seen:v1:${pubkey}`;
export function readSeenTakenBack(raw: unknown): TakenBack | null {
  if (typeof raw !== "string") return null;
  try {
    return readTakenBack(JSON.parse(raw));
  } catch {
    return null;
  }
}

/**
 * When the widget's session is checked (TB11.1): TB5's clocks, with one guard. A last check dated after now means this
 * clock was moved back: checked now, as due, and nothing is counted against the session for it. (Left to `checkDue`,
 * it would count as just checked until the clock caught up, and no take-back would be looked for till then.)
 */
export function widgetCheckDue(nowSeconds: number, check: WidgetCheck): "fresh" | "due" | "overdue" {
  if (check.checkedAt > nowSeconds + TAKE_BACK_LIMITS.skewSec || check.at > nowSeconds + TAKE_BACK_LIMITS.skewSec) return "due";
  return checkDue(nowSeconds, check.at, check.checkedAt);
}

/**
 * What one check of the widget's session comes to (TB11.1), from a round of asking the relays: ended (taken back),
 * stale (three days with no check that learned anything: signed out, and asked to sign in again), or kept, with what
 * to store when the round learned something. `known` is the record read, joined with what this browser has seen
 * (TB11.3). A round that reached its relays and found no record at all, for someone who has never taken anything
 * back, learned that nothing was: the session lives on.
 */
export function widgetCheckOutcome(o: {
  site: string;
  check: WidgetCheck;
  due: "fresh" | "due" | "overdue";
  round: { at: number; asked: number; answered: number };
  known: TakenBack | null;
  newestAt: number | null;
  readable: boolean;
}): { state: "ended" } | { state: "stale" } | { state: "ok"; check?: WidgetCheck } {
  if (o.known && isTakenBack(o.known, o.site, o.check.at)) return { state: "ended" };
  const learned = checkLearned({ asked: o.round.asked, answered: o.round.answered, seenAt: o.check.seenAt, newestAt: o.newestAt, readable: o.readable });
  if (!learned) return o.due === "overdue" ? { state: "stale" } : { state: "ok" };
  return { state: "ok", check: { ...o.check, checkedAt: o.round.at, seenAt: Math.max(o.check.seenAt, o.readable && o.newestAt !== null ? o.newestAt : 0) } };
}

/**
 * An address the person typed on /sites/, to take back an application BitLogin's own pages never saw (2026-12-09,
 * docs/take-back.md TB11.2, D-T2): as their browser shows it, which often leaves out "https://" and keeps a path.
 * Cleaned to an origin ("https://app.example.com"), or a family where it starts "*." ("https://*.example.com"). Refused,
 * with a reason in plain words, where it is neither.
 */
export function readTypedAddress(input: unknown): { site: string } | { refused: string } {
  const typed = typeof input === "string" ? input.trim() : "";
  if (!typed) return { refused: "Type the address of the app, as your browser shows it." };
  if (typed.length > 300 || /\s/u.test(typed)) return { refused: "That isn't an address. Type it as your browser shows it, such as app.example.com." };
  const scheme = /^[a-z][a-z0-9+.-]*:\/\//iu.test(typed);
  if (scheme && !/^https?:\/\//iu.test(typed)) return { refused: "Only a web address can be taken back: one that starts https:// or http://." };
  // Left out, the scheme is https, as every published address is; a local one (an app being built) is http, as its
  // browser shows it without saying so.
  const local = /^(localhost|127\.\d{1,3}\.\d{1,3}\.\d{1,3}|\[::1\])(:\d+)?(\/|$)/iu.test(typed);
  const whole = scheme ? typed : `${local ? "http" : "https"}://${typed}`;
  if (/^https:\/\/\*\./iu.test(whole)) {
    const family = readFamily(whole.toLowerCase().replace(/\/+$/u, ""));
    return family ? { site: family } : { refused: "That isn't an address BitLogin can take back. A whole domain is written *.example.com." };
  }
  const site = cleanOrigin(whole);
  if (!site) return { refused: "That isn't an address. Type it as your browser shows it, such as app.example.com." };
  const host = new URL(site).hostname;
  if (!host.includes(".") && host !== "localhost" && !host.startsWith("[")) return { refused: "That isn't a full address. Type it as your browser shows it, such as app.example.com." };
  return { site };
}

/**
 * Where the person signed in with the widget inside an application (2026-12-09, docs/take-back.md TB11.2, D-T2): a
 * record of their own, sealed to their own key, so /sites/ lists those apps on every device. Apart from the take-back
 * record, so an older BitLogin writing that one can't drop it. Written only when an app is new to it: returning to an
 * app writes nothing. Relays see when it changes, not what it says.
 */
export const SIGNED_IN_D = "bitlogin:signed-in-at:v1";
export const SIGNED_IN_LIMIT = 200;
export interface SignedInAt {
  /** Each app's address, and when it was first signed in at, in seconds. */
  apps: { site: string; at: number }[];
}
export const NOTHING_SIGNED_IN: SignedInAt = { apps: [] };

/** A record's content, read again: only exact origins with a time are kept. Null when it is not a record at all. */
export function readSignedInAt(input: unknown): SignedInAt | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const r = input as Record<string, unknown>;
  if (r.v !== 1 || !Array.isArray(r.apps)) return null;
  const first = new Map<string, number>();
  for (const entry of r.apps.slice(0, SIGNED_IN_LIMIT * 2)) {
    const e = (entry ?? {}) as Record<string, unknown>;
    const site = cleanOrigin(e.site);
    const at = time(e.at);
    if (!site || site !== e.site || !at) continue;
    first.set(site, Math.min(first.get(site) ?? at, at));
  }
  return { apps: [...first].map(([site, at]) => ({ site, at })) };
}
export const writeSignedInAt = (record: SignedInAt): string => JSON.stringify({ v: 1, apps: record.apps });

/** Two records as one: every app either names, at its earliest time; the most recent kept where there are too many. */
export function mergeSignedInAt(a: SignedInAt, b: SignedInAt): SignedInAt {
  const first = new Map<string, number>();
  for (const { site, at } of [...a.apps, ...b.apps]) first.set(site, Math.min(first.get(site) ?? at, at));
  const apps = [...first].map(([site, at]) => ({ site, at })).sort((x, y) => y.at - x.at || (x.site < y.site ? -1 : 1));
  return { apps: apps.slice(0, SIGNED_IN_LIMIT) };
}

/** Whether signing in at `site` changes the record: only an app it doesn't name yet. */
export const signedInChanges = (record: SignedInAt, site: string): boolean => !!cleanOrigin(site) && !record.apps.some((app) => app.site === site);

/** The newest validly signed record of one `d` by `pubkey` among what relays returned, or null. Its content is still sealed. */
export function newestOwnRecord(events: readonly unknown[], pubkey: string, d: string, nowSeconds: number): NostrEvent | null {
  let best: NostrEvent | null = null;
  for (const event of events) {
    if (!verifyNostrEvent(event) || event.kind !== TAKE_BACK_KIND || event.pubkey !== pubkey) continue;
    if (!event.tags.some((tag) => tag[0] === "d" && tag[1] === d)) continue;
    if (event.created_at > nowSeconds + TAKE_BACK_LIMITS.skewSec) continue;
    if (!best || event.created_at > best.created_at) best = event;
  }
  return best;
}
