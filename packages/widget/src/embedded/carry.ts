/**
 * Carrying a guest from BitPortal's old address to its new one (2026-12-07; the owner: "bitportal.network is the main
 * one going forward"; the orchestrator's yes to this design, without a press). Only these exact addresses, never a
 * world: BitLogin's frame under the old portal seals, and its frame under the new portal opens.
 */
/** Where a guest may be sealed for carrying: the old portal. */
export const CARRY_FROM: readonly string[] = ["https://portal.bitblocks.network"];
/** Where a carried guest may be opened and kept: the new portal and its www name. */
export const CARRY_TO: readonly string[] = ["https://bitportal.network", "https://www.bitportal.network"];
/** The family a guest is kept under, on each side. */
export const CARRY_FROM_FAMILY = "https://*.bitblocks.network";
export const CARRY_TO_FAMILY = "https://*.bitportal.network";

/** Why a carry step is refused, where something true can be said to BitPortal's page. */
export type CarryRefusal = "address" | "none" | "taken" | "slow" | "expired" | "box";

/** A sealed box as it travels: NIP-44 from a throwaway sender. Nothing else is read. */
export function readCarried(input: unknown): { senderPublicKey: string; payload: string } | null {
  const s = input as { senderPublicKey?: unknown; payload?: unknown } | null;
  if (!s || typeof s !== "object" || typeof s.senderPublicKey !== "string" || !/^[0-9a-f]{64}$/u.test(s.senderPublicKey)) return null;
  if (typeof s.payload !== "string" || s.payload.length === 0 || s.payload.length > 4000) return null;
  return { senderPublicKey: s.senderPublicKey, payload: s.payload };
}
