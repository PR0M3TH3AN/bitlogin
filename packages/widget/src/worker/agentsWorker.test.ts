import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { WebSocketServer, type WebSocket as Socket } from "ws";
import { generatePrivateKey, getPublicKeyHex } from "@bitlogin/core/crypto";
import { computeEventId, matchesNostrFilter, verifyNostrEvent, type NostrEvent, type NostrFilter } from "@bitlogin/core/nostr";
import { NostrSigner } from "@bitlogin/core/account";
import { AGENTS_KIND, COMPUTERS_D, COMPUTERS_KIND, sealCommand } from "../embedded/agents.js";
import { SITE_YES_D, SITE_YES_KIND, siteYesRecord } from "./siteYes.js";
import { sealHandoff } from "./handoff.js";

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
const tag = (e: { tags: string[][] }, name: string) => e.tags.find((t) => t[0] === name)?.[1];

class Relay {
  readonly events: NostrEvent[] = [];
  readonly signedInAs: string[] = [];
  readonly subs = new Map<Socket, Map<string, NostrFilter>>();
  readonly listeners: ((e: NostrEvent) => void)[] = [];
  refused = 0;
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
          if (good) this.signedInAs.push((as = e.pubkey));
          return say("OK", e.id, good, good ? "" : "invalid: no");
        }
        if (type === "EVENT") {
          this.put(a as NostrEvent);
          return say("OK", (a as NostrEvent).id, true, "");
        }
        if (type === "CLOSE") return void mine.delete(a);
        const filter = b as NostrFilter;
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
    this.events.length = this.signedInAs.length = this.listeners.length = this.refused = 0;
  }
  stop = () => new Promise((done) => (this.server.clients.forEach((c) => c.terminate()), this.server.close(done)));
}

let bitrelay: Relay;
let other: Relay;
/** A sign-up is kept only once more than one relay has it. */
let more: Relay[] = [];
const outside: string[] = [];
const RealSocket = globalThis.WebSocket;

beforeAll(async () => {
  [bitrelay, other, ...more] = (await Promise.all([Relay.start(true), Relay.start(false), Relay.start(false), Relay.start(false)])) as [Relay, Relay, ...Relay[]];
});
afterAll(async () => void (await Promise.all([bitrelay, other, ...more].map((r) => r.stop()))));
beforeEach(() => {
  vi.unstubAllGlobals();
  outside.length = 0;
  bitrelay.clear();
  other.clear();
});
afterEach(() => {
  vi.unstubAllGlobals();
  expect(outside, "relays reached that aren't stand-ins").toEqual([]);
});

/** One worker, as a page at BitLogin's address starts it. Each has a store of its own. */
async function worker(relays = [other]) {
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
  vi.stubGlobal("self", {
    location,
    addEventListener: (what: string, on: (e: unknown) => void) => void (what === "message" && (hear = on)),
    postMessage: (m: { id?: string; notify?: string }) => {
      if (m.notify) told.push(m.notify);
      if (m.id) waiting.get(m.id)?.(m as never);
    }
  });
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
async function signerAt(site: string, account: Uint8Array) {
  const w = await worker();
  const begun = (await w.ask("handoffBegin")).result as { recipientPublicKey: string };
  expect(await w.ask("handoffAccept", sealHandoff(account, begun.recipientPublicKey, generatePrivateKey(), undefined, { site }))).toMatchObject({ ok: true });
  return w;
}

/** The person's own computer, reading what is for it, and answering as its helper does. */
function computerOf(account: Uint8Array, ends = now() + 90 * 86400) {
  const me = new NostrSigner(account);
  const key = new NostrSigner(generatePrivateKey());
  const got: { kind: number; tags: string[][]; content: string; id: string; pubkey: string }[] = [];
  const record = {
    kind: COMPUTERS_KIND,
    created_at: now(),
    tags: [["d", COMPUTERS_D], ["expiration", String(ends)]],
    content: me.nip44Encrypt(me.getPublicKey(), JSON.stringify({ v: 1, computers: [{ pubkey: key.getPublicKey(), name: "Laptop", relays: [BITRELAY], addedAt: now() }], forgotten: [] }))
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
    if (tag(m, "verb") === "list") say("state", { host: "laptop", at: now(), sessions: [{ id: SESSION, kind: "claude", title: "Forge work", folder: "/home/secret", state: "idle", lastUsed: now(), can: ["send"] }] }, m.id);
    else say("result", { ok: true, comment: JSON.parse(m.content).comment.id, step: "given" }, m.id);
  });
  return { got };
}
const allow = (account: Uint8Array, on = true, at = now() - 10) => {
  const me = new NostrSigner(account);
  other.put(siteYesRecord(me, { [FORGE]: { on, at } }, at));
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
    expect((await w.ask("siteYesSet", { site: FORGE, on: true })).result).toMatchObject({ ok: true });
    expect((await w.ask("siteYesList")).result).toMatchObject({ read: true, sites: [{ site: FORGE, on: true }] });
    expect((await w.ask("siteYesSet", { site: FORGE, on: false })).result).toMatchObject({ ok: true });
    expect((await w.ask("siteYesList")).result).toMatchObject({ sites: [{ site: FORGE, on: false }] });
    const kept = other.events.filter((e) => e.kind === SITE_YES_KIND && tag(e, "d") === SITE_YES_D);
    expect(kept.length).toBe(2);
    for (const e of kept) expect(e.pubkey).toBe(me), expect(JSON.stringify(e)).not.toContain("forge");
  }, 60_000);
});
