/**
 * The wallet adding sats by the seed (docs/ecash-seed-counter.md, step 3): only at a mint whose keyset passed the
 * trial, only at the person's press, and only where the browser can keep two tabs apart. Against the mock mints, with
 * the worker's store over relays held in memory. Pretend sats, on this machine only.
 */
import { createServer } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { Wallet } from "@cashu/cashu-ts";
import { NostrSigner } from "@bitlogin/core/account";
import { generatePrivateKey } from "@bitlogin/core/crypto";
import { InMemoryKeyValueStore } from "@bitlogin/core/storage";
import type { NostrEvent, NostrFilter, RelayPublishOutcome } from "@bitlogin/core/nostr";
import { keepEcashTrial, loadEcash, noteEcashLists, rollEcash, setEcashMints, type EcashRelays } from "../worker/ecashStore.js";
import { ecashSeed } from "../worker/ecashSeed.js";
import { ecashBegun } from "../worker/ecashBegun.js";
import { ecashFunding } from "../worker/ecashFunding.js";
import { readCounters } from "../worker/ecashLanes.js";
import { createEcashWallet, type EcashStore } from "./wallet.js";
import { startMockMint, type MockMint, type MockMintOptions } from "./mockMint.js";
import { restoreFromMint } from "./seedRestore.js";
import { RESTORE_WAITS, SHARES_PART } from "./seedLanes.js";
import { standInLock, standInSeedWorker } from "./seedWorkerStandIn.js";

/** The page has navigator.locks (stood in: Node hasn't), as every current browser does. */
const LOCKS = { locks: true };

let mints: MockMint[] = [];
afterEach(async () => {
  await Promise.all(mints.map((m) => m.close()));
  mints = [];
});

/** One account's wallet in one browser: the worker's store, its seed, and its lanes kept in this browser. */
function account(opts: { seed?: boolean; from?: Uint8Array } = {}) {
  const signer = new NostrSigner(generatePrivateKey());
  const seed = opts.from ?? ecashSeed(generatePrivateKey());
  const events = new Map<string, NostrEvent>();
  const relays = {
    relayUrls: ["wss://a.example", "wss://b.example"],
    async queryQuorum(filter: NostrFilter) {
      return { outcomes: [{ events: [...events.values()].filter((e) => (filter.kinds ?? []).includes(e.kind)) }], respondedCount: 2 };
    },
    async publishAll(event: NostrEvent) {
      if (event.kind === 5) for (const tag of event.tags) if (tag[0] === "e") events.delete(tag[1]!);
      events.set(event.id, event);
      return this.relayUrls.map((relayUrl) => ({ relayUrl, result: { ok: true, message: "" } })) as RelayPublishOutcome[];
    }
  } as EcashRelays;
  const deps = { signer, store: new InMemoryKeyValueStore(), relays, newKey: () => "cd".repeat(32) };
  const lock = standInLock();
  const storeWith = (workerLock: typeof lock | null): EcashStore => ({
    load: () => loadEcash(deps),
    setMints: (m) => setEcashMints(deps, m),
    roll: (roll) => rollEcash(deps, roll),
    funding: (change) => ecashFunding(deps, change),
    begun: (change) => ecashBegun(deps, change),
    noteLists: (seen) => noteEcashLists(deps, seen),
    ...(opts.seed === false
      ? {}
      : {
          seed: standInSeedWorker({ signer, store: deps.store, seed, lock: workerLock }),
          keepTrial: (t: { mint: string; keysetId: string; outcome: "passed" | "failed" }) => keepEcashTrial(deps, t)
        })
  });
  /** How many keysets this browser has taken a lane in. */
  const lanesUsed = async () => Object.keys(await readCounters(deps)).length;
  /** The same browser's storage and relays, in a browser with no navigator.locks: its worker has none either. */
  const withoutLocks = () => storeWith(null);
  /** Another device of this account: a store of its own, the same relays, which can go silent for it. */
  const otherDevice = () => {
    let silent = false;
    const heard = { ...relays, queryQuorum: async (...args: Parameters<EcashRelays["queryQuorum"]>) => (silent ? { outcomes: [], respondedCount: 0 } : relays.queryQuorum(...args)) } as EcashRelays;
    const there = { ...deps, store: new InMemoryKeyValueStore(), relays: heard };
    const store: EcashStore = {
      load: () => loadEcash(there),
      setMints: (m) => setEcashMints(there, m),
      roll: (roll) => rollEcash(there, roll),
      noteLists: (seen) => noteEcashLists(there, seen),
      seed: standInSeedWorker({ signer, store: there.store, seed, lock: standInLock() }),
      keepTrial: (t) => keepEcashTrial(there, t)
    };
    return { store, silence: () => void (silent = true) };
  };
  /** The wallet record saved again by a BitLogin from before these rows: it writes only the rows it knows, dated later. */
  const olderSave = () => {
    const last = [...events.values()].filter((e) => e.kind === 17375).sort((a, b) => b.created_at - a.created_at)[0]!;
    const rows = (JSON.parse(signer.nip44Decrypt(signer.getPublicKey(), last.content)) as string[][]).filter((row) => row[0] !== "bitlogin-asked" && row[0] !== "bitlogin-lists");
    const event = signer.signEvent({ kind: 17375, created_at: last.created_at + 1, tags: last.tags, content: signer.nip44Encrypt(signer.getPublicKey(), JSON.stringify(rows)) });
    for (const e of [...events.values()]) if (e.kind === 17375) events.delete(e.id);
    events.set(event.id, event);
  };
  return { store: storeWith(lock), seed, lanesUsed, withoutLocks, otherDevice, olderSave };
}

async function mintWith(options: MockMintOptions = {}) {
  const mint = await startMockMint(options);
  mints.push(mint);
  return mint;
}
async function add(wallet: ReturnType<typeof createEcashWallet>, mint: MockMint, sats: number) {
  const funding = await wallet.fund(mint.url, sats);
  mint.payFunding(funding.quote);
  expect(await wallet.claim(funding)).toBe(true);
}
/** What the mint still owes this seed, found from the key alone: no relay, no wallet record. The trial's sat too. */
async function restorable(mint: MockMint, seed: Uint8Array) {
  const wallet = new Wallet(mint.url, { unit: "sat" });
  await wallet.loadMint();
  const { proofs } = await restoreFromMint({ wallet, seed: standInSeedWorker({ signer: new NostrSigner(generatePrivateKey()), store: new InMemoryKeyValueStore(), seed, lock: standInLock() }) });
  return proofs.reduce((n, p) => n + Number(p.amount), 0);
}

// Each restore asks a mint about thousands of outputs, made in the worker: a minute or more under load.
describe("the wallet adds by the seed only at a mint that passed the trial", { timeout: 120_000 }, () => {
  it("adds as before at a mint not yet tried, and opening the wallet tries nothing", async () => {
    const mint = await mintWith();
    const { store, seed, lanesUsed } = account();
    const wallet = createEcashWallet(store, LOCKS);
    await wallet.open();
    await wallet.addMint(mint.url);
    await add(wallet, mint, 5);
    await wallet.open();
    expect(wallet.state().trials ?? []).toEqual([]);
    expect(await wallet.seededMint(mint.url)).toBe(false);
    expect(await lanesUsed()).toBe(0);
    expect(await restorable(mint, seed)).toBe(0);
    expect(wallet.balance()).toBe(5);
  });

  it("knows whose it is after a mint's test, as before it: an invoice left open is still collected", async () => {
    const mint = await mintWith();
    const { store } = account();
    const wallet = createEcashWallet(store, LOCKS);
    await wallet.open();
    const of = wallet.state().of;
    expect(of).toMatch(/^[0-9a-f]{64}$/u);
    await wallet.addMint(mint.url);
    await add(wallet, mint, 4);
    expect(await wallet.tryMint(mint.url)).toEqual({ outcome: "passed", cost: 0 });
    expect(wallet.state().of).toBe(of);
    const funding = await wallet.fund(mint.url, 50);
    mint.payFunding(funding.quote);
    await wallet.collect();
    expect([wallet.balance(), wallet.arrived()]).toEqual([54, 50]);
  });

  it("names its account when it keeps sats added by the seed, and what Restore finds", async () => {
    const mint = await mintWith();
    const first = account();
    const named = (store: EcashStore, names: unknown[]): EcashStore => ({ ...store, roll: (roll, sealed) => (names.push(roll.of), store.roll(roll, sealed)) });
    const added: unknown[] = [];
    const wallet = createEcashWallet(named(first.store, added), LOCKS);
    await wallet.open();
    await wallet.addMint(mint.url);
    await add(wallet, mint, 4);
    expect(await wallet.tryMint(mint.url)).toEqual({ outcome: "passed", cost: 0 });
    added.length = 0;
    await add(wallet, mint, 13);
    expect(added).toEqual([wallet.state().of]);
    const fresh = account({ from: first.seed });
    const found: unknown[] = [];
    const again = createEcashWallet(named(fresh.store, found), LOCKS);
    await again.open();
    await again.addMint(mint.url);
    expect((await again.restore()).found).toBe(14);
    expect(found).toEqual([again.state().of]);
  });

  it("a top-up made by the seed, whose page went while the mint gave its sats, is finished at the next opening, and nothing else is looked for", async () => {
    const mint = await mintWith();
    const { store } = account();
    let lose = false;
    const page: EcashStore = { ...store, roll: (roll, sealed) => (lose ? Promise.reject(new Error("closed")) : store.roll(roll, sealed)) };
    const wallet = createEcashWallet(page, LOCKS);
    await wallet.open();
    await wallet.addMint(mint.url);
    await add(wallet, mint, 4);
    expect(await wallet.tryMint(mint.url)).toEqual({ outcome: "passed", cost: 0 });
    await add(wallet, mint, 50);
    const funding = await wallet.fund(mint.url, 1000);
    mint.payFunding(funding.quote);
    lose = true;
    await expect(wallet.claim(funding)).rejects.toThrow();
    expect(await store.begun!({}), "made by the seed: no note of it").toEqual([]);
    const restores = () => mint.requests.filter((r) => /\/v1\/restore/u.test(r)).length;
    const before = restores();
    const again = createEcashWallet(store, LOCKS);
    await again.open();
    await again.mended();
    expect([again.balance(), again.arrived()]).toEqual([1054, 1000]);
    expect(restores() - before, "one look back in this browser's own lane").toBe(1);
    expect(await store.funding!({})).toEqual([]);
    await again.open();
    await again.mended();
    expect(restores() - before).toBe(1);
    expect((await store.load()).tokens.flatMap((t) => t.proofs).reduce((n, p) => n + p.amount, 0)).toBe(1054);
  });

  it("passes a refusing mint at a press, keeps the sat, and from then adds what the key alone brings back", async () => {
    const mint = await mintWith();
    const { store, seed, lanesUsed } = account();
    const wallet = createEcashWallet(store, LOCKS);
    await wallet.open();
    await wallet.addMint(mint.url);
    // 4 sats: no 1-sat proof, so one is split off for the trial.
    await add(wallet, mint, 4);
    expect(await wallet.tryMint(mint.url)).toEqual({ outcome: "passed", cost: 0 });
    expect(wallet.balance()).toBe(4);
    expect(wallet.state().trials).toMatchObject([{ mint: mint.url, outcome: "passed" }]);
    expect(await wallet.seededMint(mint.url)).toBe(true);
    await add(wallet, mint, 21);
    expect(wallet.balance()).toBe(25);
    expect(await lanesUsed()).toBe(1);
    // The 21 added, and the trial's sat: made at a trial counter, which restore follows too.
    expect(await restorable(mint, seed)).toBe(22);
    // Another device of the account reads the trial with the wallet record, and the sats.
    const other = createEcashWallet(store, LOCKS);
    await other.open();
    expect(other.balance()).toBe(25);
    expect(await other.seededMint(mint.url)).toBe(true);
    // What it holds is spendable: checked with the mint, all of it unspent.
    await other.check();
    expect(other.balance()).toBe(25);
  });

  describe("sats asked for by one account, with another signed in when they are taken", () => {
    /** One page, whose worker answers for whoever is signed in; a seeded mint, and an invoice of the first account's, paid. */
    const paidThenAnother = async (may: "cleared" | "other") => {
      const mint = await mintWith();
      const [first, second] = [account(), account()];
      for (const one of [first, second]) {
        const wallet = createEcashWallet(one.store, LOCKS);
        await wallet.open();
        await wallet.addMint(mint.url);
        await add(wallet, mint, 4);
        expect(await wallet.tryMint(mint.url)).toMatchObject({ outcome: "passed" });
      }
      const mine = (await first.store.load()).of!;
      let signedIn = first.store;
      const asked: unknown[] = [];
      const kept: unknown[] = [];
      const other = () => Object.assign(new Error("Another account is signed in now, so nothing was changed."), { code: "other-account" });
      const page: EcashStore = {
        load: () => signedIn.load(),
        setMints: (m) => signedIn.setMints(m),
        funding: (change) => signedIn.funding!(change),
        begun: (change) => (change.of !== undefined && signedIn !== first.store ? Promise.reject(other()) : signedIn.begun!(change)),
        // Within the hour after clearing, the worker still keeps for the first account, whoever is signed in.
        roll: (roll) => (may === "cleared" && roll.of === mine ? (kept.push(roll), first.store.roll(roll)) : signedIn.roll(roll)),
        canKeep: async (of) => (asked.push(of), signedIn === first.store ? true : may),
        seed: { ...first.store.seed!, as: (of) => (signedIn === first.store ? first.store.seed! : of === mine ? (new Proxy({}, { get: () => () => Promise.reject(other()) }) as NonNullable<EcashStore["seed"]>) : second.store.seed!) }
      };
      const wallet = createEcashWallet(page, LOCKS);
      await wallet.open();
      expect(await wallet.seededMint(mint.url)).toBe(true);
      const funding = await wallet.fund(mint.url, 32);
      mint.payFunding(funding.quote);
      return { mint, first, second, mine, asked, kept, wallet, funding, page, change: () => void (signedIn = second.store) };
    };
    const has = async (one: ReturnType<typeof account>) => (await one.store.load()).tokens.flatMap((t) => t.proofs).reduce((n, p) => n + p.amount, 0);

    it("cleared within the hour: kept for the account that asked, and no seed is used", async () => {
      const on = await paidThenAnother("cleared");
      const seeds = [await restorable(on.mint, on.first.seed), await restorable(on.mint, on.second.seed)];
      on.change();
      expect(await on.wallet.claim(on.funding)).toBe(true);
      expect(new Set(on.asked)).toEqual(new Set([on.mine]));
      expect([await has(on.first), await has(on.second)]).toEqual([36, 4]);
      expect([await restorable(on.mint, on.first.seed), await restorable(on.mint, on.second.seed)]).toEqual(seeds);
    });

    it("otherwise: the mint isn't asked, it is said, and it is claimed once that account is back", async () => {
      const on = await paidThenAnother("other");
      on.change();
      const signed = on.mint.signedCount();
      await expect(on.wallet.claim(on.funding)).rejects.toMatchObject({ code: "signed-out", message: expect.stringMatching(/^Another account is signed in here now, so nothing was added/u) });
      expect(on.mint.signedCount()).toBe(signed);
      expect([await has(on.first), await has(on.second)]).toEqual([4, 4]);
      const back = createEcashWallet(on.first.store, LOCKS);
      await back.open();
      await back.collect();
      expect([await has(on.first), await has(on.second)]).toEqual([36, 4]);
    });

    it("signed in between the look and the seed: that account's seed isn't used", async () => {
      const on = await paidThenAnother("other");
      const signed = on.mint.signedCount();
      // `begins` runs after the look, and before anything is asked of the seed or the mint.
      await expect(on.wallet.claim(on.funding, undefined, async () => (on.change(), () => {}))).rejects.toMatchObject({ code: "signed-out" });
      expect(on.mint.signedCount()).toBe(signed);
      expect(await has(on.second)).toBe(4);
    });
  });

  it("fails a mint that signs again, at the cost of exactly one sat, and goes on adding as before", async () => {
    const mint = await mintWith({ signsAgain: true });
    const { store, seed, lanesUsed } = account();
    const wallet = createEcashWallet(store, LOCKS);
    await wallet.open();
    await wallet.addMint(mint.url);
    await add(wallet, mint, 3);
    expect(await wallet.tryMint(mint.url)).toEqual({ outcome: "failed", cost: 1 });
    expect(wallet.balance()).toBe(2);
    expect(wallet.state().trials).toMatchObject([{ mint: mint.url, outcome: "failed" }]);
    await add(wallet, mint, 8);
    expect(wallet.balance()).toBe(10);
    expect(await lanesUsed()).toBe(0);
    expect(await restorable(mint, seed)).toBe(0);
    await wallet.check();
    expect(wallet.balance()).toBe(10);
  });

  it("doesn't try a mint that can't restore, and spends nothing", async () => {
    const mint = await mintWith({ noRestore: true });
    const { store } = account();
    const wallet = createEcashWallet(store, LOCKS);
    await wallet.open();
    await wallet.addMint(mint.url);
    await add(wallet, mint, 1);
    const signed = mint.signedCount();
    expect(await wallet.tryMint(mint.url)).toMatchObject({ outcome: "not-tried", cost: 0 });
    expect(mint.signedCount()).toBe(signed);
    expect(wallet.balance()).toBe(1);
    expect(wallet.state().trials ?? []).toEqual([]);
  });

  it("adds as before, even after a passed trial, in a browser that can't keep two tabs apart", async () => {
    const mint = await mintWith();
    const { store, seed, lanesUsed, withoutLocks } = account();
    const tried = createEcashWallet(store, LOCKS);
    await tried.open();
    await tried.addMint(mint.url);
    await add(tried, mint, 2);
    expect(await tried.tryMint(mint.url)).toEqual({ outcome: "passed", cost: 0 });
    // The same wallet in a browser with no navigator.locks: neither the page nor its worker has one.
    const wallet = createEcashWallet(withoutLocks());
    await wallet.open();
    expect(wallet.seedHere()).toBe("no-locks");
    await add(wallet, mint, 6);
    expect(wallet.balance()).toBe(8);
    expect(await lanesUsed()).toBe(0);
    // Only the trial's sat is the seed's.
    expect(await restorable(mint, seed)).toBe(1);
  });

  it("restores from the mints with the key alone, every relay emptied, and never twice", async () => {
    const mint = await mintWith();
    const first = account();
    const wallet = createEcashWallet(first.store, LOCKS);
    await wallet.open();
    await wallet.addMint(mint.url);
    await add(wallet, mint, 1);
    expect(await wallet.tryMint(mint.url)).toEqual({ outcome: "passed", cost: 0 });
    await add(wallet, mint, 13);
    await add(wallet, mint, 8);
    // Restore where everything is held already: nothing new, nothing doubled.
    expect(await wallet.restore()).toEqual({ found: 0, mints: [{ mint: mint.url, sats: 0 }] });
    expect(wallet.balance()).toBe(22);
    // The same key in a new browser whose relays hold nothing of the wallet: its record is made anew, with the mint.
    const fresh = account({ from: first.seed });
    const again = createEcashWallet(fresh.store, LOCKS);
    await again.open();
    await again.addMint(mint.url);
    expect(again.balance()).toBe(0);
    expect(again.seedHere()).toBe("yes");
    // The 21 added and the trial's sat.
    expect(await again.restore()).toEqual({ found: 22, mints: [{ mint: mint.url, sats: 22 }] });
    expect(again.balance()).toBe(22);
    expect(await again.restore()).toMatchObject({ found: 0 });
    // What came back is spendable.
    await again.pay(await again.quote(mint.invoice(10)));
    expect(again.balance()).toBe(11);
    // The file's own budget (above): three restores, the most work here. Its own 60 s, from before that budget, ran out
    // once in a full run under load (2026-12-09).
  });

  it("says why the seed isn't used here", async () => {
    expect(createEcashWallet(account().store).seedHere()).toBe("no-locks");
    expect(createEcashWallet(account({ seed: false }).store, LOCKS).seedHere()).toBe("no-seed");
    expect(createEcashWallet(account().store, LOCKS).seedHere()).toBe("yes");
  });

  it("never seeds where the store has no seed", async () => {
    const mint = await mintWith();
    const { store } = account({ seed: false });
    const wallet = createEcashWallet(store, LOCKS);
    await wallet.open();
    await wallet.addMint(mint.url);
    await add(wallet, mint, 2);
    expect(await wallet.tryMint(mint.url)).toMatchObject({ outcome: "not-tried", cost: 0 });
    expect(await wallet.seededMint(mint.url)).toBe(false);
    expect(wallet.balance()).toBe(2);
  });
});

describe("two mints in one wallet that can't be told apart", { timeout: 120_000 }, () => {
  const alike = (id: string) => {
    const n = BigInt(`0x${id}`);
    const other = n + 2n ** 31n - 1n;
    return (other < 1n << 56n ? other : n - (2n ** 31n - 1n)).toString(16).padStart(16, "0");
  };
  const askedToRestore = (mint: MockMint) => mint.requests.filter((r) => r.includes("/v1/restore")).length;

  it("one of them isn't tried, and its sats are added as before", async () => {
    const mint = await mintWith({ olderIds: true });
    const { store, lanesUsed } = account();
    const wallet = createEcashWallet(store, LOCKS);
    await wallet.open();
    await wallet.addMint(mint.url);
    await add(wallet, mint, 5);
    await store.seed!.blinded(alike(mint.keysetIds()[0]!), 1, 1);
    expect(await wallet.tryMint(mint.url)).toEqual({ outcome: "not-tried", why: SHARES_PART, cost: 0 });
    expect([wallet.balance(), askedToRestore(mint), await wallet.seedSharedAt(mint.url), await wallet.seededMint(mint.url)]).toEqual([5, 0, true, false]);
    // Passed on another device before: this one still doesn't use the seed for it, and the sats arrive.
    await store.keepTrial!({ mint: mint.url, keysetId: mint.keysetIds()[0]!, outcome: "passed" });
    await wallet.open();
    await add(wallet, mint, 6);
    expect([wallet.balance(), askedToRestore(mint), await lanesUsed()]).toEqual([11, 0, 0]);
  });

  it("neither is asked at a restore where this account has used neither; the one it has used is", async () => {
    const real = await mintWith({ olderIds: true });
    const id = real.keysetIds()[0]!;
    const other = await mintWith({ olderIds: true, alsoLists: [alike(id)] });
    const first = account();
    const wallet = createEcashWallet(first.store, LOCKS);
    await wallet.open();
    await wallet.addMint(real.url);
    await add(wallet, real, 4);
    expect(await wallet.tryMint(real.url)).toEqual({ outcome: "passed", cost: 0 });
    await add(wallet, real, 13);

    // From the key alone, the other mint first in the list.
    const fresh = createEcashWallet(account({ from: first.seed }).store, LOCKS);
    await fresh.open();
    await fresh.addMint(other.url);
    await fresh.addMint(real.url);
    const before = askedToRestore(real);
    const restored = await fresh.restore();
    expect(restored).toEqual({ found: 0, mints: [{ mint: other.url, sats: 0, shares: "neither" }, { mint: real.url, sats: 0, shares: "neither" }] });
    expect(askedToRestore(real)).toBe(before);
    // The other mint's own keyset is still asked about.
    expect(askedToRestore(other)).toBeGreaterThan(0);

    // Where the record says which was used, that one is asked, and only the other is left.
    await wallet.addMint(other.url);
    const known = await wallet.restore();
    expect(known.mints.map((m) => [m.mint, m.shares, m.trouble])).toEqual([[real.url, undefined, undefined], [other.url, "other", undefined]]);
    expect(askedToRestore(real)).toBeGreaterThan(before);
  });

  it("used second, it keeps what is held, and sats are added and spent there as before", async () => {
    const second = await mintWith({ olderIds: true });
    const { store } = account();
    const wallet = createEcashWallet(store, LOCKS);
    await wallet.open();
    await wallet.addMint(second.url);
    await add(wallet, second, 20);
    await store.seed!.blinded(alike(second.keysetIds()[0]!), 1, 1);
    await add(wallet, second, 12);
    expect(await wallet.restore()).toEqual({ found: 0, mints: [{ mint: second.url, sats: 0, shares: "other" }] });
    expect([wallet.balance(), askedToRestore(second)]).toEqual([32, 0]);
    const paying = await wallet.quote(second.invoice(10));
    const { paid, fee } = await wallet.pay(paying);
    expect([paid, second.paid.length]).toEqual([10, 1]);
    // What the mint kept for sending it, and nothing else.
    expect(fee).toBeLessThanOrEqual(paying.feeReserve);
    expect(wallet.balance()).toBe(32 - 10 - fee);
    await wallet.open();
    expect(wallet.balance()).toBe(32 - 10 - fee);
  });

  it("the account's other device knows it too, and Restore waits where no relay answers", async () => {
    const mint = await mintWith({ olderIds: true });
    const one = account();
    const wallet = createEcashWallet(one.store, LOCKS);
    await wallet.open();
    await wallet.addMint(mint.url);
    await one.store.seed!.blinded(alike(mint.keysetIds()[0]!), 1, 1);
    await wallet.open();
    const two = one.otherDevice();
    const there = createEcashWallet(two.store, LOCKS);
    await there.open();
    expect(await there.seedSharedAt(mint.url)).toBe(true);
    expect((await there.restore()).mints).toEqual([{ mint: mint.url, sats: 0, shares: "other" }]);
    two.silence();
    await expect(there.restore()).rejects.toThrow(RESTORE_WAITS);
    expect(askedToRestore(mint)).toBe(0);
  });

  /** Two mints that can't be told apart, both in a wallet that has used neither, and one gone silent. */
  const oneSilent = async (options: { known: boolean; olderSave?: boolean }) => {
    const gone = await mintWith({ olderIds: true });
    const id = gone.keysetIds()[0]!;
    const there = await mintWith({ olderIds: true, alsoLists: [alike(id)] });
    const one = account();
    const wallet = createEcashWallet(options.known ? one.store : { ...one.store, noteLists: undefined }, LOCKS);
    await wallet.open();
    await wallet.addMint(there.url);
    await wallet.addMint(gone.url);
    await wallet.open();
    await gone.close();
    mints = mints.filter((m) => m !== gone);
    if (options.olderSave) one.olderSave();
    const two = one.otherDevice();
    const fresh = createEcashWallet(two.store, LOCKS);
    await fresh.open();
    return { one, wallet, gone, there, fresh, store: two.store, shared: alike(id) };
  };

  it("a mint that doesn't answer is compared by what was written down of it, on another device too", async () => {
    const { gone, there, fresh, store, shared } = await oneSilent({ known: true });
    expect(fresh.state().lists?.find((l) => l.mint === gone.url)?.ids).toEqual(gone.keysetIds());
    const restored = await fresh.restore();
    expect(restored.waitsFor).toBeUndefined();
    expect(restored.mints).toEqual([{ mint: there.url, sats: 0, shares: "neither" }, { mint: gone.url, sats: 0, trouble: expect.any(String) }]);
    // Nothing was made for that one, and the mint's other keyset was asked about.
    expect(await store.seed!.shared(gone.keysetIds()[0]!)).toBe(false);
    expect(await store.seed!.shared(shared)).toBe(false);
    expect(askedToRestore(there)).toBeGreaterThan(0);
  });

  it("where nothing was written down of it, the others wait, and going on without it is the person's choice", async () => {
    const { gone, there, fresh } = await oneSilent({ known: false });
    const waiting = await fresh.restore();
    expect([waiting.waitsFor, waiting.found, askedToRestore(there)]).toEqual([[gone.url], 0, 0]);
    expect(waiting.mints[0]).toEqual({ mint: there.url, sats: 0 });
  });

  it("an older BitLogin saves the record without these rows: a new device waits, and the first one writes them back", async () => {
    const { one, wallet, gone, there, fresh } = await oneSilent({ known: true, olderSave: true });
    expect(fresh.state().lists).toBeUndefined();
    expect((await fresh.restore()).waitsFor).toEqual([gone.url]);
    expect(askedToRestore(there)).toBe(0);
    // The browser that knew them still does, and its next opening puts them back on the record.
    await wallet.open();
    expect(wallet.state().lists?.find((l) => l.mint === gone.url)?.ids).toEqual(gone.keysetIds());
    const third = createEcashWallet(one.otherDevice().store, LOCKS);
    await third.open();
    expect(third.state().lists?.find((l) => l.mint === gone.url)?.ids).toEqual(gone.keysetIds());
    expect((await third.restore()).waitsFor).toBeUndefined();
  });

  it("after an older BitLogin's save, a new device still knows which of the two was used", async () => {
    const used = await mintWith({ olderIds: true });
    const other = await mintWith({ olderIds: true, alsoLists: [alike(used.keysetIds()[0]!)] });
    const one = account();
    const wallet = createEcashWallet(one.store, LOCKS);
    await wallet.open();
    await wallet.addMint(used.url);
    await add(wallet, used, 4);
    expect((await wallet.tryMint(used.url)).outcome).toBe("passed");
    await add(wallet, used, 21);
    await wallet.addMint(other.url);
    one.olderSave();
    const two = one.otherDevice();
    const fresh = createEcashWallet(two.store, LOCKS);
    await fresh.open();
    const restored = await fresh.restore();
    expect(restored.mints.find((m) => m.mint === other.url)?.shares).toBe("other");
    expect(restored.mints.find((m) => m.mint === used.url)?.shares).toBeUndefined();
    expect([await two.store.seed!.shared(alike(used.keysetIds()[0]!)), await two.store.seed!.shared(used.keysetIds()[0]!)]).toEqual([true, false]);
  });

  it("isn't tried where another of the wallet's mints can't be told apart from it, though neither was used", async () => {
    const mint = await mintWith({ olderIds: true });
    const other = await mintWith({ olderIds: true, alsoLists: [alike(mint.keysetIds()[0]!)] });
    const wallet = createEcashWallet(account().store, LOCKS);
    await wallet.open();
    await wallet.addMint(mint.url);
    await wallet.addMint(other.url);
    await add(wallet, mint, 5);
    expect(await wallet.tryMint(mint.url)).toEqual({ outcome: "not-tried", why: SHARES_PART, cost: 0 });
    expect([wallet.balance(), await wallet.seedSharedAt(mint.url), await wallet.seedSharedAt(other.url)]).toEqual([5, true, false]);
  });

  /** One mint at a second address, which writes down the proofs shown there. */
  const behind = async (real: MockMint) => {
    const shown: string[] = [];
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (part) => (body += part));
      req.on("end", async () => {
        if (body) for (const proof of (JSON.parse(body) as { inputs?: { secret: string }[] }).inputs ?? []) shown.push(proof.secret);
        const got = await fetch(real.url + req.url, { method: req.method!, headers: { "content-type": "application/json" }, ...(body ? { body } : {}) });
        res.writeHead(got.status, { "content-type": "application/json", "access-control-allow-origin": "*" });
        res.end(await got.text());
      });
    });
    await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
    const mint = { url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, shown, close: async () => void server.close() };
    mints.push(mint as unknown as MockMint);
    return mint;
  };
  /** An account with 17 sats at a mint it has tried, 13 of which its key alone brings back, and the trial's one. */
  const withSats = async (olderIds: boolean) => {
    const real = await mintWith({ olderIds });
    const one = account();
    const wallet = createEcashWallet(one.store, LOCKS);
    await wallet.open();
    await wallet.addMint(real.url);
    await add(wallet, real, 4);
    expect((await wallet.tryMint(real.url)).outcome).toBe("passed");
    await add(wallet, real, 13);
    return { real, one, wallet, other: await behind(real), before: askedToRestore(real) };
  };
  /** Both in the wallet, as one made before a second was refused has them. */
  const bothIn = async (store: EcashStore, urls: string[]) => {
    await store.load();
    await store.setMints(urls);
    const wallet = createEcashWallet(store, LOCKS);
    await wallet.open();
    return wallet;
  };

  it.each([[true, "first"], [true, "second"], [false, "first"], [false, "second"]] as const)("the same keys at both (older ids: %s), the other one named %s: neither is asked, and once it is removed everything comes back", async (olderIds, place) => {
    const { real, one, other, before } = await withSats(olderIds);
    const fresh = await bothIn(account({ from: one.seed }).store, place === "first" ? [other.url, real.url] : [real.url, other.url]);
    const restored = await fresh.restore();
    expect(restored.mints.map((m) => [m.sats, m.shares])).toEqual([[0, "neither"], [0, "neither"]]);
    expect([fresh.balance(), askedToRestore(real), other.shown]).toEqual([0, before, []]);
    expect([await fresh.seedSharedAt(real.url), await fresh.seedSharedAt(other.url)]).toEqual([true, true]);
    await fresh.removeMint(other.url);
    expect((await fresh.restore()).mints).toEqual([{ mint: real.url, sats: 14 }]);
    expect([fresh.balance(real.url), other.shown]).toEqual([14, []]);
  });

  it.each([true, false])("the same keys at both (older ids: %s): the one tried is known on another device too, and the other is neither tried nor asked", async (olderIds) => {
    const { real, one, wallet, other } = await withSats(olderIds);
    await bothIn(one.store, [other.url, real.url]);
    await wallet.open();
    const there = createEcashWallet(one.otherDevice().store, LOCKS);
    await there.open();
    const restored = await there.restore();
    expect(restored.mints.map((m) => [m.mint, m.sats, m.shares])).toEqual([[other.url, 0, "other"], [real.url, 0, undefined]]);
    expect([there.balance(other.url), there.balance(real.url), other.shown]).toEqual([0, 17, []]);
    // Sats still go in at the other, as at any mint your key isn't used for.
    const funding = await wallet.fund(other.url, 5);
    real.payFunding(funding.quote);
    expect(await wallet.claim(funding)).toBe(true);
    expect(await wallet.tryMint(other.url)).toEqual({ outcome: "not-tried", why: SHARES_PART, cost: 0 });
    expect([await wallet.seededMint(real.url), await wallet.seededMint(other.url), wallet.balance(other.url)]).toEqual([true, false, 5]);
    expect((await wallet.restore()).found).toBe(0);
  });

  it.each([[0, "before the press"], [1, "while the mints are asked what they list"], [2, "just before any is asked"]] as const)("a mint another device adds meanwhile is asked nothing it wasn't compared for (after %s reads: %s)", async (reads, _when) => {
    const { real, one, other, before } = await withSats(false);
    const here = account({ from: one.seed });
    const wallet = await bothIn(here.store, [real.url]);
    const there = here.otherDevice().store;
    await there.load();
    const load = here.store.load;
    let read = 0;
    here.store.load = async () => {
      if (read++ === reads) {
        // Its change is the newer one, by the second a record is dated to.
        await new Promise((over) => setTimeout(over, 2100));
        await there.setMints([other.url, real.url]);
        expect((await load()).mints).toEqual([other.url, real.url]);
      }
      return load();
    };
    const restored = await wallet.restore().catch((err: Error) => err.message);
    here.store.load = load;
    if (reads === 0) expect(restored).toMatchObject({ found: 0, mints: [{ mint: other.url, shares: "neither" }, { mint: real.url, shares: "neither" }] });
    else expect(restored).toBe("A mint was just added to this wallet on another device, so no mint was asked yet. Press Restore again.");
    expect([wallet.balance(), askedToRestore(real), other.shown]).toEqual([0, before, []]);
    // The next press has both.
    expect((await wallet.restore()).mints.map((m) => m.shares)).toEqual(["neither", "neither"]);
    await wallet.removeMint(other.url);
    expect((await wallet.restore()).found).toBe(14);
  });

  it("a silent mint with as many ids written down as are kept may list more: the others wait, and no trial is made beside it", async () => {
    const { real, one } = await withSats(false);
    const long = await mintWith();
    const ids = Array.from({ length: 41 }, (_, i) => `01${i.toString(16).padStart(64, "0")}`);
    for (const [count, waits] of [[39, undefined], [41, [long.url]]] as const) {
      const here = account({ from: one.seed });
      const wallet = await bothIn(here.store, [real.url, long.url]);
      await here.store.noteLists!([{ mint: long.url, ids: ids.slice(0, count) }]);
      await long.close();
      expect((await wallet.restore()).waitsFor).toEqual(waits);
      if (!waits) continue;
      expect(wallet.balance()).toBe(0);
      await add(wallet, real, 2);
      expect(await wallet.tryMint(real.url)).toMatchObject({ outcome: "not-tried", why: expect.stringContaining("isn't answering") });
    }
  });

  it("the same keys at both, and one doesn't answer: it is compared by what was written down of it, newer ids too", async () => {
    const { real, one, other, before } = await withSats(false);
    const first = account({ from: one.seed });
    await bothIn(first.store, [real.url, other.url]).then((w) => w.noteMints());
    await other.close();
    const again = createEcashWallet(first.store, LOCKS);
    await again.open();
    const restored = await again.restore({ without: true });
    expect(restored.mints).toEqual([{ mint: real.url, sats: 0, shares: "neither" }, { mint: other.url, sats: 0, trouble: expect.any(String) }]);
    // Never seen, and silent: newer ids wait as older ones do.
    const unseen = await bothIn({ ...account({ from: one.seed }).store, noteLists: undefined }, [real.url, other.url]);
    expect((await unseen.restore()).waitsFor).toEqual([other.url]);
    expect(askedToRestore(real)).toBe(before);
  });

  it("a mint with the same keys as one already there isn't added beside it", async () => {
    const { real, wallet, other } = await withSats(false);
    const why = { code: "same-keys", message: `This mint uses the same keys as ${new URL(real.url).host}, which is in your wallet already. BitLogin can't tell them apart, so it wasn't added.` };
    await expect(wallet.addMint(other.url)).rejects.toMatchObject(why);
    expect(wallet.state().mints).toEqual([real.url]);
    // The mint itself, named again, is no other one.
    expect((await wallet.addMint(real.url)).mints).toEqual([real.url]);
    const empty = createEcashWallet(account().store, LOCKS);
    await empty.open();
    await empty.addMint(other.url);
    await expect(empty.addMint(real.url)).rejects.toMatchObject({ code: "same-keys" });
    expect(empty.state().mints).toEqual([other.url]);
  });

  it("what is held at one mint is never booked at another", async () => {
    const { real, one, wallet, other } = await withSats(false);
    // The other address alone is asked now: what it hands back is held already.
    await one.store.setMints([other.url]);
    await wallet.open();
    const restored = await wallet.restore();
    expect(restored.mints).toEqual([{ mint: other.url, sats: 0, shares: "other" }]);
    expect([wallet.balance(real.url), wallet.balance(other.url)]).toEqual([17, 0]);
  });
});
