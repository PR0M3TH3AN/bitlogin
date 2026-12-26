/**
 * What the build before this one (9140765865d1735f) kept in a browser is found and read by this one. The file was
 * written by that build's own code, for a throwaway key.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { NostrSigner } from "@bitlogin/core/account";
import { InMemoryKeyValueStore } from "@bitlogin/core/storage";
import { ecashBegun } from "./ecashBegun.js";
import { ecashFunding } from "./ecashFunding.js";
import { startMockMint } from "../ecash/mockMint.js";
import { createEcashWallet } from "../ecash/wallet.js";
import { loadEcash, peekEcash, rollEcash, setEcashMints, type EcashRelays } from "./ecashStore.js";

const kept = JSON.parse(readFileSync(new URL("./fixtures/wallet-9140765865d1735f.json", import.meta.url), "utf8")) as Record<string, string>;
const MINT = "https://mint.example";

describe("what the build before this one kept in this browser", () => {
  const browser = async () => {
    const signer = new NostrSigner(new Uint8Array(32).fill(0x11));
    const store = new InMemoryKeyValueStore();
    for (const [what, value] of Object.entries(kept)) await store.set(`bitlogin:${what}:v1:${signer.getPublicKey()}`, value);
    const silent = { relayUrls: ["wss://a.example"], queryQuorum: async () => ({ outcomes: [], respondedCount: 0 }), publishAll: async () => [{ relayUrl: "wss://a.example", result: { ok: false, message: "down" } }] } as unknown as EcashRelays;
    return { signer, store, relays: silent };
  };

  it("its sats, its open top-up and its payment's note are found", async () => {
    const deps = await browser();
    const sats = [{ mint: MINT, proofs: [{ amount: 8, secret: "kept-by-an-older-version" }] }];
    expect((await peekEcash(deps)).tokens).toMatchObject(sats);
    expect(await loadEcash(deps)).toMatchObject({ mints: [MINT], tokens: sats });
    const of = deps.signer.getPublicKey();
    expect(await ecashFunding(deps, {})).toEqual([{ mint: MINT, quote: "open-top-up", amount: 50, invoice: "lnbc500n1older", at: 1000, of }]);
    expect(await ecashBegun(deps, {})).toEqual([{ id: "0123456789abcdef", mint: MINT, at: 1000, outputs: [{ any: "output" }], quote: "a-payment", sent: 3, of }]);
  });

  it("they stay beside what is added now", async () => {
    const deps = await browser();
    const after = await rollEcash(deps, { destroy: [], keep: [{ mint: MINT, proofs: [{ id: "00ad268c4d1f5826", amount: 4, secret: "new", C: `02${"ab".repeat(32)}` }] }] });
    expect(after.tokens.flatMap((t) => t.proofs.map((p) => p.secret)).sort()).toEqual(["kept-by-an-older-version", "new"]);
    expect(await ecashFunding(deps, {})).toHaveLength(1);
    expect(await ecashBegun(deps, {})).toHaveLength(1);
  });

  it("its open top-up is claimed to the end, once it is paid", async () => {
    // Relays that answer, and hold nothing: with none answering, a wallet asks no mint.
    const deps = { ...(await browser()), relays: { relayUrls: ["wss://a.example"], queryQuorum: async () => ({ outcomes: [{ events: [] }], respondedCount: 1 }), publishAll: async () => [{ relayUrl: "wss://a.example", result: { ok: true, message: "" } }] } as unknown as EcashRelays };
    const mint = await startMockMint();
    // The pretend mint under the address and the invoice's id the older build wrote down.
    const made = (await (await fetch(`${mint.url}/v1/mint/quote/bolt11`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ amount: 50, unit: "sat" }) })).json()) as { quote: string };
    mint.payFunding(made.quote);
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: string | URL, init?: RequestInit) => {
      const to = String(url).replace(MINT, mint.url).replace("open-top-up", made.quote);
      const answer = await real(to, { ...init, ...(typeof init?.body === "string" ? { body: init.body.replace("open-top-up", made.quote) } : {}) });
      return new Response((await answer.text()).replaceAll(made.quote, "open-top-up"), { status: answer.status, headers: { "content-type": "application/json" } });
    });
    try {
      const wallet = createEcashWallet({ load: () => loadEcash(deps), setMints: (m) => setEcashMints({ ...deps, newKey: () => "cd".repeat(32) }, m), roll: (roll) => rollEcash(deps, roll), funding: (change) => ecashFunding(deps, change), begun: (change) => ecashBegun(deps, change) }, { locks: true });
      await wallet.open();
      await wallet.mended();
      expect(await ecashFunding(deps, {})).toEqual([]);
      const added = (await loadEcash(deps)).tokens.flatMap((t) => t.proofs).filter((p) => p.secret !== "kept-by-an-older-version");
      expect(added.reduce((sum, p) => sum + p.amount, 0)).toBe(50);
      expect(mint.signedCount()).toBeGreaterThan(0);
    } finally {
      vi.unstubAllGlobals();
      await mint.close();
    }
  });
});
