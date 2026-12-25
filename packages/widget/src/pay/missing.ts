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

/** What a purchase came to when it was last shown: its price, and with the most sending can cost, where that was known. */
export interface CameTo {
  price: number;
  most: number | null;
}
/** Whether an order quoted before may go on: only at the price its seller asks now. Else a new one is made, at that price. */
export const goesOn = <T extends { asked: number }>(before: T | null | undefined, priceSats: number): T | null => (before && before.asked === priceSats ? before : null);

/** Back at a purchase whose sum isn't what it was: said, with both. "" where it is the same, or costs less to send. */
export function changedWords(before: CameTo | null | undefined, now: CameTo): string {
  const sats = (n: number): string => `${n.toLocaleString("en-US")} ${n === 1 ? "sat" : "sats"}`;
  if (!before) return "";
  if (before.price !== now.price) return `The price changed while you were away: it was ${sats(before.price)}, and is ${sats(now.price)} now.`;
  if (before.most !== null && now.most !== null && now.most > before.most) return `The fees changed while you were away: with them it was up to ${sats(before.most)}, and is up to ${sats(now.most)} now.`;
  return "";
}

/**
 * What a purchase says once its site has stopped waiting: in place of Pay, which could do nothing any more. `paid`: what
 * was paid for it before, and what is left. It is never said to buy again there: the next Buy goes on with that same
 * order, by the id kept with the account, or by the seller's service, which names the one with money in it.
 */
export function lateWords(added: boolean, paid: { before: number; left: number } = { before: 0, left: 0 }): string {
  if (paid.before > 0 && paid.left === 0) return "You've already paid for this. The site has stopped waiting, so go back to it and press Buy to finish. You won't pay again.";
  if (paid.before > 0) return `${added ? "Your sats are here, and the site has stopped waiting." : "The site has stopped waiting."} What you paid before still counts: go back to it and press Buy to pay the rest.`;
  return added ? "Your sats are here. The site has stopped waiting, so go back to it and press Buy again." : "The site has stopped waiting, so nothing was paid just now. Go back to it and press Buy again.";
}
