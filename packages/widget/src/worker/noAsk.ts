/**
 * Worlds the person told "Don't ask again in this world" (docs/no-allow.md NA2): for that account, posting and
 * follows go through there with no "are you sure?". Kept in BitLogin's own storage, beside the grants, as a list of
 * sites and accounts; never a key. Paying is never on it. The account's /sites/ page takes a world off it.
 */
import type { KeyValueStore } from "@bitlogin/core/storage";
import { grantSite } from "./signerGrant.js";

export const NO_ASK_KEY = "bitlogin:no-ask:v1";
/** No more entries than this are kept: the oldest go first. */
export const NO_ASK_MOST = 500;

export interface NoAsk {
  /** The world's origin, exactly. */
  site: string;
  /** The account it was said for: a public key, hex. */
  pubkey: string;
  /** When it was said, in seconds. */
  at: number;
}

const HEX64 = /^[0-9a-f]{64}$/u;

/** The list as kept, with anything that isn't an entry left out. */
export function readNoAsk(raw: unknown): NoAsk[] {
  let parsed: unknown;
  try {
    parsed = typeof raw === "string" ? JSON.parse(raw) : null;
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter((e): e is NoAsk => !!e && typeof e === "object" && grantSite((e as NoAsk).site) === (e as NoAsk).site && HEX64.test(String((e as NoAsk).pubkey)) && Number.isFinite((e as NoAsk).at))
    .map((e) => ({ site: e.site, pubkey: e.pubkey, at: Math.floor(e.at) }))
    .slice(0, NO_ASK_MOST);
}

export async function loadNoAsk(store: KeyValueStore): Promise<NoAsk[]> {
  return readNoAsk(await store.get(NO_ASK_KEY).catch(() => undefined));
}

export const noAskFor = (list: readonly NoAsk[], site: string, pubkey: string): boolean => list.some((e) => e.site === site && e.pubkey === pubkey);

/** Said for a world, as an account: the newest first, once. */
export async function addNoAsk(store: KeyValueStore, site: string, pubkey: string, nowSeconds: number): Promise<boolean> {
  if (grantSite(site) !== site || !HEX64.test(pubkey)) return false;
  const list = (await loadNoAsk(store)).filter((e) => !(e.site === site && e.pubkey === pubkey));
  await store.set(NO_ASK_KEY, JSON.stringify([{ site, pubkey, at: Math.floor(nowSeconds) }, ...list].slice(0, NO_ASK_MOST)));
  return true;
}

/** Taken back: the world asks again, for that account (or, with no account named, for every account). */
export async function removeNoAsk(store: KeyValueStore, site: string, pubkey?: string): Promise<void> {
  const list = await loadNoAsk(store);
  await store.set(NO_ASK_KEY, JSON.stringify(list.filter((e) => !(e.site === site && (pubkey === undefined || e.pubkey === pubkey)))));
}
