import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { NostrSigner } from "@bitlogin/core/account";
import { generatePrivateKey } from "@bitlogin/core/crypto";
import * as library from "../ecash/index.js";
import { startMockUnlock, type MockUnlock } from "./mockUnlock.js";
import { localService, readListing } from "./listing.js";
import { completePurchase, createUnlockClient, openSandboxSession, type BuyerKeys } from "./unlock.js";

const ASSETS = new URL("../../../demo/public/assets/", import.meta.url);
let windows = 0;
/**
 * The window as the page has it. The library it fetches is made only at the build, so it is handed the source of it.
 * No real selling service is known here, so none is asked.
 */
const theShop = async () => {
  vi.stubGlobal("shopLibrary", { ...library, UNLOCK_SERVICES: [] });
  const swap = (text: string, from: string, to: string) => {
    expect(text.split(from)).toHaveLength(2);
    return text.replace(from, () => to);
  };
  let source = readFileSync(new URL("shop-ui.js", ASSETS), "utf8");
  source = swap(source, "let lib = null;", "let lib = globalThis.shopLibrary;");
  for (const part of ["press-guard.js", "endings.js"]) source = swap(source, `"./${part}"`, JSON.stringify(new URL(part, ASSETS).href));
  // Another text each time, or the first window's library would be every later one's too.
  source += `\n// ${++windows}\n`;
  return import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);
};

const paid = new Set<string>();
let n = 0;
let service: MockUnlock;
beforeAll(async () => {
  service = await startMockUnlock({ invoice: (sats) => `lnbc${sats * 10}n1shop${"q".repeat(++n)}zz`, paid: (invoice) => paid.has(invoice) });
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await service.close();
});

/** The buying window's elements, as far as what it says and which buttons it offers. */
const screen = () => {
  const made = new Map<string, any>();
  const element = (id: string) => {
    if (!made.has(id)) made.set(id, { dataset: {}, hidden: false, textContent: "", append() {}, replaceChildren() {}, addEventListener() {}, scrollIntoView() {}, offsetHeight: 0, classList: { toggle() {}, contains: () => false }, getBoundingClientRect: () => ({ top: 100, bottom: 120, left: 0, right: 100, height: 20 }) });
    return made.get(id);
  };
  const views = ["loading", "working", "done", "confirm", "held", "collect"].map((shop) => ({ dataset: { shop }, hidden: true }));
  vi.stubGlobal("location", { hostname: "localhost", origin: "http://localhost" });
  vi.stubGlobal("window", { addEventListener() {}, innerHeight: 800, innerWidth: 600 });
  vi.stubGlobal("document", {
    documentElement: { dataset: { unlockService: service.named } },
    body: { classList: { contains: () => false } },
    addEventListener() {}, removeEventListener() {}, querySelectorAll: () => views, querySelector: () => null, createTextNode: (text: string) => text, getElementById: element, createElement: () => element(`made ${made.size}`)
  });
  return { element, shown: () => views.filter((view) => !view.hidden).map((view) => view.dataset.shop) };
};

/** Somebody, and a book on sale. */
const someone = async (d: string, at: MockUnlock = service) => {
  const signer = new NostrSigner(generatePrivateKey());
  const keys: BuyerKeys = {
    pubkey: signer.getPublicKey(),
    async auth({ url, method, payload }) {
      const event = signer.signEvent({ kind: 27235, created_at: Math.floor(Date.now() / 1000), content: "", tags: [["u", url], ["method", method], ["bitunlock:nonce", crypto.randomUUID()], ...(payload ? [["payload", payload]] : [])] });
      return `Nostr ${Buffer.from(JSON.stringify(event)).toString("base64")}`;
    },
    open: async (from, sealed) => signer.nip44Decrypt(from, sealed)
  };
  const item = at.listing({ d, priceSats: 200, title: "A book", delivers: "chapter one" });
  const named = localService(at.named)!;
  const listing = readListing(item.event, item.coordinate, [named])!;
  return { keys, item, named, listing };
};
/** Somebody who has bought a book already. */
const someoneWithABook = async (d: string) => {
  const { keys, item, named, listing } = await someone(d);
  const client = createUnlockClient(named, keys);
  const bought = await completePurchase({ client, listing, plan: await client.quote(listing), wait: async () => {}, pay: async (leg) => (paid.add(leg.invoice), {}) });
  return { keys, item, bought };
};

it("shows what the person has where its receipt can't be written down in this browser", async () => {
  const { keys, item, bought } = await someoneWithABook("a-book");
  const page = screen();
  const { openShop } = await theShop();
  const keep = vi.fn(async () => { throw new Error("storage full"); });
  const wallet = vi.fn(() => { throw new Error("no wallet is opened for this"); });
  const done = vi.fn();
  await openShop({
    worker: {
      ecash: { load: wallet },
      nip44Decrypt: keys.open,
      pay: { auth: keys.auth, receipts: async () => ({ receipts: [] }), keep, settings: async () => ({ orders: [], limitSats: 0 }), profile: async () => ({ name: "Seller" }), listing: async () => ({ event: item.event, answered: 1 }) }
    },
    pubkey: keys.pubkey, request: { listing: item.coordinate, site: "https://shop.example" }, resize() {}, done
  });
  // The window looks once more by itself after what it found at the service.
  await vi.waitFor(() => expect(`${done.mock.calls.length}${page.element("shop-done").textContent}`).not.toBe("0"), { timeout: 10_000 });
  expect(page.element("shop-done").textContent).toBe("");
  await vi.waitFor(() => expect(done).toHaveBeenCalledTimes(1), { timeout: 10_000 });
  expect(keep).toHaveBeenCalled();
  // Where it was bought isn't known, so the receipt goes without what it delivers.
  expect(bought.delivery).toBe("chapter one");
  expect(done).toHaveBeenCalledWith({ receipt: bought.receipt.event }, expect.objectContaining({ said: "You already have this.", small: expect.stringMatching(/ Nothing was charged\.$/u) }));
  expect(page.shown()).not.toContain("confirm");
  expect(wallet).not.toHaveBeenCalled();
  expect(service.orders.size).toBe(1);
});

it("hands what a purchase delivers to the site it was bought through, and to no other", async () => {
  const { keys, item, bought } = await someoneWithABook("own-book");
  const { openShop } = await theShop();
  const shop = "https://shop.example";
  const stranger = "https://stranger.example";
  const alone = { receipt: bought.receipt.event };
  const whole = { ...alone, delivery: "chapter one" };
  // The stranger's own file says that it publishes for the seller. That is its word about itself, and isn't taken.
  const real = globalThis.fetch;
  const claims = { publishers: { [item.coordinate.split(":")[1]!]: {} } };
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => (String(url) === `${stranger}/.well-known/nswp.json` ? Promise.resolve(new Response(JSON.stringify(claims))) : real(url, init)));
  const asked = async (site: string, via: string, tells: boolean) => {
    const page = screen();
    // "Tell worlds what I own", off: they are asked first.
    vi.stubGlobal("localStorage", { getItem: () => (tells ? null : "0"), setItem() {}, removeItem() {} });
    vi.stubGlobal("window", { addEventListener() {}, innerHeight: 800, innerWidth: 600, localStorage: globalThis.localStorage });
    const done = vi.fn();
    const before = service.requests.filter((r) => /\/unlock$/u.test(r)).length;
    await openShop({
      worker: {
        nip44Decrypt: keys.open,
        pay: { auth: keys.auth, receipts: async () => ({ receipts: [{ event: bought.receipt.event, title: "A book", via }] }), settings: async () => ({ orders: [], limitSats: 0 }), profile: async () => ({ name: "Seller" }), listing: async () => ({ event: item.event, answered: 1 }) }
      },
      pubkey: keys.pubkey, request: { listing: item.coordinate, site }, resize() {}, done
    });
    if (!tells) {
      expect(page.shown()).toEqual(["held"]);
      expect(done).not.toHaveBeenCalled();
      await new Promise((wait) => setTimeout(wait, 1000));
      await page.element("shop-show").onclick();
    }
    expect(done).toHaveBeenCalledTimes(1);
    return { got: done.mock.calls[0]![0], unlocks: service.requests.filter((r) => /\/unlock$/u.test(r)).length - before };
  };
  for (const tells of [true, false]) {
    expect(await asked(shop, shop, tells), `bought there, tells ${tells}`).toEqual({ got: whole, unlocks: 1 });
    // The service isn't even asked for it.
    expect(await asked(stranger, shop, tells), `a stranger, tells ${tells}`).toEqual({ got: alone, unlocks: 0 });
    expect(await asked(shop, "", tells), `not known where, tells ${tells}`).toEqual({ got: alone, unlocks: 0 });
  }
}, 20_000);

const SHOP = "https://shop.example";
const GARDEN = "https://garden.example";
const HERE = "If you finish it here, shop.example gets what you bought, too.";

it("says where a paid purchase was begun before it is finished at another site, and can keep what was bought from that one", async () => {
  const { openShop } = await theShop();
  let count = 0;
  /** Paid in full and never opened. Asked for by `site`, begun at `via`, and finished with that button. */
  const finished = async (site: string | undefined, via: string, button: "yes" | "apart") => {
    const { keys, item, named, listing } = await someone(`paid-book-${++count}`);
    const plan = await createUnlockClient(named, keys).quote(listing);
    for (const leg of plan.legs) paid.add(leg.invoice);
    const page = screen();
    const keep = vi.fn(async (_kept: { via: string }[]) => ({ saved: true }));
    const done = vi.fn();
    await openShop({
      worker: {
        nip44Decrypt: keys.open,
        pay: {
          auth: keys.auth, keep, dropOrder: async () => {}, receipts: async () => ({ receipts: [] }), profile: async () => ({ name: "Seller" }), listing: async () => ({ event: item.event, answered: 1 }),
          settings: async () => ({ orders: [{ order: plan.order, listing: item.coordinate, service: named.endpoint, title: "A book", via, at: 1_790_000_000, client: "", paid: plan.legs.map((leg) => ({ role: leg.role, to: leg.to ?? "", sats: leg.sats, proof: "" })) }], limitSats: 0 })
        }
      },
      pubkey: keys.pubkey, request: { listing: item.coordinate, ...(site ? { site } : {}) }, resize() {}, done
    });
    expect(page.shown()).toEqual(["collect"]);
    const line = page.element("shop-collect-where");
    const apart = page.element("shop-collect-apart");
    const said = { line: line.hidden ? "" : line.textContent, apart: apart.hidden ? "" : apart.textContent };
    // A press sooner than anybody could have read it doesn't count.
    await page.element(`shop-collect-${button}`).onclick();
    expect(keep).not.toHaveBeenCalled();
    await new Promise((wait) => setTimeout(wait, 1000));
    await page.element(`shop-collect-${button}`).onclick();
    await vi.waitFor(() => expect(done).toHaveBeenCalledTimes(1), { timeout: 5000 });
    const { receipt, ...rest } = done.mock.calls[0]![0];
    expect(receipt.kind).toBeGreaterThan(0);
    return { ...said, got: rest, kept: keep.mock.calls[0]![0][0]!.via };
  };
  const whole = { delivery: "chapter one" };
  const without = "Finish it without shop.example";
  expect(await finished(SHOP, GARDEN, "yes")).toEqual({ line: `You started this at garden.example. ${HERE}`, apart: without, got: whole, kept: GARDEN });
  expect(await finished(SHOP, GARDEN, "apart")).toEqual({ line: `You started this at garden.example. ${HERE}`, apart: without, got: {}, kept: GARDEN });
  expect(await finished(SHOP, "", "yes")).toEqual({ line: `This was started somewhere else. ${HERE}`, apart: without, got: whole, kept: SHOP });
  // Kept with no site to its name: the one that was left out isn't handed it at its next question either.
  expect(await finished(SHOP, "", "apart")).toEqual({ line: `This was started somewhere else. ${HERE}`, apart: without, got: {}, kept: "" });
  expect(await finished(SHOP, SHOP, "yes")).toEqual({ line: "", apart: "", got: whole, kept: SHOP });
  expect(await finished(undefined, GARDEN, "yes")).toEqual({ line: "", apart: "", got: whole, kept: GARDEN });
}, 30_000);

it("says it where the rest is paid too, and offers to leave the site out only where nothing is left to pay", async () => {
  // With pretend sats, so that no wallet is needed to pay.
  const pretend = await startMockUnlock({ invoice: (sats) => `lnbc${sats * 10}n1rest${"q".repeat(++n)}zz`, paid: () => false }, { sandbox: true });
  try {
    const { openShop } = await theShop();
    let count = 0;
    /** `parts` of the two are paid. */
    const finished = async (parts: number, site: string | undefined, via: string | null, button: "yes" | "apart", paused = false) => {
      const { keys, item, named, listing } = await someone(`rest-book-${++count}`, pretend);
      const session = await openSandboxSession(named);
      const client = createUnlockClient(named, keys, { sandbox: session });
      const plan = await client.quote(listing);
      for (const leg of plan.legs.slice(0, parts)) await client.settle(leg.hash);
      const real = globalThis.fetch;
      if (paused)
        vi.stubGlobal("fetch", async (at: string | URL | Request, how?: RequestInit) => {
          const answer = await real(at, how);
          const url = at instanceof Request ? at.url : String(at);
          return url.endsWith("/refresh") ? new Response(JSON.stringify({ ...((await answer.json()) as object), salesPaused: true }), { status: answer.status }) : answer;
        });
      const page = screen();
      document.documentElement.dataset.unlockService = pretend.named;
      Object.assign(window, { sessionStorage: { getItem: () => JSON.stringify(session), setItem() {} } });
      const keep = vi.fn(async (_kept: { via: string }[]) => ({ saved: true }));
      const keepOrder = vi.fn(async (_order: { via: string }) => {});
      const done = vi.fn();
      const orders = via === null ? [] : [{ order: plan.order, key: "k".repeat(32), listing: item.coordinate, service: named.endpoint, title: "A book", via, at: 1_790_000_000, client: "" }];
      await openShop({
        worker: {
          nip44Decrypt: keys.open,
          pay: { auth: keys.auth, keep, keepOrder, notePaid: async () => {}, dropOrder: async () => {}, receipts: async () => ({ receipts: [] }), profile: async () => ({ name: "Seller" }), listing: async () => ({ event: item.event, answered: 1 }), settings: async () => ({ orders, limitSats: 0 }) }
        },
        pubkey: keys.pubkey, request: { listing: item.coordinate, ...(site ? { site } : {}) }, resize() {}, done
      });
      expect(page.shown(), page.element("shop-done").textContent).toEqual(["confirm"]);
      const line = page.element("shop-known");
      const apart = page.element("shop-apart");
      const said = { line: line.hidden ? "" : line.textContent, apart: apart.hidden ? "" : apart.textContent };
      await new Promise((wait) => setTimeout(wait, 1000));
      await page.element(button === "yes" ? "shop-yes" : "shop-apart").onclick();
      await vi.waitFor(() => expect(done).toHaveBeenCalledTimes(1), { timeout: 10_000 });
      if (paused) vi.stubGlobal("fetch", real);
      const { receipt: _receipt, ...rest } = done.mock.calls[0]![0];
      return { ...said, got: rest, order: keepOrder.mock.calls[0]![0].via, kept: keep.mock.calls[0]![0][0]!.via };
    };
    const whole = { delivery: "chapter one" };
    const started = `You started this at garden.example. ${HERE}`;
    expect(await finished(1, SHOP, GARDEN, "yes")).toEqual({ line: started, apart: "", got: whole, order: SHOP, kept: SHOP });
    expect(await finished(1, SHOP, SHOP, "yes")).toEqual({ line: "", apart: "", got: whole, order: SHOP, kept: SHOP });
    expect(await finished(1, undefined, GARDEN, "yes")).toEqual({ line: "", apart: "", got: whole, order: GARDEN, kept: GARDEN });
    expect(await finished(2, SHOP, GARDEN, "apart")).toEqual({ line: started, apart: "Finish it without shop.example", got: {}, order: GARDEN, kept: GARDEN });
    // Paused as well: that it can't be made right now stands first, before anything that may have to be scrolled to.
    expect(await finished(1, SHOP, GARDEN, "yes", true)).toMatchObject({ line: `It can't be made right now. You've already paid part of this, and it still counts. You can pay the rest now and open it under Purchases once it can be made again, or wait and pay the rest then. ${started}`, apart: "" });
    // Nothing paid yet, here or anywhere: an ordinary purchase, with nothing to say.
    expect(await finished(0, SHOP, null, "yes")).toEqual({ line: "", apart: "", got: whole, order: SHOP, kept: SHOP });
  } finally {
    await pretend.close();
  }
}, 40_000);

it("says that it waits where the service was asked too often, can be closed then, and says how it ended after", async () => {
  const pretend = await startMockUnlock({ invoice: (sats) => `lnbc${sats * 10}n1wait${"q".repeat(++n)}zz`, paid: () => false }, { sandbox: true });
  const real = globalThis.fetch;
  try {
    const shop = await theShop();
    // The window's own copy of the library, with the wallet's late answer in the place of a wallet.
    const ours = (globalThis as unknown as { shopLibrary: Record<string, unknown> }).shopLibrary;
    let count = 0;
    /** The wallet's answer came too late, and it had paid. The service then refuses with these, one after another. */
    const late = async (...codes: string[]) => {
      const { keys, item, named } = await someone(`late-book-${++count}`, pretend);
      const session = await openSandboxSession(named);
      const page = screen();
      document.documentElement.dataset.unlockService = pretend.named;
      Object.assign(window, { sessionStorage: { getItem: () => JSON.stringify(session), setItem() {} } });
      let asked = 0;
      let go = () => {};
      const waits: number[] = [];
      Object.assign(ours, {
        completePurchase: async (input: any) => {
          for (const leg of input.plan.legs) await input.notePaid({ hash: leg.hash, role: leg.role, sats: leg.sats, proof: "" });
          setTimeout(() => {
            vi.stubGlobal("fetch", async (at: string, how?: RequestInit) => {
              const code = String(at).endsWith("/refresh") ? codes[asked++] : undefined;
              return code ? new Response(JSON.stringify({ error: { code } }), { status: code === "rate_limited" ? 429 : 409 }) : real(at, how);
            });
            input.late(true);
          }, 0);
          throw new library.PurchaseError("unclear", "Your mint didn't say.", "", 0, "", true);
        },
        followPaid: (input: any) => library.followPaid({ ...input, tries: 2, wait: (ms: number) => (waits.push(ms), new Promise<void>((done) => (go = done))) })
      });
      const done = vi.fn();
      await shop.openShop({
        worker: { nip44Decrypt: keys.open, pay: { auth: keys.auth, keep: async () => {}, keepOrder: async () => {}, notePaid: async () => {}, dropOrder: async () => {}, receipts: async () => ({ receipts: [] }), profile: async () => ({ name: "Seller" }), listing: async () => ({ event: item.event, answered: 1 }), settings: async () => ({ orders: [], limitSats: 0 }) } },
        pubkey: keys.pubkey, request: { listing: item.coordinate, site: SHOP }, resize() {}, done
      });
      expect(page.shown(), page.element("shop-done").textContent).toEqual(["confirm"]);
      await new Promise((wait) => setTimeout(wait, 1000));
      await page.element("shop-yes").onclick();
      const says = (text: RegExp) => vi.waitFor(() => expect(page.element("shop-done").textContent).toMatch(text), { timeout: 5000 });
      return { page, done, says, waits, goOn: () => go(), asked: () => asked };
    };
    const waiting = /^200 sats of this was paid\. .* waits a minute and then asks again by itself\. Don't pay again\. You can close this/u;
    const stands = (page: ReturnType<typeof screen>) => ({ shown: page.shown(), again: page.element("shop-again").hidden });

    const twice = await late("rate_limited", "paid_twice");
    await twice.says(waiting);
    expect(stands(twice.page)).toEqual({ shown: ["done"], again: true });
    expect(twice.waits).toEqual([60_000]);
    twice.goOn();
    await twice.says(/^You paid for this twice\. It's yours/u);
    expect(stands(twice.page)).toEqual({ shown: ["done"], again: true });

    // Closed while it waits: the site hears that it was paid, and the service isn't asked again.
    const closed = await late("rate_limited", "paid_twice");
    await closed.says(waiting);
    closed.page.element("shop-close").onclick();
    expect(closed.done.mock.calls).toEqual([[{ unconfirmed: { order: expect.stringMatching(/^order_/u), paidSats: 200 } }, undefined]]);
    closed.goOn();
    await new Promise((wait) => setTimeout(wait, 50));
    expect(closed.asked()).toBe(1);
    expect(closed.page.element("shop-done").textContent).toMatch(waiting);

    // Still refused after the wait: it no longer says that it asks again.
    const silent = await late("rate_limited", "rate_limited");
    await silent.says(waiting);
    silent.goOn();
    await silent.says(/^200 sats of this was paid, but the seller's service hasn't counted it yet\./u);
  } finally {
    vi.stubGlobal("fetch", real);
    await pretend.close();
  }
}, 40_000);
