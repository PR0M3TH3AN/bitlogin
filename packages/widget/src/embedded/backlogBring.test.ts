import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NostrSigner } from "@bitlogin/core/account";
import { generatePrivateKey, hexToBytes, nip44Decrypt } from "@bitlogin/core/crypto";
import { verifyNostrEvent, type NostrEvent } from "@bitlogin/core/nostr";
import { cardBytes, LEFT_FREE, postBacklogBring, previewBacklogBring } from "../worker/backlogBring.js";
import { DEVICE_ACTIONS, SIGNER_ONLY_ACTIONS, VR_ACTIONS } from "../worker/handoff.js";
import { BRING_BYTES, BRING_MOST, cardTime, checkedBacklogResult, readBacklog, readersOf, rosterTooNew, type BringRequest, type Proposal } from "./backlog.js";
import { AGAIN_MS, publishBacklogBring } from "./backlogBring.js";
import { ASK_WAIT_MS, backlogWait, handoffMessage, readHandoffMessage, readSignerRequest } from "./policy.js";

const UI = "../../../demo/public/assets/bring-ui.js";
const ui = (await import(/* @vite-ignore */ UI)) as {
  broughtWords(result: unknown): { how?: string; said: string; small: string };
  byArea(items: Proposal[]): [string, Proposal[]][];
  cantBring(count: number, plan: unknown): { stopped: string; said: string; small: string } | null;
  readersWords(roster: NostrEvent): string;
};

const signer = new NostrSigner(generatePrivateKey());
const other = new NostrSigner(generatePrivateKey());
const agent = new NostrSigner(generatePrivateKey());
const owner = signer.getPublicKey();
const relay = "wss://relay.bitblocks.network";
const template = {
  kind: 30441,
  created_at: 1,
  content: "",
  tags: [
    ["d", "bitblocks.backlog.roster"],
    ["L", "bitblocks.backlog"],
    ["l", "roster", "bitblocks.backlog"],
    ["p", other.getPublicKey(), "runner"],
    ["p", agent.getPublicKey(), "agent", "Claude"],
    ["relay", relay],
    ["decider", relay],
    ["lease", "30"],
    ["settle", "10"],
    ["claims", "1"]
  ]
};
const roster = signer.signEvent({ ...template, created_at: Math.floor(Date.now() / 1000) - 3600 });
const AT = roster.created_at + 1800;
const cards = (n: number): Proposal[] => Array.from({ length: n }, (_, i) => ({ title: `Card ${i}`, area: `Project ${i % 7}`, body: `What card ${i} is about: "it", ü and 🙂.`, checks: ["It works"] }));
const bring = (items: Proposal[], more: Partial<BringRequest> = {}): BringRequest => ({ op: "bring", owner, roster, run: "ab".repeat(16), at: AT, items, ...more });

/** BitRelay's import, as its docs/api.md has it: the newest at an address stands, and ties go to the lowest id. */
class Relay {
  heads = new Map<string, NostrEvent>();
  gone = new Set<string>();
  limitBytes = 10_000_000;
  importLimit = 20_000;
  imports = 0;
  posts: number[] = [];
  /** Before a request is taken, or after it was written and before it is answered. */
  before: (post: number) => void = () => {};
  after: (post: number) => void = () => {};
  bytes = () => [...this.heads.values()].reduce((sum, e) => sum + new TextEncoder().encode(JSON.stringify(e)).length, 0);
  usage = async () => ({ live: { bytes: this.bytes(), limitBytes: this.limitBytes }, daily: { imports: this.imports, importLimit: this.importLimit } });
  take(e: NostrEvent) {
    const d = e.tags[0]![1]!;
    if (this.gone.has(d)) return { status: "rejected", message: "blocked: deleted by its author" };
    const had = this.heads.get(d);
    if (had && (had.created_at > e.created_at || (had.created_at === e.created_at && had.id <= e.id))) return { status: "superseded", message: "" };
    if (this.imports >= this.importLimit) return { status: "rejected", message: "rate-limited: daily-import-limit" };
    if (!had && this.bytes() + JSON.stringify(e).length > this.limitBytes) return { status: "rejected", message: "restricted: your 10 MB on BitRelay is full: 10 MB kept. Delete old records" };
    this.heads.set(d, e);
    this.imports++;
    return { status: "stored", message: "" };
  }
  fetch = async (_url: string, options: RequestInit) => {
    const { events } = JSON.parse(options.body as string) as { events: NostrEvent[] };
    const post = this.posts.push(events.length);
    this.before(post);
    let stop = "";
    const results = events.map((e) => {
      if (stop) return { id: e.id, status: "not-tried", message: stop };
      const said = this.take(e);
      if (/^(rate-limited|restricted)/u.test(said.message)) stop = said.message;
      return { id: e.id, ...said };
    });
    this.after(post);
    return Response.json({ results });
  };
}
const start = () => {
  const at = new Relay();
  vi.stubGlobal("fetch", at.fetch);
  return at;
};
const waits: number[] = [];
const run = async (at: Relay, req: BringRequest, pending: () => Promise<boolean> = async () => true, progress?: (done: number) => void) => {
  const { ids } = await previewBacklogBring(signer, req, at.usage);
  const result = await publishBacklogBring(req, ids, pending, (batch) => postBacklogBring(signer, batch), progress, async (ms) => waits.push(ms));
  expect(checkedBacklogResult(req, result)).toEqual(result);
  return result;
};
const tally = (result: { results: { status: string }[] }) => result.results.reduce<Record<string, number>>((all, { status }) => ({ ...all, [status]: (all[status] ?? 0) + 1 }), {});
const opened = (e: NostrEvent, by = signer) => {
  const c = JSON.parse(e.content);
  return JSON.parse(nip44Decrypt(hexToBytes(by.nip44Decrypt(owner, c.keys[by.getPublicKey()])), c.body));
};
afterEach(() => {
  vi.unstubAllGlobals();
  waits.length = 0;
});

describe("the whole backlog in one review (docs/agents-backlog.md)", () => {
  it("is read exactly, and the others stay at a hundred and at five minutes", () => {
    const now = Math.floor(Date.now() / 1000);
    const req = bring(cards(3));
    expect(readBacklog(req)).toEqual(req);
    const elsewhere = signer.signEvent({ ...template, tags: template.tags.map((t) => t.map((s) => (s === relay ? "wss://elsewhere.example" : s))) });
    const long: Proposal[] = Array.from({ length: BRING_MOST }, (_, i) => ({ title: `Card ${i}`, body: "x".repeat(4000) }));
    for (const change of [
      { owner: other.getPublicKey() },
      { roster: elsewhere },
      { run: "ab" },
      { run: "AB".repeat(16) },
      { at: now + 60 },
      { at: roster.created_at + 59 },
      { at: String(now) },
      { items: [] },
      { items: [{ title: "One" }, { title: "one" }] },
      { items: [{ title: "One", id: "0123456789ab" }] },
      { items: [{ title: "One", status: "ready" }] },
      { items: cards(BRING_MOST + 1) },
      { items: long },
      { ids: ["0123456789ab"] },
      { url: "https://relay.example" }
    ])
      expect(readBacklog({ ...req, ...change }), JSON.stringify(change).slice(0, 80)).toBeNull();
    expect(JSON.stringify(long).length).toBeGreaterThan(BRING_BYTES);
    expect(readBacklog(bring(cards(BRING_MOST)))).not.toBeNull();
    expect(readBacklog({ op: "propose", owner, roster, items: cards(101) })).toBeNull();
    expect([backlogWait({ op: "propose" }), backlogWait({ op: "import" }), backlogWait(req)]).toEqual([ASK_WAIT_MS, ASK_WAIT_MS, 35 * 60_000]);
    expect(readBacklog({ ...req, at: roster.created_at + 60 })).not.toBeNull();
    // The one refusal the page is told of, so that it can wait: never anything else that can't be read.
    expect([roster.created_at + 59, roster.created_at + 60, now + 60].map((at) => rosterTooNew({ ...req, at }))).toEqual([true, false, false]);
    expect([null, {}, { ...req, op: "import", at: roster.created_at }].some(rosterTooNew)).toBe(false);
    // A run's own time may lie seven days back, and no longer.
    const old = signer.signEvent({ ...template, created_at: now - 9 * 86_400 });
    expect(readBacklog(bring(cards(1), { roster: old, at: now - 6 * 86_400 }))).not.toBeNull();
    expect(readBacklog(bring(cards(1), { roster: old, at: now - 8 * 86_400 }))).toBeNull();
  });

  it("goes no further than the other backlog requests: BitPortal's page, the owner, and no grant", async () => {
    for (const allowed of [SIGNER_ONLY_ACTIONS, DEVICE_ACTIONS, VR_ACTIONS]) for (const action of ["previewBacklogBring", "postBacklogBring"]) expect(allowed.has(action)).toBe(false);
    const req = bring(cards(1));
    expect(readSignerRequest({ nswp: "nswp-signer", v: 1, id: "a".repeat(24), t: "backlog", request: req })).toBeTruthy();
    const frame = (world: string) =>
      readHandoffMessage(handoffMessage({ t: "frame", nonce: "b".repeat(24), world, recipient: "c".repeat(64), pubkey: owner, wants: { sign: [1] }, ask: { what: "backlog", request: req, review: "d".repeat(24) } } as never));
    expect(frame("https://portal.bitblocks.network")).toMatchObject({ ask: { what: "backlog", request: { op: "bring" } } });
    expect(frame("https://world.example")).toBeNull();
    const at = start();
    await expect(previewBacklogBring(other, req, at.usage)).rejects.toThrow();
    await expect(postBacklogBring(other, req)).rejects.toThrow();
    await expect(postBacklogBring(signer, bring(cards(21)))).rejects.toThrow();
    expect(at.posts).toEqual([]);
  });

  it("brings 2,000 cards, and the same call again makes no second card", async () => {
    const at = start();
    const req = bring(cards(BRING_MOST));
    const steps: number[] = [];
    const before = await previewBacklogBring(signer, req, at.usage);
    const first = await run(at, req, undefined, (done) => steps.push(done));
    expect(tally(first)).toEqual({ stored: BRING_MOST });
    expect(first.stopped).toBeUndefined();
    expect(at.posts).toEqual(Array(100).fill(20));
    expect(steps).toEqual(Array.from({ length: 100 }, (_, i) => (i + 1) * 20));
    expect([...at.heads.keys()]).toEqual(first.results.map(({ id }) => id));
    // What was said before the press is what it came to, to the byte.
    expect(at.bytes()).toBe(before.bytes);
    for (const i of [0, 777, 1999]) {
      const e = at.heads.get(first.results[i]!.id)!;
      expect(verifyNostrEvent(e)).toBe(true);
      expect(e).toMatchObject({ kind: 30442, pubkey: owner, created_at: cardTime(req.at, first.results[i]!.id) });
      expect([opened(e), opened(e, other), opened(e, agent)]).toEqual([req.items[i], req.items[i], req.items[i]]);
      expect(e.content).not.toContain("about");
    }
    // Dated over the minute before `at`, never before the roster, and few enough in any one second.
    const seconds = new Map<number, number>();
    for (const { created_at } of at.heads.values()) seconds.set(created_at, (seconds.get(created_at) ?? 0) + 1);
    expect([Math.min(...seconds.keys()) > req.at - 60, Math.max(...seconds.keys()) <= req.at, seconds.size]).toEqual([true, true, 60]);
    expect(Math.max(...seconds.values())).toBeLessThan(100);
    // A relay that gives 500 at a time, read as the board does: on from the oldest it was given, until nothing new comes.
    const all = [...at.heads.values()].sort((a, b) => b.created_at - a.created_at || (a.id < b.id ? -1 : 1));
    const readBack = (kept: NostrEvent[]) => {
      const seen = new Set<string>();
      for (let until = Infinity; ; ) {
        const page = kept.filter((e) => e.created_at <= until).slice(0, 500);
        const had = seen.size;
        for (const e of page) seen.add(e.id);
        if (seen.size === had) return seen.size;
        until = page.at(-1)!.created_at;
      }
    };
    expect(readBack(all)).toBe(BRING_MOST);
    // What it is for: all of one second, that reader stops at 500.
    expect(readBack(all.map((e) => ({ ...e, created_at: req.at })))).toBe(500);
    const again = await run(at, req);
    expect(again.results.map(({ id }) => id)).toEqual(first.results.map(({ id }) => id));
    expect(again.results.every(({ status }) => status === "stored" || status === "there")).toBe(true);
    expect(at.heads.size).toBe(BRING_MOST);
  }, 300_000);

  it("goes on where the connection was lost, by itself first, and then from the page", async () => {
    // Written, and the answer lost: the next try finds it there.
    let at = start();
    at.after = (post) => {
      if (post === 2) throw new TypeError("network");
    };
    const mended = await run(at, bring(cards(60)));
    expect([mended.stopped, at.heads.size, waits]).toEqual([undefined, 60, [AGAIN_MS[0]]]);
    // Lost for good after forty.
    at = start();
    at.before = (post) => {
      if (post > 2) throw new TypeError("network");
    };
    const lost = await run(at, bring(cards(90)));
    expect(tally(lost)).toEqual({ stored: 40, unknown: 20, "not-tried": 30 });
    expect([lost.stopped, at.posts.length]).toEqual(["unsure", 5]);
    // The rest alone, unchanged, in the same run: the same addresses.
    at.before = () => {};
    const rest = await run(at, bring(cards(90).slice(40)));
    expect(rest.results.map(({ id }) => id)).toEqual(lost.results.slice(40).map(({ id }) => id));
    expect(at.heads.size).toBe(90);
  });

  it("stops between two batches where the person stops it, or the question is over", async () => {
    const at = start();
    let asked = 0;
    const stopped = await run(at, bring(cards(60)), async () => ++asked <= 2);
    expect(tally(stopped)).toEqual({ stored: 40, "not-tried": 20 });
    expect(stopped.stopped).toBe("closed");
    expect(at.posts).toEqual([20, 20]);
    const never = await run(at, bring(cards(5), { run: "cd".repeat(16) }), async () => false);
    expect(tally(never)).toEqual({ "not-tried": 5 });
  });

  it("says before the press where the room or the day's limit isn't enough, and stops where it runs out on the way", async () => {
    const at = start();
    const req = bring(cards(60));
    const { bytes } = await previewBacklogBring(signer, req, at.usage);
    at.limitBytes = LEFT_FREE + bytes - 1;
    let plan = await previewBacklogBring(signer, req, at.usage);
    expect(plan.room).toEqual({ bytes: bytes - 1, today: 20_000 });
    expect(ui.cantBring(60, plan)).toMatchObject({ stopped: "room" });
    at.limitBytes++;
    expect(ui.cantBring(60, await previewBacklogBring(signer, req, at.usage))).toBeNull();
    at.importLimit = 59;
    expect(ui.cantBring(60, await previewBacklogBring(signer, req, at.usage))).toMatchObject({ stopped: "today" });
    for (const usage of [async () => null, async () => ({}), async () => Promise.reject(new Error("no"))]) {
      plan = await previewBacklogBring(signer, req, usage);
      expect([plan.room, ui.cantBring(60, plan)?.stopped]).toEqual([null, "refused"]);
    }
    expect(at.posts).toEqual([]);
    const day = await run(at, req);
    expect([tally(day), day.stopped]).toEqual([{ stored: 59, rejected: 1 }, "today"]);
    at.importLimit = 20_000;
    at.limitBytes = Math.round(bytes / 2);
    at.heads.clear();
    const full = await run(at, req);
    expect(full.stopped).toBe("room");
    expect(tally(full)["not-tried"]).toBeGreaterThan(20);
    expect(at.heads.size).toBe(tally(full).stored);
  });

  it("leaves a card that was edited since, and one that was deleted, as they are", async () => {
    const at = start();
    const req = bring(cards(5));
    const [edited, deleted, emptied] = (await run(at, req)).results.map(({ id }) => id);
    const later = (id: string, content: string) => signer.signEvent({ kind: 30442, created_at: req.at + 5, tags: [["d", id]], content });
    at.heads.set(edited!, later(edited!, "edited"));
    at.heads.set(emptied!, later(emptied!, "removed"));
    at.heads.delete(deleted!);
    at.gone.add(deleted!);
    const again = await run(at, req);
    expect(again.results.slice(0, 3).map(({ status }) => status)).toEqual(["there", "removed", "there"]);
    expect([again.stopped, at.heads.get(edited!)!.content, at.heads.get(emptied!)!.content, at.heads.has(deleted!)]).toEqual([undefined, "edited", "removed", false]);
  });

  it("gives a card an address nobody else can work out, and another one as soon as anything differs", async () => {
    const at = start();
    const ids = async (req: BringRequest, by = signer) => (await previewBacklogBring(by, req, at.usage)).ids;
    const item = { title: "One", area: "Forge", priority: 1, body: "Text" };
    const [id] = await ids(bring([item]));
    // The fields in another order are the same card.
    expect(await ids(bring([{ body: "Text", priority: 1, title: "One", area: "Forge" }]))).toEqual([id]);
    for (const req of [bring([{ ...item, body: "Text." }]), bring([item], { run: "cd".repeat(16) })]) expect((await ids(req))[0]).not.toBe(id);
    const theirs = other.signEvent({ ...template, created_at: roster.created_at, tags: template.tags.map((t) => (t[2] === "runner" ? ["p", owner, "runner"] : t)) });
    expect((await ids({ ...bring([item]), owner: other.getPublicKey(), roster: theirs }, other))[0]).not.toBe(id);
  });

  it("measures a card to the byte, short and long, and keeps a batch under BitRelay's size", async () => {
    const at = start();
    const items: Proposal[] = [0, 1, 20, 200, 400, 1000, 3999].map((n, i) => ({ title: `T${i}`, ...(n ? { body: "ü\n\"".repeat(Math.ceil(n / 3)).slice(0, n) } : {}) }));
    await run(at, bring(items));
    for (const item of items) {
      const e = [...at.heads.values()].find((one) => opened(one).title === item.title)!;
      expect(cardBytes(owner, readersOf(roster), item, AT)).toBe(JSON.stringify(e).length);
    }
    const sizes: number[] = [];
    vi.stubGlobal("fetch", async (url: string, options: RequestInit) => (sizes.push(new TextEncoder().encode(options.body as string).length), at.fetch(url, options)));
    const long = Array.from({ length: 40 }, (_, i): Proposal => ({ title: `Long ${i}`, body: "字".repeat(4000), checks: Array(12).fill("字".repeat(300)) }));
    expect(tally(await run(at, bring(long)))).toEqual({ stored: 40 });
    expect(Math.max(...sizes)).toBeLessThan(1024 * 1024);
  }, 60_000);

  it("says whose limit it was, and leaves in doubt what an earlier try may have written", async () => {
    const req = bring(cards(2));
    const says = async (message: string) => {
      vi.stubGlobal("fetch", async (_: string, o: RequestInit) => Response.json({ results: JSON.parse(o.body as string).events.map(({ id }: NostrEvent, i: number) => ({ id, status: i ? "not-tried" : "rejected", message })) }));
      return (await postBacklogBring(signer, req)).stopped;
    };
    expect(await says("restricted: your 10 MB on BitRelay is full: 10 MB kept. Delete old records")).toBe("room");
    expect(await says("restricted: the relay is full for today; try again tomorrow")).toBe("today");
    expect(await says("rate-limited: daily-import-limit")).toBe("today");
    expect(await says("restricted: the relay is full; we're adding room")).toBe("refused");
    await expect(says("error: temporarily-unavailable")).rejects.toThrow();
    const { ids } = await previewBacklogBring(signer, req, async () => null);
    let turn = 0;
    const result = await publishBacklogBring(req, ids, async () => true, async () => {
      if (!turn++) throw new Error("lost");
      return { statuses: ["there", "not-tried"], stopped: "refused" };
    }, undefined, async () => {});
    expect([result.results.map(({ status }) => status), result.stopped]).toEqual([["there", "unknown"], "refused"]);
  });

  it("takes no answer that isn't one for each card", async () => {
    const at = start();
    const req = bring(cards(2));
    const good = await run(at, req);
    for (const bad of [{ results: good.results.slice(1) }, { results: [good.results[0], good.results[0]] }, { ...good, stopped: "?" }, { ...good, more: 1 }, { results: good.results.map((r) => ({ ...r, message: "x" })) }, { events: [] }])
      expect(checkedBacklogResult(req, bad)).toBeNull();
    // BitRelay's answer for another card, or in words nobody knows, is no answer.
    for (const results of [[], [{ id: "x", status: "stored" }], null]) {
      vi.stubGlobal("fetch", async () => Response.json({ results }));
      await expect(postBacklogBring(signer, req)).rejects.toThrow();
    }
    vi.stubGlobal("fetch", async () => new Response("", { status: 403 }));
    expect(await postBacklogBring(signer, req)).toEqual({ statuses: ["not-tried", "not-tried"], stopped: "refused" });
    vi.stubGlobal("fetch", async () => new Response("", { status: 503 }));
    await expect(postBacklogBring(signer, req)).rejects.toThrow();
  });
});

describe("what the review says", () => {
  const html = readFileSync(new URL("../../../demo/public/connect/index.html", import.meta.url), "utf8");
  const page = readFileSync(new URL("../../../demo/public/assets/connect.js", import.meta.url), "utf8");
  it("names the readers, and the projects with the most cards first", () => {
    expect(ui.readersWords(roster)).toBe("You, the computer you chose, and this agent: Claude. An agent working on the computer could read them too. A computer you add later gets them as well.");
    const [mine, theirs] = [["p", "1".repeat(64), "runner"], ["p", "2".repeat(64), "runner"]];
    expect(ui.readersWords({ ...roster, tags: [mine] })).toBe("You and the computer you chose. An agent working on it could read them too. A computer you add later gets them as well.");
    expect(ui.readersWords({ ...roster, tags: [mine, theirs] })).toBe("You and the 2 computers you chose. An agent working on one of them could read them too. A computer you add later gets them as well.");
    const areas = [{ title: "a" }, { title: "b", area: "The Forge" }, { title: "c", area: "The Forge" }, { title: "d", area: "general" }, { title: "e", area: "The Forge" }, { title: "f", area: "My garden" }];
    expect(ui.byArea(areas).map(([area, items]) => [area, items.length])).toEqual([
      ["The Forge", 3],
      ["No project", 2],
      ["My garden", 1]
    ]);
  });
  it("says when more can go by the person's own clock", () => {
    const local = new Date(Date.UTC(2027, 0, 5)).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
    vi.useFakeTimers({ now: Date.UTC(2027, 0, 4, 15, 20), toFake: ["Date"] });
    try {
      expect(ui.cantBring(500, { bytes: 1, room: { bytes: 9e6, today: 300 } })!.small).toBe(`It takes 300 cards more until ${local}. Nothing was published.`);
      expect(ui.broughtWords({ results: [{ id: "", status: "not-tried" }], stopped: "today" }).small).toContain(`Go on after ${local}.`);
    } finally {
      vi.useRealTimers();
    }
  });
  it("says the press signs and publishes before the button, and waits as long as the page does", () => {
    const card = html.slice(html.indexOf('<section id="cards"'), html.indexOf("<!-- A world's owner changes who may come in"));
    expect(card.indexOf('id="cards-press"')).toBeLessThan(card.indexOf('id="cards-yes"'));
    expect(card.indexOf('id="cards-list"')).toBeLessThan(card.indexOf('id="cards-yes"'));
    const [, read, run] = /const BRING_READ_MS = (\d+) \* 60_000;[\s\S]*const BRING_RUN_MS = (\d+) \* 60_000;/u.exec(page)!;
    expect(Number(read) + Number(run)).toBe(30);
    expect(backlogWait({ op: "bring" })).toBeGreaterThan(30 * 60_000);
  });
  it("counts what is on the board, and never calls the uncertain done", () => {
    const of = (all: Record<string, number>, stopped?: string) => ui.broughtWords({ results: Object.entries(all).flatMap(([status, n]) => Array.from({ length: n }, () => ({ id: "", status }))), ...(stopped ? { stopped } : {}) });
    expect(of({ stored: 1500, there: 2 })).toEqual({ said: "1,502 cards are on your board.", small: "" });
    expect(of({ stored: 4, removed: 1 }).small).toBe("1 card you deleted earlier stays deleted.");
    expect(of({ stored: 40, unknown: 20, "not-tried": 30 }, "unsure")).toEqual({ how: "unsure", said: "40 of 90 cards are on your board.", small: "The connection was lost. We can't tell about 20 of the others. Go on from your board: no card is put there twice." });
    expect(of({ "not-tried": 5 }, "closed").how).toBe("failed");
  });
});
