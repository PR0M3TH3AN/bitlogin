/**
 * What a world may have signed as the person in VR, beyond a note (docs/vr-way.md; the owner's "Allow them in VR",
 * 2026-11-30, with the floors agreed with the orchestrator): a profile, a relay list and a deletion. In VR the world
 * draws the question and presses the answer, so "within your limits" is kept here, by rules a world can't talk past:
 *
 * - a profile keeps where money and a verified name point (`lud16`, `lud06`, `nip05`) exactly as they are now;
 * - a relay list may add relays, and keeps every relay the present list has;
 * - a deletion names only notes the worker itself fetched and found to be this person's, of a kind a world may post,
 *   and posted through this world or its family. Never an `a` target, which covers every version of a record.
 *
 * Where what is there now can't be read, nothing is signed. Anything else is BitLogin's own page's to do.
 */
import { verifyNostrEvent, type NostrEvent } from "@bitlogin/core/nostr";
import { inFamily } from "./family.js";
import { cleanOrigin, signClass, SITE_TAG } from "./policy.js";

export const VR_OWN_PAGE = "Do this on BitLogin's own page.";
/** The most notes one deletion in VR may name. */
export const VR_DELETE_MOST = 20;
/** What a profile changed in VR never changes: where money is sent, and the name that is verified. */
export const KEPT_PROFILE_FIELDS = ["lud16", "lud06", "nip05"] as const;

const readObject = (content: string): Record<string, unknown> | null => {
  try {
    const parsed = JSON.parse(content) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

/** A proposed profile with the kept fields set back to what the present one says (or left out, as it leaves them). Null where either doesn't read. */
export function keepMoneyFields(proposed: string, current: string): string | null {
  const next = readObject(proposed);
  const now = readObject(current);
  if (!next || !now) return null;
  for (const field of KEPT_PROFILE_FIELDS) {
    if (field in now) next[field] = now[field];
    else delete next[field];
  }
  return JSON.stringify(next);
}
/** Whether a proposed profile leaves the kept fields exactly as the present one has them. */
export function profileKeepsMoney(proposed: string, current: string): boolean {
  const next = readObject(proposed);
  const now = readObject(current);
  if (!next || !now) return false;
  return KEPT_PROFILE_FIELDS.every((field) => JSON.stringify(next[field]) === JSON.stringify(now[field]));
}

const relayOf = (url: unknown): string => {
  if (typeof url !== "string") return "";
  try {
    const u = new URL(url.trim());
    return u.protocol === "wss:" || u.protocol === "ws:" ? `${u.protocol}//${u.host.toLowerCase()}${u.pathname.replace(/\/+$/u, "")}` : "";
  } catch {
    return "";
  }
};
/** Whether a proposed relay list has every relay the present one has, for at least what it was for there. */
export function relayListKeeps(proposed: readonly string[][], current: readonly string[][]): boolean {
  const next = new Map<string, string>();
  for (const tag of proposed) if (tag[0] === "r" && relayOf(tag[1])) next.set(relayOf(tag[1]), tag[2] ?? "");
  for (const tag of current) {
    if (tag[0] !== "r" || !relayOf(tag[1])) continue;
    const kept = next.get(relayOf(tag[1]));
    // Kept, and not narrowed: one read and written stays so, and one read-only or write-only keeps that use at least.
    if (kept === undefined || (kept !== "" && kept !== (tag[2] ?? ""))) return false;
  }
  return true;
}

/** The ids a proposed deletion names, where it is one that may be made in VR at all: `e` targets only, and not too many. */
export function deletionTargets(tags: readonly string[][]): string[] | null {
  const ids: string[] = [];
  for (const tag of tags) {
    if (tag[0] === SITE_TAG || tag[0] === "k") continue;
    if (tag[0] !== "e" || typeof tag[1] !== "string" || !/^[0-9a-f]{64}$/u.test(tag[1])) return null;
    if (!ids.includes(tag[1])) ids.push(tag[1]);
  }
  return ids.length > 0 && ids.length <= VR_DELETE_MOST ? ids : null;
}
/** Whether a note found on the person's relays may be deleted from VR in this world. */
export function deletableInVr(event: NostrEvent, who: { me: string; site: string; family?: string | null }): boolean {
  if (event.pubkey !== who.me || signClass(event.kind) !== "ordinary" || !verifyNostrEvent(event)) return false;
  const marks = event.tags.filter((tag) => tag[0] === SITE_TAG).map((tag) => cleanOrigin(tag[1]));
  return marks.some((mark) => !!mark && (mark === who.site || (!!who.family && inFamily(mark, who.family))));
}
/** The deletion as it is signed: built here from what was checked, and nothing a world wrote but the reason. */
export function deletionTemplate(targets: readonly NostrEvent[], reason: unknown, site: string, nowSeconds: number): { kind: 5; created_at: number; tags: string[][]; content: string } {
  const kinds = [...new Set(targets.map((event) => event.kind))].sort((a, b) => a - b);
  const said = typeof reason === "string" ? reason.replace(/\s+/gu, " ").trim().slice(0, 200) : "";
  return { kind: 5, created_at: Math.floor(nowSeconds), tags: [...targets.map((event) => ["e", event.id]), ...kinds.map((kind) => ["k", String(kind)]), [SITE_TAG, site]], content: said };
}
/** A note in a line, as BitLogin read it: for the words put to the person. */
export function firstLine(event: NostrEvent): string {
  const text = event.content.replace(/\s+/gu, " ").trim();
  const cut = [...text].length > 80 ? `${[...text].slice(0, 80).join("")}…` : text;
  return event.kind === 7 ? `A reaction: ${cut || "+"}` : cut ? `"${cut}"` : `A note of kind ${event.kind}, with no words`;
}
