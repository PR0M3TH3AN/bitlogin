import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readHandoffMessage, readSignerRequest } from "./policy.js";

/**
 * What a world's page can ask of the person's agents (signer.ts), with the real frame code, and the browser's window,
 * BitLogin's own window and the worker stood in for. The worker's part is in worker/agentsWorker.test.ts.
 */
const FORGE = "https://forge.bitblocks.network";
const ME = "https://bitlogin.network";
const PERSON = "a".repeat(64);
const COMMENT = "c".repeat(24);
let site = FORGE;
/** What the account's record says, and whether relays can be read. */
let allowed: boolean | null = false;
let guest = false;
let sent: unknown[] = [];
let changed: (() => void) | null = null;

vi.mock("../headless.js", () => ({
  createHeadlessSigner: async () =>
    new Proxy({} as Record<string, unknown>, {
      get: (_, name) => {
        if (name === "then") return undefined;
        if (name === "destroy" || name === "onSignedOut" || name === "onTakenBack") return () => {};
        if (name === "onAgentsChanged") return (on: () => void) => void (changed = on);
        if (name === "restoreSignerGrant") return async () => ({ pubkey: PERSON, until: Date.now() / 1000 + 86400, ...(guest ? { guest: true } : {}) });
        if (name === "beginHandoff") return async () => "d".repeat(64);
        if (name === "agentsAllowed") return async (_fresh?: boolean, start?: boolean) => (slowly ? slowly : start ? starts : allowed);
        if (name === "agentsSessions") return async () => (allowed ? { asOf: 1, count: 0, computers: [] } : { refused: allowed === null ? "unread" : "not-allowed" });
        if (name === "agentsComment") return async (a: unknown) => (allowed ? (sent.push(a), { id: COMMENT, step: "sent" }) : { refused: "not-allowed" });
        if (name === "agentsComments") return async () => ({ comments: [{ id: COMMENT, step: "given" }] });
        return async () => null;
      }
    })
}));

/** Whether that yes covers starting new chats. */
let starts: boolean | null = false;
/** The account's record, where a relay is slow with it. */
let slowly: Promise<boolean | null> | null = null;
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
  const { id } = await ask({ t: "want", ...(at === FORGE ? { family: "https://*.bitblocks.network", guest: true } : { more: ["follows"] }) });
  await vi.waitFor(() => expect(last(id)).toBeDefined());
  return last(id);
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  allowed = false;
  starts = false;
  guest = false;
  sent = [];
  changed = null;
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

describe("a world asking for the person's agents", () => {
  it("is told that it can, and until the yes gets only that it isn't allowed", async () => {
    expect(await start()).toMatchObject({ unlocked: true, agents: true });
    expect((await ask({ t: "agents" })).answer).toMatchObject({ t: "refused", why: "not-allowed" });
    expect((await ask({ t: "agentsSend", to: "e".repeat(32), comment: {} })).answer).toMatchObject({ t: "refused", why: "not-allowed" });
    expect(sent).toEqual([]);
    allowed = null;
    expect((await ask({ t: "agents" })).answer).toMatchObject({ t: "refused", why: "unread" });
  });

  it("is asked for on BitLogin's own page, and allowed only once the account's record says so", async () => {
    await start();
    // The window's word alone is not enough: the record is read again.
    for (const kept of [false, true]) {
      const { id, answer } = await ask({ t: "agentsAllow" });
      expect(answer).toMatchObject({ t: "asking" });
      await fromWindow({ t: "hello" });
      const frame = toWindow.filter((m) => m.t === "frame").at(-1)!;
      expect(readHandoffMessage(frame)).toMatchObject({ world: FORGE, ask: { what: "agents" } });
      allowed = kept;
      await fromWindow({ t: "answer", world: FORGE, confirmed: true });
      expect(last(id)).toMatchObject(kept ? { t: "agents-allowed" } : { t: "refused" });
    }
    // Allowed already: no window, no question.
    expect((await ask({ t: "agentsAllow" })).answer).toMatchObject({ t: "agents-allowed" });
  });

  it("with a yes to comments alone, only the press that starts a new chat asks, and a no there leaves comments as they are", async () => {
    allowed = true;
    await start();
    expect((await ask({ t: "agentsAllow" })).answer).toMatchObject({ t: "agents-allowed" });
    expect((await ask({ t: "agentsSend", to: "e".repeat(32), comment: {} })).answer).toMatchObject({ t: "agents-sent" });
    for (const yes of [false, true]) {
      const { id, answer } = await ask({ t: "agentsAllow", start: true });
      expect(answer).toMatchObject({ t: "asking" });
      await fromWindow({ t: "hello" });
      expect(readHandoffMessage(toWindow.filter((m) => m.t === "frame").at(-1)!)).toMatchObject({ world: FORGE, ask: { what: "agents" } });
      starts = yes;
      await fromWindow({ t: "answer", world: FORGE, ...(yes ? { confirmed: true } : { declined: true }) });
      expect(last(id)).toMatchObject(yes ? { t: "agents-allowed" } : { t: "refused", why: "declined" });
      expect((await ask({ t: "agentsAllow" })).answer).toMatchObject({ t: "agents-allowed" });
    }
    expect((await ask({ t: "agentsAllow", start: true })).answer).toMatchObject({ t: "agents-allowed" });
    // A window's word alone isn't enough here either: the yes for comments doesn't answer for this.
    starts = false;
    const { id } = await ask({ t: "agentsAllow", start: true });
    if (last(id)?.t === "asking") {
      await fromWindow({ t: "hello" });
      await fromWindow({ t: "answer", world: FORGE, confirmed: true });
    }
    expect(last(id)).toMatchObject({ t: "refused" });
  });

  it("puts the question within a second where a relay is slow, and a yes found late answers it, unless a window has it", async () => {
    for (const taken of [false, true]) {
      allowed = false;
      await start();
      let found!: (yes: boolean) => void;
      slowly = new Promise((r) => (found = r));
      vi.useFakeTimers();
      try {
        const { id, answer } = await ask({ t: "agentsAllow" });
        expect(answer).toBeUndefined();
        await vi.advanceTimersByTimeAsync(900);
        expect(last(id)).toMatchObject({ t: "asking" });
        if (taken) await fromWindow({ t: "hello" });
        found(true);
        await flush();
        expect(last(id)).toMatchObject({ t: taken ? "asking" : "agents-allowed" });
      } finally {
        vi.useRealTimers();
        slowly = null;
        stop();
        listeners = [];
      }
    }
  });

  it("then sees the sessions, sends a comment, reads where it stands, and is told of a change", async () => {
    allowed = true;
    await start();
    expect((await ask({ t: "agents" })).answer).toMatchObject({ t: "agents", computers: [], count: 0 });
    expect((await ask({ t: "agentsSend", to: "e".repeat(32), comment: { v: 1 }, points: 3 })).answer).toMatchObject({ t: "agents-sent", comment: { id: COMMENT, step: "sent" } });
    expect(sent).toEqual([{ to: "e".repeat(32), comment: { v: 1 }, points: 3 }]);
    // An invitation to build goes to the worker as it came: only that reads it.
    await ask({ t: "agentsSend", to: "e".repeat(32), comment: { v: 1 }, build: { v: 1 } });
    expect(sent.at(-1)).toEqual({ to: "e".repeat(32), comment: { v: 1 }, build: { v: 1 } });
    expect((await ask({ t: "agentsComments", ids: [COMMENT] })).answer).toMatchObject({ t: "agents-comments", comments: [{ step: "given" }] });
    changed!();
    expect(heard.at(-1)).toMatchObject({ t: "agents-changed" });
  });

  it("is refused for a guest, and at every other address, and neither is told of it", async () => {
    allowed = true;
    guest = true;
    expect(await start()).not.toHaveProperty("agents");
    expect((await ask({ t: "agents" })).answer).toEqual(expect.objectContaining({ t: "refused" }));
    stop();
    guest = false;
    listeners = [];
    expect(await start("https://bitunlock.network")).not.toHaveProperty("agents");
    for (const request of [{ t: "agents" }, { t: "agentsAllow" }, { t: "agentsSend", to: "e".repeat(32), comment: {} }, { t: "agentsComments", ids: [COMMENT] }]) expect((await ask(request)).answer, request.t).toMatchObject({ t: "refused" });
    expect(sent).toEqual([]);
  });

  it("reads a request strictly, and drops what isn't in it", () => {
    const read = (r: object) => readSignerRequest({ nswp: "nswp-signer", v: 1, id: "a1", ...r });
    expect(read({ t: "agentsSend", to: "e".repeat(32), comment: { a: 1 }, verb: "send" })).toEqual({ t: "agentsSend", id: "a1", to: "e".repeat(32), comment: { a: 1 } });
    for (const bad of [{ to: "x" }, { to: "e".repeat(32) }, { to: "e".repeat(32), comment: "words" }, { to: "e".repeat(32), comment: {}, points: 0.5 }]) expect(read({ t: "agentsSend", ...bad }), JSON.stringify(bad)).toBeNull();
    for (const ids of [[], ["no"], Array(21).fill(COMMENT), "x"]) expect(read({ t: "agentsComments", ids })).toBeNull();
  });
});
