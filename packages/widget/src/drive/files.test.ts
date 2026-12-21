import { prepareBacklogExport } from "./backlog.js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { NostrSigner } from "@bitlogin/core/account";
import { generatePrivateKey } from "@bitlogin/core/crypto";
import { InMemoryKeyValueStore } from "@bitlogin/core/storage";
import type { NostrEvent, NostrFilter, RelayPublishOutcome } from "@bitlogin/core/nostr";
import { blossomAuth, loadDrive, saveDrive, type DriveRelays } from "../worker/driveStore.js";
import { BlossomError, openFile, sealFile, sha256Hex } from "./blossom.js";
import { createFiles, type FilesOptions, type FilesStore } from "./files.js";
import { startMockBlossom, type MockBlossom } from "./mockBlossom.js";
import { runDrive } from "../embedded/driveApi.js";

const text = (s: string) => new TextEncoder().encode(s);
const read = (b: Uint8Array) => new TextDecoder().decode(b);

function storeFor(signer: NostrSigner, mine: string[]) {
  const events = new Map<string, NostrEvent>();
  const relays = {
    relayUrls: ["wss://a.example", "wss://b.example"],
    async queryQuorum(filter: NostrFilter) {
      return { outcomes: [{ events: [...events.values()].filter((e) => (filter.kinds ?? []).includes(e.kind)) }], respondedCount: 2 };
    },
    async publishAll(event: NostrEvent) {
      events.set(event.tags.find((t) => t[0] === "d")?.[1] ?? event.id, event);
      return this.relayUrls.map((relayUrl) => ({ relayUrl, result: { ok: true, message: "" } })) as RelayPublishOutcome[];
    }
  } as DriveRelays;
  const deps = { signer, store: new InMemoryKeyValueStore(), relays };
  const store: FilesStore = {
    load: () => loadDrive(deps),
    save: (changes) => saveDrive(deps, changes),
    auth: async (verb, server, sha256) => blossomAuth(signer, { verb, server, sha256 }),
    servers: async () => ({ mine, ranked: [] }),
    setServers: async (servers) => (mine = servers),
    pubkey: async () => signer.getPublicKey()
  };
  return store;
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

  it("shows what other apps put on the person's servers, and takes one in, seals a copy, or deletes it (the Drive everywhere)", async () => {
    const { files, signer } = await open([one.url]);
    const me = signer.getPublicKey();
    // One file of the Drive's own, and two another app put there for the same key, and one of someone else's.
    await files.put("root", { name: "mine.txt", type: "text/plain", bytes: text("mine") }, { private: false });
    const theirs = async (body: string, owner: string, type = "image/png") => {
      const bytes = Buffer.from(body);
      const hash = await sha256Hex(new Uint8Array(bytes));
      one.blobs.set(hash, { bytes, type, owner });
      return hash;
    };
    const a = await theirs("a picture from another app", me);
    const b = await theirs("a note from another app", me, "text/plain");
    await theirs("someone else's", "f".repeat(64));
    const found = await files.others();
    expect(found.unlisted).toEqual([]);
    expect(found.files.map((f) => f.sha256).sort()).toEqual([a, b].sort());
    expect(found.files.every((f) => f.server === one.url)).toBe(true);
    // Taken in: a public file of the Drive's, under the name given, and no longer "from other apps".
    const folder = await files.newFolder("root", "Pictures");
    const adopted = await files.adopt(found.files.find((f) => f.sha256 === a)!, folder.id, "holiday.png");
    expect(adopted).toMatchObject({ name: "holiday.png", sha256: a, servers: [one.url] });
    expect(adopted.key).toBeUndefined();
    expect((await files.others()).files.map((f) => f.sha256)).toEqual([b]);
    // A private copy: sealed, so a new blob; the other app's stays where it was.
    const note = (await files.others()).files[0]!;
    const sealed = await files.sealCopy(note, "root", "note.txt");
    expect(sealed.key).toBeTruthy();
    expect(read((await files.get(sealed.id)).bytes)).toBe("a note from another app");
    expect(one.blobs.has(b)).toBe(true);
    // Deleted from its server, with the person's own permission note.
    expect(await files.removeOther(note)).toBe(true);
    expect(one.blobs.has(b)).toBe(false);
  });

  it("reads BitRelay's own list for blossom.bitblocks.network, page by page, and checks every entry's shape", async () => {
    const signer = new NostrSigner(generatePrivateKey());
    const store = storeFor(signer, ["https://blossom.bitblocks.network"]);
    const asked: (string | undefined)[] = [];
    const h = (c: string) => c.repeat(64);
    store.relayFiles = async (cursor) => {
      asked.push(cursor);
      return cursor
        ? { status: 200, body: { items: [{ sha256: h("b"), size: 2, type: "image/png", uploadedAt: "2026-12-17T10:00:00Z" }], nextCursor: null } }
        : { status: 200, body: { items: [{ sha256: h("a"), size: 1, type: "text/plain", uploadedAt: 1_800_000_000 }, { sha256: "not a hash" }], nextCursor: "next-1" } };
    };
    const files = createFiles(store);
    await files.open();
    const found = await files.others();
    expect(asked).toEqual([undefined, "next-1"]);
    // Newest first: "a" was put there in 2027, "b" in 2026.
    expect(found.files.map((f) => [f.sha256, f.server])).toEqual([
      [h("a"), "https://blossom.bitblocks.network"],
      [h("b"), "https://blossom.bitblocks.network"],
    ]);
    // An answer that isn't a list is that server not saying.
    store.relayFiles = async () => ({ status: 401, body: null });
    expect((await files.others()).unlisted).toEqual(["https://blossom.bitblocks.network"]);
  });

  it("says which server didn't list its files, and shows the rest", async () => {
    const { files } = await open([one.url, "http://127.0.0.1:9"]);
    const found = await files.others();
    expect(found.unlisted).toEqual(["http://127.0.0.1:9"]);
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

  it("makes a private file public where it is, and private again, with the old bytes deleted each time (the Drive API)", async () => {
    const { files } = await open([one.url]);
    const folder = await files.newFolder("root", "Shared");
    const file = await files.put(folder.id, { name: "plan.txt", type: "text/plain", bytes: text("the plan") }, { private: true });
    const sealedHash = file.sha256;
    expect(files.link(file.id)).toBeNull();
    const url = await files.share(file.id);
    const shared = files.drive().find(file.id).file;
    expect(shared.key).toBeUndefined();
    expect(url).toBe(`${one.url}/${shared.sha256}`);
    expect(read(one.blobs.get(shared.sha256)!.bytes)).toBe("the plan");
    expect(one.blobs.has(sealedHash)).toBe(false);
    // Already public: just its link, nothing uploaded again.
    expect(await files.share(file.id)).toBe(url);
    await files.unshare(file.id);
    const back = files.drive().find(file.id).file;
    expect(back.key).toBeTruthy();
    expect(one.blobs.has(shared.sha256)).toBe(false);
    expect(read((await files.get(file.id)).bytes)).toBe("the plan");
    expect(read(one.blobs.get(back.sha256)!.bytes)).not.toContain("the plan");
    // Same name, same place, same id throughout.
    expect(back).toMatchObject({ id: file.id, name: "plan.txt" });
  });

  it("finds where a server's bytes are named in the Drive, by their hash, with the folders down to it", async () => {
    const { files } = await open([one.url]);
    const outer = await files.newFolder("root", "Outer");
    const inner = await files.newFolder(outer.id, "Inner");
    const file = await files.put(inner.id, { name: "deep.txt", type: "text/plain", bytes: text("deep") }, { private: false });
    const found = files.find(file.sha256)!;
    expect(found.file.id).toBe(file.id);
    expect(found.path.map((f) => f.name)).toEqual(["Files", "Outer", "Inner"]);
    expect(files.find("0".repeat(64))).toBeNull();
  });

  it("gives one save of many files its own folder under the site's, and the next when it is full (F6d)", async () => {
    const { files } = await open();
    const site = "https://forge.example";
    const first = await files.batchFolder(site, "Lantern Bay");
    expect(files.drive().path(first.id).map((f) => f.name)).toEqual(["Files", "Worlds", "forge.example", "Lantern Bay"]);
    // Many at once: nothing written until `keep`, and then all of it.
    for (let i = 0; i < 200; i++) files.drive().addFile(first.id, { name: `tile-${i}.gz`, sha256: i.toString(16).padStart(64, "0"), size: 1, type: "application/gzip", servers: [one.url] });
    await files.keep();
    const second = await files.batchFolder(site, "Lantern Bay");
    expect(second.name).toBe("Lantern Bay 2");
    // One with room is used again, never a new one for each save.
    expect((await files.batchFolder(site, "Lantern Bay")).id).toBe(second.id);
    const put = await files.put(second.id, { name: "a.gz", type: "application/gzip", bytes: text("a") }, { private: false, keepLater: true });
    await files.keep();
    await files.open();
    expect(files.find(put.sha256)?.path.map((f) => f.name)).toEqual(["Files", "Worlds", "forge.example", "Lantern Bay 2"]);
    expect(files.drive().folder(first.id).files).toHaveLength(200);
  });

  it("sees a server list chosen elsewhere while the Drive API holds the Drive open (BitRelay's trial, 2026-12-21)", async () => {
    // Opened with no server; one is then chosen on BitLogin's own Files page, in another tab: the same account's list,
    // changed under this open Drive. The site's next upload must use it, with no reload.
    const signer = new NostrSigner(generatePrivateKey());
    const store = storeFor(signer, []);
    const files = createFiles(store, {});
    await files.open();
    expect(files.servers()).toEqual([]);
    await store.setServers([one.url]);
    const put = (await runDrive(files, { op: "put", folder: "root", name: "a.txt", type: "text/plain", bytes: text("hello"), private: false })) as { sha256: string };
    expect(one.blobs.has(put.sha256)).toBe(true);
    expect(files.servers()).toEqual([one.url]);
    // One server changed for another is seen once the list is over a minute old; until then it is taken as it is.
    await store.setServers([two.url]);
    await files.freshServers(60_000);
    expect(files.servers()).toEqual([one.url]);
    await new Promise((done) => setTimeout(done, 5));
    await files.freshServers(1);
    expect(files.servers()).toEqual([two.url]);
    // The Drive still has cause to reach the first: a file of theirs is there.
    expect(files.reaches().sort()).toEqual([one.url, two.url].sort());
  });
});
