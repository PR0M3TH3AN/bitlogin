/**
 * Whether the session a worker holds is still kept in this browser, after the browser closed its storage connection
 * under it (2026-12-03, the owner: "Yes, sign it out for bitlogin clear data"). Read, never assumed: a connection
 * also closes for reasons that leave everything in place (a store that failed and opened again), and then the session
 * carries on. Only where its own record is gone (the site's data cleared, or evicted whole) is the tab signed out.
 */
import type { KeyValueStore } from "@bitlogin/core/storage";
import { PUBLIC_SESSION_KEY, parsePublicSession } from "../publicSession.js";

/**
 * A signer's session's witness, by the site it serves: written when such a session is taken up, and gone only when the
 * site's data is. Never written by any other worker, so one made after a clear can't stand in for it.
 */
export const HERE_KEY = "bitlogin:here:v1:";
export const hereKey = (site: string): string => HERE_KEY + site;
const SESSION_KEY = "bitlogin:session:v1";

export interface HeldSession {
  /** The account's public key. */
  pubkey: string;
  /** A world's or an application's signer: kept by a grant, a guest record, or for this visit only. */
  signerOnly: boolean;
  /** For a signer's session: the site it serves, whose witness it reads. */
  site?: string | null;
  /** This account's own kept slot (account switching), for a full session. */
  keptSlot: string;
}

/**
 * True: still here, carry on. False: its record is gone, sign out. Null: the store can't be read, so nothing is
 * known, and nothing is done (a read that fails is never taken as "gone").
 */
export async function stillHere(store: KeyValueStore, held: HeldSession): Promise<boolean | null> {
  try {
    // A signer's session is kept in several ways, one of them for this visit alone, with nothing else written: its
    // witness, written when it was taken up, goes only when the site's data does.
    if (held.signerOnly) return held.site ? (await store.get(hereKey(held.site))) !== undefined : null;
    // A full session: its own kept slot, or the active slot while this browser's public record still names it.
    if ((await store.get(held.keptSlot)) !== undefined) return true;
    if ((await store.get(SESSION_KEY)) === undefined) return false;
    return parsePublicSession(await store.get(PUBLIC_SESSION_KEY))?.pubkey === held.pubkey;
  } catch {
    return null;
  }
}

/** The first wait between reads of a store that can't be read, and the longest: each wait is twice the last. */
export const UNREADABLE_FIRST_GAP_MS = 400;
export const UNREADABLE_MOST_GAP_MS = 10_000;

/**
 * Asked again until the store answers (2026-12-07). It used to be asked four times, over about 2.4 s, and then nothing
 * was done: on a slow device, a store that took longer to open again after a clear left the tab signed in, and the
 * world was never told. A read that fails is still never taken as "gone": it is asked again, with a growing gap.
 *
 * Stops, answering null, once `held` says the session is no longer the one asked about (signed out or replaced). It
 * ends with the page itself: the worker that asks goes when its page closes.
 */
export async function stillHereOnceKnown(
  read: () => Promise<boolean | null>,
  held: () => boolean,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((done) => setTimeout(done, ms))
): Promise<boolean | null> {
  let gap = UNREADABLE_FIRST_GAP_MS;
  for (;;) {
    const here = await read();
    if (here !== null) return here;
    if (!held()) return null;
    await sleep(gap);
    gap = Math.min(gap * 2, UNREADABLE_MOST_GAP_MS);
    if (!held()) return null;
  }
}
