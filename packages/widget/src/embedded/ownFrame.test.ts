import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ASK_WAIT_MS, readHandoffMessage, readSignerRequest } from "./policy.js";

/**
 * A site's own worlds in the person's files, as its page asks for them (ownFrame.ts, signer.ts), with the real frame code,
 * and the browser's window, BitLogin's own window and the worker stood in for. The worker's part is in
 * worker/agentsWorker.test.ts, and the rules are in drive/ownFiles.test.ts.
 */
const FORGE = "https://forge.bitblocks.network";
const ME = "https://bitlogin.network";
const PERSON = "a".repeat(64);
const [KEY, FILE] = ["ab".repeat(12), "0123456789abcdef"];
const SAVED = { file: FILE, sha256: "e".repeat(64), size: 3, at: 5, listed: true, servers: ["BitRelay"] };
let site = FORGE;
/** What the account's record says, and whether relays can be read. */
let allowed: boolean | null = false;
let guest = false;
let calls: unknown[][] = [];
/** The frame's door to file servers, as the worker's client would use it. */
let network: (url: string, init: RequestInit) => Promise<Response> = async () => {
  throw new TypeError("Failed to fetch");
};
// In place before the frame puts its guard over it, once.
globalThis.fetch = ((url: string, init: RequestInit) => network(url, init)) as typeof fetch;
let door: ((ask: unknown) => Promise<unknown>) | null = null;
/** What the worker answers a save, once it is let. */
let answers: { saved: unknown; step: (at: string) => void; done: (answer: unknown) => void; gone: () => void } | null = null;

vi.mock("../headless.js", () => ({
  createHeadlessSigner: async () =>
    new Proxy({} as Record<string, unknown>, {
      get: (_, name) => {
        if (name === "then") return undefined;
        if (name === "destroy" || name === "onSignedOut" || name === "onTakenBack") return () => {};
        if (name === "restoreSignerGrant") return async () => ({ pubkey: PERSON, until: Date.now() / 1000 + 86400, ...(guest ? { guest: true } : {}) });
        if (name === "carryFiles") return (given: typeof door) => void (door = given);
        if (name === "beginHandoff") return async () => "d".repeat(64);
        if (name === "ownAllowed") return async (fresh: unknown) => (calls.push([name, fresh]), allowed);
        const no = allowed ? null : { refused: allowed === null ? "unread" : "not-allowed" };
        if (name === "ownPut") return (ask: unknown, step: (at: string) => void) => (calls.push([name, ask]), no ? Promise.resolve(no) : new Promise((done, gone) => (answers = { saved: SAVED, step, done, gone: () => gone(new Error("gone")) })));
        if (name === "ownWorlds") return async () => no ?? { worlds: [{ key: KEY, name: "Palm Bay", versions: 1, size: 3, at: 5 }] };
        if (name === "ownVersions") return async (key: unknown) => (calls.push([name, key]), no ?? { name: "Palm Bay", versions: [], newest: FILE, today: { used: 1, of: 60 } });
        if (name === "ownGet") return async () => no ?? { name: "Palm Bay", type: "application/x-forge", bytes: new Uint8Array([1]) };
        if (name === "ownName" || name === "ownRemove") return async (...a: unknown[]) => (calls.push([name, ...a]), no ?? { done: true });
        return async () => null;
      }
    })
}));

let heard: Record<string, unknown>[];
let toWindow: Record<string, unknown>[];
let listeners: ((e: unknown) => void)[];
let stop: () => void;
let parent: object;
let opened: object;
let n = 0;
const flush = async () => {
  for (let i = 0; i < 80; i++) await Promise.resolve();
};
const last = (id: string) => heard.filter((m) => m.id === id).at(-1);
const ask = async (request: Record<string, unknown>) => {
  const id = `ask-${++n}`;
  for (const hear of listeners) hear({ source: parent, origin: site, data: { nswp: "nswp-signer", v: 1, id, ...request } });
  await flush();
  return { id, answer: last(id) };
};
const fromWindow = async (message: Record<string, unknown>) => {
  for (const hear of listeners) hear({ source: opened, origin: ME, data: { nswp: "nswp-handoff", v: 1, nonce: "window-1", ...message } });
  await flush();
};
const start = async (at = FORGE) => {
  site = at;
  vi.stubGlobal("location", { origin: ME, href: `${ME}/signer/`, host: "bitlogin.network", ancestorOrigins: [site] });
  const { startEmbeddedSigner } = await import("./signer.js");
  stop = startEmbeddedSigner().stop;
  await flush();
  const { id } = await ask({ t: "want", family: "https://*.bitblocks.network", guest: true });
  await vi.waitFor(() => expect(last(id)).toBeDefined());
  return last(id);
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  allowed = false;
  guest = false;
  calls = [];
  answers = null;
  heard = [];
  toWindow = [];
  listeners = [];
  parent = { postMessage: (m: Record<string, unknown>) => void heard.push(m) };
  opened = { closed: false, postMessage: (m: Record<string, unknown>) => void toWindow.push(m) };
  vi.stubGlobal("window", { parent, addEventListener: (type: string, hear: (e: unknown) => void) => void (type === "message" && listeners.push(hear)), removeEventListener: () => {} });
  vi.stubGlobal("document", { visibilityState: "hidden", addEventListener: () => {}, removeEventListener: () => {} });
  vi.stubGlobal("BroadcastChannel", undefined);
});
afterEach(() => {
  stop?.();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const states = () => heard.filter((m) => m.t === "state");
const put = (more: object = {}) => ({ t: "own-put", key: KEY, name: "Palm Bay", bytes: new Uint8Array([1, 2, 3]), type: "application/x-forge", ...more });

describe("a site with a folder of its own in the person's files", () => {
  it("is offered at the Forge's own address alone, to a guest too, and told of the yes by its state", async () => {
    allowed = true;
    await start();
    expect(states().at(-1)).toMatchObject({ unlocked: true, offers: expect.arrayContaining(["own-files"]), more: ["own-files"] });
    stop();
    for (const at of ["https://portal.bitblocks.network", "https://forge.bitblocks.network.example.org"]) {
      listeners = [];
      heard = [];
      calls = [];
      await start(at);
      await flush();
      expect(JSON.stringify(heard), at).not.toContain("own-files");
      expect((await ask(put())).answer, at).toMatchObject({ t: "refused" });
      expect(calls, at).toEqual([]);
      stop();
    }
    listeners = [];
    guest = true;
    calls = [];
    expect(await start()).toMatchObject({ offers: expect.arrayContaining(["own-files"]), guest: true });
    expect((await ask(put())).answer).toMatchObject({ t: "refused", why: "not-allowed" });
    expect(calls).toEqual([]);
  });

  it("has its file requests carried by the frame, for a person at the Forge's own address alone", async () => {
    const sent: [string, RequestInit][] = [];
    network = async (url, init) => (sent.push([url, init]), new Response("ok"));
    const request = { method: "GET", url: `https://files.example/${"a".repeat(64)}`, headers: { authorization: "Nostr abc" } };
    allowed = true;
    await start();
    expect(await door!(request)).toMatchObject({ status: 200 });
    expect(sent).toEqual([[request.url, expect.objectContaining({ method: "GET", credentials: "omit", referrerPolicy: "no-referrer" })]]);
    // The frame's own fetch reaches none of it, as before.
    await expect(globalThis.fetch(request.url)).rejects.toThrow(/isn't one of your/u);
    expect(await door!({ ...request, url: "https://files.example/other" })).toBeNull();
    const old = door!;
    // The next to come is the guest.
    guest = true;
    await ask({ t: "lock" });
    expect(await old(request), "signed out").toBeNull();
    stop();
    for (const [at, visitor] of [["https://portal.bitblocks.network", false], [FORGE, true]] as const) {
      listeners = [];
      door = null;
      guest = visitor;
      await start(at);
      expect((await (door as ((ask: unknown) => Promise<unknown>) | null)?.(request)) ?? null, at).toBeNull();
      stop();
    }
    expect(sent).toHaveLength(1);
  });

  it("has nothing carried without the person's yes, nor from the moment it is taken back on BitLogin's page", async () => {
    let sent = 0;
    network = async () => (sent++, new Response("ok"));
    const channels: { onmessage?: (e: unknown) => void }[] = [];
    vi.stubGlobal("BroadcastChannel", class { onmessage?: (e: unknown) => void; constructor() { channels.push(this); } postMessage() {} close() {} });
    const request = { method: "DELETE", url: `https://files.example/${"a".repeat(64)}`, headers: { authorization: "Nostr abc" } };
    await start();
    expect(await door!(request), "never allowed").toBeNull();
    allowed = null;
    expect(await door!(request), "not known").toBeNull();
    stop();
    listeners = [];
    allowed = true;
    await start();
    expect(await door!(request)).toMatchObject({ status: 200 });
    // Another site's folder is no news here.
    for (const c of channels) c.onmessage?.({ data: { site: "https://portal.bitblocks.network", folder: false } });
    expect(await door!(request)).toMatchObject({ status: 200 });
    expect(sent).toBe(2);
    // No relay answers, so nothing is read: it is shut by the word alone.
    allowed = null;
    for (const c of channels) c.onmessage?.({ data: { site: FORGE, folder: false } });
    expect(await door!(request), "taken back").toBeNull();
    await flush();
    expect(states().at(-1)).not.toHaveProperty("more");
    expect(await door!(request), "still").toBeNull();
    expect(sent).toBe(2);
  });

  it("is told each step, again every twenty seconds, and then that it is saved", async () => {
    allowed = true;
    await start();
    const { id, answer } = await ask(put({ open: FILE, base: FILE, uses: [FILE], checkpoint: "Named" }));
    expect(answer).toMatchObject({ t: "own-saving", step: "sending" });
    expect(calls.at(-1)).toEqual(["ownPut", { key: KEY, name: "Palm Bay", bytes: new Uint8Array([1, 2, 3]), type: "application/x-forge", uses: [FILE], open: [FILE], base: FILE, checkpoint: "Named" }]);
    const steps = () => heard.filter((m) => m.id === id).map((m) => m.step ?? m.t);
    answers!.step("sending");
    answers!.step("checking");
    await vi.advanceTimersByTimeAsync(41_000);
    expect(steps()).toEqual(["sending", "checking", "checking", "checking"]);
    answers!.done(SAVED);
    await flush();
    expect(last(id)).toEqual(expect.objectContaining({ t: "own-saved", ...SAVED }));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(steps()).toHaveLength(5);
  });

  it("hears its worlds, versions, files and changes back under the names agreed", async () => {
    allowed = true;
    await start();
    expect((await ask({ t: "own-list" })).answer).toMatchObject({ t: "own-worlds", worlds: [{ key: KEY }] });
    expect((await ask({ t: "own-list", key: KEY })).answer).toMatchObject({ t: "own-versions", key: KEY, newest: FILE, today: { used: 1, of: 60 } });
    expect((await ask({ t: "own-get", file: FILE })).answer).toMatchObject({ t: "file", bytes: new Uint8Array([1]) });
    expect((await ask({ t: "own-name", file: FILE, name: "" })).answer).toMatchObject({ t: "own-done", file: FILE });
    expect((await ask({ t: "own-remove", file: FILE })).answer).toMatchObject({ t: "own-done", file: FILE });
    // Not whole, or not of the shape: no answer at all, and the worker isn't asked.
    const before = calls.length;
    for (const wrong of [put({ key: "x" }), put({ bytes: "abc" }), put({ bytes: new Uint8Array() }), put({ uses: ["a/b"] }), put({ base: 1 }), { t: "own-get", file: "root" }, { t: "own-list", key: 7 }]) expect((await ask(wrong)).answer, JSON.stringify(wrong)).toBeUndefined();
    expect(calls).toHaveLength(before);
  });

  it("after a take-back hears first that it isn't allowed, and only then the refusal", async () => {
    allowed = true;
    await start();
    allowed = false;
    heard = [];
    const { id } = await ask(put());
    const said = heard.filter((m) => m.t !== "own-saving");
    expect(said.map((m) => m.t)).toEqual(["state", "refused"]);
    expect(JSON.stringify(said[0]!.more ?? [])).not.toContain("own-files");
    expect(last(id)).toMatchObject({ why: "not-allowed" });
  });

  it("is told nothing of an account that has gone, and a save the worker lost is never called a no", async () => {
    allowed = true;
    await start();
    const lost = await ask(put());
    answers!.gone();
    await flush();
    expect(last(lost.id)).toMatchObject({ t: "refused", why: "unclear" });
    const { id } = await ask(put());
    const mine = answers!;
    // Signed out, this address takes up its guest again: never the person.
    guest = true;
    await ask({ t: "lock" });
    expect(states().at(-1)).toMatchObject({ guest: true });
    mine.done(SAVED);
    await flush();
    expect(last(id)).toMatchObject({ t: "refused", why: "signed-out" });
    expect(JSON.stringify(heard)).not.toContain(SAVED.sha256);
    expect((await ask({ t: "own-list" })).answer).toMatchObject({ t: "refused", why: "not-allowed" });
  });

  it("a relay that is silent takes back no yes, and gives none", async () => {
    allowed = null;
    await start();
    expect(states().at(-1)!.more ?? []).not.toContain("own-files");
    expect((await ask(put())).answer).toMatchObject({ t: "refused", why: "unread" });
    allowed = true;
    await vi.advanceTimersByTimeAsync(4000);
    await ask({ t: "state" });
    expect(states().at(-1)).toMatchObject({ more: ["own-files"] });
    allowed = null;
    await vi.advanceTimersByTimeAsync(4000);
    expect((await ask({ t: "own-list" })).answer).toMatchObject({ t: "refused", why: "unread" });
    expect(states().at(-1)).toMatchObject({ more: ["own-files"] });
  });
});

describe("the question for a folder", () => {
  const hello = async () => {
    await fromWindow({ t: "hello" });
    return readHandoffMessage(toWindow.filter((m) => m.t === "frame").at(-1)!) as unknown as Record<string, unknown>;
  };

  it("stands on BitLogin's own page, and counts only once the account's record says so", async () => {
    await start();
    for (const kept of [false, true]) {
      expect((await ask({ t: "want", more: ["own-files"] })).answer).toMatchObject({ t: "state" });
      expect(await hello()).toMatchObject({ world: FORGE, own: true, ask: { what: "files" } });
      allowed = kept;
      await fromWindow({ t: "answer", world: FORGE, confirmed: true });
      expect((states().at(-1)!.more as string[] | undefined) ?? []).toEqual(kept ? ["own-files"] : []);
      expect(toWindow.at(-1)).toMatchObject({ t: "done", ok: kept });
    }
    // Allowed already: nothing is asked, and nothing is said to be missing.
    await ask({ t: "want", more: ["own-files"] });
    const frame = await hello();
    expect(frame.ask).toBeUndefined();
    expect(frame.own).toBeUndefined();
  });

  it("ended with no answer of theirs, the site hears its state and no refusal of theirs", async () => {
    await start();
    for (const answer of [{}, { ended: "failed" }]) {
      await ask({ t: "want", more: ["own-files"] });
      expect(await hello()).toMatchObject({ ask: { what: "files" } });
      await fromWindow({ t: "answer", world: FORGE, ...answer });
      expect(heard.at(-1)).toMatchObject({ t: "state" });
    }
    expect(JSON.stringify(heard)).not.toContain("declined");
  });

  it("nobody answers in time: said without a reason, as for a closed window, and never as their no", async () => {
    await start();
    const { id } = await ask({ t: "want", more: ["own-files"] });
    await hello();
    await vi.advanceTimersByTimeAsync(ASK_WAIT_MS + 1000);
    const said = heard.filter((m) => m.id === id && m.t === "refused");
    expect(said).toHaveLength(1);
    expect(said[0]).not.toHaveProperty("why");
  });

  it("answered no, nothing changes, and it can be asked again from a press", async () => {
    await start();
    const { id } = await ask({ t: "want", more: ["own-files"] });
    await hello();
    await fromWindow({ t: "answer", world: FORGE, declined: true });
    expect(states().at(-1)!.more).toBeUndefined();
    // Said as their no, under the question's own id, and before the state.
    expect(heard.slice(-2)).toMatchObject([{ t: "refused", id, why: "declined" }, { t: "state" }]);
    // Nothing of it is remembered here: the site may ask again, and the no was said once.
    await ask({ t: "want", more: ["own-files"] });
    expect(await hello()).toMatchObject({ ask: { what: "files" } });
    expect(heard.filter((m) => m.why === "declined")).toHaveLength(1);
  });

  it("goes with the first Allow for a guest, and leaves the family's ask and the others as they were", async () => {
    guest = true;
    await start();
    await ask({ t: "want", more: ["own-files"] });
    const frame = await hello();
    expect(frame).toMatchObject({ own: true, family: true });
    expect(frame.ask).toBeUndefined();
    expect(frame.more).toBeUndefined();
    await ask({ t: "want", more: ["follows"] });
    await ask({ t: "want", more: ["own-files"] });
    expect(await hello()).toMatchObject({ own: true, more: ["follows"] });
  });

  it("is no other address's to ask for", async () => {
    await start("https://portal.bitblocks.network");
    await ask({ t: "want", more: ["own-files"] });
    const frame = await hello();
    expect(frame.own).toBeUndefined();
    expect(frame.ask).toBeUndefined();
  });
});
