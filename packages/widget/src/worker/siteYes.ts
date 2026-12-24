/**
 * What the person let one exact site do that is kept with their account rather than with a browser: a yes given on the
 * phone counts in a headset that was signed in before. Sealed to themselves, one record, the newest word on each site.
 *
 * Only BitLogin's own page writes it. A signer frame reads it, and can never give itself a yes.
 */
import { verifyNostrEvent, type NostrEvent } from "@bitlogin/core/nostr";
import type { MessageKey } from "../embedded/messages.js";
import { newestOwnRecord, TAKE_BACK_KIND } from "../embedded/takeBack.js";
import { mayCommentToAgents } from "../embedded/agents.js";

export const SITE_YES_KIND = TAKE_BACK_KIND;
export const SITE_YES_D = "bitlogin-site-yes";
export interface SiteYes {
  on: boolean;
  /** When it was said, in seconds. */
  at: number;
}
/** By site, what was said last about sending comments to the person's agents. */
export type SiteYeses = Record<string, SiteYes>;

const SITES_MOST = 100;
/** Read again from the relays after this long; and where none answers, the last word counts this much longer. */
export const YES_FRESH_SEC = 300;
export const YES_STANDS_SEC = 86_400;

/** Null where it can't be read: that is never "nothing was allowed". Sites BitLogin doesn't know now are kept as they are. */
export function readSiteYeses(raw: unknown): SiteYeses | null {
  if (!raw || typeof raw !== "object" || (raw as { v?: unknown }).v !== 1) return null;
  // None said of this yet: the record holds something else the person allowed.
  const sites = (raw as { agents?: unknown }).agents ?? {};
  if (!sites || typeof sites !== "object" || Array.isArray(sites)) return null;
  const out: SiteYeses = {};
  for (const [site, said] of Object.entries(sites).slice(0, SITES_MOST)) {
    const s = said as { on?: unknown; at?: unknown } | null;
    if (/^https?:\/\/[^\s/]{1,250}$/u.test(site) && s && typeof s === "object" && typeof s.at === "number" && Number.isFinite(s.at) && s.at > 0) out[site] = { on: s.on === true, at: Math.floor(s.at) };
  }
  return out;
}

/** The newest word on each site. At the same second, a no wins. */
export function mergeSiteYeses(a: SiteYeses, b: SiteYeses): SiteYeses {
  const out: SiteYeses = { ...a };
  for (const [site, said] of Object.entries(b)) {
    const had = Object.hasOwn(out, site) ? out[site]! : null;
    if (!had || said.at > had.at || (said.at === had.at && !said.on)) out[site] = said;
  }
  return out;
}

export function openSiteYeses(key: MessageKey, events: readonly unknown[], nowSeconds: number): { yeses: SiteYeses; at: number; rest: Record<string, unknown> } | "none" | "unread" {
  const newest: NostrEvent | null = newestOwnRecord(events, key.getPublicKey(), SITE_YES_D, nowSeconds);
  if (!newest || !verifyNostrEvent(newest)) return "none";
  try {
    const raw = JSON.parse(key.nip44Decrypt(key.getPublicKey(), newest.content)) as Record<string, unknown>;
    const yeses = readSiteYeses(raw);
    if (!yeses) return "unread";
    // What a later BitLogin keeps beside it is written back as it was: a page still open from before never drops it.
    const { v: _v, agents: _agents, ...rest } = raw;
    return { yeses, at: newest.created_at, rest };
  } catch {
    return "unread";
  }
}

export function siteYesRecord(key: MessageKey, yeses: SiteYeses, createdAt: number, rest: Record<string, unknown> = {}): NostrEvent {
  const kept = Object.fromEntries(Object.entries(yeses).sort((a, b) => b[1].at - a[1].at).slice(0, SITES_MOST));
  return key.signEvent({ kind: SITE_YES_KIND, created_at: Math.floor(createdAt), tags: [["d", SITE_YES_D]], content: key.nip44Encrypt(key.getPublicKey(), JSON.stringify({ ...rest, v: 1, agents: kept })) });
}

/** Whether a site may send comments now: a yes that a site BitLogin knows for this holds, and that wasn't taken back since. */
export const siteAllowed = (yeses: SiteYeses, site: string, takenBackAt = 0): boolean => mayCommentToAgents(site) && Object.hasOwn(yeses, site) && yeses[site]!.on && yeses[site]!.at > takenBackAt;
