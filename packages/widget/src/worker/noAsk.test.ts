import { describe, expect, it } from "vitest";
import type { KeyValueStore } from "@bitlogin/core/storage";
import { addNoAsk, loadNoAsk, NO_ASK_KEY, noAskFor, readNoAsk, removeNoAsk } from "./noAsk.js";

class MemoryStore implements KeyValueStore {
  values = new Map<string, string>();
  async get(key: string): Promise<string | undefined> { return this.values.get(key); }
  async set(key: string, value: string): Promise<void> { this.values.set(key, value); }
  async delete(key: string): Promise<void> { this.values.delete(key); }
}

const A = "a".repeat(64);
const B = "b".repeat(64);

describe("worlds told \"Don't ask again\" (docs/no-allow.md NA2)", () => {
  it("are kept per world and per account, newest first, once each", async () => {
    const store = new MemoryStore();
    expect(await addNoAsk(store, "https://w1.example", A, 100)).toBe(true);
    expect(await addNoAsk(store, "https://w2.example", A, 200)).toBe(true);
    expect(await addNoAsk(store, "https://w1.example", A, 300)).toBe(true);
    const list = await loadNoAsk(store);
    expect(list.map((e) => [e.site, e.at])).toEqual([["https://w1.example", 300], ["https://w2.example", 200]]);
    expect(noAskFor(list, "https://w1.example", A)).toBe(true);
    // Another account isn't covered by it.
    expect(noAskFor(list, "https://w1.example", B)).toBe(false);
  });

  it("take only an exact world, never a family or anything else", async () => {
    const store = new MemoryStore();
    expect(await addNoAsk(store, "https://*.example", A, 1)).toBe(false);
    expect(await addNoAsk(store, "https://w1.example/path", A, 1)).toBe(false);
    expect(await addNoAsk(store, "https://w1.example", "nope", 1)).toBe(false);
    expect(await loadNoAsk(store)).toEqual([]);
    expect(readNoAsk(JSON.stringify([{ site: "javascript:alert(1)", pubkey: A, at: 1 }, { site: "https://ok.example", pubkey: A, at: 2 }]))).toEqual([{ site: "https://ok.example", pubkey: A, at: 2 }]);
    expect(readNoAsk("not json")).toEqual([]);
  });

  it("are taken back for one account, or for every account", async () => {
    const store = new MemoryStore();
    await addNoAsk(store, "https://w1.example", A, 1);
    await addNoAsk(store, "https://w1.example", B, 2);
    await removeNoAsk(store, "https://w1.example", A);
    expect((await loadNoAsk(store)).map((e) => e.pubkey)).toEqual([B]);
    await removeNoAsk(store, "https://w1.example");
    expect(await store.get(NO_ASK_KEY)).toBe("[]");
  });
});
