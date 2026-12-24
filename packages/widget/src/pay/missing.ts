/**
 * What is still missing before something can be paid (docs/paying.md PY18): the sum "Add sats" opens with.
 *
 * The mint that pays is asked what each part costs to send, and what it holds free is taken off. Where that can't be
 * known yet (no wallet, or a mint that doesn't answer), it is a guess that is rather too much than too little, and it
 * says so: `sure` is false. What is left over stays the person's. Nothing here spends.
 */
import type { EcashWalletApi } from "../ecash/wallet.js";

/** One payment to be made: its invoice, and what it asks. */
export interface DuePart {
  invoice: string;
  sats: number;
}
export interface Missing {
  /** The mint that would pay. Empty where there is none yet. */
  mint: string;
  /** What is to be paid, without what sending it costs. */
  price: number;
  /** The most sending it can cost: routing, and what the mint takes for itself. */
  costs: number;
  /** What that mint holds and can use now. */
  free: number;
  /** How many sats to add there. 0: there is enough. */
  sats: number;
  /** Whether the mint said what it costs. */
  sure: boolean;
}
type Asked = Pick<EcashWalletApi, "quote" | "free" | "mintFees" | "state">;

/** A guess at what sending costs, for each part: two in a hundred and never under five sats, and ten for the mint. */
export const guessCosts = (parts: readonly DuePart[]): number => parts.reduce((sum, part) => sum + Math.max(5, Math.ceil(part.sats / 50)), 0) + (parts.length ? 10 : 0);

export async function whatIsMissing(wallet: Asked, parts: readonly DuePart[], at?: string): Promise<Missing> {
  const price = parts.reduce((sum, part) => sum + part.sats, 0);
  let mint = at || "";
  try {
    if (wallet.state().mints.length > 0) {
      let costs = 0;
      for (const part of parts) {
        const quoted = await wallet.quote(part.invoice, mint || undefined);
        // The mint reads another amount than the plan says: nothing is worked out from either.
        if (quoted.amount !== part.sats) throw new Error("The amounts differ.");
        mint = quoted.mint;
        costs += quoted.feeReserve;
      }
      if (mint) {
        costs += await wallet.mintFees(mint, parts.map((part) => part.sats), true);
        const free = wallet.free(mint);
        return { mint, price, costs, free, sats: Math.max(0, price + costs - free), sure: true };
      }
    }
  } catch {
    /* a guess, below */
  }
  const free = mint ? wallet.free(mint) : 0;
  const costs = guessCosts(parts);
  const least = Math.max(0, price + costs - free);
  return { mint, price, costs, free, sats: Math.ceil(least / 10) * 10, sure: false };
}
