/**
 * The one thing a worker still does for a session it let go because this browser's BitLogin data was cleared
 * (2026-12-03, the owner: "Yes, save them first"): keep proofs the page already holds from a mint, sealed to the
 * account, on its relays. Only the keep: nothing on relays is deleted, no line of history is written, and a roll with
 * nothing to keep is refused, as is anything else asked while signed out this way.
 */
import type { EcashRoll } from "./ecashStore.js";

export const CLEARED_KEEP_REFUSED = "This browser's BitLogin data was cleared, so you're signed out here. Sign in again.";

/**
 * Whether what a mint is about to give `of` can be kept: `here` in the session in hand, `cleared` for the account let go
 * by clearing, within its time; `other` where somebody else is signed in, and `no` where nobody is. An older caller that
 * doesn't say whose it is is answered for whoever is there.
 */
export function mayKeep(signedIn: string | null, cleared: string | null, of: unknown): "here" | "cleared" | "other" | "no" {
  if (signedIn !== null && (of === undefined || of === signedIn)) return "here";
  if (cleared !== null && (of === undefined || of === cleared)) return "cleared";
  return signedIn !== null ? "other" : "no";
}

/**
 * Whether a roll is a keep for the account let go by clearing. `signedIn`: the account in hand now, null where there is
 * none or it is that one, on its way out. Sats asked for by the cleared account are its own also where another has
 * signed in since; sats asked for by any other are never written to it.
 */
export function forCleared(cleared: string, signedIn: string | null, of: unknown): boolean {
  if (signedIn !== null && !(of === cleared && signedIn !== cleared)) return false;
  if (of !== undefined && of !== cleared) throw new Error("Another account is signed in now, so nothing was changed.");
  return true;
}

/** The keep of a roll, alone. Throws where there is nothing to keep (a deletion, a line of history, or nothing). */
export function keptPart(roll: unknown): Pick<EcashRoll, "keep" | "destroy"> {
  const keep = (roll as Partial<EcashRoll> | null)?.keep;
  if (!Array.isArray(keep) || keep.length === 0 || !keep.some((token) => Array.isArray(token?.proofs) && token.proofs.length > 0)) throw new Error(CLEARED_KEEP_REFUSED);
  return { keep, destroy: [] };
}

/** How many sats a keep holds, for the words where no relay took it. */
export function keptSats(keep: EcashRoll["keep"]): number {
  let sum = 0;
  for (const token of keep) for (const proof of Array.isArray(token?.proofs) ? token.proofs : []) if (Number.isSafeInteger(proof?.amount) && proof.amount > 0) sum += proof.amount;
  return sum;
}

/** The words where no relay took a keep after clearing: the amount, and where to look. Never that it was saved. */
export function notKeptWords(sats: number): string {
  return `No relay took the ${sats} ${sats === 1 ? "sat" : "sats"} just received, and this browser's BitLogin data was cleared, so they aren't kept here either. Sign in again, then use "Restore from the mints" in your wallet.`;
}
