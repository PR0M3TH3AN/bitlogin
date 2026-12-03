import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { proofFits, proofMessage, readProof, receiptMark } from "./proof.js";
import type { Receipt } from "./listing.js";

// BitUnlock's own vectors, copied unchanged from its `test-vectors/proof-v1.json` at its main e82ccd4.
const vectors = JSON.parse(readFileSync(new URL("./vectors/proof-v1.json", import.meta.url), "utf8")) as {
  servicePubkey: string;
  proofs: { name: string; thing: string; holder: string; ends: string; fulfillmentId: string; mark: string; message: string; word: string; wordLength: number }[];
  refused: { name: string; proof: string; thing: string; holder: string; now: number; word?: string; cancelledMarks?: string[]; expect: string }[];
};
const service = vectors.servicePubkey;
const NOW = 1796300000;

describe("a receipt's proof (BitUnlock's PLATFORM_SELLING_SHAPES 6b)", () => {
  for (const v of vectors.proofs) {
    it(`reads ${v.name}`, async () => {
      expect(await receiptMark(v.fulfillmentId)).toBe(v.mark);
      expect(proofMessage(v.thing, v.holder, v.ends, v.mark)).toBe(v.message);
      expect(v.word.length).toBe(v.wordLength);
      expect(await readProof(v.word, { thing: v.thing, holder: v.holder, service, now: NOW })).toEqual({ ok: true, end: v.ends === "never" ? 0 : Number(v.ends), mark: v.mark });
    });
  }

  for (const r of vectors.refused) {
    it(`turns away ${r.name}`, async () => {
      const word = r.word ?? vectors.proofs.find((p) => p.name === r.proof)!.word;
      expect(await readProof(word, { thing: r.thing, holder: r.holder, service, now: r.now, ...(r.cancelledMarks ? { cancelled: r.cancelledMarks } : {}) })).toEqual({ ok: false, why: r.expect });
    });
  }

  it("refuses anything not in canonical form, and normalises nothing", async () => {
    const v = vectors.proofs[1]!;
    const [end, mark, sig] = v.word.split(".") as [string, string, string];
    const at = { thing: v.thing, holder: v.holder, service, now: NOW };
    for (const bad of [v.word.toUpperCase(), `${end}.${mark.toUpperCase()}.${sig}`, `0${end}.${mark}.${sig}`, `+${end}.${mark}.${sig}`, `${end}.0.${mark}.${sig}`, `${end}.${mark}.${sig}.x`, `${end}.${mark}`, `${end} .${mark}.${sig}`, `${end}.${mark}.${sig}\n`, `NEVER.${mark}.${sig}`, `${end}.5.${sig}`, ` ${v.word}`, 7, null]) {
      expect(await readProof(bad, at), String(bad).slice(0, 20)).toEqual({ ok: false, why: "malformed" });
    }
    // Another key: not the service's.
    expect(await readProof(v.word, { ...at, service: "ab".repeat(32) })).toEqual({ ok: false, why: "not-signed" });
  });

  it("fits a receipt only where it is that receipt's: its thing, holder, end, mark and pinned service", async () => {
    const v = vectors.proofs[0]!;
    const receipt = { listing: v.thing, buyer: v.holder, fulfillment: v.fulfillmentId, expiresAt: 0, service } as Receipt;
    const pinned = [{ endpoint: "https://s.example", pubkey: service }];
    expect(await proofFits(v.word, receipt, pinned, NOW)).toBe(true);
    expect(await proofFits(v.word, receipt, [], NOW)).toBe(false);
    expect(await proofFits(v.word, { ...receipt, fulfillment: "fulfillment_other" }, pinned, NOW)).toBe(false);
    expect(await proofFits(v.word, { ...receipt, expiresAt: NOW + 100 }, pinned, NOW)).toBe(false);
    expect(await proofFits(v.word, { ...receipt, buyer: "44".repeat(32) }, pinned, NOW)).toBe(false);
    const timed = vectors.proofs[1]!;
    expect(await proofFits(timed.word, { listing: timed.thing, buyer: timed.holder, fulfillment: timed.fulfillmentId, expiresAt: Number(timed.ends), service } as Receipt, pinned, NOW)).toBe(true);
  });
});
