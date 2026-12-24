import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HANDED_MS, HandedOver } from "./handedOver.js";

/**
 * What a world's page can have sent to BitRelay (signer.ts, `relayPublish`), with the real frame code, and the browser's
 * window and the worker stood in for. The worker's part is in worker/relayPublish.test.ts.
 */
const PERSON = "a".repeat(64);
let kept: Record<string, unknown> = {};
let sent: unknown[] = [];
let answer: Promise<unknown> | object = { ok: true };
let made = 0;
let askedEarlier: boolean | undefined;
vi.mock("../headless.js", () => ({
  createHeadlessSigner: async () =>
    new Proxy({} as Record<string, unknown>, {
      get: (_, name) => {
        if (name === "then") return undefined;
        if (["destroy", "onSignedOut", "onTakenBack", "onAgentsChanged"].includes(String(name))) return () => {};
        if (name === "restoreSignerGrant") return async () => ({ pubkey: PERSON, until: Date.now() / 1000 + 86400, ...kept });
        if (name === "beginHandoff") return async () => "d".repeat(64);
        if (name === "worldSave") return async () => ({ id: String(++made).padStart(64, "0"), pubkey: PERSON, kind: 37304, tags: [], content: "", created_at: 1, sig: "" });
        if (name === "relayPublish") return async (event: unknown, earlier?: boolean) => (sent.push(event), (askedEarlier = earlier), answer);
        return async () => null;
      }
    })
}));

let heard: Record<string, unknown>[];
let listeners: ((e: unknown) => void)[];
let stop: () => void;
let parent: object;
let n = 0;
const SITE = "https://world.example";
const flush = async () => {
  for (let i = 0; i < 80; i++) await Promise.resolve();
};
const ask = async (request: Record<string, unknown>) => {
  const id = `ask-${++n}`;
  for (const hear of listeners) hear({ source: parent, origin: SITE, data: { nswp: "nswp-signer", v: 1, id, ...request } });
  await flush();
  return heard.filter((m) => m.id === id).at(-1);
};
const start = async (me = "https://bitlogin.network") => {
  vi.stubGlobal("location", { origin: me, href: `${me}/signer/`, host: new URL(me).host, ancestorOrigins: [SITE] });
  const { startEmbeddedSigner } = await import("./signer.js");
  stop = startEmbeddedSigner().stop;
  await flush();
  return ask({ t: "state" });
};
const saved = async () => {
  const signed = (await ask({ t: "save", slot: "main", data: "words" })) as { t: string; event: object };
  expect(signed.t).toBe("signed");
  return signed.event;
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  [kept, sent, answer, heard, listeners] = [{}, [], { ok: true }, [], []];
  parent = { postMessage: (m: Record<string, unknown>) => void heard.push(m) };
  vi.stubGlobal("window", { parent, addEventListener: (type: string, hear: (e: unknown) => void) => void (type === "message" && listeners.push(hear)), removeEventListener: () => {} });
  vi.stubGlobal("document", { visibilityState: "hidden", addEventListener: () => {}, removeEventListener: () => {}, documentElement: { dataset: {} } });
  vi.stubGlobal("BroadcastChannel", undefined);
});
afterEach(() => {
  stop?.();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("a world's records sent to BitRelay", () => {
  it("is offered, and sends what this frame signed for the page, with the answer as the worker gave it", async () => {
    expect(await start()).toMatchObject({ unlocked: true, supportsRelayPublish: true });
    const event = await saved();
    expect(await ask({ t: "relayPublish", event })).toMatchObject({ t: "relayPublished", ok: true });
    answer = { ok: false, why: "full", said: "restricted: your 10 MB on BitRelay is full" };
    expect(await ask({ t: "relayPublish", event })).toMatchObject({ t: "relayPublished", ok: false, ...answer });
    expect(sent).toEqual([event, event]);
  });

  it("is only for a record signed for this page in the last ten minutes, or a save for the worker to look into", async () => {
    await start();
    const event = await saved();
    await ask({ t: "relayPublish", event });
    expect(askedEarlier).toBe(false);
    expect(await ask({ t: "relayPublish", event: { ...event, kind: 1, id: "f".repeat(64) } })).toMatchObject({ ok: false, why: "not-ours" });
    expect(sent).toEqual([event]);
    // A save it doesn't know, or no longer: the worker is told so, whatever the page says, and looks inside it.
    for (const [then, id] of [[0, "f".repeat(64)], [HANDED_MS + 1000, (event as { id: string }).id]] as const) {
      vi.setSystemTime(Date.now() + then);
      askedEarlier = undefined;
      await ask({ t: "relayPublish", event: { ...event, id }, earlier: false });
      expect(askedEarlier).toBe(true);
    }
  });

  it("isn't offered to a guest, a headset's own key, or by a local copy, and is refused there", async () => {
    for (const [grant, at] of [[{ guest: true }], [{ deviceGrant: { id: "e".repeat(64), tags: [["expiration", String(Date.now() / 1000 + 9999)]] } }], [{}, "http://127.0.0.1:4173"]] as [object, string?][]) {
      kept = grant as Record<string, unknown>;
      const state = await start(at);
      expect(state, JSON.stringify(grant)).toMatchObject({ unlocked: true });
      expect(state).not.toHaveProperty("supportsRelayPublish");
      expect(await ask({ t: "relayPublish", event: { id: "f".repeat(64) } })).toMatchObject({ t: "refused" });
      stop();
      listeners.length = 0;
    }
    expect(sent).toEqual([]);
  });

  it("the page hears nothing of how it went, once somebody signed out", async () => {
    await start();
    const event = await saved();
    let go!: (how: object) => void;
    answer = new Promise((done) => (go = done as never));
    const asked = `ask-${n + 1}`;
    await ask({ t: "relayPublish", event });
    await ask({ t: "lock" });
    go({ ok: true });
    await flush();
    expect(heard.filter((m) => m.id === asked)).toEqual([expect.objectContaining({ t: "refused" })]);
  });
});

it("a record is known for ten minutes from when it was handed over, and only by its id", () => {
  const kept = new HandedOver();
  kept.note({ t: "signed", event: { id: "a" } }, 0);
  kept.note({ t: "bagAdded", event: { id: "b" } }, 5);
  kept.note({ t: "receipt", event: { id: "c" } }, 5);
  expect(["a", "b", "c", 1].map((id) => kept.has({ id }, HANDED_MS))).toEqual([true, true, false, false]);
  expect(kept.has(null, 0)).toBe(false);
  expect(kept.has({ id: "a" }, HANDED_MS + 1)).toBe(false);
  for (let i = 0; i < 3000; i++) kept.note({ t: "signed", event: { id: `n${i}` } }, 10);
  expect(kept.has({ id: "n0" }, 10)).toBe(false);
  expect(kept.has({ id: "n2999" }, 10)).toBe(true);
});
