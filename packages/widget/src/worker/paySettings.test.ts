import { describe, expect, it } from "vitest";
import { NostrSigner } from "@bitlogin/core/account";
import { generatePrivateKey } from "@bitlogin/core/crypto";
import { InMemoryKeyValueStore } from "@bitlogin/core/storage";
import type { NostrEvent, NostrFilter, RelayPublishOutcome } from "@bitlogin/core/nostr";
import { laneFor } from "./lanes.js";
import { loadPaySettings, PAY_SETTINGS_D, nothingUnsent, savePaySettings, sendUnsent, type PaySettingsRelays, OPEN_ORDERS_MOST } from "./paySettings.js";
import { LaneQueue } from "./serialQueue.js";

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
    // Told without a relay, or their list of them, being asked: a sign-out just after opening waits for this answer.
    expect(await nothingUnsent({ signer: first, store })).toBeNull();
    expect(await nothingUnsent({ signer: second, store })).toMatchObject({ orders: [], unsaved: false });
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

  it("an entry that can't be read, or doesn't say it was sent, counts as unsent; another account's never does", async () => {
    const [store, relays] = [new InMemoryKeyValueStore(), fakeRelays()];
    const [first, second] = [new NostrSigner(generatePrivateKey()), new NostrSigner(generatePrivateKey())];
    const at = "bitlogin:pay-settings:v1:" + first.getPublicKey();
    const older = first.nip44Encrypt(first.getPublicKey(), JSON.stringify({ limitSats: 10_000, at: 100 }));
    for (const entry of ["not sealed at all", first.nip44Encrypt(first.getPublicKey(), "{}"), older]) {
      await store.set(at, entry);
      expect(await nothingUnsent({ signer: first, store })).toBeNull();
      expect(await nothingUnsent({ signer: second, store })).toMatchObject({ orders: [], unsaved: false });
    }
    expect(await nothingUnsent({ signer: first, store: { ...store, get: () => Promise.reject(new Error("closed")) } as never })).toBeNull();
    // The older version's, which never said whether it was sent: sent now, whole.
    expect(await sendUnsent({ signer: first, store, relays })).toMatchObject({ limitSats: 10_000, unsaved: false });
    expect((await loadPaySettings({ signer: first, store: new InMemoryKeyValueStore(), relays })).limitSats).toBe(10_000);
    expect(await nothingUnsent({ signer: first, store })).toMatchObject({ limitSats: 10_000 });
  });

  it("a sign-out waits for what is unsent to be sent, and for no relay where nothing is", async () => {
    const [signer, store, relays] = [new NostrSigner(generatePrivateKey()), new InMemoryKeyValueStore(), fakeRelays()];
    relays.up = false;
    await savePaySettings({ signer, store, relays }, { addOrder: order("order_kept-0000001") });
    relays.up = true;
    const [read, sent] = [relays.queryQuorum.bind(relays), relays.publishAll.bind(relays)];
    let answer = () => {};
    const slow = new Promise<void>((done) => (answer = done));
    const said: string[] = [];
    relays.queryQuorum = async (...args: Parameters<typeof read>) => (said.push("asked"), await slow, read(...args));
    relays.publishAll = async (...args: Parameters<typeof sent>) => (said.push("sent"), sent(...args));
    const queue = new LaneQueue();
    const open = async () => {
      const opening = queue.run(laneFor("paySettingsLoad"), async () => (await nothingUnsent({ signer, store })) ?? sendUnsent({ signer, store, relays }));
      await Promise.all([opening, queue.run(laneFor("logout"), async () => said.push("signed out"))]);
    };
    const first = open();
    await expect.poll(() => said).toEqual(["asked"]);
    answer();
    await first;
    expect(said).toEqual(["asked", "sent", "signed out"]);
    said.length = 0;
    await open();
    expect(said).toEqual(["signed out"]);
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

  const numbered = (n: number) => order(`order_new-${String(n).padStart(8, "0")}`);

  it("an unsent purchase with money in it stays, though another device has twenty newer ones with nothing in them", async () => {
    const [signer, relays] = [new NostrSigner(generatePrivateKey()), fakeRelays()];
    const [here, there] = [{ signer, store: new InMemoryKeyValueStore(), relays }, { signer, store: new InMemoryKeyValueStore(), relays }];
    const at = Date.now() / 1000;
    relays.up = false;
    await savePaySettings({ ...here, now: at - 500 }, { addOrder: order("order_money-000001") });
    await savePaySettings({ ...here, now: at - 499 }, { triedPart: { order: "order_money-000001", part: tried("c", "q1") } });
    relays.up = true;
    for (let i = 0; i < OPEN_ORDERS_MOST; i++) await savePaySettings({ ...there, now: at - 100 + i }, { addOrder: numbered(i) });
    const joined = (await sendUnsent(here)).orders;
    expect(joined).toHaveLength(OPEN_ORDERS_MOST);
    expect(joined.find((o) => o.order === "order_money-000001")?.tried).toHaveLength(1);
    // The oldest with nothing in it went, and what was sent and is read again says the same.
    expect(joined.some((o) => o.order === numbered(0).order)).toBe(false);
    expect(joined.some((o) => o.order === numbered(1).order)).toBe(true);
    expect((await loadPaySettings({ ...there, store: new InMemoryKeyValueStore() })).orders.map((o) => o.order)).toEqual(joined.map((o) => o.order));
  });

  it("one more purchase than are kept: the oldest with nothing in it goes, and one with money only where all have it", async () => {
    const deps = { signer: new NostrSigner(generatePrivateKey()), store: new InMemoryKeyValueStore(), relays: fakeRelays() };
    for (let i = 0; i < OPEN_ORDERS_MOST; i++) {
      await savePaySettings({ ...deps, now: 100 + i }, { addOrder: numbered(i) });
      if (i !== 3) await savePaySettings({ ...deps, now: 100 + i }, { triedPart: { order: numbered(i).order, part: tried("c", `q${i}`) } });
    }
    const names = async (n: number) => (await savePaySettings({ ...deps, now: 200 + n }, { addOrder: numbered(n) })).orders.map((o) => o.order);
    const more = await names(50);
    expect(more).toHaveLength(OPEN_ORDERS_MOST);
    expect(more).not.toContain(numbered(3).order);
    expect(more).toContain(numbered(0).order);
    // All have money in them: the oldest of those goes, and never the one about to be paid.
    await savePaySettings({ ...deps, now: 251 }, { triedPart: { order: numbered(50).order, part: tried("d", "q50") } });
    const last = await names(51);
    expect(last).not.toContain(numbered(0).order);
    expect(last).toContain(numbered(51).order);
    expect(last).toHaveLength(OPEN_ORDERS_MOST);
  });
});
