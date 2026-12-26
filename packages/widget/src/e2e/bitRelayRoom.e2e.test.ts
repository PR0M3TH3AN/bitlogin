/** Signing in at BitRelay for the room a person claimed there (worker/bitRelayRoom.ts). Stand-in relays only, no browser. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { generatePrivateKey, getPublicKeyHex } from "@bitlogin/core/crypto";
import { RelayConnection, RelayPool, signNostrEvent, type NostrEvent } from "@bitlogin/core/nostr";
import { MockRelay } from "../../../core/src/test-support/mockRelay.js";
import { NostrSigner } from "@bitlogin/core/account";
import { sealAccount } from "../worker/accountHandoff.js";
import { RelayKeeper } from "../worker/relayKeeper.js";
import { BitRelayRoom } from "../worker/bitRelayRoom.js";

const ASKS = "auth-required: sign in as the author to use your BitLogin allowance";
const T = 1_790_000_000;
const settings = (key: Uint8Array, at = T, d = "bitlogin-pay-settings"): NostrEvent => signNostrEvent({ pubkey: getPublicKeyHex(key), kind: 30078, created_at: at, tags: [["d", d]], content: "sealed" }, key);

describe("signing in at BitRelay", () => {
  const relays: MockRelay[] = [];
  const start = async () => {
    const relay = Object.assign(await MockRelay.start(), { asksSignIn: ASKS });
    relays.push(relay);
    return relay;
  };
  afterEach(async () => void (await Promise.all(relays.splice(0).map((r) => r.close()))));

  /** The worker's own arrangement: one kept connection to each relay, and the room for BitRelay's alone. */
  const worker = (bitrelay: string) => {
    const now: { key: Uint8Array | null; person: boolean; used: boolean | Error; hold: Promise<void> | null } = { key: null, person: true, used: true, hold: null };
    const room = new BitRelayRoom({
      url: bitrelay,
      person: () => (now.key && now.person ? getPublicKeyHex(now.key) : null),
      key: () => now.key,
      used: async () => {
        await now.hold;
        if (now.used instanceof Error) throw now.used;
        return now.used;
      },
      relays: () => ({ queryQuorum: async () => ({ outcomes: [] }) }),
      send: async () => ({ ok: true, message: "" }),
      usage: async () => null
    });
    const keeper = new RelayKeeper(3000, Date.now, (url, ms) => new RelayConnection(url, { connectTimeoutMs: ms, ...(url === bitrelay ? { signInAs: room.signInAs } : {}) }));
    const save = async (event: NostrEvent, urls = [bitrelay]) =>
      (await new RelayPool(urls, { connectionFor: keeper.connectionFor, notWaitedFor: keeper.notWaitedFor, heard: keeper.heard }).publishAll(event, 2000)).map((o) => o.result.ok);
    const leave = () => (keeper.closeAll(), room.clear());
    return { now, room, save, leave };
  };

  it("happens where it refuses a record for want of it, as the person, once for all their records", async () => {
    const relay = await start();
    const w = worker(relay.url);
    w.now.key = generatePrivateKey();
    const me = w.now.key;
    expect(await Promise.all([1, 2, 3].map((n) => w.save(settings(me, T, `bitlogin-receipt:${n}`))))).toEqual([[true], [true], [true]]);
    expect(await w.save(settings(me))).toEqual([true]);
    expect(relay.signedInAs).toEqual([getPublicKeyHex(me)]);
    expect(relay.storedEvents()).toHaveLength(4);
    w.leave();
  });

  it("never happens at another relay that asks for it", async () => {
    const [relay, other] = [await start(), await start()];
    const w = worker(relay.url);
    w.now.key = generatePrivateKey();
    expect((await w.save(settings(w.now.key), [relay.url, other.url])).sort()).toEqual([false, true]);
    expect(other.signedInAs).toEqual([]);
    expect(other.storedEvents()).toHaveLength(0);
    w.leave();
  });

  it("never happens for a guest or a headset's own key, where BitRelay isn't used, or where that can't be read", async () => {
    const relay = await start();
    const w = worker(relay.url);
    w.now.key = generatePrivateKey();
    const event = settings(w.now.key);
    w.now.person = false;
    expect(await w.save(event)).toEqual([false]);
    w.now.person = true;
    w.now.used = false;
    expect(await w.save(event)).toEqual([false]);
    w.now.used = new Error("no relay answered");
    expect(await w.save(event)).toEqual([false]);
    // Nor for a record somebody else signed.
    w.now.used = true;
    expect(await w.save(settings(generatePrivateKey()))).toEqual([false]);
    expect(relay.signedInAs).toEqual([]);
    // A no is asked again: the choice may only have been unreadable.
    expect(await w.save(event)).toEqual([true]);
    w.leave();
  });

  it("is only ever with the key that signed the record, whatever the connection is handed", async () => {
    const relay = await start();
    const [mine, others] = [generatePrivateKey(), generatePrivateKey()];
    for (const handed of [others, new Uint8Array(32), null]) {
      const connection = new RelayConnection(relay.url, { signInAs: async () => handed });
      expect((await connection.publish(settings(mine), 2000)).ok).toBe(false);
      connection.close();
    }
    expect(relay.signedInAs).toEqual([]);
  });

  it("is never as the person before, after another account signs in, also where the change comes in the middle", async () => {
    const relay = await start();
    const w = worker(relay.url);
    const [first, second] = [generatePrivateKey(), generatePrivateKey()];
    w.now.key = first;
    expect(await w.save(settings(first))).toEqual([true]);
    w.leave();
    w.now.key = second;
    expect(await w.save(settings(second))).toEqual([true]);
    expect(relay.signedInAs).toEqual([first, second].map(getPublicKeyHex));
    // The second's save is refused, and while their choice is read the first signs in again.
    w.leave();
    let go = () => {};
    w.now.hold = new Promise((resolve) => (go = resolve));
    const late = w.save(settings(second, T + 1)).catch(() => [false]);
    await vi.waitFor(() => expect(relay.sentTimes).toBe(5));
    w.leave();
    w.now.key = first;
    go();
    expect(await late).toEqual([false]);
    expect(relay.signedInAs).toHaveLength(2);
    w.leave();
  });
});

/** BitLogin's own worker, whole. BitRelay's address leads to the stand-in, and every other address must be one. */
describe("BitLogin's worker", () => {
  const BITRELAY = "wss://relay.bitblocks.network";
  const HERE = "https://bitlogin.network";
  const RealSocket = globalThis.WebSocket;
  const relays: MockRelay[] = [];
  const outside: string[] = [];
  let signOut: () => Promise<unknown> = async () => undefined;
  afterEach(async () => {
    // Signed out, it does nothing more: a later test counts what is asked.
    await signOut();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    await Promise.all(relays.splice(0).map((r) => r.close()));
    expect(outside.splice(0), "addresses reached that aren't stand-ins").toEqual([]);
  });

  const start = async (account: Uint8Array, held: Record<string, object> = {}) => {
    const [bitrelay, a, b] = [await MockRelay.start(), await MockRelay.start(), await MockRelay.start()];
    relays.push(bitrelay, a, b);
    // The second asks for a sign-in too: it must never get one.
    bitrelay.asksSignIn = b.asksSignIn = ASKS;
    const me = new NostrSigner(account.slice());
    const pool = new RelayPool([a.url]);
    for (const [d, body] of Object.entries(held)) await pool.publishAll(me.signEvent({ kind: 30078, created_at: Math.floor(Date.now() / 1000) - 60, tags: [["d", d]], content: me.nip44Encrypt(me.getPublicKey(), JSON.stringify(body)) }));
    pool.closeAll();
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      asked.push(String(url));
      return new Response(JSON.stringify({ account: { enrolled: true }, live: { bytes: 2_000_000, limitBytes: 10_000_000 }, daily: { events: 200, limit: 1000 } }));
    });
    vi.resetModules();
    const waiting = new Map<string, (answer: { ok: boolean; result?: unknown; error?: string }) => void>();
    const location = { origin: HERE, hostname: "bitlogin.network", protocol: "https:", href: `${HERE}/` };
    let hear: ((e: unknown) => void) | null = null;
    vi.stubGlobal("location", location);
    vi.stubGlobal("WebSocket", class extends RealSocket {
      constructor(url: string) {
        const to = url.replace(/\/$/u, "") === BITRELAY ? bitrelay.url : url;
        if (!to.startsWith("ws://127.0.0.1:")) outside.push(url);
        super(to.startsWith("ws://127.0.0.1:") ? to : "ws://127.0.0.1:1");
      }
    });
    vi.stubGlobal("self", {
      location,
      addEventListener: (what: string, on: (e: unknown) => void) => void (what === "message" && (hear = on)),
      postMessage: (m: { id?: string }) => void (m.id && waiting.get(m.id)?.(m as never))
    });
    // Node has no IndexedDB: this worker's store is kept in memory.
    const { IndexedDbKeyValueStore: Store } = await import("../storage/indexedDbStore.js");
    const box = new Map<string, string>();
    const device = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    vi.spyOn(Store.prototype, "get").mockImplementation(async (key) => box.get(key));
    vi.spyOn(Store.prototype, "set").mockImplementation(async (key, value) => void box.set(key, value));
    vi.spyOn(Store.prototype, "delete").mockImplementation(async (key) => void box.delete(key));
    vi.spyOn(Store.prototype, "keys").mockImplementation(async (prefix) => [...box.keys()].filter((key) => key.startsWith(prefix)));
    vi.spyOn(Store.prototype, "getOrCreateDeviceKey").mockImplementation(async () => device);
    await import("../worker/cryptoWorker.js");
    let n = 0;
    const ask = (action: string, payload: unknown = {}) =>
      new Promise<{ ok: boolean; result?: unknown; error?: string }>((answer) => {
        const id = `t${n++}`;
        waiting.set(id, answer);
        hear!({ data: { id, action, payload } });
      });
    signOut = () => ask("logout");
    const urls = [BITRELAY, a.url, b.url];
    await ask("configure", { vaultRelayUrls: urls, discoveryRelayUrls: urls });
    const begun = (await ask("handoffBegin")).result as { recipientPublicKey: string };
    const login = settings(generatePrivateKey());
    const whole = { everydayPrivateKey: account.slice(), accountId: "a-test", recoveryPublicKey: login.pubkey, activeCredentialEvent: login, activeRecoveryEvent: login };
    expect(await ask("accountAccept", { sealed: sealAccount(whole, begun.recipientPublicKey, HERE, Date.now() / 1000) })).toMatchObject({ ok: true, result: { session: "kept" } });
    return { ask, asked, bitrelay, a, b };
  };
  /** A purchase begun, which the pay settings remember: made up, and paid by nobody. Raising the limit would ask for the password first. */
  const SAVED = { addOrder: { listing: `30078:${"cd".repeat(32)}:a-lantern`, order: "order_0123456789abcdef", key: "k".repeat(32), service: "https://api.bitunlock.network", title: "A lantern", via: "", client: "" } };
  const kept = (relay: MockRelay, me: string) => relay.storedEvents().filter((e) => e.pubkey === me && e.tags.some((t) => t[1] === "bitlogin-pay-settings"));

  it("signs in to BitRelay where a save is refused for want of it, and to no other relay", async () => {
    const account = generatePrivateKey();
    const me = getPublicKeyHex(account);
    const w = await start(account);
    const said = await w.ask("paySettingsSave", SAVED);
    expect(said, JSON.stringify(said)).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(kept(w.bitrelay, me)).toHaveLength(1), { timeout: 8000 });
    expect(w.bitrelay.signedInAs).toEqual([me]);
    expect(w.b.signedInAs).toEqual([]);
  }, 20_000);

  it("doesn't where the person stopped using BitRelay", async () => {
    const account = generatePrivateKey();
    const w = await start(account, { "bitlogin-relays": { stopped: [BITRELAY], added: [], left: [], at: Math.floor(Date.now() / 1000) - 60 } });
    await w.ask("paySettingsSave", SAVED);
    await vi.waitFor(() => expect(w.bitrelay.sentTimes).toBeGreaterThan(0), { timeout: 8000 });
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(w.bitrelay.signedInAs).toEqual([]);
    expect(kept(w.a, getPublicKeyHex(account))).toHaveLength(1);
  }, 20_000);

  it("brings it what it missed before, by itself, once the record is read", async () => {
    const account = generatePrivateKey();
    const me = getPublicKeyHex(account);
    const w = await start(account, { "bitlogin-pay-settings": { limitSats: 10_000, orders: [], at: Math.floor(Date.now() / 1000) - 60 } });
    expect(kept(w.bitrelay, me)).toHaveLength(0);
    expect((await w.ask("paySettingsLoad")).result).toMatchObject({ limitSats: 10_000 });
    await vi.waitFor(() => expect(kept(w.bitrelay, me)).toHaveLength(1), { timeout: 12_000 });
    expect(kept(w.bitrelay, me)[0]!.id).toBe(kept(w.a, me)[0]!.id);
    expect(w.asked).toEqual(["https://relay.bitblocks.network/v1/me/usage"]);
    expect([w.bitrelay.signedInAs, w.b.signedInAs]).toEqual([[me], []]);
  }, 25_000);
});
