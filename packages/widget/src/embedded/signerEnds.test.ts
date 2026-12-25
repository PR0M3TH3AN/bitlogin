import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * How a signer frame ends what it holds (signer.ts), run as it runs in a site: the real frame code, with the browser's
 * window and the worker behind it stood in for. The worker's own part is in the browser tests.
 */
const SITE = "https://portal.bitblocks.network";
const FAMILY = "https://*.bitblocks.network";
const PERSON = "a".repeat(64);
const GUEST = "b".repeat(64);
const DAY = 24 * 3600;

type Kept = { pubkey: string; until: number; guest?: true; visitor?: true; vr?: true };
/** What this browser keeps, and what the frame asked of its worker. */
let kept: { site: Kept | null; guest: boolean; person: string | null };
let forgotten: string[];
let restores: { makeGuest: boolean; visitor: boolean; onlyGuest: boolean }[];

/** The sites signed out of by the person's own press. */
const pressed: string[] = vi.hoisted(() => []);
/** What the frame had its worker look at before it was put to the person. */
const put: string[] = vi.hoisted(() => []);
vi.mock("../headless.js", () => ({
  createHeadlessSigner: async () =>
    new Proxy({} as Record<string, unknown>, {
      get: (_, name) => {
        if (name === "then") return undefined;
        if (name === "destroy" || name === "onSignedOut" || name === "onTakenBack") return () => {};
        if (name === "onOwnStorage") return async () => kept.person !== null;
        if (name === "knownVisitor") return async () => (kept.person ? { pubkey: kept.person } : null);
        if (name === "sealedInside") return async (note: { content: string }) => (put.push(note.content), note.content.startsWith("sealed"));
        if (name === "forgetSignerGrant") return async (site: string, _family?: string, byPress?: boolean) => void (forgotten.push(site), byPress && pressed.push(site), (kept.site = null));
        if (name === "restoreSignerGrant")
          return async (_site: string, _family: string, makeGuest = false, _app = false, visitor = false, _set: unknown, onlyGuest = false) => {
            restores.push({ makeGuest, visitor, onlyGuest });
            const now = Date.now() / 1000;
            if (kept.site) return onlyGuest ? null : { ...kept.site };
            if (visitor && kept.person) return { pubkey: kept.person, until: now + 12 * 3600, visitor: true };
            if (makeGuest) kept.guest = true;
            return kept.guest ? { pubkey: GUEST, until: Math.floor(now) + DAY, guest: true } : null;
          };
        return async () => null;
      }
    })
}));

let heard: Record<string, unknown>[];
let listeners: ((e: unknown) => void)[];
let stop: () => void;
let parent: { postMessage: (m: Record<string, unknown>) => void };
const flush = async () => {
  for (let i = 0; i < 60; i++) await Promise.resolve();
};
let asked = 0;
/** One request from the page around the frame, and the answer to it. */
const ask = async (request: Record<string, unknown>) => {
  const id = `ask-${++asked}`;
  for (const hear of listeners) hear({ source: parent, origin: SITE, data: { nswp: "nswp-signer", v: 1, id, ...request } });
  await flush();
  const answer = heard.find((m) => m.id === id);
  if (!answer) throw new Error(`no answer to ${JSON.stringify(request)}: ${JSON.stringify(heard)}`);
  return answer;
};
const start = async () => {
  const { startEmbeddedSigner } = await import("./signer.js");
  stop = startEmbeddedSigner().stop;
  await flush();
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  kept = { site: null, guest: false, person: null };
  forgotten = [];
  pressed.length = 0;
  put.length = 0;
  restores = [];
  heard = [];
  listeners = [];
  parent = { postMessage: (m) => void heard.push(m) };
  const page = {
    parent,
    addEventListener: (type: string, hear: (e: unknown) => void) => void (type === "message" && listeners.push(hear)),
    removeEventListener: () => {}
  };
  vi.stubGlobal("window", page);
  vi.stubGlobal("location", { origin: "https://bitlogin.network", href: "https://bitlogin.network/signer/", host: "bitlogin.network", ancestorOrigins: [SITE] });
  vi.stubGlobal("document", { visibilityState: "hidden", addEventListener: () => {}, removeEventListener: () => {} });
  vi.stubGlobal("BroadcastChannel", undefined);
});
afterEach(() => {
  stop?.();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const signedIn = (): Kept => ({ pubkey: PERSON, until: Math.floor(Date.now() / 1000) + 3650 * DAY });

describe("a sign-out where the page had asked for the family's guest", () => {
  it("answers with the guest, and nothing of the person", async () => {
    kept.site = signedIn();
    await start();
    expect(await ask({ t: "want", family: FAMILY, guest: true })).toMatchObject({ unlocked: true, pubkey: PERSON });
    const after = await ask({ t: "lock" });
    expect(after).toMatchObject({ unlocked: true, guest: true, pubkey: GUEST });
    expect(JSON.stringify(after)).not.toContain(PERSON);
    expect(forgotten).toEqual([SITE]);
  });

  it("never brings back who is signed in to BitLogin itself, nor names them", async () => {
    kept.site = signedIn();
    kept.person = PERSON;
    await start();
    await ask({ t: "want", family: FAMILY, guest: true });
    const before = restores.length;
    const after = await ask({ t: "lock" });
    expect(after).toMatchObject({ unlocked: false });
    expect(JSON.stringify(after)).not.toContain(PERSON);
    // Not even asked for: no restore after the sign-out could have taken the account up.
    expect(restores.slice(before).filter((r) => r.visitor || !r.onlyGuest)).toEqual([]);
  });

  it("leaves a page that never asked for a guest with nobody", async () => {
    kept.site = signedIn();
    kept.guest = true;
    await start();
    expect(await ask({ t: "want", family: FAMILY })).toMatchObject({ unlocked: true, pubkey: PERSON });
    expect(await ask({ t: "lock" })).toMatchObject({ unlocked: false });
  });

  it("signs a guest out when it is the guest who signs out", async () => {
    await start();
    expect(await ask({ t: "want", family: FAMILY, guest: true })).toMatchObject({ unlocked: true, guest: true });
    expect(await ask({ t: "lock" })).toMatchObject({ unlocked: false });
  });
});

describe("what a frame holds reaching its end", () => {
  it("lets the guest go, and forgets nothing kept for the site", async () => {
    await start();
    expect(await ask({ t: "want", family: FAMILY, guest: true })).toMatchObject({ guest: true });
    // Beside it, an application was allowed at the same address.
    kept.site = signedIn();
    vi.setSystemTime(Date.now() + (DAY + 1) * 1000);
    expect(await ask({ t: "state" })).toMatchObject({ unlocked: false });
    expect(forgotten).toEqual([]);
    expect(kept.site).not.toBeNull();
  });

  it("says a sign-out was the person's own press, and nothing else is", async () => {
    kept.site = signedIn();
    await start();
    await ask({ t: "lock" });
    expect(pressed).toEqual([SITE]);
    // A guest's sign-out is nobody's: nothing had been allowed.
    kept.site = null;
    await ask({ t: "want", family: FAMILY, guest: true });
    await ask({ t: "lock" });
    expect(pressed).toEqual([SITE]);
  });

  it("still forgets the site at a sign-out", async () => {
    kept.site = signedIn();
    await start();
    expect(await ask({ t: "lock" })).toMatchObject({ unlocked: false });
    expect(forgotten).toEqual([SITE]);
  });
});

describe("a third purchase within a minute", () => {
  const listing = `30078:${"c".repeat(64)}:lamp`;
  const slow = { t: "refused", why: "slow", words: "This was asked too often just now. Nothing was paid. Try again in a minute." };
  it("is put to nobody, says so, and is asked again a minute later", async () => {
    kept.site = signedIn();
    await start();
    await ask({ t: "state" });
    for (let i = 0; i < 2; i++) expect(await ask({ t: "buy", listing })).toMatchObject({ t: "asking" });
    expect(await ask({ t: "buy", listing })).toMatchObject(slow);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await ask({ t: "buy", listing })).toMatchObject({ t: "asking" });
  });
  it("in VR too, where the kit draws the question", async () => {
    kept.site = { ...signedIn(), vr: true };
    await start();
    expect(await ask({ t: "state" })).toHaveProperty("vr");
    // The first two are looked at, which takes longer than the flush; the third is answered at once.
    const before = heard.length;
    for (let i = 0; i < 2; i++) await ask({ t: "pay", invoice: "lnbc1nothing" }).catch(() => null);
    expect(await ask({ t: "pay", invoice: "lnbc1nothing" })).toMatchObject(slow);
    // Waited for, so that nothing of them is said after the test, to a page that is gone.
    while (heard.length < before + 3) await new Promise((next) => setImmediate(next));
    expect(heard.slice(before).filter((m) => m.why === "slow")).toHaveLength(1);
  });
});

describe("a note a site wants put to the person", () => {
  it("is looked at first, and never put to them with a sealed text in it", async () => {
    kept.site = signedIn();
    await start();
    await ask({ t: "state" });
    for (const event of [{ kind: 5, tags: [["e", "c".repeat(64)]], content: "sealed: x" }, { kind: 0, tags: [], content: "sealed: x" }]) {
      expect(await ask({ t: "propose", event }), String(event.kind)).toMatchObject({ t: "refused" });
    }
    expect(put).toEqual(["sealed: x", "sealed: x"]);
    expect(await ask({ t: "propose", event: { kind: 5, tags: [["e", "c".repeat(64)]], content: "by mistake" } })).toMatchObject({ t: "asking" });
  });
  it("is put to nobody who isn't signed in at the site, as before", async () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
    await start();
    expect(await ask({ t: "state" })).toMatchObject({ unlocked: false });
    expect(await ask({ t: "propose", event: { kind: 5, tags: [["e", "c".repeat(64)]], content: "by mistake" } })).toMatchObject({ t: "refused" });
    expect(put).toEqual([]);
  });
});
