import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { cleanShareLabel, readPlatforms, readShares, SHARE_LIMITS, splitPrice } from "./shares.js";

// NSWP's own vectors for the rule, copied unchanged from its `vectors/shares.json` at commit 6a472b3a (2026-12-14; last
// changed there 2026-12-03: the place's share, the author under a platform, nswp:platform, and BitUnlock's own example).
// The kit and BitUnlock are run against the same file.
const vectors = JSON.parse(readFileSync(new URL("./vectors/shares.json", import.meta.url), "utf8"));

describe("a price divided between several people, by NSWP's own vectors (docs/paying.md PY14)", () => {
  it("has the limits the vectors were written to", () => {
    expect(SHARE_LIMITS).toEqual(vectors.limits);
  });

  for (const v of vectors.reading) {
    it(`reads a listing's shares: ${v.name}`, () => {
      expect(readShares(v.tags, v.seller)).toEqual(v.expect);
    });
  }

  for (const v of vectors.splitting) {
    it(`divides a price: ${v.name}`, () => {
      const o = Object.fromEntries((["client", "place", "buyer", "author", "charge"] as const).filter((k) => v[k] !== undefined).map((k) => [k, v[k]]));
      expect(splitPrice(v.price, v.shares, v.seller, o)).toEqual(v.expect);
    });
  }

  for (const v of vectors.platforms) {
    it(`reads the platforms a maker's note names: ${v.name}`, () => {
      expect(readPlatforms(v.tags)).toEqual(v.expect);
    });
  }

  for (const v of vectors.fromBitUnlock) {
    it(`reads and divides BitUnlock's own maker's note as BitUnlock does: ${v.name}`, () => {
      const platforms = readPlatforms(v.note.tags);
      expect(platforms).toEqual(v.platforms);
      // Sold by the platform it names; the maker who signed it is the author.
      const read = readShares(v.note.tags, platforms[0]);
      expect(read).toEqual(v.shares);
      const split = splitPrice(v.split.priceSats, read.ok ? read.shares : [], platforms[0], { author: v.split.author, charge: v.split.feeSats });
      expect(split).toEqual(v.expect);
      // And BitUnlock's own split of it is the same, part for part.
      expect(split.ok && split.parts.map((p) => ({ to: p.to, sats: p.sats, label: p.label }))).toEqual(v.split.parts.map((p: { to: string; sats: number; label: string }) => ({ to: p.to, sats: p.sats, label: p.label })));
    });
  }

  it("takes a share's word trimmed, and not one that hides or rearranges", () => {
    expect(cleanShareLabel("  maker ")).toBe("maker");
    for (const bad of ["", "   ", "x".repeat(33), `mak${String.fromCodePoint(0x202e)}er`, `mak${String.fromCodePoint(0x200b)}er`, "two\nlines", 5]) expect(cleanShareLabel(bad)).toBe("");
  });
});
