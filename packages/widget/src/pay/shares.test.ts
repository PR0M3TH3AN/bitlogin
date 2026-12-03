import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { cleanShareLabel, PLACE_SHARE_OPEN, placeKeyOf, readShares, SHARE_LIMITS, SHARE_PLACE, splitPrice } from "./shares.js";

// NSWP's own vectors for the rule, copied unchanged from its `vectors/shares.json` at commit a7759d1 (2026-12-03; the
// 25 of f3ffc86 unchanged, and the author, the place and the buyer added).
// The kit and BitUnlock are run against the same file.
const vectors = JSON.parse(readFileSync(new URL("./vectors/shares.json", import.meta.url), "utf8"));

describe("a price divided between several people, by NSWP's own vectors (docs/paying.md PY14)", () => {
  it("has the limits the vectors were written to", () => {
    expect(SHARE_LIMITS).toEqual(vectors.limits);
  });

  for (const v of vectors.reading) {
    it(`reads a listing's shares: ${v.name}`, () => {
      // The place's share is read here as if switched on: the vectors are the rule, and the switch is BitLogin's.
      expect(readShares(v.tags, v.seller, { placeOpen: true })).toEqual(v.expect);
    });
  }

  for (const v of vectors.splitting) {
    it(`divides a price: ${v.name}`, () => {
      expect(splitPrice(v.price, v.shares, v.seller, { ...(v.client ? { client: v.client } : {}), ...(v.place ? { place: v.place } : {}), ...(v.buyer ? { buyer: v.buyer } : {}), ...(v.author ? { author: v.author } : {}), ...(v.charge !== undefined ? { charge: v.charge } : {}) })).toEqual(v.expect);
    });
  }

  it("takes a share's word trimmed, and not one that hides or rearranges", () => {
    expect(cleanShareLabel("  maker ")).toBe("maker");
    for (const bad of ["", "   ", "x".repeat(33), `mak${String.fromCodePoint(0x202e)}er`, `mak${String.fromCodePoint(0x200b)}er`, "two\nlines", 5]) expect(cleanShareLabel(bad)).toBe("");
  });
});

describe("the place of a sale: a share for the world it sold in (switched off, names pending)", () => {
  const seller = "aa".repeat(32);
  const maker = "bb".repeat(32);
  const world = "cc".repeat(32);
  const client = "dd".repeat(32);
  const tags = [["nswp:share", seller, "8000"], ["nswp:share", maker, "1000", "maker"], ["nswp:share", SHARE_PLACE, "1000"]];

  it("is off: a listing naming the place reads as one whose shares don't, and is not sold", () => {
    expect(PLACE_SHARE_OPEN).toBe(false);
    expect(readShares(tags, seller)).toEqual({ ok: false, why: "not-a-share" });
  });

  it("switched on, reads the place like the client, with its own word", () => {
    expect(readShares(tags, seller, { placeOpen: true })).toEqual({ ok: true, shares: [{ to: seller, parts: 8000, label: "seller" }, { to: maker, parts: 1000, label: "maker" }, { to: SHARE_PLACE, parts: 1000, label: "place" }] });
  });

  it("pays the place's share to the world's key, and to the seller where there is no world or it is the seller", () => {
    const read = readShares(tags, seller, { placeOpen: true });
    if (!read.ok) throw new Error("unread");
    const at = (o: { place?: string; client?: string }) => splitPrice(1000, read.shares, seller, { ...o, charge: 10 });
    expect(at({ place: world })).toEqual({ ok: true, parts: [{ to: maker, sats: 100, label: "maker", seller: false }, { to: world, sats: 100, label: "place", seller: false }, { to: seller, sats: 790, label: "seller", seller: true }] });
    expect(at({})).toEqual({ ok: true, parts: [{ to: maker, sats: 100, label: "maker", seller: false }, { to: seller, sats: 890, label: "seller", seller: true }] });
    expect(at({ place: seller })).toEqual(at({}));
    // The place and the client are apart: a client share is not a world's, and the other way about.
    expect(at({ client })).toEqual(at({}));
  });
});

describe("the key a place is paid at", () => {
  it("is the key in the world's coordinate, the one that signs its announcement, and nothing else", () => {
    const key = "ab".repeat(32);
    expect(placeKeyOf(`37300:${key}:grove`)).toBe(key);
    for (const bad of [`37303:${key}:grove`, `37300:${key.toUpperCase()}:grove`, `37300:${key}:`, `37300:${key}:Has Space`, key, "", 7, null]) expect(placeKeyOf(bad)).toBe("");
  });

  it("is not paid where the world is the seller's own, as BitPortal's own worlds are: that share is the author's", () => {
    const platform = "aa".repeat(32);
    const maker = "bb".repeat(32);
    const read = readShares([["nswp:share", platform, "800"], ["nswp:share", maker, "8200"], ["nswp:share", SHARE_PLACE, "1000"]], platform, { placeOpen: true });
    if (!read.ok) throw new Error("unread");
    const sold = splitPrice(1000, read.shares, platform, { author: maker, place: placeKeyOf(`37300:${platform}:home`), charge: 10 });
    expect(sold).toEqual({ ok: true, parts: [{ to: maker, sats: 920, label: "share", seller: false }, { to: platform, sats: 70, label: "seller", seller: true }] });
  });
});
