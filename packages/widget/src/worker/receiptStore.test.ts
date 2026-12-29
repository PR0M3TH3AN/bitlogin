import { describe, expect, it } from "vitest";
import { NostrSigner } from "@bitlogin/core/account";
import { generatePrivateKey } from "@bitlogin/core/crypto";
import { InMemoryKeyValueStore } from "@bitlogin/core/storage";
import type { NostrEvent, NostrFilter, RelayPublishOutcome } from "@bitlogin/core/nostr";
import { closedRecordName } from "./closedStore.js";
import { keepReceipts, loadReceipts, peekReceipts, RECEIPT_RECORD_D, type ReceiptRelays } from "./receiptStore.js";

function fakeRelays() {
  const events = new Map<string, NostrEvent>();
  const self = {
    up: true,
    events,
    relayUrls: ["wss://a.example", "wss://b.example"],
    async queryQuorum(filter: NostrFilter) {
      if (!self.up) return { outcomes: [], respondedCount: 0 };
      return { outcomes: [{ events: [...events.values()].filter((e) => (filter.kinds ?? []).includes(e.kind)) }], respondedCount: 2 };
    },
    async publishAll(event: NostrEvent): Promise<RelayPublishOutcome[]> {
      if (self.up) events.set(event.tags.find((t) => t[0] === "d")?.[1] ?? event.id, event);
      return self.relayUrls.map((relayUrl) => ({ relayUrl, result: { ok: self.up, message: "" } })) as RelayPublishOutcome[];
    }
  };
  return self as typeof self & ReceiptRelays;
}
const service = new NostrSigner(generatePrivateKey());
const receipt = (buyer: string, n: number): NostrEvent =>
  service.signEvent({ kind: 30078, created_at: 1_800_000_000 + n, tags: [["d", `bitunlock:entitlement:v1:ful_${n}`]], content: JSON.stringify({ buyerPubkey: buyer, productCoordinate: `30078:${"cd".repeat(32)}:thing-${n}`, orderId: `order_${n}` }) });

describe("where a person's receipts are kept (docs/paying.md)", () => {
  it("keeps a receipt in the browser first, then sealed on relays, and another device reads it", async () => {
    const deps = { signer: new NostrSigner(generatePrivateKey()), store: new InMemoryKeyValueStore(), relays: fakeRelays() };
    const me = deps.signer.getPublicKey();
    expect(await loadReceipts(deps)).toEqual({ receipts: [], offline: false, unsaved: false });
    const one = receipt(me, 1);
    const kept = await keepReceipts(deps, [{ event: one, title: "Season pass", via: "https://world.example" }]);
    expect(kept).toEqual({ receipts: [{ event: one, title: "Season pass", via: "https://world.example" }], offline: false, unsaved: false });
    // On relays it is one sealed record: nothing of it can be read by anyone else.
    const record = deps.relays.events.get(RECEIPT_RECORD_D + one.id)!;
    expect(record.pubkey).toBe(me);
    expect(record.content).not.toContain("Season");
    expect(record.content).not.toContain(one.id);
    // Another device, with nothing in its browser.
    const other = { ...deps, store: new InMemoryKeyValueStore() };
    expect((await loadReceipts(other)).receipts).toEqual(kept.receipts);
    // Kept twice is kept once.
    expect((await keepReceipts(deps, [{ event: one, title: "x", via: "" }])).receipts).toHaveLength(1);
  });

  it("a receipt kept with no name takes one later, and one that has a name keeps it", async () => {
    const deps = { signer: new NostrSigner(generatePrivateKey()), store: new InMemoryKeyValueStore(), relays: fakeRelays() };
    const one = receipt(deps.signer.getPublicKey(), 9);
    await keepReceipts(deps, [{ event: one, title: "", via: "https://world.example" }]);
    const named = await keepReceipts(deps, [{ event: one, title: "A lamp", via: "" }]);
    expect(named).toEqual({ receipts: [{ event: one, title: "A lamp", via: "https://world.example" }], offline: false, unsaved: false });
    // On relays too: another device reads the name.
    expect((await loadReceipts({ ...deps, store: new InMemoryKeyValueStore() })).receipts).toEqual(named.receipts);
    for (const title of ["Another name", ""]) expect((await keepReceipts(deps, [{ event: one, title, via: "" }])).receipts).toEqual(named.receipts);
  });

  it("holds a receipt no relay took, says so, and sends it again later", async () => {
    const deps = { signer: new NostrSigner(generatePrivateKey()), store: new InMemoryKeyValueStore(), relays: fakeRelays() };
    const me = deps.signer.getPublicKey();
    deps.relays.up = false;
    const one = receipt(me, 2);
    expect(await keepReceipts(deps, [{ event: one, title: "", via: "" }])).toMatchObject({ unsaved: true });
    expect(await loadReceipts(deps)).toMatchObject({ offline: true, unsaved: true, receipts: [{ event: one }] });
    deps.relays.up = true;
    expect(await loadReceipts(deps)).toMatchObject({ offline: false, unsaved: false, receipts: [{ event: one }] });
    expect(deps.relays.events.has(RECEIPT_RECORD_D + one.id)).toBe(true);
    // A relay that later loses it is sent it again.
    deps.relays.events.clear();
    expect(await loadReceipts(deps)).toMatchObject({ unsaved: false });
    expect(deps.relays.events.has(RECEIPT_RECORD_D + one.id)).toBe(true);
  });

  it("keeps only this account's own receipts, and only real ones", async () => {
    const deps = { signer: new NostrSigner(generatePrivateKey()), store: new InMemoryKeyValueStore(), relays: fakeRelays() };
    const me = deps.signer.getPublicKey();
    await expect(keepReceipts(deps, [{ event: receipt("ab".repeat(32), 3), title: "", via: "" }])).rejects.toThrow();
    await expect(keepReceipts(deps, [{ event: { ...receipt(me, 4), sig: "00".repeat(64) }, title: "", via: "" }])).rejects.toThrow();
    await expect(keepReceipts(deps, [])).rejects.toThrow();
    await expect(keepReceipts(deps, "nonsense")).rejects.toThrow();
    // Where it was bought is an address or nothing.
    expect((await keepReceipts(deps, [{ event: receipt(me, 5), title: "T", via: "javascript:alert(1)" }])).receipts[0]!.via).toBe("");
  });

  describe("what a service last said of a purchase that was closed", () => {
    const listing = `30078:${"cd".repeat(32)}:thing-1`;
    const order = "order_a1b2c3d4e5f6";
    const closed = { order, by: "seller" as const, at: 1_800_000_000, reason: "", askUs: "" };
    const said = (heard: number, is: typeof closed | null = closed, title = "") => [{ order, listing, title, closed: is, heard }];
    const device = () => ({ signer: new NostrSigner(generatePrivateKey()), store: new InMemoryKeyValueStore(), relays: fakeRelays() });

    it("is kept with the account, sealed, and stands with no relay and on another device", async () => {
      const deps = device();
      const one = receipt(deps.signer.getPublicKey(), 1);
      await keepReceipts(deps, [{ event: one, title: "A book", via: "" }]);
      const kept = await keepReceipts(deps, [], said(1_800_000_100, closed, "A book"));
      expect(kept.receipts).toHaveLength(1);
      expect(kept.heard).toEqual(said(1_800_000_100, closed, "A book"));
      const record = deps.relays.events.get(closedRecordName(deps.signer, order))!;
      expect(record.content).not.toContain("seller");
      expect((await loadReceipts({ ...deps, store: new InMemoryKeyValueStore() })).heard).toEqual(kept.heard);
      deps.relays.up = false;
      expect(await loadReceipts(deps)).toMatchObject({ offline: true, heard: kept.heard });
      expect((await peekReceipts(deps)).heard).toEqual(kept.heard);
      // Another account in this browser hears nothing of it.
      expect((await peekReceipts({ ...deps, signer: new NostrSigner(generatePrivateKey()) })).heard).toBeUndefined();
    });

    it("shows nobody that a purchase was closed, or which: only the sealed part says it", async () => {
      const deps = device();
      await keepReceipts(deps, [], [{ ...said(1_800_000_100)[0]!, paid: 200 }]);
      const [record] = [...deps.relays.events.values()];
      const { content, ...open } = record!;
      expect(JSON.stringify(open)).not.toMatch(/closed|order|purchase|a1b2c3d4e5f6/iu);
      expect(content).not.toMatch(/closed|order_|a1b2c3d4e5f6/u);
      expect(open.tags).toEqual([["d", expect.stringMatching(/^bitlogin-record:[0-9a-f]{64}$/u)]]);
      // Another account gives the same order another name, and a record of another sort beside it isn't read as one.
      expect(closedRecordName(new NostrSigner(generatePrivateKey()), order)).not.toBe(open.tags[0]![1]);
      const me = deps.signer.getPublicKey();
      const other = deps.signer.signEvent({ kind: 30078, created_at: 1_800_000_500, tags: [["d", `bitlogin-record:${"0".repeat(64)}`]], content: deps.signer.nip44Encrypt(me, JSON.stringify({ v: 1, what: "something-else", ...said(1_800_000_500, null)[0] })) });
      deps.relays.events.set(other.tags[0]![1]!, other);
      expect((await loadReceipts({ ...deps, store: new InMemoryKeyValueStore() })).heard).toMatchObject([{ order, closed, paid: 200 }]);
    });

    it("keeps what was paid, whichever answer or device knew it", async () => {
      const deps = device();
      const other = { ...deps, store: new InMemoryKeyValueStore() };
      const withPaid = (heard: number, is: typeof closed | null = closed) => [{ ...said(heard, is)[0]!, paid: 200 }];
      // The service's list says "closed" first, in the same second; the sum comes with the refusal.
      await keepReceipts(deps, [], said(1_800_000_100));
      expect((await keepReceipts(deps, [], withPaid(1_800_000_100))).heard).toMatchObject([{ closed, paid: 200 }]);
      expect((await loadReceipts(other)).heard).toMatchObject([{ closed, paid: 200 }]);
      // A newer answer that names no sum doesn't lose it.
      expect((await keepReceipts(other, [], said(1_800_000_300, null))).heard).toMatchObject([{ closed: null, paid: 200 }]);
      expect((await loadReceipts(deps)).heard).toMatchObject([{ closed: null, paid: 200 }]);
      // An older one that knows a sum adds the sum, and changes nothing else.
      const third = device();
      await keepReceipts(third, [], said(1_800_000_300));
      expect((await keepReceipts(third, [], withPaid(1_800_000_200, null))).heard).toMatchObject([{ closed, paid: 200 }]);
    });

    it("goes by the newest answer, both ways and between two devices", async () => {
      const deps = device();
      const other = { ...deps, store: new InMemoryKeyValueStore() };
      await keepReceipts(deps, [], said(1_800_000_100));
      expect((await loadReceipts(other)).heard).toMatchObject([{ closed }]);
      // Given back, heard on the other device. The first one still holds "closed", and reads the newer.
      await keepReceipts(other, [], said(1_800_000_200, null));
      expect((await peekReceipts(deps)).heard).toMatchObject([{ closed }]);
      expect((await loadReceipts(deps)).heard).toMatchObject([{ closed: null, heard: 1_800_000_200 }]);
      // An older answer changes nothing, wherever it comes from.
      expect((await keepReceipts(deps, [], said(1_800_000_150))).heard).toMatchObject([{ closed: null }]);
      expect((await keepReceipts(deps, [], said(1_800_000_300))).heard).toMatchObject([{ closed }]);
    });

    it("sends what no relay took again, and writes nothing where nothing changed", async () => {
      const deps = device();
      deps.relays.up = false;
      await keepReceipts(deps, [], said(1_800_000_100));
      expect(deps.relays.events.size).toBe(0);
      deps.relays.up = true;
      await loadReceipts(deps);
      expect(deps.relays.events.has(closedRecordName(deps.signer, order))).toBe(true);
      const sent = deps.relays.events.get(closedRecordName(deps.signer, order))!.id;
      await keepReceipts(deps, [], said(1_800_000_900));
      expect(deps.relays.events.get(closedRecordName(deps.signer, order))!.id).toBe(sent);
      // Of one that never was closed there is nothing to keep, nor of words that can't be read.
      const fresh = device();
      expect((await keepReceipts(fresh, [], [...said(1_800_000_100, null), { order: "x" }, null])).heard).toBeUndefined();
      expect(fresh.relays.events.size).toBe(0);
      await expect(keepReceipts(fresh, [])).rejects.toThrow("not a receipt");
    });
  });
});
