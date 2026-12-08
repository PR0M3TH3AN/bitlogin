/** Whether a held session is still kept here, after the browser closed the store under it (2026-12-03). */
import { describe, expect, it } from "vitest";
import { InMemoryKeyValueStore, type KeyValueStore } from "@bitlogin/core/storage";
import { hereKey, stillHere, stillHereOnceKnown, UNREADABLE_FIRST_GAP_MS, UNREADABLE_MOST_GAP_MS } from "./stillHere.js";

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

describe("stillHereOnceKnown: after a clear, asked until the store answers (2026-12-07)", () => {
  /** A store that can't be read for its first `failing` reads, then reads as the site's data cleared. */
  const slowCleared = (failing: number) => {
    const store = new InMemoryKeyValueStore();
    let reads = 0;
    const unreadable: KeyValueStore = {
      get: async (key) => {
        reads += 1;
        if (reads <= failing) throw new DOMException("The store is opening again.", "InvalidStateError");
        return store.get(key);
      },
      set: (key, value) => store.set(key, value),
      delete: (key) => store.delete(key)
    };
    return { unreadable, reads: () => reads };
  };

  it("a store unreadable for longer than the old 2.4 s, then answering: the session is found gone, and signed out", async () => {
    const { unreadable, reads } = slowCleared(6);
    const waited: number[] = [];
    const here = await stillHereOnceKnown(() => stillHere(unreadable, signer), () => true, async (ms) => void waited.push(ms));
    expect(here).toBe(false);
    expect(reads()).toBe(7);
    // Past the old four reads over 2.4 s, each wait twice the last, up to the most.
    expect(waited.reduce((a, b) => a + b, 0)).toBeGreaterThan(2400);
    expect(waited).toEqual([400, 800, 1600, 3200, 6400, 10_000]);
    expect(waited[0]).toBe(UNREADABLE_FIRST_GAP_MS);
    expect(Math.max(...waited)).toBe(UNREADABLE_MOST_GAP_MS);
  });

  it("a failed read is never taken as gone: still kept, once readable, carries on", async () => {
    const store = new InMemoryKeyValueStore();
    await store.set(hereKey(signer.site), "1");
    let reads = 0;
    const read = async () => (++reads <= 3 ? null : stillHere(store, signer));
    expect(await stillHereOnceKnown(read, () => true, async () => {})).toBe(true);
    expect(reads).toBe(4);
  });

  it("stops asking once the session is no longer the one asked about", async () => {
    let held = true;
    let reads = 0;
    const read = async () => {
      reads += 1;
      return null;
    };
    const asked = stillHereOnceKnown(read, () => held, async () => {
      if (reads === 3) held = false;
    });
    expect(await asked).toBeNull();
    expect(reads).toBe(3);
  });
});
