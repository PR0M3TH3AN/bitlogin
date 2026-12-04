/** What `have` tells a world: any listing it names, wherever bought, and nothing it didn't name (docs/bought-goes-with-you.md, 2026-12-04). */
import { describe, expect, it } from "vitest";
import { NostrSigner } from "@bitlogin/core/account";
import { generatePrivateKey } from "@bitlogin/core/crypto";
import type { NostrEvent } from "@bitlogin/core/nostr";
import { answerHave, HAVE_MOST, readSignerRequest, signerMessage } from "./policy.js";

const service = new NostrSigner(generatePrivateKey());
const services = [{ endpoint: "https://unlock.example", pubkey: service.getPublicKey() }];
const me = new NostrSigner(generatePrivateKey()).getPublicKey();
const other = new NostrSigner(generatePrivateKey()).getPublicKey();
const seller = new NostrSigner(generatePrivateKey()).getPublicKey();
const NOW = 1_800_000_000;
const listing = (name: string) => `30078:${seller}:${name}`;
let n = 0;
const receipt = (thing: string, o: { buyer?: string; expiresAt?: number } = {}): NostrEvent => {
  n += 1;
  return service.signEvent({
    kind: 30078,
    created_at: NOW - 100 + n,
    tags: [["d", `bitunlock:entitlement:v1:ful_${n}`]],
    content: JSON.stringify({
      schemaVersion: 1,
      protocolVersion: "seller-unlock-service-v1",
      status: "active",
      productCoordinate: listing(thing),
      buyerPubkey: o.buyer ?? me,
      sellerPubkey: seller,
      orderId: `order_${n}`,
      fulfillmentId: `ful_${n}`,
      issuedAt: NOW - 100 + n,
      accessPolicy: o.expiresAt ? { kind: "term-v1", expiresAt: o.expiresAt } : "perpetual-v1"
    })
  });
};

describe("have, for any listing a world names", () => {
  const lamp = receipt("lamp");
  const map = receipt("map");
  const hat = receipt("hat");
  const held = [lamp, map, hat];

  it("answers for what is named, whoever sold it, and tells nothing of anything else held", () => {
    expect(answerHave(held, [listing("lamp")], me, services, NOW).map((e) => e.id)).toEqual([lamp.id]);
    // Several in one ask: only those named come back, in the order named, and a name held for nothing is simply absent.
    expect(answerHave(held, [listing("map"), listing("chair"), listing("lamp")], me, services, NOW).map((e) => e.id)).toEqual([map.id, lamp.id]);
    // The hat was never named, in one ask or several: it is never told.
    for (const named of [[listing("lamp")], [listing("map"), listing("lamp")], [listing("chair")]]) {
      expect(answerHave(held, named, me, services, NOW).some((e) => e.id === hat.id)).toBe(false);
    }
    // A listing named twice is answered once.
    expect(answerHave(held, [listing("lamp"), listing("lamp")], me, services, NOW)).toHaveLength(1);
  });

  it("holds nothing run out, another account's, or not signed by a known service", () => {
    const ended = receipt("cape", { expiresAt: NOW - 1 });
    const theirs = receipt("boots", { buyer: other });
    const stranger = new NostrSigner(generatePrivateKey()).signEvent({ ...lamp, id: undefined, sig: undefined, pubkey: undefined } as never);
    expect(answerHave([ended, theirs, stranger], [listing("cape"), listing("boots"), listing("lamp")], me, services, NOW)).toEqual([]);
  });

  it("is asked for one listing or for several, and never for more than its limit or anything that isn't a listing", () => {
    const wrap = (payload: Record<string, unknown>) => signerMessage(payload as never);
    expect(readSignerRequest(wrap({ t: "have", id: "a", listing: listing("lamp") }))).toEqual({ t: "have", id: "a", listing: listing("lamp") });
    expect(readSignerRequest(wrap({ t: "have", id: "a", listings: [listing("lamp"), listing("lamp"), listing("map")] }))).toEqual({ t: "have", id: "a", listings: [listing("lamp"), listing("map")] });
    expect(readSignerRequest(wrap({ t: "have", id: "a", listings: [] }))).toBeNull();
    expect(readSignerRequest(wrap({ t: "have", id: "a", listings: [listing("lamp"), "not a listing"] }))).toBeNull();
    expect(readSignerRequest(wrap({ t: "have", id: "a", listings: Array.from({ length: HAVE_MOST + 1 }, (_, i) => listing(`t${i}`)) }))).toBeNull();
    expect(HAVE_MOST).toBe(100);
  });
});
