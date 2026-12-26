import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { WebSocketServer, type WebSocket as Socket } from "ws";
import { bytesToHex, generatePrivateKey, getPublicKeyHex } from "@bitlogin/core/crypto";
import { computeEventId, matchesNostrFilter, verifyNostrEvent, type NostrEvent, type NostrFilter } from "@bitlogin/core/nostr";
import { NostrSigner } from "@bitlogin/core/account";
import { AGENTS_KIND, AGENTS_WORDS, COMPUTERS_D, COMPUTERS_KIND, sealCommand } from "../embedded/agents.js";
import { SITE_YES_D, SITE_YES_KIND, siteYesRecord } from "./siteYes.js";
import { sealHandoff } from "./handoff.js";
import { carryFileAsk } from "../drive/fileDoor.js";
import { startMockBlossom } from "../drive/mockBlossom.js";

/**
 * BitLogin's own worker, whole, with relays on this machine: BitRelay as it is (private messages only to their signed-in
 * reader, asked for with a CLOSED), and one ordinary relay. Nothing here reaches a real relay: every socket is counted,
 * and BitRelay's address leads to the stand-in.
 */
const BITRELAY = "wss://relay.bitblocks.network";
const FORGE = "https://forge.bitblocks.network";
const HERE = "http://127.0.0.1:4173";
const SESSION = "11111111-2222-4333-8444-555555555555";
const vectors = JSON.parse(readFileSync(new URL("../embedded/spatial-comments.vectors.json", import.meta.url), "utf8"));
const comment = () => ({ ...vectors.reading[0].comment, site: FORGE });
const now = () => Math.floor(Date.now() / 1000);
/** A purchase begun, as the pay settings remember it: made up, and paid by nobody. */
const ORDER = { listing: `30078:${"cd".repeat(32)}:a-lantern`, order: "order_0123456789abcdef", key: "k".repeat(32), service: "https://api.bitunlock.network", title: "A lantern", via: "", client: "" };
const tag = (e: { tags: string[][] }, name: string) => e.tags.find((t) => t[0] === name)?.[1];

class Relay {
  readonly events: NostrEvent[] = [];
  readonly signedInAs: string[] = [];
  /** The connections those sign-ins came on, in the same order. */
  readonly signedInOn: Socket[] = [];
  /** Takes a sealed record only from its signed-in author, as BitRelay does once the public allowance is used up. */
  authorsOnly = false;
  readonly subs = new Map<Socket, Map<string, NostrFilter>>();
  readonly listeners: ((e: NostrEvent) => void)[] = [];
  refused = 0;
  /** What it does with a yes for a site: takes it, turns it down, takes it without a word, or loses it without one. */
  yeses: "takes" | "refuses" | "says nothing" | "loses" = "takes";
  /** Whether it answers when it is asked for a list of file servers. */
  lists: "answers" | "silent" | "silent, of relays too" = "answers";
  constructor(private readonly server: WebSocketServer, private readonly asks: boolean) {
    server.on("connection", (socket) => {
      const challenge = `c-${Math.trunc(performance.now() * 1000)}`;
      let as = "";
      const mine = new Map<string, NostrFilter>();
      this.subs.set(socket, mine);
      const say = (...m: unknown[]) => socket.send(JSON.stringify(m));
      socket.on("close", () => void this.subs.delete(socket));
      socket.on("message", (raw) => {
        const [type, a, b] = JSON.parse(String(raw)) as [string, never, never];
        if (type === "AUTH") {
          const e = a as NostrEvent;
          const good = verifyNostrEvent(e) && e.kind === 22242 && tag(e, "challenge") === challenge && tag(e, "relay") === BITRELAY;
          if (good) this.signedInAs.push((as = e.pubkey)), this.signedInOn.push(socket);
          return say("OK", e.id, good, good ? "" : "invalid: no");
        }
        if (type === "EVENT" && this.authorsOnly && (a as NostrEvent).kind === 30078 && as !== (a as NostrEvent).pubkey) {
          say("OK", (a as NostrEvent).id, false, "auth-required: sign in as the author to use your BitLogin allowance");
          return say("AUTH", challenge);
        }
        if (type === "EVENT") {
          if (tag(a as NostrEvent, "d") === SITE_YES_D && this.yeses !== "takes") {
            if (this.yeses === "refuses") return say("OK", (a as NostrEvent).id, false, "blocked: not here");
            return this.yeses === "loses" ? undefined : this.put(a as NostrEvent);
          }
          this.put(a as NostrEvent);
          return say("OK", (a as NostrEvent).id, true, "");
        }
        if (type === "CLOSE") return void mine.delete(a);
        const filter = b as NostrFilter;
        if (this.lists !== "answers" && filter.kinds?.includes(10063)) return;
        if (this.lists === "silent, of relays too" && filter.kinds?.includes(10002)) return;
        if (this.asks && filter.kinds?.includes(1059) && !((filter["#p"] as string[] | undefined) ?? []).every((p) => p === as)) {
          this.refused++;
          say("CLOSED", a, "auth-required: sign in to read your messages");
          return say("AUTH", challenge);
        }
        mine.set(a, filter);
        for (const e of this.events.filter((e) => matchesNostrFilter(e, filter))) say("EVENT", a, e);
        say("EOSE", a);
      });
    });
  }
  static start = (asks: boolean) =>
    new Promise<Relay>((done) => {
      const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
      server.on("listening", () => done(new Relay(server, asks)));
    });
  get url() {
    return `ws://127.0.0.1:${(this.server.address() as { port: number }).port}`;
  }
  put(e: NostrEvent) {
    this.events.push(e);
    for (const [socket, subs] of this.subs) for (const [id, f] of subs) if (matchesNostrFilter(e, f)) socket.send(JSON.stringify(["EVENT", id, e]));
    for (const on of this.listeners) on(e);
  }
  clear() {
    this.events.length = this.signedInAs.length = this.signedInOn.length = this.listeners.length = this.refused = 0;
    this.yeses = "takes";
    this.lists = "answers";
    this.authorsOnly = false;
  }
  stop = () => new Promise((done) => (this.server.clients.forEach((c) => c.terminate()), this.server.close(done)));
}

let bitrelay: Relay;
let other: Relay;
/** A sign-up is kept only once more than one relay has it. */
let more: Relay[] = [];
const outside: string[] = [];
const RealSocket = globalThis.WebSocket;
const realNow = Date.now.bind(Date);
const realFetch = globalThis.fetch.bind(globalThis);
/** What the worker itself asked over http. The live site's headers would let none of it through to a file server. */
const fetched: string[] = [];

beforeAll(async () => {
  [bitrelay, other, ...more] = (await Promise.all([Relay.start(true), Relay.start(false), Relay.start(false), Relay.start(false)])) as [Relay, Relay, ...Relay[]];
});
afterAll(async () => void (await Promise.all([bitrelay, other, ...more].map((r) => r.stop()))));
beforeEach(() => {
  vi.unstubAllGlobals();
  outside.length = fetched.length = 0;
  bitrelay.clear();
  other.clear();
  for (const r of more) r.clear();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  expect(outside, "relays reached that aren't stand-ins").toEqual([]);
});

/** Node has no IndexedDB: for a session that keeps something, its store is in memory. */
async function storeInMemory() {
  const { IndexedDbKeyValueStore: Store } = await import("../storage/indexedDbStore.js");
  const box = new Map<string, string>();
  const device = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  vi.spyOn(Store.prototype, "get").mockImplementation(async (key) => box.get(key));
  vi.spyOn(Store.prototype, "set").mockImplementation(async (key, value) => void box.set(key, value));
  vi.spyOn(Store.prototype, "delete").mockImplementation(async (key) => void box.delete(key));
  vi.spyOn(Store.prototype, "keys").mockImplementation(async (prefix) => [...box.keys()].filter((key) => key.startsWith(prefix)));
  vi.spyOn(Store.prototype, "getOrCreateDeviceKey").mockImplementation(async () => device);
}

/** One worker, as a page at BitLogin's address starts it. Each has a store of its own. */
async function worker(relays: { url: string }[] = [other], keeps = false) {
  vi.resetModules();
  const waiting = new Map<string, (answer: { ok: boolean; result?: unknown; error?: string }) => void>();
  const told: string[] = [];
  let hear: ((e: unknown) => void) | null = null;
  const location = { origin: HERE, hostname: "127.0.0.1", protocol: "http:", href: HERE + "/" };
  vi.stubGlobal("location", location);
  vi.stubGlobal(
    "WebSocket",
    class extends RealSocket {
      constructor(url: string) {
        const to = url.replace(/\/$/u, "") === BITRELAY ? bitrelay.url : url;
        if (!to.startsWith("ws://127.0.0.1:")) outside.push(url);
        super(to.startsWith("ws://127.0.0.1:") ? to : "ws://127.0.0.1:1");
      }
    }
  );
  vi.stubGlobal("fetch", async (input: unknown) => {
    fetched.push(String(input));
    throw new TypeError("Failed to fetch");
  });
  vi.stubGlobal("self", {
    location,
    addEventListener: (what: string, on: (e: unknown) => void) => void (what === "message" && (hear = on)),
    postMessage: (m: { id?: string; notify?: string; ask?: unknown }) => {
      // As the signer frame does: it carries the request, and hands back what came.
      if (m.notify === "file-ask") return void carryFileAsk(m.ask, realFetch, true).then((answer) => hear!({ data: { t: "bitlogin:file-carried", id: m.id, answer } }));
      if (m.notify) told.push(m.notify);
      if (m.id) waiting.get(m.id)?.(m as never);
    }
  });
  if (keeps) await storeInMemory();
  await import("./cryptoWorker.js");
  let n = 0;
  const ask = (action: string, payload: unknown = {}) =>
    new Promise<{ ok: boolean; result?: unknown; error?: string }>((answer) => {
      const id = `t${n++}`;
      waiting.set(id, answer);
      hear!({ data: { id, action, payload } });
    });
  await ask("configure", { vaultRelayUrls: relays.map((r) => r.url), discoveryRelayUrls: relays.map((r) => r.url) });
  return { ask, told };
}

/** A world's signer: BitLogin's worker, holding what a hand-off for that site carried. */
async function signerAt(site: string, account: Uint8Array, also: { vr?: true; remember?: true; family?: string } = {}, relays?: { url: string }[], keeps = also.vr === true) {
  const w = await worker(relays, keeps);
  const begun = (await w.ask("handoffBegin")).result as { recipientPublicKey: string };
  expect(await w.ask("handoffAccept", sealHandoff(account, begun.recipientPublicKey, generatePrivateKey(), undefined, { site, ...also }))).toMatchObject({ ok: true });
  return w;
}

/** The person's own computer, reading what is for it, and answering as its helper does. */
function computerOf(account: Uint8Array, ends = now() + 90 * 86400, relays = [BITRELAY], more: object = {}) {
  const me = new NostrSigner(account);
  const key = new NostrSigner(generatePrivateKey());
  const got: { kind: number; tags: string[][]; content: string; id: string; pubkey: string }[] = [];
  const record = {
    kind: COMPUTERS_KIND,
    created_at: now(),
    tags: [["d", COMPUTERS_D], ["expiration", String(ends)]],
    content: me.nip44Encrypt(me.getPublicKey(), JSON.stringify({ v: 1, computers: [{ pubkey: key.getPublicKey(), name: "Laptop", relays, addedAt: now() }], forgotten: [] }))
  };
  bitrelay.put(me.signEvent(record));
  const say = (verb: string, content: unknown, answers: string) => {
    const written = { kind: AGENTS_KIND, pubkey: key.getPublicKey(), created_at: now(), tags: [["p", me.getPublicKey()], ["v", "1"], ["verb", verb], ["nonce", "0".repeat(32)], ["e", answers]], content: JSON.stringify(content) };
    bitrelay.put(sealCommand(key, new NostrSigner(generatePrivateKey()), { ...written, id: computeEventId(written) }, { nowSeconds: now(), untilSeconds: now() + 1000, back: 0, words: false })!);
  };
  bitrelay.listeners.push((wrap) => {
    if (wrap.kind !== 1059 || tag(wrap, "p") !== key.getPublicKey()) return;
    const seal = JSON.parse(key.nip44Decrypt(wrap.pubkey, wrap.content)) as NostrEvent;
    expect(seal.pubkey).toBe(me.getPublicKey());
    const m = JSON.parse(key.nip44Decrypt(seal.pubkey, seal.content)) as (typeof got)[number];
    got.push(m);
    if (tag(m, "verb") === "list") say("state", { host: "laptop", at: now(), ...more, sessions: [{ id: SESSION, kind: "claude", title: "Forge work", folder: "/home/secret", state: "idle", lastUsed: now(), can: ["send"] }] }, m.id);
    else say("result", { ok: true, comment: JSON.parse(m.content).comment.id, step: "given" }, m.id);
  });
  return { got };
}
const allow = (account: Uint8Array, on = true, at = now() - 10, words: number = AGENTS_WORDS.version) => {
  const me = new NostrSigner(account);
  // As a relay has it: the newest word in place of the one before.
  const before = other.events.findIndex((e) => e.pubkey === me.getPublicKey() && tag(e, "d") === SITE_YES_D);
  if (before >= 0) other.events.splice(before, 1);
  other.put(siteYesRecord(me, { agents: { [FORGE]: { on, at, ...(words > 1 ? { words } : {}) } }, files: {} }, at));
};
type Listed = { computers: { name: string; sessions: { id: string; name: string }[] }[]; refused?: string };

describe("a comment straight to the person's agents, through BitLogin's own worker", () => {
  it("goes over BitLogin's own signed-in connection, and what comes back is told", async () => {
    const account = generatePrivateKey();
    const computer = computerOf(account);
    allow(account);
    const w = await signerAt(FORGE, account);
    expect((await w.ask("agentsAllowed")).result).toEqual({ allowed: true });
    await w.ask("agentsSessions");
    await vi.waitFor(async () => expect(((await w.ask("agentsSessions")).result as Listed).computers[0]?.sessions[0]?.name).toBe("Forge work"), { timeout: 8000, interval: 400 });
    const listed = (await w.ask("agentsSessions")).result as Listed;
    // BitRelay turned the first look away, and gave the messages once it was signed in as the person.
    expect(bitrelay.refused).toBeGreaterThan(0);
    expect(new Set(bitrelay.signedInAs)).toEqual(new Set([getPublicKeyHex(account)]));
    // Nothing of the computer that the world has no use for.
    expect(JSON.stringify(listed)).not.toMatch(/secret|11111111|127\.0\.0\.1|relay/u);
    const sent = (await w.ask("agentsComment", { to: listed.computers[0]!.sessions[0]!.id, comment: comment() })).result as { id: string };
    await vi.waitFor(async () => expect((await w.ask("agentsComments", { ids: [sent.id] })).result).toMatchObject({ comments: [{ id: sent.id, step: "given" }] }), { timeout: 8000, interval: 200 });
    const command = computer.got.find((m) => tag(m, "verb") === "comment")!;
    expect(command.kind).toBe(AGENTS_KIND);
    expect(tag(command, "site")).toBe(FORGE);
    expect(tag(command, "by")).toBe("bitlogin");
    expect(JSON.parse(command.content)).toMatchObject({ session: SESSION, comment: { id: sent.id, site: FORGE } });
    expect(w.told).toContain("agents-changed");
    await w.ask("logout");
  }, 30_000);

  it("stays open on its own connection while BitLogin's own record signs in on another (bitRelayRoom.ts)", async () => {
    const account = generatePrivateKey();
    const me = getPublicKeyHex(account);
    computerOf(account);
    allow(account);
    bitrelay.authorsOnly = true;
    // A headset's session in that world: it writes one record of BitLogin's own, a purchase begun.
    const w = await signerAt(FORGE, account, { vr: true, remember: true, family: "https://*.bitblocks.network" }, [{ url: BITRELAY }, other]);
    await vi.waitFor(async () => expect(((await w.ask("agentsSessions")).result as Listed).computers[0]?.sessions[0]?.name).toBe("Forge work"), { timeout: 8000, interval: 400 });
    expect(bitrelay.signedInAs).toEqual([me]);
    const line = bitrelay.signedInOn[0]!;
    const own = () => bitrelay.events.filter((e) => e.pubkey === me && tag(e, "d") === "bitlogin-pay-settings");
    expect(own()).toHaveLength(0);
    const saved = await w.ask("paySettingsSave", { addOrder: ORDER });
    expect(saved, JSON.stringify(saved)).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(own()).toHaveLength(1), { timeout: 8000 });
    // Refused, then signed in by itself: on a connection that isn't the agents' line.
    expect(bitrelay.signedInAs).toEqual([me, me]);
    expect(bitrelay.signedInOn[1]).not.toBe(line);
    // And the line is the one it was: still open, still asked on, and a comment is answered over it.
    expect(line.readyState).toBe(line.OPEN);
    const to = ((await w.ask("agentsSessions")).result as Listed).computers[0]!.sessions[0]!.id;
    const sent = (await w.ask("agentsComment", { to, comment: comment() })).result as { id: string };
    await vi.waitFor(async () => expect((await w.ask("agentsComments", { ids: [sent.id] })).result).toMatchObject({ comments: [{ id: sent.id, step: "given" }] }), { timeout: 8000, interval: 200 });
    expect([...bitrelay.subs].filter(([, subs]) => [...subs.values()].some((f) => f.kinds?.includes(1059))).map(([socket]) => socket)).toEqual([line]);
    expect(bitrelay.signedInAs).toHaveLength(2);
    // Signed out, neither stays.
    await w.ask("logout");
    await vi.waitFor(() => expect(bitrelay.subs.size).toBe(0), { timeout: 4000 });
  }, 40_000);

  it("does nothing before the yes, reads one given meanwhile, and stops at one taken back", async () => {
    const account = generatePrivateKey();
    const computer = computerOf(account);
    const w = await signerAt(FORGE, account);
    expect((await w.ask("agentsSessions")).result).toEqual({ refused: "not-allowed" });
    expect((await w.ask("agentsComment", { to: "0".repeat(32), comment: comment() })).result).toEqual({ refused: "not-allowed" });
    expect(computer.got).toEqual([]);
    allow(account);
    expect((await w.ask("agentsAllowed", { fresh: true })).result).toEqual({ allowed: true });
    allow(account, false, now());
    expect((await w.ask("agentsAllowed", { fresh: true })).result).toEqual({ allowed: false });
    expect((await w.ask("agentsSessions")).result).toEqual({ refused: "not-allowed" });
    expect(computer.got).toEqual([]);
  }, 30_000);

  it("asks no computer from a list past its date", async () => {
    const account = generatePrivateKey();
    const computer = computerOf(account, now() - 5);
    allow(account);
    const w = await signerAt(FORGE, account);
    expect((await w.ask("agentsSessions")).result).toMatchObject({ computers: [], count: 0 });
    expect(computer.got).toEqual([]);
    await w.ask("logout");
  }, 30_000);

  it("can't be given by a world's signer, nor used at any other address", async () => {
    const account = generatePrivateKey();
    allow(account);
    const forge = await signerAt(FORGE, account);
    for (const action of ["siteYesSet", "siteYesList"]) expect(await forge.ask(action, { site: FORGE, on: true }), action).toMatchObject({ ok: false });
    for (const site of ["https://bitunlock.network", "https://portal.bitblocks.network", "https://forge.bitblocks.network.example.org"]) {
      const w = await signerAt(site, account);
      for (const action of ["agentsAllowed", "agentsSessions", "agentsComment", "agentsComments"]) expect(await w.ask(action, { to: "0".repeat(32), comment: comment(), ids: [] }), `${site} ${action}`).toMatchObject({ ok: false });
    }
  }, 30_000);

  it("is given on BitLogin's own page, kept sealed with the account, and taken back there", async () => {
    const w = await worker([other, ...more]);
    const made = await w.ask("register", { loginName: `agents-${now()}`, password: "a long stand-in password for this test 7" });
    expect(made.error ?? "").toBe("");
    const me = (made.result as { everydayPublicKey: string }).everydayPublicKey;
    expect((await w.ask("siteYesList")).result).toMatchObject({ read: true, sites: [{ site: FORGE, on: false }] });
    expect(await w.ask("siteYesSet", { site: "https://example.org", on: true })).toMatchObject({ ok: false });
    expect((await w.ask("siteYesSet", { site: FORGE, on: true, words: AGENTS_WORDS.version })).result).toMatchObject({ ok: true });
    expect((await w.ask("siteYesList")).result).toMatchObject({ read: true, sites: [{ site: FORGE, on: true }] });
    expect((await w.ask("siteYesSet", { site: FORGE, on: false })).result).toMatchObject({ ok: true });
    expect((await w.ask("siteYesList")).result).toMatchObject({ sites: [{ site: FORGE, on: false }] });
    const kept = other.events.filter((e) => e.kind === SITE_YES_KIND && tag(e, "d") === SITE_YES_D);
    expect(kept.length).toBe(2);
    for (const e of kept) expect(e.pubkey).toBe(me), expect(JSON.stringify(e)).not.toContain("forge");
  }, 60_000);

  const signedUp = async (/** Brought in with their own key, as somebody who was on Nostr before. */ key?: Uint8Array) => {
    const w = await worker([other, ...more]);
    const made = await w.ask("register", { loginName: `agents-${crypto.randomUUID().slice(0, 8)}`, password: "a long stand-in password for this test 7", ...(key ? { importKey: bytesToHex(key) } : {}) });
    expect(made.error ?? "").toBe("");
    return w;
  };
  it("the yes for a folder of its own in their files is another one: each is given and taken back by itself, on every device", async () => {
    const w = await signedUp();
    const list = async () => (await w.ask("siteYesList")).result;
    expect(await list()).toMatchObject({ sites: [{ site: FORGE, on: false }], files: [{ site: FORGE, on: false }] });
    expect((await w.ask("siteYesSet", { site: FORGE, on: true, what: "files", bitrelay: true })).result).toMatchObject({ ok: true });
    expect(await list()).toMatchObject({ sites: [{ on: false, at: 0 }], files: [{ on: true }] });
    expect((await w.ask("siteYesSet", { site: FORGE, on: true, words: AGENTS_WORDS.version })).result).toMatchObject({ ok: true });
    expect((await w.ask("siteYesSet", { site: FORGE, on: false, what: "files" })).result).toMatchObject({ ok: true });
    expect(await list()).toMatchObject({ sites: [{ on: true }], files: [{ on: false }] });
    for (const no of [{ site: "https://portal.bitblocks.network", on: true, what: "files" }, { site: FORGE, on: true, what: "wallet" }]) expect(await w.ask("siteYesSet", no)).toMatchObject({ ok: false });
  }, 60_000);

  it("a yes to the first line goes on for comments, and starts no new chat until the person allows that too", async () => {
    const account = generatePrivateKey();
    const computer = computerOf(account, undefined, undefined, { starts: ["claude"] });
    allow(account, true, now() - 10, 1);
    const w = await signerAt(FORGE, account);
    const listed = async () => ((await w.ask("agentsSessions")).result as { computers: { starts?: { id: string }[]; sessions: { id: string }[] }[] }).computers[0]!;
    await vi.waitFor(async () => expect((await listed()).starts).toEqual([{ id: expect.stringMatching(/^[0-9a-f]{32}$/u), kind: "claude", ask: true }]), { timeout: 8000, interval: 400 });
    const { starts, sessions } = await listed();
    const press = async (to: string, n: number) => (await w.ask("agentsComment", { to, comment: { ...(comment() as object), id: String(n).repeat(24) } })).result;
    const may = async (start?: boolean) => (await w.ask("agentsAllowed", { fresh: true, ...(start ? { start } : {}) })).result;
    const went = () => computer.got.filter((m) => tag(m, "verb") === "comment").map((m) => JSON.parse(m.content).session as string);
    expect(await press(sessions[0]!.id, 1)).toMatchObject({ step: expect.stringMatching(/^(?:sent|given)$/u) });
    expect(await press(starts![0]!.id, 2)).toEqual({ refused: "not-allowed" });
    expect([await may(), await may(true)]).toEqual([{ allowed: true }, { allowed: false }]);
    expect(went()).toEqual([SESSION]);
    // The one yes to the line as it is now is for all of it.
    allow(account, true, now() - 5);
    expect([await may(true), await may()]).toEqual([{ allowed: true }, { allowed: true }]);
    expect((await listed()).starts).toEqual([{ id: starts![0]!.id, kind: "claude" }]);
    expect(await press(starts![0]!.id, 2)).toMatchObject({ step: expect.stringMatching(/^(?:sent|given)$/u) });
    await vi.waitFor(() => expect(went()).toEqual([SESSION, "new"]), { timeout: 4000 });
    // Taken back, both end.
    allow(account, false, now());
    expect([await may(true), await may()]).toEqual([{ allowed: false }, { allowed: false }]);
    expect(await press(sessions[0]!.id, 3)).toEqual({ refused: "not-allowed" });
    await w.ask("logout");
  }, 60_000);

  it("BitLogin's own page says which of the two a yes is, and one from a page that shows the first line stays that", async () => {
    const page = await signedUp();
    const said = async () => ((await page.ask("siteYesList")).result as { sites: { on: boolean; starts?: boolean }[] }).sites[0];
    for (const [words, starts] of [[undefined, false], ["2", false], [99, false], [AGENTS_WORDS.version, true]] as const) {
      expect((await page.ask("siteYesSet", { site: FORGE, on: true, words })).result, String(words)).toMatchObject({ ok: true });
      expect(await said(), String(words)).toMatchObject({ on: true, starts });
    }
    expect((await page.ask("siteYesSet", { site: FORGE, on: false })).result).toMatchObject({ ok: true });
    expect(await said()).toMatchObject({ on: false, starts: false });
  }, 60_000);

  it("a new chat is offered and started for the Forge at that yes, twice a minute at most", async () => {
    const account = generatePrivateKey();
    const computer = computerOf(account, undefined, undefined, { starts: ["claude"] });
    allow(account);
    const w = await signerAt(FORGE, account);
    const starts = async () => ((await w.ask("agentsSessions")).result as { computers: { starts?: { id: string; kind: string }[] }[] }).computers[0]?.starts;
    await vi.waitFor(async () => expect(await starts()).toEqual([{ id: expect.stringMatching(/^[0-9a-f]{32}$/u), kind: "claude" }]), { timeout: 8000, interval: 400 });
    const to = (await starts())![0]!.id;
    const press = async (n: number) => (await w.ask("agentsComment", { to, comment: { ...(comment() as object), id: String(n).repeat(24) } })).result;
    for (const n of [1, 2]) expect(await press(n)).toMatchObject({ id: String(n).repeat(24) });
    expect(await press(3)).toEqual({ refused: "slow" });
    const sent = computer.got.filter((m) => tag(m, "verb") === "comment").map((m) => JSON.parse(m.content));
    expect(sent).toHaveLength(2);
    for (const one of sent) expect(one).toMatchObject({ session: "new", kind: "claude" });
    await w.ask("logout");
  }, 60_000);

  const lists = () => [other, ...more].flatMap((r) => r.events).filter((e) => e.kind === 10063);
  const allowFor = (w: Awaited<ReturnType<typeof signedUp>>) => async (bitrelay?: boolean) => (await w.ask("siteYesSet", { site: FORGE, on: true, what: "files", ...(bitrelay ? { bitrelay } : {}) })).result;
  const onNow = async (w: Awaited<ReturnType<typeof signedUp>>) => ((await w.ask("siteYesList")).result as { files: { on: boolean }[] }).files[0]!.on;
  const UNREAD = { ok: false, accepted: 0, of: 3, servers: "unread" };
  const sure = async (w: Awaited<ReturnType<typeof signedUp>>) => (await w.ask("blossomServers", { surely: true })).result;
  it("a folder is allowed only where files have a place: BitRelay goes on an empty list once the person read that, and nowhere else", async () => {
    const w = await signedUp(generatePrivateKey());
    const allow = allowFor(w);
    // Not read that yet: nothing is written, and nothing is allowed.
    expect(await allow()).toEqual({ ok: false, accepted: 0, of: 3, servers: "none" });
    expect(await sure(w)).toMatchObject({ mine: [], sure: true });
    // Half and more of the relays don't answer: their list may be there, so it isn't taken for empty.
    for (const r of more) r.lists = "silent";
    expect(await sure(w)).toMatchObject({ mine: [], sure: false });
    expect(await allow(true)).toEqual(UNREAD);
    // Which relays are theirs couldn't be read: that isn't the same as none.
    for (const r of [other, ...more]) r.lists = "answers";
    for (const r of more) r.lists = "silent, of relays too";
    expect(await allow(true)).toEqual(UNREAD);
    expect(await onNow(w)).toBe(false);
    expect(lists()).toEqual([]);
    // One of the others alone is silent, and none of theirs: that is no reason to wait.
    more[0]!.lists = "answers";
    expect(await allow(true)).toMatchObject({ ok: true });
    expect(await onNow(w)).toBe(true);
    expect(lists().length).toBeGreaterThan(0);
    for (const list of lists()) expect(list.tags).toEqual([["server", "https://blossom.bitblocks.network"]]);
  }, 90_000);

  it("one of the person's own relays that is silent may hold their list: nothing is added until it answers", async () => {
    const key = generatePrivateKey();
    other.put(new NostrSigner(key).signEvent({ kind: 10002, created_at: now() - 100, tags: [["r", BITRELAY]], content: "" }));
    const w = await signedUp(key);
    const allow = allowFor(w);
    bitrelay.lists = "silent";
    expect(await allow(true)).toMatchObject({ ok: false, accepted: 0, servers: "unread" });
    expect(lists()).toEqual([]);
    bitrelay.lists = "answers";
    expect(await allow(true)).toMatchObject({ ok: true });
  }, 90_000);

  it("a relay of theirs that never answers doesn't shut them out: they choose a place themselves, and then Allow goes on", async () => {
    const key = generatePrivateKey();
    other.put(new NostrSigner(key).signEvent({ kind: 10002, created_at: now() - 100, tags: [["r", BITRELAY]], content: "" }));
    const w = await signedUp(key);
    const allow = allowFor(w);
    bitrelay.lists = "silent";
    expect(await allow(true)).toMatchObject({ ok: false, servers: "unread" });
    // As Files does it: what it read of the list, and the one they pressed.
    expect((await w.ask("blossomServers")).result).toMatchObject({ mine: [] });
    expect((await w.ask("blossomSetServers", { servers: ["https://files.example.org"] })).error ?? "").toBe("");
    expect(await allow()).toMatchObject({ ok: true });
    expect(await onNow(w)).toBe(true);
    expect(new Set(lists().map((e) => e.tags[0]![1]))).toEqual(new Set(["https://files.example.org"]));
  }, 90_000);

  it("an account made here a moment ago waits for no relay's word that it has no list, and what it chose since still counts", async () => {
    const w = await signedUp();
    for (const r of more) r.lists = "silent, of relays too";
    expect(await sure(w)).toMatchObject({ mine: [], sure: true });
    const files = await signedUp();
    for (const r of more) r.lists = "answers";
    expect((await files.ask("blossomSetServers", { servers: ["https://files.example.org"] })).error ?? "").toBe("");
    expect(await allowFor(files)(true)).toMatchObject({ ok: true });
    expect(new Set(lists().map((e) => e.tags[0]![1]))).toEqual(new Set(["https://files.example.org"]));
  }, 90_000);

  it("a list of their own is left as it is, even where BitRelay was offered and a relay is silent", async () => {
    const w = await signedUp();
    expect((await w.ask("blossomSetServers", { servers: ["https://files.example.org"] })).error ?? "").toBe("");
    const before = lists().map((e) => e.id);
    more[1]!.lists = "silent";
    expect((await w.ask("siteYesSet", { site: FORGE, on: true, what: "files", bitrelay: true })).result).toMatchObject({ ok: true });
    expect(lists().map((e) => e.id)).toEqual(before);
  }, 60_000);

  it("a yes for the folder alone lets no comment through", async () => {
    const account = generatePrivateKey();
    const me = new NostrSigner(account);
    other.put(siteYesRecord(me, { agents: {}, files: { [FORGE]: { on: true, at: now() - 10 } } }, now() - 10));
    const forge = await signerAt(FORGE, account);
    expect((await forge.ask("agentsAllowed")).result).toEqual({ allowed: false });
  }, 30_000);

  const yesAt = (r: Relay) => r.events.filter((e) => tag(e, "d") === SITE_YES_D).length;

  it("counts, and is said to, where exactly one relay took it; and the others get that same word at the next look", async () => {
    const w = await signedUp();
    for (const r of more) r.yeses = "refuses";
    for (const on of [true, false]) {
      expect((await w.ask("siteYesSet", { site: FORGE, on, words: AGENTS_WORDS.version })).result).toEqual({ ok: true, accepted: 1, of: 3 });
      expect((await w.ask("siteYesList")).result).toMatchObject({ read: true, sites: [{ site: FORGE, on }] });
    }
    expect(more.map(yesAt)).toEqual([0, 0]);
    for (const r of more) r.yeses = "takes";
    await w.ask("siteYesList");
    // The very note one relay took: signed once, and no newer than it was.
    const last = other.events.filter((e) => tag(e, "d") === SITE_YES_D).at(-1)!;
    for (const r of more) await vi.waitFor(() => expect(r.events.filter((e) => tag(e, "d") === SITE_YES_D).map((e) => e.id)).toEqual([last.id]), { timeout: 8000 });
  }, 60_000);

  it("isn't kept where every relay turned it down, and nothing says it was", async () => {
    const w = await signedUp();
    for (const r of [other, ...more]) r.yeses = "refuses";
    expect((await w.ask("siteYesSet", { site: FORGE, on: true, words: AGENTS_WORDS.version })).result).toEqual({ ok: false, accepted: 0, of: 3 });
    expect((await w.ask("siteYesList")).result).toMatchObject({ sites: [{ site: FORGE, on: false, at: 0 }] });
  }, 60_000);

  it("where a relay took it and never said so, it is found there, and said to stand", async () => {
    const w = await signedUp();
    for (const r of more) r.yeses = "refuses";
    other.yeses = "says nothing";
    expect((await w.ask("siteYesSet", { site: FORGE, on: true, words: AGENTS_WORDS.version })).result).toEqual({ ok: true, accepted: 0, of: 3 });
    expect((await w.ask("siteYesList")).result).toMatchObject({ sites: [{ site: FORGE, on: true }] });
  }, 60_000);

  it("where nobody can say, it says so, and never that nothing was allowed", async () => {
    const w = await signedUp();
    for (const r of more) r.yeses = "refuses";
    other.yeses = "loses";
    expect((await w.ask("siteYesSet", { site: FORGE, on: true, words: AGENTS_WORDS.version })).result).toEqual({ ok: false, accepted: 0, of: 3, unsure: true });
  }, 60_000);

  it("says whether there is a computer to send to, and not that there is none where that couldn't be read", async () => {
    const w = await signedUp();
    expect((await w.ask("siteYesList")).result).toMatchObject({ computers: false });
    const account = generatePrivateKey();
    computerOf(account);
    const theirs = await worker([other, ...more]);
    expect((await theirs.ask("register", { loginName: `agents-${crypto.randomUUID().slice(0, 8)}`, password: "a long stand-in password for this test 7", importKey: bytesToHex(account) })).error ?? "").toBe("");
    // Known from before only once it was seen, and then with no relay asked: the phone waits longer for those.
    expect((await theirs.ask("siteYesList", { kept: true })).result).toMatchObject({ read: false, computers: null, sites: [{ site: FORGE, at: 0 }] });
    expect((await theirs.ask("siteYesList")).result).toMatchObject({ computers: true });
    expect((await theirs.ask("siteYesList", { kept: true })).result).toMatchObject({ read: false, computers: true });
    // A yes said since doesn't lose it; and once the list has no computer, that is what is known.
    await theirs.ask("siteYesSet", { site: FORGE, on: true, words: AGENTS_WORDS.version });
    expect((await theirs.ask("siteYesList", { kept: true })).result).toMatchObject({ computers: true, sites: [{ site: FORGE, on: true }] });
    bitrelay.clear();
    expect((await theirs.ask("siteYesList")).result).toMatchObject({ computers: false });
    expect((await theirs.ask("siteYesList", { kept: true })).result).toMatchObject({ computers: null });
    // As the browser tests have it, where BitLogin itself is on this machine: a computer whose relays are on it too.
    const near = generatePrivateKey();
    computerOf(near, now() + 90 * 86400, [other.url]);
    const nearby = await worker([other, ...more]);
    expect((await nearby.ask("register", { loginName: `agents-${crypto.randomUUID().slice(0, 8)}`, password: "a long stand-in password for this test 7", importKey: bytesToHex(near) })).error ?? "").toBe("");
    expect((await nearby.ask("siteYesList")).result).toMatchObject({ computers: true });
  }, 90_000);
});

describe("the Forge's own worlds in the person's files, through BitLogin's own worker", () => {
  const WORLD = "ab".repeat(12);
  const bytes = (words: string) => new TextEncoder().encode(words);
  /** The newest copy alone, as a relay keeps a record of this kind. */
  const allowFolder = (account: Uint8Array, on = true, at = now() - 10) => {
    const before = other.events.findIndex((e) => tag(e, "d") === SITE_YES_D);
    if (before >= 0) other.events.splice(before, 1);
    other.put(siteYesRecord(new NostrSigner(account), { agents: {}, files: { [FORGE]: { on, at } } }, at));
  };
  const put = (words: string, more: object = {}) => ({ put: "one", key: WORLD, name: "Palm Bay", bytes: bytes(words), type: "application/x-forge", uses: [], ...more });
  const CALLS: [string, object][] = [["ownPut", put("x")], ["ownWorlds", {}], ["ownVersions", { key: WORLD }], ["ownGet", { file: "0".repeat(16) }], ["ownName", { file: "0".repeat(16), name: "a" }], ["ownRemove", { file: "0".repeat(16) }]];
  let server: Awaited<ReturnType<typeof startMockBlossom>>;
  beforeEach(async () => void (server = await startMockBlossom()));
  afterEach(() => server.close());
  const person = () => {
    const account = generatePrivateKey();
    other.put(new NostrSigner(account).signEvent({ kind: 10063, created_at: now() - 100, tags: [["server", server.url]], content: "" }));
    return account;
  };

  const forgeOf = (account: Uint8Array) => signerAt(FORGE, account, {}, undefined, true);

  it("are saved, listed, opened, named and taken off, and nothing of where they are is told", async () => {
    const account = person();
    allowFolder(account);
    const w = await forgeOf(account);
    expect((await w.ask("ownAllowed")).result).toEqual({ allowed: true });
    const first = (await w.ask("ownPut", put("the first"))).result as { file: string };
    expect(first).toMatchObject({ listed: true, size: 9, today: { used: 1, of: 60 } });
    expect(w.told.filter((t) => t === "own-step")).toHaveLength(3);
    const second = (await w.ask("ownPut", put("the second", { base: first.file, uses: [first.file] }))).result as { file: string };
    expect((await w.ask("ownPut", put("from an old one", { base: first.file }))).result).toMatchObject({ refused: "newer", files: [second.file] });
    expect((await w.ask("ownWorlds")).result).toMatchObject({ worlds: [{ key: WORLD, name: "Palm Bay", versions: 2 }] });
    const listed = await w.ask("ownVersions", { key: WORLD });
    expect(listed.result).toMatchObject({ newest: second.file, versions: [{ file: second.file, uses: [first.file] }, { file: first.file }], today: { used: 2 } });
    expect(new TextDecoder().decode(((await w.ask("ownGet", { file: first.file })).result as { bytes: Uint8Array }).bytes)).toBe("the first");
    expect((await w.ask("ownName", { file: first.file, name: "Before the storm" })).result).toEqual({ done: true });
    expect((await w.ask("ownVersions", { key: WORLD })).result).toMatchObject({ versions: [{}, { file: first.file, checkpoint: "Before the storm" }] });
    expect((await w.ask("ownRemove", { file: second.file })).result).toEqual({ done: true });
    expect((await w.ask("ownVersions", { key: WORLD })).result).toMatchObject({ newest: first.file, versions: [{ file: first.file }] });
    // Neither the sealed file's hash, nor its key, nor the folder.
    const told = JSON.stringify([listed, first, second]);
    for (const hash of server.blobs.keys()) expect(told).not.toContain(hash);
    // What the server holds is sealed, and so is every record of it.
    for (const blob of server.blobs.values()) expect(blob.bytes.toString("latin1")).not.toContain("the first");
    expect(JSON.stringify(other.events)).not.toMatch(/forge|Palm Bay|storm/u);
    // The worker asked no file server itself.
    expect(fetched).toEqual([]);
    await w.ask("logout");
  }, 60_000);

  it("a take-back on another device stops the next save, and one under way before its next request", async () => {
    const account = person();
    allowFolder(account, true, now() - 60);
    const w = await forgeOf(account);
    expect((await w.ask("ownPut", put("one"))).result).toMatchObject({ listed: true });
    // The yes was read a moment ago; the next save is under way when the word is heard here.
    const held = server.blobs.size;
    allowFolder(account, false, now());
    const real = server.requests.length;
    const [saving, heard] = [w.ask("ownPut", put("two", { put: "two" })), w.ask("ownAllowed", { fresh: true })];
    expect((await heard).result).toEqual({ allowed: false });
    expect((await saving).result).toHaveProperty("refused");
    expect(server.blobs.size).toBe(held);
    // And with no word heard but a little time gone, a save reads the record itself.
    const date = vi.spyOn(Date, "now").mockImplementation(() => realNow() + 11_000);
    allowFolder(account, true, now() + 1);
    expect((await w.ask("ownAllowed", { fresh: true })).result).toEqual({ allowed: true });
    allowFolder(account, false, now() + 2);
    date.mockImplementation(() => realNow() + 22_000);
    const before = server.requests.length;
    expect(before).toBeGreaterThanOrEqual(real);
    expect((await w.ask("ownPut", put("three", { put: "three" }))).result).toEqual({ refused: "not-allowed" });
    expect(server.requests.length).toBe(before);
  }, 60_000);

  it("go to the servers on the person's own list alone: one they took off it is asked for nothing, not for an older version either", async () => {
    const account = person();
    allowFolder(account);
    const w = await forgeOf(account);
    const first = (await w.ask("ownPut", put("kept on the first"))).result as { file: string };
    const next = await startMockBlossom();
    try {
      other.put(new NostrSigner(account).signEvent({ kind: 10063, created_at: now() - 50, tags: [["server", next.url]], content: "" }));
      vi.spyOn(Date, "now").mockImplementation(() => realNow() + 61_000);
      const before = server.requests.length;
      expect((await w.ask("ownGet", { file: first.file })).result).toEqual({ refused: "unreachable" });
      expect((await w.ask("ownPut", put("kept on the next", { base: first.file }))).result).toMatchObject({ listed: true });
      expect((await w.ask("ownRemove", { file: first.file })).result).toEqual({ done: true });
      expect([server.requests.length, next.blobs.size]).toEqual([before, 1]);
    } finally {
      await next.close();
    }
  }, 60_000);

  it("wait for the yes, read one given meanwhile, and stop at one taken back", async () => {
    const account = person();
    const w = await forgeOf(account);
    for (const [action, payload] of CALLS) expect((await w.ask(action, payload)).result, action).toEqual({ refused: "not-allowed" });
    // A yes to comments is no yes to files.
    allow(account);
    expect((await w.ask("ownAllowed", { fresh: true })).result).toEqual({ allowed: false });
    allowFolder(account, true, now() - 5);
    expect((await w.ask("ownAllowed", { fresh: true })).result).toEqual({ allowed: true });
    expect((await w.ask("ownPut", put("one"))).result).toMatchObject({ listed: true });
    allowFolder(account, false, now());
    expect((await w.ask("ownAllowed", { fresh: true })).result).toEqual({ allowed: false });
    const held = server.blobs.size;
    for (const [action, payload] of CALLS) expect((await w.ask(action, payload)).result, action).toEqual({ refused: "not-allowed" });
    expect(server.blobs.size).toBe(held);
  }, 60_000);

  it("are nobody else's: no other address, no guest, no session of BitLogin's own page", async () => {
    const account = person();
    allowFolder(account);
    for (const site of ["https://portal.bitblocks.network", "https://forge.bitblocks.network.example.org"]) {
      const w = await signerAt(site, account, { family: "https://*.bitblocks.network" }).catch(() => signerAt(site, account));
      for (const [action, payload] of [...CALLS, ["ownAllowed", {}] as [string, object]]) expect(await w.ask(action, payload), `${site} ${action}`).toMatchObject({ ok: false });
    }
    const own = await signedUpPage();
    for (const [action, payload] of CALLS) expect(await own.ask(action, payload), action).toMatchObject({ ok: false });
    expect(server.requests).toEqual([]);
  }, 60_000);

  it("take nothing that isn't of the shape", async () => {
    const account = person();
    allowFolder(account);
    const w = await forgeOf(account);
    for (const wrong of [{ bytes: "words" }, { key: "x" }, { uses: ["../a"] }, { uses: "all" }, { base: 5 }, { checkpoint: {} }, { name: "" }, { open: [1] }]) expect((await w.ask("ownPut", put("x", wrong))).result, JSON.stringify(wrong)).toEqual({ refused: null });
    expect((await w.ask("ownGet", { file: "root" })).result).toEqual({ refused: null });
    expect(server.blobs.size).toBe(0);
  }, 60_000);

  it("are saved no further once the person signs out, and signing out doesn't wait for them", async () => {
    const account = person();
    allowFolder(account);
    const w = await forgeOf(account);
    await w.ask("ownAllowed");
    const saving = w.ask("ownPut", put("never listed"));
    // Its bytes are there, and nothing names them yet.
    await vi.waitFor(() => expect(server.blobs.size).toBe(1), { timeout: 8000, interval: 1 });
    await w.ask("logout");
    expect((await saving).result).not.toMatchObject({ listed: true });
    expect(other.events.filter((e) => e.kind === 30078 && tag(e, "d") !== SITE_YES_D)).toEqual([]);
    expect(await w.ask("ownWorlds")).toMatchObject({ ok: false });
  }, 60_000);
});

async function signedUpPage() {
  const w = await worker([other, ...more]);
  const made = await w.ask("register", { loginName: `own-${crypto.randomUUID().slice(0, 8)}`, password: "a long stand-in password for this test 7" });
  expect(made.error ?? "").toBe("");
  return w;
}
