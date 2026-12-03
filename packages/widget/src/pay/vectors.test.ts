import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { NostrSigner } from "@bitlogin/core/account";
import { generatePrivateKey } from "@bitlogin/core/crypto";
import { bestReceipt, readListing, readReceipt, receiptGood, underFloor, UNLOCK_SERVICES } from "./listing.js";
import { readSignerRequest } from "../embedded/policy.js";
import { splitPrice } from "./shares.js";
import { PurchaseError, readPlan } from "./unlock.js";

const vector = (name: string) => JSON.parse(readFileSync(new URL(`./vectors/${name}.json`, import.meta.url), "utf8"));

describe("BitUnlock's published vectors, read by BitLogin's buyer side (docs/paying.md)", () => {
  it("reads the product listing: its seller's signature, its price, and the real service by its pinned key", () => {
    const event = vector("product-event-v1");
    const d = event.tags.find((t: string[]) => t[0] === "d")[1];
    const listing = readListing(event, `30078:${event.pubkey}:${d}`);
    expect(listing).toMatchObject({ seller: event.pubkey, title: "Relay Runner", priceSats: 21_000, service: UNLOCK_SERVICES[0], for: "", termSeconds: 0, nswp: false, shared: false, shares: [] });
    // It carries no `nswp:` tag, so it is not held to the floor for things sold in a world.
    expect(underFloor(listing!)).toBe(false);
    expect(underFloor({ nswp: true, priceSats: 499 })).toBe(true);
    expect(underFloor({ nswp: true, priceSats: 500 })).toBe(false);
    expect(underFloor({ nswp: false, priceSats: 1 })).toBe(false);
  });

  it("reads the receipt's words, once a service has signed them", () => {
    const document = vector("entitlement-v1");
    const service = new NostrSigner(generatePrivateKey());
    const event = service.signEvent({ kind: 30078, created_at: document.issuedAt, tags: [["d", `bitunlock:entitlement:v1:${document.fulfillmentId}`]], content: JSON.stringify(document) });
    const receipt = readReceipt(event, [{ endpoint: "https://s.example", pubkey: service.getPublicKey() }]);
    expect(receipt).toMatchObject({ listing: document.productCoordinate, buyer: document.buyerPubkey, seller: document.sellerPubkey, order: document.orderId, fulfillment: document.fulfillmentId, issuedAt: document.issuedAt, expiresAt: 0 });
    expect(receiptGood(receipt, { buyer: document.buyerPubkey, listing: document.productCoordinate, now: document.issuedAt + 10 })).toBe(true);
    // The same words, signed by a key BitLogin doesn't know, are not a receipt.
    expect(readReceipt(event)).toBeNull();
  });
});

describe("a maker's own note sold under a platform (BitUnlock's platform-selling-v1 and entitlement-v2)", () => {
  const sell = vector("platform-selling-v1");
  const services = [{ endpoint: sell.serviceEndpoint, pubkey: sell.keys.service }];
  const coordinate = sell.listingRequest.productCoordinate;
  // BitUnlock's public test keys: secret 13 is the maker.
  const maker = new NostrSigner(Uint8Array.from({ length: 32 }, (_, i) => (i === 31 ? 13 : 0)));
  const resign = (tags: string[][]) => maker.signEvent({ kind: sell.makerNote.kind, created_at: sell.makerNote.created_at + 1, tags, content: sell.makerNote.content });

  it("reads the hat as the listing: the platform it names sells it, and the maker who signed it is its author", () => {
    expect(maker.getPublicKey()).toBe(sell.keys.maker);
    const listing = readListing(sell.makerNote, coordinate, services);
    expect(listing).toMatchObject({ coordinate, seller: sell.keys.platform, author: sell.keys.maker, eventId: sell.makerNote.id, title: "A hat", priceSats: 1000, shared: true });
    expect(listing!.shares).toEqual([
      { to: sell.keys.platform, parts: 800, label: "platform" },
      { to: sell.keys.maker, parts: 7200, label: "maker" },
      { to: sell.keys.coMaker, parts: 2000, label: "artist" }
    ]);
    // Divided by NSWP-10's rule, it is BitUnlock's own split: the maker, the author, keeps what is left.
    const split = splitPrice(listing!.priceSats, listing!.shares!, listing!.seller, { author: listing!.author, charge: sell.split.feeSats });
    expect(split).toEqual({ ok: true, parts: sell.split.parts.map((p: { to: string; sats: number; label: string; seller?: boolean }) => ({ ...p, seller: !!p.seller })) });
  });

  it("is not a listing where it isn't for sale, names no one platform, or the maker has no share of their own", () => {
    const tags: string[][] = sell.makerNote.tags;
    expect(readListing(resign(tags), coordinate, services)).not.toBeNull();
    for (const [why, changed] of [
      ["no br:status", tags.filter((t) => t[0] !== "br:status")],
      ["br:status not active", tags.map((t) => (t[0] === "br:status" ? ["br:status", "paused"] : t))],
      ["plain status only", [...tags.filter((t) => t[0] !== "br:status"), ["status", "active"]]],
      ["no platform", tags.filter((t) => t[0] !== "nswp:platform")],
      ["two platforms", [...tags, ["nswp:platform", "ab".repeat(32)]]],
      ["the maker as its own platform", tags.map((t) => (t[0] === "nswp:platform" ? ["nswp:platform", sell.keys.maker] : t))],
      ["no share for the maker", [...tags.filter((t) => !(t[0] === "nswp:share" && t[1] === sell.keys.maker)).map((t) => (t[0] === "nswp:share" && t[1] === sell.keys.coMaker ? ["nswp:share", sell.keys.coMaker, "9200", "artist"] : t))]],
      ["two names", [...tags, ["d", "another"]]]
    ] as const) {
      expect(readListing(resign(changed as string[][]), coordinate, services), why).toBeNull();
    }
    // Asked for by another coordinate, or signed by someone else: not this hat.
    expect(readListing(sell.makerNote, coordinate.replace("hat-001", "hat-002"), services)).toBeNull();
    expect(readListing({ ...sell.makerNote, content: "{}" }, coordinate, services)).toBeNull();
    expect(readListing(sell.makerNote, coordinate)).toBeNull();
  });

  it("reads the receipt's second form: its holder, and for a platform sale the maker whose key the thing names", () => {
    const examples = vector("entitlement-v2").examples;
    const service = new NostrSigner(generatePrivateKey());
    const signed = (doc: Record<string, unknown>) => service.signEvent({ kind: 30078, created_at: 1796400000, tags: [["d", `bitunlock:entitlement:v2:${doc.fulfillmentId}`]], content: JSON.stringify(doc) });
    const known = [{ endpoint: "https://s.example", pubkey: service.getPublicKey() }];
    for (const name of ["platformLightningSale", "ecashGift"]) {
      const doc = { ...examples[name], issuedAt: examples[name].issuedAt ?? 1796400000 };
      const receipt = readReceipt(signed(doc), known);
      expect(receipt, name).toMatchObject({ listing: doc.productCoordinate, buyer: doc.holderPubkey, maker: doc.makerPubkey, seller: doc.sellerPubkey, order: doc.orderId });
      expect(receiptGood(receipt, { buyer: doc.holderPubkey, listing: doc.productCoordinate, now: doc.issuedAt + 10 })).toBe(true);
      // The thing's key must be the maker's, and the seller someone else.
      expect(readReceipt(signed({ ...doc, makerPubkey: "ab".repeat(32) }), known), name).toBeNull();
      expect(readReceipt(signed({ ...doc, sellerPubkey: doc.makerPubkey }), known), name).toBeNull();
      // The first form's d is not the second's.
      expect(readReceipt(service.signEvent({ kind: 30078, created_at: 1796400000, tags: [["d", `bitunlock:entitlement:v1:${doc.fulfillmentId}`]], content: JSON.stringify(doc) }), known), name).toBeNull();
    }
    const grant = { ...examples.grant, issuedAt: examples.grant.issuedAt ?? 1796400000 };
    expect(readReceipt(signed(grant), known)).toMatchObject({ buyer: grant.holderPubkey, maker: "" });
  });

  it("answers have by the thing's own coordinate, from a receipt of the second form its holder holds", () => {
    const doc = { ...vector("entitlement-v2").examples.platformLightningSale, issuedAt: 1796400000 };
    const service = new NostrSigner(generatePrivateKey());
    const known = [{ endpoint: "https://s.example", pubkey: service.getPublicKey() }];
    const receipt = readReceipt(service.signEvent({ kind: 30078, created_at: 1796400000, tags: [["d", `bitunlock:entitlement:v2:${doc.fulfillmentId}`]], content: JSON.stringify(doc) }), known)!;
    // A world asks by the hat's coordinate, and the signer reads that ask.
    expect(readSignerRequest({ nswp: "nswp-signer", v: 1, id: "h1", t: "have", listing: doc.productCoordinate })).toEqual({ t: "have", id: "h1", listing: doc.productCoordinate });
    expect(readSignerRequest({ nswp: "nswp-signer", v: 1, id: "h2", t: "have", listing: "37303:nope" })).toBeNull();
    // And finds the receipt by it, for its holder and no one else.
    const want = { buyer: doc.holderPubkey, listing: doc.productCoordinate, now: 1796400100 };
    expect(bestReceipt([receipt], want)).toBe(receipt);
    expect(bestReceipt([receipt], { ...want, buyer: "ab".repeat(32) })).toBeNull();
    expect(bestReceipt([receipt], { ...want, listing: doc.productCoordinate.replace("hat-001", "hat-002") })).toBeNull();
  });

  it("holds a plan for a thing's own note to the very note read, never to the service's own handle", () => {
    const listing = readListing(sell.makerNote, coordinate, services)!;
    const buyer = "cd".repeat(32);
    const hash = "ef".repeat(32);
    const plan = { orderId: "order_test_000000001", productCoordinate: `30078:${sell.keys.platform}:bitunlock-internal-handle`, listingCoordinate: coordinate, listingEventId: listing.eventId, buyerPubkey: buyer, currency: "SAT", completionRule: "all", totalSats: 1000, legs: [{ role: "seller", amountSats: 1000, rail: "sandbox", adapter: "mock", paymentRequest: `bitunlock-mock:1:${hash}`, paymentHash: hash, status: "pending" }] };
    const want = { listing: coordinate, buyer, priceSats: 1000, eventId: listing.eventId, sandbox: true };
    expect(readPlan(plan, want).order).toBe("order_test_000000001");
    // The maker changed the note since it was read, or the plan names another thing, or no note at all: refused.
    expect(() => readPlan({ ...plan, listingEventId: "00".repeat(32) }, want)).toThrow(PurchaseError);
    expect(() => readPlan({ ...plan, listingCoordinate: coordinate.replace("hat-001", "hat-002") }, want)).toThrow(PurchaseError);
    expect(() => readPlan({ ...plan, listingEventId: undefined }, want)).toThrow(PurchaseError);
    expect(() => readPlan(plan, { ...want, eventId: undefined })).toThrow(PurchaseError);
    // And BitUnlock's own kind-30078 listings are held to their coordinate, as before.
    expect(() => readPlan({ ...plan, productCoordinate: coordinate }, { ...want, listing: `30078:${sell.keys.platform}:x` })).toThrow(PurchaseError);
  });
});
