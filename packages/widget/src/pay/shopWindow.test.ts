import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { NostrSigner } from "@bitlogin/core/account";
import { generatePrivateKey } from "@bitlogin/core/crypto";
import * as library from "../ecash/index.js";
import { startMockUnlock, type MockUnlock } from "./mockUnlock.js";
import { localService, readListing } from "./listing.js";
import { completePurchase, createUnlockClient, type BuyerKeys } from "./unlock.js";

const ASSETS = new URL("../../../demo/public/assets/", import.meta.url);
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
    if (!made.has(id)) made.set(id, { dataset: {}, hidden: false, textContent: "", append() {}, replaceChildren() {}, addEventListener() {} });
    return made.get(id);
  };
  const views = ["loading", "working", "done", "confirm", "held", "collect"].map((shop) => ({ dataset: { shop }, hidden: true }));
  vi.stubGlobal("location", { hostname: "localhost", origin: "http://localhost" });
  vi.stubGlobal("window", { addEventListener() {}, innerHeight: 800, innerWidth: 600 });
  vi.stubGlobal("document", {
    documentElement: { dataset: { unlockService: service.named } },
    addEventListener() {}, removeEventListener() {}, querySelectorAll: () => views, getElementById: element, createElement: () => element(`made ${made.size}`)
  });
  return { element, shown: () => views.filter((view) => !view.hidden).map((view) => view.dataset.shop) };
};

it("shows what the person has where its receipt can't be written down in this browser", async () => {
  const signer = new NostrSigner(generatePrivateKey());
  const keys: BuyerKeys = {
    pubkey: signer.getPublicKey(),
    async auth({ url, method, payload }) {
      const event = signer.signEvent({ kind: 27235, created_at: Math.floor(Date.now() / 1000), content: "", tags: [["u", url], ["method", method], ["bitunlock:nonce", crypto.randomUUID()], ...(payload ? [["payload", payload]] : [])] });
      return `Nostr ${Buffer.from(JSON.stringify(event)).toString("base64")}`;
    },
    open: async (from, sealed) => signer.nip44Decrypt(from, sealed)
  };
  const item = service.listing({ d: "a-book", priceSats: 200, title: "A book" });
  const named = localService(service.named)!;
  const listing = readListing(item.event, item.coordinate, [named])!;
  const client = createUnlockClient(named, keys);
  const bought = await completePurchase({ client, listing, plan: await client.quote(listing), wait: async () => {}, pay: async (leg) => (paid.add(leg.invoice), {}) });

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
  expect(done).toHaveBeenCalledWith({ receipt: bought.receipt.event }, expect.objectContaining({ said: "You already have this.", small: expect.stringMatching(/ Nothing was charged\.$/u) }));
  expect(page.shown()).not.toContain("confirm");
  expect(wallet).not.toHaveBeenCalled();
  expect(service.orders.size).toBe(1);
});
