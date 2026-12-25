import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocketServer, type WebSocket as Socket } from "ws";
import { generatePrivateKey, getPublicKeyHex } from "@bitlogin/core/crypto";
import { matchesNostrFilter, signNostrEvent, verifyNostrEvent, type NostrEvent, type NostrFilter } from "@bitlogin/core/nostr";
import { getConversationKey } from "@bitlogin/core/crypto";
import { sealSave } from "../embedded/saves.js";
import { sealHandoff } from "./handoff.js";
import { bytesOf, LEAVE_BYTES, neverSent, readCount, stillStands } from "./worldSends.js";

/**
 * A world's saves sent to BitRelay signed in as the person (worldSends.ts), through BitLogin's own worker, whole.
 * BitRelay is a stand-in on this machine with BitRelay's own rules and words (its store.ts, hub.ts and refusals.ts):
 * the public room is used up, and the room the person claimed counts only on a connection signed in as them.
 */
const BITRELAY = "wss://relay.bitblocks.network";
const HERE = "https://bitlogin.network";
const FORGE = "https://forge.bitblocks.network";
const PUBLIC = 2_000_000;
const RealSocket = globalThis.WebSocket;
const d = (e: { tags: string[][] }) => e.tags.find((t) => t[0] === "d")?.[1] ?? "";

class BitRelay {
  readonly held = new Map<string, NostrEvent>();
  /** Storage used by everything else of theirs. */
  used = 2_500_000;
  limit = 10_000_000;
  events = 100;
  daily = 1000;
  enrolled = true;
  /** Records sent, taken or not; and refused for want of a sign-in. */
  sent: string[] = [];
  unsigned = 0;
  signedInAs: string[] = [];
  /** The connection drops at these records sent: before it is kept, or after, with no answer either way. */
  drops = new Map<number, "before" | "after">();
  slowDown = 0;
  /** Addresses deleted, each with the deletion's time: nothing older is stored there again (its events_suppressed). */
  readonly gone = new Map<string, number>();
  /** Asked nothing back: the relay is up, and never answers a question. */
  silent = false;
  counted = 0;
  private constructor(private readonly server: WebSocketServer) {
    server.on("connection", (socket) => this.serve(socket));
  }
  static start = () =>
    new Promise<BitRelay>((done) => {
      const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
      server.on("listening", () => done(new BitRelay(server)));
    });
  get url() {
    return `ws://127.0.0.1:${(this.server.address() as { port: number }).port}`;
  }
  get bytes() {
    return this.used + [...this.held.values()].reduce((n, e) => n + bytesOf(e), 0);
  }
  usage() {
    this.counted++;
    return { account: { enrolled: this.enrolled }, live: { bytes: this.bytes, limitBytes: this.enrolled ? this.limit : PUBLIC }, daily: { events: this.events, limit: this.daily } };
  }
  /** What the relay itself says no with, whoever asks. */
  itself = "";
  private take(e: NostrEvent, signedIn: boolean): [boolean, string] {
    if (this.itself) return [false, this.itself];
    const old = this.held.get(d(e));
    if (old?.id === e.id) return [true, "duplicate: already have this event"];
    if (old && old.created_at > e.created_at) return [true, "duplicate: a newer version is already stored"];
    if ((this.gone.get(d(e)) ?? -1) >= e.created_at) return [false, "blocked: deleted by its author"];
    const adds = bytesOf(e) - (old ? bytesOf(old) : 0);
    if (!signedIn && this.enrolled && adds > 0 && this.bytes + adds > PUBLIC) return this.unsigned++, [false, "auth-required: sign in as the author to use your BitLogin allowance"];
    if (adds > 0 && this.bytes + adds > this.limit) return [false, "restricted: your 10 MB on BitRelay is full. Delete old records at https://relay.bitblocks.network/account"];
    if (this.events >= this.daily) return [false, "rate-limited: 1,000 new records today on BitRelay; more after 00:00 UTC"];
    this.held.set(d(e), e);
    this.events++;
    return [true, ""];
  }
  private serve(socket: Socket) {
    const challenge = `c-${this.signedInAs.length}-${this.sent.length}`;
    let as = "";
    const say = (...m: unknown[]) => socket.send(JSON.stringify(m));
    socket.on("message", (raw) => {
      const [type, a, b] = JSON.parse(String(raw)) as [string, never, never];
      if (type === "AUTH") {
        const e = a as NostrEvent;
        const good = verifyNostrEvent(e) && e.kind === 22242 && e.tags.some((t) => t[0] === "challenge" && t[1] === challenge) && e.tags.some((t) => t[0] === "relay" && t[1] === BITRELAY);
        if (good) this.signedInAs.push((as = e.pubkey));
        return say("OK", e.id, good, good ? "" : "invalid: no");
      }
      if (type === "EVENT") {
        const e = a as NostrEvent;
        this.sent.push(e.id);
        const drop = this.drops.get(this.sent.length);
        if (drop === "before") return socket.terminate();
        if (this.slowDown > 0) return this.slowDown--, say("OK", e.id, false, "rate-limited: slow down");
        const [ok, words] = this.take(e, as === e.pubkey);
        if (drop === "after") return socket.terminate();
        if (words.startsWith("auth-required:")) say("AUTH", challenge);
        return say("OK", e.id, ok, words);
      }
      if (type === "REQ" && !this.silent) {
        for (const e of this.held.values()) if (matchesNostrFilter(e, b as NostrFilter)) say("EVENT", a, e);
        say("EOSE", a);
      }
    });
  }
  stop = () => new Promise((done) => (this.server.clients.forEach((c) => c.terminate()), this.server.close(done)));
}

const outside: string[] = [];
let relay: BitRelay;
/** Another relay the person uses, where a test gives them one. */
const OTHER = "wss://other.example";
let other: BitRelay | null = null;
/** What the browser keeps, where a test loads the page again. */
let disk: Map<string, string> | null = null;
let deviceKey: CryptoKey | undefined;
let signOut: () => Promise<unknown> = async () => undefined;
afterEach(async () => {
  await signOut();
  signOut = async () => undefined;
  await relay?.stop();
  await other?.stop();
  other = disk = null;
  vi.unstubAllGlobals();
  expect(outside.splice(0), "addresses reached that aren't stand-ins").toEqual([]);
});

/** BitLogin's worker in its frame inside the Forge, at `here`. Relays: BitRelay's stand-in alone. */
async function frame(account: Uint8Array, also: { app?: true; guest?: true; here?: string; usage?: () => unknown; again?: true } = {}) {
  if (!also.again) relay = await BitRelay.start();
  vi.resetModules();
  const here = also.here ?? HERE;
  const location = { origin: here, hostname: new URL(here).hostname, protocol: new URL(here).protocol, href: `${here}/` };
  const waiting = new Map<string, (answer: { ok: boolean; result?: unknown; error?: string }) => void>();
  let hear: ((e: unknown) => void) | null = null;
  const asked: string[] = [];
  vi.stubGlobal("location", location);
  vi.stubGlobal("fetch", async (url: string) => (asked.push(String(url)), new Response(JSON.stringify(also.usage ? also.usage() : relay.usage()))));
  vi.stubGlobal("WebSocket", class extends RealSocket {
    constructor(url: string) {
      const at = url.replace(/\/$/u, "");
      const to = at === BITRELAY ? relay.url : at === OTHER && other ? other.url : url;
      if (!to.startsWith("ws://127.0.0.1:")) outside.push(url);
      super(to.startsWith("ws://127.0.0.1:") ? to : "ws://127.0.0.1:1");
    }
  });
  vi.stubGlobal("self", {
    location,
    addEventListener: (what: string, on: (e: unknown) => void) => void (what === "message" && (hear = on)),
    postMessage: (m: { id?: string }) => void (m.id && waiting.get(m.id)?.(m as never))
  });
  if (disk) {
    const kept = disk;
    const { IndexedDbKeyValueStore: Store } = await import("../storage/indexedDbStore.js");
    vi.spyOn(Store.prototype, "get").mockImplementation(async (key) => kept.get(key));
    vi.spyOn(Store.prototype, "set").mockImplementation(async (key, value) => void kept.set(key, value));
    vi.spyOn(Store.prototype, "delete").mockImplementation(async (key) => void kept.delete(key));
    vi.spyOn(Store.prototype, "keys").mockImplementation(async (prefix) => [...kept.keys()].filter((key) => key.startsWith(prefix)));
    vi.spyOn(Store.prototype, "getOrCreateDeviceKey").mockImplementation(async () => (deviceKey ??= await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"])));
  }
  await import("./cryptoWorker.js");
  let n = 0;
  const ask = (action: string, payload: unknown = {}) =>
    new Promise<{ ok: boolean; result?: unknown; error?: string }>((answer) => {
      const id = `t${n++}`;
      waiting.set(id, answer);
      hear!({ data: { id, action, payload } });
    });
  signOut = () => ask("logout");
  await ask("configure", { vaultRelayUrls: other ? [BITRELAY, OTHER] : [BITRELAY], discoveryRelayUrls: [BITRELAY] });
  const send = async (event: NostrEvent) => (await ask("relayPublish", { event })).result;
  const earlier = async (event: NostrEvent) => (await ask("relayPublish", { event, earlier: true })).result;
  if (also.again) {
    expect(await ask("signerRestore", { site: FORGE })).toMatchObject({ ok: true, result: { restored: true } });
    return { ask, asked, send, earlier };
  }
  const begun = (await ask("handoffBegin")).result as { recipientPublicKey: string };
  const app = also.app ? { site: FORGE, permissions: { name: "Forge", sign: [1] } } : undefined;
  expect(await ask("handoffAccept", sealHandoff(account, begun.recipientPublicKey, generatePrivateKey(), app, { site: FORGE, ...(disk ? { remember: true } : {}) }))).toMatchObject({ ok: true });
  if (disk) expect(await ask("signerKeep", { site: FORGE, until: NOW + 86_400 })).toMatchObject({ ok: true, result: { kept: true } });
  return { ask, asked, send, earlier };
}
const NOW = Math.floor(Date.now() / 1000);
/** Saves as this frame signs them: sealed there, and only their size and address matter here. */
const save = (key: Uint8Array, slot: string, size = 20_000, at = NOW): NostrEvent => signNostrEvent({ pubkey: getPublicKeyHex(key), kind: 37304, created_at: at, tags: [["d", slot]], content: "x".repeat(size) }, key);
const fifty = (key: Uint8Array) => Array.from({ length: 50 }, (_, n) => save(key, `piece-${n}`));

it("reads BitRelay's count strictly", () => {
  const good = { account: { enrolled: true }, live: { bytes: 4_000_000, limitBytes: 10_000_000 }, daily: { events: 100, limit: 1000 } };
  expect(readCount(good, 7)).toEqual({ at: 7, bytes: 6_000_000, today: 700 });
  expect(readCount({ ...good, account: { enrolled: false }, paid: { plan: "large" } }, 7)).toMatchObject({ bytes: 6_000_000 });
  expect(readCount({ ...good, account: { enrolled: false } }, 7)).toBe("unclaimed");
  for (const no of [null, "x", {}, { ...good, live: undefined }, { ...good, daily: { events: "1", limit: 1000 } }]) expect(readCount(no, 7)).toBeNull();
});

describe("a world's saves, where the public room on BitRelay is used up", () => {
  it("all 50 records of one save are kept, by one sign-in, and each ok is one BitRelay has", async () => {
    const key = generatePrivateKey();
    const w = await frame(key);
    const pieces = fifty(key);
    const said = await Promise.all(pieces.map(w.send));
    expect(relay.unsigned).toBe(1);
    expect(relay.signedInAs).toEqual([getPublicKeyHex(key)]);
    expect(said).toEqual(pieces.map(() => ({ ok: true })));
    expect([...relay.held.values()].map((e) => e.id)).toEqual(pieces.map((e) => e.id));
    // BitRelay's count is read once, not for every record.
    expect(w.asked).toEqual(["https://relay.bitblocks.network/v1/me/usage"]);
  }, 30_000);

  it("all 50 are kept, too, where the connection drops in between, before a record is kept and after", async () => {
    const key = generatePrivateKey();
    const w = await frame(key);
    // The first drop comes as the refused record is sent again, right after the sign-in.
    relay.drops = new Map([[2, "before"], [20, "after"], [35, "before"]]);
    const pieces = fifty(key);
    const said = await Promise.all(pieces.map(w.send));
    expect(said).toEqual(pieces.map(() => ({ ok: true })));
    expect(new Set([...relay.held.values()].map((e) => e.id))).toEqual(new Set(pieces.map((e) => e.id)));
    expect(relay.signedInAs).toHaveLength(4);
    // Nothing counted twice.
    expect(relay.events).toBe(150);
  }, 40_000);

  it("where the claimed room runs out in the middle, no record is said to be kept that isn't there", async () => {
    const key = generatePrivateKey();
    const w = await frame(key);
    relay.used = relay.limit - LEAVE_BYTES - 10 * bytesOf(save(key, "piece-00")) - 500;
    const pieces = fifty(key);
    const said = (await Promise.all(pieces.map(w.send))) as { ok: boolean; why?: string }[];
    expect(said.filter((s) => s.ok)).toHaveLength(10);
    expect(said.slice(10)).toEqual(pieces.slice(10).map(() => ({ ok: false, why: "full" })));
    pieces.forEach((e, n) => expect(relay.held.get(d(e))?.id === e.id, `piece ${n}`).toBe(said[n]!.ok));
    // What BitLogin's own records need is still there.
    expect(relay.limit - relay.bytes).toBeGreaterThanOrEqual(LEAVE_BYTES);
    // One that replaces another and doesn't grow still goes; one that grows doesn't; and once there is room, it does.
    expect(await w.send(save(key, "piece-0", 19_000, NOW + 1))).toEqual({ ok: true });
    const grown = save(key, "piece-1", 30_000, NOW + 1);
    expect(await w.send(grown)).toEqual({ ok: false, why: "full" });
    relay.used -= 1_000_000;
    expect(await w.send(grown)).toEqual({ ok: true });
  }, 30_000);

  it("BitRelay's own no is passed on in its words, never as an ok", async () => {
    const key = generatePrivateKey();
    // The count says there is room, and BitRelay finds there isn't.
    const w = await frame(key, { usage: () => ({ account: { enrolled: true }, live: { bytes: 0, limitBytes: 10_000_000 }, daily: { events: 0, limit: 1000 } }) });
    relay.used = relay.limit;
    expect(await w.send(save(key, "a"))).toEqual({ ok: false, why: "full", said: expect.stringMatching(/^restricted: your 10 MB on BitRelay is full/u) });
    relay.used = 2_500_000;
    relay.events = 1000;
    expect(await w.send(save(key, "b"))).toEqual({ ok: false, why: "limited", said: expect.stringMatching(/^rate-limited: 1,000 new records today/u) });
    expect(relay.held.size).toBe(0);
  });

  it("a relay that is full itself is never told as the person's own room", async () => {
    const key = generatePrivateKey();
    const w = await frame(key);
    for (const [itself, why] of [
      ["restricted: the relay is full for today; try again tomorrow", "limited"],
      ["restricted: the relay is full; we're adding room", "offline"]
    ] as const) {
      relay.itself = itself;
      expect(await w.send(save(key, why))).toEqual({ ok: false, why, said: itself });
    }
  });

  it("stops at four fifths of the day's records, and says so without sending", async () => {
    const key = generatePrivateKey();
    const w = await frame(key);
    relay.events = 798;
    const said = [];
    for (const slot of ["a", "b", "c"]) said.push(await w.send(save(key, slot, 100)));
    expect(said).toEqual([{ ok: true }, { ok: true }, { ok: false, why: "limited" }]);
    expect(relay.sent).toHaveLength(3); // The first went twice: refused, then signed in.
  });

  it("asked to slow down, waits and sends it once more; a second time is its answer", async () => {
    const key = generatePrivateKey();
    const w = await frame(key);
    relay.slowDown = 1;
    expect(await w.send(save(key, "a"))).toEqual({ ok: true });
    relay.slowDown = 2;
    expect(await w.send(save(key, "b"))).toEqual({ ok: false, said: "rate-limited: slow down" });
  });

  it("the same record is asked for three times at most", async () => {
    const key = generatePrivateKey();
    const w = await frame(key);
    const one = save(key, "a");
    const said = [];
    for (let i = 0; i < 4; i++) said.push(await w.send(one));
    expect(said).toEqual([{ ok: true }, { ok: true }, { ok: true }, { ok: false, why: "limited" }]);
  });
});

/** A save as BitLogin seals it for a world, signed. */
const sealed = (key: Uint8Array, slot = "main", o: { world?: string; at?: number; data?: string } = {}): NostrEvent => {
  const pubkey = getPublicKeyHex(key);
  const made = sealSave({ conversationKey: getConversationKey(key, pubkey), world: o.world ?? FORGE, slot, data: o.data ?? "words", nowSeconds: o.at ?? NOW - 7200 })!;
  return signNostrEvent({ pubkey, ...made }, key);
};
const deletion = (key: Uint8Array, tags: string[][], at = NOW - 3600) => signNostrEvent({ pubkey: getPublicKeyHex(key), kind: 5, created_at: at, tags, content: "" }, key);

describe("a save from before the page was loaded again", () => {
  const person = async () => {
    other = await BitRelay.start();
    const key = generatePrivateKey();
    return { key, w: await frame(key) };
  };

  it("goes, where it is this world's own", async () => {
    const { key, w } = await person();
    const one = sealed(key);
    expect(await w.earlier(one)).toEqual({ ok: true });
    expect(relay.held.get(d(one))?.id).toBe(one.id);
  });

  it("never another world's, another person's, a changed one, another kind, or one moved to another address", async () => {
    const { key, w } = await person();
    const one = sealed(key);
    const moved = signNostrEvent({ pubkey: one.pubkey, kind: one.kind, created_at: one.created_at, tags: [["d", d(sealed(key, "second"))]], content: one.content }, key);
    const note = signNostrEvent({ pubkey: one.pubkey, kind: 1, created_at: one.created_at, tags: one.tags, content: one.content }, key);
    const byte = { ...one, content: (one.content.startsWith("A") ? "B" : "A") + one.content.slice(1) };
    const resigned = signNostrEvent({ pubkey: one.pubkey, kind: one.kind, created_at: one.created_at, tags: one.tags, content: byte.content }, key);
    for (const no of [sealed(key, "main", { world: "https://bitportal.network" }), sealed(generatePrivateKey()), byte, resigned, moved, note]) expect(await w.earlier(no)).toEqual({ ok: false, why: "not-ours" });
    expect(relay.sent).toEqual([]);
  });

  it("nothing deleted comes back, by its id or its address, whichever relay knows", async () => {
    const { key, w } = await person();
    const [a, b, c] = [sealed(key, "a"), sealed(key, "b"), sealed(key, "c")];
    const address = (e: NostrEvent) => `${e.kind}:${e.pubkey}:${d(e)}`;
    other!.held.set("1", deletion(key, [["e", a.id]]));
    other!.held.set("2", deletion(key, [["a", address(b)]]));
    for (const no of [a, b]) expect(await w.earlier(no)).toEqual({ ok: false, why: "not-ours" });
    expect(relay.sent).toEqual([]);
    // A deletion no relay hands out any more: BitRelay still knows, and its no is passed on.
    relay.gone.set(d(c), NOW - 3600);
    expect(await w.earlier(c)).toEqual({ ok: false, said: "blocked: deleted by its author" });
    expect(relay.held.size).toBe(0);
    // One made after the deletion is no part of it.
    expect(await w.earlier(sealed(key, "b", { at: NOW - 1800 }))).toEqual({ ok: true });
  });

  it("an older one never goes where any relay of theirs has a newer one, though BitRelay has none", async () => {
    const { key, w } = await person();
    const [old, newer] = [sealed(key), sealed(key, "main", { at: NOW - 60 })];
    other!.held.set("newer", newer);
    expect(await w.earlier(old)).toEqual({ ok: false, why: "not-ours" });
    expect(relay.sent).toEqual([]);
    expect(await w.earlier(newer)).toEqual({ ok: true });
  });

  it("nor where no other relay answers what became of it", async () => {
    const { key, w } = await person();
    other!.silent = true;
    expect(await w.earlier(sealed(key))).toEqual({ ok: false, why: "offline" });
    expect(relay.sent).toEqual([]);
  }, 20_000);

  it("a page that loads itself again and again has the same one sent three times an hour, and sixty in all", async () => {
    disk = new Map();
    const { key, w } = await person();
    const one = sealed(key);
    expect(await w.earlier(one)).toEqual({ ok: true });
    const said = [];
    for (let i = 0; i < 3; i++) said.push(await (await frame(key, { again: true })).earlier(one));
    expect(said).toEqual([{ ok: true }, { ok: true }, { ok: false, said: "rate-limited: too many older saves this hour" }]);
    // The rest of the hour's sixty, over one more loading: four are used, one of them by the same one's fourth.
    const before = relay.events;
    const last = await frame(key, { again: true });
    const more = (await Promise.all(Array.from({ length: 80 }, (_, n) => last.earlier(sealed(key, `s${n}`))))) as { ok: boolean }[];
    expect(more.filter((m) => m.ok)).toHaveLength(56);
    expect(relay.events - before).toBe(56);
    // What the browser keeps of it: one count for each that went, however many were asked for, and none after the hour.
    const counts = () => [...disk!.keys()].filter((key) => key.includes(":earlier-"));
    expect(counts()).toHaveLength(57);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 3_601_000 });
    try {
      expect(await last.earlier(sealed(key, "later"))).toEqual({ ok: true });
      await vi.waitFor(() => expect(counts()).toHaveLength(1));
    } finally {
      vi.useRealTimers();
    }
  }, 40_000);

  it("keeps BitLogin's own share of the room and the day, as for any other", async () => {
    const { key, w } = await person();
    relay.events = 800;
    expect(await w.earlier(sealed(key))).toEqual({ ok: false, why: "limited" });
    expect(relay.sent).toEqual([]);
  });
});

it("a deletion counts by its author, and by address only for what is not newer than it", () => {
  const key = generatePrivateKey();
  const one = sealed(key);
  const a = `37304:${one.pubkey}:${d(one)}`;
  expect(stillStands(one, [one], [])).toBe(true);
  expect(stillStands(one, [], [deletion(key, [["a", a]], one.created_at)])).toBe(false);
  expect(stillStands(one, [], [deletion(key, [["a", a]], one.created_at - 1)])).toBe(true);
  expect(stillStands(one, [], [deletion(key, [["e", one.id]], one.created_at - 1)])).toBe(false);
  expect(stillStands(one, [sealed(generatePrivateKey(), "main", { at: NOW })], [deletion(generatePrivateKey(), [["e", one.id], ["a", a]])])).toBe(true);
});

describe("what isn't sent", () => {
  it("another's record, a changed one, a private message or a live kind", async () => {
    const key = generatePrivateKey();
    const w = await frame(key);
    const mine = save(key, "a");
    const live = [1059, 20_001, 22_242].map((kind) => signNostrEvent({ pubkey: getPublicKeyHex(key), kind, created_at: NOW, tags: [], content: "" }, key));
    for (const event of [save(generatePrivateKey(), "a"), { ...mine, content: "y" }, ...live]) expect(await w.send(event as NostrEvent)).toEqual({ ok: false, why: "not-ours" });
    expect(relay.sent).toEqual([]);
    expect([1, 5, 37_304, 30_078].some(neverSent)).toBe(false);
  });

  it("anything where the room isn't claimed, the count can't be read, or the page is a local copy", async () => {
    const key = generatePrivateKey();
    const un = await frame(key);
    relay.enrolled = false;
    expect(await un.send(save(key, "a"))).toEqual({ ok: false, why: "unclaimed" });
    expect(relay.sent).toEqual([]);
    await signOut();
    await relay.stop();
    for (const over of [{ usage: () => ({}) }, { here: "http://127.0.0.1:4173" }]) {
      const w = await frame(key, over);
      expect(await w.send(save(key, "a"))).toEqual({ ok: false, why: "offline" });
      expect(relay.sent).toEqual([]);
      await signOut();
      await relay.stop();
    }
    await frame(key);
  }, 30_000);

  it("anything for an application's set, or after signing out", async () => {
    const key = generatePrivateKey();
    const app = await frame(key, { app: true });
    expect(await app.ask("relayPublish", { event: save(key, "a") })).toMatchObject({ ok: false });
    await signOut();
    await relay.stop();
    const w = await frame(key);
    const waits = fifty(key).map((event) => w.ask("relayPublish", { event }));
    await signOut();
    await Promise.all(waits);
    const kept = relay.held.size;
    expect(kept).toBeLessThan(50);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(relay.held.size).toBe(kept);
    expect(await w.ask("relayPublish", { event: save(key, "a") })).toMatchObject({ ok: false });
  }, 30_000);
});
