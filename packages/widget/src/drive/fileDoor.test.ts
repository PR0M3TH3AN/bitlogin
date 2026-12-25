import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { carryFileAsk, createFileCarrier, readFileAsk, type FileAsk } from "./fileDoor.js";

const HASH = "a".repeat(64);
const AUTH = { authorization: "Nostr abc" };
const get = (url: string, more: object = {}) => ({ method: "GET", url, headers: AUTH, ...more });

describe("what the signer frame carries for a site's own folder", () => {
  it("is a Blossom request, whole, to a server's own address", () => {
    const put = { method: "PUT", url: "https://files.example/upload", headers: { ...AUTH, "x-sha-256": HASH, "content-type": "application/octet-stream" }, body: new Uint8Array(3) };
    expect(readFileAsk(put, false)).toEqual(put);
    for (const method of ["GET", "HEAD", "DELETE"]) expect(readFileAsk(get(`https://files.example/${HASH}`, { method }), false)).toMatchObject({ method });
    expect(readFileAsk(get("https://files.example/upload", { method: "HEAD" }), false)).toBeTruthy();
  });
  it("and nothing else", () => {
    const no: unknown[] = [
      null, "x", {}, get(`http://files.example/${HASH}`), get(`http://127.0.0.1:4000/${HASH}`), get(`https://files.example/${HASH}?a=1`), get(`https://files.example/${HASH}#a`), get(`https://files.example/api/${HASH}`),
      get(`https://me:pw@files.example/${HASH}`), get(`https://files.example/${HASH.toUpperCase()}`), get("https://files.example/"), get("https://files.example/upload"), get("https://files.example/upload", { method: "DELETE" }),
      get(`https://files.example/${HASH}`, { method: "PUT", body: new Uint8Array(1) }), get(`https://files.example/${HASH}`, { method: "POST" }), get(`https://files.example/${HASH}`, { body: new Uint8Array(1) }),
      get("https://files.example/upload", { method: "PUT" }), get("https://files.example/upload", { method: "PUT", body: "words" }), get(`https://files.example/${HASH}`, { headers: { cookie: "a" } }), get(`https://files.example/${HASH}`, { headers: { authorization: 5 } })
    ];
    for (const ask of no) expect(readFileAsk(ask, false), JSON.stringify(ask)).toBeNull();
    // A server on this machine, only where BitLogin runs on it too.
    expect(readFileAsk(get(`http://127.0.0.1:4000/${HASH}`), true)).toBeTruthy();
  });

  let server: Server | null = null;
  afterEach(() => void server?.close());
  const start = async (answer: (req: IncomingMessage, res: ServerResponse) => void) => {
    server = createServer(answer);
    await new Promise<void>((done) => server!.listen(0, "127.0.0.1", done));
    return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  };
  it("comes back with what a file server says, and no other header", async () => {
    const at = await start((_req, res) => res.writeHead(413, { "x-reason-code": "room-full", "x-room": "used=5;of=5", "x-secret": "no" }).end("full"));
    expect(await carryFileAsk({ method: "PUT", url: `${at}/upload`, headers: AUTH, body: new Uint8Array(3) }, fetch, true)).toEqual({ status: 413, headers: { "x-reason-code": "room-full", "x-room": "used=5;of=5" }, body: new Uint8Array([102, 117, 108, 108]) });
  });
  it("is never sent on to another address, a file that is fetched neither", async () => {
    // Said as an answer that hands nothing over, so the next server on the list is tried; no address is told.
    const ELSEWHERE = { status: 302, headers: {}, body: new Uint8Array(0) };
    const got: string[] = [];
    const at = await start((req, res) => {
      got.push(`${req.method} ${req.url}`);
      if (req.url === "/elsewhere") return void res.writeHead(200).end("ok");
      res.writeHead(307, { location: "/elsewhere" }).end();
    });
    expect(await carryFileAsk({ method: "PUT", url: `${at}/upload`, headers: AUTH, body: new Uint8Array(3) }, fetch, true)).toEqual(ELSEWHERE);
    for (const method of ["DELETE", "HEAD", "GET"]) expect(await carryFileAsk(get(`${at}/${HASH}`, { method }), fetch, true)).toEqual(ELSEWHERE);
    expect(got.some((one) => one.endsWith("/elsewhere"))).toBe(false);
    expect(got).toHaveLength(4);
  });
  it("stops at an answer that is too long, and at a server that isn't there", async () => {
    const at = await start((_req, res) => res.writeHead(200).end(Buffer.alloc(200_000)));
    expect(await carryFileAsk({ method: "PUT", url: `${at}/upload`, headers: AUTH, body: new Uint8Array(3) }, fetch, true)).toBeNull();
    expect((await carryFileAsk(get(`${at}/${HASH}`), fetch, true))?.body).toHaveLength(200_000);
    expect(await carryFileAsk(get(`http://127.0.0.1:1/${HASH}`), fetch, true)).toBeNull();
  });
  it("lets go of a question nobody answers after the short limit, and leaves a file its time", async () => {
    const left: string[] = [];
    const at = await start((req, res) => {
      res.on("close", () => void (res.writableEnded || left.push(req.method!)));
      if (req.method === "GET" || req.method === "PUT") req.resume().on("end", () => setTimeout(() => res.writeHead(200).end("ok"), 500));
    });
    for (const method of ["HEAD", "DELETE"]) expect(await carryFileAsk(get(`${at}/${HASH}`, { method }), fetch, true, 150)).toBeNull();
    await vi.waitFor(() => expect(left).toEqual(["HEAD", "DELETE"]));
    expect(await carryFileAsk(get(`${at}/${HASH}`), fetch, true, 150)).toMatchObject({ status: 200 });
    expect(await carryFileAsk({ method: "PUT", url: `${at}/upload`, headers: AUTH, body: new Uint8Array(3) }, fetch, true, 150)).toMatchObject({ status: 200 });
  });
});

describe("the worker's side of it", () => {
  it("puts each request to its page, and takes the answer that belongs to it", async () => {
    const sent: [string, FileAsk][] = [];
    const carrier = createFileCarrier((id, ask) => sent.push([id, ask]), 1000, async () => true);
    const one = carrier.fetch("https://files.example/upload", { method: "PUT", headers: { "X-SHA-256": HASH }, body: new Uint8Array([1, 2]).buffer });
    const two = carrier.fetch(`https://files.example/${HASH}`, { method: "GET" });
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(sent.map(([, ask]) => ask)).toEqual([{ method: "PUT", url: "https://files.example/upload", headers: { "x-sha-256": HASH }, body: new Uint8Array([1, 2]) }, { method: "GET", url: `https://files.example/${HASH}`, headers: {} }]);
    carrier.heard("another", { status: 500, headers: {}, body: new Uint8Array() });
    carrier.heard(sent[1]![0], { status: 200, headers: { "x-room": "used=1;of=2", "x-other": "a" }, body: new Uint8Array([7]) });
    const answer = await two;
    expect([answer.status, answer.headers.get("x-room"), answer.headers.get("x-other"), new Uint8Array(await answer.arrayBuffer())]).toEqual([200, "used=1;of=2", null, new Uint8Array([7])]);
    carrier.heard(sent[0]![0], null);
    await expect(one).rejects.toThrow();
  });
  it("puts none to the page that may not go", async () => {
    const [sent, asked]: [unknown[], string[]] = [[], []];
    const carrier = createFileCarrier((id) => sent.push(id), 1000, async (server) => (asked.push(server), Promise.reject(new Error("refused"))));
    await expect(carrier.fetch("https://files.example/upload", {})).rejects.toThrow(/not allowed/u);
    await expect(createFileCarrier((id) => sent.push(id), 1000, async () => false).fetch(`https://files.example/${HASH}`, {})).rejects.toThrow(/not allowed/u);
    expect([sent, asked]).toEqual([[], ["https://files.example"]]);
  });
  it("ends one that no page answers", async () => {
    vi.useFakeTimers();
    try {
      const gone = expect(createFileCarrier(() => {}, 1000, async () => true).fetch(`https://files.example/${HASH}`, {})).rejects.toThrow();
      await vi.advanceTimersByTimeAsync(1001);
      await gone;
    } finally {
      vi.useRealTimers();
    }
  });
  it("and the worker waits no longer for one either, should the page not say", async () => {
    vi.useFakeTimers();
    try {
      const ended: string[] = [];
      const carrier = createFileCarrier(() => {}, 540_000, async () => true);
      for (const method of ["HEAD", "DELETE", "GET"]) void carrier.fetch(`https://files.example/${HASH}`, { method }).catch(() => ended.push(method));
      await vi.advanceTimersByTimeAsync(10_001);
      expect(ended).toEqual(["HEAD", "DELETE"]);
      await vi.advanceTimersByTimeAsync(540_000);
      expect(ended).toEqual(["HEAD", "DELETE", "GET"]);
    } finally {
      vi.useRealTimers();
    }
  });
});
