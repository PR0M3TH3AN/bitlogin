import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { generatePrivateKey } from "@bitlogin/core/crypto";
import { computeEventId, type NostrEvent, type NostrFilter } from "@bitlogin/core/nostr";
import { NostrSigner } from "@bitlogin/core/account";
import { InMemoryKeyValueStore } from "@bitlogin/core/storage";
import { AGENTS_KIND, AGENTS_LIMITS, isAgentsWrap, readBuild, readComputers, sealCommand, type Computer } from "../embedded/agents.js";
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
  const line = (now?: () => number, start?: ConstructorParameters<typeof AgentsLine>[0]["start"]) => {
    const l = new AgentsLine({
      key: me, store, computers: async () => computers, open: relay.connect, once: () => ({ key: signer(), done: () => {} }), random: (n) => crypto.getRandomValues(new Uint8Array(n)),
      handle: (site, c, s) => [...`${site}|${c}|${s}`].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7).toString(16).padStart(32, "0"), changed: () => void changes++, freshMs: 40, ...(now ? { now } : {}), ...(start ? { start } : {})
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

  it("stand under the name the person gave their computer, and under its own where it was added without one", async () => {
    const named = async (name: string, on = true) => {
      const t = setUp({ on });
      t.set([{ pubkey: t.helper.key.getPublicKey(), name, relays: [RELAY] }]);
      return (await t.line().sessions(SITE))!.computers.map((c) => c.name);
    };
    expect(await named("Studio")).toEqual(["Studio"]);
    // BitPortal's word for one with no name (its src/shared/agent-hosts.ts): several of those would look alike.
    expect(await named("A computer")).toEqual(["laptop"]);
    expect(await named("")).toEqual(["laptop"]);
    // It never answered, so its own name isn't known.
    expect(await named("A computer", false)).toEqual(["A computer"]);
  });

  it("say whether they can build, to a world that may let them, and nothing where it isn't known", async () => {
    const t = setUp();
    const plain = t.helper.state;
    const ids = ["a", "b", "c", "d"].map((x) => SESSION.replace("5555", x.repeat(4)));
    t.helper.state = () => ({ ...plain(), sessions: ["yes", "no", undefined, "maybe"].map((builds, i) => ({ ...plain().sessions[0]!, id: ids[i]!, title: `S${i}`, ...(builds ? { builds } : {}) })) });
    const l = t.line();
    const told = async (site: string) => (await l.sessions(site))!.computers[0]!.sessions.map((s) => [s.name, "builds" in s ? s.builds : "-"]).sort();
    expect(await told(SITE)).toEqual([["S0", "yes"], ["S1", "no"], ["S2", "-"], ["S3", "-"]]);
    expect(await told("https://elsewhere.example")).toEqual([["S0", "-"], ["S1", "-"], ["S2", "-"], ["S3", "-"]]);
  });

  it("say which world they were started for, only to that world's own site, and never in part", async () => {
    const t = setUp();
    const plain = t.helper.state;
    const ids = ["a", "b", "c", "d", "e"].map((x) => SESSION.replace("5555", x.repeat(4)));
    const world = { site: SITE, name: "Harbor", id: "harbor-1", address: "https://forge.bitblocks.network/w/harbor" };
    const said = [{ ...world, folder: "/home/someone" }, { ...world, site: "https://elsewhere.example" }, { ...world, id: "two words" }, { site: SITE }, "Harbor"];
    t.helper.state = () => ({ ...plain(), sessions: said.map((buildsIn, i) => ({ ...plain().sessions[0]!, id: ids[i]!, title: `S${i}`, buildsIn })) }) as ReturnType<typeof plain>;
    const l = t.line();
    const told = async (site: string) => (await l.sessions(site))!.computers[0]!.sessions.map((s) => [s.name, "buildsIn" in s ? s.buildsIn : "-"]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    expect(await told(SITE)).toEqual([["S0", world], ["S1", "-"], ["S2", "-"], ["S3", "-"], ["S4", "-"]]);
    // Nor to a site that may not let agents build, though a computer names it.
    expect((await told("https://elsewhere.example")).map((x) => x[1])).toEqual(["-", "-", "-", "-", "-"]);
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
    [{ ok: false, step: "limited", why: "many" }, { step: "limited", why: "many" }],
    [{ ok: false, step: "limited", why: "building" }, { step: "limited", why: "building" }],
    [{ ok: false, step: "limited", why: "seat" }, { step: "limited", why: "seat" }],
    [{ ok: false, step: "gone", why: "many" }, { step: "gone" }],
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

  const seconds = () => Math.floor(Date.now() / 1000);
  const invitation = (over: Record<string, unknown> = {}) => ({ v: 1, page: "a".repeat(64), relays: ["wss://relay.bitblocks.network"], seat: "b".repeat(32), place: { x: 1.5, z: -2 }, world: "Our house", until: seconds() + 3600, ...over });
  const handleIn = async (l: AgentsLine) => (await l.sessions(SITE))!.computers[0]!.sessions[0]!.id;

  it("takes an invitation to build along, whole and inside the seal, to a computer that is there now", async () => {
    const t = setUp();
    t.helper.answer = (m) => ({ ok: true, comment: JSON.parse(m.content).comment.id, step: "waiting" });
    const l = t.line();
    const build = invitation({ of: "c".repeat(24) });
    const said = await l.comment(SITE, { to: await handleIn(l), comment: comment(), build });
    expect(said).toMatchObject({ build: true });
    const { message, wrap } = t.helper.comments()[0]!;
    expect(JSON.parse(message.content)).toEqual({ session: SESSION, comment: expect.anything(), build });
    expect(JSON.stringify(wrap)).not.toContain(build.seat);
    // Neither its secret nor its page is kept: only that it went along.
    const id = (said as { id: string }).id;
    const kept = t.me.nip44Decrypt(t.me.getPublicKey(), (await t.store.get(`bitlogin:agent-comments:v1:${t.me.getPublicKey()}:${SITE}`))!);
    expect(kept).toContain(id);
    for (const secret of [build.seat, build.page]) expect(kept).not.toContain(secret);
    await settle();
    expect(await l.comments(SITE, [id])).toEqual([{ id, step: "waiting", build: true }]);
    // Its computer had no seat free: its word is the last one.
    t.helper.say("result", { ok: true, comment: id, step: "given", build: false }, message.id, { at: seconds() + 1 });
    await settle();
    expect(await l.comments(SITE, [id])).toEqual([{ id, step: "given", build: false }]);
  });

  it("goes without the invitation to a computer that hasn't answered within the last minute, and says so", async () => {
    const t = setUp();
    let ahead = 0;
    const l = t.line(() => Date.now() + ahead);
    const to = await handleIn(l);
    t.helper.on = false;
    ahead = 61_000;
    // A relay that repeats an old answer, and a computer whose clock runs ahead, are no sign that it is there.
    t.helper.say("state", t.helper.state(), "f".repeat(64), { at: seconds() + 7200 });
    expect(await l.comment(SITE, { to, comment: comment(), build: invitation({ until: seconds() + 3000 }) })).toMatchObject({ step: "sent", build: false });
    const sent = t.relay.events.filter((e) => e.tags.some((x) => x[0] === "p" && x[1] === t.helper.key.getPublicKey())).at(-1)!;
    t.helper.read(sent);
    expect(Object.keys(JSON.parse(t.helper.comments()[0]!.message.content))).toEqual(["session", "comment"]);
  });

  it("asks a computer again that was last heard longer ago, and takes the invitation along when it answers", async () => {
    const t = setUp();
    let ahead = 0;
    const l = t.line(() => Date.now() + ahead);
    const to = await handleIn(l);
    ahead = 61_000;
    expect(await l.comment(SITE, { to, comment: comment(), build: invitation() })).toMatchObject({ build: true });
    expect(JSON.parse(t.helper.comments()[0]!.message.content)).toHaveProperty("build");
  });

  it("counts a computer's word on a comment as an answer, by the time inside it and not by when it was read", async () => {
    // Its list is never answered here: only what it said on an earlier comment can show that it is there.
    for (const [said, along] of [[-10, true], [-300, false], [3600, false]] as const) {
      const t = setUp();
      let ahead = 0;
      const l = t.line(() => Date.now() + ahead);
      const to = await handleIn(l);
      const first = await l.comment(SITE, { to, comment: comment() });
      t.helper.on = false;
      ahead = 600_000;
      t.helper.say("result", { ok: true, comment: (first as { id: string }).id, step: "given" }, t.helper.comments()[0]!.message.id, { at: seconds() + 600 + said });
      await settle();
      const next = comment({ id: "d".repeat(24) });
      expect(await l.comment(SITE, { to, comment: next, build: invitation({ until: seconds() + 3600, of: (first as { id: string }).id }) }), String(said)).toMatchObject({ id: "d".repeat(24), build: along });
    }
  });

  it("pressed again on one invitation carries the same id and seat, and one that may have arrived with it still counts as with it", async () => {
    const t = setUp();
    let ahead = 0;
    const l = t.line(() => Date.now() + ahead);
    const to = await handleIn(l);
    const build = invitation();
    await l.comment(SITE, { to, comment: comment(), build });
    // At once: nothing goes a second time, and the answer is the same.
    expect(await l.comment(SITE, { to, comment: comment(), build })).toMatchObject({ step: "sent", build: true });
    expect(t.helper.comments()).toHaveLength(1);
    ahead = 40_000;
    await l.comment(SITE, { to, comment: comment(), build });
    const got = t.helper.comments().map((g) => JSON.parse(g.message.content));
    expect(got).toHaveLength(2);
    expect(got[1]).toEqual(got[0]);
    t.helper.on = false;
    ahead = 140_000;
    expect(await l.comment(SITE, { to, comment: comment(), build })).toMatchObject({ step: "sent", build: true });
  });

  it("already with its session, or where nothing went, never says that an invitation is with it", async () => {
    const t = setUp();
    const l = t.line();
    const to = await handleIn(l);
    t.relay.up = false;
    expect(await l.comment(SITE, { to, comment: comment(), build: invitation() })).toMatchObject({ step: "unreached", build: false });
    t.relay.up = true;
    t.helper.answer = (m) => ({ ok: true, comment: JSON.parse(m.content).comment.id, step: "given" });
    await l.comment(SITE, { to, comment: comment() });
    await settle();
    const again = await l.comment(SITE, { to, comment: comment(), build: invitation() });
    expect(again).toMatchObject({ step: "given", build: false });
    expect(t.helper.comments()).toHaveLength(1);
    // Without an invitation nothing is said of one.
    expect(await l.comment(SITE, { to, comment: comment() })).not.toHaveProperty("build");
  });

  it("isn't sent at all with an invitation that is wrong or over", async () => {
    const t = setUp();
    const l = t.line();
    const to = await handleIn(l);
    const now = seconds();
    const bad: unknown[] = [
      null, "yes", [], {}, invitation({ v: 2 }), invitation({ until: now - 1 }), invitation({ until: now + 62 * 60 }), invitation({ until: String(now + 60) }), invitation({ page: "a" }), invitation({ seat: "B".repeat(32) }),
      invitation({ relays: [] }), invitation({ relays: Array(4).fill("wss://relay.bitblocks.network") }), invitation({ relays: ["https://relay.bitblocks.network"] }), invitation({ relays: ["relay.bitblocks.network"] }), invitation({ relays: ["wss://relay.bitblocks.network", "http://relay.bitblocks.network"] }),
      invitation({ place: { x: 1 } }), invitation({ place: { x: 1, y: 0, z: 1 } }), invitation({ place: { x: Infinity, z: 1 } }), invitation({ world: "w".repeat(81) }), invitation({ world: "a\nb" }), invitation({ of: "x" }),
      invitation({ note: "do this too" }), invitation({ relays: Array(3).fill(`wss://relay.example.org/${"r".repeat(300)}`) })
    ];
    for (const build of bad) expect(await l.comment(SITE, { to, comment: comment(), build }), JSON.stringify(build)).toEqual({ refused: "build" });
    // A world that may comment isn't by that one that may let an agent build.
    const elsewhere = "https://elsewhere.example";
    const there = (await l.sessions(elsewhere))!.computers[0]!.sessions[0]!.id;
    expect(await l.comment(elsewhere, { to: there, comment: comment({ site: elsewhere }), build: invitation() })).toEqual({ refused: "build" });
    expect(t.helper.comments()).toHaveLength(0);
    expect(readBuild(invitation(), now)).toEqual(invitation());
  });

  describe("that starts a new chat", () => {
    const NEW = "99999999-2222-4333-8444-555555555555";
    const open = (most = 99) => ({ may: () => true, allowed: async () => true, take: async () => most-- > 0 });
    const canStart = (t: ReturnType<typeof setUp>) => {
      const plain = t.helper.state;
      t.helper.state = () => ({ ...plain(), starts: ["claude", "other"] }) as ReturnType<typeof plain>;
      return plain;
    };
    const rowIn = async (l: AgentsLine) => (await l.sessions(SITE))!.computers[0]!.starts![0]!;

    it("isn't there for a site that may not, nor on a computer that can't", async () => {
      const t = setUp();
      expect((await t.line(undefined, open()).sessions(SITE))!.computers[0]).not.toHaveProperty("starts");
      canStart(t);
      const l = t.line(undefined, open());
      const row = await rowIn(l);
      expect((await l.sessions(SITE))!.computers[0]!.starts).toEqual([{ id: expect.stringMatching(/^[0-9a-f]{32}$/u), kind: "claude" }]);
      expect((await l.sessions("https://elsewhere.example"))!.computers[0]).not.toHaveProperty("starts");
      // BitLogin's worker as it is: nothing is told, and the handle opens nothing.
      const shut = t.line();
      expect((await shut.sessions(SITE))!.computers[0]).not.toHaveProperty("starts");
      expect(await shut.comment(SITE, { to: row.id, comment: comment() })).toEqual({ refused: "no-session" });
      expect(t.helper.comments()).toHaveLength(0);
    });

    it("goes with the leave to build at one press, ends after ten minutes, and tells the chat's handle once it is listed", async () => {
      const t = setUp();
      const plain = canStart(t);
      let ahead = 0;
      const l = t.line(() => Date.now() + ahead, open());
      const { id: to } = await rowIn(l);
      const build = invitation();
      const said = (await l.comment(SITE, { to, comment: comment(), build })) as { id: string };
      expect(said).toMatchObject({ step: "sent", build: true });
      const { message, wrap } = t.helper.comments()[0]!;
      expect(JSON.parse(message.content)).toEqual({ session: "new", kind: "claude", comment: expect.anything(), build });
      expect(Math.abs(Number(wrap.tags.find((x) => x[0] === "expiration")![1]) - Date.now() / 1000 - 600)).toBeLessThan(5);
      t.helper.say("result", { ok: true, comment: said.id, step: "given", build: true }, message.id);
      await settle();
      t.helper.say("result", { ok: true, comment: said.id, step: "given", build: true, session: NEW }, message.id);
      await settle();
      expect((await l.comments(SITE, [said.id]))[0]).toEqual({ id: said.id, step: "given", build: true });
      t.helper.state = () => ({ ...plain(), sessions: [...plain().sessions, { ...plain().sessions[0]!, id: NEW, title: "Builds in Our house" }] });
      ahead = 20_000;
      await l.comments(SITE, [said.id]);
      await settle();
      const listed = (await l.sessions(SITE))!.computers[0]!.sessions.find((s) => s.name === "Builds in Our house")!;
      expect((await l.comments(SITE, [said.id]))[0]).toEqual({ id: said.id, step: "given", build: true, session: listed.id });
      expect(JSON.stringify(await l.comments(SITE, [said.id]))).not.toContain(NEW);
      await l.comment(SITE, { to: listed.id, comment: comment({ id: "e".repeat(24) }) });
      expect(JSON.parse(t.helper.comments()[1]!.message.content).session).toBe(NEW);
    });

    it("a site hears that something changed once the chat is listed, with nothing pressed or asked meanwhile, though the list was read a moment ago", async () => {
      const t = setUp();
      const plain = canStart(t);
      const l = t.line(undefined, open());
      const { id: to } = await rowIn(l);
      const said = (await l.comment(SITE, { to, comment: comment() })) as { id: string };
      const lists = () => t.helper.got.length - t.helper.comments().length;
      const before = lists();
      vi.useFakeTimers({ now: Date.now(), toFake: ["setTimeout", "clearTimeout", "Date"] });
      try {
        t.helper.state = () => ({ ...plain(), sessions: [...plain().sessions, { ...plain().sessions[0]!, id: NEW, title: "New" }] });
        const answers = t.helper.comments()[0]!.message.id;
        t.helper.say("result", { ok: true, comment: said.id, step: "given" }, answers);
        await vi.advanceTimersByTimeAsync(10);
        // The step is the same: only the chat's id is new.
        let changes = t.changes();
        t.helper.say("result", { ok: true, comment: said.id, step: "given", session: NEW }, answers);
        await vi.advanceTimersByTimeAsync(10);
        expect(t.changes()).toBeGreaterThan(changes);
        expect(lists()).toBe(before);
        changes = t.changes();
        await vi.advanceTimersByTimeAsync(16_000);
        expect(lists()).toBe(before + 1);
        expect(t.changes()).toBeGreaterThan(changes);
        expect((await l.comments(SITE, [said.id]))[0]).toMatchObject({ step: "given", session: expect.stringMatching(/^[0-9a-f]{32}$/u) });
      } finally {
        vi.useRealTimers();
      }
    });

    it("held back by its computer it says why, also where only that is new, and the leave can follow to the chat once it has started", async () => {
      const t = setUp();
      const plain = canStart(t);
      let ahead = 0;
      const l = t.line(() => Date.now() + ahead, open());
      const { id: to } = await rowIn(l);
      const said = (await l.comment(SITE, { to, comment: comment() })) as { id: string };
      const first = t.helper.comments()[0]!.message.id;
      const stands = async () => (await l.comments(SITE, [said.id]))[0];
      for (const why of ["many", "building"]) {
        const changes = t.changes();
        t.helper.say("result", { ok: false, comment: said.id, step: "limited", why }, first);
        await settle();
        expect(t.changes()).toBeGreaterThan(changes);
        expect(await stands()).toEqual({ id: said.id, step: "limited", why });
      }
      // Sent again, and started: the reason is gone, and the leave didn't take.
      expect(await l.comment(SITE, { to, comment: comment(), build: invitation() })).toEqual({ id: said.id, step: "sent", build: true });
      t.helper.say("result", { ok: true, comment: said.id, step: "given", build: false, session: NEW }, t.helper.comments()[1]!.message.id);
      t.helper.state = () => ({ ...plain(), sessions: [...plain().sessions, { ...plain().sessions[0]!, id: NEW, title: "New" }] });
      await settle();
      ahead = 20_000;
      await l.sessions(SITE);
      const now = (await stands())!;
      expect(now).toEqual({ id: said.id, step: "given", build: false, session: expect.stringMatching(/^[0-9a-f]{32}$/u) });
      const build = { ...invitation(), of: said.id };
      expect(await l.comment(SITE, { to: now.session!, comment: comment({ id: "e".repeat(24) }), build })).toMatchObject({ step: "sent", build: true });
      expect(JSON.parse(t.helper.comments()[2]!.message.content)).toMatchObject({ session: NEW, build: { of: said.id } });
    });

    it("never goes to a computer that isn't there now, starts once however often it is pressed, and has a limit of its own", async () => {
      const t = setUp();
      canStart(t);
      let ahead = 0;
      const l = t.line(() => Date.now() + ahead, open(1));
      const { id: to } = await rowIn(l);
      t.helper.on = false;
      ahead = 61_000;
      const before = t.relay.events.length;
      expect(await l.comment(SITE, { to, comment: comment() })).toMatchObject({ step: "unreached" });
      // Only the question whether it is there went out.
      expect(t.relay.events.length - before).toBeLessThanOrEqual(1);
      t.helper.on = true;
      ahead = 80_000;
      expect(await l.comment(SITE, { to, comment: comment() })).toMatchObject({ step: "sent" });
      expect(await l.comment(SITE, { to, comment: comment() })).toMatchObject({ step: "sent" });
      expect(t.helper.comments()).toHaveLength(1);
      expect(await l.comment(SITE, { to, comment: comment({ id: "e".repeat(24) }) })).toEqual({ refused: "slow" });
      expect(t.helper.comments()).toHaveLength(1);
      // An ordinary comment isn't held to that limit.
      expect(await l.comment(SITE, { to: await handleIn(l), comment: comment({ id: "f".repeat(24) }) })).toMatchObject({ step: "sent" });
    });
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
