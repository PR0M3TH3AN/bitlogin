import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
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
const someone = async (d: string, at: MockUnlock = service, more: { termSeconds?: number } = {}) => {
  const signer = new NostrSigner(generatePrivateKey());
  const keys: BuyerKeys = {
    pubkey: signer.getPublicKey(),
    async auth({ url, method, payload }) {
      const event = signer.signEvent({ kind: 27235, created_at: Math.floor(Date.now() / 1000), content: "", tags: [["u", url], ["method", method], ["bitunlock:nonce", crypto.randomUUID()], ...(payload ? [["payload", payload]] : [])] });
      return `Nostr ${Buffer.from(JSON.stringify(event)).toString("base64")}`;
    },
    open: async (from, sealed) => signer.nip44Decrypt(from, sealed)
  };
  const item = at.listing({ d, priceSats: 200, title: "A book", delivers: "chapter one", ...more });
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

describe("a purchase that can't be opened any more, and a sale its seller has stopped", () => {
  const at = 1_790_000_000;
  const day = new Date(at * 1000).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
  const cancelled = `The seller cancelled this purchase on ${day} and says your money was returned. It can't be opened here any more.`;
  const real = globalThis.fetch;
  /** The service's answers, changed by `change` where it gives something else than null. */
  const answering = (change: (path: string, body: any, query: string) => { status?: number; body: unknown } | null) =>
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      const answer = await real(url, init);
      const body = await answer.clone().json().catch(() => null);
      const other = change(new URL(url).pathname, body, new URL(url).search);
      return other ? new Response(JSON.stringify(other.body), { status: other.status ?? 200 }) : answer;
    });
  const listed = (closed: object | null) => answering((path, body, query) => (path === "/v1/access-entitlements" && Array.isArray(body?.entitlements) ? { body: { ...body, entitlements: body.entitlements.map((row: any) => ({ ...row, orderId: JSON.parse(row.event.content).orderId, productCoordinate: JSON.parse(row.event.content).productCoordinate, ...(closed ? { event: null, status: "revoked" } : {}), closed })), ...(query.includes("productCoordinate") ? { closed } : {}) } } : null));
  const heardOf = (order: string, listing: string, closed: object | null) => ({ order, listing, title: "A book", closed, heard: at });
  afterEach(() => void vi.stubGlobal("fetch", real));

  /** The buying window, for somebody who holds `receipts` and has last heard `heard`. */
  const opened = async (person: { keys: BuyerKeys; item: { event: unknown; coordinate: string } }, state: { receipts?: unknown[]; heard?: unknown[]; orders?: unknown[]; event?: unknown }) => {
    const page = screen();
    const { openShop } = await theShop();
    // Nothing is paid here: a wallet with no mint.
    Object.assign((globalThis as unknown as { shopLibrary: Record<string, unknown> }).shopLibrary, { createEcashWallet: () => ({ open: async () => {}, state: () => ({ mints: [] }), balance: () => 0, waiting: () => 0, mintFees: async () => 0, ended: async () => ({ state: "unknown" }) }) });
    const keep = vi.fn(async (_receipts: unknown[], _heard?: { closed: unknown }[]) => ({ saved: true }));
    const [done, dropOrder, paying] = [vi.fn(), vi.fn(async () => {}), vi.fn()];
    await openShop({
      worker: { ecash: {}, nip44Decrypt: person.keys.open, pay: { auth: person.keys.auth, keep, dropOrder, receipts: async () => ({ receipts: state.receipts ?? [], ...(state.heard ? { heard: state.heard } : {}) }), settings: async () => ({ orders: state.orders ?? [], limitSats: 0 }), profile: async () => ({ name: "Seller" }), listing: async () => ({ event: "event" in state ? state.event : person.item.event, answered: 1 }) } },
      pubkey: person.keys.pubkey, request: { listing: person.item.coordinate, site: SHOP }, resize() {}, done, paying
    });
    return { page, keep, done, dropOrder, paying, says: () => page.element("shop-done").textContent as string };
  };

  it("isn't said to be theirs, isn't sold again, and is theirs again once it is given back", async () => {
    const person = await someoneWithABook("shut-book");
    const { order, listing } = person.bought.receipt;
    const receipts = [{ event: person.bought.receipt.event, title: "A book", via: SHOP }];
    const closed = { orderId: order, by: "seller", at };
    const ours = { order, by: "seller", at, reason: "", askUs: "" };
    const orders = service.orders.size;
    // Held here, and the service says now that it is closed. Also where this browser holds nothing of it.
    for (const held of [receipts, []]) {
      listed(closed);
      const { page, keep, done, says } = await opened(person, { receipts: held });
      expect(says()).toBe(`${cancelled} This account can't buy it again. Nothing was charged for this new try.`);
      expect(page.shown()).toEqual(["done"]);
      expect([page.element("shop-again").hidden, page.element("shop-see").hidden]).toEqual([true, false]);
      expect(done).not.toHaveBeenCalled();
      expect(keep.mock.calls.at(-1)).toEqual([[], [expect.objectContaining({ order, listing, closed: ours })]]);
    }
    // The service doesn't answer: what was last heard stands.
    vi.stubGlobal("fetch", () => Promise.reject(new Error("down")));
    expect((await opened(person, { receipts, heard: [heardOf(order, listing, ours)] })).says()).toBe(cancelled);
    // Given back: the newest answer stands, and is kept.
    listed(null);
    const back = await opened(person, { receipts, heard: [heardOf(order, listing, ours)] });
    await vi.waitFor(() => expect(back.done).toHaveBeenCalledTimes(1), { timeout: 5000 });
    expect(back.done).toHaveBeenCalledWith(expect.objectContaining({ receipt: person.bought.receipt.event }), expect.objectContaining({ said: "You already have this." }));
    expect(back.keep.mock.calls[0]).toEqual([[], [expect.objectContaining({ order, closed: null })]]);
    // Never closed, and an older service that says nothing of it: as before, with nothing written.
    vi.stubGlobal("fetch", real);
    const plain = await opened(person, { receipts });
    await vi.waitFor(() => expect(plain.done).toHaveBeenCalledTimes(1), { timeout: 5000 });
    expect(plain.keep).not.toHaveBeenCalled();
    expect(service.orders.size).toBe(orders);
  }, 20_000);

  it("is judged by its own order: something for a time that was closed once and bought again is held", async () => {
    const { keys, item, named, listing } = await someone("pass-again", service, { termSeconds: 86_400 });
    const buy = async () => {
      const client = createUnlockClient(named, keys);
      const plan = await client.quote(listing);
      for (const leg of plan.legs) paid.add(leg.invoice);
      return (await client.unlock(listing, plan.order)).receipt;
    };
    const [old, newer] = [await buy(), await buy()];
    service.closed.set(old.order, { by: "bitunlock", at });
    const kept = (...receipts: { event: unknown }[]) => receipts.map(({ event }) => ({ event, title: "A pass", via: SHOP }));
    const person = { keys, item };
    const again = await opened(person, { receipts: kept(old, newer) });
    await vi.waitFor(() => expect(again.done).toHaveBeenCalledWith(expect.objectContaining({ receipt: newer.event }), expect.anything()), { timeout: 5000 });
    // With only the closed one it isn't held, and may be bought again.
    service.orders.delete(newer.order);
    const only = await opened(person, { receipts: kept(old) });
    expect(only.done).not.toHaveBeenCalled();
    expect(only.page.shown(), only.says()).toEqual(["confirm"]);
  }, 20_000);

  it("isn't handed to a site that asks what they have", async () => {
    const person = await someoneWithABook("shut-told");
    const { order, listing, event } = person.bought.receipt;
    screen();
    vi.stubGlobal("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
    const { receiptsFor } = await theShop();
    const told = (heard?: unknown[]) => receiptsFor({ pay: { receipts: async () => ({ receipts: [{ event, title: "", via: "" }], ...(heard ? { heard } : {}) }) } }, person.keys.pubkey, SHOP, { always: true });
    expect(await told()).toEqual([event]);
    expect(await told([heardOf(order, listing, { order, by: "", at: 0, reason: "", askUs: "" })])).toEqual([]);
    expect(await told([heardOf(order, listing, null)])).toEqual([event]);
  });

  it("begins nothing new of a stopped sale, and lets an order with money in it be finished", async () => {
    const person = await someone("stopped-book");
    const client = createUnlockClient(person.named, person.keys);
    const plan = await client.quote(person.listing);
    const seller = person.item.seller;
    const stopped = service.listing({ d: "stopped-book", priceSats: 250, title: "A book", seller, status: "archived" }).event;
    const orders = service.orders.size;
    const kept = (paidParts: unknown[]) => [{ order: plan.order, key: "k".repeat(32), listing: person.item.coordinate, service: person.named.endpoint, title: "A book", via: SHOP, at, client: "", ...(paidParts.length ? { paid: paidParts } : {}) }];
    const first = plan.legs[0]!;
    const part = { hash: first.hash, role: first.role, to: "", sats: first.sats, proof: "" };
    // No relay has any listing of it: what was paid still counts, and it is kept.
    const gone = await opened(person, { orders: kept([part]), event: null });
    expect(gone.says()).toBe("BitLogin couldn't look this up right now, so you can't go on here. What you paid still counts, and it stays under Purchases.");
    expect(gone.dropOrder).not.toHaveBeenCalled();
    expect(gone.paying).toHaveBeenLastCalledWith(false, { order: plan.order, paidSats: first.sats });
    // Stopped by the service itself, with a part paid: never "by its seller", and the order is kept.
    const refused = (error: object) => answering((path) => (path.endsWith("/refresh") ? { status: 409, body: { error: { code: "product_revoked", ...error } } } : null));
    refused({ stoppedBy: "bitunlock" });
    const ours = await opened(person, { orders: kept([part]), event: stopped });
    expect(ours.says()).toMatch(new RegExp(`^You paid ${first.sats} sats of this, and then BitUnlock stopped this sale, so it can't be finished\\. Don't pay again\\.`, "u"));
    expect(ours.says()).not.toContain("Nothing was");
    expect(ours.dropOrder).not.toHaveBeenCalled();
    // Nothing paid on it that the wallet knows of: an order that can't be finished is let go.
    expect((await opened(person, { orders: kept([]), event: stopped })).dropOrder).toHaveBeenCalledWith(plan.order);
    // Nothing paid on it at the service either: not sold, and no new order is made.
    vi.stubGlobal("fetch", real);
    for (const orders of [kept([]), []]) expect((await opened(person, { orders, event: stopped })).says()).toBe("This isn't for sale any more. Nothing was spent.");
    // A payment nobody knows the end of: never "Nothing was spent", and the order is kept.
    const tried = opened(person, { orders: kept([]).map((order) => ({ ...order, tried: [{ ...part, mint: "https://mint.example", quote: "q1", at: Math.floor(Date.now() / 1000) }] })), event: stopped });
    expect((await tried).says()).toMatch(/^Your mint couldn't say whether a payment of \d+ sats for this went through\. Don't pay for it again/u);
    expect((await tried).dropOrder).not.toHaveBeenCalled();
    // Stopped by its seller with a part paid: the rest may be paid, at the price it was begun at.
    paid.add(first.invoice);
    answering((path, body) => (path.endsWith("/refresh") ? { body: { ...body, sellerStopped: true } } : null));
    const { page, says } = await opened(person, { orders: kept([part]), event: stopped });
    expect(page.shown(), says()).toEqual(["confirm"]);
    expect(page.element("shop-known").textContent).toMatch(/^The seller has stopped selling this\. You've already paid part of it, so you can still finish\./u);
    expect(page.element("shop-known").textContent).toContain("You started at 200 sats, and that price stays for you.");
    expect(service.orders.size).toBe(orders);
  }, 20_000);

  /** Purchases, for somebody whose account holds `state` and `orders`. `keeps` false: nothing can be written down. */
  const purchases = async (person: { keys: BuyerKeys; item: { event: unknown } }, state: { receipts: unknown[]; heard: any[] }, orders: { order: string }[], keeps = () => true) => {
    const { openLibrary } = await theShop();
    /** A page whose elements remember what is put in them. */
    const page = () => {
      const made = new Map<string, any>();
      const element = (tag = ""): any => {
        const one: any = { tag, own: "", kids: [] as any[], hidden: false, dataset: {}, classList: { toggle() {}, contains: () => false } };
        one.append = (...kids: any[]) => void one.kids.push(...kids);
        one.replaceChildren = (...kids: any[]) => void (one.kids = kids);
        Object.defineProperty(one, "textContent", { get: () => one.own + one.kids.map((kid: any) => kid.textContent ?? kid).join(" "), set: (text: string) => ((one.own = text), (one.kids = [])) });
        return one;
      };
      const get = (id: string) => made.get(id) ?? (made.set(id, element()), made.get(id));
      screen();
      Object.assign(document, { getElementById: get, createElement: element });
      const all = (from: any, tag: string): any[] => from.kids.flatMap((kid: any) => (kid?.kids ? [...(kid.tag === tag ? [kid] : []), ...all(kid, tag)] : []));
      return { list: () => get("library-list").textContent as string, rows: () => get("library-list").kids.length as number, open: () => get("library-open").textContent as string, note: () => get("library-note").textContent as string, all: (tag: string) => all(get("library-list"), tag) };
    };
    return async () => {
      const at = page();
      const keep = vi.fn(async (more: unknown[], heard: any[] = []) => {
        if (!keeps()) throw new Error("storage full");
        state.receipts.push(...more);
        for (const one of heard) state.heard = [one, ...state.heard.filter((had) => had.order !== one.order)];
        return state;
      });
      await openLibrary({ worker: { nip44Decrypt: person.keys.open, pay: { auth: person.keys.auth, keep, dropOrder: async (gone: string) => void orders.splice(0, orders.length, ...orders.filter((one) => one.order !== gone)), receiptsPeek: async () => ({ ...state, offline: true }), receipts: async () => ({ ...state }), settings: async () => ({ orders: [...orders], limitSats: 0 }), listing: async () => ({ event: person.item.event, answered: 1 }) } }, pubkey: person.keys.pubkey, resize() {}, done() {} });
      return { ...at, keep };
    };
  };

  it("stays under Purchases with whom to ask, is looked at again at a press only, and comes back when it is given back", async () => {
    const person = await someoneWithABook("shut-listed");
    const { order, listing, event } = person.bought.receipt;
    const account = "cd".repeat(32);
    service.closed.set(order, { by: "seller", at, askUs: account });
    /** The account's own copy, as the worker keeps it. */
    const state = { receipts: [{ event, title: "A book", via: SHOP }] as unknown[], heard: [] as any[] };
    const opened = await purchases(person, state, []);
    const shut = await opened();
    expect(shut.list()).toContain(cancelled);
    expect(shut.list()).toContain("Didn't get your money back? Ask the seller:");
    expect(shut.all("a")[0].href).toBe(`https://njump.me/${library.encodeNpub(listing.split(":")[1]!)}`);
    expect(shut.list()).toContain("I didn't get my money back");
    expect(shut.list()).toContain(order);
    expect(shut.list()).not.toMatch(/Yours to keep|Taken back|Try again/u);
    expect(shut.note()).not.toContain("No relay answered");
    // Its order number stands on every such row, also where there is nobody of BitUnlock's to write to.
    expect(shut.all("button").map((button) => button.textContent)).toContain("Copy order number");
    service.closed.set(order, { by: "seller", at });
    state.heard.length = 0;
    const plain = await opened();
    expect(plain.all("details")).toEqual([]);
    expect(plain.list()).toContain(order);
    expect(plain.all("button").map((button) => button.textContent)).toContain("Copy order number");
    // With no answer from the service, and with its receipt gone from here too, it stands as it was last heard.
    vi.stubGlobal("fetch", () => Promise.reject(new Error("down")));
    const receipts = state.receipts.splice(0);
    const away = await opened();
    expect([away.rows(), away.list().includes(cancelled)]).toEqual([1, true]);
    const press = (at: Awaited<ReturnType<typeof opened>>) => at.all("button").find((button) => button.className === "library-again").onclick();
    await press(away);
    expect(away.list()).toContain("No answer just now. Nothing was changed.");
    vi.stubGlobal("fetch", real);
    state.receipts.push(...receipts);
    // Still closed: said, and nothing asks by itself after it.
    const again = await opened();
    await press(again);
    expect(again.list()).toContain("It's still closed.");
    const asked = service.requests.length;
    await new Promise((wait) => setTimeout(wait, 300));
    expect(service.requests.length).toBe(asked);
    // Given back.
    service.closed.set(order, null);
    await press(again);
    expect(again.list()).toContain("Yours to keep");
    expect(again.list()).not.toContain("cancelled this purchase");
    expect(state.heard).toMatchObject([{ order, closed: null }]);
    // Only cancelled, and the service says that it isn't closed: it still opens.
    service.revoked.add(order);
    expect((await opened()).list()).toContain("This was cancelled. You can still open it.");
    // An older service says only "revoked": as before.
    service.closed.delete(order);
    expect((await opened()).list()).toContain("Taken back");
  }, 30_000);

  it("isn't tried again among the purchases not finished", async () => {
    const person = await someone("shut-unfinished");
    const plan = await createUnlockClient(person.named, person.keys).quote(person.listing);
    for (const leg of plan.legs) paid.add(leg.invoice);
    service.closed.set(plan.order, { by: "bitunlock", at, reason: "Sold twice." });
    const kept = { order: plan.order, listing: person.item.coordinate, at, paid: [] };
    const alone = library.collectAlone(createUnlockClient(person.named, person.keys), kept, async () => person.item.event);
    await expect(alone).rejects.toMatchObject({ code: "closed", message: `BitUnlock took this purchase back on ${day}. Why: Sold twice. It can't be opened here any more.` });
    // Any other refusal is for a press, as before.
    service.closed.delete(plan.order);
    service.failUnlocks = 1;
    expect(await library.collectAlone(createUnlockClient(person.named, person.keys), kept, async () => person.item.event)).toBeNull();
  });

  /** An order whose every part is paid, and that is closed now. */
  const paidAndShut = async (d: string) => {
    const person = await someone(d);
    const plan = await createUnlockClient(person.named, person.keys).quote(person.listing);
    for (const leg of plan.legs) paid.add(leg.invoice);
    service.closed.set(plan.order, { by: "seller", at });
    const parts = plan.legs.map((leg) => ({ hash: leg.hash, role: leg.role, to: "", sats: leg.sats, proof: "" }));
    return { person, order: { order: plan.order, key: "k".repeat(32), listing: person.item.coordinate, service: person.named.endpoint, title: "A book", via: SHOP, at, client: "", paid: parts } };
  };
  /** The refusal names an older order of the same thing, as BitUnlock may. */
  const older = "order_0123456789abcdef";
  const namesOlder = () => answering((path) => (path.endsWith("/unlock") ? { status: 409, body: { error: { code: "purchase_closed", closed: { orderId: older, by: "seller", at } } } } : null));

  it("lets an order with money in it go only once it is kept as closed, and never for another order that is", async () => {
    const { person, order } = await paidAndShut("shut-kept");
    const pressed = async (keep: (...args: any[]) => Promise<unknown>) => {
      const page = screen();
      const { openShop } = await theShop();
      const [done, dropOrder] = [vi.fn(), vi.fn(async () => {})];
      const keeps = vi.fn(keep);
      // The list is asked about before the press: here it says nothing yet, and the refusal is the first word of it.
      await openShop({
        worker: { ecash: {}, nip44Decrypt: person.keys.open, pay: { auth: person.keys.auth, keep: keeps, dropOrder, receipts: async () => ({ receipts: [] }), settings: async () => ({ orders: [order], limitSats: 0 }), profile: async () => ({ name: "Seller" }), listing: async () => ({ event: person.item.event, answered: 1 }) } },
        pubkey: person.keys.pubkey, request: { listing: person.item.coordinate, site: SHOP }, resize() {}, done
      });
      expect(page.shown(), page.element("shop-done").textContent).toEqual(["collect"]);
      await new Promise((wait) => setTimeout(wait, 1000));
      await page.element("shop-collect-yes").onclick();
      expect(page.element("shop-done").textContent).toMatch(/^You paid 200 sats toward this\. The seller cancelled this purchase/u);
      await vi.waitFor(() => expect(keeps).toHaveBeenCalled());
      await new Promise((wait) => setTimeout(wait, 50));
      return { dropOrder, heard: keeps.mock.calls.at(-1)![1] };
    };
    const holding = async (_receipts: unknown[], heard: unknown[]) => ({ receipts: [], heard });
    // Not kept, or kept without this one: it stays as it is.
    expect((await pressed(async () => { throw new Error("storage full"); })).dropOrder).not.toHaveBeenCalled();
    expect((await pressed(async () => ({ receipts: [] }))).dropOrder).not.toHaveBeenCalled();
    // Kept, with what was paid.
    const kept = await pressed(holding);
    expect(kept.heard).toMatchObject([{ order: order.order, paid: 200, closed: { by: "seller" } }]);
    expect(kept.dropOrder).toHaveBeenCalledWith(order.order);
    // Another one is named: that one is kept as closed, and with nothing paid here. This one stays.
    namesOlder();
    const other = await pressed(holding);
    expect(other.heard).toEqual([expect.objectContaining({ order: older })]);
    expect(other.heard[0]).not.toHaveProperty("paid");
    expect(other.dropOrder).not.toHaveBeenCalled();
  }, 30_000);

  it("does the same where the payment itself ends so, with what was paid before counted in", async () => {
    const pretend = await startMockUnlock({ invoice: (sats) => `lnbc${sats * 10}n1shut${"q".repeat(++n)}zz`, paid: () => false }, { sandbox: true });
    try {
      const { openShop } = await theShop();
      const paidRest = async (d: string, named: string, keeps: boolean) => {
        const person = await someone(d, pretend);
        const session = await openSandboxSession(person.named);
        const client = createUnlockClient(person.named, person.keys, { sandbox: session });
        const plan = await client.quote(person.listing);
        await client.settle(plan.legs[0]!.hash);
        const page = screen();
        document.documentElement.dataset.unlockService = pretend.named;
        Object.assign(window, { sessionStorage: { getItem: () => JSON.stringify(session), setItem() {} } });
        const keep = vi.fn(async (_receipts: unknown[], heard: any[]) => {
          if (!keeps) throw new Error("storage full");
          return { receipts: [], heard };
        });
        const dropOrder = vi.fn(async () => {});
        await openShop({
          worker: {
            nip44Decrypt: person.keys.open,
            pay: { auth: person.keys.auth, keep, keepOrder: async () => {}, notePaid: async () => {}, dropOrder, receipts: async () => ({ receipts: [] }), profile: async () => ({ name: "Seller" }), listing: async () => ({ event: person.item.event, answered: 1 }), settings: async () => ({ orders: [{ order: plan.order, key: "k".repeat(32), listing: person.item.coordinate, service: person.named.endpoint, title: "A book", via: SHOP, at, client: "" }], limitSats: 0 }) }
          },
          pubkey: person.keys.pubkey, request: { listing: person.item.coordinate, site: SHOP }, resize() {}, done() {}
        });
        expect(page.shown(), page.element("shop-done").textContent).toEqual(["confirm"]);
        answering((path) => (path.endsWith("/unlock") ? { status: 409, body: { error: { code: "purchase_closed", closed: { orderId: named || plan.order, by: "seller", at } } } } : null));
        await new Promise((wait) => setTimeout(wait, 1000));
        await page.element("shop-yes").onclick();
        await vi.waitFor(() => expect(page.element("shop-done").textContent).toMatch(/^You paid 200 sats toward this\. The seller cancelled/u), { timeout: 10_000 });
        await vi.waitFor(() => expect(keep).toHaveBeenCalled());
        await new Promise((wait) => setTimeout(wait, 50));
        vi.stubGlobal("fetch", real);
        return { dropOrder, order: plan.order, heard: keep.mock.calls.at(-1)![1] };
      };
      const kept = await paidRest("shut-paying-1", "", true);
      expect(kept.heard).toMatchObject([{ order: kept.order, paid: 200 }]);
      expect(kept.dropOrder).toHaveBeenCalledWith(kept.order);
      expect((await paidRest("shut-paying-2", "", false)).dropOrder).not.toHaveBeenCalled();
      const other = await paidRest("shut-paying-3", older, true);
      expect(other.heard).toEqual([expect.objectContaining({ order: older })]);
      expect(other.dropOrder).not.toHaveBeenCalled();
    } finally {
      await pretend.close();
    }
  }, 40_000);

  it("still stands under Purchases with its money where it couldn't be kept as closed, or another one is", async () => {
    for (const [d, keeps, names] of [["shut-list-1", false, false], ["shut-list-2", true, true], ["shut-list-3", true, false]] as const) {
      const { person, order } = await paidAndShut(d);
      const orders = [order];
      const state = { receipts: [] as unknown[], heard: [] as any[] };
      // The service's own list says nothing of it: the refusal does.
      answering((path) => (path === "/v1/access-entitlements" ? { body: { schemaVersion: 1, entitlements: [] } } : names && path.endsWith("/unlock") ? { status: 409, body: { error: { code: "purchase_closed", closed: { orderId: older, by: "seller", at } } } } : null));
      const seen = await (await purchases(person, state, orders, () => keeps))();
      vi.stubGlobal("fetch", real);
      if (keeps && !names) {
        expect(orders).toEqual([]);
        expect(seen.open()).toBe("");
        expect(seen.list()).toContain(`You paid 200 sats toward this. ${cancelled}`);
        expect(seen.list()).toContain(order.order);
        continue;
      }
      expect(orders, d).toEqual([order]);
      expect(seen.open(), d).toContain("Not finished.");
      if (names) expect(seen.list()).toContain(older);
      expect(seen.list()).not.toContain("You paid");
    }
  }, 30_000);
});
