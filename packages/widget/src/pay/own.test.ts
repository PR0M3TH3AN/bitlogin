import { describe, expect, it } from "vitest";
import { NostrSigner } from "@bitlogin/core/account";
import { generatePrivateKey } from "@bitlogin/core/crypto";
import { isOwn, readAnnouncement, stocks } from "./own.js";
import { readWorld } from "./lightning.js";

const world = new NostrSigner(generatePrivateKey());
const coordinate = `37300:${world.getPublicKey()}:grove`;
const maker = "ab".repeat(32);
const other = "cd".repeat(32);
const hat = `37303:${maker}:hat`;
const skin = `37310:${maker}:skin`;
const announce = (tags: string[][], by = world) => by.signEvent({ kind: 37300, tags: [["d", "grove"], ...tags], content: "" });

describe("which receipts a world is told of (the owner's decision 7)", () => {
  it("believes only the world's own announcement, under its own name", () => {
    const event = announce([["stock", hat]]);
    expect(readAnnouncement(event, coordinate)).toBe(event);
    expect(readAnnouncement(announce([["stock", hat]], new NostrSigner(generatePrivateKey())), coordinate)).toBeNull();
    expect(readAnnouncement({ ...event, tags: [...event.tags, ["stock", skin]] }, coordinate)).toBeNull();
    expect(readAnnouncement(event, `37300:${world.getPublicKey()}:cave`)).toBeNull();
  });

  it("is told what it stocks: the thing or its maker, and an item only where it takes it", () => {
    expect(stocks(announce([["stock", hat]]), hat)).toBe(true);
    expect(stocks(announce([["stock", maker]]), hat)).toBe(true);
    expect(stocks(announce([["stock", maker]]), skin)).toBe(true);
    expect(stocks(announce([["stock", other]]), hat)).toBe(false);
    expect(stocks(announce([]), hat)).toBe(false);
    expect(stocks(null, hat)).toBe(false);
    // A world stocks only what it takes: items off, refused, or not on its "only these".
    expect(stocks(announce([["stock", hat], ["items", "none"]]), hat)).toBe(false);
    expect(stocks(announce([["stock", hat], ["items", "something-new"]]), hat)).toBe(false);
    expect(stocks(announce([["stock", maker], ["items-refused", hat]]), hat)).toBe(false);
    expect(stocks(announce([["stock", hat], ["items-only", other]]), hat)).toBe(false);
    expect(stocks(announce([["stock", hat], ["items-only", "not an entry"]]), hat)).toBe(false);
    expect(stocks(announce([["stock", hat], ["items-only", maker]]), hat)).toBe(true);
    // A malformed entry is never read as everything; a maker's key is never itself a thing.
    expect(stocks(announce([["stock", "*"]]), hat)).toBe(false);
    expect(stocks(announce([["stock", maker]]), maker)).toBe(false);
  });

  it("is told of what it sells, stocks, or was bought there, and never by the seller's key", () => {
    const site = "https://grove.example";
    const listing = `30078:${other}:pass`;
    const says = { site, sells: [listing], announcement: announce([["stock", hat]]) };
    expect(isOwn(listing, says)).toBe(true);
    expect(isOwn(hat, says)).toBe(true);
    expect(isOwn(skin, says)).toBe(false);
    expect(isOwn(skin, says, site)).toBe(true);
    expect(isOwn(skin, says, "https://elsewhere.example")).toBe(false);
    // The seller is the platform for everything, and its key is in no rule.
    expect(isOwn(`30078:${world.getPublicKey()}:anything`, { site, sells: [], announcement: null })).toBe(false);
  });

  it("reads what a world sells from its own file: its own entry's access, and what it offers", async () => {
    const pub = world.getPublicKey();
    const pass = `30078:${other}:day-pass`;
    const file = { publishers: { [pub]: { worlds: ["grove"] } }, worlds: { grove: { entry: { url: "https://grove.example/" }, access: [pass, "not a listing"] } }, items_offered: [hat] };
    const word = await readWorld("https://grove.example", { fetch: async () => new Response(JSON.stringify(file)) });
    expect(word.world).toBe(coordinate);
    expect(word.sells).toEqual([pass, hat]);
    // Another world's entry's access is not this one's.
    const elsewhere = { ...file, worlds: { grove: { entry: { url: "https://elsewhere.example/" }, access: [pass] } } };
    expect((await readWorld("https://grove.example", { fetch: async () => new Response(JSON.stringify(elsewhere)) })).sells).toEqual([hat]);
  });
});
