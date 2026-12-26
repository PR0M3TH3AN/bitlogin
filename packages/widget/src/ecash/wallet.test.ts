import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getEncodedToken, normalizeProofAmounts } from "@cashu/cashu-ts";
import { NostrSigner } from "@bitlogin/core/account";
import { generatePrivateKey } from "@bitlogin/core/crypto";
import { InMemoryKeyValueStore } from "@bitlogin/core/storage";
import type { NostrEvent, NostrFilter, RelayPublishOutcome } from "@bitlogin/core/nostr";
import { keepEcashTrial, loadEcash, rollEcash, setEcashMints, type EcashRelays } from "../worker/ecashStore.js";
import { ecashFunding } from "../worker/ecashFunding.js";
import { ecashBegun } from "../worker/ecashBegun.js";
import { createEcashWallet, EcashError, type EcashStore } from "./wallet.js";
import { startMockMint, type MockMint } from "./mockMint.js";
import { readHistory } from "./nip60.js";

/** The worker's store, over relays that hold what they are sent. */
function storeFor(signer: NostrSigner, kv = new InMemoryKeyValueStore()) {
  const events = new Map<string, NostrEvent>();
  const relays = {
    relayUrls: ["wss://a.example", "wss://b.example"],
    async queryQuorum(filter: NostrFilter) {
      return { outcomes: [{ events: [...events.values()].filter((e) => (filter.kinds ?? []).includes(e.kind)) }], respondedCount: 2 };
    },
    async publishAll(event: NostrEvent) {
      if (event.kind === 5) {
        for (const tag of event.tags) if (tag[0] === "e") events.delete(tag[1]!);
      }
      events.set(event.id, event);
      return this.relayUrls.map((relayUrl) => ({ relayUrl, result: { ok: true, message: "" } })) as RelayPublishOutcome[];
    }
  } as EcashRelays;
  const deps = { signer, store: kv, relays, newKey: () => "cd".repeat(32) };
  const store: EcashStore = { keepTrial: (trial) => keepEcashTrial(deps, trial), load: () => loadEcash(deps), setMints: (mints) => setEcashMints(deps, mints), roll: (roll) => rollEcash(deps, roll), begun: (change) => ecashBegun(deps, change), funding: (change) => ecashFunding(deps, change) };
  return { store, events };
}

describe("the ecash wallet at a mint (docs/ecash.md)", () => {
  let mint: MockMint;
  beforeAll(async () => {
    mint = await startMockMint();
  });
  afterAll(() => mint.close());

  const funded = async (sats: number, at: MockMint = mint) => {
    const signer = new NostrSigner(generatePrivateKey());
    const { store, events } = storeFor(signer);
    const wallet = createEcashWallet(store);
    await wallet.open();
    await wallet.addMint(at.url);
    const funding = await wallet.fund(at.url, sats);
    expect(await wallet.claim(funding)).toBe(false);
    at.payFunding(funding.quote);
    expect(await wallet.claim(funding)).toBe(true);
    return { wallet, store, events, signer };
  };

  it("adds sats by Lightning, and a second device sees them", async () => {
    const { wallet, store } = await funded(100);
    expect(wallet.balance()).toBe(100);
    expect(wallet.balances()).toEqual([{ mint: mint.url, sats: 100 }]);
    const other = createEcashWallet(store);
    await other.open();
    expect(other.balance()).toBe(100);
  });

  describe("sats waiting on a payment whose end isn't known", () => {
    /** Told by the mint which proofs it holds, and refused for them first. */
    let first: MockMint;
    beforeAll(async () => {
      first = await startMockMint({ proofsFirst: true });
    });
    afterAll(() => first.close());
    const cut = async (sats: number, at = first) => {
      const { store } = await funded(sats, at);
      const wallet = createEcashWallet(store);
      await wallet.open();
      const invoice = at.invoice(10);
      const quoted = await wallet.quote(invoice);
      at.nextMelt = "cut";
      await expect(wallet.pay(quoted)).rejects.toMatchObject({ code: "mint" });
      return { store, wallet, invoice, quoted };
    };
    /** Opened with no mint asked yet, so it knows of nothing that waits. With 8 of 20 sats free, 12 always take some that do. */
    const unasked = async (store: EcashStore) => {
      const wallet = createEcashWallet(store);
      await wallet.open({ check: false });
      return wallet;
    };

    it("the next payment is made with others, here and once opened again, and none is lost from the wallet", async () => {
      const { store, wallet } = await cut(1000);
      expect(wallet.waiting(first.url)).toBe(12);
      expect(wallet.balance()).toBe(1000);
      const next = first.invoice(10);
      await wallet.pay(await wallet.quote(next));
      expect(first.paid).toContain(next);
      expect(wallet.balance()).toBe(989);
      const again = createEcashWallet(store);
      await again.open();
      expect(again.waiting()).toBe(12);
      await again.pay(await again.quote(first.invoice(300)));
      expect(again.balance()).toBe(688);
      first.settlePending();
      await again.check();
      expect([again.waiting(), again.balance()]).toEqual([0, 676]);
    });

    it("too few left: it says how many wait, asks the mint nothing it would refuse, and asks again what waits", async () => {
      const { wallet } = await cut(20);
      const quoted = await wallet.quote(first.invoice(10));
      const before = first.requests.filter((r) => r === "POST /v1/melt/bolt11").length;
      await expect(wallet.pay(quoted)).rejects.toMatchObject({ code: "not-enough", message: "This needs up to 12 sats. You hold 20 at that mint, but 12 of them wait on an earlier payment. They come free, or count as spent, once the mint knows how it ended." });
      expect(first.requests.filter((r) => r === "POST /v1/melt/bolt11").length).toBe(before);
      first.settlePending();
      await expect(wallet.pay(quoted)).rejects.toMatchObject({ code: "not-enough", message: "This needs up to 12 sats, and you hold 8 at that mint." });
    });

    it("refused for them: nothing was paid is said only where the mint says so of this payment, and it can be tried again", async () => {
      const { store } = await cut(20);
      const wallet = await unasked(store);
      const quoted = await wallet.quote(first.invoice(10));
      await expect(wallet.pay(quoted)).rejects.toMatchObject({ code: "refused" });
      expect(first.paid).not.toContain(quoted.invoice);
      const more = await wallet.fund(first.url, 100);
      first.payFunding(more.quote);
      expect(await wallet.claim(more)).toBe(true);
      await wallet.pay(quoted);
      expect(first.paid).toContain(quoted.invoice);
    });

    it("refused, and the mint won't say for which sats: the next press could be refused too, so it says to wait", async () => {
      const { store } = await cut(20);
      const wallet = await unasked(store);
      const quoted = await wallet.quote(first.invoice(10));
      const reached = globalThis.fetch;
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        if (new URL(String(input instanceof Request ? input.url : input)).pathname === "/v1/checkstate") throw new TypeError("no answer");
        return reached(input, init);
      }) as typeof fetch;
      try {
        await expect(wallet.pay(quoted)).rejects.toMatchObject({ code: "refused", message: "The mint didn't take this payment, so nothing was paid. Some of your sats there are waiting on an earlier payment. Try again in a few minutes." });
      } finally {
        globalThis.fetch = reached;
      }
    });

    it("found paid later: said once in the history, with what it took and no more, and never where it wasn't paid", async () => {
      for (const how of ["paid", "unpaid", "its answer lost"] as const) {
        const { store, events, signer } = await funded(20, first);
        const spent = () =>
          [...events.values()]
            .filter((e) => e.kind === 7376)
            .map((e) => readHistory(signer.nip44Decrypt(signer.getPublicKey(), e.content)))
            .filter((line) => line?.direction === "out")
            .map((line) => line!.amount);
        // An hour later at each look: without the browser's locks, a request this young could still be going elsewhere.
        let later = 0;
        const now = () => Date.now() / 1000 + later;
        const wallet = createEcashWallet(store, { now });
        await wallet.open();
        const quoted = await wallet.quote(first.invoice(10));
        const reached = globalThis.fetch;
        if (how !== "its answer lost") first.nextMelt = "cut";
        // Paid, its change signed, and the answer never here: the change is fetched later, and isn't counted as spent.
        else
          globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
            const said = await reached(input, init);
            if (new URL(String(input instanceof Request ? input.url : input)).pathname === "/v1/melt/bolt11") throw new TypeError("cut");
            return said;
          }) as typeof fetch;
        await expect(wallet.pay(quoted)).rejects.toMatchObject({ code: "mint" }).finally(() => (globalThis.fetch = reached));
        expect([wallet.settled(), spent()]).toEqual([0, []]);
        if (how === "paid") first.settlePending();
        else if (how === "unpaid") first.failPending();
        later = 3600;
        await wallet.check();
        const took = how === "unpaid" ? 0 : 20 - wallet.balance();
        expect(took).toBe(how === "unpaid" ? 0 : how === "paid" ? 12 : 11);
        for (let i = 0; i < 2; i++) {
          expect([wallet.settled(), spent()], how).toEqual([took, took ? [took] : []]);
          await wallet.check();
        }
        const again = createEcashWallet(store, { now });
        await again.open();
        await again.mended();
        expect([again.balance(), again.settled(), spent()], how).toEqual([20 - took, 0, took ? [took] : []]);
      }
    });

    it("a payment its own page finished, with only its note left behind, isn't said twice: change held, change spent, or none", async () => {
      for (const how of ["held", "spent", "none"] as const) {
        const { store, events, signer } = await funded(how === "none" ? 12 : 40, first);
        const now = () => Date.now() / 1000 + 3600;
        const lines = () => [...events.values()].filter((e) => e.kind === 7376).map((e) => readHistory(signer.nip44Decrypt(signer.getPublicKey(), e.content))!).filter((line) => line.direction === "out").length;
        const page: EcashStore = { ...store, begun: (change) => (change.done?.length ? Promise.reject(new Error("closed")) : store.begun!(change)) };
        const wallet = createEcashWallet(page);
        await wallet.open();
        const reached = globalThis.fetch;
        // A mint that keeps the whole reserve has no change to give.
        if (how === "none")
          globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
            const said = await reached(input, init);
            const path = new URL(String(input instanceof Request ? input.url : input)).pathname;
            if (path === "/v1/melt/bolt11") return new Response(JSON.stringify({ ...((await said.json()) as object), change: [] }), { status: said.status, headers: { "content-type": "application/json" } });
            if (path === "/v1/restore") return new Response(JSON.stringify({ outputs: [], signatures: [] }), { status: 200, headers: { "content-type": "application/json" } });
            return said;
          }) as typeof fetch;
        try {
          await wallet.pay(await wallet.quote(first.invoice(10)));
          let paid = 1;
          if (how === "spent") {
            const rest = createEcashWallet({ ...store, begun: undefined });
            await rest.open({ check: false });
            while (rest.balance() > 4) {
              await rest.pay(await rest.quote(first.invoice(rest.balance() >= 12 ? 10 : rest.balance() - 2)));
              paid++;
            }
          }
          expect(lines(), how).toBe(paid);
          expect(await store.begun!({}), how).not.toHaveLength(0);
          const again = createEcashWallet(store, { now });
          await again.open();
          await again.mended();
          expect([again.settled(), lines(), (await store.begun!({})).filter((one) => one.quote)], how).toEqual([0, paid, []]);
        } finally {
          globalThis.fetch = reached;
        }
      }
    });

    it("a note's store that never answers doesn't hold up what a payment leaves: it is written, and the line follows later, once", async () => {
      const { store } = await funded(40, first);
      const lines: number[] = [];
      const seen: EcashStore = { ...store, roll: (roll, sealed) => (roll.history && lines.push(roll.history.amount), store.roll(roll, sealed)) };
      const stuck: EcashStore = { ...seen, begun: (change) => (change.told || change.done ? new Promise(() => {}) : store.begun!(change)) };
      const wallet = createEcashWallet(stuck);
      await wallet.open({ check: false });
      expect(await wallet.pay(await wallet.quote(first.invoice(10)))).toMatchObject({ paid: 10, fee: 1 });
      expect([wallet.balance(), lines]).toEqual([29, []]);
      expect((await store.load()).tokens.flatMap((token) => token.proofs).reduce((sum, proof) => sum + proof.amount, 0)).toBe(29);
      const again = createEcashWallet(seen, { now: () => Date.now() / 1000 + 3600 });
      await again.open();
      await again.mended();
      await again.check();
      expect([again.balance(), lines]).toEqual([29, [11]]);
    }, 20_000);

    it("an opening cut off after it wrote the line doesn't write it again at the next", async () => {
      const { store } = await cut(20);
      first.settlePending();
      const now = () => Date.now() / 1000 + 3600;
      const lines: number[] = [];
      const seen: EcashStore = { ...store, roll: (roll, sealed) => (roll.history && lines.push(roll.history.amount), store.roll(roll, sealed)) };
      const closed = createEcashWallet({ ...seen, begun: (change) => (change.done?.length ? Promise.reject(new Error("closed")) : store.begun!(change)) }, { now });
      await closed.open();
      await closed.mended();
      expect(lines).toEqual([12]);
      expect(await store.begun!({})).not.toHaveLength(0);
      const again = createEcashWallet(seen, { now });
      await again.open();
      await again.mended();
      expect([lines, again.settled(), again.balance(), await store.begun!({})]).toEqual([[12], 0, 8, []]);
    });

    it("what a mint says of records a payment has replaced meanwhile is not written over that payment", async () => {
      const { store } = await cut(1000);
      const wallet = createEcashWallet(store, { now: () => Date.now() / 1000 + 3600 });
      await wallet.open();
      first.settlePending();
      let answer = () => {};
      let asked = false;
      const held = new Promise<void>((done) => (answer = done));
      const reached = globalThis.fetch;
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const first_ = !asked && new URL(String(input instanceof Request ? input.url : input)).pathname === "/v1/checkstate";
        if (first_) asked = true;
        const said = await reached(input, init);
        if (first_) await held;
        return said;
      }) as typeof fetch;
      try {
        const checking = wallet.check();
        await vi.waitFor(() => expect(asked).toBe(true));
        await wallet.pay(await wallet.quote(first.invoice(300)));
        answer();
        await checking;
        // The 12 are still counted until the next look; the 301 just paid don't come back.
        expect(wallet.balance()).toBe(1000 - 301);
      } finally {
        globalThis.fetch = reached;
      }
      await wallet.check();
      expect([wallet.balance(), wallet.waiting()]).toEqual([1000 - 12 - 301, 0]);
      const secrets = wallet.state().tokens.flatMap((token) => token.proofs.map((proof) => proof.secret));
      expect(new Set(secrets).size).toBe(secrets.length);
      expect(wallet.settled()).toBe(12);
    });

    it("the same payment sent again, or its invoice in another, isn't said to be unpaid", async () => {
      const one = await cut(20);
      await expect((await unasked(one.store)).pay(one.quoted)).rejects.toMatchObject({ code: "mint" });
      const two = await cut(20);
      const other = await unasked(two.store);
      await expect(other.pay(await other.quote(two.invoice))).rejects.toMatchObject({ code: "mint" });
    });

    /** The page goes away with the payment on its way, having heard nothing. Opened again an hour later. */
    const leftOnItsWay = async () => {
      const { store, events, signer, wallet } = await funded(20, first);
      const quoted = await wallet.quote(first.invoice(10));
      const quote = (quoted.quote as { quote: string }).quote;
      /** What the browser had written down of this payment when the mint was asked to make it. */
      let written: unknown[] = [];
      const reached = globalThis.fetch;
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        if (new URL(String(input instanceof Request ? input.url : input)).pathname === "/v1/melt/bolt11") written = (await store.begun!({})).filter((one) => one.quote === quote);
        return reached(input, init);
      }) as typeof fetch;
      const before = first.onItsWay();
      first.nextMelt = "silent";
      void wallet.pay(quoted).catch(() => {});
      await vi.waitFor(() => expect(first.onItsWay()).toBe(before + 1)).finally(() => (globalThis.fetch = reached));
      const reopen = async (at: EcashStore = store) => {
        const again = createEcashWallet(at, { now: () => Date.now() / 1000 + 3600 });
        await again.open();
        await again.mended();
        return again;
      };
      return { store, events, signer, quote, written, reopen };
    };

    it("the page gone while it is on its way: written down before it left, and it settles both ways once opened again", async () => {
      for (const paid of [true, false]) {
        const { store, quote, written, reopen } = await leftOnItsWay();
        expect(written).toHaveLength(1);
        // Hours later and still on its way: opened twice, it says the same, and nothing is let go.
        for (let i = 0; i < 2; i++) {
          const again = await reopen();
          expect([again.balance(), again.waiting()]).toEqual([20, 12]);
          expect((await again.ended(first.url, quote)).state).toBe("pending");
          await expect(again.pay(await again.quote(first.invoice(10)))).rejects.toMatchObject({ code: "not-enough" });
        }
        expect((await store.begun!({})).map((one) => one.quote)).toContain(quote);
        if (paid) first.settlePending();
        else first.failPending();
        const after = await reopen();
        expect([after.balance(), after.waiting()]).toEqual([paid ? 8 : 20, 0]);
        expect((await after.ended(first.url, quote)).state).toBe(paid ? "paid" : "unpaid");
        if (!paid) await after.pay(await after.quote(first.invoice(10)));
      }
    });

    it("another device leaves them out too, and where it hadn't asked yet, it says nothing of the first payment", async () => {
      const { events, signer } = await leftOnItsWay();
      const second = storeFor(signer);
      for (const event of events.values()) second.events.set(event.id, event);
      const other = await unasked(second.store);
      const quoted = await other.quote(first.invoice(10));
      await expect(other.pay(quoted)).rejects.toMatchObject({ code: "refused", message: "The mint didn't take this payment, so nothing was paid. Some of your sats there are waiting on an earlier payment. Try again: the wallet leaves those out now." });
      expect([other.balance(), other.waiting()]).toEqual([20, 12]);
      first.settlePending();
      await other.check();
      expect([other.balance(), other.waiting()]).toEqual([8, 0]);
    });

    it("the same invoice on its way at another mint isn't said to be unpaid, nor where that one doesn't answer", async () => {
      for (const down of [false, true]) {
        // Any mint pays any invoice: the other is told of this one.
        const other = await startMockMint({ proofsFirst: true });
        try {
          const { store, wallet, invoice } = await cut(20, other);
          await wallet.addMint(first.url);
          const funding = await wallet.fund(first.url, 20);
          first.payFunding(funding.quote);
          expect(await wallet.claim(funding)).toBe(true);
          first.nextMelt = "cut";
          await expect(wallet.pay(await wallet.quote(first.invoice(10), first.url))).rejects.toMatchObject({ code: "mint" });
          first.takes(invoice, 10);
          if (down) await other.close();
          const again = await unasked(store);
          await expect(again.pay(await again.quote(invoice, first.url))).rejects.toMatchObject({ code: "mint" });
        } finally {
          if (!down) await other.close();
        }
      }
    });

    it("no answer from the mint is never a no", async () => {
      const { wallet } = await cut(1000, mint);
      mint.nextMelt = "cut";
      await expect(wallet.pay(await wallet.quote(mint.invoice(10)))).rejects.toMatchObject({ code: "mint" });
      mint.settlePending();
    });
  });

  it("pays an invoice: the sats leave, the change comes back, and the rest is still spendable", async () => {
    const { wallet, store } = await funded(100);
    const invoice = mint.invoice(40);
    const quote = await wallet.quote(invoice);
    expect(quote).toMatchObject({ mint: mint.url, amount: 40, feeReserve: 2 });
    // A quote spends nothing.
    expect(wallet.balance()).toBe(100);
    const paid = await wallet.pay(quote);
    expect(paid).toMatchObject({ paid: 40, fee: 1 });
    expect(paid.preimage).toMatch(/^[0-9a-f]{64}$/u);
    expect(mint.paid).toContain(invoice);
    expect(wallet.balance()).toBe(59);
    // What is left is real: read again from where it is kept, checked with the mint, and spent again.
    const again = createEcashWallet(store);
    await again.open();
    expect(again.balance()).toBe(59);
    await again.pay(await again.quote(mint.invoice(50)));
    expect(again.balance()).toBe(8);
  });

  it("a look at the browser's copy that answers late changes nothing: not before the wallet is read, nor after a payment (2026-12-22)", async () => {
    const { store } = await funded(100);
    const old = { ...(await store.load()), offline: true };
    let answer = () => {};
    const wallet = createEcashWallet({ ...store, peek: () => new Promise((done) => (answer = () => done(old))) });
    const late = wallet.peek();
    await wallet.open();
    await wallet.pay(await wallet.quote(mint.invoice(40)));
    const after = wallet.state();
    expect(wallet.balance()).toBe(59);
    answer();
    expect(await late).toBeNull();
    expect(wallet.state()).toBe(after);
    expect(wallet.balance()).toBe(59);
    expect(wallet.state().offline).toBe(false);
    // What is held is what the mint takes.
    await wallet.pay(await wallet.quote(mint.invoice(50)));
    expect(wallet.balance()).toBe(8);

    // Answered while the wallet is still being read: let go too.
    let read = () => {};
    const slow = createEcashWallet({ ...store, load: async () => (await new Promise<void>((done) => (read = done)), store.load()), peek: () => new Promise((done) => (answer = () => done(old))) });
    const during = slow.peek();
    const opening = slow.open();
    answer();
    expect(await during).toBeNull();
    expect(slow.balance()).toBe(0);
    read();
    await opening;
    expect(slow.balance()).toBe(8);

    // In time, it is shown as before.
    const first = createEcashWallet({ ...store, peek: async () => old });
    expect(await first.peek()).toBe(old);
    expect(first.balance()).toBe(100);
  });

  it("will not pay more than it holds, and spends nothing trying", async () => {
    const { wallet } = await funded(20);
    const quote = await wallet.quote(mint.invoice(20));
    await expect(wallet.pay(quote)).rejects.toMatchObject({ code: "not-enough" });
    expect(wallet.balance()).toBe(20);
    await expect(wallet.quote("not an invoice")).rejects.toMatchObject({ code: "bad-input" });
  });

  it("keeps the sats when the mint refuses to pay", async () => {
    const { wallet, store } = await funded(64);
    mint.nextMelt = "refuse";
    await expect(wallet.pay(await wallet.quote(mint.invoice(30)))).rejects.toBeInstanceOf(EcashError);
    expect(wallet.balance()).toBe(64);
    const again = createEcashWallet(store);
    await again.open();
    expect(again.balance()).toBe(64);
    // And they are still good.
    await again.pay(await again.quote(mint.invoice(30)));
    expect(again.balance()).toBe(33);
  });

  it("when the mint takes the ecash and its answer never comes, counts only what the mint says is unspent", async () => {
    const { wallet, store } = await funded(64);
    mint.nextMelt = "take-then-fail";
    await expect(wallet.pay(await wallet.quote(mint.invoice(30)))).rejects.toBeInstanceOf(EcashError);
    // 30 and the 2 held back for routing went with the request; the change is lost with the answer. The rest is safe.
    expect(wallet.balance()).toBe(32);
    const again = createEcashWallet(store);
    await again.open();
    expect(again.balance()).toBe(32);
    await again.pay(await again.quote(mint.invoice(10)));
    expect(again.balance()).toBe(21);
  });

  it("never shows as held what was spent on another device, whether that device wrote it to relays or not", async () => {
    const { wallet, store } = await funded(64);
    // Another device of the account pays from the same wallet, as BitLogin does: its records reach the relays.
    const other = createEcashWallet(store);
    await other.open();
    await other.pay(await other.quote(mint.invoice(20)));
    const here = createEcashWallet(store);
    await here.open();
    expect(here.balance()).toBe(other.balance());
    expect(here.balance()).toBeLessThan(64);
    // And another app spends the rest straight at the mint, writing nothing anywhere: the opening asks the mint about
    // every proof shown, and drops the spent ones on its word.
    const { Wallet } = await import("@cashu/cashu-ts");
    const raw = new Wallet(mint.url, { unit: "sat" });
    await raw.loadMint();
    await raw.receive(getEncodedToken({ mint: mint.url, proofs: normalizeProofAmounts(here.state().tokens.flatMap((token) => token.proofs)) as never, unit: "sat" }));
    const later = createEcashWallet(store);
    await later.open();
    expect(later.balance()).toBe(0);
    void wallet;
  });

  it("drops a spent record that is back at one relay while its deletion is at another that doesn't answer, for good", async () => {
    const { wallet, events, signer } = await funded(64);
    const old = [...events.values()].filter((e) => e.kind === 7375);
    await wallet.pay(await wallet.quote(mint.invoice(20)));
    const held = wallet.balance();
    // The relay that doesn't answer holds the deletion, and what took the old record's place.
    const away = [...events.values()].filter((e) => e.kind === 5 || e.kind === 7375 || e.kind === 7376);
    expect(old.some((e) => events.has(e.id))).toBe(false);
    // A device that never saw this wallet, and a relay that was brought the old record.
    const { store, events: there } = storeFor(signer);
    for (const e of [...[...events.values()].filter((e) => !away.includes(e)), ...old]) there.set(e.id, e);
    const here = createEcashWallet(store);
    await here.open({ check: false });
    expect(here.balance(), "shown until the mint is asked").toBe(64);
    await here.check();
    expect(here.balance()).toBe(0);
    expect(here.unconfirmed()).toEqual([]);
    // Deleted again where it had come back, so nobody is shown it a second time, asked or not.
    expect(old.some((e) => there.has(e.id))).toBe(false);
    // The third relay answers again: the sats that are left are there, once.
    for (const e of away) there.set(e.id, e);
    const later = createEcashWallet(store);
    await later.open();
    expect(later.balance()).toBe(held);
    expect(held).toBeGreaterThan(0);
  });

  it("says a mint's balance is unconfirmed where the mint didn't answer, and only until it does", async () => {
    // A mint that drops the first question about its proofs' states.
    const quiet = await startMockMint({ dropsCheckstate: 1 });
    try {
      const signer = new NostrSigner(generatePrivateKey());
      const { store } = storeFor(signer);
      const wallet = createEcashWallet(store);
      await wallet.open();
      await wallet.addMint(quiet.url);
      const funding = await wallet.fund(quiet.url, 40);
      quiet.payFunding(funding.quote);
      expect(await wallet.claim(funding)).toBe(true);
      // Spent elsewhere with nothing written anywhere: as a record that came back where a relay lost its deletion.
      const { Wallet } = await import("@cashu/cashu-ts");
      const raw = new Wallet(quiet.url, { unit: "sat" });
      await raw.loadMint();
      await raw.receive(getEncodedToken({ mint: quiet.url, proofs: normalizeProofAmounts(wallet.state().tokens.flatMap((token) => token.proofs)) as never, unit: "sat" }));
      // The mint doesn't answer: nothing is dropped on a guess, and the balance is said to be unconfirmed.
      const unsure = createEcashWallet(store);
      await unsure.open();
      expect(unsure.balance()).toBe(40);
      expect(unsure.unconfirmed()).toEqual([quiet.url]);
      // It answers the next time: the spent sats go, and nothing is unconfirmed.
      await unsure.check();
      expect(unsure.balance()).toBe(0);
      expect(unsure.unconfirmed()).toEqual([]);
    } finally {
      await quiet.close();
    }
  });

  it("asks the mint once at an opening, however many records hold its proofs", async () => {
    const { store } = await funded(16);
    for (let i = 0; i < 4; i++) {
      const more = createEcashWallet(store);
      await more.open();
      const funding = await more.fund(mint.url, 8);
      mint.payFunding(funding.quote);
      expect(await more.claim(funding)).toBe(true);
    }
    const opened = createEcashWallet(store);
    const before = mint.requests.filter((r) => r.endsWith("/v1/checkstate")).length;
    await opened.open();
    expect(opened.state().tokens.length).toBeGreaterThan(1);
    expect(mint.requests.filter((r) => r.endsWith("/v1/checkstate")).length - before).toBe(1);
    expect(opened.balance()).toBe(48);
  });

  it("takes in a token from a mint it trusts, makes it its own, and refuses one from a mint it does not know", async () => {
    const giver = await funded(50);
    const taker = await funded(1);
    const proofs = giver.wallet.state().tokens.flatMap((token) => token.proofs);
    const token = getEncodedToken({ mint: mint.url, proofs: normalizeProofAmounts(proofs), unit: "sat" });
    expect(await taker.wallet.receive(token)).toEqual({ mint: mint.url, sats: 50 });
    expect(taker.wallet.balance()).toBe(51);
    // It was swapped: the giver's copy is spent, and opening the giver's wallet finds that out.
    expect((await giver.wallet.open()).tokens).toEqual([]);
    // The same token again is worth nothing.
    await expect(taker.wallet.receive(token)).rejects.toBeInstanceOf(EcashError);
    expect(taker.wallet.balance()).toBe(51);
    const stranger = getEncodedToken({ mint: "https://unknown-mint.example", proofs: normalizeProofAmounts(proofs), unit: "sat" });
    await expect(taker.wallet.receive(stranger)).rejects.toMatchObject({ code: "no-wallet" });
    await expect(taker.wallet.receive("hello")).rejects.toMatchObject({ code: "bad-input" });
  });

  it("adds only an address that answers as a mint", async () => {
    const signer = new NostrSigner(generatePrivateKey());
    const wallet = createEcashWallet(storeFor(signer).store);
    await wallet.open();
    await expect(wallet.addMint("ftp://x")).rejects.toMatchObject({ code: "bad-input" });
    await expect(wallet.addMint("http://127.0.0.1:9")).rejects.toMatchObject({ code: "mint" });
    expect(wallet.state().mints).toEqual([]);
    await expect(wallet.quote(mint.invoice(5))).rejects.toMatchObject({ code: "no-wallet" });
  });

  /**
   * The lock, a crash or a closed page, at a chosen moment: from then on the worker keeps nothing for this page. Then the
   * wallet is opened again, as after an unlock.
   */
  describe("cut off while paying: paid once or not at all, and every sat is found again", () => {
    const cutOff = async (when: { method: string; path: string; after: boolean } | "at once", o: { asBefore?: boolean } = {}) => {
      const { store } = await funded(1000);
      let locked = when === "at once";
      const whileOpen = <A extends unknown[], R>(run: (...args: A) => Promise<R>) => (...args: A): Promise<R> => (locked ? Promise.reject(new Error("locked")) : run(...args));
      const page: EcashStore = { load: store.load, setMints: store.setMints, roll: whileOpen(store.roll), ...(o.asBefore ? {} : { begun: whileOpen(store.begun!) }) };
      const wallet = createEcashWallet(page);
      await wallet.open();
      const invoice = mint.invoice(300);
      const quoted = await wallet.quote(invoice);
      const reached = globalThis.fetch;
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = new URL(String(input instanceof Request ? input.url : input)).pathname;
        const here = when !== "at once" && path === when.path && (init?.method ?? "GET") === when.method;
        if (here && !when.after) locked = true;
        const answer = await reached(input, init);
        if (here && when.after) locked = true;
        return answer;
      }) as typeof fetch;
      try {
        await wallet.pay(quoted).then(() => "paid", (err: Error) => err.message);
      } finally {
        globalThis.fetch = reached;
      }
      // Looked into once its page is long gone: here there is no lock to say so.
      const later = () => Date.now() / 1000 + 11 * 60;
      const again = createEcashWallet(o.asBefore ? { load: store.load, setMints: store.setMints, roll: store.roll } : store, { now: later });
      await again.open();
      await again.mended();
      const paid = mint.paid.filter((one) => one === invoice).length;
      const balance = again.balance();
      // Opened once more: nothing is counted twice.
      const third = createEcashWallet(store, { now: later });
      await third.open();
      await third.mended();
      expect(third.balance()).toBe(balance);
      expect((await again.ended(mint.url, (quoted.quote as { quote: string }).quote)).state).toBe(paid ? "paid" : "unpaid");
      return { paid, balance, notes: (await store.begun!({})).length };
    };
    const SWAP = { method: "POST", path: "/v1/swap" };
    const MELT = { method: "POST", path: "/v1/melt/bolt11" };

    it("before the mint is asked anything: nothing is paid, and the balance is whole", async () => {
      expect(await cutOff("at once")).toEqual({ paid: 0, balance: 1000, notes: 0 });
    });
    it("while the mint splits, before or after it answers: nothing is paid, and the balance is whole", async () => {
      for (const after of [false, true]) expect(await cutOff({ ...SWAP, after })).toEqual({ paid: 0, balance: 1000, notes: 0 });
    });
    it("once the mint was asked to pay, before or after it answers: paid once, with the change", async () => {
      for (const after of [false, true]) expect(await cutOff({ ...MELT, after })).toEqual({ paid: 1, balance: 699, notes: 0 });
    });
    it("these cases do need the note: a store with none ends with less", async () => {
      expect((await cutOff({ ...SWAP, after: true }, { asBefore: true })).balance).toBeLessThan(1000);
      expect((await cutOff({ ...MELT, after: true }, { asBefore: true })).balance).toBeLessThan(699);
    });
    const DAY = 86_400;
    /** A wallet whose split was signed by the mint and never kept: one note, and nothing else to show for its sats. */
    const splitLost = async (at: MockMint = mint, ago = 0) => {
      const signer = new NostrSigner(generatePrivateKey());
      const { store } = storeFor(signer);
      const wallet = createEcashWallet({ ...store, roll: (roll, sealed) => (cut ? Promise.reject(new Error("locked")) : store.roll(roll, sealed)) }, { now: () => Date.now() / 1000 - ago });
      let cut = false;
      await wallet.open();
      await wallet.addMint(at.url);
      const funding = await wallet.fund(at.url, 1000);
      at.payFunding(funding.quote);
      await wallet.claim(funding);
      const quoted = await wallet.quote(at.invoice(300));
      cut = true;
      await wallet.pay(quoted).catch(() => undefined);
      return store;
    };
    const openedAfter = async (store: EcashStore, seconds: number, o: { mendWaitMs?: number } = {}) => {
      const wallet = createEcashWallet(store, { now: () => Date.now() / 1000 + seconds, ...o });
      await wallet.open();
      await wallet.mended();
      return wallet;
    };

    it("a note is never let go for its age: 40 days on, the first time the mint is asked, the balance is whole", async () => {
      const store = await splitLost();
      expect((await openedAfter(store, 40 * DAY)).balance()).toBe(1000);
      expect(await store.begun!({})).toEqual([]);
    });

    it("a mint that never answers is asked for 30 days from the first time, however old the note", async () => {
      const gone = await startMockMint();
      const store = await splitLost(gone, 40 * DAY);
      await gone.close();
      await openedAfter(store, 0);
      await openedAfter(store, 29 * DAY);
      expect(await store.begun!({})).toHaveLength(1);
      await openedAfter(store, 31 * DAY);
      expect(await store.begun!({})).toEqual([]);
    });

    it("61 payments that failed leave no trouble: gone once their quotes ran out, and one that works is paid", async () => {
      const { store } = await funded(1000);
      const wallet = createEcashWallet(store);
      await wallet.open();
      for (let i = 0; i < 61; i++) {
        const quoted = await wallet.quote(mint.invoice(300));
        mint.nextMelt = "refuse";
        await expect(wallet.pay(quoted)).rejects.toThrow("Lightning payment failed");
      }
      expect(await store.begun!({})).toHaveLength(61);
      const again = await openedAfter(store, 20 * 60);
      expect(await store.begun!({})).toEqual([]);
      const invoice = mint.invoice(300);
      await again.pay(await again.quote(invoice));
      expect(mint.paid).toContain(invoice);
      expect(again.balance()).toBe(699);
    }, 120_000);

    it("a payment still on its way stays noted, never makes room, and gives its change once it arrives", async () => {
      const { store } = await funded(1000);
      const wallet = createEcashWallet(store);
      await wallet.open();
      const quoted = await wallet.quote(mint.invoice(300));
      mint.nextMelt = "cut";
      await wallet.pay(quoted).catch(() => undefined);
      await openedAfter(store, 40 * DAY);
      await openedAfter(store, 80 * DAY);
      expect((await store.begun!({})).map((one) => one.quote)).toEqual([(quoted.quote as { quote: string }).quote]);
      mint.settlePending();
      await openedAfter(store, 81 * DAY);
      expect(await store.begun!({})).toEqual([]);
    });

    it("a mint that is down keeps nobody waiting, nor another mint's sats", async () => {
      const down = await startMockMint();
      const store = await splitLost(down);
      const port = Number(new URL(down.url).port);
      await down.close();
      // Takes the connection and never answers.
      const { createServer } = await import("node:net");
      const sockets = new Set<import("node:net").Socket>();
      const hole = createServer((socket) => void sockets.add(socket));
      await new Promise<void>((done) => hole.listen(port, "127.0.0.1", done));
      try {
        const wallet = createEcashWallet({ ...store, load: async () => ({ ...(await store.load()), tokens: [] }) }, { now: () => Date.now() / 1000 + DAY, mendWaitMs: 4000 });
        const began = Date.now();
        await wallet.open();
        expect(Date.now() - began).toBeLessThan(3000);
        await wallet.mended();
        expect(await store.begun!({})).toHaveLength(1);
      } finally {
        for (const socket of sockets) socket.destroy();
        hole.close();
      }
    }, 30_000);

    it("a wallet's writes name their account", async () => {
      const first = await splitLost();
      const second = storeFor(new NostrSigner(generatePrivateKey())).store;
      // One page, whose worker answers for whoever is signed in at the moment.
      let signedIn = first;
      const page: EcashStore = { load: () => signedIn.load(), setMints: (mints) => signedIn.setMints(mints), roll: (roll) => signedIn.roll(roll), begun: (change) => signedIn.begun!(change) };
      const reached = globalThis.fetch;
      let changed = false;
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const answer = await reached(input, init);
        if (String(input instanceof Request ? input.url : input).endsWith("/v1/restore")) [signedIn, changed] = [second, true];
        return answer;
      }) as typeof fetch;
      try {
        await openedAfter(page, 3600);
      } finally {
        globalThis.fetch = reached;
      }
      expect(changed).toBe(true);
      expect((await second.load()).tokens).toEqual([]);
      // Still written down under the first, whose next opening has it all.
      expect(await first.begun!({})).toHaveLength(1);
      expect((await openedAfter(first, 3600)).balance()).toBe(1000);
      await expect(second.roll({ of: (await first.load()).of!, destroy: [], keep: [] })).rejects.toThrow("Another account is signed in now");
    });

    it("with the browser's locks, a payment still going in a second tab is left alone, and picked up once that tab is gone", async () => {
      const held = new Set<string>();
      const letGo = new Map<string, () => void>();
      // One tab's going away lets go of its locks, whatever its work was doing.
      const tab = { gone: () => {} };
      const locks = {
        async request(name: string, a: unknown, b?: (lock: object | null) => Promise<unknown>) {
          const run = (b ?? a) as (lock: object | null) => Promise<unknown>;
          if (held.has(name)) return run(null);
          held.add(name);
          const free = () => void held.delete(name);
          letGo.set(name, free);
          try {
            return await run({ name });
          } finally {
            free();
          }
        }
      };
      tab.gone = () => letGo.forEach((free) => free());
      const real = Object.getOwnPropertyDescriptor(globalThis, "navigator");
      const { store } = await funded(1000);
      Object.defineProperty(globalThis, "navigator", { value: { locks }, configurable: true });
      const reached = globalThis.fetch;
      try {
        const paying = createEcashWallet(store);
        await paying.open();
        const quoted = await paying.quote(mint.invoice(300));
        let split = () => {};
        const signed = new Promise<void>((done) => (split = done));
        // The mint has split; its answer never reaches the tab.
        globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
          const answer = await reached(input, init);
          if (!String(input instanceof Request ? input.url : input).endsWith("/v1/swap")) return answer;
          split();
          return new Promise<Response>(() => {});
        }) as typeof fetch;
        void paying.pay(quoted).catch(() => undefined);
        await signed;
        globalThis.fetch = reached;
        await openedAfter(store, 0);
        await openedAfter(store, 40 * DAY);
        expect(await store.begun!({}), "still going: left alone").toHaveLength(1);
        expect((await store.begun!({}))[0]!.asked).toBeUndefined();
        tab.gone();
        expect((await openedAfter(store, 0)).balance()).toBe(1000);
        expect(await store.begun!({})).toEqual([]);
      } finally {
        globalThis.fetch = reached;
        if (real) Object.defineProperty(globalThis, "navigator", real);
        else delete (globalThis as { navigator?: unknown }).navigator;
      }
    });

    /** A wallet whose next write is lost after the mint has answered, as where its page is closed there. */
    const losing = (store: EcashStore) => {
      const lose = { next: false };
      return { lose, store: { ...store, roll: ((roll, sealed) => (lose.next ? Promise.reject(new Error("closed")) : store.roll(roll, sealed))) as EcashStore["roll"] } };
    };

    it("a token received, and sats added, are found again where the page went before they were kept", async () => {
      const giver = await funded(100);
      const token = async (sats: number) => {
        const { Wallet, getEncodedToken, normalizeProofAmounts } = await import("@cashu/cashu-ts");
        const raw = new Wallet(mint.url, { unit: "sat" });
        await raw.loadMint();
        const invoice = await raw.createMintQuoteBolt11(sats);
        mint.payFunding(invoice.quote);
        const proofs = await raw.mintProofsBolt11(sats, await raw.checkMintQuoteBolt11(invoice.quote));
        return getEncodedToken({ mint: mint.url, proofs: normalizeProofAmounts(proofs) as never, unit: "sat" });
      };
      const { lose, store } = losing(giver.store);
      const wallet = createEcashWallet(store);
      await wallet.open();
      lose.next = true;
      await expect(wallet.receive(await token(50))).rejects.toThrow();
      const funding = await wallet.fund(mint.url, 30);
      mint.payFunding(funding.quote);
      await expect(wallet.claim(funding)).rejects.toThrow();
      expect(await giver.store.begun!({})).toHaveLength(2);
      const again = await openedAfter(giver.store, 3600);
      expect(again.balance()).toBe(180);
      expect(await giver.store.begun!({})).toEqual([]);
    });

    it("the 1 sat a mint is tested with is split only once that is written down, and found again", async () => {
      const { store } = await funded(1000);
      const seed = { lane: () => Promise.reject(new Error("not asked")) } as unknown as NonNullable<EcashStore["seed"]>;
      const { lose, store: page } = losing({ ...store, seed });
      const wallet = createEcashWallet(page, { locks: true });
      await wallet.open();
      // Nothing of 1 sat is held, so one is split off.
      expect(wallet.state().tokens.flatMap((t) => t.proofs).some((p) => p.amount === 1)).toBe(false);
      lose.next = true;
      await expect(wallet.tryMint(mint.url)).rejects.toThrow();
      expect((await openedAfter(store, 3600)).balance()).toBe(1000);
    });

    // Decided 2026-12-25: nothing is asked of a mint before it is written down.
    it("a paid invoice that can't be written down first waits at the mint, and is claimed once it can be", async () => {
      const { store } = await funded(100);
      let room = false;
      const wallet = createEcashWallet({ ...store, begun: (change) => (change.add && !room ? Promise.reject(new Error("full")) : store.begun!(change)) });
      await wallet.open();
      const funding = await wallet.fund(mint.url, 30);
      mint.payFunding(funding.quote);
      const asked = mint.requests.length;
      await expect(wallet.claim(funding)).rejects.toThrow("waiting at the mint");
      expect(mint.requests.slice(asked).filter((r) => r.startsWith("POST /v1/mint/bolt11"))).toEqual([]);
      expect(wallet.balance()).toBe(100);
      // The invoice is still written down as open.
      expect((await store.funding!({})).map((one) => one.quote)).toContain(funding.quote);
      room = true;
      expect(await wallet.claim(funding)).toBe(true);
      expect((await openedAfter(store, 3600)).balance()).toBe(130);
    });

    it.each([true, false])("sats being added go to the account they were asked for, or to none, with a note: %s", async (noted) => {
      const first = await funded(100);
      const second = storeFor(new NostrSigner(generatePrivateKey())).store;
      let signedIn = first.store;
      // Signed out by clearing where there is no note: the one case that goes on without it.
      const page: EcashStore = {
        load: () => signedIn.load(),
        setMints: (mints) => signedIn.setMints(mints),
        roll: (roll) => signedIn.roll(roll),
        begun: (change) => (noted || !change.add ? signedIn.begun!(change) : Promise.reject(new Error("signed out"))),
        funding: (change) => signedIn.funding!(change),
        canKeep: async () => (noted ? true : "cleared")
      };
      const wallet = createEcashWallet(page);
      await wallet.open();
      const funding = await wallet.fund(mint.url, 30);
      mint.payFunding(funding.quote);
      const reached = globalThis.fetch;
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const answer = await reached(input, init);
        if (new URL(String(input instanceof Request ? input.url : input)).pathname === "/v1/mint/bolt11") signedIn = second;
        return answer;
      }) as typeof fetch;
      try {
        await expect(wallet.claim(funding)).rejects.toThrow();
      } finally {
        globalThis.fetch = reached;
      }
      expect(signedIn).toBe(second);
      expect((await second.load()).tokens).toEqual([]);
      if (noted) expect((await openedAfter(first.store, 3600)).balance()).toBe(130);
    });

    it("signed out by clearing, a paid invoice is claimed without a note, and says when it begins and ends", async () => {
      const { store } = await funded(100);
      const wallet = createEcashWallet({ ...store, canKeep: async () => "cleared", begun: (change) => (change.add ? Promise.reject(new Error("full")) : store.begun!(change)) });
      await wallet.open();
      const funding = await wallet.fund(mint.url, 30);
      const said: string[] = [];
      const begins = async () => (said.push("begins"), () => void said.push("over"));
      expect(await wallet.claim(funding, undefined, begins)).toBe(false);
      expect(said).toEqual([]);
      mint.payFunding(funding.quote);
      expect(await wallet.claim(funding, undefined, begins)).toBe(true);
      expect(said).toEqual(["begins", "over"]);
      expect(wallet.balance()).toBe(130);
      await expect(wallet.receive("hello")).rejects.toMatchObject({ code: "bad-input" });
    });

    describe("an invoice for adding sats, left while it is paid", () => {
      /** An invoice made by a page that is then gone. */
      const left = async (at: MockMint = mint, sats = 1000) => {
        const signer = new NostrSigner(generatePrivateKey());
        const { store } = storeFor(signer);
        const page = createEcashWallet(store);
        await page.open();
        await page.addMint(at.url);
        return { store, signer, funding: await page.fund(at.url, sats) };
      };

      it("paid with the page gone: its sats are there at the next opening, said once, and taken once", async () => {
        const { store, signer, funding } = await left();
        expect(await store.funding!({})).toMatchObject([{ quote: funding.quote, mint: mint.url, amount: 1000, of: signer.getPublicKey() }]);
        mint.payFunding(funding.quote);
        const wallet = await openedAfter(store, 0);
        expect(wallet.balance()).toBe(1000);
        expect([wallet.arrived(), wallet.arrived()]).toEqual([1000, 0]);
        expect(await store.funding!({})).toEqual([]);
        const again = await openedAfter(store, 0);
        expect([again.balance(), again.arrived()]).toEqual([1000, 0]);
      });

      it("a mint that is down at the first opening keeps it, for thirty days of no answer, and gives the sats once it is back", async () => {
        const { store, funding } = await left();
        mint.payFunding(funding.quote);
        const reached = globalThis.fetch;
        globalThis.fetch = (() => Promise.reject(new TypeError("fetch failed"))) as typeof fetch;
        try {
          expect((await openedAfter(store, 0)).balance()).toBe(0);
          await openedAfter(store, 29 * DAY);
          expect((await store.funding!({}))[0]!.silent).toBeGreaterThan(0);
        } finally {
          globalThis.fetch = reached;
        }
        const wallet = await openedAfter(store, 29 * DAY);
        expect([wallet.balance(), wallet.arrived()]).toEqual([1000, 1000]);
      });

      it("run out and unpaid is let go only by the mint's own word, and one not run out stays", async () => {
        const { store } = await left();
        await openedAfter(store, 0);
        expect(await store.funding!({})).toHaveLength(1);
        const reached = globalThis.fetch;
        globalThis.fetch = (() => Promise.reject(new TypeError("fetch failed"))) as typeof fetch;
        try {
          await openedAfter(store, DAY);
        } finally {
          globalThis.fetch = reached;
        }
        expect(await store.funding!({})).toHaveLength(1);
        // Unpaid, by the mint's word, and past its end: kept a day more, since this device's clock may be ahead.
        await openedAfter(store, DAY - 3600);
        expect(await store.funding!({})).toHaveLength(1);
        const wallet = await openedAfter(store, DAY + 3600);
        expect(await store.funding!({})).toEqual([]);
        expect(wallet.arrived()).toBe(0);
      });

      it("says busy, and never unpaid, while another is taking it: then that it is taken", async () => {
        const { store, funding } = await left();
        const wallet = createEcashWallet(store);
        await wallet.open();
        await wallet.mended();
        expect(await wallet.claimed(funding)).toBe("unpaid");
        mint.payFunding(funding.quote);
        const reached = globalThis.fetch;
        let go = () => {};
        const held = new Promise<void>((done) => (go = done));
        globalThis.fetch = (async (...args: Parameters<typeof fetch>) => (await held, reached(...args))) as typeof fetch;
        try {
          const back = wallet.collect();
          await new Promise((done) => setTimeout(done, 50));
          expect(await wallet.claimed(funding)).toBe("busy");
          expect(await wallet.claim(funding)).toBe(false);
          go();
          await back;
        } finally {
          globalThis.fetch = reached;
        }
        expect(await wallet.claimed(funding)).toBe("taken");
        expect([wallet.balance(), wallet.arrived()]).toEqual([1000, 1000]);
      });

      it("two tabs at the same moment take it once", async () => {
        const { store, funding } = await left();
        mint.payFunding(funding.quote);
        const signed = mint.signedCount();
        const tabs = await Promise.all([openedAfter(store, 0), openedAfter(store, 0)]);
        const after = await openedAfter(store, 3600);
        expect(after.balance()).toBe(1000);
        expect(tabs[0]!.arrived() + tabs[1]!.arrived()).toBe(1000);
        expect(mint.signedCount() - signed).toBe((await store.load()).tokens.flatMap((t) => t.proofs).length);
      });

      it("a reload while the mint gives the sats loses none of them", async () => {
        const { store, funding } = await left();
        mint.payFunding(funding.quote);
        const { lose, store: page } = losing(store);
        lose.next = true;
        await openedAfter(page, 0);
        expect((await store.load()).tokens).toEqual([]);
        expect((await openedAfter(store, 3600)).balance()).toBe(1000);
        await openedAfter(store, 3600);
        expect(await store.funding!({})).toEqual([]);
        expect((await openedAfter(store, 3600)).balance()).toBe(1000);
      });

      it("the open page takes it as before, and one that can't be written down isn't shown", async () => {
        const { store, funding } = await left();
        const page = createEcashWallet(store);
        await page.open();
        expect(await page.claim(funding)).toBe(false);
        mint.payFunding(funding.quote);
        expect(await page.claim(funding)).toBe(true);
        expect(await store.funding!({})).toEqual([]);
        // Asked again by another page that shows the same invoice: taken already, and nothing more is made.
        expect(await page.claim(funding)).toBe(true);
        expect([page.balance(), page.arrived()]).toEqual([1000, 0]);
        const full = createEcashWallet({ ...store, funding: () => Promise.reject(new Error("full")) });
        await full.open();
        await expect(full.fund(mint.url, 50)).rejects.toThrow("couldn't be written down in this browser first, so it isn't shown");
      });
    });

    it("nothing is asked of a mint that can't be written down first", async () => {
      const { store } = await funded(1000);
      const wallet = createEcashWallet({ ...store, begun: () => Promise.reject(new Error("no room")) });
      await wallet.open();
      const invoice = mint.invoice(300);
      const quoted = await wallet.quote(invoice);
      const asked = mint.requests.length;
      await expect(wallet.pay(quoted)).rejects.toThrow("nothing was paid");
      expect(mint.requests.slice(asked).filter((r) => r.startsWith("POST"))).toEqual([]);
      expect(wallet.balance()).toBe(1000);
    });
  });
});
