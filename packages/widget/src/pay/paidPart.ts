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

const HEX64 = /^[0-9a-f]{64}$/u;
const PARTS_MOST = 20;

export function cleanPaidPart(input: unknown): PaidPart | null {
  const p = input as Partial<Record<keyof PaidPart, unknown>> | null;
  if (!p || typeof p !== "object" || typeof p.hash !== "string" || !HEX64.test(p.hash)) return null;
  if (p.role !== "seller" && p.role !== "service" && p.role !== "share" && p.role !== "other") return null;
  if (typeof p.sats !== "number" || !Number.isSafeInteger(p.sats) || p.sats <= 0) return null;
  return { hash: p.hash, role: p.role, to: typeof p.to === "string" && HEX64.test(p.to) ? p.to : "", sats: p.sats, proof: typeof p.proof === "string" && HEX64.test(p.proof) ? p.proof : "" };
}

/** One entry for each invoice paid; a proof that comes later is added to its entry. */
export function cleanPaidParts(input: unknown): PaidPart[] {
  const kept = new Map<string, PaidPart>();
  for (const part of (Array.isArray(input) ? input : []).map(cleanPaidPart)) {
    if (part) kept.set(part.hash, { ...part, proof: part.proof || kept.get(part.hash)?.proof || "" });
  }
  return [...kept.values()].slice(-PARTS_MOST);
}

export const samePart = (leg: { role: string; to?: string; sats: number }, part: PaidPart): boolean => leg.role === part.role && (leg.to ?? "") === part.to && leg.sats === part.sats;
