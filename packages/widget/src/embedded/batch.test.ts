import { describe, expect, it } from "vitest";
import { BATCH_MOST_BYTES, BATCH_MOST_FILES, BATCH_POST_MS, cleanBatchTitle, createBatchPost, readBatchFiles, readBatchResult, type BatchFile } from "./batch.js";
import { readHandoffMessage, readSignerRequest, FILE_LIMIT_BYTES } from "./policy.js";

const file = (n: number, extra: Partial<BatchFile> & { private?: unknown } = {}) => ({ name: `forge-scene-${n}.gz`, type: "application/gzip", bytes: new Uint8Array([n + 1, 2, 3]), ...extra });
const hex = (c: string) => c.repeat(64);
const saved = (sha: string, size = 3, more: Record<string, unknown> = {}) => ({ sha256: sha, url: `https://blossom.example/${sha}`, size, ...more });

describe("a batch's files (docs/files.md F6d)", () => {
  it("is read whole, public files only", () => {
    expect(readBatchFiles([file(0), file(1, { private: false })])).toHaveLength(2);
    // A world is never told the server, hash or key of a private file: one is refused, never taken as public.
    expect(readBatchFiles([file(0), file(1, { private: true })])).toBeNull();
    expect(readBatchFiles([file(0), file(1, { private: "no" })])).toBeNull();
  });
  it("refuses all of it where one file doesn't read", () => {
    expect(readBatchFiles([file(0), { ...file(1), bytes: "not bytes" }])).toBeNull();
    expect(readBatchFiles([file(0), { ...file(1), name: "" }])).toBeNull();
    expect(readBatchFiles([file(0), { ...file(1), bytes: new Uint8Array(0) }])).toBeNull();
    expect(readBatchFiles([])).toBeNull();
    expect(readBatchFiles("files")).toBeNull();
  });
  it("holds to the limits: files, each file, and all of them together", () => {
    expect(BATCH_MOST_FILES).toBe(200);
    expect(BATCH_MOST_BYTES).toBe(200 * 1024 * 1024);
    expect(readBatchFiles(Array.from({ length: BATCH_MOST_FILES }, (_, i) => file(i % 200)))).toHaveLength(BATCH_MOST_FILES);
    expect(readBatchFiles(Array.from({ length: BATCH_MOST_FILES + 1 }, (_, i) => file(i % 200)))).toBeNull();
    expect(readBatchFiles([{ ...file(0), bytes: new Uint8Array(FILE_LIMIT_BYTES + 1) }])).toBeNull();
    const big = new Uint8Array(FILE_LIMIT_BYTES);
    const over = Math.floor(BATCH_MOST_BYTES / FILE_LIMIT_BYTES) + 1;
    expect(readBatchFiles(Array.from({ length: over }, (_, i) => ({ ...file(i), bytes: big })))).toBeNull();
  });
  it("names an unknown type plainly", () => {
    expect(readBatchFiles([{ ...file(0), type: "nonsense" }])![0]!.type).toBe("application/octet-stream");
    expect(readBatchFiles([{ ...file(0), type: "IMAGE/WEBP" }])![0]!.type).toBe("image/webp");
  });
  it("shows the world's title as one plain line", () => {
    expect(cleanBatchTitle("  Lantern\u202e Bay\n door ")).toBe("Lantern Bay door");
    expect(cleanBatchTitle("x".repeat(500))).toHaveLength(120);
    expect(cleanBatchTitle(7)).toBe("");
  });
  it("covers one post only, for ten minutes", () => {
    expect(BATCH_POST_MS).toBe(10 * 60_000);
    const [ada, bob] = ["a".repeat(64), "b".repeat(64)];
    const [forge, other] = ["https://forge.example", "https://other.example"];
    const post = createBatchPost();
    expect(post.use(ada, forge, 1000)).toBe(false);
    // Once, and one only.
    post.allow(ada, forge, 1000);
    expect(post.use(ada, forge, 1000 + BATCH_POST_MS - 1)).toBe(true);
    expect(post.use(ada, forge, 1001)).toBe(false);
    // Ten minutes, and no more.
    post.allow(ada, forge, 1000);
    expect(post.use(ada, forge, 1000 + BATCH_POST_MS)).toBe(false);
    // Another account, or nobody: not theirs to use, and gone for the first too.
    for (const who of [bob, null]) {
      post.allow(ada, forge, 1000);
      expect(post.use(who, forge, 1001)).toBe(false);
      expect(post.use(ada, forge, 1002)).toBe(false);
    }
    // Another site; and a lock, with the same account back a moment later.
    post.allow(ada, forge, 1000);
    expect(post.use(ada, other, 1001)).toBe(false);
    post.allow(ada, forge, 1000);
    post.clear();
    expect(post.use(ada, forge, 1001)).toBe(false);
  });
});

describe("the page's answer to a batch, checked in the signer", () => {
  const asked = readBatchFiles([file(0), file(1), file(2)])!;
  it("is taken whole, in order", () => {
    const r = readBatchResult({ files: [saved(hex("a")), saved(hex("b"), 3, { already: true }), saved(hex("c"))] }, asked);
    expect(r).toEqual({ files: [saved(hex("a")), { ...saved(hex("b")), already: true }, saved(hex("c"))] });
  });
  it("is refused where an entry isn't what was asked", () => {
    // A size other than the file's, a link that isn't to the hash, a link that isn't http(s).
    expect(readBatchResult({ files: [saved(hex("a"), 4), saved(hex("b")), saved(hex("c"))] }, asked)).toBeNull();
    expect(readBatchResult({ files: [{ ...saved(hex("a")), url: `https://blossom.example/${hex("d")}` }] , partial: true, reason: "full" }, asked)).toBeNull();
    expect(readBatchResult({ files: [{ ...saved(hex("a")), url: `javascript:${hex("a")}` }], partial: true, reason: "full" }, asked)).toBeNull();
    // More than was asked.
    expect(readBatchResult({ files: [saved(hex("a")), saved(hex("b")), saved(hex("c")), saved(hex("e"))] }, asked)).toBeNull();
  });
  it("says why where it stopped partway, and only then", () => {
    expect(readBatchResult({ files: [saved(hex("a"))], partial: true, reason: "server-refused" }, asked)).toEqual({ files: [saved(hex("a"))], partial: true, reason: "server-refused" });
    expect(readBatchResult({ files: [], partial: true, reason: "no-server" }, asked)).toEqual({ files: [], partial: true, reason: "no-server" });
    expect(readBatchResult({ files: [saved(hex("a"))] }, asked)).toBeNull();
    expect(readBatchResult({ files: [saved(hex("a"))], partial: true }, asked)).toBeNull();
    expect(readBatchResult({ files: [saved(hex("a"))], partial: true, reason: "because" }, asked)).toBeNull();
    expect(readBatchResult({ files: [saved(hex("a")), saved(hex("b")), saved(hex("c"))], partial: true, reason: "full" }, asked)).toBeNull();
  });
});

describe("the batch on the wire", () => {
  it("is a request a world may send", () => {
    const read = readSignerRequest({ nswp: "nswp-signer", v: 1, t: "file-save-batch", id: "b1", title: "Lantern Bay", files: [file(0)], post: true });
    expect(read).toMatchObject({ t: "file-save-batch", id: "b1", title: "Lantern Bay", post: true });
    expect(readSignerRequest({ nswp: "nswp-signer", v: 1, t: "file-save-batch", id: "b2", title: "Lantern Bay", files: [file(0)] })).toMatchObject({ post: false });
    // One that doesn't read is answered with no files, which the signer refuses: a world never waits on it.
    const none = { t: "file-save-batch", title: "", files: [], post: false };
    expect(readSignerRequest({ nswp: "nswp-signer", v: 1, t: "file-save-batch", id: "b3", title: "", files: [file(0)] })).toEqual({ ...none, id: "b3" });
    expect(readSignerRequest({ nswp: "nswp-signer", v: 1, t: "file-save-batch", id: "b4", title: "x", files: [file(0)], post: "yes" })).toEqual({ ...none, id: "b4" });
    expect(readSignerRequest({ nswp: "nswp-signer", v: 1, t: "file-save-batch", id: "b5", title: "x", files: [file(0, { private: true })] })).toEqual({ ...none, id: "b5" });
  });
  it("is asked on BitLogin's page as it was read", () => {
    const frame = (ask: unknown) => readHandoffMessage({ nswp: "nswp-handoff", v: 1, nonce: "n".repeat(16), t: "frame", world: "https://forge.bitblocks.network", recipient: hex("1"), pubkey: hex("2"), ask });
    expect(frame({ what: "batch", title: "Lantern Bay", files: [file(0)], post: true })).toMatchObject({ ask: { what: "batch", post: true } });
    expect(frame({ what: "batch", title: "Lantern Bay", files: [file(0)] })).not.toHaveProperty("ask");
  });
  it("carries each saved file from the page while it saves, with how far it has got", () => {
    const nonce = "n".repeat(16);
    const base = { nswp: "nswp-handoff", v: 1, nonce, world: "https://forge.bitblocks.network" };
    expect(readHandoffMessage({ ...base, t: "progress", saved: saved(hex("a")), done: 1, total: 3 })).toMatchObject({ t: "progress", done: 1, total: 3 });
    expect(readHandoffMessage({ ...base, t: "progress", saved: saved(hex("a")), done: 4, total: 3 })).toBeNull();
    expect(readHandoffMessage({ ...base, t: "progress", done: 1, total: 3 })).toBeNull();
    expect(readHandoffMessage({ ...base, t: "answer", batch: { files: [] } })).toMatchObject({ t: "answer", batch: { files: [] } });
    expect(readHandoffMessage({ ...base, t: "answer", batch: { files: [] }, wallet: "nostr+walletconnect://x" })).toBeNull();
  });
});
