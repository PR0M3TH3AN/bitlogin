import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { NostrSigner } from "@bitlogin/core/account";
import { generatePrivateKey } from "@bitlogin/core/crypto";
import { InMemoryKeyValueStore } from "@bitlogin/core/storage";
import type { NostrEvent, NostrFilter, RelayPublishOutcome } from "@bitlogin/core/nostr";
import { blossomAuth, loadDrive, saveDrive, type DriveRelays, type DriveSave } from "../worker/driveStore.js";
import { carryFilesBy } from "./blossom.js";
import { carryFileAsk, createFileCarrier } from "./fileDoor.js";
import { startMockBlossom, type MockBlossom } from "./mockBlossom.js";
import { createOwnFiles, OwnRefusal, type OwnDeps, type OwnPut, type OwnStep } from "./ownFiles.js";
import { createOwnPace } from "./ownPace.js";
import { createDrive, ROOT, SUGGESTED_SERVER } from "./tree.js";

const SITE = "https://forge.bitblocks.network";
const WORLD = "a".repeat(24);
const OTHER = "b".repeat(24);
const DAY = 86_400;
const text = (s: string) => new TextEncoder().encode(s);
const read = (b: Uint8Array) => new TextDecoder().decode(b);

let server: MockBlossom;
beforeAll(async () => void (server = await startMockBlossom()));
afterAll(() => server.close());
beforeEach(() => {
  Object.assign(server, { price: null, maxBytes: 10_000_000, lie: false, closed: false, mediaOnly: false, room: null, daily: null, uploads: 0, busy: null, mute: [] });
  server.blobs.clear();
  server.requests.length = 0;
});

/** One account: its relays, this browser, and a clock the test moves. */
function account() {
  const signer = new NostrSigner(generatePrivateKey());
  const events = new Map<string, NostrEvent>();
  const how = { silent: false, refuses: false, clock: 20_000 * DAY + 1000, servers: [server.url] as string[] | null };
  const relays = {
    relayUrls: ["wss://a.example", "wss://b.example"],
    async queryQuorum(filter: NostrFilter) {
      if (how.silent) return { outcomes: [], respondedCount: 0 };
      return { outcomes: [{ events: [...events.values()].filter((e) => (filter.kinds ?? []).includes(e.kind)) }], respondedCount: 2 };
    },
    async publishAll(event: NostrEvent) {
      const ok = !how.silent && !how.refuses;
      if (ok) events.set(event.tags.find((t) => t[0] === "d")![1]!, event);
      return this.relayUrls.map((relayUrl) => ({ relayUrl, result: { ok, message: "" } })) as RelayPublishOutcome[];
    }
  } as DriveRelays;
  const device = () => {
    const store = new InMemoryKeyValueStore();
    const base = () => ({ signer, store, relays, now: how.clock });
    const deps: OwnDeps = {
      load: () => loadDrive(base()),
      save: (changes: DriveSave) => saveDrive(base(), changes),
      servers: async () => {
        if (!how.servers) throw new Error("no relay answered");
        return how.servers;
      },
      auth: async (verb, at, sha256) => blossomAuth(signer, { verb, server: at, sha256 }),
      pubkey: signer.getPublicKey(),
      now: () => how.clock,
      dayOf: (at) => String(Math.floor(at / DAY))
    };
    const change = async (make: (drive: ReturnType<typeof createDrive>) => void) => {
      const drive = createDrive((await deps.load()).folders, () => how.clock);
      make(drive);
      await deps.save(drive.takeChanges());
    };
    return { deps, forge: createOwnFiles(deps, SITE), at: (site: string) => createOwnFiles(deps, site), change };
  };
  return { how, device, ...device() };
}
type Forge = ReturnType<typeof createOwnFiles>;
const save = (forge: Forge, words: string, more: Partial<OwnPut> = {}, step?: (at: OwnStep) => void) => forge.put({ key: WORLD, name: "Palm Bay", bytes: text(words), type: "application/x-forge", uses: [], ...more }, step);
/** `many` saves, each made from the one before, a minute apart. */
const line = async (a: ReturnType<typeof account>, many: number, base?: string, more: Partial<OwnPut> = {}) => {
  const made: string[] = [];
  for (let i = 0; i < many; i++) {
    a.how.clock += 60;
    base = (await save(a.forge, `${a.how.clock}`, { ...more, ...(base ? { base } : {}) })).file;
    made.push(base);
  }
  return made;
};
const listed = async (forge: Forge, key = WORLD) => (await forge.versions(key)).versions.map((v) => v.file);
const refusal = async (work: Promise<unknown>) => {
  const err = await work.then(() => null, (e: unknown) => e);
  expect(err).toBeInstanceOf(OwnRefusal);
  return err as OwnRefusal;
};

describe("a site's world saved into the person's files", () => {
  it("is sent, read back, listed, and opened again on another device", async () => {
    const a = account();
    const steps: string[] = [];
    const saved = await save(a.forge, "one", { checkpoint: "Before the roof" }, (at) => steps.push(at));
    expect(steps).toEqual(["sending", "checking", "listing"]);
    expect(saved).toMatchObject({ listed: true, size: 3 });
    const other = a.device().forge;
    expect(await other.worlds()).toEqual([{ key: WORLD, name: "Palm Bay", versions: 1, size: 3, at: saved.at }]);
    expect(await other.versions(WORLD)).toMatchObject({ name: "Palm Bay", newest: saved.file, versions: [{ file: saved.file, checkpoint: "Before the roof", uses: [] }] });
    const got = await other.get(saved.file);
    expect(got).toMatchObject({ name: "Before the roof", type: "application/x-forge" });
    expect(read(got.bytes)).toBe("one");
    // The server holds sealed bytes, of no kind.
    expect([...server.blobs.values()].map((b) => [b.type, b.bytes.toString().includes("one")])).toEqual([["application/octet-stream", false]]);
  });

  it("lies under Worlds, in a folder of its name, with named ones apart; a second site's of that name is another folder", async () => {
    const a = account();
    const first = await save(a.forge, "one");
    await a.forge.name(first.file, "Roof");
    await save(a.at("https://workshop.bitblocks.network"), "two");
    const drive = createDrive((await a.deps.load()).folders);
    const paths = drive.folders().map((f) => drive.path(f.id).map((p) => p.name).join("/")).sort();
    expect(paths).toEqual(["Files", "Files/Worlds", "Files/Worlds/Palm Bay", "Files/Worlds/Palm Bay (2)", "Files/Worlds/Palm Bay/Checkpoints"]);
    expect(drive.path(drive.find(first.file).in.id).at(-1)!.name).toBe("Checkpoints");
    // An empty name makes it an ordinary version again.
    await a.forge.name(first.file, "");
    expect((await a.forge.versions(WORLD)).versions[0]).not.toHaveProperty("checkpoint");
    expect(createDrive((await a.deps.load()).folders).find(first.file).in.name).toBe("Palm Bay");
  });

  it("the same save again sends nothing, and one made from an older version hears which is newer", async () => {
    const a = account();
    const [one, two] = await line(a, 2);
    const puts = server.uploads;
    const again = await save(a.forge, `${a.how.clock}`, { base: one! });
    expect(again).toMatchObject({ file: two, already: true });
    expect(await refusal(save(a.forge, "other", { base: one! }))).toMatchObject({ why: "newer", more: { files: [two] } });
    expect(await refusal(save(a.forge, "other", { base: two!, uses: ["f".repeat(16)] }))).toMatchObject({ why: "missing", more: { files: ["f".repeat(16)] } });
    expect(server.uploads).toBe(puts);
  });

  it("two devices saving from the same version: the second is refused, and what it sent is taken off the server", async () => {
    const a = account();
    const [one] = await line(a, 1);
    const b = a.device();
    const ours = b.deps.load;
    // The other device's save lands while this one is being sent.
    let reads = 0;
    b.deps.load = async () => {
      if (++reads === 2) await save(a.forge, "theirs", { base: one! });
      return ours();
    };
    expect(await refusal(save(b.forge, "ours", { base: one! }))).toMatchObject({ why: "newer" });
    expect(server.blobs.size).toBe(2);
  });
});

describe("what a site can't reach", () => {
  it("a file it didn't make: not listed, opened, named or removed, also by its id", async () => {
    const a = account();
    const theirs = (await save(a.at("https://workshop.bitblocks.network"), "theirs")).file;
    let own = "";
    await a.change((drive) => (own = drive.addFile(ROOT, { name: "taxes.pdf", sha256: "1".repeat(64), size: 5, type: "application/pdf", servers: [server.url], key: "2".repeat(64) }).id));
    expect(await a.forge.worlds()).toEqual([]);
    expect(await listed(a.forge)).toEqual([]);
    for (const id of [theirs, own, "f".repeat(16)]) for (const work of [a.forge.get(id), a.forge.name(id, "x"), a.forge.remove(id)]) expect(await refusal(work), id).toMatchObject({ why: "not-found" });
    expect(await refusal(save(a.forge, "x", { uses: [own] }))).toMatchObject({ why: "missing" });
    expect(await refusal(save(a.forge, "x", { uses: [theirs] }))).toMatchObject({ why: "missing" });
  });
  it("isn't told of a request that makes no sense, and nothing is sent", async () => {
    const a = account();
    for (const bad of [{ key: "x" }, { name: " " }, { uses: ["x"] }, { uses: Array(41).fill("f".repeat(16)) }, { base: "../x" }, { open: ["x"] }]) expect(await refusal(save(a.forge, "x", bad))).toMatchObject({ why: null });
    expect(server.requests).toEqual([]);
  });
});

describe("older versions", () => {
  it("twenty saves in one evening leave the last of each earlier day, and their bytes go a day later", async () => {
    const a = account();
    const lasts: string[] = [];
    let base: string | undefined;
    for (let d = 0; d < 3; d++) {
      base = (await line(a, 3, base)).at(-1)!;
      lasts.push(base);
      a.how.clock += DAY;
    }
    const evening = await line(a, 20, base);
    expect(await listed(a.forge)).toEqual([...evening.slice(10).reverse(), ...lasts.reverse()]);
    const before = server.blobs.size;
    a.how.clock += 2 * DAY;
    await line(a, 1, evening.at(-1));
    expect(server.blobs.size).toBeLessThan(before - 5);
    for (const id of await listed(a.forge)) expect(read((await a.forge.get(id)).bytes)).toMatch(/^\d+$/u);
  }, 30_000);

  it("a named, open, renamed or moved one stays, and so does what a kept one needs", async () => {
    const a = account();
    const [named, renamed, moved, open, needed, ...rest] = await line(a, 6);
    await a.forge.name(named!, "Named");
    await a.change((drive) => {
      drive.renameFile(renamed!, "mine");
      drive.moveFile(moved!, drive.createFolder(ROOT, "Mine").id);
    });
    const user = (await save(a.forge, "needs an earlier one", { base: rest[0]!, uses: [needed!], checkpoint: "Needs it" })).file;
    await line(a, 14, user, { open: [open!] });
    a.how.clock += 3 * DAY;
    await line(a, 1, (await listed(a.forge))[0], { open: [open!] });
    const now = await listed(a.forge);
    for (const id of [named!, renamed!, moved!, open!, user]) expect(now).toContain(id);
    expect(now).not.toContain(needed);
    expect(await a.forge.get(needed!)).toMatchObject({ type: "application/x-forge" });
  }, 30_000);

  it("what was saved the old way, by a press, is never touched", async () => {
    const a = account();
    const old: string[] = [];
    await a.change((drive) => {
      const folder = drive.worldFolder(SITE);
      for (let i = 0; i < 30; i++) old.push(drive.addFile(folder.id, { name: `world ${i}`, sha256: String(i).padStart(64, "0"), size: 5, type: "application/octet-stream", servers: [server.url], key: "2".repeat(64) }).id);
    });
    server.requests.length = 0;
    const ids = await line(a, 15);
    a.how.clock += 3 * DAY;
    server.room = 0;
    await refusal(line(a, 1, ids.at(-1)));
    const drive = createDrive((await a.deps.load()).folders);
    const folder = drive.folders().find((f) => f.world === SITE)!;
    expect(folder.files.map((f) => f.id)).toEqual(old);
    expect(folder.name).toBe("forge.bitblocks.network");
    expect(server.requests.filter((r) => r.startsWith("DELETE") && /\/0{60}/u.test(r))).toEqual([]);
    expect((await a.forge.worlds()).map((w) => w.key)).toEqual([WORLD]);
  }, 30_000);

  it("a removed world is only hidden: every file and every byte stays, also after a month of other saves", async () => {
    const a = account();
    const world = await line(a, 4);
    for (const id of world) await a.forge.remove(id);
    expect(await a.forge.worlds()).toEqual([]);
    expect(await refusal(a.forge.get(world[0]!))).toMatchObject({ why: "not-found" });
    a.how.clock += 31 * DAY;
    await line(a, 13, undefined, { key: OTHER });
    a.how.clock += 2 * DAY;
    await line(a, 1, (await listed(a.forge, OTHER))[0], { key: OTHER });
    const kept = createDrive((await a.deps.load()).folders);
    for (const id of world) expect(server.blobs.has(kept.find(id).file.sha256)).toBe(true);
  }, 30_000);
});

describe("a save that fails", () => {
  const steps: [string, (a: ReturnType<typeof account>) => void, string][] = [
    ["no relay answers", (a) => (a.how.silent = true), "unread"],
    ["the server can't be reached", (a) => (a.how.servers = ["http://127.0.0.1:9"]), "unreachable"],
    ["the server takes nothing", () => (server.closed = true), "no-fitting-server"],
    ["the server takes pictures only", () => (server.mediaOnly = true), "no-fitting-server"],
    ["the server takes smaller files only", () => (server.maxBytes = 5), "too-big"],
    ["the server wants paying", () => (server.price = { invoice: "lnbc1x", proof: "p" }), "no-fitting-server"],
    ["the server hands back something else", () => (server.lie = true), "no-fitting-server"],
    ["the day's uploads are used up", () => (server.daily = 0), "too-many-today"]
  ];
  it.each(steps)("where %s, nothing is removed and nothing is left behind", async (_name, breaks, why) => {
    const a = account();
    const ids = await line(a, 12);
    const [before, bytes] = [await listed(a.forge), [...server.blobs.keys()].sort()];
    breaks(a);
    expect(await refusal(save(a.forge, "next", { base: ids.at(-1)! }))).toMatchObject({ why });
    Object.assign(a.how, { silent: false, servers: [server.url] });
    Object.assign(server, { closed: false, price: null, lie: false, daily: null, mediaOnly: false, maxBytes: 10_000_000 });
    expect(await listed(a.forge)).toEqual(before);
    expect([...server.blobs.keys()].sort()).toEqual(bytes);
  }, 30_000);

  it("where relays don't take the record, it says so, removes nothing, and asking again lists it", async () => {
    const a = account();
    const ids = await line(a, 10);
    a.how.refuses = true;
    const saved = await save(a.forge, "next", { base: ids.at(-1)! });
    expect(saved.listed).toBe(false);
    expect(await listed(a.forge)).toHaveLength(11);
    a.how.refuses = false;
    expect(await save(a.forge, "next", { base: ids.at(-1)! })).toMatchObject({ file: saved.file, already: true, listed: true });
    expect(await a.device().forge.versions(WORLD)).toMatchObject({ newest: saved.file });
  }, 30_000);

  it("where the site's pace is used up, nothing is sent", async () => {
    const a = account();
    a.deps.pace = { take: async () => ({ why: "slow", after: 30 }), back: async () => {}, today: async () => undefined };
    expect(await refusal(save(a.forge, "x"))).toMatchObject({ why: "slow", more: { after: 30 } });
    expect(server.uploads).toBe(0);
  });
});

describe("where the person's files are kept", () => {
  it("is nowhere where they have no server, and nowhere at all where their list can't be read", async () => {
    const a = account();
    const asked: string[] = [];
    const auth = a.deps.auth;
    a.deps.auth = (verb, at, sha256) => (asked.push(at), at === SUGGESTED_SERVER ? Promise.reject(new Error("not from a test")) : auth(verb, at, sha256));
    a.how.servers = [];
    expect(await refusal(save(a.forge, "x"))).toMatchObject({ why: "no-server" });
    a.how.servers = null;
    expect(await refusal(save(a.forge, "x"))).toMatchObject({ why: "unread" });
    // BitRelay goes on an empty list with their Allow, on BitLogin's own page, and never by itself here.
    expect(asked).toEqual([]);
    expect(server.requests).toEqual([]);
  });
});

describe("several servers on the person's list", () => {
  let second: Awaited<ReturnType<typeof startMockBlossom>>;
  beforeEach(async () => void (second = await startMockBlossom()));
  afterEach(() => second.close());
  const both = () => {
    const a = account();
    a.how.servers = [server.url, second.url];
    return a;
  };

  it.each<[string, () => void]>([
    ["takes pictures only", () => (server.mediaOnly = true)],
    ["is closed to them", () => (server.closed = true)],
    ["wants paying", () => (server.price = { invoice: "lnbc1x", proof: "p" })],
    ["takes smaller files only", () => (server.maxBytes = 5)],
    ["can't hand the file back", () => (server.lie = true)],
    ["is full, and nothing can make room", () => (server.room = 5)],
    ["has had its day's uploads", () => (server.daily = 0)]
  ])("where the first one %s, the next one keeps the world, and nothing is left at the first", async (_name, breaks) => {
    const a = both();
    breaks();
    const steps: string[] = [];
    const saved = await save(a.forge, "the first", {}, (at) => steps.push(at));
    expect(saved).toMatchObject({ listed: true, servers: [new URL(second.url).host] });
    expect([server.blobs.size, second.blobs.size]).toEqual([0, 1]);
    expect(steps.at(-1)).toBe("listing");
    expect(new TextDecoder().decode((await a.device().forge.get(saved.file)).bytes)).toBe("the first");
  });

  it("one that couldn't hand a file back is asked last from then on, not again at every save", async () => {
    const a = both();
    server.lie = true;
    const first = await save(a.forge, "one");
    const before = server.requests.length;
    expect((await save(a.forge, "two", { base: first.file })).servers).toEqual([new URL(second.url).host]);
    expect(server.requests.length).toBe(before);
  });

  describe("one that takes the connection and says nothing", () => {
    // As in the signer: the worker's requests go by the frame. The short limit is shorter here, the long one as it is.
    beforeEach(() => {
      const carrier = createFileCarrier((id, ask) => void carryFileAsk(ask, fetch, true, 300).then((answer) => carrier.heard(id, answer)), 540_000, async () => true, 300);
      carryFilesBy(carrier.fetch);
    });
    afterEach(() => carryFilesBy(null));

    it("holds a save up for the short limit alone, and the next saves go straight to the other for five minutes", async () => {
      const a = both();
      server.mute = ["HEAD", "DELETE"];
      const began = performance.now();
      const first = await save(a.forge, "one");
      expect(first.servers).toEqual([new URL(second.url).host]);
      expect(performance.now() - began).toBeLessThan(5000);
      const asked = () => server.requests.length;
      const before = asked();
      a.how.clock += 290;
      const next = await save(a.forge, "two", { base: first.file });
      expect(next.servers).toEqual([new URL(second.url).host]);
      expect(asked()).toBe(before);
      // Then it has its old place again.
      server.mute = [];
      a.how.clock += 20;
      expect((await save(a.forge, "three", { base: next.file })).servers).toEqual([new URL(server.url).host]);
    }, 20_000);

    it("is still asked where it is the only one", async () => {
      const a = account();
      server.mute = ["HEAD"];
      expect(await refusal(save(a.forge, "one"))).toMatchObject({ why: "unreachable" });
      server.mute = [];
      expect(await save(a.forge, "one")).toMatchObject({ listed: true });
    }, 20_000);
  });

  it("where none takes it, the reason is the one that helps most", async () => {
    const a = both();
    server.mediaOnly = second.closed = true;
    expect(await refusal(save(a.forge, "x"))).toMatchObject({ why: "no-fitting-server" });
    second.closed = false;
    second.room = 5;
    expect(await refusal(save(a.forge, "x"))).toMatchObject({ why: "full" });
    second.room = null;
    a.how.servers = [server.url, "http://127.0.0.1:9"];
    expect(await refusal(save(a.forge, "x"))).toMatchObject({ why: "unreachable" });
    expect([server.blobs.size, second.blobs.size]).toEqual([0, 0]);
  });
});

describe("a full server", () => {
  const used = () => [...server.blobs.values()].reduce((n, b) => n + b.bytes.length, 0);
  /** Twelve saves in a day: ten are listed, and the two before them made room and are waiting out their day. */
  const twelve = async (a: ReturnType<typeof account>) => {
    const ids = await line(a, 12);
    expect(await listed(a.forge)).toEqual(ids.slice(2).reverse());
    expect(server.blobs.size).toBe(12);
    return ids;
  };
  it("what made room already goes, and then the save goes through, one after another", async () => {
    const a = account();
    const ids = await twelve(a);
    server.room = used();
    for (let n = 0; n < 4; n++) {
      a.how.clock += 60;
      ids.push((await save(a.forge, `${a.how.clock}`, { base: ids.at(-1)! })).file);
      expect(await listed(a.forge)).toEqual(ids.slice(-10).reverse());
      expect(used()).toBeLessThanOrEqual(server.room);
    }
  });
  it("still full: the newest ten, the last of an earlier day and the named one all stay, and the answer says what uses the room", async () => {
    const a = account();
    const named = (await save(a.forge, "named", { checkpoint: "Named" })).file;
    const earlier = (await line(a, 2, named)).at(-1)!;
    a.how.clock += DAY;
    const ids = await line(a, 12, earlier);
    const before = await listed(a.forge);
    expect(before).toEqual([...ids.slice(2).reverse(), earlier, named]);
    server.room = used();
    const no = await refusal(save(a.forge, "x".repeat(4000), { base: ids.at(-1)! }));
    expect(no.why).toBe("full");
    expect(await listed(a.forge)).toEqual(before);
    expect(server.blobs.size).toBe(before.length);
    expect(no.more.room).toMatchObject({ of: server.room, used: used(), rest: 0, others: 0 });
    expect(no.more.room!.versions).toBeGreaterThan(no.more.room!.checkpoints);
    for (const id of before) expect((await a.device().forge.get(id)).bytes.length).toBeGreaterThan(0);
    // Room made by the person: the very same save goes through, with nothing else to do.
    server.room = null;
    expect(await save(a.forge, "x".repeat(4000), { base: ids.at(-1)! })).toMatchObject({ listed: true });
  });
  it("a server still busy with the same file is neither full nor done: nothing goes, and it is asked again later", async () => {
    const a = account();
    const ids = await line(a, 9);
    for (const busy of ["ask", "send"] as const) {
      server.busy = busy;
      expect(await refusal(save(a.forge, "next", { base: ids.at(-1)! }))).toMatchObject({ why: "slow", more: { after: 60 } });
    }
    expect(await listed(a.forge)).toHaveLength(9);
    expect(server.blobs.size).toBe(9);
    server.busy = null;
    expect(await save(a.forge, "next", { base: ids.at(-1)! })).toMatchObject({ listed: true });
  });
  it("removes nothing where the server doesn't have the newest five, or where the day's uploads are used up too", async () => {
    const a = account();
    const ids = await twelve(a);
    const newest = createDrive((await a.deps.load()).folders).find(ids.at(-1)!).file.sha256;
    server.room = used();
    const blob = server.blobs.get(newest)!;
    server.blobs.delete(newest);
    server.room = used();
    expect(await refusal(save(a.forge, "next", { base: ids.at(-1)! }))).toMatchObject({ why: "full" });
    server.blobs.set(newest, blob);
    server.room = used();
    server.daily = server.uploads;
    expect(await refusal(save(a.forge, "next", { base: ids.at(-1)! }))).toMatchObject({ why: "too-many-today" });
    expect(await listed(a.forge)).toHaveLength(10);
    expect(server.blobs.size).toBe(12);
  });
  /** As `a.forge`, with something done right before the `nth` time a file is sent: the server had said there was room. */
  const inTheMiddle = (a: ReturnType<typeof account>, happens: (nth: number) => void) => {
    let asked = 0;
    return createOwnFiles({ ...a.deps, auth: async (verb, at, sha256) => {
      // One note for asking, one for sending; then again for each time room was made and it is sent once more.
      if (verb === "upload" && server.requests.at(-1) === "HEAD /upload" && ++asked) happens(asked);
      return a.deps.auth(verb, at, sha256);
    } }, SITE);
  };
  const opens = async (a: ReturnType<typeof account>, ids: string[]) => {
    for (const id of ids) expect((await a.device().forge.get(id)).bytes.length).toBeGreaterThan(0);
  };

  it("in the middle of a save: room is made, and it goes through on the second sending", async () => {
    const a = account();
    const ids = await twelve(a);
    const forge = inTheMiddle(a, (nth) => nth === 1 && (server.room = used()));
    const saved = await save(forge, `${a.how.clock + 1}`, { base: ids.at(-1)! });
    expect(saved).toMatchObject({ listed: true, room: { of: server.room } });
    expect(server.requests.filter((r) => r === "PUT /upload")).toHaveLength(14);
    expect(await listed(a.forge)).toEqual([saved.file, ...ids.slice(3).reverse()]);
    await opens(a, [saved.file, ...ids.slice(3)]);
  });
  it("in the middle of a save, and no room to be made: nothing of it stays, all that was listed still opens, and it goes later", async () => {
    const a = account();
    const ids = await twelve(a);
    const forge = inTheMiddle(a, (nth) => nth === 1 && (server.room = used()));
    const no = await refusal(save(forge, "x".repeat(4000), { base: ids.at(-1)! }));
    expect(no).toMatchObject({ why: "full", more: { room: { of: server.room, used: used(), rest: 0 } } });
    const left = ids.slice(2).reverse();
    expect(await listed(a.forge)).toEqual(left);
    expect(server.blobs.size).toBe(10);
    await opens(a, left);
    server.room = null;
    expect(await save(a.forge, "x".repeat(2000), { base: ids.at(-1)! })).toMatchObject({ listed: true });
  });
  it("filled up again by another device while room was being made: it stops there, and says so", async () => {
    const a = account();
    const ids = await twelve(a);
    const forge = inTheMiddle(a, () => (server.room = used()));
    expect(await refusal(save(forge, `${a.how.clock + 1}`, { base: ids.at(-1)! }))).toMatchObject({ why: "full", more: { room: { rest: 0 } } });
    // One made room for the first try. It isn't repeated for as long as something else keeps filling it.
    expect(await listed(a.forge)).toEqual(ids.slice(2).reverse());
    await opens(a, ids.slice(2));
  });
  it("the connection lost after room was made: what is listed still opens, and nothing of the new one is left", async () => {
    const a = account();
    const ids = await twelve(a);
    const forge = inTheMiddle(a, (nth) => {
      if (nth === 1) server.room = used();
      else throw new Error("offline");
    });
    expect(await refusal(save(forge, `${a.how.clock + 1}`, { base: ids.at(-1)! }))).toMatchObject({ why: "unreachable" });
    expect(await listed(a.forge)).toEqual(ids.slice(2).reverse());
    expect(server.blobs.size).toBe(11);
    await opens(a, ids.slice(2));
  });
  it("costs the site nothing of its day, however often it is tried, before the upload or in the middle of it", async () => {
    const a = account();
    const box = new Map<string, string>();
    a.deps.pace = createOwnPace({ store: { get: async (k) => box.get(k), set: async (k, v) => void box.set(k, v) }, key: "k", now: () => a.how.clock * 1000 });
    const forge = createOwnFiles(a.deps, SITE);
    const base = (await save(forge, "one")).file;
    for (const at of ["ask", "send"] as const) {
      const tried = at === "ask" ? forge : createOwnFiles({ ...a.deps, auth: async (verb, server_, sha256) => {
        if (verb === "upload" && server.requests.at(-1) === "HEAD /upload") server.room = used();
        return a.deps.auth(verb, server_, sha256);
      } }, SITE);
      for (let n = 0; n < 5; n++) {
        a.how.clock += 60;
        server.room = at === "ask" ? used() : null;
        expect(await refusal(save(tried, "x".repeat(4000), { base }))).toMatchObject({ why: "full" });
      }
      expect(await a.deps.pace.today()).toMatchObject({ used: 1 });
    }
    server.room = null;
    a.how.clock += 60;
    expect(await save(forge, "x".repeat(4000), { base })).toMatchObject({ listed: true, today: { used: 2 } });
  });
  it("never lets go of the versions the site has open, however old they are", async () => {
    const a = account();
    const ids = await twelve(a);
    const open = createDrive((await a.deps.load()).folders).find(ids[0]!).file.sha256;
    server.room = used();
    expect(await refusal(save(a.forge, "x".repeat(4000), { base: ids.at(-1)!, open: [ids[0]!] }))).toMatchObject({ why: "full" });
    expect(server.blobs.has(open)).toBe(true);
    expect(server.blobs.size).toBe(11);
  });
  it("never lets go of what the new save itself needs", async () => {
    const a = account();
    const ids = await twelve(a);
    server.room = used();
    await save(a.forge, `${a.how.clock + 1}`, { base: ids.at(-1)!, uses: [ids[0]!] });
    expect(await a.forge.get(ids[0]!)).toMatchObject({ type: "application/x-forge" });
  });
});

describe("a tab left open from an older BitLogin", () => {
  it("saves the folder without the marks: no file is lost, and nothing is deleted from then on", async () => {
    const a = account();
    const ids = await line(a, 12);
    const state = await a.deps.load();
    const world = state.folders.find((f) => f.own)!;
    const { own: _mark, ...bare } = world;
    await a.deps.save({ save: [{ ...bare, at: world.at + 1, files: world.files.map(({ own: _own, ...file }) => file) }] });
    const bytes = server.blobs.size;
    a.how.clock += 3 * DAY;
    await line(a, 12);
    a.how.clock += 3 * DAY;
    await line(a, 1, (await listed(a.forge))[0]);
    const drive = createDrive((await a.deps.load()).folders);
    for (const id of ids) expect(server.blobs.has(drive.find(id).file.sha256)).toBe(true);
    expect(server.blobs.size).toBe(bytes + 13);
  }, 30_000);
});
