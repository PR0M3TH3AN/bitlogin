/**
 * What a payment is about to ask a mint to make, written down before it is asked (2026-12-21).
 *
 * The new proofs of a split, and the change of a payment, are made from numbers this wallet picks. Those are sealed here
 * first, so a payment can be picked up wherever it stopped: what the mint signed for them is asked of it again at the
 * next opening of the wallet (NUT-09), and kept then.
 *
 * In this browser only, under the account's own key and sealed to it: it matters for the moment of one payment, and no
 * other device could tell a payment still going from one cut off.
 */
import type { NostrSigner } from "@bitlogin/core/account";
import type { KeyValueStore } from "@bitlogin/core/storage";
import { cleanMint } from "../ecash/nip60.js";
import { workerLock } from "./ecashLanes.js";

export interface EcashBegun {
  /** A name for this one request, random. */
  id: string;
  mint: string;
  /** Seconds since 1970. */
  at: number;
  /** The library's own form of each output (`OutputData.serialize`), read back by it alone. */
  outputs: unknown[];
}
export type BegunChange = { add: EcashBegun } | { done: string } | Record<string, never>;

const KEY = "bitlogin:ecash-begun:v1:";
/** A mint still asked about one after this long won't have anything for it. */
export const BEGUN_KEPT_S = 30 * 86_400;
const MOST = 60;
const OUTPUTS_MOST = 120;

function clean(input: unknown): EcashBegun | null {
  const b = input as Partial<Record<keyof EcashBegun, unknown>> | null;
  if (!b || typeof b !== "object" || typeof b.id !== "string" || !/^[0-9a-f-]{8,64}$/u.test(b.id)) return null;
  const mint = cleanMint(b.mint);
  if (!mint || typeof b.at !== "number" || !Number.isFinite(b.at) || !Array.isArray(b.outputs) || b.outputs.length < 1 || b.outputs.length > OUTPUTS_MOST) return null;
  return { id: b.id, mint, at: b.at, outputs: b.outputs };
}

/** Add one, let one go, or neither; and what is held after it. Throws where one can't be written: then nothing is asked of a mint. */
export async function ecashBegun(deps: { signer: NostrSigner; store: KeyValueStore; now?: number }, change: unknown): Promise<EcashBegun[]> {
  const { signer, store } = deps;
  const me = signer.getPublicKey();
  const c = (change ?? {}) as { add?: unknown; done?: unknown };
  const now = deps.now ?? Date.now() / 1000;
  const run = async (): Promise<EcashBegun[]> => {
    // Each sealed by itself: one that can't be read takes no other with it, and none is too long to seal.
    const raw = await store.get(KEY + me);
    let kept: { id: string; at: number; sealed: string }[] = [];
    try {
      kept = raw ? (JSON.parse(raw) as typeof kept) : [];
    } catch {
      kept = [];
    }
    if (!Array.isArray(kept)) kept = [];
    const before = kept.length;
    kept = kept.filter((one) => typeof one?.id === "string" && typeof one.sealed === "string" && one.id !== c.done && now - one.at < BEGUN_KEPT_S);
    if (c.add !== undefined) {
      const one = clean(c.add);
      if (!one) throw new Error("That is not something this wallet can write down.");
      if (kept.length >= MOST) throw new Error("Too many payments are still being looked into. Open your wallet, then try again.");
      kept.push({ id: one.id, at: one.at, sealed: signer.nip44Encrypt(me, JSON.stringify(one)) });
    }
    if (c.add !== undefined || kept.length !== before) await store.set(KEY + me, JSON.stringify(kept));
    return kept.flatMap(({ sealed }) => {
      try {
        const one = clean(JSON.parse(signer.nip44Decrypt(me, sealed)));
        return one ? [one] : [];
      } catch {
        return [];
      }
    });
  };
  const lock = workerLock();
  return lock ? lock(`bitlogin:ecash-begun:${me}`, run) : run();
}
