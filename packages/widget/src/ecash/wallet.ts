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
import { paymentBegins } from "../paymentGate.js";
import { isNetworkError } from "./seedRestore.js";
import { cleanInvoice, cleanMint, LISTED_KEPT, sumProofs, type EcashProof, type EcashToken } from "./nip60.js";
import type { EcashRoll, EcashState } from "../worker/ecashStore.js";
import type { SeedWorker } from "./seededMint.js";
import type { BegunChange, EcashBegun } from "../worker/ecashBegun.js";
import type { EcashFunding, FundingChange } from "../worker/ecashFunding.js";

export interface EcashStore {
  load(): Promise<EcashState>;
  /** The browser's own copy, asking no relay. Optional: where there is none, the wallet opens by `load` alone. */
  peek?(): Promise<EcashState>;
  setMints(mints: string[]): Promise<EcashState>;
  /** `sealed`, where the store can say: called once the new proofs are sealed in this browser, before relays. */
  roll(roll: EcashRoll, sealed?: () => void): Promise<EcashState>;
  /**
   * Whether what a mint is about to issue can be kept now. Absent: always. Asked by a claim before the mint is.
   * `of`: for whom. "cleared": signed out by clearing a moment ago. It is still kept, on relays alone, and nothing is
   * written here any more. "other": another account is signed in, so it can't be.
   */
  canKeep?(of?: string): Promise<boolean | "cleared" | "other">;
  /**
   * The seed's half in the worker (docs/ecash-seed-counter.md). Where a store has none of these, nothing is ever
   * added by the seed, and every mint stays relay-kept, as before.
   */
  seed?: SeedWorker;
  /** Where an invoice for adding sats is written down before it is shown. Absent: as before it existed. */
  funding?(change: FundingChange): Promise<EcashFunding[]>;
  /** Where a payment's new proofs are written down before a mint is asked for them. Absent: as before it existed. */
  begun?(change: BegunChange): Promise<EcashBegun[]>;
  /** Write down which keysets these mints list, for a later restore. Absent: only what they say then is compared. */
  noteLists?(seen: { mint: string; ids: string[] }[]): Promise<EcashState>;
  keepTrial?(trial: { mint: string; keysetId: string; outcome: "passed" | "failed" }): Promise<EcashState>;
}

/** What a trial of a mint came to, as the screen says it. */
export type MintTrialOutcome = { outcome: "passed" | "failed"; cost: number; why?: string } | { outcome: "not-tried"; why: string; cost: 0 };

type Cashu = typeof import("@cashu/cashu-ts");
type OutputDataLike = import("@cashu/cashu-ts").OutputDataLike;
type SerializedOutputData = import("@cashu/cashu-ts").SerializedOutputData;
type CashuWallet = InstanceType<Cashu["Wallet"]>;

let cashu: Promise<Cashu> | null = null;
const OTHER_HERE = "Another account is signed in here now, so nothing was added. This invoice is paid, and its sats are waiting at the mint. Keep this page open and sign in again as the account that asked for it.";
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
    /** "refused": the mint was asked, and says itself that it didn't take the payment (`neverTaken`). */
    readonly code: "no-wallet" | "not-enough" | "mint" | "not-paid" | "refused" | "bad-input" | "unsaved" | "signed-out" | "same-keys",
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
/** A split its mint never signed, this long after it was asked: the request never got there. */
const SPLIT_GONE_S = 5 * 60;
/** A mint's "unpaid" this soon may be said before the request to pay has reached it (pay/paidPart.ts). */
const UNPAID_FOR_SURE_S = 60;
/** How long a mint that never answers, or can't hand back what it signed, is asked: from the first time it was. */
const UNANSWERED_S = 30 * 86_400;
/** How long past its end an invoice its mint says is unpaid is still kept, and asked about. */
const RUN_OUT_S = 86_400;
/** How long one mint is given to answer for all its notes, and how much of that an opening wallet waits at most. */
const MEND_WAIT_MS = 20_000;
const OPEN_WAITS_MS = 1500;
/** How long a payment waits for its note to be marked, and to be let go, once the mint has answered. */
const NOTE_WAIT_MS = 1500;
const QUOTES_AT_ONCE = 6;

/** Why a payment can't be made, in words: where sats wait on an earlier payment, how many, and what becomes of them. */
export const shortWords = (need: number, have: number, waits: number): string =>
  waits > 0 && have >= need
    ? `This needs up to ${need.toLocaleString("en")} sats. You hold ${have.toLocaleString("en")} at that mint, but ${waits.toLocaleString("en")} of them wait on an earlier payment. They come free, or count as spent, once the mint knows how it ended.`
    : `This needs up to ${need.toLocaleString("en")} sats, and you hold ${have.toLocaleString("en")} at that mint.${waits > 0 ? ` ${waits.toLocaleString("en")} of them wait on an earlier payment.` : ""}`;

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

/** The most proofs one sum is added as, and the most a split leaves: one of each size, for as much as can be added at once. */
const ADDED_PROOFS = 20;
const KEPT_PROOFS = 32;

/** How long a mint is waited for when it is asked how a payment ended. */
const ENDED_WAIT_MS = 10_000;

export function createEcashWallet(store: EcashStore, options: { locks?: boolean; /** For a test: the time, in seconds, and how long one mint is waited for about its notes. */ now?: () => number; mendWaitMs?: number } = {}) {
  let state: EcashState = { mints: [], tokens: [], offline: false, unsaved: false };
  /** How often `open` has begun: a `peek` that answers after one began is let go. */
  let opens = 0;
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
  /**
   * Proofs a mint holds for a payment whose end isn't known, by their secrets, as each mint last said. They stay in the
   * wallet and its balance: they come free, or are found spent, once the mint knows. No other payment can use them.
   */
  const waiting = new Map<string, Set<string>>();
  const isWaiting = (mint: string, proof: EcashProof): boolean => waiting.get(mint)?.has(proof.secret) === true;
  const waitingAt = (mint: string): EcashProof[] => proofsAt(mint).filter((proof) => isWaiting(mint, proof));
  const freeAt = (mint: string): EcashProof[] => proofsAt(mint).filter((proof) => !isWaiting(mint, proof));
  const mintError = (err: unknown): EcashError => (err instanceof EcashError ? err : new EcashError("mint", `The mint did not do that: ${(err as Error)?.message ?? "no answer"}`));
  /** The worker's seed actions, where the store has them. */
  /** The seed of the account this wallet is, or of the one named: never of another that is signed in by now. */
  const seedParts = (of = state.of): SeedWorker | null => (of && store.seed?.as ? store.seed.as(of) : (store.seed ?? null));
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
  async function seededAt(mint: string, wallet: CashuWallet, of = state.of) {
    const parts = seedParts(of);
    if (!parts || !passed(mint, wallet.keysetId)) return null;
    if (!locksHere()) return null;
    if ((await whose())(mint, wallet.keysetId) !== "own") return null;
    const { createSeededMint } = await import("./seededMint.js");
    // Lanes the wallet record names for this keyset are this account's: never drawn again (the third review).
    const used = [...new Set((state.counters ?? []).filter((c) => c.keysetId === wallet.keysetId).map((c) => c.lane))];
    return createSeededMint({ wallet, seed: parts, used });
  }

  /** The keysets in sats a mint lists now. */
  const listedAt = async (mint: string): Promise<string[]> => (await at(mint)).keyChain.getKeysets().filter((k) => k.unit === "sat").map((k) => k.id);
  /** What these mints list is written down where it is new, so that one which doesn't answer later is still compared. */
  async function noteLists(mints: readonly string[]): Promise<void> {
    if (!store.noteLists) return;
    const { of } = state;
    const seen: { mint: string; ids: string[] }[] = [];
    for (const mint of mints) {
      const ids = await listedAt(mint).catch(() => null);
      if (!ids) continue;
      const had = state.lists?.find((l) => l.mint === mint);
      if (!had || ids.some((id) => !had.ids.includes(id))) seen.push({ mint, ids });
    }
    if (seen.length === 0) return;
    const noted = await store.noteLists(seen);
    if (noted.of === of && state.of === of) state = { ...state, ...(noted.lists ? { lists: noted.lists } : {}) };
  }
  /** Whose each keyset is (seedLanes.ts, `whoseKeysets`), by what is written down, and what mints list `now`. */
  const whose = async (now: readonly { mint: string; ids: string[] }[] = []) =>
    (await import("./seedLanes.js")).whoseKeysets({
      lists: state.mints.map((mint) => ({ mint, ids: [...(state.lists ?? []), ...now].filter((l) => l.mint === mint).flatMap((l) => l.ids) })),
      trials: state.trials ?? [],
      counted: (state.counters ?? []).map((c) => c.keysetId)
    });
  /** A mint is taken out of the wallet only once nothing of the person's is there. */
  const emptied = (mint: string): void => {
    const there = balanceAt(mint);
    if (there > 0) throw new EcashError("bad-input", `${new URL(mint).host} still holds ${there.toLocaleString("en-US")} ${there === 1 ? "sat" : "sats"} of yours. Pay an invoice with them first, then remove it.`);
  };
  /** Whether all a mint lists may be more than what is written down of it. */
  const notWhole = (mint: string): boolean => (state.lists?.find((l) => l.mint === mint)?.ids.length ?? LISTED_KEPT) >= LISTED_KEPT;
  /** The other mints of this wallet that aren't wholly written down: what those that answer list now, and which don't answer. */
  async function unseenBeside(mint: string): Promise<{ silent: string[]; now: { mint: string; ids: string[] }[] }> {
    const said = { silent: [] as string[], now: [] as { mint: string; ids: string[] }[] };
    if (!store.noteLists) return said;
    for (const other of state.mints.filter((m) => m !== mint && notWhole(m))) await listedAt(other).then((ids) => said.now.push({ mint: other, ids }), () => said.silent.push(other));
    await noteLists(said.now.map((l) => l.mint)).catch(() => {});
    return said;
  }

  const now = options.now ?? (() => Date.now() / 1000);
  const heldName = (id: string) => `bitlogin:ecash-begun:${id}`;
  const pageLocks = (): LockManager | null => (typeof navigator === "undefined" ? null : (navigator.locks ?? null));
  /** Requests of this page's own that are still going. Another tab's are known by the lock each holds. */
  const going = new Set<string>();
  /** Whose wallet a change was worked out for: it is refused where another account is signed in by then. */
  const forAccount = (of: string | undefined) => (of ? { of } : {});
  /**
   * Write down what a mint is about to be asked to make, ask it, and keep the answer; only then is the note let go.
   * Where it can't be written nothing is asked, so nothing is spent: `unwritten` says so. `quote`: the mint's id for a
   * payment. `run` is always told whose wallet to write to: never the one that happens to be signed in by then.
   * `evenSo`: asked where the note can't be written, whether to go on without one. `tell`, before a line of history is
   * written for it: true once the note is marked so, or where there is none, and only then may the line be written.
   */
  async function writtenFirst<T>(
    mint: string,
    outputs: readonly OutputDataLike[],
    run: (account: { of?: string }, tell: () => Promise<boolean>, written: boolean) => Promise<T>,
    o: { quote?: string; sent?: number; of?: string; unwritten?: string; evenSo?: () => Promise<boolean> } = {}
  ): Promise<T> {
    const account = forAccount(o.of ?? state.of);
    if (outputs.length === 0 || !store.begun) return run(account, async () => true, false);
    const { OutputData } = await lib();
    const id = crypto.randomUUID();
    const all = async () => {
      going.add(id);
      try {
        const written = await store.begun!({ ...account, add: { id, mint, at: now(), outputs: outputs.map((output) => OutputData.serialize(output)), ...(o.quote ? { quote: o.quote } : {}), ...(o.sent ? { sent: o.sent } : {}) } }).then(
          () => true,
          () => false
        );
        if (!written && !(await o.evenSo?.().catch(() => false))) throw new EcashError("mint", o.unwritten ?? "This payment couldn't be written down first, so nothing was paid.");
        const done = await run(account, async () => !written || soon(mark(id, account)), written);
        // Kept by now. Left behind, the note is only asked about once more.
        if (written) await soon(store.begun!({ ...account, done: [id] }).then(() => true, () => false));
        return done;
      } finally {
        going.delete(id);
      }
    };
    const locks = pageLocks();
    return locks ? locks.request(heldName(id), all) : all();
  }

  /** Whether the note's store did as told, waited for briefly: what the mint made is never held up by a note. */
  const soon = (asked: Promise<boolean>): Promise<boolean> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    return Promise.race([asked, new Promise<boolean>((done) => (timer = setTimeout(() => done(false), NOTE_WAIT_MS)))]).finally(() => clearTimeout(timer));
  };
  /** Mark a payment's note before its line of history is written: a page may close between the two, and never says it twice. */
  const mark = (id: string, account: { of?: string }): Promise<boolean> =>
    store.begun!({ ...account, told: [id] }).then(
      () => true,
      () => false
    );

  /**
   * What was asked of a mint and never kept: the mint is asked what it signed (NUT-09), and what is unspent and not held
   * already is kept. A request still going, here or in another tab, is left alone. The mints are asked side by side, each
   * for a limited time, and nobody waits for one that is down. One at a time in this page.
   */
  let settledSats = 0;
  let mending: Promise<void> | null = null;
  const mend = (): Promise<void> => (mending ??= mendAll().catch(() => undefined).finally(() => (mending = null)));
  async function mendAll(): Promise<void> {
    const begun = (await store.begun?.({})) ?? [];
    const free = begun.filter((one) => !going.has(one.id));
    await Promise.all([...new Set(free.map((one) => one.mint))].map((mint) => mendAt(mint, free.filter((one) => one.mint === mint)).catch(() => undefined)));
  }
  /** The lock a request still going holds, taken: what lets it go again, or null where it is still going. */
  const takeFree = async (one: EcashBegun): Promise<(() => void) | null> => {
    const locks = pageLocks();
    if (!locks) return now() - one.at >= BEGUN_ALONE_S ? () => {} : null;
    return new Promise((answer) => {
      locks
        .request(heldName(one.id), { ifAvailable: true }, (lock) => (lock ? new Promise<void>((over) => answer(() => over())) : answer(null)))
        .catch(() => answer(null));
    });
  };
  async function mendAt(mint: string, notes: EcashBegun[]): Promise<void> {
    const letGo: (() => void)[] = [];
    /** Past the limit: whatever the mint still answers is for the next opening, when the notes are asked about again. */
    let late = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const mine: EcashBegun[] = [];
      for (const one of notes) {
        const release = await takeFree(one);
        if (!release) continue;
        letGo.push(release);
        mine.push(one);
      }
      if (mine.length === 0) return;
      // Another tab may have finished with one, or mended it, since the list was read.
      const still = new Set((await store.begun!({})).map((one) => one.id));
      const open = mine.filter((one) => still.has(one.id));
      // The account may be changed while a mint is being waited for: these are for the one they were read from.
      const mineOnly = forAccount(notes[0]!.of);
      if (open.length === 0) return;
      const answer = await Promise.race([askAbout(mint, open).catch(() => null), new Promise<null>((done) => (timer = setTimeout(() => ((late = true), done(null)), options.mendWaitMs ?? MEND_WAIT_MS)))]);
      if (late || !answer) {
        // No answer. Counted from the first time it was asked, never from when it was made.
        const tooLong = open.filter((one) => one.asked !== undefined && now() - one.asked >= UNANSWERED_S).map((one) => one.id);
        await store.begun!({ ...mineOnly, done: tooLong, looked: open.map(({ id }) => ({ id, empty: false })) });
        return;
      }
      if (answer.proofs.length) {
        // Added beside whatever is held, taking nothing's place: a payment going on meanwhile is not disturbed.
        const fresh = await store.load();
        const held = new Set(fresh.tokens.filter((token) => token.mint === mint).flatMap((token) => token.proofs.map((proof) => proof.secret)));
        const lost = answer.proofs.filter((proof) => !held.has(proof.secret));
        if (lost.length) state = await store.roll({ ...mineOnly, destroy: [], keep: [{ mint, proofs: lost }] });
      }
      // Paid after nobody waited any more: said in the history as any payment is. Informational, so it holds up nothing.
      // One marked already was said by its own page, or by an opening that was cut off here.
      for (const { id, sats } of answer.went) {
        if (sats <= 0 || open.find((one) => one.id === id)?.told || !(await mark(id, mineOnly))) continue;
        settledSats += sats;
        await store.roll({ ...mineOnly, destroy: [], keep: [], history: { direction: "out", amount: sats } }).then(
          (rolled) => void (state = rolled),
          () => undefined
        );
      }
      await store.begun!({ ...mineOnly, done: answer.done, looked: answer.looked });
    } finally {
      clearTimeout(timer);
      for (const release of letGo) release();
    }
  }

  /** Ask one mint about its notes: what is to be kept, which notes are settled, and which stay open. Writes nothing. */
  async function askAbout(mint: string, notes: EcashBegun[]): Promise<{ proofs: EcashProof[]; done: string[]; looked: { id: string; empty: boolean }[]; /** Payments that turned out paid, and the sats each took. */ went: { id: string; sats: number }[] }> {
    const { CheckStateEnum, MeltQuoteState, OutputData } = await lib();
    const wallet = await at(mint);
    const said = { proofs: [] as EcashProof[], done: [] as string[], looked: [] as { id: string; empty: boolean }[], went: [] as { id: string; sats: number }[] };
    const old = (one: EcashBegun) => one.asked !== undefined && now() - one.asked >= UNANSWERED_S;
    // How each payment ended is asked first, and what was signed after it: the other way round, one paid in between
    // would show no change yet, and be let go as having none.
    const quotes = new Map<string, { state: string; ranOut: boolean } | null>();
    const paying = notes.filter((one) => one.quote);
    for (let i = 0; i < paying.length; i += QUOTES_AT_ONCE) {
      await Promise.all(
        paying.slice(i, i + QUOTES_AT_ONCE).map(async (one) => {
          const quote = await wallet.checkMeltQuoteBolt11(one.quote!).catch(() => null);
          quotes.set(one.id, quote && { state: quote.state, ranOut: quote.expiry > 0 && now() > quote.expiry + 60 });
        })
      );
    }
    // Unpaid and run out: it can't be paid any more, so there is no change, whatever else the mint can say.
    const over = (one: EcashBegun) => quotes.get(one.id)?.state === MeltQuoteState.UNPAID && quotes.get(one.id)!.ranOut;
    said.done.push(...notes.filter(over).map((one) => one.id));
    const rest = notes.filter((one) => !over(one));
    if (rest.length === 0) return said;
    const info = (await wallet.mint.getInfo()) as unknown as { nuts?: Record<string, { supported?: boolean; disabled?: boolean } | undefined> };
    const canRestore = !!info.nuts?.["9"] && info.nuts["9"].supported !== false && info.nuts["9"].disabled !== true;
    const made = new Map<string, OutputDataLike[]>();
    for (const one of rest) {
      try {
        made.set(one.id, (one.outputs as SerializedOutputData[]).map((output) => OutputData.deserialize(output)));
      } catch {
        // Not readable: left, and let go only as one nobody answers.
      }
    }
    const signatures = new Map<string, Parameters<OutputDataLike["toProof"]>[0]>();
    if (canRestore) {
      const blinded = [...made.values()].flat().map((output) => output.blindedMessage);
      for (let i = 0; i < blinded.length; i += RECONCILE_CHUNK) {
        const signed = await wallet.mint.restore({ outputs: blinded.slice(i, i + RECONCILE_CHUNK) });
        signed.outputs.forEach((output, at) => signatures.set(output.B_, signed.signatures[at]!));
      }
    }
    for (const one of rest) {
      const outputs = made.get(one.id);
      if (!canRestore || !outputs) {
        if (old(one)) said.done.push(one.id);
        else said.looked.push({ id: one.id, empty: false });
        continue;
      }
      const found = outputs.flatMap((output) => {
        const signature = signatures.get(output.blindedMessage.B_);
        return signature && plain([{ id: signature.id, amount: signature.amount, secret: "", C: "" }])[0]!.amount > 0 ? [{ output, signature }] : [];
      });
      if (found.length > 0) {
        try {
          await wallet.ensureOperableKeysets([...new Set(found.map(({ signature }) => signature.id))]);
          const proofs = found.map(({ output, signature }) => output.toProof(signature, wallet.getKeyset(signature.id)));
          const states = await wallet.checkProofsStates(proofs);
          if (states.length === proofs.length && !states.some((s) => s.state === CheckStateEnum.PENDING)) {
            said.proofs.push(...plain(proofs.filter((_, i) => states[i]!.state === CheckStateEnum.UNSPENT)));
            said.done.push(one.id);
            // A mint signs a payment's change only once it has paid.
            const change = plain(proofs);
            if (one.quote && one.sent) said.went.push({ id: one.id, sats: one.sent - sumProofs(change) });
            continue;
          }
        } catch {
          // Signed, and not to be had just now: kept, and never let go to make room.
        }
        said.looked.push({ id: one.id, empty: false });
        continue;
      }
      const age = now() - one.at;
      const quote = quotes.get(one.id);
      // A split never signed, long after its page went. A payment made with nothing left over.
      if (one.quote ? quote?.state === MeltQuoteState.PAID : age >= SPLIT_GONE_S) {
        said.done.push(one.id);
        if (one.quote && one.sent) said.went.push({ id: one.id, sats: one.sent });
      } else if (one.quote && !quote && old(one)) said.done.push(one.id);
      // Unpaid, though it could still be: it stays, and makes room where that is needed. A request just sent, or one
      // on its way, does not.
      else said.looked.push({ id: one.id, empty: !!one.quote && quote?.state === MeltQuoteState.UNPAID && age >= UNPAID_FOR_SURE_S });
    }
    return said;
  }

  type Claimed = "added" | "taken" | "unpaid" | "busy";
  /** Quotes this page is asking about now, where the browser has no locks. */
  const claiming = new Set<string>();
  /**
   * One invoice's sats, taken once: by one tab at a time, and by one of this page's own at a time. "busy" where another
   * is at it. Once the mint has settled it, what was written down of it is let go.
   */
  async function claimOnce(funding: FundQuote, added?: () => void, begins?: () => Promise<() => void>): Promise<Claimed> {
    const mine = forAccount(state.of);
    const run = async (): Promise<Claimed> => {
      if (claiming.has(funding.quote)) return "busy";
      claiming.add(funding.quote);
      try {
        const claimed = await claimNow(funding, added, begins);
        if (claimed === "added" || claimed === "taken") await store.funding?.({ ...mine, done: [funding.quote] }).catch(() => undefined);
        return claimed;
      } finally {
        claiming.delete(funding.quote);
      }
    };
    const locks = pageLocks();
    if (!locks) return run();
    return locks.request(`bitlogin:ecash-funding:${funding.quote}`, { ifAvailable: true }, (lock) => (lock ? run() : ("busy" as const)));
  }
  async function claimNow(funding: FundQuote, added?: () => void, begins?: () => Promise<() => void>): Promise<Claimed> {
    const mine = forAccount(state.of);
    let over: (() => void) | undefined;
    try {
      const { MintQuoteState } = await lib();
      const wallet = await at(funding.mint);
      const checked = await wallet.checkMintQuoteBolt11(funding.quote);
      if (checked.state === MintQuoteState.ISSUED) {
        // Taken already, in another tab or before a reload: what isn't held yet was written down first (`mend`).
        const left = ((await store.funding?.({})) ?? []).find((one) => one.quote === funding.quote);
        await mend();
        const newest = await store.load();
        if (mine.of && newest.of && newest.of !== mine.of) throw new EcashError("signed-out", OTHER_HERE);
        state = newest;
        const parts = seedParts();
        // Still open here, though the mint has given its sats: they were never kept. Made by the seed, they had no note,
        // and are found from it. It is this top-up being finished, and looks no further than its amount.
        if (left && parts) {
          // Held at any mint, not only here: what is held already isn't this top-up.
          const held = new Set(state.tokens.flatMap((token) => token.proofs.map((proof) => proof.secret)));
          const is = await whose();
          const { lastFromSeed } = await import("./seedRestore.js");
          const proofs = plain(await lastFromSeed({ wallet, seed: parts, amount: funding.amount, held: (secret) => held.has(secret), own: (id) => is(funding.mint, id) === "own" }));
          if (proofs.length) {
            state = await store.roll({ ...forAccount(left.of), destroy: [], keep: [{ mint: funding.mint, proofs }], history: { direction: "in", amount: sumProofs(proofs) } });
            return "added";
          }
        }
        return "taken";
      }
      if (checked.state !== MintQuoteState.PAID) return "unpaid";
      // Signed out here by clearing, past the moment sats in hand are still kept (2026-12-03): the mint is not asked
      // to issue what nothing would keep. The invoice stays paid at the mint, to be claimed after signing in again.
      const may = store.canKeep ? await store.canKeep(mine.of) : true;
      if (may === "other") throw new EcashError("signed-out", OTHER_HERE);
      if (!may) throw new EcashError("signed-out", "This browser's BitLogin data was cleared, so you're signed out here. Your invoice is paid and its sats are waiting at the mint: sign in again and open your wallet to add them.");
      over = await begins?.();
      // By the seed where this mint has passed the trial (rule 4), so the key alone can bring these sats back;
      // otherwise as before. A mint with every lane in use stays unseeded: nothing was asked of it yet.
      // Signed out by clearing: this browser has no seed of that account any more, and another's is never used.
      const seeded = may === "cleared" ? null : await seededAt(funding.mint, wallet, mine.of);
      let minted: Awaited<ReturnType<CashuWallet["mintProofsBolt11"]>> | null = null;
      if (seeded) {
        try {
          minted = await seeded.add(funding.amount, checked);
        } catch (err) {
          // No lane to be had, or no lock in the worker: nothing was asked of the mint yet, so it is added as before.
          // Or keys that aren't the pinned ones: refused before the mint was asked to sign, so added as before too.
          // Or a keyset the seed isn't used for (worker/ecashLanes.ts, takePart): refused before anything was asked.
          const code = (err as { code?: string })?.code;
          if (code === "pin-mismatch") keysChanged.add(funding.mint);
          if (code !== "no-lane" && code !== "no-seed-here" && code !== "pin-mismatch" && code !== "part-taken" && code !== "parts-unread") throw err;
        }
      }
      /** `found`: a note or the seed brings these back, so where they can't be kept now they are at the next opening. */
      const keep = async (made: Parameters<typeof plain>[0], account: { of?: string }, found: boolean) => {
        const proofs = plain(made);
        // Sealed in this browser: shown as held from then on, marked as not on a relay yet, until the roll's answer.
        const sealed = () => {
          state = { ...state, tokens: [...state.tokens, { event: "local:sealed", mint: funding.mint, proofs }], unsaved: true };
          added?.();
        };
        state = await store.roll({ ...account, destroy: [], keep: [{ mint: funding.mint, proofs }], history: { direction: "in", amount: sumProofs(proofs) } }, sealed).catch((err: unknown) => {
          throw found ? new EcashError("mint", "Your mint gave these sats, but they couldn't be written into your wallet just now. Open your wallet again in a minute to add them.") : err;
        });
        return "added" as const;
      };
      // Made by the seed: where another account is signed in by now they are left, and its own finds them from it.
      if (minted) return await keep(minted, mine, true);
      // Written down first, as a payment is. Where it can't be, the mint isn't asked: the invoice stays paid there, and
      // is asked about again. Signed out by clearing a moment ago, its id is gone from here too, so then it is asked for
      // all the same, and what the mint makes is kept on relays.
      const asked = await wallet.prepareMint("bolt11", funding.amount, checked);
      return await writtenFirst(funding.mint, asked.outputData, async (account, _, written) => keep(await wallet.completeMint(asked), account, written), {
        ...mine,
        unwritten: "Your sats are paid for and waiting at the mint. They couldn't be written down here first, so they weren't taken yet. Open your wallet again in a minute to add them.",
        evenSo: async () => (await store.canKeep?.(mine.of)) === "cleared"
      });
    } catch (err) {
      // Another account signed in since the look above: its seed isn't used, nor its wallet written to.
      if ((err as { code?: string })?.code === "other-account") throw new EcashError("signed-out", OTHER_HERE);
      // Signed without a proof: said in the worker's own words, which say where the sats are.
      if ((err as { code?: string })?.code === "no-dleq") throw new EcashError("mint", (err as Error).message);
      throw mintError(err);
    } finally {
      over?.();
    }
  }

  let arrivedSats = 0;
  let collecting: Promise<void> | null = null;
  /**
   * Every invoice left open here is asked about: paid, its sats are taken; unpaid and run out, by the mint's own word,
   * it is let go. A mint that doesn't answer keeps it, for as long as it keeps a payment left half done. The mints are
   * asked side by side, each for a limited time.
   */
  const collect = (): Promise<void> => (collecting ??= collectAll().catch(() => undefined).finally(() => (collecting = null)));
  async function collectAll(): Promise<void> {
    const open = (await store.funding?.({})) ?? [];
    const free = open.filter((one) => !claiming.has(one.quote));
    await Promise.all([...new Set(free.map((one) => one.mint))].map((mint) => collectAt(free.filter((one) => one.mint === mint)).catch(() => undefined)));
  }
  /** A sign-out or a switch waits for sats being taken, as for a payment. Where one is already waiting, none are begun. */
  const unlessLeaving = async (): Promise<() => void> => {
    const over = await paymentBegins();
    if (!over) throw new EcashError("mint", "Signing out: this invoice is asked about again at the next opening.");
    return over;
  };
  async function collectAt(open: EcashFunding[]): Promise<void> {
    // The account may be changed while a mint is being waited for.
    const mine = forAccount(open[0]!.of);
    const until = Date.now() + (options.mendWaitMs ?? MEND_WAIT_MS);
    for (const one of open) {
      if (state.of !== one.of) return;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<null>((done) => (timer = setTimeout(() => done(null), Math.max(0, until - Date.now()))));
      // One still on its way past the limit finishes by itself, and is counted then.
      const asking = claimOnce(one, undefined, unlessLeaving).then((claimed) => (claimed === "added" && (arrivedSats += one.amount), claimed));
      const said = await Promise.race([asking.catch(() => null), late]);
      clearTimeout(timer);
      if (said === "unpaid") {
        // A day past its end: this device's clock may be ahead of the mint's, and it could then still be paid.
        const over = now() > (one.expiresAt ?? one.at + UNANSWERED_S) + RUN_OUT_S;
        await store.funding!({ ...mine, ...(over ? { done: [one.quote] } : { asked: [{ quote: one.quote, answered: true }] }) });
      } else if (said === null) {
        const tooLong = one.silent !== undefined && now() - one.silent >= UNANSWERED_S;
        await store.funding!({ ...mine, ...(tooLong ? { done: [one.quote] } : { asked: [{ quote: one.quote, answered: false }] }) });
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
    const of = state.of;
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
          const held = new Set<string>();
          for (let i = 0; i < proofs.length; i += RECONCILE_CHUNK) {
            const chunk = proofs.slice(i, i + RECONCILE_CHUNK);
            const states = await wallet.checkProofsStates(chunk);
            // An answer of the wrong length is no answer: nothing is dropped on it.
            if (states.length !== chunk.length) throw new Error("the mint answered for other proofs");
            chunk.forEach((proof, j) => states[j]?.state === CheckStateEnum.SPENT && spent.add(proof.secret));
            chunk.forEach((proof, j) => states[j]?.state === CheckStateEnum.PENDING && held.add(proof.secret));
          }
          waiting.set(mint, held);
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
      // Replaced while the mint was being asked, by a payment say: what it says of the old ones is not written over that.
      const now_ = new Set(state.tokens.map((token) => token.event));
      if (dirty.some((token) => !now_.has(token.event))) {
        unconfirmed.add(found.mint);
        continue;
      }
      const unspent = dirty.flatMap((token) => token.proofs.filter((proof) => !found.spent.has(proof.secret)));
      try {
        state = await store.roll({ ...forAccount(of), destroy: dirty.map((token) => token.event), keep: [{ mint: found.mint, proofs: unspent }] });
        unconfirmed.delete(found.mint);
      } catch {
        /* not written now: asked again, and put right, at the next opening. Until then, unconfirmed. */
        unconfirmed.add(found.mint);
      }
    }
  }

  /**
   * A payment the mint answered with a no because its proofs are held: whether it is certain that nothing was paid.
   * Only where the mint says "unpaid" of this very payment, and no earlier one for the same invoice may still go, at
   * this mint or another. Anything else, or a mint that doesn't answer, isn't certain.
   */
  async function neverTaken(err: unknown, quoted: PayQuote, quote: string): Promise<boolean> {
    const { MeltQuoteState, MintOperationError } = await lib();
    if (!quote || !store.begun || !(err instanceof MintOperationError) || !(err.code === 11002 || /pending/iu.test(err.message))) return false;
    const sure = async () => {
      if ((await (await at(quoted.mint)).checkMeltQuoteBolt11(quote)).state !== MeltQuoteState.UNPAID) return false;
      const others = (await store.begun!(forAccount(state.of))).filter((one) => one.quote && one.quote !== quote);
      const said = await Promise.all(others.map(async (one) => (await at(one.mint)).checkMeltQuoteBolt11(one.quote!)));
      return !said.some((other) => other.request.toLowerCase() === quoted.invoice.toLowerCase());
    };
    return Promise.race([sure(), new Promise<false>((done) => setTimeout(() => done(false), ENDED_WAIT_MS))]).catch(() => false);
  }

  return {
    /**
     * Open the wallet: read it from relays, then (unless `check` is false) put right anything a mint says is spent.
     * The mints can be asked afterwards, with `check()`, so the balance is on screen first.
     */
    async open(o: { check?: boolean } = {}): Promise<EcashState> {
      opens++;
      state = await store.load();
      if (!state.offline && o.check !== false) await reconcile();
      // What a payment left half done is looked into behind: a mint that answers at once is in this balance, and one
      // that is slow or down keeps nobody waiting. The balance can go up when it answers.
      if (!state.offline) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([Promise.all([mend(), collect()]), new Promise<void>((done) => (timer = setTimeout(done, o.check === false ? 0 : OPEN_WAITS_MS)))]);
        clearTimeout(timer);
      }
      return state;
    },
    /** What the browser holds, shown at once while `open` reads relays. Nothing is spent or written from it. */
    async peek(): Promise<EcashState | null> {
      if (!store.peek) return null;
      // One that answers late (2026-12-22) changes nothing: once `open` has begun, or anything else put its own state
      // here, this older copy would come over it. Null then, as where nothing is held.
      const [before, began] = [state, opens];
      const held = await store.peek();
      if (state !== before || opens !== began) return null;
      state = held;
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
    /** Once every mint asked about a payment left half done has answered, or was waited for long enough. */
    mended: async (): Promise<void> => void (await Promise.all([mending, collecting])),
    state: (): EcashState => state,
    /** The mints whose balance the last check with them couldn't confirm. Their sats may include some spent elsewhere. */
    unconfirmed: (): string[] => [...unconfirmed],
    balance: (mint?: string): number => (mint ? balanceAt(mint) : sumProofs(state.tokens.flatMap((token) => token.proofs))),
    /** Of the balance, the sats a mint holds for a payment whose end isn't known: no other payment can use them. */
    waiting: (mint?: string): number => (mint ? [mint] : [...waiting.keys()]).reduce((sum, one) => sum + sumProofs(waitingAt(one)), 0),
    /** What one mint holds that a payment can use now: its balance, without what waits on an earlier payment. */
    free: (mint: string): number => sumProofs(freeAt(mint)),
    /**
     * The most a mint takes for itself when these sums are paid from it one after another: for the split before each,
     * and for what each spends. 0 at a mint that charges nothing for that. `adding`: sats are to be added first, so
     * there will be more proofs than now. Asks the mint for its keys at most, and spends nothing.
     */
    async mintFees(mint: string, sums: readonly number[], adding = false): Promise<number> {
      const wallet = await at(mint).catch((err) => {
        throw mintError(err);
      });
      const each = (proofs: number): number => Number(wallet.getFeesForKeyset(proofs, wallet.keysetId));
      const held = freeAt(mint);
      // The first split may take everything held, older keys included. What it leaves is at most one proof of each size.
      const first = (held.length ? wallet.getFeesForProofs(held).toNumber() : 0) + (adding ? each(ADDED_PROOFS) : 0);
      return sums.reduce((sum, sats, i) => sum + (i === 0 ? first : each(KEPT_PROOFS)) + each(Math.floor(Math.log2(Math.max(1, sats))) + 2), 0);
    },
    /** Sats of payments nobody knew the end of, found paid since this wallet was made: they have left it. */
    settled: (): number => settledSats,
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
      if (!state.mints.includes(mint)) {
        // The same keys as another of its mints, as one mint at two addresses has: it isn't added beside it.
        const ids = await listedAt(mint).catch((): string[] => []);
        for (const other of state.mints) {
          const theirs = [...(state.lists?.find((l) => l.mint === other)?.ids ?? []), ...(notWhole(other) ? await listedAt(other).catch((): string[] => []) : [])];
          if (theirs.some((id) => ids.includes(id))) throw new EcashError("same-keys", `This mint uses the same keys as ${new URL(other).host}, which is in your wallet already. BitLogin can't tell them apart, so it wasn't added.`);
        }
      }
      state = await store.setMints([...new Set([...state.mints, mint])]);
      await noteLists([mint]).catch(() => {});
      return state;
    },
    async removeMint(mint: string): Promise<EcashState> {
      emptied(mint);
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
        const funding: FundQuote = { mint, amount: sats, invoice: quote.request, quote: quote.quote, ...(expiresAt ? { expiresAt } : {}) };
        // Written down before it is shown: paid from another app with this page gone, its sats are found again.
        await store.funding?.({ ...forAccount(state.of), add: { ...funding, at: now() } }).catch(() => {
          throw new EcashError("mint", "This invoice couldn't be written down in this browser first, so it isn't shown. Nothing was paid. Try again.");
        });
        return funding;
      } catch (err) {
        throw mintError(err);
      }
    },
    /**
     * Take the sats of a funding invoice, once it is paid. Resolves false while it is not. `added` is called once the
     * mint has issued them and they are sealed in this browser, before relays have them: from then on they are kept.
     * `begins` is called once it is paid, before the mint is asked for them, and what it answers when that is over.
     */
    async claim(funding: FundQuote, added?: () => void, begins?: () => Promise<() => void>): Promise<boolean> {
      return ["added", "taken"].includes(await claimOnce(funding, added, begins));
    },
    /** `claim`, saying which: "busy" is another tab, or `collect` here, at it now. Only "unpaid" is the mint's own no. */
    claimed(funding: FundQuote, added?: () => void, begins?: () => Promise<() => void>): Promise<Claimed> {
      return claimOnce(funding, added, begins);
    },
    /**
     * Ask about every invoice left open here, as at an opening: for a page that comes back to the front. Resolves when
     * each mint has answered or was waited for long enough.
     */
    collect: (): Promise<void> => collect(),
    /** What has arrived for invoices left open, in sats, since this was last asked. */
    arrived(): number {
      const sats = arrivedSats;
      arrivedSats = 0;
      return sats;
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
    async restore(how: { without?: boolean } = {}): Promise<{
      found: number;
      mints: { mint: string; sats: number; trouble?: string; skipped?: number; shares?: "neither" | "other" }[];
      /** Mints that didn't answer and whose keysets were never written down: others' keysets wait for them. */
      waitsFor?: string[];
    }> {
      const parts = seedParts();
      if (!parts) throw new EcashError("no-wallet", "This wallet can't use a seed here.");
      // Another account may be signed in before the last mint has answered: what is found is this one's.
      const account = forAccount(state.of);
      const { restoreFromMint } = await import("./seedRestore.js");
      const { isPartTaken, PARTS_UNREAD, RESTORE_UNREAD, RESTORE_WAITS } = await import("./seedLanes.js");
      const mints: { mint: string; sats: number; trouble?: string; skipped?: number; shares?: "neither" | "other" }[] = [];
      // The newest record first: a mint another device added is compared too.
      state = await store.load();
      // The mints compared before any is asked (`whoseKeysets`). One that doesn't answer now isn't asked in this restore either.
      const compared = state.mints;
      /** One that came in meanwhile was compared with none of them: nobody is asked, and the next press takes it in. */
      const cameIn = (): void => {
        if (state.mints.some((mint) => !compared.includes(mint))) throw new EcashError("mint", "A mint was just added to this wallet on another device, so no mint was asked yet. Press Restore again.");
      };
      await noteLists(state.mints).catch(() => {});
      const silent = new Map<string, string>();
      const lists = await Promise.all(state.mints.map(async (mint) => ({ mint, ids: await listedAt(mint).catch((err: unknown) => (silent.set(mint, (err as Error)?.message || "no answer"), [])) })));
      const now = lists.filter((l) => !silent.has(l.mint));
      if (now.some((l) => l.ids.length)) {
        // The newest record, with what other devices used: read now, and no mint is asked where no relay answers.
        const known = await store.load();
        if (known.offline) throw new EcashError("mint", RESTORE_WAITS);
        state = known;
        cameIn();
      }
      const is = await whose(now);
      // Silent, and not wholly written down: the others' keysets wait, unless the person goes on without it. One this
      // account has tried at that very mint is asked about as before.
      const unknown = how.without ? [] : [...silent.keys()].filter((mint) => state.mints.includes(mint) && notWhole(mint));
      const tried = (mint: string, id: string): boolean => (state.trials ?? []).some((t) => t.mint === mint && t.keysetId === id);
      const waits = (mint: string, id: string): boolean => unknown.length > 0 && is(mint, id) === "own" && !tried(mint, id);
      const asks = now.flatMap(({ mint, ids }) => ids.filter((id) => is(mint, id) === "own" && !waits(mint, id)));
      if (now.some((l) => l.ids.length)) {
        // On the record before any mint is asked, so another device knows too.
        try {
          for (const id of asks.filter((one) => /^0[01][0-9a-f]+$/u.test(one))) await parts.blinded(id, 1, 1).catch((err: unknown) => (isPartTaken(err) ? [] : Promise.reject(err)));
        } catch (err) {
          throw (err as { code?: string })?.code === PARTS_UNREAD ? new EcashError("mint", RESTORE_UNREAD) : err;
        }
        state = await store.load();
        cameIn();
      }
      const waiting = now.some(({ mint, ids }) => ids.some((id) => waits(mint, id)));
      for (const mint of compared.filter((one) => state.mints.includes(one))) {
        if (silent.has(mint)) {
          mints.push({ mint, sats: 0, trouble: silent.get(mint)! });
          continue;
        }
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
          const mine = now.find((l) => l.mint === mint)?.ids ?? [];
          const only = new Set(mine.filter((id) => is(mint, id) === "own" && !waits(mint, id)));
          const restored = await restoreFromMint({ wallet, seed: parts, only, highest: (id) => known.get(id) ?? {} });
          // Held already, here or at another mint: never booked a second time.
          const held = new Set(state.tokens.flatMap((token) => token.proofs.map((p) => p.secret)));
          const fresh = plain(restored.proofs).filter((p) => !held.has(p.secret));
          const heldHere = new Set(proofsAt(mint).map((p) => p.secret));
          const elsewhere = restored.proofs.some((p) => held.has(p.secret) && !heldHere.has(p.secret));
          const kept = restored.left.filter((id) => mine.includes(id) && !waits(mint, id));
          if (fresh.length) state = await store.roll({ ...account, destroy: [], keep: [{ mint, proofs: fresh }], history: { direction: "in", amount: sumProofs(fresh) } });
          // This browser's own lane in each keyset, past what the mint has signed in it: the worker moves it, under its
          // lock, never back and never to another lane.
          for (const [id, lanes] of Object.entries(restored.next)) {
            const mine = await parts.lane(id).catch(() => null);
            const past = mine ? lanes[mine.lane] : undefined;
            if (mine && past !== undefined && past > mine.next) await parts.forward(id, past);
          }
          mints.push({ mint, sats: sumProofs(fresh), ...(restored.skipped ? { skipped: restored.skipped } : {}), ...(kept.length || elsewhere ? { shares: kept.some((id) => is(mint, id) === "neither") ? ("neither" as const) : ("other" as const) } : {}) });
        } catch (err) {
          mints.push({ mint, sats: 0, trouble: (err as Error)?.message || "no answer" });
        }
      }
      return { found: mints.reduce((n, m) => n + m.sats, 0), mints, ...(waiting ? { waitsFor: unknown } : {}) };
    },
    /** Write down what this wallet's mints list, once they answer: behind the balance, and only where it is new. */
    noteMints: (): Promise<void> => noteLists(state.mints),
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
    /** Whether the seed is kept from a mint's current keyset (`whoseKeysets`): named before sats are added. */
    async seedSharedAt(mint: string): Promise<boolean> {
      const parts = seedParts();
      if (!parts) return false;
      try {
        const { keysetId } = await at(mint);
        return (await parts.shared(keysetId)) || (await whose())(mint, keysetId) !== "own";
      } catch {
        return false;
      }
    },
    /** Whether a mint's current keyset is one the seed is used for (rule 4), as the screen names it. */
    async seededMint(mint: string): Promise<boolean> {
      const parts = seedParts();
      if (!parts) return false;
      try {
        const { keysetId } = await at(mint);
        return passed(mint, keysetId) && !(await parts.shared(keysetId)) && (await whose())(mint, keysetId) === "own";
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
      const { of } = state;
      // The newest record: a mint another device added is compared with this one too.
      const newest = await store.load();
      if (newest.of !== of) throw new EcashError("signed-out", "Another account is signed in now.");
      state = newest;
      if (!state.mints.includes(mint)) throw new EcashError("no-wallet", "That mint is not in this wallet.");
      const { tryMint } = await import("./mintTrial.js");
      let wallet: CashuWallet;
      try {
        wallet = await at(mint);
        // A mint that doesn't say it restores (NUT-09) and proves what it signs (NUT-12) is not tried, and
        // nothing is split for it.
        const info = (await wallet.mint.getInfo()) as unknown as { nuts?: Record<string, { supported?: boolean; disabled?: boolean } | undefined> };
        const lacks = [9, 12].some((n) => !info.nuts?.[String(n)] || info.nuts[String(n)]!.supported === false || info.nuts[String(n)]!.disabled === true);
        if (lacks) return { outcome: "not-tried", why: "This mint doesn't say it can restore what it signed and prove it, so it can't be restored from.", cost: 0 };
        // Your key isn't used for this keyset: said before anything is split for the trial.
        // So is one that can't be compared yet, because another mint of this wallet was never seen and doesn't answer.
        const beside = await unseenBeside(mint);
        if (beside.silent.length) return { outcome: "not-tried", why: `${new URL(beside.silent[0]!).host} isn't answering, so BitLogin can't check this mint against it. Try again once it answers.`, cost: 0 };
        if ((await seed.shared(wallet.keysetId)) || (await whose([...beside.now, { mint, ids: [wallet.keysetId] }]))(mint, wallet.keysetId) !== "own") return { outcome: "not-tried", why: (await import("./seedLanes.js")).SHARES_PART, cost: 0 };
        // Charging for a swap would make the trial cost more than a sat: not tried, and nothing split for it.
        if (Number(wallet.getFeesForKeyset(1, wallet.keysetId)) > 0) return { outcome: "not-tried", why: "This mint charges for each swap, so it can't be tried for one sat.", cost: 0 };
        // A 1-sat proof to try with: split one off where none is held, and keep the split at once.
        if (!freeAt(mint).some((p) => p.amount === 1)) {
          const before = tokensAt(mint);
          const held = waitingAt(mint);
          const swap = await wallet.prepareSwapToSend(1, freeAt(mint), { includeFees: true });
          await writtenFirst(
            mint,
            [...(swap.keepOutputs ?? []), ...(swap.sendOutputs ?? [])],
            async (account) => {
              const split = await wallet.completeSwap(swap);
              state = await store.roll({ ...account, destroy: before.map((t) => t.event), keep: [{ mint, proofs: [...plain(split.keep), ...plain(split.send), ...held] }] });
            },
            { of, unwritten: "This test couldn't be written down first, so nothing was spent." }
          );
        }
      } catch (err) {
        throw mintError(err);
      }
      const proof = freeAt(mint).find((p) => p.amount === 1)!;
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
            state = await store.roll({ ...forAccount(of), destroy: held.map((t) => t.event), keep: [{ mint, proofs: [...rest, once] }] });
          }
        });
      } catch (err) {
        // Refused by the worker before the trial's output was made: the mint was asked nothing, the sat is held.
        if ((err as { code?: string })?.code === "part-taken") return { outcome: "not-tried", why: (await import("./seedLanes.js")).SHARES_PART, cost: 0 };
        // Where it stopped is unknown from here: the mint is asked what is spent, and nothing is dropped on a guess.
        await reconcile();
        if (err instanceof EcashError) throw err;
        // Every end says what became of the sat, as far as the mint says it.
        const tested = (once ?? proof) as EcashProof;
        const { CheckStateEnum } = await lib();
        const [now] = await wallet.checkProofsStates([tested as never]).catch(() => []);
        const said = String((err as Error)?.message || "no answer").slice(0, 160);
        const sat = now?.state === CheckStateEnum.UNSPENT ? "Your sat is still in your wallet." : now?.state !== CheckStateEnum.SPENT ? "It hasn't said what became of the sat it was tested with." : once ? "The sat it was tested with was spent." : "Its answer about the sat was lost: restoring from your mints can find it.";
        throw new EcashError("mint", isNetworkError(err) ? `The mint didn't answer. ${sat}` : `The test didn't finish: the mint said "${said}". ${sat}`);
      }
      if (result.outcome === "not-tried") return { outcome: "not-tried", why: result.why, cost: 0 };
      // Failed: the proof the trial ended with is spent, and that sat is gone, said once in the history.
      const spent = once as EcashProof | null;
      // A mint that signed again yet left the proof unspent (cost 0) has taken nothing: it stays held.
      if (result.outcome === "failed" && spent && result.cost > 0) {
        const left = proofsAt(mint).filter((p) => p.secret !== spent.secret);
        state = await store.roll({ ...forAccount(of), destroy: tokensAt(mint).map((t) => t.event), keep: [{ mint, proofs: left }], ...(result.cost ? { history: { direction: "out" as const, amount: result.cost } } : {}) });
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
        const wallet = await at(mint);
        const swap = await wallet.prepareSwapToReceive(tokenText.trim());
        return await writtenFirst(
          mint,
          [...(swap.keepOutputs ?? []), ...(swap.sendOutputs ?? [])],
          async (account) => {
            const proofs = plain((await wallet.completeSwap(swap)).keep);
            state = await store.roll({ ...account, destroy: [], keep: [{ mint, proofs }], history: { direction: "in", amount: sumProofs(proofs) } });
            return { mint, sats: sumProofs(proofs) };
          },
          { unwritten: "This token couldn't be written down first, so nothing was taken from it. Try again." }
        );
      } catch (err) {
        if (err instanceof EcashError) throw err;
        throw mintError(err);
      }
    },

    /** What paying an invoice would cost, from the mint that can best afford it. Spends nothing. */
    async quote(invoiceText: string, fromMint?: string): Promise<PayQuote> {
      const invoice = cleanInvoice(invoiceText);
      if (!invoice) throw new EcashError("bad-input", "That is not a Lightning invoice.");
      const mint = fromMint ?? [...state.mints].sort((a, b) => sumProofs(freeAt(b)) - sumProofs(freeAt(a)) || balanceAt(b) - balanceAt(a))[0];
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
      // Short only by what waits: the mint may know by now, so it is asked again first.
      if (sumProofs(freeAt(mint)) < need) await reconcile();
      if (sumProofs(freeAt(mint)) < need) throw new EcashError("not-enough", shortWords(need, balanceAt(mint), sumProofs(waitingAt(mint))));
      const before = tokensAt(mint);
      const have = freeAt(mint);
      /** Not used here, and written back with what is kept: every record they are in is replaced. */
      const aside = waitingAt(mint);
      const { of } = state;
      const heldBefore = sumProofs(have);
      let send: EcashProof[];
      /** What the mint took for splitting. Counted here, not from the balance: that may go up meanwhile (`mend`). */
      let splitCost = 0;
      try {
        const wallet = await at(mint);
        const whole = exactly(wallet, need, have);
        const keepSplit = async (split: { keep: Parameters<typeof plain>[0]; send: Parameters<typeof plain>[0] }) => {
          const chosen = plain(split.send);
          splitCost = heldBefore - sumProofs(plain(split.keep)) - sumProofs(chosen);
          state = await store.roll({ ...forAccount(of), destroy: before.map((token) => token.event), keep: [{ mint, proofs: [...plain(split.keep), ...chosen, ...aside] }] });
          return chosen;
        };
        if (whole) send = await keepSplit(whole);
        else {
          // The mint splits: the old proofs are gone when it answers, and the new ones are written down before it is asked.
          const swap = await wallet.prepareSwapToSend(need, have, { includeFees: true });
          send = await writtenFirst(mint, [...(swap.keepOutputs ?? []), ...(swap.sendOutputs ?? [])], async () => keepSplit(await wallet.completeSwap(swap)), { of });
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
      const quoteId = String((quoted.quote as { quote?: unknown } | null)?.quote ?? "");
      return writtenFirst(mint, melt.outputData, async (_, tell) => {
        let melted: Awaited<ReturnType<CashuWallet["meltProofsBolt11"]>>;
        try {
          melted = await wallet.completeMelt(melt);
        } catch (err) {
          // Paid or not, nobody knows from here. Nothing is dropped: the mint is asked what is spent.
          await reconcile().catch(() => {});
          if (await neverTaken(err, quoted, quoteId)) throw new EcashError("refused", `The mint didn't take this payment, so nothing was paid. Some of your sats there are waiting on an earlier payment. ${send.some((proof) => isWaiting(mint, proof)) ? "Try again: the wallet leaves those out now." : "Try again in a few minutes."}`);
          throw mintError(err);
        }
        const { MeltQuoteState } = await lib();
        if (melted.quote.state !== MeltQuoteState.PAID) {
          await reconcile().catch(() => {});
          throw new EcashError("not-paid", "The mint has not paid it yet. If it does, the sats are spent; if not, they stay yours. Open the wallet again in a minute to see.");
        }
        const change = plain(melted.change);
        // Everything that left the wallet: the invoice, what routing cost, and any fee the mint takes on its own proofs.
        const spent = splitCost + sumProofs(send) - sumProofs(change);
        const history = (await tell()) ? { history: { direction: "out" as const, amount: spent } } : {};
        state = await store.roll({ ...forAccount(of), destroy: held.map((token) => token.event), keep: [{ mint, proofs: [...rest, ...change] }], ...history }).catch((err: unknown) => {
          // Paid, and what is left couldn't be written down: never said as "nothing went".
          throw err instanceof EcashError ? err : new EcashError("unsaved", "It was paid, but your wallet couldn't be saved just now. Open the wallet again in a minute.");
        });
        return { paid: quoted.amount, fee: spent - quoted.amount, preimage: melted.quote.payment_preimage ?? null };
      }, { quote: quoteId, sent: splitCost + sumProofs(send), of });
    }
  };
}

export type EcashWalletApi = ReturnType<typeof createEcashWallet>;
