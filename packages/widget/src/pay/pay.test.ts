import { whatBecame, type PaidPart, type PaymentEnd, type TriedPart } from "./paidPart.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NostrSigner } from "@bitlogin/core/account";
import { generatePrivateKey } from "@bitlogin/core/crypto";
import { cleanLightningAddress, cleanPayLimit, invoiceFromAddress, invoiceSats, lightningAddressOfProfile, overPayLimit, PAY_LIMIT, readWorld, tipNote } from "./lightning.js";
import { bestReceipt, cleanCoordinate, localService, nameOfListing, readListing, readReceipt, receiptGood, UNLOCK_SERVICES } from "./listing.js";
import { EcashError } from "../ecash/wallet.js";
import { cleanClosed, closedWords } from "./closed.js";
import { completePurchase, createUnlockClient, followPaid, holdToListing, newOrderKey, openSandboxSession, paidAndOver, PurchaseError, readPlan, unlockPaid, type BuyerKeys, type Plan } from "./unlock.js";
import { startMockUnlock, type MockUnlock } from "./mockUnlock.js";

/** The seller's wallet, and the buyer's: an invoice is paid when the buyer's side says so. */
const paid = new Set<string>();
let n = 0;
const wallet = {
  invoice: (sats: number) => `lnbc${sats * 10}n1mock${String(++n).replace(/1/gu, "q")}zz`,
  paid: (invoice: string) => paid.has(invoice)
};
let service: MockUnlock;
const local = { fetch: (url: string, init?: RequestInit) => fetch(url, init), local: true };

const buyerKeys = (signer: NostrSigner): BuyerKeys => ({
  pubkey: signer.getPublicKey(),
  async auth({ url, method, payload }) {
    const event = signer.signEvent({ kind: 27235, created_at: Math.floor(Date.now() / 1000), content: "", tags: [["u", url], ["method", method], ["bitunlock:nonce", crypto.randomUUID()], ...(payload ? [["payload", payload]] : [])] });
    return `Nostr ${Buffer.from(JSON.stringify(event)).toString("base64")}`;
  },
  async open(from, sealed) {
    return signer.nip44Decrypt(from, sealed);
  }
});

beforeAll(async () => {
  service = await startMockUnlock(wallet);
});
afterAll(() => service.close());

describe("a tip, and the limit on a payment with no receipt (docs/paying.md)", () => {
  it("reads how many sats an invoice asks for, and refuses what is not a whole number of them", () => {
    expect(invoiceSats("lnbc10n1pxyz")).toBe(1);
    expect(invoiceSats("lnbc2500u1pxyz")).toBe(250_000);
    expect(invoiceSats("lnbc1m1pxyz")).toBe(100_000);
    expect(invoiceSats("lnbc21pxyz")).toBe(200_000_000);
    expect(invoiceSats("lnbc10000p1pxyz")).toBe(1);
    expect(invoiceSats("lntb500n1pxyz")).toBe(50);
    expect(invoiceSats("lnbcrt500n1pxyz")).toBe(50);
    // No amount, a fraction of a sat, and nonsense.
    expect(invoiceSats("lnbc1pxyz")).toBeNull();
    expect(invoiceSats("lnbc1n1pxyz")).toBeNull();
    expect(invoiceSats("lnbc15p1pxyz")).toBeNull();
    expect(invoiceSats("lnbc0n1pxyz")).toBeNull();
    expect(invoiceSats("bitcoin")).toBeNull();
    expect(invoiceSats(5)).toBeNull();
  });

  it("takes a lightning address for one, and nothing else", () => {
    expect(cleanLightningAddress(" Alice@Example.com ")).toBe("alice@example.com");
    expect(cleanLightningAddress("a.b+c@pay.example.co.uk")).toBe("a.b+c@pay.example.co.uk");
    for (const bad of ["alice", "@example.com", "alice@", "alice@localhost", "alice@127.0.0.1:8080", "al ice@example.com", "alice@exa mple.com", "alice@example", "a@b@c.com/x", "alice@example.com/path", 7, null]) {
      expect(cleanLightningAddress(bad)).toBe("");
    }
    // A host on this machine only where BitLogin itself is a local copy.
    expect(cleanLightningAddress("alice@127.0.0.1:8080", { local: true })).toBe("alice@127.0.0.1:8080");
    expect(lightningAddressOfProfile(JSON.stringify({ name: "A", lud16: "A@Example.com" }))).toBe("a@example.com");
    expect(lightningAddressOfProfile(JSON.stringify({ name: "A" }))).toBe("");
    expect(lightningAddressOfProfile("not json")).toBe("");
  });

  it("asks an address for an invoice of exactly the amount, and pays no other", async () => {
    const { invoice, note: none } = await invoiceFromAddress(service.address("alice"), 21, local);
    expect(none).toBe("");
    expect(invoiceSats(invoice)).toBe(21);
    // An address that answers with a larger invoice is not paid.
    service.overcharge = 5;
    await expect(invoiceFromAddress(service.address("alice"), 21, local)).rejects.toMatchObject({ code: "wrong-invoice" });
    // Out of the range it takes, and no address at all.
    await expect(invoiceFromAddress(service.address("alice"), 1_000_000, local)).rejects.toMatchObject({ code: "refused-amount" });
    await expect(invoiceFromAddress("alice@127.0.0.1:1", 21, local)).rejects.toMatchObject({ code: "unreachable" });
    // The real address never asks a host on this machine.
    await expect(invoiceFromAddress(service.address("alice"), 21, { fetch: local.fetch })).rejects.toMatchObject({ code: "no-address" });
    await expect(invoiceFromAddress("alice@example.com", 0, local)).rejects.toMatchObject({ code: "no-address" });
  });

  it("reads a world's own word for its tip address and its publishers, from that world's address only", async () => {
    const key = "ab".repeat(32);
    const fetcher = async (url: string) => {
      expect(url).toBe("https://world.example/.well-known/nswp.json");
      return new Response(JSON.stringify({ tip: "World@Pay.example", share: key, publishers: { [key]: { worlds: ["w"] }, nonsense: {} } }));
    };
    expect(await readWorld("https://world.example", { fetch: fetcher })).toEqual({ tip: "world@pay.example", publishers: [key], share: key });
    expect((await readWorld("https://world.example", { fetch: async () => new Response(JSON.stringify({ share: "client" })) })).share).toBe("");
    expect(await readWorld("https://world.example/path", { fetch: fetcher })).toEqual({ tip: "", publishers: [], share: "" });
    expect(await readWorld("http://world.example", { fetch: fetcher })).toEqual({ tip: "", publishers: [], share: "" });
    expect(await readWorld("https://gone.example", { fetch: async () => new Response("no", { status: 404 }) })).toEqual({ tip: "", publishers: [], share: "" });
  });

  it("holds a payment with no receipt to a limit that is one of a few steps", () => {
    expect(PAY_LIMIT).toEqual({ default: 1000, steps: [1000, 10_000, 100_000, 0] });
    for (const step of PAY_LIMIT.steps) expect(cleanPayLimit(step)).toBe(step);
    for (const bad of [5000, -1, 1.5, "1000", null, undefined, 1_000_000]) expect(cleanPayLimit(bad)).toBe(1000);
    expect(overPayLimit(1000, 1000)).toBe(false);
    expect(overPayLimit(1001, 1000)).toBe(true);
    // 0 is "no limit".
    expect(overPayLimit(1_000_000, 0)).toBe(false);
  });

  it("sends a note with a tip only where the address takes one, and no longer than it takes", async () => {
    expect(tipNote("Ada", "https://gallery.example")).toBe("A tip from Ada, in gallery.example");
    expect(tipNote("", "https://gallery.example")).toBe("A tip, in gallery.example");
    expect(tipNote(`Ada${String.fromCodePoint(0x202e)}\n`, "nonsense")).toBe("A tip from Ada");
    const asked: string[] = [];
    const address = (commentAllowed?: number) => async (url: string) => {
      asked.push(url);
      if (url.includes("/.well-known/lnurlp/")) return new Response(JSON.stringify({ tag: "payRequest", callback: "https://pay.example/cb", minSendable: 1000, maxSendable: 10_000_000, ...(commentAllowed === undefined ? {} : { commentAllowed }) }));
      return new Response(JSON.stringify({ pr: "lnbc210n1mockzz" }));
    };
    const note = "A tip from Ada, in gallery.example";
    expect(await invoiceFromAddress("bob@pay.example", 21, { fetch: address(255), note })).toEqual({ invoice: "lnbc210n1mockzz", note });
    expect(new URL(asked.at(-1)!).searchParams.get("comment")).toBe(note);
    expect((await invoiceFromAddress("bob@pay.example", 21, { fetch: address(12), note })).note).toBe("A tip from A");
    // It takes none, or says nothing: none is sent, and the tip still goes.
    for (const allowed of [undefined, 0, 4]) {
      expect((await invoiceFromAddress("bob@pay.example", 21, { fetch: address(allowed), note })).note).toBe("");
      expect(new URL(asked.at(-1)!).searchParams.has("comment")).toBe(false);
    }
    expect((await invoiceFromAddress("bob@pay.example", 21, { fetch: address(255) })).note).toBe("");
  });
});

describe("a listing, and a receipt (docs/paying.md)", () => {
  it("pins the real service by its key", () => {
    expect(UNLOCK_SERVICES).toEqual([{ endpoint: "https://api.bitunlock.network", pubkey: "66be61cf5b8d286391f7b1a72ffa7c799ec2dc49eff0830c40df1cc964e6787d" }]);
    expect(localService(service.named)).toEqual({ endpoint: service.url, pubkey: service.pubkey });
    expect(localService(`https://evil.example|${service.pubkey}`)).toBeNull();
    expect(localService(`${service.url}/x|${service.pubkey}`)).toBeNull();
    expect(localService(service.url)).toBeNull();
  });

  it("reads a listing only if its seller signed it, for a service BitLogin knows", () => {
    const services = [localService(service.named)!];
    const made = service.listing({ d: "season-pass", priceSats: 500, title: `Season pass${String.fromCodePoint(0x202e)}`, tags: [["nswp:for", `37300:${"cd".repeat(32)}:foundry`], ["nswp:term", "86400"]] });
    expect(cleanCoordinate(made.coordinate)).toBe(made.coordinate);
    expect(readListing(made.event, made.coordinate, services)).toEqual({ coordinate: made.coordinate, seller: made.seller.getPublicKey(), title: "Season pass", priceSats: 500, service: services[0], for: `37300:${"cd".repeat(32)}:foundry`, termSeconds: 86400, nswp: true, shared: false, shares: [] });
    // Over 80 characters it is cut, and says so with dots; 80 stand as they are, and no character is cut in half.
    const titled = (d: string, title: string) => { const one = service.listing({ d, priceSats: 500, title }); return readListing(one.event, one.coordinate, services)!.title; };
    expect(titled("long", "a".repeat(81))).toBe(`${"a".repeat(79)}…`);
    expect(titled("just", "a".repeat(80))).toBe("a".repeat(80));
    expect(titled("emoji", "😀".repeat(90))).toBe(`${"😀".repeat(79)}…`);
    // A listing whose price is divided between several people says so, and is not sold while that isn't built.
    const split = service.listing({ d: "shared-thing", priceSats: 1000, tags: [["nswp:share", made.seller.getPublicKey(), "9000"], ["nswp:share", "client", "1000"]] });
    expect(readListing(split.event, split.coordinate, services)).toMatchObject({ shared: true, nswp: true });
    // What it is called, for something bought already: whoever sells it, and of no note but that listing as signed.
    expect(nameOfListing(made.event, made.coordinate)).toBe("Season pass");
    const inWords = made.seller.signEvent({ kind: 30078, created_at: 1_800_000_000, tags: [["d", "a-poem"], ["status", "withdrawn"]], content: JSON.stringify({ title: "A poem" }) });
    expect(nameOfListing(inWords, `30078:${made.seller.getPublicKey()}:a-poem`)).toBe("A poem");
    expect(nameOfListing({ ...inWords, content: JSON.stringify({ title: "Another" }) }, `30078:${made.seller.getPublicKey()}:a-poem`)).toBe("");
    expect(nameOfListing(made.event, `30078:${made.seller.getPublicKey()}:other`)).toBe("");
    expect(nameOfListing(null, made.coordinate)).toBe("");
    // Not for the real service's list, not under another coordinate, and not once a word is changed.
    expect(readListing(made.event, made.coordinate)).toBeNull();
    expect(readListing(made.event, `30078:${"ef".repeat(32)}:season-pass`, services)).toBeNull();
    expect(readListing(made.event, `30078:${made.seller.getPublicKey()}:other`, services)).toBeNull();
    expect(readListing({ ...made.event, tags: made.event.tags.map((t) => (t[0] === "price" ? ["price", "5", "SAT"] : t)) }, made.coordinate, services)).toBeNull();
    // Someone else's listing with the seller's name on it.
    const other = service.listing({ d: "season-pass", priceSats: 1 });
    expect(readListing(other.event, made.coordinate, services)).toBeNull();
    for (const bad of ["30078:xyz:a", "1:" + "ab".repeat(32) + ":a", "30078:" + "ab".repeat(32) + ":", "30078:" + "ab".repeat(32) + "::a", "30078:" + "ab".repeat(32) + ":a\nb", "30078:" + "ab".repeat(32) + ":" + "a".repeat(257), 5]) expect(cleanCoordinate(bad)).toBe("");
    // As BitUnlock takes a name: up to 256 characters, spaces and colons inside it.
    for (const good of ["a", "example:relay runner", "a".repeat(256)]) expect(cleanCoordinate(`30078:${"ab".repeat(32)}:${good}`)).toBe(`30078:${"ab".repeat(32)}:${good}`);
  });

  it("buys: a quote, each part paid once, the unlock, a receipt a world can check", async () => {
    const services = [localService(service.named)!];
    const buyer = new NostrSigner(generatePrivateKey());
    const made = service.listing({ d: "key-to-the-vault", priceSats: 300, delivers: "open sesame" });
    const listing = readListing(made.event, made.coordinate, services)!;
    const client = createUnlockClient(services[0]!, buyerKeys(buyer));
    expect(await client.policy()).toEqual({ relays: [], sandbox: false, fee: { bps: 100, min: 1, max: 5000 } });
    expect(await client.resume(listing)).toBeNull();
    const plan = await client.quote(listing);
    expect(plan.totalSats).toBe(300);
    expect(plan.legs.map((leg) => [leg.role, leg.sats, leg.status])).toEqual([["seller", 297, "pending"], ["service", 3, "pending"]]);

    const payments: string[] = [];
    const steps: string[] = [];
    const done = await completePurchase({
      client,
      listing,
      plan,
      wait: async () => {},
      progress: (step) => steps.push("paying" in step ? `pay ${step.paying.role}` : "unlock"),
      pay: async (leg) => {
        payments.push(leg.invoice);
        paid.add(leg.invoice);
        return { preimage: null };
      }
    });
    // The smallest part first, and the seller's last: a payment that stops half way strands the least.
    expect(payments).toEqual([plan.legs[1]!.invoice, plan.legs[0]!.invoice]);
    expect(steps).toEqual(["pay service", "pay seller", "unlock"]);
    expect(done.delivery).toBe("open sesame");
    expect(done.receipt).toMatchObject({ listing: made.coordinate, buyer: buyer.getPublicKey(), seller: made.seller.getPublicKey(), order: plan.order, expiresAt: 0, service: service.pubkey });
    // What a world checks: the service's signature, the listing, the buyer, that it hasn't run out.
    expect(readReceipt(done.receipt.event, services)).toEqual(done.receipt);
    expect(readReceipt(done.receipt.event)).toBeNull();
    const now = Date.now() / 1000;
    expect(receiptGood(done.receipt, { buyer: buyer.getPublicKey(), listing: made.coordinate, now })).toBe(true);
    expect(receiptGood(done.receipt, { buyer: "ab".repeat(32), listing: made.coordinate, now })).toBe(false);
    expect(receiptGood(done.receipt, { buyer: buyer.getPublicKey(), listing: `30078:${made.seller.getPublicKey()}:other`, now })).toBe(false);
    expect(readReceipt({ ...done.receipt.event, content: done.receipt.event.content.replace(buyer.getPublicKey(), "ab".repeat(32)) }, services)).toBeNull();
    // The service holds it too, and says whether it was taken back.
    expect((await client.receipts()).map((r) => [r.receipt.order, r.status])).toEqual([[plan.order, "active"]]);
    service.revoked.add(plan.order);
    expect((await client.receipts())[0]!.status).toBe("revoked");
    // Every request carried a fresh note for exactly that request, signed by the buyer.
    expect(service.auths.every((event) => event.pubkey === buyer.getPublicKey() && event.kind === 27235)).toBe(true);
  });

  it("takes up an order begun elsewhere, and never makes a second one because a question failed", async () => {
    const services = [localService(service.named)!];
    const buyer = new NostrSigner(generatePrivateKey());
    const made = service.listing({ d: "begun-elsewhere", priceSats: 100 });
    const listing = readListing(made.event, made.coordinate, services)!;
    // Which calls fail, and how: a network that drops, or the service answering with an error.
    let broken: RegExp | null = null;
    let withError = false;
    const asked: string[] = [];
    const client = createUnlockClient(services[0]!, buyerKeys(buyer), {
      fetch: async (url, init) => {
        asked.push(`${init?.method} ${new URL(url).pathname}`);
        if (broken?.test(url)) {
          if (withError) return new Response(JSON.stringify({ error: { code: "storage_unavailable" } }), { status: 503 });
          throw new TypeError("network");
        }
        return fetch(url, init);
      }
    });
    // Another client's order, unpaid: left alone.
    const plan = await client.quote(listing);
    expect(await client.resume(listing)).toBeNull();
    // Its fee is paid from another wallet, and nobody has told the service yet: found without its id, and counted.
    paid.add(plan.legs.find((leg) => leg.role === "service")!.invoice);
    const found = await client.resume(listing);
    expect(found?.order).toBe(plan.order);
    expect(found?.legs.map((leg) => [leg.role, leg.status])).toEqual([["seller", "pending"], ["service", "settled"]]);
    // A question that fails is never "there is none", with its id or without, dropped or refused.
    for (const mode of [false, true]) {
      withError = mode;
      broken = /access-entitlements/u;
      await expect(client.resume(listing)).rejects.toMatchObject({ code: "service", message: expect.stringContaining("couldn't be checked") });
      broken = /\/v1\/orders\//u;
      await expect(client.resume(listing)).rejects.toMatchObject({ code: "service" });
      await expect(client.resume(listing, plan.order)).rejects.toMatchObject({ code: "service", message: expect.stringContaining("couldn't be checked") });
    }
    // The buyer's receipts are asked for the same way: a failure is never an empty list, which would sell it again.
    broken = /access-entitlements/u;
    await expect(client.receipts()).rejects.toMatchObject({ code: "service", message: expect.stringContaining("couldn't be checked") });
    // The words say that what was paid still counts, and what to do next.
    broken = /access-entitlements/u;
    await expect(client.resume(listing)).rejects.toThrow(/anything you paid before still counts\. Try again in a minute\./u);
    // The next question works: the same order, whose unpaid part ran out meanwhile and has a new invoice.
    broken = null;
    service.expire(plan.order);
    const renewed = (await client.resume(listing))!;
    expect(renewed.order).toBe(plan.order);
    expect(renewed.legs.map((leg) => [leg.role, leg.status])).toEqual([["seller", "pending"], ["service", "settled"]]);
    expect(renewed.legs[0]!.invoice).not.toBe(plan.legs[0]!.invoice);
    // Finished here: the seller's part only, on the same order.
    const payments: string[] = [];
    asked.length = 0;
    const done = await completePurchase({ client, listing, plan: renewed, wait: async () => {}, pay: async (leg) => (payments.push(leg.role), paid.add(leg.invoice), {}) });
    expect(payments).toEqual(["seller"]);
    expect(done.receipt.order).toBe(plan.order);
    expect(asked).not.toContain("POST /v1/quotes");
    // Paid, and the receipt can't be fetched: said as a missing receipt, never as "nothing was paid".
    service.omitReceipt = true;
    broken = /access-entitlements/u;
    await expect(client.unlock(listing, plan.order)).rejects.toMatchObject({ code: "receipt", message: expect.not.stringContaining("Nothing was paid") });
    broken = null;
    // Finished: nothing is left to take up.
    expect(await client.resume(listing)).toBeNull();
    // A service that doesn't say whether one is open is not one that says there is none.
    const silent = createUnlockClient(services[0]!, buyerKeys(buyer), { fetch: async () => new Response(JSON.stringify({ schemaVersion: 1, entitlements: [] })) });
    await expect(silent.resume(listing)).rejects.toMatchObject({ code: "service" });
    // A state BitLogin doesn't know is not knowing, for the order the service names and for the one kept. A kept one
    // that is over, in any of the three ways, is none.
    const saying = (state: string) => createUnlockClient(services[0]!, buyerKeys(buyer), { fetch: async (url) => {
      const order = { orderId: plan.order, productCoordinate: made.coordinate, buyerPubkey: buyer.getPublicKey(), state };
      return new Response(JSON.stringify(url.includes("access-entitlements") ? { schemaVersion: 1, entitlements: [], openOrder: order } : order));
    } });
    await expect(saying("on_hold").resume(listing)).rejects.toMatchObject({ code: "service", message: expect.stringContaining("couldn't be checked") });
    await expect(saying("on_hold").resume(listing, plan.order)).rejects.toMatchObject({ code: "service", message: expect.stringContaining("couldn't be checked") });
    for (const state of ["fulfilled", "cancelled", "revoked"]) expect(await saying(state).resume(listing, plan.order)).toBeNull();
    // An unpaid one that ran out, and then the price changed: no bar to buying at the new price.
    const old = service.listing({ d: "price-changed", priceSats: 100, seller: made.seller });
    const stale = await client.quote(readListing(old.event, old.coordinate, services)!);
    service.expire(stale.order);
    const now = readListing(service.listing({ d: "price-changed", priceSats: 200, seller: made.seller }).event, old.coordinate, services)!;
    expect(await client.resume(now)).toBeNull();
  });

  it("an order of theirs that cost more than today: paid in full it is unlocked, part paid it is never called unpaid", async () => {
    const services = [localService(service.named)!];
    const made = service.listing({ d: "was-dearer", priceSats: 300 });
    const keys = buyerKeys(new NostrSigner(generatePrivateKey()));
    const dear = readListing(made.event, made.coordinate, services)!;
    const plan = await createUnlockClient(services[0]!, keys).quote(dear);
    const now = readListing(service.listing({ d: "was-dearer", priceSats: 200, seller: made.seller }).event, made.coordinate, services)!;
    // The service hands a buyer their own open order back where they ask for a quote.
    const back = createUnlockClient(services[0]!, keys, {
      fetch: async (url, init) => {
        if (!url.endsWith("/v1/quotes")) return fetch(url, init);
        const auth = await keys.auth({ url: `${services[0]!.endpoint}/v1/orders/${plan.order}`, method: "GET" });
        const order = (await (await fetch(`${services[0]!.endpoint}/v1/orders/${plan.order}`, { headers: { authorization: auth } })).json()) as { paymentPlan: unknown };
        return new Response(JSON.stringify(order.paymentPlan), { status: 200 });
      }
    });
    await expect(back.quote(now)).rejects.toMatchObject({ code: "plan", message: expect.stringContaining("Nothing was spent.") });
    paid.add(plan.legs[0]!.invoice);
    await createUnlockClient(services[0]!, keys).refresh(dear, plan.order);
    const unsure = { code: "plan", message: expect.stringMatching(/couldn't be checked\. Nothing was paid just now, .* Look under Purchases\.$/u) };
    // What was agreed then, and it says so: the rest is paid only where that is said first.
    for (const part of [await back.quote(now), await back.resume(now)]) {
      expect(part).toMatchObject({ order: plan.order, totalSats: 300, agreed: true });
      expect(part!.legs.map((leg) => leg.status)).toEqual(["settled", "pending"]);
    }
    // At today's price there is nothing to say.
    expect((await back.quote(dear)).agreed).toBeUndefined();
    const wrong = createUnlockClient(services[0]!, buyerKeys(new NostrSigner(generatePrivateKey())), { fetch: async () => new Response(JSON.stringify({ legs: [{ status: "settled" }, { status: "pending" }] }), { status: 200 }) });
    await expect(wrong.quote(now)).rejects.toMatchObject(unsure);
    paid.add(plan.legs[1]!.invoice);
    await createUnlockClient(services[0]!, keys).refresh(dear, plan.order);
    const whole = await back.quote(now);
    expect([whole.order, whole.totalSats, whole.legs.every((leg) => leg.status === "settled")]).toEqual([plan.order, 300, true]);
    expect(() => holdToListing(whole, now)).not.toThrow();
    const pay = async () => { throw new Error("nothing is paid any more"); };
    expect((await completePurchase({ client: back, listing: now, plan: whole, pay })).receipt.order).toBe(plan.order);
    // Not what the seller wrote, with a part of it paid: held to the listing, that is said the same way.
    const other = { ...plan, legs: plan.legs.map((leg, at) => ({ ...leg, role: "other" as const, status: at ? ("pending" as const) : ("settled" as const) })) };
    expect(() => holdToListing(other, dear)).toThrow(/Look under Purchases\.$/u);
  });

  it("paused by the shop or the service, and a rest nobody can be asked for: each is said for what it is", async () => {
    const services = [localService(service.named)!];
    const made = service.listing({ d: "paused", priceSats: 200 });
    const listing = readListing(made.event, made.coordinate, services)!;
    const keys = buyerKeys(new NostrSigner(generatePrivateKey()));
    const plain = createUnlockClient(services[0]!, keys);
    const refusing = (path: string, code: string) => createUnlockClient(services[0]!, keys, { fetch: (url, init) => (url.endsWith(path) ? Promise.resolve(new Response(JSON.stringify({ error: { code } }), { status: 409 })) : fetch(url, init)) });
    await expect(refusing("/v1/quotes", "sales_paused").quote(listing)).rejects.toMatchObject({ code: "sold", message: "This item can't be made right now, so it isn't on sale. Nothing was charged. Please try again later." });
    await expect(refusing("/v1/quotes", "service_suspended").quote(listing)).rejects.toMatchObject({ code: "sold", message: "Buying is paused right now. Nothing was charged. Try again later." });
    const plan = await plain.quote(listing);
    // Begun before: what may have been paid is never said to be nothing.
    for (const code of ["sales_paused", "service_suspended"]) {
      await expect(refusing("/refresh", code).resume(listing, plan.order), code).rejects.toMatchObject({ code: "sold", serviceCode: code, message: expect.stringMatching(/already paid, it still counts: don't pay again\./u) });
    }
    paid.add(plan.legs[0]!.invoice);
    await plain.refresh(listing, plan.order);
    const rest = { code: "amount", order: plan.order, serviceCode: "rest_unpayable", message: expect.stringMatching(/What you paid still counts\. Try again later\. If it stays like this, give the shop your order number: order_/u) };
    await expect(refusing("/refresh", "rest_unpayable").resume(listing, plan.order)).rejects.toMatchObject(rest);
    await expect(refusing("/refresh", "rest_unpayable").resume(listing)).rejects.toMatchObject(rest);
    // They have it from another order: with money on this one too, or with none.
    await expect(refusing("/refresh", "paid_twice").resume(listing, plan.order)).rejects.toMatchObject({ code: "amount", order: plan.order, message: expect.stringContaining("You paid for this twice. It's yours, and it's listed under Purchases. The shop has been told. Don't pay again.") });
    await expect(refusing("/refresh", "already_owned").resume(listing, plan.order)).rejects.toMatchObject({ code: "sold", serviceCode: "already_owned", message: expect.stringContaining("Nothing was paid on this one.") });
    // Money of another amount on an order begun before, said at a new quote: the order the service names, and none is made up.
    await expect(refusing("/v1/quotes", "payment_amount_differs").quote(listing)).rejects.toMatchObject({ code: "amount", order: "", message: expect.stringMatching(/Don't pay again\.$/u) });
    const naming = (orderId: unknown) => createUnlockClient(services[0]!, keys, { fetch: async () => new Response(JSON.stringify({ error: { code: "payment_amount_differs", orderId } }), { status: 409 }) });
    await expect(naming(plan.order).quote(listing)).rejects.toMatchObject({ code: "amount", order: plan.order, message: expect.stringContaining(`Your order number: ${plan.order}`) });
    for (const odd of ["<b>order</b>", 7, null]) await expect(naming(odd).quote(listing)).rejects.toMatchObject({ code: "amount", order: "" });
    // Part paid, and paused: the plan says so, and only then.
    const saying = createUnlockClient(services[0]!, keys, { fetch: async (url, init) => {
      const answer = await fetch(url, init);
      return url.endsWith("/refresh") ? new Response(JSON.stringify({ ...((await answer.json()) as object), salesPaused: true }), { status: answer.status }) : answer;
    } });
    expect(await saying.resume(listing, plan.order)).toMatchObject({ order: plan.order, paused: true });
    expect((await plain.resume(listing, plan.order))!.paused).toBeUndefined();
  });

  it("every part went and isn't counted yet: that is what is said, and the order is kept", async () => {
    const services = [localService(service.named)!];
    const made = service.listing({ d: "all-went", priceSats: 200 });
    const listing = readListing(made.event, made.coordinate, services)!;
    const client = createUnlockClient(services[0]!, buyerKeys(new NostrSigner(generatePrivateKey())));
    const plan = await client.quote(listing);
    let calls = 0;
    // The first is counted. The second went, and never arrives.
    const stopped = completePurchase({ client, listing, plan, wait: async () => {}, tries: 2, pay: async (leg) => (++calls === 1 && paid.add(leg.invoice), {}) });
    await expect(stopped).rejects.toMatchObject({ name: "PurchaseError", code: "unclear", message: expect.stringMatching(/^This was paid, .*hasn't counted it yet\. Don't pay for it again now\./u) });
    expect(calls).toBe(plan.legs.length);
  });

  it("offers nothing to pay from an order whose check failed: its invoice may have been replaced already", async () => {
    const services = [localService(service.named)!];
    const buyer = new NostrSigner(generatePrivateKey());
    const made = service.listing({ d: "check-fails", priceSats: 200 });
    const listing = readListing(made.event, made.coordinate, services)!;
    let failing = false;
    const client = createUnlockClient(services[0]!, buyerKeys(buyer), {
      fetch: async (url, init) => {
        const answer = await fetch(url, init);
        // The service did the work, a new invoice included, and its answer was lost or refused at the last step.
        return failing && url.endsWith("/refresh") ? new Response(JSON.stringify({ error: { code: "storage_unavailable" } }), { status: 503 }) : answer;
      }
    });
    const plan = await client.quote(listing);
    service.expire(plan.order);
    failing = true;
    await expect(client.resume(listing, plan.order)).rejects.toMatchObject({ code: "service", message: expect.stringContaining("couldn't be checked") });
    const now = service.orders.get(plan.order)!.legs.map((leg) => leg.paymentRequest);
    expect(now).not.toEqual(plan.legs.map((leg) => leg.invoice));
    // Everything counted as paid already: nothing is left to pay, so it goes on to be unlocked, check or no check.
    failing = false;
    for (const invoice of now) paid.add(invoice);
    await client.refresh(listing, plan.order);
    failing = true;
    const whole = (await client.resume(listing, plan.order))!;
    expect(whole.legs.every((leg) => leg.status === "settled")).toBe(true);
    const done = await completePurchase({ client, listing, plan: whole, wait: async () => {}, pay: async () => { throw new Error("nothing is owed"); } });
    expect(done.receipt.order).toBe(plan.order);
  });

  it("never offers a part it knows was paid again, whatever invoice it has now, and sends its proof with each check", async () => {
    const services = [localService(service.named)!];
    const buyer = new NostrSigner(generatePrivateKey());
    const made = service.listing({ d: "paid-not-counted", priceSats: 200 });
    const listing = readListing(made.event, made.coordinate, services)!;
    const sent: string[][] = [];
    const client = createUnlockClient(services[0]!, buyerKeys(buyer), {
      fetch: async (url, init) => {
        if (url.endsWith("/refresh")) sent.push((JSON.parse(String(init?.body)) as { preimages?: string[] }).preimages ?? []);
        return fetch(url, init);
      }
    });
    const plan = await client.quote(listing);
    const proof = "5a".repeat(32);
    const noted: PaidPart[] = [];
    // The wallet pays the first part, and the service doesn't count it.
    await expect(completePurchase({ client, listing, plan, wait: async () => {}, tries: 2, notePaid: async (part) => noted.push(part), pay: async () => ({ preimage: proof }) })).rejects.toMatchObject({ name: "PartPaidError" });
    const fee = plan.legs.find((leg) => leg.role === "service")!;
    expect(noted).toEqual([{ hash: fee.hash, role: "service", to: "", sats: fee.sats, proof }]);
    // Asked for again, on the same invoice and on one that took its place: nothing is offered, and the proof goes along.
    for (const replaced of [false, true]) {
      if (replaced) service.expire(plan.order);
      sent.length = 0;
      await expect(client.resume(listing, plan.order, { paid: noted, open: [] })).rejects.toMatchObject({ code: "uncounted", sats: fee.sats, message: expect.stringContaining(`already paid ${fee.sats} sats of this`) });
      expect(sent).toEqual([[proof]]);
    }
    const now = service.orders.get(plan.order)!.legs.find((leg) => leg.role === "bitunlock")!;
    expect(now.paymentRequest).not.toBe(fee.invoice);
    // Without what was noted, the new invoice would have been offered: that is what this is for.
    expect((await client.resume(listing, plan.order))!.legs.find((leg) => leg.role === "service")!.status).toBe("pending");
    // Counted at last: the rest is paid, once, and nothing else.
    paid.add(now.paymentRequest);
    const later = (await client.resume(listing, plan.order, { paid: noted, open: [] }))!;
    const payments: string[] = [];
    sent.length = 0;
    await completePurchase({ client, listing, plan: later, paid: noted, wait: async () => {}, pay: async (leg) => (payments.push(leg.role), paid.add(leg.invoice), {}) });
    expect(payments).toEqual(["seller"]);
    expect(sent[0]).toEqual([proof]);
  });

  it("with a payment nobody knows the end of, reads the order and never has it refreshed", async () => {
    const services = [localService(service.named)!];
    const buyer = new NostrSigner(generatePrivateKey());
    const made = service.listing({ d: "end-unknown", priceSats: 200 });
    const listing = readListing(made.event, made.coordinate, services)!;
    const client = createUnlockClient(services[0]!, buyerKeys(buyer));
    const plan = await client.quote(listing);
    const fee = plan.legs.find((leg) => leg.role === "service")!;
    const tried: TriedPart = { hash: fee.hash, role: "service", to: "", sats: fee.sats, mint: "https://mint.example", quote: "q1" };
    const invoices = () => service.orders.get(plan.order)!.legs.map((leg) => leg.paymentRequest);
    const before = invoices();
    service.expire(plan.order);
    const noted: PaidPart[] = [];
    const become = (end: PaymentEnd | Error) => whatBecame({ tried: [tried] }, { ask: async () => { if (end instanceof Error) throw end; return end; }, notePaid: async (part) => noted.push(part) });
    for (const [end, words] of [[{ state: "pending" }, "still sending a payment of"], [{ state: "unknown" }, "couldn't say whether a payment of"], [new Error("down"), "couldn't say whether a payment of"]] as const) {
      const asked = service.requests.length;
      await expect(client.resume(listing, plan.order, await become(end))).rejects.toMatchObject({ code: "uncounted", sats: fee.sats, message: expect.stringContaining(words) });
      expect(service.requests.slice(asked).some((r) => r.endsWith("/refresh"))).toBe(false);
      expect(invoices()).toEqual(before);
    }
    // Known to have been paid: noted, with its proof. Known not to have been: as good as never tried.
    expect(await become({ state: "paid", proof: "7c".repeat(32) })).toEqual({ paid: [{ hash: fee.hash, role: "service", to: "", sats: fee.sats, proof: "7c".repeat(32) }], open: [] });
    expect(noted).toHaveLength(1);
    const free = await become({ state: "unpaid" });
    expect(free).toEqual({ paid: [], open: [] });
    expect((await client.resume(listing, plan.order, free))!.legs.every((leg) => leg.status === "pending")).toBe(true);
    expect(invoices()).not.toEqual(before);
    // "Not paid" within the first minute isn't the end of it: a request cut off may still be on its way to the mint.
    const early = (now: number) => whatBecame({ tried: [{ ...tried, at: 1_800_000_000 }] }, { ask: async () => ({ state: "unpaid" }), notePaid: async () => {}, now });
    for (const now of [1_800_000_000, 1_800_000_059, 1_799_999_990]) expect((await early(now)).open).toMatchObject([{ pending: false }]);
    expect(await early(1_800_000_060)).toEqual({ paid: [], open: [] });
    // A part known to be paid isn't asked about again.
    expect(await whatBecame({ paid: noted, tried: [tried] }, { ask: async () => { throw new Error("asked"); }, notePaid: async () => {} })).toEqual({ paid: noted, open: [] });
  });

  it("notes a part as paid whenever the wallet knows: after the wait was over, and where the wallet's own copy couldn't be written", async () => {
    const services = [localService(service.named)!];
    const buyer = new NostrSigner(generatePrivateKey());
    const made = service.listing({ d: "noted-late", priceSats: 200 });
    const listing = readListing(made.event, made.coordinate, services)!;
    const client = createUnlockClient(services[0]!, buyerKeys(buyer));
    const plan = await client.quote(listing);
    const noted: PaidPart[] = [];
    let answer = (_: { preimage: string }) => {};
    const buy = (pay: () => Promise<{ preimage?: string }>) => completePurchase({ client, listing, plan, wait: async () => {}, payWaitMs: 20, notePaid: async (part) => noted.push(part), pay });
    await expect(buy(() => new Promise((done) => (answer = done)))).rejects.toMatchObject({ code: "unclear" });
    expect(noted).toEqual([]);
    answer({ preimage: "6b".repeat(32) });
    await expect.poll(() => noted.map((part) => part.proof)).toEqual(["6b".repeat(32)]);
    await expect(buy(async () => { throw new EcashError("unsaved", "it was paid"); })).rejects.toMatchObject({ code: "unclear" });
    expect(noted.map((part) => part.proof)).toEqual(["6b".repeat(32), ""]);
    // Told how it ended, once the wait was over: paid, or not. Where it still isn't known, nothing is said.
    const ended: boolean[] = [];
    const slow = async (end: (done: (_: { preimage?: string }) => void, fail: (_: Error) => void) => void) => {
      let settle = () => {};
      await expect(completePurchase({ client, listing, plan, wait: async () => {}, payWaitMs: 20, late: (went) => ended.push(went), pay: () => new Promise((done, fail) => (settle = () => end(done, fail))) })).rejects.toMatchObject({ code: "unclear" });
      settle();
      await new Promise((done) => setTimeout(done, 20));
    };
    await slow((done) => done({}));
    await slow((_, fail) => fail(new EcashError("not-enough", "never asked")));
    await slow((_, fail) => fail(new EcashError("mint", "no answer")));
    expect(ended).toEqual([true, false]);
    noted.length = 2;
    // Not known to be paid isn't noted as paid.
    await expect(buy(async () => { throw new EcashError("mint", "no answer"); })).rejects.toMatchObject({ code: "unclear" });
    expect(noted).toHaveLength(2);
  });

  it("follows a payment that was known late, until it is bought, or a part was never sent, and pays nothing", async () => {
    const services = [localService(service.named)!];
    const made = service.listing({ d: "followed", priceSats: 500 });
    const listing = readListing(made.event, made.coordinate, services)!;
    const client = createUnlockClient(services[0]!, buyerKeys(new NostrSigner(generatePrivateKey())));
    const plan = await client.quote(listing);
    const [first, last] = [plan.legs.find((leg) => leg.role === "service")!, plan.legs.find((leg) => leg.role === "seller")!];
    const follow = (sent: string[], wait: () => Promise<void> = async () => {}, still = () => true) => followPaid({ client, listing, order: plan.order, proofs: [], sent: new Set(sent), still, wait, tries: 3 });
    // Sent, and not counted yet: nothing is said.
    expect(await follow([first.hash])).toBeNull();
    // Counted at the second look, and the other part was never sent.
    expect(await follow([first.hash], async () => void paid.add(first.invoice))).toEqual({ counted: first.sats });
    // Nobody is there to see it any more: nothing is asked.
    paid.add(last.invoice);
    expect(await follow([first.hash, last.hash], undefined, () => false)).toBeNull();
    expect(await follow([first.hash, last.hash])).toMatchObject({ bought: { receipt: { order: plan.order } } });
  });

  it("stops asking where the answer won't change, waits a minute where it asked too often, and says first what was paid", async () => {
    const services = [localService(service.named)!];
    const made = service.listing({ d: "followed-over", priceSats: 500 });
    const listing = readListing(made.event, made.coordinate, services)!;
    const keys = buyerKeys(new NostrSigner(generatePrivateKey()));
    const plan = await createUnlockClient(services[0]!, keys).quote(listing);
    /** The service refuses with these, one after another, and then answers as it does. */
    const followed = async (...codes: string[]) => {
      let asked = 0;
      const told: (number | "resting")[] = [];
      const client = createUnlockClient(services[0]!, keys, {
        fetch: (url, init) => {
          const code = url.endsWith("/refresh") ? codes[asked++] : undefined;
          return code ? Promise.resolve(new Response(JSON.stringify({ error: { code } }), { status: code === "rate_limited" ? 429 : 409 })) : fetch(url, init);
        }
      });
      const end = await followPaid({ client, listing, order: plan.order, proofs: [], sent: new Set([plan.legs[0]!.hash]), still: () => true, resting: () => told.push("resting"), wait: async (ms) => void told.push(ms), tries: 4 });
      return { end, asked, told };
    };
    for (const [code, says] of [
      ["payment_amount_differs", /^A payment for this came in, .* Don't pay again\. Your order number: order_/u],
      ["rest_unpayable", /^You've paid part of this, .* What you paid still counts\./u],
      ["paid_twice", /^You paid for this twice\. It's yours, .* Don't pay again\. To ask about the second payment, give the shop your order number: order_/u],
      ["already_owned", /^You paid 5 sats for this, and you already have it from another order\. .* Don't pay again\. .* order number: order_/u],
      ["product_revoked", /^5 sats of this was paid, and then its seller withdrew it/u]
    ] as const) {
      const { end, asked, told } = await followed(code, code, code, code);
      expect({ asked, told }, code).toEqual({ asked: 1, told: [] });
      const words = paidAndOver((end as { over: unknown }).over, 5, plan.order);
      expect(words, code).toMatch(says);
      expect(words, code).not.toMatch(/Nothing was (?:paid|charged|spent)/u);
    }
    // Asked too often: a minute each time, said before it is waited for. Anything else is asked again as before.
    paid.add(plan.legs[0]!.invoice);
    expect(await followed("rate_limited", "busy", "rate_limited")).toEqual({ end: { counted: plan.legs[0]!.sats }, asked: 4, told: ["resting", 60_000, 5000, "resting", 60_000] });
    // Not over for good: these may still change.
    for (const code of ["busy", "rate_limited", "sales_paused", "service_suspended"]) expect((await followed(code, code, code, code)).end, code).toBeNull();
  });

  describe("a purchase that can't be opened any more", () => {
    const at = 1_790_000_000;
    const day = new Date(at * 1000).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
    const order = "order_a1b2c3d4e5f6";
    const seller = `The seller cancelled this purchase on ${day} and says your money was returned. It can't be opened here any more.`;
    const begun = async (d: string) => {
      const services = [localService(service.named)!];
      const made = service.listing({ d, priceSats: 500 });
      const listing = readListing(made.event, made.coordinate, services)!;
      const keys = buyerKeys(new NostrSigner(generatePrivateKey()));
      const plain = createUnlockClient(services[0]!, keys);
      const plan = await plain.quote(listing);
      const refusing = (path: string, error: object, status = 409) => createUnlockClient(services[0]!, keys, { fetch: (url, init) => (url.endsWith(path) ? Promise.resolve(new Response(JSON.stringify({ error }), { status })) : fetch(url, init)) });
      return { services, keys, listing, plain, plan, refusing };
    };

    it("is read of what a service says, and what can't be read of it is left out", () => {
      const closed = { orderId: order, by: "seller", at };
      expect(closedWords(cleanClosed(closed)!)).toBe(seller);
      const ours = cleanClosed({ ...closed, by: "bitunlock", reason: " Sold  twice.\n<b>See\u202e</b> ", askUs: "ab".repeat(32) })!;
      expect(closedWords(ours)).toBe(`BitUnlock took this purchase back on ${day}. Why: Sold twice. <b>See</b> It can't be opened here any more.`);
      expect(ours.askUs).toBe("ab".repeat(32));
      expect(Array.from(cleanClosed({ ...closed, by: "bitunlock", reason: "x".repeat(900) })!.reason).length).toBeLessThanOrEqual(200);
      // A seller's own words are never passed on, and an account that isn't one isn't named.
      expect(cleanClosed({ ...closed, reason: "their note", askUs: "npub1x" })).toEqual({ order, by: "seller", at, reason: "", askUs: "" });
      expect(closedWords(cleanClosed({ ...closed, at: "soon" })!)).toBe("The seller cancelled this purchase and says your money was returned. It can't be opened here any more.");
      expect(closedWords(cleanClosed({ ...closed, by: "somebody" })!)).toBe("This purchase was closed and can't be opened any more.");
      for (const none of [null, undefined, false, "closed", []]) expect(cleanClosed(none)).toBeNull();
    });

    it("is said at every place the service says it, whatever the refusal is called, and never as something to try again", async () => {
      const { listing, plan, refusing } = await begun("closed");
      const closed = { orderId: order, by: "seller", at };
      const said = { name: "PurchaseError", code: "closed", message: seller, order };
      for (const code of ["purchase_closed", "already_owned"]) {
        await expect(refusing("/v1/quotes", { code, closed }).quote(listing), code).rejects.toMatchObject(said);
        await expect(refusing("/refresh", { code, closed }).refresh(listing, plan.order), code).rejects.toMatchObject(said);
        await expect(refusing("/refresh", { code, closed }).resume(listing, plan.order), code).rejects.toMatchObject(said);
        await expect(refusing("/refresh", { code, closed }).goOn(listing, plan.order), code).rejects.toMatchObject(said);
        await expect(unlockPaid(refusing("/unlock", { code, closed }), listing.coordinate, plan.order), code).rejects.toMatchObject(said);
      }
      // Not said to be closed: as before.
      await expect(refusing("/refresh", { code: "already_owned" }).refresh(listing, plan.order)).rejects.toMatchObject({ code: "sold", serviceCode: "already_owned" });
      await expect(unlockPaid(refusing("/unlock", { code: "purchase_closed" }), listing.coordinate, plan.order)).rejects.toMatchObject({ code: "receipt" });
      // Money went on this order: that first.
      const error = await refusing("/refresh", { code: "purchase_closed", closed }).refresh(listing, plan.order).catch((err: unknown) => err);
      expect(paidAndOver(error, 5, plan.order)).toBe(`You paid 5 sats toward this. ${seller} Don't pay again. To ask about the 5 sats, give the shop your order number: ${plan.order}`);
    });

    it("is heard in the whole list, also where no receipt is given, and \"revoked\" alone is never taken for it", async () => {
      const { services, keys, listing } = await begun("closed-list");
      const row = { orderId: order, productCoordinate: listing.coordinate, event: null, status: "revoked" };
      const list = async (...entitlements: object[]) => (await createUnlockClient(services[0]!, keys, { fetch: async () => new Response(JSON.stringify({ entitlements })) }).bought()).heard;
      const closed = { orderId: "order_ffffffffffff", by: "seller", at };
      // Of the row's own order, whatever the note beside it says.
      expect(await list({ ...row, closed })).toEqual([{ order, listing: listing.coordinate, title: "", closed: { order, by: "seller", at, reason: "", askUs: "" }, heard: expect.any(Number) }]);
      expect(await list({ ...row, closed: null })).toMatchObject([{ order, closed: null }]);
      // An older service says nothing either way.
      expect(await list(row, { ...row, closed, orderId: "x" }, { ...row, closed, productCoordinate: "x" })).toEqual([]);
    });

    it("tells who stopped a sale, and how much has arrived", async () => {
      const { listing, plan, refusing } = await begun("stopped");
      const ask = (more: object) => refusing("/refresh", { code: "product_revoked", ...more }).refresh(listing, plan.order).catch((err: unknown) => err as PurchaseError);
      const part = (n: number, amountSats: unknown) => ({ role: "seller", amountSats, paymentHash: String(n).repeat(64) });
      const theirs = await ask({});
      expect(theirs).toMatchObject({ code: "withdrawn", message: "This was withdrawn by its seller, and can't be finished.", about: {} });
      // Each payment once, whole sums only.
      const ours = await ask({ stoppedBy: "bitunlock", paid: [part(1, 400), part(1, 400), part(2, 90), part(3, -5), part(4, "9"), null], askUs: "cd".repeat(32) });
      expect(ours).toMatchObject({ code: "withdrawn", message: "BitUnlock stopped this sale, so this order can't be finished.", about: { byService: true, arrived: 490, askUs: "cd".repeat(32) } });
      // The larger of what the wallet knows and what the service lists.
      expect(paidAndOver(ours, 5, plan.order)).toMatch(/^You paid 490 sats of this, and then BitUnlock stopped this sale/u);
      expect(paidAndOver(ours, 500, plan.order)).toMatch(/^You paid 500 sats of this/u);
      expect(paidAndOver(ours, 5, plan.order)).not.toContain("seller withdrew");
      expect(paidAndOver(theirs, 5, plan.order)).toMatch(/^5 sats of this was paid, and then its seller withdrew it/u);
    });

    it("lets a part-paid order be finished after its seller stopped selling, and says so", async () => {
      const { services, keys, listing, plain, plan } = await begun("stopped-part");
      const stopped = createUnlockClient(services[0]!, keys, { fetch: async (url, init) => {
        const answer = await fetch(url, init);
        return url.endsWith("/refresh") ? new Response(JSON.stringify({ ...((await answer.json()) as object), sellerStopped: true }), { status: answer.status }) : answer;
      } });
      expect((await stopped.refresh(listing, plan.order)).stopped).toBeUndefined();
      paid.add(plan.legs[0]!.invoice);
      expect((await stopped.refresh(listing, plan.order)).stopped).toBe(true);
      expect((await plain.refresh(listing, plan.order)).stopped).toBeUndefined();
    });
  });

  describe("a payment of another amount than was asked for", () => {
    const words = (order: string) => `A payment for this came in, but not with the amount that was asked for, so BitUnlock can't finish the order. The shop has been told. Don't pay again. Your order number: ${order}`;
    const begun = async (d: string) => {
      const services = [localService(service.named)!];
      const made = service.listing({ d, priceSats: 200 });
      const listing = readListing(made.event, made.coordinate, services)!;
      const keys = buyerKeys(new NostrSigner(generatePrivateKey()));
      const client = createUnlockClient(services[0]!, keys);
      const plan = await client.quote(listing);
      const cheaper = () => readListing(service.listing({ d, priceSats: 150, seller: made.seller }).event, made.coordinate, services)!;
      return { services, keys, listing, client, plan, cheaper };
    };

    it("is said for what it is, whether the order was kept here or is named by the service", async () => {
      const { listing, client, plan } = await begun("other-amount");
      service.differs.add(plan.order);
      const said = { code: "amount", order: plan.order, message: words(plan.order) };
      await expect(client.resume(listing, plan.order)).rejects.toMatchObject(said);
      await expect(client.resume(listing)).rejects.toMatchObject(said);
    });

    it("is said after a price change too, and not knowing is said while the service can't be asked", async () => {
      const { services, keys, client, plan, cheaper } = await begun("other-amount-cheaper");
      // Now less than the order asks: its plan can't be taken for today's, and it is still looked at first.
      const now = cheaper();
      expect(await client.resume(now)).toBeNull();
      service.differs.add(plan.order);
      await expect(client.resume(now)).rejects.toMatchObject({ code: "amount", order: plan.order });
      const answering = (status: number, code: string) => createUnlockClient(services[0]!, keys, { fetch: (url, init) => (url.endsWith("/refresh") ? Promise.resolve(new Response(JSON.stringify({ error: { code } }), { status })) : fetch(url, init)) });
      await expect(answering(503, "busy").resume(now)).rejects.toMatchObject({ code: "service", message: expect.stringContaining("couldn't be checked") });
      // An answer with nothing in it says nothing of what was paid.
      const empty = createUnlockClient(services[0]!, keys, { fetch: (url, init) => (url.endsWith("/refresh") ? Promise.resolve(new Response("null", { status: 200 })) : fetch(url, init)) });
      await expect(empty.resume(now)).rejects.toMatchObject({ code: "service", message: expect.stringContaining("couldn't be checked") });
      // Paused by the shop's own service: it answers so only where nothing was paid.
      expect(await answering(409, "sales_paused").resume(now)).toBeNull();
    });

    it("is said back from adding sats, with no open order named, and so is not knowing", async () => {
      const { services, keys, listing, client, plan } = await begun("other-amount-back");
      expect((await client.goOn(listing, plan.order))?.order).toBe(plan.order);
      service.differs.add(plan.order);
      await expect(client.goOn(listing, plan.order)).rejects.toMatchObject({ code: "amount", order: plan.order });
      service.differs.delete(plan.order);
      const silent = createUnlockClient(services[0]!, keys, { fetch: () => Promise.reject(new Error("down")) });
      await expect(silent.goOn(listing, plan.order)).rejects.toMatchObject({ code: "service", message: expect.stringContaining("couldn't be checked") });
      const answering = (status: number, body: unknown) => createUnlockClient(services[0]!, keys, { fetch: async () => new Response(JSON.stringify(body), { status }) });
      const refusing = (status: number, code: string) => answering(status, { error: { code } }).goOn(listing, plan.order);
      for (const [status, code] of [[503, "payment_adapter_unavailable"], [503, "service_unavailable"], [409, "idempotency_in_progress"], [401, "invalid_authorization"], [409, "a_word_not_known_here"]] as const) {
        await expect(refusing(status, code), code).rejects.toMatchObject({ code: "service", message: expect.stringContaining("couldn't be checked") });
      }
      for (const [status, code] of [[404, "order_not_found"], [409, "order_not_refreshable"], [409, "sales_paused"], [409, "product_revoked"]] as const) expect(await refusing(status, code), code).toBeNull();
      // A plan that can't be taken for today's: gone on without it only where no part of it was paid.
      const other = (status: string) => answering(200, { orderId: plan.order, totalSats: 999, legs: [{ status: "pending" }, { status }] }).goOn(listing, plan.order);
      expect(await other("pending")).toBeNull();
      await expect(other("settled")).rejects.toMatchObject({ code: "service", message: expect.stringContaining("couldn't be checked") });
      await expect(answering(200, {}).goOn(listing, plan.order)).rejects.toMatchObject({ code: "service" });
    });

    it("after this wallet's own payment, it is why the purchase stopped", async () => {
      const { listing, client, plan } = await begun("other-amount-own");
      const stopped = completePurchase({ client, listing, plan, wait: async () => {}, pay: async () => (service.differs.add(plan.order), {}) });
      await expect(stopped).rejects.toMatchObject({ name: "PartPaidError", cause_: { code: "amount", message: words(plan.order) } });
    });
  });

  it("goes on with the order it was quoted, back from the wallet, and makes no second one the seller would see", async () => {
    const services = [localService(service.named)!];
    const buyer = new NostrSigner(generatePrivateKey());
    const made = service.listing({ d: "add-sats", priceSats: 200 });
    const listing = readListing(made.event, made.coordinate, services)!;
    const client = createUnlockClient(services[0]!, buyerKeys(buyer));
    const orders = () => [...service.orders.values()].filter((o) => o.productCoordinate === listing.coordinate);
    const plan = await client.quote(listing);
    // Nothing paid on it: anybody else's is left alone, this purchase's own goes on.
    expect(await client.resume(listing)).toBeNull();
    expect(await client.resume(listing, undefined, undefined, "order_of-somebody-else")).toBeNull();
    const back = await client.resume(listing, undefined, undefined, plan.order);
    expect([back?.order, back?.legs]).toEqual([plan.order, plan.legs]);
    // Its invoices ran out while the person was away: the same order, with new ones, and only those can be paid.
    service.expire(plan.order);
    const later = await client.resume(listing, undefined, undefined, plan.order);
    expect(later?.order).toBe(plan.order);
    expect(later!.legs.some((leg) => plan.legs.some((old) => old.invoice === leg.invoice))).toBe(false);
    expect(later!.legs.every((leg) => leg.status === "pending")).toBe(true);
    expect(orders()).toHaveLength(1);
    // One with money in it comes first, whatever this page was quoted.
    const other = await client.quote(listing);
    paid.add(plan.legs[0]!.invoice);
    paid.add(later!.legs[0]!.invoice);
    await client.refresh(listing, plan.order);
    expect((await client.resume(listing, undefined, undefined, other.order))?.order).toBe(plan.order);
  });

  it("takes up a purchase that stopped half way, and never pays a part twice", async () => {
    const services = [localService(service.named)!];
    const buyer = new NostrSigner(generatePrivateKey());
    const made = service.listing({ d: "day-pass", priceSats: 200, termSeconds: 86_400 });
    const listing = readListing(made.event, made.coordinate, services)!;
    const client = createUnlockClient(services[0]!, buyerKeys(buyer));
    const plan = await client.quote(listing);
    // The first part is paid, and then the page closes.
    paid.add(plan.legs[0]!.invoice);
    const again = await client.resume(listing);
    expect(again?.order).toBe(plan.order);
    expect(again?.legs.map((leg) => leg.status)).toEqual(["settled", "pending"]);
    const payments: string[] = [];
    service.omitReceipt = true;
    const done = await completePurchase({ client, listing, plan: again!, wait: async () => {}, pay: async (leg) => (payments.push(leg.invoice), paid.add(leg.invoice), {}) });
    expect(payments).toEqual([plan.legs[1]!.invoice]);
    // No receipt came with the unlock: it was found among the buyer's own.
    expect(done.receipt.order).toBe(plan.order);
    expect(done.receipt.expiresAt).toBeGreaterThan(Date.now() / 1000 + 86_000);
    expect(receiptGood(done.receipt, { buyer: buyer.getPublicKey(), listing: made.coordinate, now: done.receipt.expiresAt + 1 })).toBe(false);
    expect(bestReceipt([done.receipt], { buyer: buyer.getPublicKey(), listing: made.coordinate, now: Date.now() / 1000 })).toEqual(done.receipt);
    // A payment the service never sees arrive is said, and not paid again here.
    const stuck = await client.quote(readListing(service.listing({ d: "stuck", priceSats: 50, seller: made.seller }).event, `30078:${made.seller.getPublicKey()}:stuck`, services)!);
    // The money went (as far as the wallet knows), so it is said to have: how much, and that the rest didn't go.
    await expect(completePurchase({ client, listing: { ...listing, coordinate: `30078:${made.seller.getPublicKey()}:stuck`, priceSats: 50 }, plan: stuck, wait: async () => {}, tries: 2, pay: async () => ({}) })).rejects.toMatchObject({ name: "PartPaidError", paidSats: 1, cause_: { code: "not-settled" } });
    // The first part is paid and the second fails outright: one part's worth is said to have gone, and the order is taken up again later.
    const half = service.listing({ d: "half", priceSats: 500, seller: made.seller });
    const halfListing = readListing(half.event, half.coordinate, services)!;
    const halfPlan = await client.quote(halfListing);
    let calls = 0;
    await expect(
      completePurchase({ client, listing: halfListing, plan: halfPlan, wait: async () => {}, pay: async (leg) => {
        if (++calls === 2) throw new Error("the mint refused");
        paid.add(leg.invoice);
        return {};
      } })
    ).rejects.toMatchObject({ name: "PartPaidError", paidSats: 5 });
    // Five sats went, to the service, and not four hundred and ninety-five to the seller.
    const later = await client.resume(halfListing);
    expect(later?.order).toBe(halfPlan.order);
    expect(later?.legs.map((leg) => [leg.role, leg.status])).toEqual([["seller", "pending"], ["service", "settled"]]);
    const finished = await completePurchase({ client, listing: halfListing, plan: later!, wait: async () => {}, pay: async (leg) => (paid.add(leg.invoice), {}) });
    expect(finished.receipt.order).toBe(halfPlan.order);
    // Nothing paid at all: the plain error, and no word of money having gone.
    const none = await client.quote(readListing(service.listing({ d: "none", priceSats: 500, seller: made.seller }).event, `30078:${made.seller.getPublicKey()}:none`, services)!);
    await expect(completePurchase({ client, listing: { ...halfListing, coordinate: `30078:${made.seller.getPublicKey()}:none` }, plan: none, wait: async () => {}, pay: async () => { throw new Error("the mint refused"); } })).rejects.toThrow("the mint refused");
  });

  it("says it isn't known, never that nothing was paid, where the mint gave no clear answer; asked again, it is the same order", async () => {
    const services = [localService(service.named)!];
    const buyer = new NostrSigner(generatePrivateKey());
    const made = service.listing({ d: "unclear", priceSats: 500 });
    const listing = readListing(made.event, made.coordinate, services)!;
    const client = createUnlockClient(services[0]!, buyerKeys(buyer));
    const plan = await client.quote(listing);
    const stops = (code: "mint" | "not-paid" | "unsaved" | "not-enough") => completePurchase({ client, listing, plan, wait: async () => {}, pay: async () => { throw new EcashError(code, "the wallet's words"); } });
    for (const code of ["mint", "not-paid", "unsaved"] as const) await expect(stops(code), code).rejects.toMatchObject({ name: "PurchaseError", code: "unclear" });
    // Held open and never answered: it isn't waited for without end.
    await expect(completePurchase({ client, listing, plan, wait: async () => {}, payWaitMs: 20, pay: () => new Promise(() => {}) })).rejects.toMatchObject({ code: "unclear" });
    // The mint was never asked: nothing can have gone, and the wallet's own words are said.
    await expect(stops("not-enough")).rejects.toMatchObject({ name: "EcashError", code: "not-enough" });
    // Kept, the order is taken up again while the payment is on its way: the same invoices, which can't be paid twice.
    const again = await client.resume(listing, plan.order);
    expect(again?.order).toBe(plan.order);
    expect(again?.legs.map((leg) => leg.invoice)).toEqual(plan.legs.map((leg) => leg.invoice));
    // It arrived after all: counted, and only what is left is paid.
    const first = [...plan.legs].find((leg) => leg.role === "service")!;
    paid.add(first.invoice);
    const later = await client.resume(listing, plan.order);
    const payments: string[] = [];
    await completePurchase({ client, listing, plan: later!, wait: async () => {}, pay: async (leg) => (payments.push(leg.invoice), paid.add(leg.invoice), {}) });
    expect(payments).toEqual(plan.legs.filter((leg) => leg !== first).map((leg) => leg.invoice));
  });

  it("believes a payment plan only as far as it matches what was asked", () => {
    const buyer = "ab".repeat(32);
    const listing = `30078:${"cd".repeat(32)}:thing`;
    const leg = (sats: number, extra: Record<string, unknown> = {}) => ({ role: "seller", amountSats: sats, rail: "lightning", paymentRequest: wallet.invoice(sats), paymentHash: Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join(""), status: "pending", ...extra });
    const plan = (extra: Record<string, unknown> = {}) => ({ orderId: "order_0123456789abcdef", productCoordinate: listing, buyerPubkey: buyer, currency: "SAT", completionRule: "all", totalSats: 100, legs: [leg(90), leg(10, { role: "bitunlock" })], ...extra });
    const want = { listing, buyer, priceSats: 100 };
    expect(readPlan(plan(), want).legs.map((l) => l.sats)).toEqual([90, 10]);
    const bad = (input: unknown) => expect(() => readPlan(input, want)).toThrow(PurchaseError);
    bad(plan({ buyerPubkey: "ef".repeat(32) }));
    bad(plan({ productCoordinate: `30078:${"cd".repeat(32)}:other` }));
    // More than the listed price, parts that don't add up, an invoice for more than its part, a rail that isn't Lightning.
    bad(plan({ totalSats: 101, legs: [leg(91), leg(10)] }));
    bad(plan({ legs: [leg(90), leg(11)] }));
    bad(plan({ legs: [leg(90), { ...leg(10), paymentRequest: wallet.invoice(5000) }] }));
    bad(plan({ legs: [leg(90), leg(10, { rail: "sandbox", paymentRequest: "bitunlock-mock:1:" + "0".repeat(64) })] }));
    const same = leg(50);
    bad(plan({ legs: [same, same] }));
    bad(plan({ legs: [] }));
    bad(null);
  });

  it("keeps the same order when asked again with the same key, gives a run-out part a new invoice, and says when it was withdrawn", async () => {
    const services = [localService(service.named)!];
    const buyer = new NostrSigner(generatePrivateKey());
    const made = service.listing({ d: "week pass", priceSats: 700 });
    const listing = readListing(made.event, made.coordinate, services)!;
    const client = createUnlockClient(services[0]!, buyerKeys(buyer));
    const key = newOrderKey();
    const plan = await client.quote(listing, key);
    expect((await client.quote(listing, key)).order).toBe(plan.order);
    expect((await client.quote(listing)).order).not.toBe(plan.order);
    // The fee part is paid, and then ten minutes pass with the seller's part unpaid.
    paid.add(plan.legs[1]!.invoice);
    await client.refresh(listing, plan.order);
    service.expire(plan.order);
    // Taken up again by the id BitLogin kept: the settled part stays settled, and the other has a new invoice.
    const again = await client.resume(listing, plan.order);
    expect(again?.order).toBe(plan.order);
    expect(again?.legs.map((leg) => [leg.role, leg.status])).toEqual([["seller", "pending"], ["service", "settled"]]);
    expect(again?.legs[0]!.invoice).not.toBe(plan.legs[0]!.invoice);
    // An id that is nobody's, or another buyer's, is no order.
    expect(await client.resume(listing, "order_0000000000000000")).toBeNull();
    expect(await createUnlockClient(services[0]!, buyerKeys(new NostrSigner(generatePrivateKey()))).resume(listing, plan.order)).toBeNull();
    // The seller withdraws it while it is half paid: it can't be finished, and that is what is said.
    service.withdraw(made.coordinate);
    await expect(client.resume(listing, plan.order)).rejects.toMatchObject({ code: "withdrawn" });
    await expect(client.refresh(listing, plan.order)).rejects.toMatchObject({ code: "withdrawn" });
    await expect(client.quote(listing)).rejects.toMatchObject({ code: "sold" });
  });
});

describe("a price shared between several people (docs/paying.md PY14)", () => {
  const maker = "9f".repeat(32);
  const clientKey = "23".repeat(32);
  const shared = (d: string, priceSats = 2100) => {
    const seller = new NostrSigner(generatePrivateKey());
    const made = service.listing({ d, priceSats, seller, tags: [["nswp:share", seller.getPublicKey(), "8500", "world"], ["nswp:share", maker, "1000", " maker "], ["nswp:share", "client", "500"]] });
    return { made, listing: readListing(made.event, made.coordinate, [localService(service.named)!])! };
  };

  it("is paid as the seller wrote: the service first, the shares smallest first, the seller last", async () => {
    const services = [localService(service.named)!];
    const buyer = new NostrSigner(generatePrivateKey());
    const client = createUnlockClient(services[0]!, buyerKeys(buyer));
    const fee = (await client.policy()).fee;
    const { made, listing } = shared("a shared world");
    expect(listing.shared).toBe(true);
    expect(listing.shares).toEqual([{ to: made.seller.getPublicKey(), parts: 8500, label: "world" }, { to: maker, parts: 1000, label: "maker" }, { to: "client", parts: 500, label: "client" }]);
    // The client is registered with the service to be paid, and named in the quote: three people are paid.
    service.payees.add(clientKey);
    const plan = await client.quote(listing, newOrderKey(), clientKey);
    holdToListing(plan, listing, { client: clientKey, fee });
    expect(plan.legs.map((leg) => [leg.role, leg.sats, leg.label ?? ""])).toEqual([["seller", 1764, ""], ["service", 21, ""], ["share", 105, "client"], ["share", 210, "maker"]]);
    const paidTo: string[] = [];
    const done = await completePurchase({ client, listing, plan, wait: async () => {}, pay: async (leg) => (paidTo.push(`${leg.role} ${leg.sats}`), paid.add(leg.invoice), {}) });
    expect(paidTo).toEqual(["service 21", "share 105", "share 210", "seller 1764"]);
    expect(done.receipt.listing).toBe(made.coordinate);
    // A client that isn't registered there is not paid, and its part is the seller's: the other right plan.
    service.payees.clear();
    const without = await client.quote(listing, newOrderKey(), clientKey);
    expect(without.legs.map((leg) => [leg.role, leg.sats])).toEqual([["seller", 1869], ["service", 21], ["share", 210]]);
    holdToListing(without, listing, { client: clientKey, fee });
    // And with no client named at all.
    holdToListing(await client.quote(listing, newOrderKey()), listing, { fee });
  });

  it("takes a place's share (a shop, NSWP 2026-12-03) paid or not, to a key the plan names, never the buyer's", async () => {
    const services = [localService(service.named)!];
    const client = createUnlockClient(services[0]!, buyerKeys(new NostrSigner(generatePrivateKey())));
    const fee = (await client.policy()).fee;
    const { listing } = shared("a hat in a shop");
    const honest = await client.quote(listing, newOrderKey());
    const seller = listing.seller;
    const shop = "45".repeat(32);
    const buyer = "67".repeat(32);
    // Sold by its seller, with a share for the maker and one for the world the buyer stands in. 2100 sats, a 21 sat fee.
    const withPlace = { ...listing, shares: [{ to: seller, parts: 8000, label: "seller" }, { to: maker, parts: 1000, label: "maker" }, { to: "place", parts: 1000, label: "shop" }] };
    const plan = (legs: [Plan["legs"][number]["role"], number, string?, string?][]) => ({ ...honest, totalSats: 2100, legs: legs.map(([role, sats, to, label], i) => ({ ...honest.legs[0]!, role, sats, invoice: `lnbc${i}`, ...(to ? { to } : {}), ...(label ? { label } : {}) })) });
    // The shop paid: its 210, and the seller what is left.
    holdToListing(plan([["seller", 1659], ["service", 21], ["share", 210, maker, "maker"], ["share", 210, shop, "shop"]]), withPlace, { buyer, fee });
    // Not paid (the service says it may not be): its part is the seller's.
    holdToListing(plan([["seller", 1869], ["service", 21], ["share", 210, maker, "maker"]]), withPlace, { buyer, fee });
    // The buyer can't be the place, nor the maker: there it is the seller's, so a plan paying it so is refused.
    expect(() => holdToListing(plan([["seller", 1659], ["service", 21], ["share", 210, maker, "maker"], ["share", 210, buyer, "shop"]]), withPlace, { buyer, fee })).toThrow(PurchaseError);
    expect(() => holdToListing(plan([["seller", 1659], ["service", 21], ["share", 420, maker, "maker"]]), withPlace, { buyer, fee })).toThrow(PurchaseError);
    // Nor a sat more than its parts.
    expect(() => holdToListing(plan([["seller", 1658], ["service", 21], ["share", 210, maker, "maker"], ["share", 211, shop, "shop"]]), withPlace, { buyer, fee })).toThrow(PurchaseError);
    // And a listing with no place share never pays a key it doesn't name.
    expect(() => holdToListing(plan([["seller", 1659], ["service", 21], ["share", 210, maker, "maker"], ["share", 210, shop, "shop"]]), { ...listing, shares: [{ to: seller, parts: 9000, label: "seller" }, { to: maker, parts: 1000, label: "maker" }] }, { buyer, fee })).toThrow(PurchaseError);
  });

  it("refuses any plan that isn't one of the two the seller's listing allows", async () => {
    const services = [localService(service.named)!];
    const client = createUnlockClient(services[0]!, buyerKeys(new NostrSigner(generatePrivateKey())));
    const fee = (await client.policy()).fee;
    const { listing } = shared("another shared world");
    service.payees.add(clientKey);
    for (const cheat of ["amount", "who", "drop", "extra"] as const) {
      service.cheat = cheat;
      const plan = await client.quote(listing, newOrderKey(), clientKey);
      expect(() => holdToListing(plan, listing, { client: clientKey, fee }), cheat).toThrow(PurchaseError);
    }
    const honest = await client.quote(listing, newOrderKey(), clientKey);
    holdToListing(honest, listing, { client: clientKey, fee });
    // A client paid that the buyer's side never named: refused.
    expect(() => holdToListing(honest, listing, { fee })).toThrow(PurchaseError);
    // The service's own fee is held to its signed policy.
    expect(() => holdToListing(honest, listing, { client: clientKey, fee: { bps: 300, min: 1, max: 5000 } })).toThrow(PurchaseError);
    // An ordinary listing never has a share in its plan, and a shared one whose shares don't read is never sold.
    const plain = readListing(service.listing({ d: "plain thing", priceSats: 2100 }).event, undefined as never, services);
    expect(plain).toBeNull();
    expect(() => holdToListing(honest, { ...listing, shared: false, shares: [] }, { fee })).toThrow(PurchaseError);
    expect(() => holdToListing(honest, { ...listing, shares: null }, { client: clientKey, fee })).toThrow(PurchaseError);
    // Too small to divide: the service says so, and it is not for sale.
    const tiny = shared("a tiny shared world", 150);
    await expect(client.quote(tiny.listing, newOrderKey(), clientKey)).rejects.toMatchObject({ code: "sold" });
    service.payees.clear();
  });
});

describe("paid in full, and the service gives no receipt (docs/paying.md PY11)", () => {
  it("is said as that, never as a failure: the order stands, and is unlocked when asked again with nothing more paid", async () => {
    const services = [localService(service.named)!];
    const buyer = new NostrSigner(generatePrivateKey());
    const made = service.listing({ d: "month pass", priceSats: 900 });
    const listing = readListing(made.event, made.coordinate, services)!;
    const client = createUnlockClient(services[0]!, buyerKeys(buyer));
    const plan = await client.quote(listing);
    service.failUnlocks = 1;
    await expect(completePurchase({ client, listing, plan, wait: async () => {}, pay: async (leg) => (paid.add(leg.invoice), {}) })).rejects.toMatchObject({ name: "PurchaseError", code: "receipt", serviceCode: "fulfillment_unavailable" });
    // Later: the same order, every part settled, nothing to pay, and the receipt.
    const again = await client.resume(listing, plan.order);
    expect(again?.legs.every((leg) => leg.status === "settled")).toBe(true);
    const payments: string[] = [];
    const done = await completePurchase({ client, listing, plan: again!, wait: async () => {}, pay: async (leg) => (payments.push(leg.invoice), {}) });
    expect(payments).toEqual([]);
    expect(done.receipt.order).toBe(plan.order);
  });
});

describe("a test service with pretend sats, as BitUnlock's sandbox is (docs/paying.md PY12)", () => {
  it("is bought from with a session and a settle call, and no wallet", async () => {
    const test = await startMockUnlock(wallet, { sandbox: true });
    try {
      const named = localService(test.named)!;
      const buyer = new NostrSigner(generatePrivateKey());
      const made = test.listing({ d: "season pass", priceSats: 500, tags: [["nswp:term", "86400"]], termSeconds: 86_400 });
      const listing = readListing(made.event, made.coordinate, [named])!;
      // Without a session it is not a service anything can be bought from.
      const plain = createUnlockClient(named, buyerKeys(buyer));
      expect(await plain.policy()).toEqual({ relays: [], sandbox: true, fee: { bps: 100, min: 1, max: 5000 } });
      await expect(plain.quote(listing)).rejects.toThrow();
      await expect(plain.settle("ab".repeat(32))).rejects.toMatchObject({ code: "plan" });

      const session = await openSandboxSession(named);
      const client = createUnlockClient(named, buyerKeys(buyer), { sandbox: session });
      const plan = await client.quote(listing, newOrderKey());
      expect(plan.legs.map((leg) => [leg.role, leg.sats])).toEqual([["seller", 495], ["service", 5]]);
      expect(plan.legs.every((leg) => /^bitunlock-mock:1:[0-9a-f]{64}$/u.test(leg.invoice))).toBe(true);
      // Nothing is paid into it, so it isn't taken up without its id; by its id it is.
      expect(await client.resume(listing)).toBeNull();
      expect((await client.resume(listing, plan.order))?.order).toBe(plan.order);
      const done = await completePurchase({ client, listing, plan, wait: async () => {}, pay: async (leg) => (await client.settle(leg.hash), {}) });
      expect(readReceipt(done.receipt.event, [named])).toEqual(done.receipt);
      expect(done.receipt.expiresAt - done.receipt.issuedAt).toBe(86_400);
      // Its key is not the real service's: nowhere real believes the receipt.
      expect(readReceipt(done.receipt.event)).toBeNull();
      // Another session's token settles nothing.
      const other = await openSandboxSession(named);
      const next = await client.quote(listing, newOrderKey());
      await expect(createUnlockClient(named, buyerKeys(buyer), { sandbox: { sessionId: session.sessionId, token: other.token } }).settle(next.legs[0]!.hash)).rejects.toMatchObject({ code: "service" });
    } finally {
      await test.close();
    }
  });

  it("is refused outright anywhere a test service is not being tried: a pretend request never reaches a wallet", () => {
    const buyer = "ab".repeat(32);
    const listing = `30078:${"cd".repeat(32)}:thing`;
    const hash = "ef".repeat(32);
    const plan = { orderId: "order_0123456789abcdef", productCoordinate: listing, buyerPubkey: buyer, currency: "SAT", completionRule: "all", totalSats: 500, legs: [{ role: "seller", amountSats: 500, rail: "sandbox", adapter: "mock", paymentRequest: `bitunlock-mock:1:${hash}`, paymentHash: hash, status: "pending" }] };
    expect(() => readPlan(plan, { listing, buyer, priceSats: 500 })).toThrow(PurchaseError);
    expect(readPlan(plan, { listing, buyer, priceSats: 500, sandbox: true }).legs[0]!.invoice).toBe(`bitunlock-mock:1:${hash}`);
    // And a test service is never handed a real invoice's worth of trust: a Lightning part is not taken in its plan.
    expect(() => readPlan({ ...plan, legs: [{ ...plan.legs[0], rail: "lightning", adapter: "lightning-nwc", paymentRequest: wallet.invoice(500) }] }, { listing, buyer, priceSats: 500, sandbox: true })).toThrow(PurchaseError);
    // A test service is named only at an address on this machine or a private network.
    const key = "ab".repeat(32);
    expect(localService(`https://192.168.68.84:4312|${key}`)).toEqual({ endpoint: "https://192.168.68.84:4312", pubkey: key });
    expect(localService(`https://localhost:8789|${key}`)).toEqual({ endpoint: "https://localhost:8789", pubkey: key });
    for (const far of ["https://sandbox.bitunlock.network", "https://8.8.8.8:4312", "https://192.169.1.1", "https://172.32.0.1", "ftp://127.0.0.1"]) expect(localService(`${far}|${key}`)).toBeNull();
  });
});
