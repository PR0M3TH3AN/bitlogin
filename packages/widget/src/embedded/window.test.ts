import { afterEach, describe, expect, it, vi } from "vitest";
import { handoffMessage, readHandoffMessage } from "./policy.js";
import { findEmbeddedSigner } from "./window.js";

const ME = "https://signin.example";
const SITE = "https://a-site.example";
const KEY = "ab".repeat(32);
const sealed = { senderPublicKey: KEY, payload: "sealed" };

/** BitLogin's window, opened by a page with one signer frame, which answers a grant with `said`. */
const windowOver = (said: { ok: boolean; forVisit?: true }) => {
  let hear: (e: unknown) => void = () => undefined;
  const frame = {
    postMessage(data: unknown) {
      const msg = readHandoffMessage(data);
      const answer = msg?.t === "hello" ? { t: "frame" as const, nonce: msg.nonce, world: SITE, recipient: KEY } : msg?.t === "grant" ? { t: "done" as const, nonce: msg.nonce, ...said } : null;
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
