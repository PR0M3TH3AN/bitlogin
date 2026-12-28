/**
 * An order whose every part is paid is collected, whatever its listing says now: withdrawn, changed, or gone from the
 * relays. Only paying needs a listing. Nothing here is given a wallet, a price or an invoice, so nothing here can pay.
 *
 * It is collected by itself only where that does nothing but hand over what is ready: the order and the seller's own
 * signed listing both say the delivery mode is "static".
 * Where a provider would start work, or it isn't known, the person presses for it, and is told so first.
 */
import { deliveryModeOf } from "./listing.js";
import { PurchaseError, unlockPaid, type UnlockClient } from "./unlock.js";
import type { PaidPart } from "./paidPart.js";

/** What finishing does: hands over what is ready, starts somebody's work, or isn't known (said by nobody, or two ways). */
export type Finishing = "static" | "execution" | "unknown";
/** An order as BitLogin keeps it (worker/paySettings.ts): what is read of it here. */
export interface KeptOrder {
  order: string;
  listing: string;
  at: number;
  paid?: readonly PaidPart[];
}
/** All a collection may use of the service's client: there is no way to pay among it. */
export type CollectClient = Pick<UnlockClient, "paidUp" | "unlock">;

/**
 * The order's own word, and the listing's. "static" only where both say so: a service may fill in its default where a
 * seller said nothing, and a listing may have changed since. Either alone may say that work starts. Where they differ,
 * neither is believed.
 */
export function finishing(said: string, tagged: string): Finishing {
  if (said === tagged) return said === "static" || said === "execution" ? said : "unknown";
  return (said === "execution" && !tagged) || (tagged === "execution" && !said) ? "execution" : "unknown";
}

export interface PaidOrder {
  sats: number;
  finishing: Finishing;
}
/** The order, where every part of it is paid; null where one isn't. Throws where the service can't be asked. */
export async function paidOrder(client: CollectClient, kept: KeptOrder, listingEvent: unknown): Promise<PaidOrder | null> {
  const paid = await client.paidUp(kept.listing, kept.order, (kept.paid ?? []) as PaidPart[]);
  return paid ? { sats: paid.sats, finishing: finishing(paid.mode, deliveryModeOf(listingEvent, kept.listing)) } : null;
}

/** How long a question to the person waits for the listing: it only settles which words are said. */
export const LISTING_WAIT_MS = 2500;
/** The listing if it is found soon, else null: slow relays never keep the person from "Finish this purchase?". */
export async function seenSoon(look: Promise<unknown>, ms = LISTING_WAIT_MS): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([look.catch(() => null), new Promise<null>((late) => (timer = setTimeout(() => late(null), ms)))]);
  } finally {
    clearTimeout(timer);
  }
}

/** Collect one by itself, asked once: null where it isn't paid, needs a press, or the service won't just now. The order is kept then. Throws only where it can't be opened any more (`closed`). */
export async function collectAlone(client: CollectClient, kept: KeptOrder, listingEvent: () => Promise<unknown>, still: () => boolean = () => true): Promise<Awaited<ReturnType<UnlockClient["unlock"]>> | null> {
  try {
    const paid = await paidOrder(client, kept, await listingEvent().catch(() => null));
    if (paid?.finishing !== "static" || !still()) return null;
    return await unlockPaid(client, kept.listing, kept.order);
  } catch (err) {
    // Final, and said as what it is: this one isn't asked for again by itself.
    if (err instanceof PurchaseError && err.code === "closed") throw err;
    return null;
  }
}

const WEEK_S = 7 * 86_400;
/** What is said before the press that finishes a paid order. */
export function finishWords(mode: Finishing, at: number, now = Date.now() / 1000): string {
  if (mode === "static") return "It is paid in full. Nothing more is charged.";
  if (mode === "unknown") return "This finishes your purchase. If the seller makes something for you, that starts now.";
  return `This starts the work you paid for.${now - at > WEEK_S ? " The result may take a while, and it may be out of date if you ordered long ago." : ""}`;
}
