/**
 * Why BitLogin refused a site, kept for the person only (errors with context, the owner 2026-12-17: "all the errors
 * like this need more context so users can get a better idea of what the issue is"). A site still hears only
 * "refused", so it can't probe the account. The reason is kept in BitLogin's own storage, where BitLogin's own
 * pages (/sites/) show it with the one thing that fixes it. It is the site's address, a sentence, a fix and a time:
 * nothing of what was asked, and no key.
 */
import { ownLocalStorage } from "../storageAccess.js";


/** What fixes it: unlock, sign in, the site asking for what it needs, or waiting until `until`. */
export type RefusalFix = "unlock" | "sign-in" | "site" | "wait";

export interface Refusal {
  site: string;
  why: string;
  fix: RefusalFix;
  at: number;
  /** For "wait": when asking works again (ms). */
  until?: number;
}

const KEY = "bitlogin:refused";
/** How many are kept, and for how long: enough to see what just happened. */
export const REFUSALS_KEPT = 20;
export const REFUSALS_FOR_MS = 24 * 60 * 60 * 1000;
const FIXES: readonly RefusalFix[] = ["unlock", "sign-in", "site", "wait"];

function read(store: Pick<Storage, "getItem"> | null, now: number): Refusal[] {
  try {
    const list: unknown = JSON.parse(store?.getItem(KEY) ?? "[]");
    if (!Array.isArray(list)) return [];
    return list
      .filter((r): r is Refusal => !!r && typeof r === "object" && typeof r.site === "string" && typeof r.why === "string" && r.why.length <= 300 && FIXES.includes(r.fix) && typeof r.at === "number" && now - r.at < REFUSALS_FOR_MS && now - r.at >= 0 && (r.until === undefined || typeof r.until === "number"))
      .slice(0, REFUSALS_KEPT);
  } catch {
    return [];
  }
}

/** The reasons kept, the newest first. One per site and reason: the latest of each. */
export function loadRefusals(store: Pick<Storage, "getItem"> | null = ownLocalStorage(), now = Date.now()): Refusal[] {
  return read(store, now);
}

/** Keeps one. Never throws: where nothing can be kept, the person just isn't shown it later. */
export function noteRefusal(r: Omit<Refusal, "at">, store: Pick<Storage, "getItem" | "setItem"> | null = ownLocalStorage(), now = Date.now()): void {
  try {
    const kept = read(store, now).filter((old) => !(old.site === r.site && old.why === r.why));
    store?.setItem(KEY, JSON.stringify([{ ...r, at: now }, ...kept].slice(0, REFUSALS_KEPT)));
  } catch {
    /* no storage here */
  }
}

/** Takes them away, when the person has seen them. */
export function forgetRefusals(store: Pick<Storage, "removeItem"> | null = ownLocalStorage()): void {
  try {
    store?.removeItem(KEY);
  } catch {
    /* no storage here */
  }
}
