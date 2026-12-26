import { prepareBacklogExport } from "./backlog.js";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NostrSigner } from "@bitlogin/core/account";
import { generatePrivateKey } from "@bitlogin/core/crypto";
import { InMemoryKeyValueStore } from "@bitlogin/core/storage";
import type { NostrEvent, NostrFilter, RelayPublishOutcome } from "@bitlogin/core/nostr";
import { blossomAuth, loadDrive, saveDrive, type DriveRelays } from "../worker/driveStore.js";
import { BlossomError, openFile, sealFile, sha256Hex } from "./blossom.js";
import { createFiles, type FilesOptions, type FilesStore } from "./files.js";
import { startMockBlossom, type MockBlossom } from "./mockBlossom.js";

const text = (s: string) => new TextEncoder().encode(s);
const read = (b: Uint8Array) => new TextDecoder().decode(b);

function storeFor(signer: NostrSigner, mine: string[], silent = { on: false }) {
  const events = new Map<string, NostrEvent>();
  const relays = {
    relayUrls: ["wss://a.example", "wss://b.example"],
    async queryQuorum(filter: NostrFilter) {
      if (silent.on) return { outcomes: [], respondedCount: 0 };
      return { outcomes: [{ events: [...events.values()].filter((e) => (filter.kinds ?? []).includes(e.kind)) }], respondedCount: 2 };
    },
    async publishAll(event: NostrEvent) {
      if (!silent.on) events.set(event.tags.find((t) => t[0] === "d")?.[1] ?? event.id, event);
      return this.relayUrls.map((relayUrl) => ({ relayUrl, result: { ok: !silent.on, message: "" } })) as RelayPublishOutcome[];
    }
  } as DriveRelays;
  /** Files as another browser of the same account has them: the same relays, its own storage. */
  const elsewhere = () => storeOn({ signer, store: new InMemoryKeyValueStore(), relays });
  const storeOn = (deps: Parameters<typeof loadDrive>[0]): FilesStore => ({
    load: () => loadDrive(deps),
    save: (changes) => saveDrive(deps, changes),
    pubkey: async () => signer.getPublicKey(),
    auth: async (verb, server, sha256) => blossomAuth(signer, { verb, server, sha256 }),
    servers: async () => ({ mine, ranked: [] }),
    setServers: async (servers) => (mine = servers)
  });
  const kept = new InMemoryKeyValueStore();
  return Object.assign(storeOn({ signer, store: kept, relays }), { elsewhere, silent, forgetHere: () => (kept as unknown as { map: Map<string, unknown> }).map.clear() });
}

describe("a person's files on Blossom servers (docs/files.md)", () => {
  let one: MockBlossom;
  let two: MockBlossom;
  beforeAll(async () => {
    one = await startMockBlossom();
    two = await startMockBlossom();
  });
  afterAll(async () => {
    await one.close();
    await two.close();
  });
  beforeEach(() => {
    for (const server of [one, two]) Object.assign(server, { price: null, maxBytes: 10_000_000, lie: false, closed: false, mediaOnly: false });
    one.blobs.clear();
    two.blobs.clear();
  });
  const open = async (servers = [one.url], options: FilesOptions = {}) => {
    const signer = new NostrSigner(generatePrivateKey());
    const store = storeFor(signer, servers);
    const files = createFiles(store, options);
    await files.open();
    return { files, store, signer };
  };

  it("stores an Agents export once, privately inside the correct site's folder", async () => {
    const { store, signer } = await open();
    const owner = signer.getPublicKey(),
      site = "https://bitportal.network";
    const bytes = text("private backlog");
    const plan = await prepareBacklogExport({ drive: store, getPublicKey: async () => owner }, site, { owner, op: "export", name: "BACKLOG.md", bytes });
    expect(one.blobs.size).toBe(0);
    expect(await plan.save()).toEqual({ saved: { name: "BACKLOG.md", size: bytes.length, private: true } });
    await expect(plan.save()).rejects.toThrow();
    const fresh = createFiles(store);
    await fresh.open();
    const folder = fresh
      .drive()
      .children(fresh.drive().worldFolder(site).id)
      .find((f) => f.name === "Agents")!;
    const file = folder.files[0]!;
    expect(file.key).toBeTruthy();
    expect(one.blobs.get(file.sha256)?.type).toBe("application/octet-stream");
    expect(read(one.blobs.get(file.sha256)!.bytes)).not.toContain("private backlog");
    expect((await fresh.get(file.id)).bytes).toEqual(bytes);
  });

  it("reserves 28 bytes for private encryption at BitRelay's file limit before offering a save", async () => {
    const { store, signer } = await open(["https://blossom.bitblocks.network"]);
    const owner = signer.getPublicKey();
    const prepare = (size: number) =>
      prepareBacklogExport({ drive: store, getPublicKey: async () => owner }, "https://portal.bitblocks.network", {
        owner,
        op: "export",
        name: "backlog.json",
        bytes: new Uint8Array(size)
      });
    await expect(prepare(1_999_972)).resolves.toMatchObject({ servers: ["https://blossom.bitblocks.network"] });
    await expect(prepare(1_999_973)).rejects.toThrow(/1,999,972/);
  });

  it("refuses a changed owner, changed destination, payment and unsynced folder index", async () => {
    const { store, signer, files } = await open();
    const owner = signer.getPublicKey();
    let current = owner;
    const plan = () =>
      prepareBacklogExport({ drive: store, getPublicKey: async () => current }, "https://bitportal.network", {
        owner,
        op: "export",
        name: "backlog.json",
        bytes: text("{}")
      });
    const before = await plan();
    current = "f".repeat(64);
    await expect(before.save()).rejects.toThrow();
    current = owner;
    const changed = await plan();
    await store.setServers([two.url]);
    await expect(changed.save()).rejects.toThrow();
    expect(two.blobs.size).toBe(0);
    await files.setAutoPay(100);
    two.price = { invoice: "lnbc210n1mockinvoice", proof: "proof-of-payment" };
    await expect((await plan()).save()).rejects.toMatchObject({ code: "payment" });
    expect(two.blobs.size).toBe(0);
    two.price = null;
    const save = store.save;
    store.save = async (c) => ({ ...(await save(c)), unsaved: true });
    await expect((await plan()).save()).rejects.toThrow(/sync incomplete/);
  });

  it("seals a private file so its server holds nothing readable, and opens it again", async () => {
    const { sealed, key } = await sealFile(text("my diary"));
    expect(read(sealed)).not.toContain("diary");
    expect(read(await openFile(sealed, key))).toBe("my diary");
    // Another key, or one changed byte, opens nothing.
    await expect(openFile(sealed, "00".repeat(32))).rejects.toBeInstanceOf(BlossomError);
    sealed[20] = (sealed[20] ?? 0) ^ 1;
    await expect(openFile(sealed, key)).rejects.toMatchObject({ code: "mismatch" });
    // The same file sealed twice is two different blobs: a server can't tell two people keep the same thing.
    expect(await sha256Hex((await sealFile(text("x"))).sealed)).not.toBe(await sha256Hex((await sealFile(text("x"))).sealed));
  });

  it("saves a public file as it is and a private one sealed, and reads both back", async () => {
    const { files } = await open();
    const pub = await files.put(files.ROOT, { name: "hello.txt", type: "text/plain", bytes: text("hello world") }, { private: false });
    const priv = await files.put(files.ROOT, { name: "diary.txt", type: "text/plain", bytes: text("my diary") }, { private: true });
    // The public one is on the server as it was written, under the hash of its bytes, and has a link.
    expect(read(one.blobs.get(pub.sha256)!.bytes)).toBe("hello world");
    expect(files.link(pub.id)).toBe(`${one.url}/${pub.sha256}`);
    // The private one is there too, and says nothing: not its words, not what kind of file it is. And it has no link.
    const held = one.blobs.get(priv.sha256)!;
    expect(read(held.bytes)).not.toContain("diary");
    expect(held.type).toBe("application/octet-stream");
    expect(files.link(priv.id)).toBeNull();
    expect(read((await files.get(priv.id)).bytes)).toBe("my diary");
    expect(await files.get(pub.id)).toMatchObject({ name: "hello.txt", type: "text/plain" });
    expect(files.usage()).toEqual([{ server: one.url, bytes: pub.size + priv.size, files: 2 }]);
  });

  it("a look at the browser's copy that answers late changes nothing (2026-12-22)", async () => {
    const { files: earlier, store } = await open();
    await earlier.newFolder(earlier.ROOT, "Old");
    const old = { ...(await store.load()), offline: true };
    let answer = () => {};
    const files = createFiles({ ...store, peek: () => new Promise((done) => (answer = () => done(old))) });
    const late = files.peek();
    await files.open();
    await files.newFolder(files.ROOT, "New");
    const after = files.state();
    answer();
    expect(await late).toBeNull();
    expect(files.state()).toBe(after);
    expect(files.state().offline).toBe(false);
    expect(files.drive().children(files.ROOT).map((f) => f.name).sort()).toEqual(["New", "Old"]);
    const inTime = createFiles({ ...store, peek: async () => old });
    expect(await inTime.peek()).toBe(old);
    expect(inTime.drive().children(inTime.ROOT).map((f) => f.name)).toEqual(["Old"]);
  });

  const namesIn = (files: { drive(): { children(id: string): { name: string }[]; folder(id: string): { files: { name: string }[] } }; ROOT: string }) =>
    [...files.drive().children(files.ROOT), ...files.drive().folder(files.ROOT).files].map((f) => f.name).sort();
  const reopened = async (store: FilesStore) => {
    const files = createFiles(store);
    await files.open();
    return files;
  };
  const note = (name: string) => ({ name, type: "text/plain", bytes: text(name) });

  it("a change starts from the folders as they are now: what another tab or device added stays", async () => {
    const { files, store } = await open();
    const mine = await files.put(files.ROOT, note("mine.txt"), { private: true });
    // Another tab shares this browser's storage; another device has its own.
    for (const [who, there] of [["tab", await reopened(store)], ["device", await reopened(store.elsewhere())]] as const) {
      await there.put(there.ROOT, note(`${who}.txt`), { private: true });
      await files.rename({ file: mine.id }, `renamed-${who}.txt`);
      expect(namesIn(await reopened(store.elsewhere())), who).toContain(`${who}.txt`);
      expect(namesIn(files), who).toContain(`${who}.txt`);
    }
    expect(namesIn(await reopened(store.elsewhere()))).toEqual(["device.txt", "renamed-device.txt", "tab.txt"]);
  });

  it("what was deleted on another device isn't brought back by a change here", async () => {
    const { files, store } = await open();
    const gone = await files.put(files.ROOT, note("gone.txt"), { private: true });
    const folder = await files.newFolder(files.ROOT, "Gone");
    const there = await reopened(store.elsewhere());
    await there.remove({ file: gone.id });
    await there.remove({ folder: folder.id });
    await files.put(files.ROOT, note("new.txt"), { private: true });
    expect(namesIn(await reopened(store.elsewhere()))).toEqual(["new.txt"]);
    await expect(files.rename({ folder: folder.id }, "Back")).rejects.toThrow(/no longer there/u);
    expect(namesIn(await reopened(store.elsewhere()))).toEqual(["new.txt"]);
  });

  it("several changes asked at once are all kept, also where relays are slow", async () => {
    const { store } = await open();
    const load = async () => {
      const read = await store.load();
      await new Promise((done) => setTimeout(done, 20));
      return read;
    };
    const slow = await reopened({ ...store, load });
    const refused = slow.newFolder("ab".repeat(8), "Nowhere");
    const made = Promise.all(["A", "B", "C"].map((name) => slow.newFolder(slow.ROOT, name)));
    const put = slow.put(slow.ROOT, note("d.txt"), { private: true });
    // One that can't be made stops none of the others.
    await expect(refused).rejects.toThrow(/no longer there/u);
    await Promise.all([made, put]);
    expect(namesIn(await reopened(store.elsewhere()))).toEqual(["A", "B", "C", "d.txt"]);
    expect(namesIn(slow)).toEqual(["A", "B", "C", "d.txt"]);
  });

  it("with no relay answering a change is kept here and sent later, on top of what was there", async () => {
    const { files, store } = await open();
    await files.put(files.ROOT, note("old.txt"), { private: true });
    store.silent.on = true;
    await files.newFolder(files.ROOT, "Later");
    await files.put(files.ROOT, note("new.txt"), { private: true });
    expect(files.state().unsaved).toBe(true);
    expect(namesIn(files)).toEqual(["Later", "new.txt", "old.txt"]);
    store.silent.on = false;
    expect(namesIn(await reopened(store.elsewhere()))).toEqual(["old.txt"]);
    expect((await reopened(store)).state().unsaved).toBe(false);
    expect(namesIn(await reopened(store.elsewhere()))).toEqual(["Later", "new.txt", "old.txt"]);
    // A new account's first folder, with relays silent from the start.
    const first = storeFor(new NostrSigner(generatePrivateKey()), [one.url], { on: true });
    const fresh = await reopened(first);
    await fresh.newFolder(fresh.ROOT, "First");
    expect(namesIn(fresh)).toEqual(["First"]);
  });

  it("with no relay answering and the browser's copy gone, the folders shown stay and nothing is written", async () => {
    const { files, store } = await open();
    await files.put(files.ROOT, note("old.txt"), { private: true });
    store.silent.on = true;
    store.forgetHere();
    await expect(files.newFolder(files.ROOT, "New")).rejects.toThrow(/nothing was changed/u);
    expect(namesIn(files)).toEqual(["old.txt"]);
    store.silent.on = false;
    expect(namesIn(await reopened(store))).toEqual(["old.txt"]);
  });

  it("in a browser that has never read the top folder, silent relays aren't taken for an empty one", async () => {
    const { files, store } = await open();
    await files.put(files.ROOT, note("old.txt"), { private: true });
    store.silent.on = true;
    const other = store.elsewhere();
    const fresh = await reopened(other);
    await fresh.newFolder(fresh.ROOT, "Later");
    await expect(fresh.put(fresh.ROOT, note("new.txt"), { private: true })).rejects.toThrow(/nothing was changed/u);
    store.silent.on = false;
    await fresh.put(fresh.ROOT, note("new.txt"), { private: true });
    expect(namesIn(await reopened(store.elsewhere()))).toEqual(["Later", "new.txt", "old.txt"]);
  });

  /** Runs `then` once, when the server has taken an upload and the change that names it is about to read the folders. */
  const onceSent = (store: FilesStore, then: () => Promise<unknown>) => {
    const load = store.load;
    const before = one.requests.length;
    store.load = async () => {
      if (one.requests.slice(before).includes("PUT /upload")) {
        store.load = load;
        await then();
      }
      return load();
    };
  };
  const sentTo = (server: MockBlossom, since: number) => server.requests.slice(since).filter((r) => r.startsWith("PUT"));

  it("a change that can't be made is refused before anything is sent or paid", async () => {
    const { files, store } = await open();
    const folder = await files.newFolder(files.ROOT, "Gone");
    await (await reopened(store.elsewhere())).remove({ folder: folder.id });
    const before = one.requests.length;
    for (const how of [{ private: true }, { private: false }]) await expect(files.put(folder.id, note("big.mp4"), how)).rejects.toThrow(/no longer there/u);
    store.silent.on = true;
    store.forgetHere();
    await expect((await reopened(store.elsewhere())).put("root", note("big.mp4"), { private: false })).rejects.toThrow(/nothing was changed/u);
    expect(sentTo(one, before)).toEqual([]);
  });

  it("a folder removed elsewhere while a file goes up leaves no bytes behind, on either server", async () => {
    const { files, store } = await open([one.url, two.url]);
    for (const how of [{ private: true }, { private: false }]) {
      const folder = await files.newFolder(files.ROOT, "Here");
      let sent = 0;
      onceSent(store, async () => {
        sent = one.blobs.size + two.blobs.size;
        const there = await reopened(store.elsewhere());
        await there.remove({ folder: folder.id });
      });
      await expect(files.put(folder.id, note("new.txt"), how)).rejects.toThrow(/no longer there/u);
      expect(sent, "it was sent").toBe(2);
      expect([one.blobs.size, two.blobs.size]).toEqual([0, 0]);
      expect(namesIn(files)).toEqual([]);
    }
  });

  it("the same bytes under another name stay, and so do those the server had before, or whose change may have been saved", async () => {
    const { files, store } = await open();
    const sha256 = await sha256Hex(text("same.txt"));
    const there = await reopened(store.elsewhere());
    const refused = async (meanwhile: () => Promise<unknown>) => {
      const folder = await files.newFolder(files.ROOT, "Here");
      onceSent(store, async () => {
        await there.open();
        await there.remove({ folder: folder.id });
        await meanwhile();
      });
      await expect(files.put(folder.id, note("same.txt"), { private: false })).rejects.toThrow(/no longer there/u);
    };
    // Another device saves the same public file while this one is on its way.
    let twin = "";
    await refused(async () => (twin = (await there.put(there.ROOT, note("same.txt"), { private: false })).id));
    expect(one.blobs.has(sha256)).toBe(true);
    await there.remove({ file: twin });
    expect(one.blobs.size).toBe(0);
    // Put there by another app: nothing in the folders names it, and it isn't this change's to delete.
    one.blobs.set(sha256, { bytes: Buffer.from("same.txt"), type: "text/plain", owner: await store.pubkey!() });
    await refused(async () => {});
    expect(one.blobs.has(sha256)).toBe(true);
    one.blobs.clear();
    // Handed over to be saved, and no answer came.
    const save = store.save;
    store.save = async (changes) => {
      await save(changes);
      throw new Error("no answer");
    };
    await expect(files.put(files.ROOT, note("same.txt"), { private: false })).rejects.toThrow("no answer");
    store.save = save;
    expect(one.blobs.has(sha256)).toBe(true);
    expect(namesIn(await reopened(store.elsewhere()))).toEqual(["same.txt"]);
  });

  it("relays that fall silent while a file goes up: sealed bytes are deleted, public ones may be named elsewhere by now", async () => {
    for (const how of [{ private: true }, { private: false }]) {
      const { files, store } = await open();
      await files.put(files.ROOT, note("old.txt"), { private: true });
      onceSent(store, async () => {
        store.silent.on = true;
        store.forgetHere();
      });
      await expect(files.put(files.ROOT, note("new.txt"), how)).rejects.toThrow(/nothing was changed/u);
      expect(one.blobs.size, String(how.private)).toBe(how.private ? 1 : 2);
      expect(namesIn(files)).toEqual(["old.txt"]);
      one.blobs.clear();
    }
  });

  describe("two tabs of one browser", () => {
    /** One lock for each name, in the order asked, as browsers have them. */
    const locks = () => {
      const held = new Map<string, Promise<unknown>>();
      return {
        request: (name: string, o: { signal?: AbortSignal }, work: () => Promise<unknown>) => {
          const before = held.get(name) ?? Promise.resolve();
          const given = new Promise<void>((go, stop) => {
            o.signal?.addEventListener("abort", () => stop(o.signal!.reason));
            void before.then(() => go());
          });
          const mine = given.then(work);
          held.set(name, Promise.allSettled([before, mine]));
          return mine;
        }
      };
    };
    const slowly = async (store: FilesStore) => {
      const load = async () => {
        const read = await store.load();
        await new Promise((done) => setTimeout(done, 20));
        return read;
      };
      return reopened({ ...store, load });
    };
    it("take turns: both changes stay, though both were asked while the other was reading", async () => {
      vi.stubGlobal("navigator", { locks: locks() });
      try {
        const { store } = await open();
        const [left, right] = [await slowly(store), await slowly(store)];
        await Promise.all([left.put(left.ROOT, note("left.txt"), { private: true }), right.put(right.ROOT, note("right.txt"), { private: true }), left.newFolder(left.ROOT, "Left")]);
        expect(namesIn(await reopened(store.elsewhere()))).toEqual(["Left", "left.txt", "right.txt"]);
      } finally {
        vi.unstubAllGlobals();
      }
    });
    it("where the other never ends, a change is refused after a while and nothing is changed", async () => {
      const all = locks();
      vi.stubGlobal("navigator", { locks: all });
      const wait = vi.spyOn(AbortSignal, "timeout").mockImplementation(() => {
        const stop = new AbortController();
        setTimeout(() => stop.abort(new Error("timeout")), 30);
        return stop.signal;
      });
      try {
        const { files, store } = await open();
        void all.request(`bitlogin:drive:${await store.pubkey!()}`, {}, () => new Promise(() => {}));
        const before = one.requests.length;
        await expect(files.put(files.ROOT, note("new.txt"), { private: true })).rejects.toThrow(/being changed in another tab/u);
        expect(sentTo(one, before)).toEqual([]);
        expect(namesIn(await reopened(store.elsewhere()))).toEqual([]);
        // Another account's changes don't wait for it.
        const other = await open();
        await other.files.newFolder(other.files.ROOT, "Free");
      } finally {
        wait.mockRestore();
        vi.unstubAllGlobals();
      }
    });
  });

  it("is still there on another device, private key and all", async () => {
    const { files, store } = await open();
    const docs = await files.newFolder(files.ROOT, "Documents");
    const priv = await files.put(docs.id, { name: "diary.txt", type: "text/plain", bytes: text("my diary") }, { private: true });
    const again = createFiles(store);
    await again.open();
    const found = again.drive().children(again.ROOT)[0]!;
    expect(found.name).toBe("Documents");
    expect(read((await again.get(found.files[0]!.id)).bytes)).toBe("my diary");
    expect(found.files[0]!.id).toBe(priv.id);
  });

  it("moves, copies and deletes like a file browser, and deletes the bytes only with the last name", async () => {
    const { files } = await open();
    const a = await files.newFolder(files.ROOT, "A");
    const b = await files.newFolder(files.ROOT, "B");
    const file = await files.put(a.id, { name: "photo.jpg", type: "image/jpeg", bytes: text("jpeg bytes") }, { private: false });
    await files.move({ file: file.id }, b.id);
    expect(files.drive().folder(b.id).files.map((f) => f.name)).toEqual(["photo.jpg"]);
    const copy = await files.copy(file.id, a.id);
    // Copying uploaded nothing: one blob, two names.
    expect(one.blobs.size).toBe(1);
    await files.rename({ file: copy.id }, "photo copy.jpg");
    await files.remove({ file: file.id });
    expect(one.blobs.size).toBe(1);
    await files.remove({ file: copy.id });
    expect(one.blobs.size).toBe(0);
    // A folder goes with everything in it.
    await files.put(a.id, { name: "x.txt", type: "text/plain", bytes: text("x") }, { private: true });
    await files.remove({ folder: a.id });
    expect(one.blobs.size).toBe(0);
    expect(files.drive().children(files.ROOT).map((f) => f.name)).toEqual(["B"]);
  });

  it("keeps a second copy on a second server, and reads from it when the first has lost the file", async () => {
    const { files } = await open([one.url, two.url]);
    const file = await files.put(files.ROOT, { name: "keep.txt", type: "text/plain", bytes: text("keep me") }, { private: true });
    expect(file.servers).toEqual([one.url, two.url]);
    one.blobs.clear();
    expect(read((await files.get(file.id)).bytes)).toBe("keep me");
    // A server that hands back other bytes is not believed: the hash says so, and the next server is asked.
    one.lie = true;
    one.blobs.set(file.sha256, { bytes: Buffer.from("x"), type: "x/y", owner: "" });
    expect(read((await files.get(file.id)).bytes)).toBe("keep me");
    two.blobs.clear();
    await expect(files.get(file.id)).rejects.toBeInstanceOf(BlossomError);
  });

  it("tells full storage from a day used up, and names the server that said so where the next can't be reached", async () => {
    const put = (files: Awaited<ReturnType<typeof open>>["files"], name: string) => files.put(files.ROOT, { name, type: "text/plain", bytes: text(name) }, { private: false }).catch((err) => err);
    const host = new URL(one.url).host;
    const { files } = await open();
    try {
      one.room = 5;
      expect(await put(files, "longer than five")).toMatchObject({ code: "full", told: true, message: `Your ${host} storage is full. Delete something, then try again.` });
      const both = (await open([one.url, "http://127.0.0.1:9"])).files;
      expect(await put(both, "longer than five")).toMatchObject({ code: "full", told: true });
      // Taken by the other: saved, and said where it is and where not.
      const missed: unknown[] = [];
      const partly = (await open([one.url, two.url])).files;
      const saved = await partly.put(partly.ROOT, { name: "b.txt", type: "text/plain", bytes: text("longer than five") }, { private: false, missed: (at) => missed.push(at) });
      expect(saved.servers).toEqual([two.url]);
      expect(missed).toEqual([{ held: [new URL(two.url).host], server: host, why: `Your ${host} storage is full. Delete something, then try again.` }]);
      one.room = null;
      one.daily = 0;
      expect(await put(files, "one more")).toMatchObject({ code: "quota", told: true, message: `${host} takes no more files from you today. Try again in 1 hour.` });
      expect(files.drive().folder(files.ROOT).files).toEqual([]);
    } finally {
      one.room = null;
      one.daily = null;
    }
  });

  it("says when a server is full, closed or too small, in the server's own words, and keeps no entry for a file that was not saved", async () => {
    const { files } = await open();
    one.maxBytes = 5;
    const tooBig = await files.put(files.ROOT, { name: "big.bin", type: "application/octet-stream", bytes: text("more than five bytes") }, { private: false }).catch((err) => err);
    expect(tooBig).toMatchObject({ code: "too-large", reason: "File too large. Max allowed size is 5 bytes." });
    one.maxBytes = 10_000_000;
    one.closed = true;
    await expect(files.put(files.ROOT, { name: "a.txt", type: "text/plain", bytes: text("a") }, { private: false })).rejects.toMatchObject({ code: "refused" });
    expect(files.drive().folder(files.ROOT).files).toEqual([]);
    expect(await files.check(one.url)).toMatchObject({ state: "closed", reason: "members only" });
    one.closed = false;
    expect(await files.check(one.url)).toMatchObject({ state: "free" });
    expect(await files.check("http://127.0.0.1:9")).toMatchObject({ state: "unreachable" });
    await expect(createFiles(storeFor(new NostrSigner(generatePrivateKey()), [])).put("root", { name: "a", type: "", bytes: text("a") }, { private: false })).rejects.toThrow(/Choose a file server/u);
  });

  it("keeps a private file on a server that takes any file, where the first takes pictures and video only", async () => {
    // As it is in the wild: several of the most used servers take media and refuse everything else.
    const { files } = await open([one.url, two.url]);
    one.mediaOnly = true;
    expect(await files.check(one.url)).toMatchObject({ state: "media-only", reason: "unsupported content type: application/octet-stream" });
    // A public picture goes to both.
    const picture = await files.put(files.ROOT, { name: "cat.png", type: "image/png", bytes: text("png bytes") }, { private: false });
    expect(picture.servers).toEqual([one.url, two.url]);
    // A private file is sealed, so the first server can't tell it is a picture, and won't have it: the second keeps it.
    const secret = await files.put(files.ROOT, { name: "cat.png", type: "image/png", bytes: text("png bytes") }, { private: true });
    expect(secret.servers).toEqual([two.url]);
    expect(read((await files.get(secret.id)).bytes)).toBe("png bytes");
    // With only such a server, a private file can't be kept, and the person is told why.
    const { files: only } = await open([one.url]);
    await expect(only.put(only.ROOT, { name: "notes.txt", type: "text/plain", bytes: text("notes") }, { private: true })).rejects.toMatchObject({ code: "kind" });
    expect(only.drive().folder(only.ROOT).files).toEqual([]);
  });

  it("pays a server that asks, without asking the person, only up to what they allowed", async () => {
    const paid: string[] = [];
    const asked: number[] = [];
    let answer = false;
    const payer = { quote: async (invoice: string) => ({ sats: 21, pay: async () => (paid.push(invoice), "proof-of-payment") }) };
    const { files } = await open([one.url], { payer, confirmPay: async (sats) => (asked.push(sats), answer) });
    one.price = { invoice: "lnbc210n1mockinvoice", proof: "proof-of-payment" };
    expect(await files.check(one.url)).toMatchObject({ state: "paid", invoice: "lnbc210n1mockinvoice" });
    // Nothing allowed yet, and the person says no: nothing is paid, nothing uploaded, nothing kept.
    await expect(files.put(files.ROOT, { name: "a.txt", type: "text/plain", bytes: text("a") }, { private: false })).rejects.toMatchObject({ code: "payment" });
    expect([paid, asked, one.blobs.size]).toEqual([[], [21], 0]);
    // The person says yes this once.
    answer = true;
    await files.put(files.ROOT, { name: "a.txt", type: "text/plain", bytes: text("a") }, { private: false });
    expect([paid.length, asked, one.blobs.size]).toEqual([1, [21, 21], 1]);
    // Up to 20 sats without asking: 21 still asks. Up to 50: paid without a word.
    await files.setAutoPay(20);
    await files.put(files.ROOT, { name: "b.txt", type: "text/plain", bytes: text("b") }, { private: false });
    expect(asked.length).toBe(3);
    await files.setAutoPay(50);
    await files.put(files.ROOT, { name: "c.txt", type: "text/plain", bytes: text("c") }, { private: false });
    expect([paid.length, asked.length, one.blobs.size]).toEqual([3, 3, 3]);
    // With no wallet to pay from, a paid server takes nothing.
    const { files: broke } = await open([one.url]);
    await expect(broke.put(broke.ROOT, { name: "d.txt", type: "text/plain", bytes: text("d") }, { private: false })).rejects.toMatchObject({ code: "payment" });
  });

  it("gives a permission note that works for one file at one server and nothing else", async () => {
    const { files, store, signer } = await open([one.url]);
    const file = await files.put(files.ROOT, { name: "mine.txt", type: "text/plain", bytes: text("mine") }, { private: false });
    // A stranger's note deletes nothing of this person's.
    const stranger = new NostrSigner(generatePrivateKey());
    const tryDelete = (token: string, server = one.url, sha = file.sha256) => fetch(`${server}/${sha}`, { method: "DELETE", headers: { Authorization: `Nostr ${token}` } }).then((r) => r.status);
    expect(await tryDelete(blossomAuth(stranger, { verb: "delete", server: one.url, sha256: file.sha256 }))).toBe(403);
    // The owner's note for the other server, for another file, or to upload, does not delete this one here.
    // (A note names its server by domain alone, as BUD-11 says, so this one is made for another domain.)
    expect(await tryDelete(blossomAuth(signer, { verb: "delete", server: "https://other-server.example", sha256: file.sha256 }))).toBe(401);
    expect(await tryDelete(await store.auth("delete", one.url, "cd".repeat(32)))).toBe(401);
    expect(await tryDelete(await store.auth("upload", one.url, file.sha256))).toBe(401);
    expect(one.blobs.has(file.sha256)).toBe(true);
    expect(await tryDelete(await store.auth("delete", one.url, file.sha256))).toBe(204);
  });

  it("makes a site's folder the first time, and saves there unless told otherwise", async () => {
    const { files } = await open();
    const folder = await files.worldFolder("https://gallery.bitblocks.network");
    expect(files.drive().path(folder.id).map((f) => f.name)).toEqual(["Files", "Worlds", "gallery.bitblocks.network"]);
    await files.put(folder.id, { name: "sculpture.glb", type: "model/gltf-binary", bytes: text("glb") }, { private: true });
    expect((await files.worldFolder("https://gallery.bitblocks.network")).files.map((f) => f.name)).toEqual(["sculpture.glb"]);
  });

  it("never replaces a server list it couldn't read: silence is not \"no servers\"", async () => {
    const signer = new NostrSigner(generatePrivateKey());
    const store = storeFor(signer, [one.url]);
    let silent = true;
    const asked = store.servers;
    store.servers = async () => (silent ? Promise.reject(new Error("No relay answered for your server list.")) : asked());
    const files = createFiles(store);
    await files.open();
    expect(files.serversRead()).toBe(false);
    expect(files.servers()).toEqual([]);
    await expect(files.setServers([two.url])).rejects.toThrow("couldn't be read");
    silent = false;
    await files.loadServers();
    expect(files.serversRead()).toBe(true);
    expect(await files.setServers([...files.servers(), two.url])).toEqual([one.url, two.url]);
  });
});
