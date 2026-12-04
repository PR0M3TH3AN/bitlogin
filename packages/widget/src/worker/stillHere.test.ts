/** Whether a held session is still kept here, after the browser closed the store under it (2026-12-03). */
import { describe, expect, it } from "vitest";
import { InMemoryKeyValueStore, type KeyValueStore } from "@bitlogin/core/storage";
import { hereKey, stillHere } from "./stillHere.js";

const ME = "a".repeat(64);
const OTHER = "b".repeat(64);
const KEPT = `bitlogin:kept-session:v1:${ME}`;
const full = { pubkey: ME, signerOnly: false, keptSlot: KEPT };
const signer = { pubkey: ME, signerOnly: true, site: "https://world.example", keptSlot: KEPT };
const publicRecord = (pubkey: string) => JSON.stringify({ pubkey, npub: "npub1x" });

describe("stillHere", () => {
  it("a full session: kept in its own slot", async () => {
    const store = new InMemoryKeyValueStore();
    await store.set(KEPT, "sealed");
    expect(await stillHere(store, full)).toBe(true);
  });

  it("a full session: in the active slot, while the public record names it", async () => {
    const store = new InMemoryKeyValueStore();
    await store.set("bitlogin:session:v1", "sealed");
    await store.set("bitlogin:session-public:v1", publicRecord(ME));
    expect(await stillHere(store, full)).toBe(true);
    // Someone else signed in here since: this session is not the one kept.
    await store.set("bitlogin:session-public:v1", publicRecord(OTHER));
    expect(await stillHere(store, full)).toBe(false);
  });

  it("a full session: the site's data cleared", async () => {
    expect(await stillHere(new InMemoryKeyValueStore(), full)).toBe(false);
  });

  it("a signer's session: by its own site's witness, gone only with the site's data", async () => {
    const store = new InMemoryKeyValueStore();
    expect(await stillHere(store, signer)).toBe(false);
    // Another site's witness, written by a worker made after the clear, doesn't stand in for it.
    await store.set(hereKey("https://other.example"), "1");
    expect(await stillHere(store, signer)).toBe(false);
    await store.set(hereKey("https://world.example"), "1");
    expect(await stillHere(store, signer)).toBe(true);
    // A signer's session with no site to read by: not known, so nothing is done.
    expect(await stillHere(store, { ...signer, site: null })).toBeNull();
  });

  it("a store that can't be read says nothing, and nothing is signed out", async () => {
    const broken: KeyValueStore = {
      get: async () => {
        throw new DOMException("The database connection is closing.", "InvalidStateError");
      },
      set: async () => undefined,
      delete: async () => undefined
    };
    expect(await stillHere(broken, full)).toBeNull();
    expect(await stillHere(broken, signer)).toBeNull();
  });
});
