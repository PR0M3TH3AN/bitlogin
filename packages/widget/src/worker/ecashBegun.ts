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
import { sameAccount } from "./ecashStore.js";
import { workerLock } from "./ecashLanes.js";

export interface EcashBegun {
  /** A name for this one request, random. */
  id: string;
  mint: string;
  /** Seconds since 1970. */
  at: number;
  /** The library's own form of each output (`OutputData.serialize`), read back by it alone. */
  outputs: unknown[];
  /** For a payment, the mint's own id for it. A split has none. */
  quote?: string;
  /** For a payment, the sats that leave the wallet with it, before any change: what a line of history is worked out from. */
  sent?: number;
  /** Its line of history is written, or was about to be: never written again, nor said. */
  told?: true;
  /** When the mint was first asked about it with nothing settled by that. Never set where it wasn't asked. */
  asked?: number;
  /** Whose it is, by public key: said by the worker with each one read, never written down. */
  of?: string;
}
export interface BegunChange {
  /** Whose wallet it is for: refused where another account is signed in by now. */
  of?: string;
  add?: EcashBegun;
  /** Settled: let go. Nothing else ever lets one go but `empty`, below, where room is needed. */
  done?: string[];
  /** Marked before their line of history is written, so a page that closes in between leaves a line out, never one twice. */
  told?: string[];
  /** Asked about, and still open. `empty`: the mint has nothing for it now, so it may make room for another. */
  looked?: { id: string; empty: boolean }[];
}

const KEY = "bitlogin:ecash-begun:v1:";
/** From here on, one the mint has nothing for makes room. */
export const BEGUN_ROOM = 60;
/** And here one more isn't taken: far beyond what failed payments leave, as those make room. */
export const BEGUN_MOST = 300;
const OUTPUTS_MOST = 120;

interface Kept {
  id: string;
  sealed: string;
  asked?: number;
  empty?: true;
  told?: true;
}

function clean(input: unknown): EcashBegun | null {
  const b = input as Partial<Record<keyof EcashBegun, unknown>> | null;
  if (!b || typeof b !== "object" || typeof b.id !== "string" || !/^[0-9a-f-]{8,64}$/u.test(b.id)) return null;
  const mint = cleanMint(b.mint);
  if (!mint || typeof b.at !== "number" || !Number.isFinite(b.at) || !Array.isArray(b.outputs) || b.outputs.length < 1 || b.outputs.length > OUTPUTS_MOST) return null;
  if (b.quote !== undefined && (typeof b.quote !== "string" || !b.quote || b.quote.length > 200)) return null;
  const sent = Number.isSafeInteger(b.sent) && (b.sent as number) > 0 ? (b.sent as number) : 0;
  return { id: b.id, mint, at: b.at, outputs: b.outputs, ...(b.quote ? { quote: b.quote } : {}), ...(sent ? { sent } : {}) };
}

/**
 * Change what is held, and say what is held after it. Throws where a new one can't be written: then nothing is asked of
 * a mint. Age never lets one go here: only the wallet does, once the mint was asked (ecash/wallet.ts, `mend`).
 */
export async function ecashBegun(deps: { signer: NostrSigner; store: KeyValueStore; now?: number }, change: unknown): Promise<EcashBegun[]> {
  const { signer, store } = deps;
  const me = signer.getPublicKey();
  const c = (change ?? {}) as { of?: unknown; add?: unknown; done?: unknown; looked?: unknown; told?: unknown };
  sameAccount(signer, c.of);
  const run = async (): Promise<EcashBegun[]> => {
    // Each sealed by itself: one that can't be read takes no other with it, and none is too long to seal.
    const raw = await store.get(KEY + me);
    let kept: Kept[] = [];
    try {
      const read: unknown = raw ? JSON.parse(raw) : [];
      if (Array.isArray(read)) kept = (read as Kept[]).filter((one) => typeof one?.id === "string" && typeof one.sealed === "string");
    } catch {
      kept = [];
    }
    const done = new Set(Array.isArray(c.done) ? c.done : []);
    if (done.size) kept = kept.filter((one) => !done.has(one.id));
    const told = new Set(Array.isArray(c.told) ? c.told : []);
    for (const one of kept) if (told.has(one.id)) one.told = true;
    for (const look of Array.isArray(c.looked) ? (c.looked as { id?: unknown; empty?: unknown }[]) : []) {
      const one = kept.find((k) => k.id === look?.id);
      if (!one) continue;
      one.asked ??= deps.now ?? Date.now() / 1000;
      if (look.empty === true) one.empty = true;
      else delete one.empty;
    }
    if (c.add !== undefined) {
      const one = clean(c.add);
      if (!one) throw new Error("That is not something this wallet can write down.");
      while (kept.length >= BEGUN_ROOM) {
        const room = kept.findIndex((k) => k.empty === true);
        if (room < 0) break;
        kept.splice(room, 1);
      }
      if (kept.length >= BEGUN_MOST) throw new Error("Too many payments are still being looked into.");
      kept.push({ id: one.id, sealed: signer.nip44Encrypt(me, JSON.stringify(one)) });
    }
    if (c.add !== undefined || done.size || told.size || c.looked !== undefined) await store.set(KEY + me, JSON.stringify(kept));
    return kept.flatMap(({ sealed, asked, told: said }) => {
      try {
        const one = clean(JSON.parse(signer.nip44Decrypt(me, sealed)));
        return one ? [{ ...one, ...(typeof asked === "number" ? { asked } : {}), ...(said === true ? { told: true as const } : {}), of: me }] : [];
      } catch {
        return [];
      }
    });
  };
  const lock = workerLock();
  return lock ? lock(`bitlogin:ecash-begun:${me}`, run) : run();
}
