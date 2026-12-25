import { afterEach, describe, expect, it, vi } from "vitest";
import { handoffMessage, readHandoffMessage } from "./policy.js";
import { BEGIN_WITHIN_MS } from "./openAsk.js";
import { findEmbeddedSigner } from "./window.js";

const ME = "https://signin.example";
const SITE = "https://a-site.example";
const KEY = "ab".repeat(32);
const sealed = { senderPublicKey: KEY, payload: "sealed" };

/** BitLogin's window, opened by a page with one signer frame, which answers a grant with `said`. */
const windowOver = (said: { ok: boolean; forVisit?: true }, more: object = {}) => {
  let hear: (e: unknown) => void = () => undefined;
  const frame = {
    postMessage(data: unknown) {
      const msg = readHandoffMessage(data);
      const answer = msg?.t === "hello" ? { t: "frame" as const, nonce: msg.nonce, world: SITE, recipient: KEY, ...more } : msg?.t === "grant" ? { t: "done" as const, nonce: msg.nonce, ...said } : null;
      if (answer) queueMicrotask(() => hear({ origin: ME, source: frame, data: handoffMessage(answer) }));
    }
  };
  vi.stubGlobal("location", { origin: ME });
  vi.stubGlobal("window", { opener: { frames: [frame] }, addEventListener: (_: string, on: typeof hear) => (hear = on), removeEventListener: () => undefined });
};

afterEach(() => vi.unstubAllGlobals());

describe("what the site's signer says of a sign-in it took", () => {
  // Both ways there: Allow in the sign-in window, and the headset's page passing a phone's hand-off on. Only the second
  // said it before 2026-12-23.
  const ways = {
    "Allow in the window": async (found: NonNullable<Awaited<ReturnType<typeof findEmbeddedSigner>>>) => found.grant({ exportHandoff: async () => sealed } as never, "Ada", true),
    "a hand-off passed on": async (found: NonNullable<Awaited<ReturnType<typeof findEmbeddedSigner>>>) => found.passOn(sealed)
  };
  for (const [name, take] of Object.entries(ways)) {
    it(`${name}: for this visit only, where it couldn't be kept`, async () => {
      for (const [said, ok, forVisit] of [[{ ok: true, forVisit: true }, true, true], [{ ok: true }, true, false], [{ ok: false }, false, false]] as const) {
        windowOver(said);
        const found = (await findEmbeddedSigner())!;
        expect(found.forVisit).toBe(false);
        expect(await take(found)).toBe(ok);
        expect(found.forVisit).toBe(forVisit);
      }
    });
  }
});

describe("until when a payment may begin", () => {
  const asked = { begins: true, ask: { what: "tip", sats: 5 }, pubkey: KEY };
  it("the frame's own word of it; never later than from now on; and no end with a signer from before `begin`", async () => {
    const until = async (more: object) => {
      windowOver({ ok: true }, more);
      const before = Date.now();
      const { payBy } = (await findEmbeddedSigner())!;
      return { payBy, least: before + BEGIN_WITHIN_MS, most: Date.now() + BEGIN_WITHIN_MS };
    };
    const soon = Date.now() + 60_000;
    expect((await until({ ...asked, payBy: soon })).payBy).toBe(soon);
    for (const more of [asked, { ...asked, payBy: Date.now() + 10 * BEGIN_WITHIN_MS }]) {
      const { payBy, least, most } = await until(more);
      expect(payBy).toBeGreaterThanOrEqual(least);
      expect(payBy).toBeLessThanOrEqual(most);
    }
    expect((await until({})).payBy).toBe(Infinity);
  });
});
