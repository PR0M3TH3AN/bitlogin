import { afterEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { generatePrivateKey } from "@bitlogin/core/crypto";
import { computeEventId, type NostrEvent, type NostrFilter } from "@bitlogin/core/nostr";
import { NostrSigner } from "@bitlogin/core/account";
import { InMemoryKeyValueStore } from "@bitlogin/core/storage";
import { AGENTS_KIND, AGENTS_LIMITS, isAgentsWrap, readComputers, sealCommand, type Computer } from "../embedded/agents.js";
import { AgentsLine, type AgentsConnection } from "./agentsLine.js";

const SITE = "https://forge.bitblocks.network";
const RELAY = "wss://relay.example.org";
const SESSION = "11111111-2222-4333-8444-555555555555";
const vectors = JSON.parse(readFileSync(new URL("../embedded/spatial-comments.vectors.json", import.meta.url), "utf8"));
const comment = (over: Record<string, unknown> = {}) => ({ ...vectors.reading[0].comment, site: SITE, ...over });
const readers = (f: NostrFilter) => f["#p"] as string[];
const signer = () => new NostrSigner(generatePrivateKey());

/** One relay in memory: what is sent stays, and whoever listens is told. */
class Relay {
  readonly events: NostrEvent[] = [];
  readonly listeners = new Set<{ filter: NostrFilter; on: (e: NostrEvent) => void }>();
  up = true;
  opened = 0;
  put(e: NostrEvent) {
    this.events.push(e);
    for (const l of this.listeners) if (e.tags.some((t) => t[0] === "p" && readers(l.filter).includes(t[1]!))) l.on(e);
  }
  connect = (): AgentsConnection => {
    this.opened++;
    const mine: { filter: NostrFilter; on: (e: NostrEvent) => void }[] = [];
    return {
      subscribeLive: async (filter, on) => {
        if (!this.up) throw new Error("down");
        const l = { filter, on };
        mine.push(l);
        this.listeners.add(l);
        for (const e of this.events) if (e.tags.some((t) => t[0] === "p" && readers(filter).includes(t[1]!))) on(e);
        return { close: () => void this.listeners.delete(l) };
      },
      publish: async (e) => {
        if (!this.up) throw new Error("down");
        this.put(e);
        return { ok: true, message: "" };
      },
      close: () => mine.forEach((l) => this.listeners.delete(l))
    };
  };
}

type Opened = { kind: number; pubkey: string; tags: string[][]; content: string; id: string; created_at: number };
/** A computer's helper, as far as this needs one: it reads what is for it, and says what a test has it say. */
class Helper {
  readonly key = signer();
  readonly got: { message: Opened; wrap: NostrEvent }[] = [];
  answer: (m: Opened) => Record<string, unknown> | null = () => null;
  title = "Forge";
  constructor(private readonly relay: Relay, private readonly owner: string, public on = true) {
    relay.listeners.add({ filter: { "#p": [this.key.getPublicKey()] }, on: (w) => this.on && this.read(w) });
  }
  read(wrap: NostrEvent) {
    const seal = JSON.parse(this.key.nip44Decrypt(wrap.pubkey, wrap.content)) as NostrEvent;
    const message = JSON.parse(this.key.nip44Decrypt(seal.pubkey, seal.content)) as Opened;
    this.got.push({ message, wrap });
    const verb = message.tags.find((t) => t[0] === "verb")![1];
    if (verb === "list") return this.say("state", this.state(), message.id);
    const said = this.answer(message);
    if (said) this.say("result", said, message.id);
  }
  state = () => ({ host: "laptop", at: Math.floor(Date.now() / 1000), sessions: [{ id: SESSION, kind: "claude", where: "app", title: this.title, folder: "/home/secret", preview: "private words", state: "idle", updated: 5, sent: 9, can: ["send"] }] });
  say(verb: string, content: Record<string, unknown>, answers = "", o: { at?: number; as?: NostrSigner; label?: string } = {}) {
    const as = o.as ?? this.key;
    const now = o.at ?? Math.floor(Date.now() / 1000);
    const written = { kind: AGENTS_KIND, pubkey: as.getPublicKey(), created_at: now, tags: [["p", this.owner], ["v", "1"], ["verb", verb], ["nonce", "0".repeat(32)], ...(answers ? [["e", answers]] : [])], content: JSON.stringify(content) };
    const wrap = sealCommand(as, signer(), { ...written, id: computeEventId(written) }, { nowSeconds: now, untilSeconds: now + 1000, back: 0, words: false })!;
    this.relay.put(wrap);
    return wrap;
  }
  comments = () => this.got.filter((g) => g.message.tags.some((t) => t[0] === "verb" && t[1] === "comment"));
}

const lines: AgentsLine[] = [];
afterEach(() => lines.splice(0).forEach((l) => l.close()));
function setUp(o: { on?: boolean } = {}) {
  const me = signer();
  const relay = new Relay();
  const helper = new Helper(relay, me.getPublicKey(), o.on ?? true);
  const store = new InMemoryKeyValueStore();
  let computers: Computer[] | null = [{ pubkey: helper.key.getPublicKey(), name: "Laptop", relays: [RELAY] }];
  let changes = 0;
  const line = (now?: () => number) => {
    const l = new AgentsLine({
      key: me, store, computers: async () => computers, open: relay.connect, once: () => ({ key: signer(), done: () => {} }), random: (n) => crypto.getRandomValues(new Uint8Array(n)),
      handle: (site, c, s) => [...`${site}|${c}|${s}`].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7).toString(16).padStart(32, "0"), changed: () => void changes++, freshMs: 40, ...(now ? { now } : {})
    });
    lines.push(l);
    return l;
  };
  return { me, relay, helper, store, line, set: (c: Computer[] | null) => (computers = c), changes: () => changes };
}
const settle = () => new Promise((r) => setTimeout(r, 20));

describe("the sessions a world may name", () => {
  it("are told by name and handle only: no key, id, folder or words of a chat", async () => {
    const t = setUp();
    const got = (await t.line().sessions(SITE))!;
    expect(got.count).toBe(1);
    expect(got.computers[0]!.sessions[0]).toEqual({ id: expect.stringMatching(/^[0-9a-f]{32}$/u), name: "Forge", kind: "claude", state: "idle", lastUsed: 9 });
    const all = JSON.stringify(got);
    for (const secret of [t.helper.key.getPublicKey(), SESSION, "secret", "private words", RELAY]) expect(all).not.toContain(secret);
  });

  it("of a computer that is off stay in the list, as it last said them", async () => {
    const t = setUp({ on: false });
    const then = Math.floor(Date.now() / 1000) - 7200;
    t.helper.say("state", t.helper.state(), "", { at: then });
    const got = (await t.line().sessions(SITE))!;
    expect(got.computers[0]!.heard).toBe(then);
    expect(got.count).toBe(1);
  });

  it("a list that can't be read is said to be unread, never empty", async () => {
    const t = setUp();
    t.set(null);
    expect(await t.line().sessions(SITE)).toBeNull();
  });

  it("another key's word on a computer's sessions counts for nothing", async () => {
    const t = setUp({ on: false });
    t.helper.say("state", t.helper.state(), "", { as: signer() });
    expect((await t.line().sessions(SITE))!.count).toBe(0);
  });
});

describe("a comment to a session", () => {
  const send = async (t: ReturnType<typeof setUp>, l: AgentsLine, c: unknown = comment()) => {
    const to = (await l.sessions(SITE))!.computers[0]!.sessions[0]!.id;
    return { to, said: await l.comment(SITE, { to, comment: c, points: 200 }) };
  };

  it("goes as the contract has it, waits seven days, and its answers come back", async () => {
    const t = setUp();
    t.helper.answer = (m) => ({ comment: JSON.parse(m.content).comment.id, step: "given" });
    const l = t.line();
    await send(t, l);
    await settle();
    const { message, wrap } = t.helper.comments()[0]!;
    const content = JSON.parse(message.content);
    expect(Object.keys(content)).toEqual(["session", "comment", "points"]);
    expect(content.session).toBe(SESSION);
    expect(message.tags).toEqual([["p", t.helper.key.getPublicKey()], ["v", "1"], ["verb", "comment"], ["nonce", expect.stringMatching(/^[0-9a-f]{32}$/u)], ["site", SITE], ["by", "bitlogin"]]);
    expect(wrap.pubkey).not.toBe(t.me.getPublicKey());
    expect(wrap.tags.filter((x) => x[0] === "p")).toHaveLength(1);
    const ends = wrap.tags.filter((x) => x[0] === "expiration");
    expect(ends).toHaveLength(1);
    expect(Math.abs(Number(ends[0]![1]) - Date.now() / 1000 - 7 * 86_400)).toBeLessThan(5);
    expect(await l.comments(SITE, [content.comment.id])).toEqual([{ id: content.comment.id, step: "given" }]);
    // A look at the list is good for minutes only.
    const list = t.helper.got.find((g) => g.message.tags.some((x) => x[1] === "list"))!;
    expect(Number(list.wrap.tags.find((x) => x[0] === "expiration")![1]) - Date.now() / 1000).toBeLessThan(301);
  });

  it("pressed twice is one comment", async () => {
    const t = setUp();
    const l = t.line();
    const { to } = await send(t, l);
    await Promise.all([l.comment(SITE, { to, comment: comment() }), l.comment(SITE, { to, comment: comment() })]);
    expect(t.helper.comments()).toHaveLength(1);
  });

  it("two presses at the very same moment are one comment too", async () => {
    const t = setUp();
    const l = t.line();
    const to = (await l.sessions(SITE))!.computers[0]!.sessions[0]!.id;
    await Promise.all([l.comment(SITE, { to, comment: comment() }), l.comment(SITE, { to, comment: comment() })]);
    expect(t.helper.comments()).toHaveLength(1);
  });

  it("that no relay took is said to have gone nowhere, and may go again", async () => {
    const t = setUp();
    const l = t.line();
    const to = (await l.sessions(SITE))!.computers[0]!.sessions[0]!.id;
    t.relay.up = false;
    expect(await l.comment(SITE, { to, comment: comment() })).toMatchObject({ step: "unreached" });
    t.relay.up = true;
    expect(await l.comment(SITE, { to, comment: comment() })).toMatchObject({ step: "sent" });
    expect(t.helper.comments()).toHaveLength(1);
  });

  it("with no word on it may be pressed again: the same id, to the same computer only, and it never says that nothing went", async () => {
    const t = setUp();
    let ahead = 0;
    const l = t.line(() => Date.now() + ahead);
    const other = new Helper(t.relay, t.me.getPublicKey());
    const both = [t.helper, other].map((h, i) => ({ pubkey: h.key.getPublicKey(), name: `Computer ${i}`, relays: [RELAY] }));
    t.set(both);
    const at = async (name: string) => (await l.sessions(SITE))!.computers.find((c) => c.name === name)!.sessions[0]!.id;
    const [to, elsewhere] = [await at("Computer 0"), await at("Computer 1")];
    const id = (comment() as unknown as { id: string }).id;
    expect(await l.comment(SITE, { to, comment: comment() })).toEqual({ id, step: "sent" });
    ahead = 40_000;
    // Another computer doesn't know the id, and could give it a second time.
    expect(await l.comment(SITE, { to: elsewhere, comment: comment() })).toEqual({ id, step: "sent" });
    expect(other.comments()).toHaveLength(0);
    t.relay.up = false;
    expect(await l.comment(SITE, { to, comment: comment() })).toEqual({ id, step: "sent" });
    t.relay.up = true;
    ahead = 80_000;
    expect(await l.comment(SITE, { to, comment: comment() })).toEqual({ id, step: "sent" });
    const got = t.helper.comments().map((g) => g.message);
    expect(got.map((m) => JSON.parse(m.content).comment.id)).toEqual([id, id]);
    // The word on the first counts for the comment, and once it is there nothing goes again.
    t.helper.say("result", { comment: id, step: "given", again: true }, got[1]!.id);
    await settle();
    ahead = 120_000;
    expect(await l.comment(SITE, { to, comment: comment() })).toEqual({ id, step: "given", again: true });
    expect(t.helper.comments()).toHaveLength(2);
  });

  it("that may have arrived stays so with the same id, and nothing goes again", async () => {
    const t = setUp();
    let ahead = 0;
    const l = t.line(() => Date.now() + ahead);
    const { to, said } = await send(t, l);
    t.helper.say("result", { comment: (said as { id: string }).id, step: "unsure" }, t.helper.comments()[0]!.message.id);
    await settle();
    ahead = 60_000;
    expect(await l.comment(SITE, { to, comment: comment() })).toMatchObject({ step: "unsure" });
    expect(t.helper.comments()).toHaveLength(1);
  });

  it("is found again by its id after the page was closed, with what its computer said meanwhile", async () => {
    const t = setUp();
    const first = t.line();
    const { said } = await send(t, first);
    first.close();
    const id = (said as { id: string }).id;
    t.helper.say("result", { comment: id, step: "given" }, t.helper.comments()[0]!.message.id);
    const l = t.line();
    // The list is what a card opens first: what was said meanwhile is heard then, and only once.
    await l.sessions(SITE);
    await settle();
    expect(await l.comments(SITE, [id, "f".repeat(24)])).toEqual([{ id, step: "given" }]);
    expect(await l.comments("https://other.example", [id])).toEqual([]);
  });

  it("an answer from anyone but its own computer changes nothing, and an older word never replaces a newer", async () => {
    const t = setUp();
    const l = t.line();
    const { said } = await send(t, l);
    const id = (said as { id: string }).id;
    const now = Math.floor(Date.now() / 1000);
    const e = t.helper.comments()[0]!.message.id;
    t.helper.say("result", { comment: id, step: "given" }, e, { as: signer() });
    await settle();
    expect(await l.comments(SITE, [id])).toEqual([{ id, step: "sent" }]);
    t.helper.say("result", { comment: id, step: "given" }, e, { at: now + 5 });
    t.helper.say("result", { comment: id, step: "waiting" }, e, { at: now });
    await settle();
    expect(await l.comments(SITE, [id])).toEqual([{ id, step: "given" }]);
  });

  // The helper's answers word for word, as its own proof has them (2026-12-24).
  it.each([
    [{ ok: true, step: "waiting" }, { step: "waiting" }],
    [{ ok: true, step: "waiting", build: false }, { step: "waiting" }],
    [{ ok: true, step: "given" }, { step: "given" }],
    [{ ok: true, step: "given", again: true }, { step: "given", again: true }],
    [{ ok: false, step: "gone" }, { step: "gone" }],
    [{ ok: false, step: "late" }, { step: "late" }],
    [{ ok: false, step: "limited", why: "list" }, { step: "limited" }],
    [{ ok: false, step: "field", code: "field", why: "size" }, { step: "field" }],
    [{ ok: false, step: "unsure" }, { step: "unsure" }]
  ])("hears %j", async (answer, told) => {
    const t = setUp();
    t.helper.answer = (m) => ({ ...answer, comment: JSON.parse(m.content).comment.id });
    const l = t.line();
    const { said } = await send(t, l);
    const id = (said as { id: string }).id;
    await settle();
    expect(await l.comments(SITE, [id])).toEqual([{ id, ...told }]);
  });

  it("whose end and whose waiting were said in the same second has ended, in whichever order they come", async () => {
    for (const end of ["given", "gone", "late", "unsure"]) {
      const t = setUp();
      const l = t.line();
      const id = ((await send(t, l)).said as { id: string }).id;
      const e = t.helper.comments()[0]!.message.id;
      const at = Math.floor(Date.now() / 1000);
      t.helper.say("result", { comment: id, step: end }, e, { at });
      await settle();
      t.helper.say("result", { comment: id, step: "waiting" }, e, { at });
      await settle();
      expect(await l.comments(SITE, [id])).toEqual([{ id, step: end }]);
    }
  });

  it("an older helper's \"unknown verb\" says so, and only of the comment it answers", async () => {
    const t = setUp();
    t.helper.answer = () => ({ ok: false, why: "unknown verb comment", protocol: 6 });
    const l = t.line();
    const { said } = await send(t, l);
    await settle();
    expect(await l.comments(SITE, [(said as { id: string }).id])).toMatchObject([{ step: "old" }]);
  });

  it("that says it is from another site, isn't one, or is too large, is refused and nothing goes", async () => {
    const t = setUp();
    const l = t.line();
    const to = (await l.sessions(SITE))!.computers[0]!.sessions[0]!.id;
    const long = Array.from({ length: 12 }, () => ({ mode: "surface", pointsMm: Array.from({ length: 384 }, (_, i) => [i === 0 ? 1200 : 123456 + i, 0, -3400]) }));
    for (const bad of [comment({ site: "https://elsewhere.example" }), { verb: "stop" }, comment({ marks: long }), null]) expect(await l.comment(SITE, { to, comment: bad })).toEqual({ refused: "unreadable" });
    expect(await l.comment(SITE, { to: "0".repeat(32), comment: comment() })).toEqual({ refused: "no-session" });
    expect(t.helper.comments()).toHaveLength(0);
  });

  it("nothing of it lies open in the browser's storage", async () => {
    const t = setUp();
    const puts: string[] = [];
    const set = t.store.set.bind(t.store);
    t.store.set = async (k, v) => (puts.push(v), set(k, v));
    const { said } = await send(t, t.line());
    expect(puts.length).toBeGreaterThan(0);
    for (const v of puts) for (const secret of [(said as { id: string }).id, t.helper.key.getPublicKey()]) expect(v).not.toContain(secret);
  });
});

describe("what is opened, and what is a computer", () => {
  it("a private message from a person is never opened", () => {
    const me = signer();
    const wrap = signer().signEvent({ kind: 1059, created_at: 1, tags: [["p", me.getPublicKey()]], content: "x" });
    expect(isAgentsWrap(wrap, me.getPublicKey())).toBe(false);
  });
  it("one let go after it was added is left out, and one added again is back", () => {
    const [a, b] = ["a".repeat(64), "b".repeat(64)];
    const list = { v: 1, computers: [{ pubkey: a, name: "A\u202e", relays: [RELAY], addedAt: 10 }, { pubkey: b, name: "B", relays: [RELAY], addedAt: 10, changedAt: 30 }], forgotten: [{ pubkey: a, at: 20 }, { pubkey: b, at: 20 }] };
    expect(readComputers(list)).toEqual([{ pubkey: b, name: "B", relays: [RELAY] }]);
    expect(readComputers({ v: 2, computers: [] })).toBeNull();
    expect(readComputers({ v: 1, computers: [] })).toEqual([]);
  });
  it("twelve computers and eight relays at most", () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ pubkey: i.toString(16).padStart(64, "0"), name: `${i}`, relays: Array.from({ length: 12 }, (_, r) => `wss://r${r}.example.org`), addedAt: 1 }));
    const got = readComputers({ v: 1, computers: many })!;
    expect(got).toHaveLength(AGENTS_LIMITS.computers);
    expect(got[0]!.relays).toHaveLength(AGENTS_LIMITS.relays);
  });
});
