/**
 * A purchase the selling service doesn't hand out any more: its seller cancelled it, or the service took it back
 * (docs/paying.md). It is final for the buyer until the service says otherwise, and the service's newest answer always
 * takes the place of the one before, both ways. "revoked" in the service's list is not this: such a one may still open.
 */
import { cleanCoordinate, cleanWords } from "./listing.js";

const HEX64 = /^[0-9a-f]{64}$/u;
const ORDER = /^order_[A-Za-z0-9_-]{12,80}$/u;
/** Unix seconds a day can be said for: from 2001 to 2286. */
const readable = (at: unknown): at is number => typeof at === "number" && Number.isSafeInteger(at) && at >= 1_000_000_000 && at < 10_000_000_000;

export interface ClosedPurchase {
  /** The order that was closed. It may be another one for the same thing than was asked about. */
  order: string;
  /** Who closed it. "": a word that isn't known here. */
  by: "seller" | "bitunlock" | "";
  /** When, in seconds. 0: not said in a way that can be read. */
  at: number;
  /** The service's own reason, as plain words. Never a seller's. */
  reason: string;
  /** The account that answers questions about it, by key, where the service names one. */
  askUs: string;
}

/** Read `closed` as a service gave it. Null where there is none. What can't be read of it is left out, never guessed. */
export function cleanClosed(input: unknown): ClosedPurchase | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const c = input as { orderId?: unknown; order?: unknown; by?: unknown; at?: unknown; reason?: unknown; askUs?: unknown };
  const order = c.orderId ?? c.order;
  const by = c.by === "seller" || c.by === "bitunlock" ? c.by : "";
  return {
    order: typeof order === "string" && ORDER.test(order) ? order : "",
    by,
    at: readable(c.at) ? c.at : 0,
    reason: by === "bitunlock" ? cleanWords(typeof c.reason === "string" ? c.reason.replace(/\s+/gu, " ") : "", 200) : "",
    askUs: typeof c.askUs === "string" && HEX64.test(c.askUs) ? c.askUs : ""
  };
}

/** A day, as the person's own browser writes one. */
const dayOf = (seconds: number): string => new Date(seconds * 1000).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });

/** Why it can't be opened, in BitUnlock's own words. What a seller says of the money is the seller's word. */
export function closedWords(closed: ClosedPurchase, day = dayOf): string {
  const on = closed.at ? ` on ${day(closed.at)}` : "";
  if (closed.by === "seller") return `The seller cancelled this purchase${on} and says your money was returned. It can't be opened here any more.`;
  if (closed.by === "bitunlock") return `BitUnlock took this purchase back${on}.${closed.reason ? ` Why: ${closed.reason}` : ""} It can't be opened here any more.`;
  return "This purchase was closed and can't be opened any more.";
}

/** What was last heard of one purchase, as it is kept with the account. */
export interface HeardPurchase {
  order: string;
  listing: string;
  title: string;
  /** Null: it was closed, and was given back. */
  closed: ClosedPurchase | null;
  /** When the service said so, in seconds. */
  heard: number;
  /** What was paid toward it, in sats, where this account knows it. Kept, since its order is let go. */
  paid?: number;
}

export function cleanHeard(input: unknown): HeardPurchase | null {
  const h = input as { order?: unknown; listing?: unknown; title?: unknown; closed?: unknown; heard?: unknown; paid?: unknown } | null;
  const listing = cleanCoordinate(h?.listing);
  if (!h || !listing || typeof h.order !== "string" || !ORDER.test(h.order) || !readable(h.heard)) return null;
  const closed = cleanClosed(h.closed);
  if (!closed && h.closed !== null) return null;
  const paid = typeof h.paid === "number" && Number.isSafeInteger(h.paid) && h.paid > 0 ? h.paid : 0;
  return { order: h.order, listing, title: typeof h.title === "string" ? h.title.slice(0, 80) : "", closed: closed && { ...closed, order: h.order }, heard: h.heard, ...(paid ? { paid } : {}) };
}

/** A closed purchase of this listing, where what was last heard is that. There may be another that opens: something for a time is bought again. */
export const closedFor = (heard: readonly HeardPurchase[] | undefined, listing: string): ClosedPurchase | null => heard?.find((one) => one.closed && one.listing === listing)?.closed ?? null;
/** Whether the purchase this receipt is of was last heard to be closed: by its own order, never by its listing. */
export const receiptClosed = (heard: readonly HeardPurchase[] | undefined, receipt: { order: string }): boolean => !!heard?.some((one) => one.closed && one.order === receipt.order);
