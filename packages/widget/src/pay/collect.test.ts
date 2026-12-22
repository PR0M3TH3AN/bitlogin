/** An order whose every part is paid is collected whatever its listing says, and nothing that collects it can pay. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NostrSigner } from "@bitlogin/core/account";
import { generatePrivateKey } from "@bitlogin/core/crypto";
import type { NostrEvent } from "@bitlogin/core/nostr";
import { collectAlone, finishing, finishWords, paidOrder, type KeptOrder } from "./collect.js";
import { deliveryModeOf, localService, readListing } from "./listing.js";
import { startMockUnlock, type MockUnlock } from "./mockUnlock.js";
import { createUnlockClient, unlockPaid, type UnlockClient } from "./unlock.js";

let service: MockUnlock;
let paid: Set<string>;
beforeEach(async () => {
  paid = new Set();
  let n = 0;
  service = await startMockUnlock({ invoice: (sats) => `lnbc${sats * 10}n1p${"q".repeat(20 + n++)}`, paid: (invoice) => paid.has(invoice) });
});
afterEach(() => service.close());

/** An order for a lamp, quoted, and with `parts` of its parts paid. */
async function ordered(parts: "all" | "one" | "none", mode?: string) {
  const services = [localService(service.named)!];
  const buyer = new NostrSigner(generatePrivateKey());
  const made = service.listing({ d: "a-lamp", priceSats: 600, delivers: "open sesame", ...(mode === undefined ? {} : { mode }) });
  const client = createUnlockClient(services[0]!, {
    pubkey: buyer.getPublicKey(),
    auth: async (req: { url: string; method: string; payload?: string }) => {
      const event = buyer.signEvent({ kind: 27235, created_at: Math.floor(Date.now() / 1000), content: "", tags: [["u", req.url], ["method", req.method], ...(req.payload ? [["payload", req.payload]] : []), ["bitunlock:nonce", crypto.randomUUID()]] });
      return `Nostr ${btoa(JSON.stringify(event))}`;
    },
    open: async (from: string, sealed: string) => buyer.nip44Decrypt(from, sealed)
  });
  const plan = await client.quote(readListing(made.event, made.coordinate, services)!);
  for (const leg of parts === "all" ? plan.legs : parts === "one" ? plan.legs.slice(0, 1) : []) paid.add(leg.invoice);
  service.requests.length = 0;
  const kept: KeptOrder = { order: plan.order, listing: made.coordinate, at: Math.floor(Date.now() / 1000) };
  return { client, kept, made, services, plan, order: service.orders.get(plan.order)! };
}
const withdrawnNote = (made: { event: NostrEvent; seller: NostrSigner }) =>
  made.seller.signEvent({ kind: 30078, created_at: made.event.created_at + 1, content: made.event.content, tags: made.event.tags.map((t) => (t[0] === "status" ? ["status", "withdrawn"] : t)) });

describe("collecting an order that is paid", () => {
  it("collects one that hands over what is ready, by itself, with no quote asked", async () => {
    const { client, kept, made, order } = await ordered("all");
    const got = await collectAlone(client, kept, async () => made.event);
    expect(got).toMatchObject({ delivery: "open sesame", receipt: { order: kept.order, listing: kept.listing } });
    expect(order.state).toBe("fulfilled");
    expect(service.requests).toEqual([`GET /v1/orders/${kept.order}`, `POST /v1/orders/${kept.order}/unlock`]);
  });

  it("collects one whose listing was withdrawn since", async () => {
    const { client, kept, made, services } = await ordered("all");
    service.withdraw(made.coordinate);
    const note = withdrawnNote(made);
    expect(readListing(note, made.coordinate, services)).toBeNull();
    expect((await collectAlone(client, kept, async () => note))?.receipt.order).toBe(kept.order);
  });

  it("leaves one that isn't paid in full, and asks nothing more of it", async () => {
    for (const parts of ["none", "one"] as const) {
      const { client, kept, made, order } = await ordered(parts);
      expect(await collectAlone(client, kept, async () => made.event)).toBeNull();
      expect(order.receipt).toBeUndefined();
      expect(service.requests).toEqual([`GET /v1/orders/${kept.order}`]);
    }
  });

  it("never starts a provider's work, or what isn't known, by itself: a press does", async () => {
    for (const [mode, says] of [["execution", "execution"], ["access", "unknown"], ["", "unknown"], ["something-new", "unknown"]] as const) {
      const { client, kept, made, order } = await ordered("all", mode);
      expect(await collectAlone(client, kept, async () => made.event), mode).toBeNull();
      expect(order.receipt, mode).toBeUndefined();
      expect(await paidOrder(client, kept, made.event)).toEqual({ sats: 600, finishing: says });
      expect((await unlockPaid(client, kept.listing, kept.order)).receipt.order).toBe(kept.order);
    }
    // A listing that can't be found says nothing.
    const { client, kept } = await ordered("all");
    expect(await collectAlone(client, kept, () => Promise.reject(new Error("no relay")))).toBeNull();
  });

  it("by itself only where the order and the seller's listing both say it is ready", async () => {
    const { client, kept, made } = await ordered("all");
    service.saysMode = "execution";
    expect((await paidOrder(client, kept, null))?.finishing).toBe("execution");
    expect((await paidOrder(client, kept, made.event))?.finishing).toBe("unknown");
    expect(await collectAlone(client, kept, async () => made.event)).toBeNull();
    // The service's word with no listing to be found: it may be a default that stood in for a seller who said nothing.
    service.saysMode = "static";
    expect((await paidOrder(client, kept, null))?.finishing).toBe("unknown");
    expect(await collectAlone(client, kept, async () => null)).toBeNull();
    // The listing's word with none from the service.
    service.saysMode = "";
    expect((await paidOrder(client, kept, made.event))?.finishing).toBe("unknown");
    expect(await collectAlone(client, kept, async () => made.event)).toBeNull();
    expect(service.requests.some((r) => r.endsWith("/unlock"))).toBe(false);
    service.saysMode = "static";
    expect((await collectAlone(client, kept, async () => made.event))?.receipt.order).toBe(kept.order);
    expect([finishing("static", ""), finishing("", "static"), finishing("", ""), finishing("access", "access")]).toEqual(["unknown", "unknown", "unknown", "unknown"]);
    expect([finishing("static", "execution"), finishing("execution", "static"), finishing("", "execution"), finishing("execution", "")]).toEqual(["unknown", "unknown", "execution", "execution"]);
  });

  it("waits where no relay answers, and collects it once on a later page load that finds the listing", async () => {
    const { client, kept, made, order } = await ordered("all");
    expect(await collectAlone(client, kept, () => Promise.reject(new Error("no relay")))).toBeNull();
    expect(await collectAlone(client, kept, async () => null)).toBeNull();
    expect(order.receipt).toBeUndefined();
    expect((await collectAlone(client, kept, async () => made.event))?.receipt.order).toBe(kept.order);
    expect(service.requests.filter((r) => r.endsWith("/unlock"))).toHaveLength(1);
  });

  it("believes only a listing its own seller signed", async () => {
    const { client, kept, made } = await ordered("all");
    const { created_at, content, tags } = made.event;
    const another = new NostrSigner(generatePrivateKey()).signEvent({ kind: 30078, created_at, content, tags });
    for (const event of [another, { ...made.event, sig: "00".repeat(64) }]) expect(await collectAlone(client, kept, async () => event)).toBeNull();
    expect(service.requests.some((r) => r.endsWith("/unlock"))).toBe(false);
  });

  it("asks once where the service won't just now, and the order can be collected later", async () => {
    const { client, kept, made, order } = await ordered("all");
    service.failUnlocks = 1;
    service.failCode = "service_suspended";
    expect(await collectAlone(client, kept, async () => made.event)).toBeNull();
    expect(service.requests.filter((r) => r.endsWith("/unlock"))).toHaveLength(1);
    expect(order.state).toBe("paid");
    expect((await collectAlone(client, kept, async () => made.event))?.receipt.order).toBe(kept.order);
  });

  it("offers the proofs where the wallet paid all the service still counts as open, and only there", async () => {
    const { client, kept, made, plan } = await ordered("none");
    const parts = plan.legs.map((leg) => ({ hash: leg.hash, role: leg.role, to: "", sats: leg.sats, proof: "ab".repeat(32) }));
    expect(await collectAlone(client, { ...kept, paid: parts.slice(0, 1) }, async () => made.event)).toBeNull();
    expect(service.requests.some((r) => r.endsWith("/refresh"))).toBe(false);
    expect(await collectAlone(client, { ...kept, paid: parts }, async () => made.event)).toBeNull();
    expect(service.requests.filter((r) => r.endsWith("/refresh"))).toHaveLength(1);
    expect(service.requests.some((r) => r.endsWith("/unlock"))).toBe(false);
  });

  it("stops before it unlocks where the person has left", async () => {
    const { client, kept, made, order } = await ordered("all");
    expect(await collectAlone(client, kept, async () => made.event, () => false)).toBeNull();
    expect(order.receipt).toBeUndefined();
  });

  it("asks for nothing that could pay, and believes no other order's answer", async () => {
    const { client, kept, made } = await ordered("all");
    const used: string[] = [];
    const watched = new Proxy(client, { get: (target, name) => (used.push(String(name)), Reflect.get(target, name)) }) as UnlockClient;
    await collectAlone(watched, kept, async () => made.event);
    expect(new Set(used)).toEqual(new Set(["paidUp", "unlock"]));
    const other = await ordered("all");
    expect(await other.client.paidUp(kept.listing, other.kept.order)).toBeNull();
    await expect(other.client.paidUp(kept.listing, kept.order)).rejects.toThrow();
  });
});

describe("what is said before the press", () => {
  it("says that work starts, and that it may be out of date only past a week", () => {
    const now = 1_800_000_000;
    expect(finishWords("execution", now - 3600, now)).toBe("This starts the work you paid for.");
    expect(finishWords("execution", now - 8 * 86_400, now)).toBe("This starts the work you paid for. The result may take a while, and it may be out of date if you ordered long ago.");
    expect(finishWords("unknown", now, now)).toBe("This finishes your purchase. If the seller makes something for you, that starts now.");
    expect(finishWords("static", now, now)).not.toMatch(/starts/u);
  });
  it("reads the mode only of the seller's own note", async () => {
    const { made } = await ordered("none", "execution");
    expect(deliveryModeOf(made.event, made.coordinate)).toBe("execution");
    expect(deliveryModeOf({ ...made.event, tags: [...made.event.tags.filter((t) => t[0] !== "br:delivery-mode"), ["br:delivery-mode", "static"]] }, made.coordinate)).toBe("");
    expect(deliveryModeOf(made.event, `30078:${"ab".repeat(32)}:a-lamp`)).toBe("");
    expect(deliveryModeOf(null, made.coordinate)).toBe("");
  });
});
