/**
 * What the person let one exact site do that is kept with their account rather than with a browser: a yes given on the
 * phone counts in a headset that was signed in before. Sealed to themselves, one record, the newest word on each site.
 *
 * Only BitLogin's own page writes it. A signer frame reads it, and can never give itself a yes.
 */
import { verifyNostrEvent, type NostrEvent } from "@bitlogin/core/nostr";
import type { MessageKey } from "../embedded/messages.js";
import { newestOwnRecord, TAKE_BACK_KIND } from "../embedded/takeBack.js";
import { AGENTS_WORDS, mayCommentToAgents } from "../embedded/agents.js";
import { mayHaveOwnFolder } from "../embedded/ownFolder.js";

export const SITE_YES_KIND = TAKE_BACK_KIND;
export const SITE_YES_D = "bitlogin-site-yes";
export interface SiteYes {
  on: boolean;
  /** When it was said, in seconds. */
  at: number;
  /** The number of the line the person read, where it has changed since the first. */
  words?: number;
}
/** By site, what was said last about one of them. */
export type SiteYeses = Record<string, SiteYes>;
/** `agents`: sending comments to the person's agents. `files`: a folder of its own in their files. Each its own yes. */
export type YesFor = "agents" | "files";
export type Yeses = Record<YesFor, SiteYeses>;
/** The sites BitLogin knows for each: no other holds a yes, whatever the record says. */
const KNOWN: Record<YesFor, (site: string) => boolean> = { agents: mayCommentToAgents, files: mayHaveOwnFolder };
export const mayHoldYes = (what: YesFor, site: unknown): site is string => typeof site === "string" && KNOWN[what](site);
export const NO_YESES: Yeses = { agents: {}, files: {} };

const SITES_MOST = 100;
/** Read again from the relays after this long; and where none answers, the last word counts this much longer. */
export const YES_FRESH_SEC = 300;
export const YES_STANDS_SEC = 86_400;

/** Null where it can't be read: that is never "nothing was allowed". Sites BitLogin doesn't know now are kept as they are. */
export function readSiteYeses(raw: unknown): Yeses | null {
  if (!raw || typeof raw !== "object" || (raw as { v?: unknown }).v !== 1) return null;
  const [agents, files] = [readList((raw as { agents?: unknown }).agents), readList((raw as { files?: unknown }).files)];
  return agents && files ? { agents, files } : null;
}
/** None said of this yet: the record holds something else the person allowed. */
function readList(sites: unknown = {}): SiteYeses | null {
  if (!sites || typeof sites !== "object" || Array.isArray(sites)) return null;
  const out: SiteYeses = {};
  for (const [site, said] of Object.entries(sites).slice(0, SITES_MOST)) {
    const s = said as { on?: unknown; at?: unknown; words?: unknown } | null;
    if (/^https?:\/\/[^\s/]{1,250}$/u.test(site) && s && typeof s === "object" && typeof s.at === "number" && Number.isFinite(s.at) && s.at > 0) out[site] = { on: s.on === true, at: Math.floor(s.at), ...(Number.isSafeInteger(s.words) && (s.words as number) > 1 ? { words: s.words as number } : {}) };
  }
  return out;
}

/** The newest word on each site. At the same second, a no wins; and of one yes, the copy that says which line was read. */
export const mergeSiteYeses = (a: Yeses, b: Yeses): Yeses => ({ agents: mergeList(a.agents, b.agents), files: mergeList(a.files, b.files) });
function mergeList(a: SiteYeses, b: SiteYeses): SiteYeses {
  const out: SiteYeses = { ...a };
  for (const [site, said] of Object.entries(b)) {
    const had = Object.hasOwn(out, site) ? out[site]! : null;
    if (!had || said.at > had.at || (said.at === had.at && (!said.on || (had.on && (said.words ?? 1) > (had.words ?? 1))))) out[site] = said;
  }
  return out;
}

export function openSiteYeses(key: MessageKey, events: readonly unknown[], nowSeconds: number): { yeses: Yeses; at: number; rest: Record<string, unknown> } | "none" | "unread" {
  const newest: NostrEvent | null = newestOwnRecord(events, key.getPublicKey(), SITE_YES_D, nowSeconds);
  if (!newest || !verifyNostrEvent(newest)) return "none";
  try {
    const raw = JSON.parse(key.nip44Decrypt(key.getPublicKey(), newest.content)) as Record<string, unknown>;
    const yeses = readSiteYeses(raw);
    if (!yeses) return "unread";
    // What a later BitLogin keeps beside it is written back as it was: a page still open from before never drops it.
    const { v: _v, agents: _agents, files: _files, ...rest } = raw;
    return { yeses, at: newest.created_at, rest };
  } catch {
    return "unread";
  }
}

export function siteYesRecord(key: MessageKey, yeses: Yeses, createdAt: number, rest: Record<string, unknown> = {}): NostrEvent {
  const kept = (list: SiteYeses) => Object.fromEntries(Object.entries(list).sort((a, b) => b[1].at - a[1].at).slice(0, SITES_MOST));
  return key.signEvent({ kind: SITE_YES_KIND, created_at: Math.floor(createdAt), tags: [["d", SITE_YES_D]], content: key.nip44Encrypt(key.getPublicKey(), JSON.stringify({ ...rest, v: 1, agents: kept(yeses.agents), files: kept(yeses.files) })) });
}

/** The line a page showed when it gives a yes: the first, unless it says a later one that there is. */
export const lineRead = (what: YesFor, words: unknown): { words?: number } => (what === "agents" && Number.isSafeInteger(words) && (words as number) > 1 && (words as number) <= AGENTS_WORDS.version ? { words: words as number } : {});

/** Whether a site may now: a yes for exactly this, to that line or a later one, that a site BitLogin knows for this holds, and that wasn't taken back since. */
export const siteAllowed = (yeses: Yeses, what: YesFor, site: string, takenBackAt = 0, words = 1): boolean => mayHoldYes(what, site) && Object.hasOwn(yeses[what], site) && yeses[what][site]!.on && (yeses[what][site]!.words ?? 1) >= words && yeses[what][site]!.at > takenBackAt;
