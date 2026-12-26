/**
 * A part of a purchase the wallet says was paid, kept with its order (worker/paySettings.ts) until the purchase is
 * finished: the selling service may not have counted it yet, and may have put a new invoice in the paid one's place.
 */
export interface PaidPart {
  /** The invoice that was paid, by its payment hash. */
  hash: string;
  /** Who it went to, as the plan names them: the same part under a new invoice has another hash and the same payee. */
  role: "seller" | "service" | "share" | "other";
  to: string;
  sats: number;
  /** The proof of payment, where the mint gave one. */
  proof: string;
}

/**
 * A part the wallet was about to ask a mint to pay, written down first: which mint, and the mint's own id for the
 * payment. If the mint never says how it ended, or the page is closed, it can be asked again with these.
 */
export interface TriedPart {
  hash: string;
  role: PaidPart["role"];
  to: string;
  sats: number;
  mint: string;
  quote: string;
  /** When it was written down, in seconds. Left out of one kept before 2026-12-22. */
  at?: number;
}

/**
 * For this long after a payment was asked for, a mint's "not paid" isn't taken as the end of it: where the connection
 * was cut, the request may still be on its way to the mint, which hasn't begun and can yet pay.
 */
export const UNPAID_SETTLES_S = 60;

const HEX64 = /^[0-9a-f]{64}$/u;
const PARTS_MOST = 20;

export function cleanPaidPart(input: unknown): PaidPart | null {
  const p = input as Partial<Record<keyof PaidPart, unknown>> | null;
  if (!p || typeof p !== "object" || typeof p.hash !== "string" || !HEX64.test(p.hash)) return null;
  if (p.role !== "seller" && p.role !== "service" && p.role !== "share" && p.role !== "other") return null;
  if (typeof p.sats !== "number" || !Number.isSafeInteger(p.sats) || p.sats <= 0) return null;
  return { hash: p.hash, role: p.role, to: typeof p.to === "string" && HEX64.test(p.to) ? p.to : "", sats: p.sats, proof: typeof p.proof === "string" && HEX64.test(p.proof) ? p.proof : "" };
}

export function cleanTriedPart(input: unknown): TriedPart | null {
  const part = cleanPaidPart(input);
  const { mint, quote, at } = (input ?? {}) as { mint?: unknown; quote?: unknown; at?: unknown };
  if (!part || typeof mint !== "string" || mint.length > 300 || !/^https?:\/\/[^\s"'<>\\]+$/u.test(mint) || typeof quote !== "string" || !/^[A-Za-z0-9_-]{1,128}$/u.test(quote)) return null;
  return { hash: part.hash, role: part.role, to: part.to, sats: part.sats, mint, quote, ...(typeof at === "number" && Number.isSafeInteger(at) && at > 0 ? { at } : {}) };
}

/** The latest try of each invoice at each mint. */
export function cleanTriedParts(input: unknown): TriedPart[] {
  const kept = new Map<string, TriedPart>();
  for (const part of (Array.isArray(input) ? input : []).map(cleanTriedPart)) if (part) kept.set(`${part.mint} ${part.quote}`, part);
  return [...kept.values()].slice(-PARTS_MOST);
}

/** One entry for each invoice paid; a proof that comes later is added to its entry. */
export function cleanPaidParts(input: unknown): PaidPart[] {
  const kept = new Map<string, PaidPart>();
  for (const part of (Array.isArray(input) ? input : []).map(cleanPaidPart)) {
    if (part) kept.set(part.hash, { ...part, proof: part.proof || kept.get(part.hash)?.proof || "" });
  }
  return [...kept.values()].slice(-PARTS_MOST);
}

/** Whether a kept purchase has money in it, or may have: a part paid, or one a mint was about to be asked to pay. */
export const hasMoney = (order: { paid?: readonly PaidPart[]; tried?: readonly TriedPart[] }): boolean => (order.paid?.length ?? 0) > 0 || (order.tried?.length ?? 0) > 0;
/** The purchase begun of this listing, of those kept: one with money in it before any other. */
export function begunOf<T extends { listing: string; service: string; paid?: readonly PaidPart[]; tried?: readonly TriedPart[] }>(orders: readonly T[], listing: string, service?: string): T | null {
  const its = orders.filter((o) => o.listing === listing && (service === undefined || o.service === service));
  return its.find(hasMoney) ?? its[0] ?? null;
}

export const samePart = (leg: { role: string; to?: string; sats: number }, part: { role: string; to: string; sats: number }): boolean => leg.role === part.role && (leg.to ?? "") === part.to && leg.sats === part.sats;

/** What a mint says became of a payment it was asked to make. `unknown`: it couldn't be asked, or didn't say. */
export type PaymentEnd = { state: "paid"; proof: string } | { state: "pending" } | { state: "unpaid" } | { state: "unknown" };

/**
 * What became of each part tried and not known to be paid, asked of the mint itself, before the selling service is
 * asked to look again: its look can put a new invoice in the place of one whose payment is still on its way, and the
 * old one's payment would then not be counted. A part that was paid is noted, with its proof. A part the mint says
 * wasn't paid is as good as never tried, once it has had its minute (UNPAID_SETTLES_S). The rest are `open`: nothing may be refreshed or paid until they are known.
 */
export async function whatBecame(
  order: { paid?: readonly PaidPart[]; tried?: readonly TriedPart[] } | null,
  o: { ask(mint: string, quote: string): Promise<PaymentEnd>; notePaid(part: PaidPart): Promise<unknown>; /** Seconds: for a test. */ now?: number }
): Promise<{ paid: PaidPart[]; open: { part: TriedPart; pending: boolean }[] }> {
  const paid = [...(order?.paid ?? [])];
  const open: { part: TriedPart; pending: boolean }[] = [];
  const unsure = (order?.tried ?? []).filter((part) => !paid.some((p) => p.hash === part.hash));
  const ends = await Promise.all(unsure.map((part) => o.ask(part.mint, part.quote).catch((): PaymentEnd => ({ state: "unknown" }))));
  for (const [i, part] of unsure.entries()) {
    const end = ends[i]!;
    if (end.state === "paid") {
      const { mint: _mint, quote: _quote, at: _at, ...rest } = part;
      const known = { ...rest, proof: end.proof };
      paid.push(known);
      await o.notePaid(known).catch(() => {});
    } else if (end.state !== "unpaid" || (part.at !== undefined && Math.abs((o.now ?? Date.now() / 1000) - part.at) < UNPAID_SETTLES_S)) open.push({ part, pending: end.state === "pending" });
  }
  return { paid, open: open.filter(({ part }) => !paid.some((p) => p.hash === part.hash)) };
}

/** What is written down before a mint is asked to pay this part: from the wallet's own quote for it. */
export const triedPart = (leg: { hash: string; role: PaidPart["role"]; to?: string; sats: number }, quoted: { mint: string; quote: unknown }): TriedPart => ({
  hash: leg.hash,
  role: leg.role,
  to: leg.to ?? "",
  sats: leg.sats,
  mint: quoted.mint,
  quote: String((quoted.quote as { quote?: unknown } | null)?.quote ?? ""),
  at: Math.floor(Date.now() / 1000)
});
