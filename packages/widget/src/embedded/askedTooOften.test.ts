import { afterEach, describe, expect, it, vi } from "vitest";
import { createBitLoginClient } from "./client.js";
import { askedTooOften } from "./openAsk.js";
import { ASK_LIMITS, createSignGate, PROTOCOL_VERSION, SIGNER_PROTOCOL } from "./policy.js";

const LAMP = `30078:${"c".repeat(64)}:lamp`;
const AT = "http://localhost:4100";
afterEach(() => vi.unstubAllGlobals());

describe("a question that comes too soon after the earlier ones", () => {
  it("the count says how long: a minute after two at once, up to an hour after ten", () => {
    const gate = createSignGate(ASK_LIMITS);
    expect(gate.wait(0)).toBe(0);
    gate.take(0);
    expect(gate.wait(1000)).toBe(0);
    gate.take(10_000);
    expect(gate.take(20_000)).toBe(false);
    expect(gate.wait(20_000)).toBe(40_000);
    expect(gate.take(59_999)).toBe(false);
    expect([gate.wait(60_000), gate.take(60_000)]).toEqual([0, true]);

    const busy = createSignGate(ASK_LIMITS);
    for (let i = 0; i < ASK_LIMITS.hourly; i++) expect(busy.take(i * 60_000)).toBe(true);
    const now = ASK_LIMITS.hourly * 60_000;
    expect(busy.take(now)).toBe(false);
    expect(busy.wait(now)).toBe(3_600_000 - now);
    expect(busy.take(now + busy.wait(now))).toBe(true);
  });

  it("says that nothing was paid only of what costs something, and how long it takes", () => {
    for (const what of ["buy", "pay", "tip", "walletSend"]) {
      expect(askedTooOften(what, 40_000), what).toEqual({ why: "slow", words: "This was asked too often just now. Nothing was paid. Try again in a minute." });
    }
    expect(askedTooOften("buy", 3_000_000).words).toBe("This was asked too often just now. Nothing was paid. Try again in 50 minutes.");
    for (const what of ["sign", "wallet", "guests", "save", "pick"]) expect(askedTooOften(what, 40_000), what).toEqual({ why: "slow" });
  });

  /** The client as a site runs it, with the page and BitLogin's frame stood in for. `answers`: to each `buy`, in turn. */
  const buys = async (answers: Record<string, unknown>[], more: { unknown?: true } = {}) => {
    let hear: (e: unknown) => void = () => {};
    const signer = {
      postMessage: (m: Record<string, unknown>) => {
        const said = m.t === "buy" ? answers : [{ t: "state", unlocked: true, pubkey: "a".repeat(64) }];
        for (const [i, answer] of said.entries()) setTimeout(() => hear({ source: signer, origin: AT, data: { nswp: SIGNER_PROTOCOL, v: PROTOCOL_VERSION, id: m.id, ...answer } }), i * 20);
      }
    };
    const frame = { style: {}, setAttribute: () => {}, remove: () => {}, contentWindow: signer, addEventListener: (_: string, up: () => void) => up() };
    const open = vi.fn(() => ({ closed: false, focus: () => {} }));
    vi.stubGlobal("document", { createElement: () => frame, body: { append: () => {} } });
    vi.stubGlobal("window", { addEventListener: (_: string, on: (e: unknown) => void) => void (hear = on), removeEventListener: () => {}, open });
    vi.stubGlobal("location", { origin: "http://127.0.0.1:4200" });
    const client = createBitLoginClient({ at: AT, permissions: { sign: [1], read: [], appData: [], proofs: [], peers: [] } });
    await client.ready();
    const whys: string[] = [];
    const bought = await client.buy(LAMP, { ...more, why: (w) => void whys.push(w) });
    client.destroy();
    return { bought, whys, opened: open.mock.calls.length };
  };

  it("the client passes it on as certain, and opens no window", async () => {
    expect(await buys([{ t: "refused", why: "slow" }])).toEqual({ bought: null, whys: ["slow"], opened: 0 });
  });
  it("tells a site that nobody knows whether it was paid only where the site has words for it, and never as a no", async () => {
    const order = "order_0123456789abcdef";
    const unsure = [{ t: "asking" }, { t: "unconfirmed", order, unsure: true }];
    expect((await buys(unsure, { unknown: true })).bought).toEqual({ status: "unknown", order });
    expect((await buys(unsure)).bought).toEqual({ status: "paid-unconfirmed", order });
    // Known to be paid stays that, whatever the site has words for. An older frame says nothing of it, or something odd.
    for (const odd of [undefined, false, "yes"]) expect((await buys([{ t: "asking" }, { t: "unconfirmed", order, unsure: odd }], { unknown: true })).bought).toEqual({ status: "paid-unconfirmed", order });
    expect((await buys([{ t: "asking" }, { t: "unconfirmed", unsure: true }], { unknown: true })).bought).toEqual({ status: "unknown" });
  });
  it("but not once the question was taken, and a refusal without a reason is unclear, as before", async () => {
    expect(await buys([{ t: "asking" }, { t: "refused", why: "slow" }])).toEqual({ bought: null, whys: ["unclear"], opened: 1 });
    expect(await buys([{ t: "refused" }])).toEqual({ bought: null, whys: ["unclear"], opened: 0 });
  });
});
