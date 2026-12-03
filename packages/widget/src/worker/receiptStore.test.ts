import { describe, expect, it } from "vitest";
import { NostrSigner } from "@bitlogin/core/account";
import { generatePrivateKey } from "@bitlogin/core/crypto";
import { InMemoryKeyValueStore } from "@bitlogin/core/storage";
import type { NostrEvent, NostrFilter, RelayPublishOutcome } from "@bitlogin/core/nostr";
import { keepReceipts, loadReceipts, RECEIPT_RECORD_D, type ReceiptRelays } from "./receiptStore.js";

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
  it("keeps a receipt's proof beside it: added to one kept without, sent again, and read on another device", async () => {
    const deps = { signer: new NostrSigner(generatePrivateKey()), store: new InMemoryKeyValueStore(), relays: fakeRelays() };
    const me = deps.signer.getPublicKey();
    const one = receipt(me, 7);
    const proof = `never.${"ab".repeat(16)}.${"cd".repeat(64)}`;
    await keepReceipts(deps, [{ event: one, title: "Lamp", via: "" }]);
    // Its proof, fetched later: added, and the record on relays carries it.
    deps.relays.up = false;
    expect(await keepReceipts(deps, [{ event: one, title: "", via: "", proof }])).toMatchObject({ unsaved: true, receipts: [{ event: one, title: "Lamp", proof }] });
    deps.relays.up = true;
    // The relays still hold the copy without it: that is sent again.
    expect(await loadReceipts(deps)).toMatchObject({ unsaved: false, receipts: [{ proof }] });
    expect((await loadReceipts({ ...deps, store: new InMemoryKeyValueStore() })).receipts).toEqual([{ event: one, title: "Lamp", via: "", proof }]);
    // A device holding it without the proof takes the proof up from the relays.
    const bare = { ...deps, store: new InMemoryKeyValueStore() };
    const before = deps.relays.events.get(RECEIPT_RECORD_D + one.id)!;
    deps.relays.events.set(RECEIPT_RECORD_D + one.id, deps.signer.signEvent({ kind: before.kind, created_at: before.created_at, tags: before.tags, content: deps.signer.nip44Encrypt(me, JSON.stringify({ v: 1, event: one, title: "Lamp", via: "" })) }));
    await loadReceipts(bare);
    deps.relays.events.set(RECEIPT_RECORD_D + one.id, before);
    expect((await loadReceipts(bare)).receipts[0]!.proof).toBe(proof);
    // Something not in a proof's shape is not kept as one.
    const two = receipt(me, 8);
    expect((await keepReceipts(deps, [{ event: two, title: "", via: "", proof: "never.x.y" }])).receipts.find((r) => r.event.id === two.id)).not.toHaveProperty("proof");
  });

  it("keeps a receipt of the second form, which names its holder", async () => {
    const deps = { signer: new NostrSigner(generatePrivateKey()), store: new InMemoryKeyValueStore(), relays: fakeRelays() };
    const me = deps.signer.getPublicKey();
    const second = service.signEvent({ kind: 30078, created_at: 1_800_000_009, tags: [["d", "bitunlock:entitlement:v2:ful_9"]], content: JSON.stringify({ schemaVersion: 2, holderPubkey: me, productCoordinate: `37303:${"cd".repeat(32)}:thing-9`, orderId: "order_9" }) });
    expect((await keepReceipts(deps, [{ event: second, title: "", via: "" }])).receipts).toHaveLength(1);
    const theirs = service.signEvent({ kind: 30078, created_at: 1_800_000_010, tags: [["d", "bitunlock:entitlement:v2:ful_10"]], content: JSON.stringify({ schemaVersion: 2, holderPubkey: "ab".repeat(32), buyerPubkey: me, productCoordinate: `37303:${"cd".repeat(32)}:thing-10`, orderId: "order_10" }) });
    await expect(keepReceipts(deps, [{ event: theirs, title: "", via: "" }])).rejects.toThrow();
  });
});
