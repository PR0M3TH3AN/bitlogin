import { describe, expect, it } from "vitest";
import { NostrSigner } from "@bitlogin/core/account";
import { generatePrivateKey } from "@bitlogin/core/crypto";
import { InMemoryKeyValueStore } from "@bitlogin/core/storage";
import type { NostrEvent, NostrFilter, RelayPublishOutcome } from "@bitlogin/core/nostr";
import { loadPaySettings, PAY_SETTINGS_D, savePaySettings, sendUnsent, type PaySettingsRelays } from "./paySettings.js";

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
  return self as typeof self & PaySettingsRelays;
}

describe("the limit on a payment with no receipt, kept with the account (docs/paying.md)", () => {
  it("starts at a thousand sats, and follows the account to another device", async () => {
    const deps = { signer: new NostrSigner(generatePrivateKey()), store: new InMemoryKeyValueStore(), relays: fakeRelays() };
    expect(await loadPaySettings(deps)).toEqual({ limitSats: 1000, orders: [], unsaved: false });
    expect(await savePaySettings({ ...deps, now: 100 }, { limitSats: 10_000 })).toEqual({ limitSats: 10_000, orders: [], unsaved: false });
    // Sealed on relays: the number can't be read there.
    expect(deps.relays.events.get(PAY_SETTINGS_D)!.content).not.toContain("10000");
    const other = { ...deps, store: new InMemoryKeyValueStore() };
    expect(await loadPaySettings(other)).toEqual({ limitSats: 10_000, orders: [], unsaved: false });
    // Changed there, later: the newer one wins here too.
    await savePaySettings({ ...other, now: 200 }, { limitSats: 0 });
    expect(await loadPaySettings(deps)).toEqual({ limitSats: 0, orders: [], unsaved: false });
  });

  it("stands on the browser's copy with no relay, and sends it when one answers", async () => {
    const deps = { signer: new NostrSigner(generatePrivateKey()), store: new InMemoryKeyValueStore(), relays: fakeRelays() };
    deps.relays.up = false;
    expect(await savePaySettings({ ...deps, now: 100 }, { limitSats: 100_000 })).toEqual({ limitSats: 100_000, orders: [], unsaved: true });
    expect(await loadPaySettings(deps)).toEqual({ limitSats: 100_000, orders: [], unsaved: true });
    deps.relays.up = true;
    expect(await loadPaySettings(deps)).toEqual({ limitSats: 100_000, orders: [], unsaved: false });
    expect(deps.relays.events.has(PAY_SETTINGS_D)).toBe(true);
  });

  it("keeps only one of the steps", async () => {
    const deps = { signer: new NostrSigner(generatePrivateKey()), store: new InMemoryKeyValueStore(), relays: fakeRelays() };
    for (const bad of [{ limitSats: 5000 }, { limitSats: -1 }, { limitSats: "1000" }, {}, null]) await expect(savePaySettings(deps, bad)).rejects.toThrow();
    expect(await loadPaySettings(deps)).toEqual({ limitSats: 1000, orders: [], unsaved: false });
  });

  it("keeps each part of a purchase the wallet says was paid, with its proof, until the purchase is let go", async () => {
    const deps = { signer: new NostrSigner(generatePrivateKey()), store: new InMemoryKeyValueStore(), relays: fakeRelays() };
    const order = { listing: `30078:${"cd".repeat(32)}:season pass`, order: "order_0123456789abcdef", key: "k".repeat(32), service: "https://api.bitunlock.network", title: "Season pass", via: "", client: "" };
    const fee = { hash: "aa".repeat(32), role: "service" as const, to: "", sats: 20, proof: "11".repeat(32) };
    const share = { hash: "bb".repeat(32), role: "share" as const, to: "ee".repeat(32), sats: 30, proof: "" };
    await savePaySettings({ ...deps, now: 100 }, { addOrder: order });
    await savePaySettings({ ...deps, now: 101 }, { paidPart: { order: order.order, part: fee } });
    const said = await savePaySettings({ ...deps, now: 102 }, { paidPart: { order: order.order, part: share } });
    expect(said).toMatchObject({ unsaved: true, orders: [{ paid: [fee, share] }] });
    // Written here at once, and on the relays the next time the settings are read: another device has it then.
    expect((await loadPaySettings({ ...deps, store: new InMemoryKeyValueStore() })).orders[0]!.paid).toBeUndefined();
    expect((await loadPaySettings(deps)).orders[0]!.paid).toEqual([fee, share]);
    expect((await loadPaySettings({ ...deps, store: new InMemoryKeyValueStore() })).orders[0]!.paid).toEqual([fee, share]);
    // The same order kept again, as each press of Pay does, keeps them; a proof heard of later is added to its part.
    await savePaySettings({ ...deps, now: 103 }, { addOrder: order });
    await savePaySettings({ ...deps, now: 104 }, { paidPart: { order: order.order, part: { ...share, proof: "22".repeat(32) } } });
    await savePaySettings({ ...deps, now: 105 }, { paidPart: { order: order.order, part: { ...fee, proof: "" } } });
    expect((await loadPaySettings(deps)).orders[0]!.paid).toEqual([fee, { ...share, proof: "22".repeat(32) }]);
    // What a mint was about to be asked to pay, the same way: and refused where it couldn't be asked about later.
    const tried = { hash: "cc".repeat(32), role: "seller" as const, to: "", sats: 400, mint: "https://mint.example/Bitcoin", quote: "q-1", at: 1_800_000_000 };
    await savePaySettings({ ...deps, now: 105.1 }, { triedPart: { order: order.order, part: tried } });
    await savePaySettings({ ...deps, now: 105.2 }, { addOrder: order });
    expect((await loadPaySettings(deps)).orders[0]!.tried).toEqual([tried]);
    for (const part of [null, { ...tried, mint: "" }, { ...tried, mint: "mint.example" }, { ...tried, quote: "" }, { ...tried, quote: "a/b" }]) await expect(savePaySettings(deps, { triedPart: { order: order.order, part } })).rejects.toThrow();
    await expect(savePaySettings(deps, { triedPart: { order: "order_aaaaaaaaaaaaaaaa", part: tried } })).rejects.toThrow();
    // Let go, a payment heard of late doesn't bring it back.
    await savePaySettings({ ...deps, now: 106 }, { removeOrder: order.order });
    expect((await savePaySettings({ ...deps, now: 107 }, { paidPart: { order: order.order, part: fee } })).orders).toEqual([]);
    expect((await loadPaySettings(deps)).orders).toEqual([]);
    for (const part of [null, { ...fee, hash: "x" }, { ...fee, role: "me" }, { ...fee, sats: 0 }, { ...fee, sats: 1.5 }]) await expect(savePaySettings(deps, { paidPart: { order: order.order, part } })).rejects.toThrow();
  });

  it("keeps a purchase begun, before anything is paid, and lets it go when it is finished", async () => {
    const deps = { signer: new NostrSigner(generatePrivateKey()), store: new InMemoryKeyValueStore(), relays: fakeRelays() };
    const listing = `30078:${"cd".repeat(32)}:season pass`;
    const order = { listing, order: "order_0123456789abcdef", key: "k".repeat(32), service: "https://api.bitunlock.network", title: "Season pass", via: "https://world.example", client: "" };
    // No relay answers: it is kept in the browser all the same, which is what paying waits for.
    deps.relays.up = false;
    expect(await savePaySettings({ ...deps, now: 100 }, { addOrder: order })).toEqual({ limitSats: 1000, orders: [{ ...order, at: 100 }], unsaved: true });
    deps.relays.up = true;
    expect((await loadPaySettings(deps)).orders).toEqual([{ ...order, at: 100 }]);
    // Another device finds it, with the limit, which a change to one never loses for the other.
    await savePaySettings({ ...deps, now: 150 }, { limitSats: 10_000 });
    expect(await loadPaySettings({ ...deps, store: new InMemoryKeyValueStore() })).toEqual({ limitSats: 10_000, orders: [{ ...order, at: 100 }], unsaved: false });
    // One open order for a listing: a newer one takes its place.
    const newer = { ...order, order: "order_fedcba9876543210" };
    expect((await savePaySettings({ ...deps, now: 200 }, { addOrder: newer })).orders).toEqual([{ ...newer, at: 200 }]);
    expect((await savePaySettings({ ...deps, now: 300 }, { removeOrder: newer.order })).orders).toEqual([]);
    for (const bad of [{ addOrder: { ...order, order: "nope" } }, { addOrder: { ...order, listing: "x" } }, { addOrder: { ...order, key: "short" } }, { addOrder: { ...order, service: "not an address" } }, { addOrder: null }]) {
      await expect(savePaySettings(deps, bad)).rejects.toThrow();
    }
  });

  const order = (name: string) => ({ order: name, listing: `30078:${"cd".repeat(32)}:${name}`, key: "k".repeat(32), service: "https://api.bitunlock.network", title: name, via: "", client: "" });
  const tried = (hash: string, quote: string) => ({ hash: hash.repeat(64), role: "seller" as const, to: "", sats: 500, mint: "https://mint.example", quote, at: 1 });

  it("at a sign-in, sends what this account left unsent here, and never another account's", async () => {
    const [store, relays] = [new InMemoryKeyValueStore(), fakeRelays()];
    const [first, second] = [new NostrSigner(generatePrivateKey()), new NostrSigner(generatePrivateKey())];
    relays.up = false;
    await savePaySettings({ signer: first, store, relays }, { addOrder: order("order_kept-0000001") });
    await savePaySettings({ signer: first, store, relays }, { triedPart: { order: "order_kept-0000001", part: tried("c", "q1") } });
    relays.up = true;
    expect((await sendUnsent({ signer: second, store, relays })).orders).toEqual([]);
    expect(relays.events.size).toBe(0);
    expect((await sendUnsent({ signer: first, store, relays })).unsaved).toBe(false);
    expect([...relays.events.values()].map((event) => event.pubkey)).toEqual([first.getPublicKey()]);
    const elsewhere = await loadPaySettings({ signer: first, store: new InMemoryKeyValueStore(), relays });
    expect(elsewhere.orders[0]!.tried!.map((part) => part.quote)).toEqual(["q1"]);
    // Nothing unsent any more: no relay is asked.
    relays.queryQuorum = () => Promise.reject(new Error("asked"));
    expect((await sendUnsent({ signer: first, store, relays })).orders).toHaveLength(1);
  });

  it("adds what was tried here to newer settings from another device, and brings back no order with nothing in it", async () => {
    const [signer, relays] = [new NostrSigner(generatePrivateKey()), fakeRelays()];
    const [here, there] = [{ signer, store: new InMemoryKeyValueStore(), relays }, { signer, store: new InMemoryKeyValueStore(), relays }];
    const at = Date.now() / 1000;
    await savePaySettings({ ...here, now: at - 100 }, { addOrder: order("order_both-0000001") });
    relays.up = false;
    await savePaySettings({ ...here, now: at - 90 }, { triedPart: { order: "order_both-0000001", part: tried("c", "q1") } });
    await savePaySettings({ ...here, now: at - 80 }, { addOrder: order("order_empty-000001") });
    relays.up = true;
    await loadPaySettings(there);
    await savePaySettings({ ...there, now: at - 10 }, { limitSats: 10_000 });
    const joined = await sendUnsent(here);
    expect(joined.limitSats).toBe(10_000);
    expect(joined.orders.map((o) => [o.order, o.tried?.map((part) => part.quote)])).toEqual([["order_both-0000001", ["q1"]]]);
    expect((await loadPaySettings({ ...there, store: new InMemoryKeyValueStore() })).orders[0]!.tried).toHaveLength(1);
  });
});
