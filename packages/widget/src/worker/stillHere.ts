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
