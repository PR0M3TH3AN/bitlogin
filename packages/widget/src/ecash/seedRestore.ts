/**
 * Restore from the mints: what a mint still owes this seed, found with no relay at all (docs/ecash-seed-counter.md,
 * rule 3). The worker makes the blinded messages to ask about and unblinds what the mint hands back (2026-11-25, the
 * review's finding 3): the page never holds what unblinds a counter it asked about. It keeps what is unspent.
 *
 * Every keyset the mint lists in sats, active or not (the review's finding 1: sats added under a keyset the mint has
 * since rotated away from are still its to restore). In each, the 32 lanes, looked through from their start:
 * - a lane where nothing is found in its first 100 counters is empty, and is left there;
 * - a lane where something is found is followed 300 past the last counter signed, the library's own gap, well beyond
 *   what crashes can leave (rule 1);
 * - where the wallet record names a highest counter for the lane, at least that far, gaps and all (finding 2).
 * And the trial counters (finding 5), from their start, followed 100 past the last found: the proof a trial ends with
 * is made at one of them.
 */
import { Amount, CheckStateEnum, type Proof, type Wallet } from "@cashu/cashu-ts";
import { isPartTaken, LANES, laneEnd, laneStart, TRIAL_FROM, TRIAL_TO } from "./seedLanes.js";
import { keysetGiven, type SeedWorker } from "./seededMint.js";
import type { FoundAt } from "../worker/ecashSeed.js";

/** How far an empty lane is looked into, and how far past the last found a used one is followed. */
export const EMPTY_LANE = 100;
export const PAST_LAST = 300;
const BATCH = 100;

export interface RestoreDeps {
  wallet: Wallet;
  seed: SeedWorker;
  /** The highest counter the wallet record names for each lane of a keyset, where it does. Restore needs no relay. */
  highest?: (keysetId: string) => Partial<Record<number, number>>;
  /** The only keysets to ask this mint about: any other it lists is left alone. */
  only?: ReadonlySet<string>;
}

export interface Restored {
  /** Unspent, as the mint says. */
  proofs: Proof[];
  /** For each keyset and lane where something was found, one past the last counter signed. */
  next: Record<string, Record<number, number>>;
  /** How many blinded messages the mint was asked about, in all. */
  asked: number;
  /** The keysets looked through. */
  keysets: string[];
  /** Signatures the mint gave no proof for (DLEQ): left, not restored (the third review: one of them no longer stops the rest). */
  skipped: number;
  /** Keysets left alone, as not this mint's to be asked about: nothing was asked about them. */
  left: string[];
}

/** What a mint that doesn't prove its signatures is told, and why restore isn't offered there. */
export const NO_DLEQ = "This mint doesn't prove what it signs, so restoring from it from your key isn't offered. Its sats are kept on relays.";
/** How many signatures go to the worker at once to be checked and unblinded (the review's second finding 2). */
const UNBLIND_BATCH = 500;

export async function restoreFromMint(deps: RestoreDeps): Promise<Restored> {
  const { wallet } = deps;
  // Only a mint that says it proves what it signs (NUT-12): the worker unblinds nothing it can't check.
  const info = (await wallet.mint.getInfo()) as unknown as { nuts?: Record<string, { supported?: boolean } | undefined> };
  if (info.nuts?.["12"]?.supported !== true) throw Object.assign(new Error(NO_DLEQ), { code: "no-dleq" });
  const keysets = wallet.keyChain.getKeysets().filter((k) => k.unit === "sat" && k.hasHexId);
  const proofs: Proof[] = [];
  const next: Record<string, Record<number, number>> = {};
  let asked = 0;
  let skipped = 0;
  const left: string[] = [];

  for (const listed of keysets) {
    // Whether it is this mint's own, before the mint is asked anything about it: the worker says.
    const own = (!deps.only || deps.only.has(listed.id)) && (await deps.seed.blinded(listed.id, 1, 1).then(() => true, (err: unknown) => (isPartTaken(err) ? false : Promise.reject(err))));
    if (!own) {
      left.push(listed.id);
      continue;
    }
    const keyset = await wallet.keyChain.ensureKeysetKeys(listed.id);
    const id = keyset.id;
    const found: FoundAt[] = [];
    /** Follow a run of counters from `start` until `limit(last)` says stop: what was signed is gathered. */
    const follow = async (start: number, end: number, limit: (last: number | null) => number): Promise<number | null> => {
      let at = start;
      let last: number | null = null;
      for (;;) {
        const stop = Math.min(limit(last), end + 1);
        if (at >= stop) break;
        const count = Math.min(BATCH, stop - at);
        const blinded = await deps.seed.blinded(id, at, count);
        asked += blinded.length;
        if (blinded.length) {
          const { outputs, signatures } = await wallet.mint.restore({ outputs: blinded.map((b) => ({ amount: Amount.from(1), id: b.id, B_: b.B_ })) as never });
          const byB = new Map(outputs.map((o, i) => [o.B_, signatures[i]!]));
          for (const b of blinded) {
            const sig = byB.get(b.B_);
            if (!sig) continue;
            const dleq = (sig as { dleq?: { e?: unknown; s?: unknown } }).dleq;
            // Not proved: left, and counted. Where it is in a lane, the lane still counts as used.
            if (typeof dleq?.e !== "string" || typeof dleq?.s !== "string") {
              skipped++;
              last = Math.max(last ?? 0, b.counter);
              continue;
            }
            found.push({ counter: b.counter, amount: Number(sig.amount), C_: sig.C_, dleq: { e: dleq.e, s: dleq.s } });
            last = Math.max(last ?? 0, b.counter);
          }
        }
        at += count;
      }
      return last;
    };
    const known = deps.highest?.(id) ?? {};
    for (let lane = 0; lane < LANES; lane++) {
      const start = laneStart(lane);
      const atLeast = known[lane] ?? 0;
      const last = await follow(start, laneEnd(lane), (l) => (l === null ? Math.max(start + EMPTY_LANE, atLeast + 1) : Math.max(l + 1 + PAST_LAST, atLeast + 1)));
      if (last !== null) (next[id] ??= {})[lane] = last + 1;
    }
    await follow(TRIAL_FROM, TRIAL_TO, (l) => (l === null ? TRIAL_FROM + EMPTY_LANE : l + 1 + EMPTY_LANE));
    if (found.length) {
      const given = keysetGiven(keyset);
      for (let i = 0; i < found.length; i += UNBLIND_BATCH) proofs.push(...(await deps.seed.unblind(id, given, found.slice(i, i + UNBLIND_BATCH))));
    }
  }
  // What the mint has signed may have been spent since: only what it says is unspent is kept.
  // Asked again, once, where the answer was lost to the network: after a long restore a mint may have dropped the
  // kept-alive connection. Only a network error; a mint's own refusal is its answer.
  const check = () => wallet.checkProofsStates(proofs);
  const states = proofs.length ? await check().catch((err: unknown) => (isNetworkError(err) ? check() : Promise.reject(err))) : [];
  return { proofs: proofs.filter((_, i) => states[i]?.state !== CheckStateEnum.SPENT), next, asked, keysets: keysets.map((k) => k.id).filter((id) => !left.includes(id)), skipped, left };
}

/** A request that never got an answer from the mint: a dropped or reset connection, not a mint's refusal. */
export function isNetworkError(err: unknown): boolean {
  const e = err as { name?: string; cause?: unknown; status?: number } | null;
  if (!e || typeof e !== "object" || typeof e.status === "number") return false;
  return e.name === "NetworkError" || e.name === "TypeError" || (e.cause instanceof Error && e.cause.name === "TypeError");
}

/** How far back in this browser's own lane one top-up is looked for: many more than were made since it. */
export const LATELY = 300;
/**
 * Finish one top-up whose sats this browser asked for from the seed, and never kept: its page went while the mint was
 * answering. Not a restore: only this browser's own lane, from the newest counter back, only until `amount` is found.
 * What is unspent and not `held` is handed back.
 */
export async function lastFromSeed(deps: { wallet: Wallet; seed: SeedWorker; amount: number; held: (secret: string) => boolean; /** Whether a keyset is this mint's to be asked about (seedLanes.ts, `whoseKeysets`). */ own?: (keysetId: string) => boolean }): Promise<Proof[]> {
  const { wallet, seed } = deps;
  const out: Proof[] = [];
  for (const listed of wallet.keyChain.getKeysets().filter((k) => k.unit === "sat" && k.hasHexId)) {
    if (deps.own && !deps.own(listed.id)) continue;
    const mine = await seed.lane(listed.id);
    if (!mine) continue;
    const keyset = await wallet.keyChain.ensureKeysetKeys(listed.id);
    const floor = Math.max(laneStart(mine.lane), mine.next - LATELY);
    for (let end = mine.next; end > floor; ) {
      const from = Math.max(floor, end - BATCH);
      const blinded = await seed.blinded(keyset.id, from, end - from);
      end = from;
      if (blinded.length === 0) continue;
      const { outputs, signatures } = await wallet.mint.restore({ outputs: blinded.map((b) => ({ amount: Amount.from(1), id: b.id, B_: b.B_ })) as never });
      const counters = new Map(blinded.map((b) => [b.B_, b.counter]));
      const found = outputs.flatMap((o, i): FoundAt[] => {
        const [counter, sig] = [counters.get(o.B_), signatures[i]];
        const dleq = (sig as { dleq?: { e?: unknown; s?: unknown } } | undefined)?.dleq;
        // Not proved: left, as a restore leaves it.
        return counter === undefined || !sig || typeof dleq?.e !== "string" || typeof dleq.s !== "string" ? [] : [{ counter, amount: Number(sig.amount), C_: sig.C_, dleq: { e: dleq.e, s: dleq.s } }];
      });
      if (found.length === 0) continue;
      const made = (await seed.unblind(keyset.id, keysetGiven(keyset), found)).filter((proof) => !deps.held(proof.secret));
      if (made.length === 0) continue;
      const states = await wallet.checkProofsStates(made);
      if (states.length !== made.length) throw new Error("the mint answered for other proofs");
      out.push(...made.filter((_, i) => states[i]!.state === CheckStateEnum.UNSPENT));
      if (out.reduce((sum, proof) => sum + Number(proof.amount), 0) >= deps.amount) return out;
    }
  }
  return out;
}
