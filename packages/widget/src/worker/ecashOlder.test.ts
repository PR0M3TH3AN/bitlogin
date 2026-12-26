/**
 * What the build before this one (9140765865d1735f) kept in a browser is found and read by this one. The file was
 * written by that build's own code, for a throwaway key.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { NostrSigner } from "@bitlogin/core/account";
import { InMemoryKeyValueStore } from "@bitlogin/core/storage";
import { ecashBegun } from "./ecashBegun.js";
import { ecashFunding } from "./ecashFunding.js";
import { loadEcash, peekEcash, rollEcash, type EcashRelays } from "./ecashStore.js";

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
});
