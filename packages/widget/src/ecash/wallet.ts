/**
 * The ecash wallet's dealings with a mint (docs/ecash.md): adding sats,
 * taking in a token, and paying a Lightning invoice. This runs on a page of
 * BitLogin's own and nowhere else. It holds tokens in the page's memory for
 * as long as an operation takes; they are kept by the worker
 * (worker/ecashStore.ts), in this browser first and then on relays.
 *
 * The Cashu protocol itself is @cashu/cashu-ts, loaded only when a wallet is
 * opened.
 *
 * Every step that makes new proofs is followed at once by `store.roll`, so
 * nothing new lives only in memory. A payment's are written down before the
 * mint is asked at all (`writtenFirst`), and `mend` picks up one that stopped
 * half way. Where a mint may have taken proofs and
 * the answer never came (a payment that timed out), nothing is thrown away:
 * `reconcile` asks the mint which proofs are spent, the next time the wallet
 * is opened.
 */
import type { PaymentEnd } from "../pay/paidPart.js";
import { cleanInvoice, cleanMint, sumProofs, type EcashProof, type EcashToken } from "./nip60.js";
import type { EcashRoll, EcashState } from "../worker/ecashStore.js";
import type { SeedWorker } from "./seededMint.js";
import type { BegunChange, EcashBegun } from "../worker/ecashBegun.js";

export interface EcashStore {
  load(): Promise<EcashState>;
  /** The browser's own copy, asking no relay. Optional: where there is none, the wallet opens by `load` alone. */
  peek?(): Promise<EcashState>;
  setMints(mints: string[]): Promise<EcashState>;
  /** `sealed`, where the store can say: called once the new proofs are sealed in this browser, before relays. */
  roll(roll: EcashRoll, sealed?: () => void): Promise<EcashState>;
  /** Whether what a mint is about to issue can be kept now. Absent: always. Asked by a claim before the mint is. */
  canKeep?(): Promise<boolean>;
  /**
   * The seed's half in the worker (docs/ecash-seed-counter.md). Where a store has none of these, nothing is ever
   * added by the seed, and every mint stays relay-kept, as before.
   */
  seed?: SeedWorker;
  /** Where a payment's new proofs are written down before a mint is asked for them. Absent: as before it existed. */
  begun?(change: BegunChange): Promise<EcashBegun[]>;
  keepTrial?(trial: { mint: string; keysetId: string; outcome: "passed" | "failed" }): Promise<EcashState>;
}

/** What a trial of a mint came to, as the screen says it. */
export type MintTrialOutcome = { outcome: "passed" | "failed"; cost: number; why?: string } | { outcome: "not-tried"; why: string; cost: 0 };

type Cashu = typeof import("@cashu/cashu-ts");
type OutputDataLike = import("@cashu/cashu-ts").OutputDataLike;
type SerializedOutputData = import("@cashu/cashu-ts").SerializedOutputData;
type CashuWallet = InstanceType<Cashu["Wallet"]>;

let cashu: Promise<Cashu> | null = null;
const lib = (): Promise<Cashu> => (cashu ??= import("@cashu/cashu-ts"));

/** A quote to pay an invoice: what it costs at most, before anything is spent. */
export interface PayQuote {
  mint: string;
  invoice: string;
  /** What the invoice asks, in sats. */
  amount: number;
  /** The most the mint may keep for routing, in sats. What it does not use comes back as change. */
  feeReserve: number;
  /** Opaque: handed back to `pay`. */
  quote: unknown;
}

export interface FundQuote {
  mint: string;
  amount: number;
  /** The Lightning invoice to pay, to add `amount` sats. */
  invoice: string;
  quote: string;
  /** When the mint says the invoice runs out, in seconds since 1970, where it says. */
  expiresAt?: number;
}

export class EcashError extends Error {
  constructor(
    readonly code: "no-wallet" | "not-enough" | "mint" | "not-paid" | "bad-input" | "unsaved" | "signed-out",
    message: string
  ) {
    super(message);
    this.name = "EcashError";
  }
}

const plain = (proofs: readonly { id: string; amount: { toNumber(): number } | number; secret: string; C: string }[]): EcashProof[] =>
  proofs.map((p) => ({ id: p.id, amount: typeof p.amount === "number" ? p.amount : p.amount.toNumber(), secret: p.secret, C: p.C }));

/** How many proofs one state check asks about (NUT-07): well under what mints take. */
const RECONCILE_CHUNK = 100;

/** With no lock to say whether a request is still going in another tab: this old, it isn't. In seconds. */
const BEGUN_ALONE_S = 10 * 60;

/** Proofs that make up exactly this much with their fees, needing no split; null where the mint has to split. */
function exactly(wallet: CashuWallet, need: number, have: EcashProof[]) {
  try {
    const chosen = wallet.sendOffline(need, have, { includeFees: true, exactMatch: true });
    const sum = plain(chosen.send).reduce((total, proof) => total + proof.amount, 0);
    // A locked proof has to be swapped before it can be spent as any other.
    if (chosen.send.some((proof) => proof.secret.trimStart().startsWith("["))) return null;
    return sum === need + wallet.getFeesForProofs(chosen.send).toNumber() ? chosen : null;
  } catch {
    return null;
  }
}

/** How long a mint is waited for when it is asked how a payment ended. */
const ENDED_WAIT_MS = 10_000;

export function createEcashWallet(store: EcashStore, options: { locks?: boolean; /** Where no lock says whether a request is still going: how old, in seconds, before it is looked into. For a test. */ begunAfterS?: number } = {}) {
  let state: EcashState = { mints: [], tokens: [], offline: false, unsaved: false };
  const wallets = new Map<string, Promise<CashuWallet>>();
  const at = (mint: string): Promise<CashuWallet> => {
    let wallet = wallets.get(mint);
    if (!wallet) {
      wallet = lib().then(async ({ Wallet }) => {
        const w = new Wallet(mint, { unit: "sat" });
        await w.loadMint();
        return w;
      });
      // A mint that could not be reached is tried again the next time, not remembered as broken.
      wallet.catch(() => wallets.delete(mint));
      wallets.set(mint, wallet);
    }
    return wallet;
  };
  /** Mints whose balance the last check couldn't confirm: they didn't answer, or what they said couldn't be written. */
  const unconfirmed = new Set<string>();
  const tokensAt = (mint: string): EcashToken[] => state.tokens.filter((token) => token.mint === mint);
  const proofsAt = (mint: string): EcashProof[] => tokensAt(mint).flatMap((token) => token.proofs);
  const balanceAt = (mint: string): number => sumProofs(proofsAt(mint));
  const mintError = (err: unknown): EcashError => (err instanceof EcashError ? err : new EcashError("mint", `The mint did not do that: ${(err as Error)?.message ?? "no answer"}`));
  /** The worker's seed actions, where the store has them. */
  const seedParts = (): SeedWorker | null => store.seed ?? null;
  /**
   * Whether this browser can keep two tabs apart (rule 3a): the worker takes the lock for every change to a lane, and
   * where the page has none, nor has the worker. A test stands one in.
   */
  const locksHere = (): boolean => options.locks ?? typeof (globalThis as { navigator?: { locks?: { request?: unknown } } }).navigator?.locks?.request === "function";
  /** Whether this mint's current keyset has passed the trial (rule 4): only then is anything added there by the seed. */
  /**
   * Mints whose keys, as they give them now, aren't the ones pinned for their keyset (the fourth review's 2): found at a
   * claim, before the mint was asked to sign. Their sats are added relay-kept until the owner re-pins, at a press.
   */
  const keysChanged = new Set<string>();
  const passed = (mint: string, keysetId: string): boolean => (state.trials ?? []).some((t) => t.mint === mint && t.keysetId === keysetId && t.outcome === "passed");
  /**
   * The seeded minter for a mint, or null where the seed isn't used for it: no passed trial for its keyset, no seed
   * in the store, or a browser that can't keep two tabs apart (rule 3a).
   */
  async function seededAt(mint: string, wallet: CashuWallet) {
    const parts = seedParts();
    if (!parts || !passed(mint, wallet.keysetId)) return null;
    if (!locksHere()) return null;
    const { createSeededMint } = await import("./seededMint.js");
    // Lanes the wallet record names for this keyset are this account's: never drawn again (the third review).
    const used = [...new Set((state.counters ?? []).filter((c) => c.keysetId === wallet.keysetId).map((c) => c.lane))];
    return createSeededMint({ wallet, seed: parts, used });
  }

  const heldName = (id: string) => `bitlogin:ecash-begun:${id}`;
  const pageLocks = (): LockManager | null => (typeof navigator === "undefined" ? null : (navigator.locks ?? null));
  /** Requests of this page's own that are still going. Another tab's are known by the lock each holds. */
  const going = new Set<string>();
  /**
   * Write down what a mint is about to be asked to make, ask it, and keep the answer; only then is the note let go.
   * Where it can't be written nothing is asked, so nothing is spent.
   */
  async function writtenFirst<T>(mint: string, outputs: readonly OutputDataLike[], run: () => Promise<T>): Promise<T> {
    if (!store.begun || outputs.length === 0) return run();
    const { OutputData } = await lib();
    const id = crypto.randomUUID();
    const all = async () => {
      going.add(id);
      try {
        await store.begun!({ add: { id, mint, at: Date.now() / 1000, outputs: outputs.map((output) => OutputData.serialize(output)) } }).catch(() => {
          throw new EcashError("mint", "This payment couldn't be written down first, so nothing was paid.");
        });
        const done = await run();
        // Kept by now. Left behind, the note is only asked about once more.
        await store.begun!({ done: id }).catch(() => undefined);
        return done;
      } finally {
        going.delete(id);
      }
    };
    const locks = pageLocks();
    return locks ? locks.request(heldName(id), all) : all();
  }

  /**
   * What was asked of a mint and never kept: the mint is asked what it signed (NUT-09), and what is unspent and not held
   * already is kept. A request still going, here or in another tab, is left alone. A mint that signed nothing yet may
   * still do so, for a payment on its way: asked again at the next opening, until the note is too old.
   */
  async function mend(): Promise<void> {
    const begun = await store.begun?.({}).catch(() => []);
    if (!begun?.length) return;
    const { CheckStateEnum, OutputData } = await lib();
    const locks = pageLocks();
    const look = async (one: EcashBegun): Promise<void> => {
      const wallet = await at(one.mint);
      const outputs = (one.outputs as SerializedOutputData[]).map((output) => OutputData.deserialize(output));
      const signed = await wallet.mint.restore({ outputs: outputs.map((output) => output.blindedMessage) });
      const found = signed.outputs.flatMap((output, i) => {
        const mine = outputs.find((own) => own.blindedMessage.B_ === output.B_);
        const signature = signed.signatures[i];
        return mine && signature && plain([{ id: signature.id, amount: signature.amount, secret: "", C: "" }])[0]!.amount > 0 ? [{ mine, signature }] : [];
      });
      if (found.length === 0) return;
      await wallet.ensureOperableKeysets([...new Set(found.map(({ signature }) => signature.id))]);
      const made = found.map(({ mine, signature }) => mine.toProof(signature, wallet.getKeyset(signature.id)));
      const states = await wallet.checkProofsStates(made);
      if (states.length !== made.length || states.some((s) => s.state === CheckStateEnum.PENDING)) return;
      const held = new Set(proofsAt(one.mint).map((proof) => proof.secret));
      const lost = plain(made.filter((_, i) => states[i]!.state === CheckStateEnum.UNSPENT)).filter((proof) => !held.has(proof.secret));
      if (lost.length) state = await store.roll({ destroy: [], keep: [{ mint: one.mint, proofs: lost }] });
      await store.begun!({ done: one.id });
    };
    for (const one of begun) {
      if (going.has(one.id)) continue;
      try {
        if (locks) {
          await locks.request(heldName(one.id), { ifAvailable: true }, async (lock) => {
            if (!lock) return;
            // Another tab may have finished with it, or mended it, since the list was read.
            if (!(await store.begun!({})).some((still) => still.id === one.id)) return;
            state = await store.load();
            await look(one);
          });
        } else if (Date.now() / 1000 - one.at >= (options.begunAfterS ?? BEGUN_ALONE_S)) await look(one);
      } catch {
        // Not answered, or not written: the note stays, and is asked about at the next opening.
      }
    }
  }

  /**
   * Ask each mint which of the wallet's proofs are spent, and drop those. This is what puts right a payment whose
   * answer never came, a record a relay kept after it was replaced, and ecash spent from another device.
   */
  async function reconcile(): Promise<void> {
    // Every proof the wallet shows is asked about at every opening, as before. What changed (2026-12-03): one question
    // for all of a mint's proofs, in chunks of what a mint takes, not one for each record, one after another; and
    // the mints side by side. The answers are worked out after, one mint at a time, as the store writes in turn.
    const { CheckStateEnum } = await lib();
    const mints = [...new Set(state.tokens.map((token) => token.mint))];
    // Asked now: a mint drops out of `unconfirmed` only once it has answered and what it said is written.
    for (const mint of [...unconfirmed]) if (!mints.includes(mint)) unconfirmed.delete(mint);
    const asked = await Promise.all(
      mints.map(async (mint) => {
        const tokens = tokensAt(mint);
        try {
          const wallet = await at(mint);
          const proofs = tokens.flatMap((token) => token.proofs);
          const spent = new Set<string>();
          for (let i = 0; i < proofs.length; i += RECONCILE_CHUNK) {
            const chunk = proofs.slice(i, i + RECONCILE_CHUNK);
            const states = await wallet.checkProofsStates(chunk);
            // An answer of the wrong length is no answer: nothing is dropped on it.
            if (states.length !== chunk.length) throw new Error("the mint answered for other proofs");
            chunk.forEach((proof, j) => states[j]?.state === CheckStateEnum.SPENT && spent.add(proof.secret));
          }
          return { mint, tokens, spent };
        } catch {
          /* a mint that can't be reached now is asked the next time: nothing is dropped on a guess, and its balance is
             said to be unconfirmed until it answers (a record a relay kept may hold proofs spent elsewhere) */
          unconfirmed.add(mint);
          return null;
        }
      })
    );
    for (const found of asked) {
      if (!found) continue;
      if (found.spent.size === 0) {
        unconfirmed.delete(found.mint);
        continue;
      }
      const dirty = found.tokens.filter((token) => token.proofs.some((proof) => found.spent.has(proof.secret)));
      const unspent = dirty.flatMap((token) => token.proofs.filter((proof) => !found.spent.has(proof.secret)));
      try {
        state = await store.roll({ destroy: dirty.map((token) => token.event), keep: [{ mint: found.mint, proofs: unspent }] });
        unconfirmed.delete(found.mint);
      } catch {
        /* not written now: asked again, and put right, at the next opening. Until then, unconfirmed. */
        unconfirmed.add(found.mint);
      }
    }
  }

  return {
    /**
     * Open the wallet: read it from relays, then (unless `check` is false) put right anything a mint says is spent.
     * The mints can be asked afterwards, with `check()`, so the balance is on screen first.
     */
    async open(o: { check?: boolean } = {}): Promise<EcashState> {
      state = await store.load();
      if (!state.offline && o.check !== false) {
        await reconcile();
        await mend();
      }
      return state;
    },
    /** What the browser holds, shown at once while `open` reads relays. Nothing is spent or written from it. */
    async peek(): Promise<EcashState | null> {
      if (!store.peek) return null;
      state = await store.peek();
      return state;
    },
    /** Ask every mint whether what this wallet holds is still unspent, and put right what isn't. */
    async check(): Promise<EcashState> {
      if (!state.offline) {
        await reconcile();
        await mend();
      }
      return state;
    },
    state: (): EcashState => state,
    /** The mints whose balance the last check with them couldn't confirm. Their sats may include some spent elsewhere. */
    unconfirmed: (): string[] => [...unconfirmed],
    balance: (mint?: string): number => (mint ? balanceAt(mint) : sumProofs(state.tokens.flatMap((token) => token.proofs))),
    balances: (): { mint: string; sats: number }[] => [...new Set([...state.mints, ...state.tokens.map((token) => token.mint)])].map((mint) => ({ mint, sats: balanceAt(mint) })),

    /** Add a mint to the wallet, once it has answered as one. Making the wallet, where there is none. */
    async addMint(input: string): Promise<EcashState> {
      const mint = cleanMint(input);
      if (!mint) throw new EcashError("bad-input", "That is not a mint's address. It starts with https://.");
      try {
        await at(mint);
      } catch (err) {
        throw mintError(err);
      }
      state = await store.setMints([...new Set([...state.mints, mint])]);
      return state;
    },
    async removeMint(mint: string): Promise<EcashState> {
      if (balanceAt(mint) > 0) throw new EcashError("bad-input", "That mint still holds sats of yours. Spend them first.");
      const left = state.mints.filter((m) => m !== mint);
      if (left.length === 0) throw new EcashError("bad-input", "A wallet needs one mint.");
      state = await store.setMints(left);
      return state;
    },

    /** An invoice to pay, to add sats at a mint. Nothing is added until it is paid and `claim` is called. */
    async fund(mint: string, sats: number): Promise<FundQuote> {
      if (!state.mints.includes(mint)) throw new EcashError("no-wallet", "That mint is not in this wallet.");
      if (!Number.isSafeInteger(sats) || sats <= 0 || sats > 1_000_000) throw new EcashError("bad-input", "Choose a whole number of sats, up to a million.");
      try {
        const quote = await (await at(mint)).createMintQuoteBolt11(sats);
        const expiresAt = typeof quote.expiry === "number" && quote.expiry > 0 ? quote.expiry : undefined;
        return { mint, amount: sats, invoice: quote.request, quote: quote.quote, ...(expiresAt ? { expiresAt } : {}) };
      } catch (err) {
        throw mintError(err);
      }
    },
    /**
     * Take the sats of a funding invoice, once it is paid. Resolves false while it is not. `added` is called once the
     * mint has issued them and they are sealed in this browser, before relays have them: from then on they are kept.
     */
    async claim(funding: FundQuote, added?: () => void): Promise<boolean> {
      try {
        const { MintQuoteState } = await lib();
        const wallet = await at(funding.mint);
        const checked = await wallet.checkMintQuoteBolt11(funding.quote);
        if (checked.state !== MintQuoteState.PAID) return false;
        // Signed out here by clearing, past the moment sats in hand are still kept (2026-12-03): the mint is not asked
        // to issue what nothing would keep. The invoice stays paid at the mint, to be claimed after signing in again.
        if (store.canKeep && !(await store.canKeep())) throw new EcashError("signed-out", "This browser's BitLogin data was cleared, so you're signed out here. Your invoice is paid and its sats are waiting at the mint: sign in again and open your wallet to add them.");
        // By the seed where this mint has passed the trial (rule 4), so the key alone can bring these sats back;
        // otherwise as before. A mint with every lane in use stays unseeded: nothing was asked of it yet.
        const seeded = await seededAt(funding.mint, wallet);
        let minted: Awaited<ReturnType<CashuWallet["mintProofsBolt11"]>> | null = null;
        if (seeded) {
          try {
            minted = await seeded.add(funding.amount, checked);
          } catch (err) {
            // No lane to be had, or no lock in the worker: nothing was asked of the mint yet, so it is added as before.
            // Or keys that aren't the pinned ones: refused before the mint was asked to sign, so added as before too.
            const code = (err as { code?: string })?.code;
            if (code === "pin-mismatch") keysChanged.add(funding.mint);
            if (code !== "no-lane" && code !== "no-seed-here" && code !== "pin-mismatch") throw err;
          }
        }
        const proofs = plain(minted ?? (await wallet.mintProofsBolt11(funding.amount, checked)));
        // Sealed in this browser: shown as held from then on, marked as not on a relay yet, until the roll's answer.
        const sealed = () => {
          state = { ...state, tokens: [...state.tokens, { event: "local:sealed", mint: funding.mint, proofs }], unsaved: true };
          added?.();
        };
        state = await store.roll({ destroy: [], keep: [{ mint: funding.mint, proofs }], history: { direction: "in", amount: sumProofs(proofs) } }, sealed);
        return true;
      } catch (err) {
        // Signed without a proof: said in the worker's own words, which say where the sats are.
        if ((err as { code?: string })?.code === "no-dleq") throw new EcashError("mint", (err as Error).message);
        throw mintError(err);
      }
    },
    /** Whether a claim here found the mint's keys aren't the ones pinned for its keyset. */
    keysChanged(mint: string): boolean {
      return keysChanged.has(mint);
    },
    /**
     * The owner's press (the fourth review's 2): pin the keys this mint gives now for its keyset, in place of the pin.
     * The worker takes them only where they make the keyset's id. Every device takes up the newer pin.
     */
    async repinMint(mint: string): Promise<void> {
      const seed = seedParts();
      if (!seed) throw new EcashError("no-wallet", "This wallet can't use a seed here.");
      if (!state.mints.includes(mint)) throw new EcashError("no-wallet", "That mint is not in this wallet.");
      const { keysetGiven } = await import("./seededMint.js");
      try {
        const wallet = await at(mint);
        await seed.repin(wallet.keysetId, keysetGiven(wallet.keyChain.getKeyset(wallet.keysetId)));
      } catch (err) {
        throw mintError(err);
      }
      keysChanged.delete(mint);
    },

    /**
     * Whether this wallet can use the seed at all, here: "yes"; "no-seed" where the store has none (nothing is ever
     * added by the seed, and every mint stays relay-kept); "no-locks" where this browser can't keep two tabs apart
     * (rule 3a). Says nothing about any one mint: that is `seededMint`.
     */
    seedHere(): "yes" | "no-seed" | "no-locks" {
      if (!seedParts()) return "no-seed";
      return locksHere() ? "yes" : "no-locks";
    },
    /**
     * Restore from the mints, at the person's press (rule 3): each of the wallet's mints is asked, in every keyset it
     * lists, every lane and the trial counters, for what it signed for this seed and still owes. Each lane is followed at
     * least as far as the wallet record says it went. What comes back that this wallet doesn't hold is kept with it,
     * and this browser's lane moves forward past what was found in it, by the worker, under its lock. Nothing is spent.
     * A mint that can't be reached, or can't restore, is named and left as it is.
     */
    async restore(): Promise<{ found: number; mints: { mint: string; sats: number; trouble?: string; skipped?: number }[] }> {
      const parts = seedParts();
      if (!parts) throw new EcashError("no-wallet", "This wallet can't use a seed here.");
      const { restoreFromMint } = await import("./seedRestore.js");
      const mints: { mint: string; sats: number; trouble?: string; skipped?: number }[] = [];
      for (const mint of state.mints) {
        try {
          const wallet = await at(mint);
          // How far each lane went, as the wallet record says, and as this browser's own lane says.
          const known = new Map<string, Partial<Record<number, number>>>();
          for (const c of state.counters ?? []) {
            const lanes = known.get(c.keysetId) ?? {};
            lanes[c.lane] = Math.max(lanes[c.lane] ?? 0, c.next - 1);
            known.set(c.keysetId, lanes);
          }
          for (const k of wallet.keyChain.getKeysets()) {
            const mine = await parts.lane(k.id).catch(() => null);
            if (!mine) continue;
            const lanes = known.get(k.id) ?? {};
            lanes[mine.lane] = Math.max(lanes[mine.lane] ?? 0, mine.next - 1);
            known.set(k.id, lanes);
          }
          const restored = await restoreFromMint({ wallet, seed: parts, highest: (id) => known.get(id) ?? {} });
          const held = new Set(proofsAt(mint).map((p) => p.secret));
          const fresh = plain(restored.proofs).filter((p) => !held.has(p.secret));
          if (fresh.length) state = await store.roll({ destroy: [], keep: [{ mint, proofs: fresh }], history: { direction: "in", amount: sumProofs(fresh) } });
          // This browser's own lane in each keyset, past what the mint has signed in it: the worker moves it, under its
          // lock, never back and never to another lane.
          for (const [id, lanes] of Object.entries(restored.next)) {
            const mine = await parts.lane(id).catch(() => null);
            const past = mine ? lanes[mine.lane] : undefined;
            if (mine && past !== undefined && past > mine.next) await parts.forward(id, past);
          }
          mints.push({ mint, sats: sumProofs(fresh), ...(restored.skipped ? { skipped: restored.skipped } : {}) });
        } catch (err) {
          mints.push({ mint, sats: 0, trouble: (err as Error)?.message || "no answer" });
        }
      }
      return { found: mints.reduce((n, m) => n + m.sats, 0), mints };
    },
    /**
     * Whether a mint says it restores what it signed and proves it (NUT-09, NUT-12; NUT-13 is the wallet's own): only such a mint can be
     * tried, or restored from. Asks the mint's info, nothing else.
     */
    async mintCanSeed(mint: string): Promise<boolean> {
      try {
        const info = (await (await at(mint)).mint.getInfo()) as unknown as { nuts?: Record<string, { supported?: boolean; disabled?: boolean } | undefined> };
        // NUT-09 (restore) and NUT-12 (proofs) are the mint's; NUT-13 is the wallet's own, which mints don't list.
        return [9, 12].every((n) => !!info.nuts?.[String(n)] && info.nuts[String(n)]!.supported !== false && info.nuts[String(n)]!.disabled !== true);
      } catch {
        return false;
      }
    },
    /** Whether a mint's current keyset is one the seed is used for (rule 4), as the screen names it. */
    async seededMint(mint: string): Promise<boolean> {
      if (!seedParts()) return false;
      try {
        return passed(mint, (await at(mint)).keysetId);
      } catch {
        return false;
      }
    },
    /**
     * The trial of a mint, at the person's press only (rule 4): one sat of theirs swapped twice into the same output.
     * A mint that refuses the second passes, and the sat stays theirs; one that signs it again fails, and that sat is
     * gone. The outcome is kept with the wallet record, for every device. Never run when the wallet opens.
     */
    async tryMint(mint: string): Promise<MintTrialOutcome> {
      const seed = seedParts();
      if (!seed || !store.keepTrial) return { outcome: "not-tried", why: "This wallet can't use a seed here.", cost: 0 };
      if (!state.mints.includes(mint)) throw new EcashError("no-wallet", "That mint is not in this wallet.");
      if (balanceAt(mint) < 1) throw new EcashError("not-enough", "The trial needs 1 sat at this mint. Add some first.");
      const { tryMint } = await import("./mintTrial.js");
      let wallet: CashuWallet;
      try {
        wallet = await at(mint);
        // A mint that doesn't say it restores (NUT-09) and proves what it signs (NUT-12) is not tried, and
        // nothing is split for it.
        const info = (await wallet.mint.getInfo()) as unknown as { nuts?: Record<string, { supported?: boolean; disabled?: boolean } | undefined> };
        const lacks = [9, 12].some((n) => !info.nuts?.[String(n)] || info.nuts[String(n)]!.supported === false || info.nuts[String(n)]!.disabled === true);
        if (lacks) return { outcome: "not-tried", why: "This mint doesn't say it can restore what it signed and prove it, so it can't be restored from.", cost: 0 };
        // Charging for a swap would make the trial cost more than a sat: not tried, and nothing split for it.
        if (Number(wallet.getFeesForKeyset(1, wallet.keysetId)) > 0) return { outcome: "not-tried", why: "This mint charges for each swap, so it can't be tried for one sat.", cost: 0 };
        // A 1-sat proof to try with: split one off where none is held, and keep the split at once.
        if (!proofsAt(mint).some((p) => p.amount === 1)) {
          const before = tokensAt(mint);
          const split = await wallet.send(1, proofsAt(mint), { includeFees: true });
          state = await store.roll({ destroy: before.map((t) => t.event), keep: [{ mint, proofs: [...plain(split.keep), ...plain(split.send)] }] });
        }
      } catch (err) {
        throw mintError(err);
      }
      const proof = proofsAt(mint).find((p) => p.amount === 1)!;
      let once: EcashProof | null = null;
      let result: Awaited<ReturnType<typeof tryMint>>;
      try {
        result = await tryMint({
          wallet,
          seed,
          proof: proof as never,
          // The proof the first swap made, kept in place of the one it took before the second swap is asked: where
          // the second fails for any reason, the sat is still held (the review's finding 4).
          keep: async (made) => {
            once = plain([made])[0]!;
            const held = tokensAt(mint);
            const rest = proofsAt(mint).filter((p) => p.secret !== proof.secret);
            state = await store.roll({ destroy: held.map((t) => t.event), keep: [{ mint, proofs: [...rest, once] }] });
          }
        });
      } catch (err) {
        // Where it stopped is unknown from here: the mint is asked what is spent, and nothing is dropped on a guess.
        await reconcile();
        throw mintError(err);
      }
      if (result.outcome === "not-tried") return { outcome: "not-tried", why: result.why, cost: 0 };
      // Failed: the proof the trial ended with is spent, and that sat is gone, said once in the history.
      const spent = once as EcashProof | null;
      // A mint that signed again yet left the proof unspent (cost 0) has taken nothing: it stays held.
      if (result.outcome === "failed" && spent && result.cost > 0) {
        const left = proofsAt(mint).filter((p) => p.secret !== spent.secret);
        state = await store.roll({ destroy: tokensAt(mint).map((t) => t.event), keep: [{ mint, proofs: left }], ...(result.cost ? { history: { direction: "out" as const, amount: result.cost } } : {}) });
      }
      state = await store.keepTrial({ mint, keysetId: result.keysetId, outcome: result.outcome });
      return { outcome: result.outcome, cost: result.cost, ...(result.outcome === "failed" && result.why ? { why: result.why } : {}) };
    },

    /** Take in a Cashu token someone gave: it is swapped at its mint for proofs only this wallet knows. */
    async receive(tokenText: string): Promise<{ mint: string; sats: number }> {
      const { getTokenMetadata } = await lib();
      let meta: { mint: string; unit: string };
      try {
        meta = getTokenMetadata(tokenText.trim());
      } catch {
        throw new EcashError("bad-input", "That is not a Cashu token.");
      }
      const mint = cleanMint(meta.mint);
      if (!mint || meta.unit !== "sat") throw new EcashError("bad-input", "That token is not in sats, or names no usable mint.");
      // A token is taken only at a mint the person has chosen to trust: a token from an unknown mint is a promise
      // from a stranger.
      if (!state.mints.includes(mint)) throw new EcashError("no-wallet", `That token is from ${mint}, which is not one of your mints. Add the mint first if you trust it.`);
      try {
        const proofs = plain(await (await at(mint)).receive(tokenText.trim()));
        state = await store.roll({ destroy: [], keep: [{ mint, proofs }], history: { direction: "in", amount: sumProofs(proofs) } });
        return { mint, sats: sumProofs(proofs) };
      } catch (err) {
        throw mintError(err);
      }
    },

    /** What paying an invoice would cost, from the mint that can best afford it. Spends nothing. */
    async quote(invoiceText: string, fromMint?: string): Promise<PayQuote> {
      const invoice = cleanInvoice(invoiceText);
      if (!invoice) throw new EcashError("bad-input", "That is not a Lightning invoice.");
      const mint = fromMint ?? [...state.mints].sort((a, b) => balanceAt(b) - balanceAt(a))[0];
      if (!mint) throw new EcashError("no-wallet", "There is no ecash wallet for this account yet.");
      try {
        const quote = await (await at(mint)).createMeltQuoteBolt11(invoice);
        return { mint, invoice, amount: quote.amount.toNumber(), feeReserve: quote.fee_reserve.toNumber(), quote };
      } catch (err) {
        throw mintError(err);
      }
    },

    /**
     * What became of a payment, asked of the mint by its own id for it: this wallet needs to hold nothing there. It is
     * `unknown` where the mint can't be reached, or doesn't say in time: never "not paid".
     */
    async ended(mint: string, quote: string): Promise<PaymentEnd> {
      const { MeltQuoteState } = await lib();
      const said = await Promise.race([at(mint).then((wallet) => wallet.checkMeltQuoteBolt11(quote)), new Promise<null>((done) => setTimeout(() => done(null), ENDED_WAIT_MS))]).catch(() => null);
      if (said?.state === MeltQuoteState.PAID) return { state: "paid", proof: said.payment_preimage ?? "" };
      if (said?.state === MeltQuoteState.PENDING) return { state: "pending" };
      return { state: said?.state === MeltQuoteState.UNPAID ? "unpaid" : "unknown" };
    },

    /**
     * Pay it. The proofs to spend are chosen (and split at the mint if need be), what was not chosen is kept at
     * once, and then the mint is asked to pay. What the mint did not use for routing comes back as change.
     */
    async pay(quoted: PayQuote): Promise<{ paid: number; fee: number; preimage: string | null }> {
      const { mint } = quoted;
      const need = quoted.amount + quoted.feeReserve;
      if (balanceAt(mint) < need) throw new EcashError("not-enough", `This needs up to ${need} sats, and the wallet holds ${balanceAt(mint)} at that mint.`);
      const before = tokensAt(mint);
      const have = proofsAt(mint);
      const heldBefore = balanceAt(mint);
      let send: EcashProof[];
      try {
        const wallet = await at(mint);
        const whole = exactly(wallet, need, have);
        const keepSplit = async (split: { keep: Parameters<typeof plain>[0]; send: Parameters<typeof plain>[0] }) => {
          const chosen = plain(split.send);
          state = await store.roll({ destroy: before.map((token) => token.event), keep: [{ mint, proofs: [...plain(split.keep), ...chosen] }] });
          return chosen;
        };
        if (whole) send = await keepSplit(whole);
        else {
          // The mint splits: the old proofs are gone when it answers, and the new ones are written down before it is asked.
          const swap = await wallet.prepareSwapToSend(need, have, { includeFees: true });
          send = await writtenFirst(mint, [...(swap.keepOutputs ?? []), ...(swap.sendOutputs ?? [])], async () => keepSplit(await wallet.completeSwap(swap)));
        }
      } catch (err) {
        if (err instanceof EcashError) throw err;
        if (/insufficient|not enough|balance/iu.test((err as Error)?.message ?? "")) throw new EcashError("not-enough", `The wallet does not hold enough at that mint to cover this and the mint's fees.`);
        throw mintError(err);
      }
      const held = tokensAt(mint);
      const sending = new Set(send.map((proof) => proof.secret));
      const rest = proofsAt(mint).filter((proof) => !sending.has(proof.secret));
      const wallet = await at(mint).catch((err) => {
        throw mintError(err);
      });
      const melt = await wallet.prepareMelt("bolt11", quoted.quote as Parameters<CashuWallet["meltProofsBolt11"]>[0], send).catch((err) => {
        throw mintError(err);
      });
      return writtenFirst(mint, melt.outputData, async () => {
        let melted: Awaited<ReturnType<CashuWallet["meltProofsBolt11"]>>;
        try {
          melted = await wallet.completeMelt(melt);
        } catch (err) {
          // Paid or not, nobody knows from here. Nothing is dropped: the mint is asked what is spent.
          await reconcile().catch(() => {});
          throw mintError(err);
        }
        const { MeltQuoteState } = await lib();
        if (melted.quote.state !== MeltQuoteState.PAID) {
          await reconcile().catch(() => {});
          throw new EcashError("not-paid", "The mint has not paid it yet. If it does, the sats are spent; if not, they stay yours. Open the wallet again in a minute to see.");
        }
        const change = plain(melted.change);
        // Everything that left the wallet: the invoice, what routing cost, and any fee the mint takes on its own proofs.
        const spent = heldBefore - sumProofs(rest) - sumProofs(change);
        state = await store.roll({ destroy: held.map((token) => token.event), keep: [{ mint, proofs: [...rest, ...change] }], history: { direction: "out", amount: spent } }).catch((err: unknown) => {
          // Paid, and what is left couldn't be written down: never said as "nothing went".
          throw err instanceof EcashError ? err : new EcashError("unsaved", "It was paid, but your wallet couldn't be saved just now. Open the wallet again in a minute.");
        });
        return { paid: quoted.amount, fee: spent - quoted.amount, preimage: melted.quote.payment_preimage ?? null };
      });
    }
  };
}

export type EcashWalletApi = ReturnType<typeof createEcashWallet>;
