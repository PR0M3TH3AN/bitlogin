import { afterEach, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { NostrSigner } from "@bitlogin/core/account";
import { generatePrivateKey, nip44Encrypt, hexToBytes } from "@bitlogin/core/crypto";
import { verifyNostrEvent } from "@bitlogin/core/nostr";
import { signBacklog } from "../worker/backlog.js";
import { previewBacklogImport, postBacklogImport } from "../worker/backlogImport.js";
import { SIGNER_ONLY_ACTIONS, DEVICE_ACTIONS, VR_ACTIONS } from "../worker/handoff.js";
import { checkedBacklogResult, importOrigin, readBacklog, type ImportRequest } from "./backlog.js";
import { publishBacklogImport } from "./backlogImport.js";

const signer = new NostrSigner(generatePrivateKey());
const other = new NostrSigner(generatePrivateKey());
const owner = signer.getPublicKey();
const relay = "wss://relay.bitblocks.network";
const target = "https://relay.bitblocks.network/v1/me/import";
const template = {
  kind: 30441,
  created_at: 1,
  content: "",
  tags: [
    ["d", "bitblocks.backlog.roster"],
    ["L", "bitblocks.backlog"],
    ["l", "roster", "bitblocks.backlog"],
    ["p", other.getPublicKey(), "runner"],
    ["relay", relay],
    ["decider", relay],
    ["lease", "30"],
    ["settle", "10"],
    ["claims", "1"]
  ]
};
const roster = signBacklog(signer, { op: "roster", owner, event: template })[0]!;
const items = Array.from({ length: 41 }, (_, n) => ({ title: "Example " + n }));
const events = signBacklog(signer, { op: "propose", owner, roster, items });
const request: ImportRequest = { op: "import", owner, roster, events };
const short = { ...request, events: events.slice(0, 2) };
const stored = (req: ImportRequest) => req.events.map(({ id }) => ({ id, status: "stored" as const }));
afterEach(() => vi.unstubAllGlobals());

it("keeps import out of generic grants and rejects changed input and non-BitRelay rosters", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  for (const allowed of [SIGNER_ONLY_ACTIONS, DEVICE_ACTIONS, VR_ACTIONS])
    for (const action of ["previewBacklogImport", "postBacklogImport"]) expect(allowed.has(action)).toBe(false);
  expect(importOrigin("https://bitlogin.network")).toBe(true);
  expect(importOrigin("https://login.bitportal.network")).toBe(true);
  expect(importOrigin("https://bitlogin.network.example")).toBe(false);
  expect(importOrigin("https://portal.bitblocks.network")).toBe(false);
  const another = signer.signEvent({
    ...template,
    tags: template.tags.map((t) => t.map((s) => (s === relay ? "wss://elsewhere.example" : s)))
  });
  const first = events[0]!;
  for (const change of [
    { owner: other.getPublicKey() },
    { url: target },
    { body: "{}" },
    { roster: another },
    { events: [roster] },
    { events: [first, first] },
    { events: [] },
    { events: Array(101).fill(first) },
    { events: [{ ...first, extra: 1 }] },
    { events: [{ ...first, content: "" }] },
    { events: [other.signEvent({ kind: first.kind, tags: first.tags, content: first.content, created_at: first.created_at })] }
  ])
    expect(readBacklog({ ...short, ...change })).toBeNull();
  expect(() => signBacklog(signer, short)).toThrow();
  await expect(postBacklogImport(other, short)).rejects.toThrow();
  await expect(postBacklogImport(signer, request)).rejects.toThrow();
  expect(fetch).not.toHaveBeenCalled();
});

it("opens the exact proposal text for review and refuses hidden state before any publication", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  expect(previewBacklogImport(signer, short)).toEqual(items.slice(0, 2));
  const first = events[0]!;
  const c = JSON.parse(first.content);
  const key = hexToBytes(signer.nip44Decrypt(owner, c.keys[owner]));
  c.body = nip44Encrypt(key, JSON.stringify({ title: "Changed", status: "ready" }));
  const invalid = signer.signEvent({ kind: 30442, tags: first.tags, created_at: first.created_at, content: JSON.stringify(c) });
  const bad = { ...short, events: [invalid] };
  expect(() => previewBacklogImport(signer, bad)).toThrow();
  await expect(postBacklogImport(signer, bad)).rejects.toThrow();
  expect(fetch).not.toHaveBeenCalled();
});

it("binds every fresh proof to the exact POST and returns only ordered statuses", async () => {
  const nonces = new Set<string>();
  const batches: number[] = [];
  vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
    expect(url).toBe(target);
    expect(options).toMatchObject({
      method: "POST",
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      redirect: "error"
    });
    const body = options.body as string;
    const sub = JSON.parse(body);
    const token = new Headers(options.headers).get("Authorization")!;
    expect(token.startsWith("Nostr ")).toBe(true);
    const proof = JSON.parse(Buffer.from(token.slice(6), "base64").toString());
    expect(verifyNostrEvent(proof)).toBe(true);
    expect(proof).toMatchObject({ kind: 27235, pubkey: owner, content: "" });
    expect(proof.tags).toEqual([
      ["u", target],
      ["method", "POST"],
      ["payload", createHash("sha256").update(body).digest("hex")],
      ["nonce", expect.stringMatching(/^[0-9a-f]{32}$/u)]
    ]);
    nonces.add(proof.tags[3][1]);
    batches.push(sub.events.length);
    return Response.json({ results: stored(sub).map((r) => ({ ...r, message: "omit me" })) });
  });
  const receipt = await publishBacklogImport(
    request,
    async () => true,
    (sub) => postBacklogImport(signer, sub)
  );
  expect(batches).toEqual([20, 20, 1]);
  expect(nonces.size).toBe(3);
  expect(receipt).toEqual({ results: stored(request) });
  expect(checkedBacklogResult(request, receipt)).toEqual(receipt);
  expect(checkedBacklogResult(request, { results: [...receipt.results].reverse() })).toBeNull();
  expect(checkedBacklogResult(request, { events })).toBeNull();
});

it("stops on partial, uncertain or expired approval and preserves known results", async () => {
  for (const status of ["superseded", "rejected", "not-tried"] as const) {
    const post = vi.fn(async (sub: ImportRequest) =>
      stored(sub).map((r, i) => ({ ...r, status: i === 1 ? status : ("duplicate" as const) }))
    );
    const { results } = await publishBacklogImport(request, async () => true, post);
    expect(post).toHaveBeenCalledTimes(1);
    expect(results[0]!.status).toBe("duplicate");
    expect(results[1]!.status).toBe(status);
    expect(results[20]!.status).toBe("not-tried");
  }
  let n = 0;
  const stopped = await publishBacklogImport(
    request,
    async () => ++n === 1,
    async (sub) => stored(sub)
  );
  expect(stopped.results.filter((r) => r.status === "stored")).toHaveLength(20);
  const lost = await publishBacklogImport(
    request,
    async () => true,
    async () => {
      throw Error("lost");
    }
  );
  expect(lost.results.filter((r) => r.status === "unknown")).toHaveLength(20);
  expect(lost.results.filter((r) => r.status === "not-tried")).toHaveLength(21);
});

it("does not acknowledge mismatched, missing or invalid server receipts", async () => {
  for (const reply of [
    Response.json({}, { status: 403 }),
    Response.json({ results: [] }),
    Response.json({ results: stored(short).reverse() }),
    Response.json({ results: stored(short).map((r) => ({ ...r, status: "ok" })) }),
    new Response("not JSON")
  ]) {
    vi.stubGlobal("fetch", async () => reply);
    await expect(postBacklogImport(signer, short)).rejects.toThrow();
  }
});

it("splits on UTF-8 size as well as event count", async () => {
  const large = { ...request, events: events.slice(0, 20).map((e) => ({ ...e, content: "界".repeat(20000) })) };
  const sizes: number[] = [];
  const result = await publishBacklogImport(
    large,
    async () => true,
    async (batch) => {
      sizes.push(Buffer.byteLength(JSON.stringify({ events: batch.events })));
      return stored(batch);
    }
  );
  expect(sizes).toHaveLength(2);
  expect(Math.max(...sizes)).toBeLessThanOrEqual(1024 * 1024);
  expect(result.results).toEqual(stored(large));
});
