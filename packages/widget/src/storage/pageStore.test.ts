/** A worker's store kept by its page (pageStore.ts): what is asked arrives, what fails says so, and the end is clean. */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { IndexedDbKeyValueStore } from "./indexedDbStore.js";
import { servePageStore, storeByPage, WorkerStore } from "./pageStore.js";

const inMemory = () => {
  const kept = new Map<string, string>();
  return {
    kept,
    onClosedUnder: null as (() => void) | null,
    get: vi.fn(async (key: string) => kept.get(key)),
    set: vi.fn(async (key: string, value: string) => void kept.set(key, value)),
    keys: vi.fn(async (prefix: string) => [...kept.keys()].filter((k) => k.startsWith(prefix))),
    delete: vi.fn(async (key: string) => void kept.delete(key)),
    getOrCreateDeviceKey: vi.fn(async () => crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"])),
    deleteDeviceKey: vi.fn(async () => undefined),
    close: vi.fn()
  };
};
const ends: (() => void)[] = [];
afterEach(() => ends.splice(0).forEach((end) => end()));
const pair = () => {
  const { port1, port2 } = new MessageChannel();
  const page = inMemory();
  const end = servePageStore(port1, page as unknown as IndexedDbKeyValueStore);
  const store = new WorkerStore();
  store.takePort(port2);
  ends.push(end, () => port2.close());
  return { page, end, store, port2 };
};
const soon = () => new Promise((done) => setTimeout(done, 30));

describe("a worker's store, kept by its page", () => {
  it("is Safari's engine alone", () => {
    expect(storeByPage("Apple Computer, Inc.")).toBe(true);
    for (const other of ["Google Inc.", "", undefined as unknown as string]) expect(storeByPage(other)).toBe(false);
  });

  it("reads, writes, lists and deletes, answers told apart, and a key that can't be exported stays so", async () => {
    const { page, store } = pair();
    await Promise.all([store.set("a:1", "one"), store.set("a:2", "two"), store.set("b", "three")]);
    expect(await Promise.all([store.get("b"), store.get("a:1"), store.get("none")])).toEqual(["three", "one", undefined]);
    expect((await store.keys("a:")).sort()).toEqual(["a:1", "a:2"]);
    await store.delete("b");
    expect(page.kept.has("b")).toBe(false);
    const key = await store.getOrCreateDeviceKey("device");
    expect(key.extractable).toBe(false);
  });

  it("a failure keeps its name, and a connection closed under the page is told", async () => {
    const { page, store } = pair();
    page.set.mockRejectedValueOnce(new DOMException("No room.", "QuotaExceededError"));
    await expect(store.set("a", "1")).rejects.toMatchObject({ name: "QuotaExceededError", message: "No room." });
    const told = vi.fn();
    store.onClosedUnder = told;
    page.onClosedUnder!();
    await soon();
    expect(told).toHaveBeenCalledTimes(1);
  });

  it("carries out nothing else it is sent", async () => {
    const { page, port2 } = pair();
    for (const wrong of [null, 1, {}, { id: 1, op: "close", args: [] }, { id: 1, op: "constructor", args: [] }, { id: "1", op: "delete", args: ["a"] }, { id: 1, op: "set" }]) port2.postMessage(wrong);
    await soon();
    for (const op of [page.get, page.set, page.keys, page.delete, page.close]) expect(op).not.toHaveBeenCalled();
  });

  it("ended: its connection is closed once, and nothing more is written", async () => {
    const { page, end, store } = pair();
    await store.set("a", "1");
    end();
    end();
    void store.set("a", "2");
    await soon();
    expect(page.kept.get("a")).toBe("1");
    expect(page.close).toHaveBeenCalledTimes(1);
  });

  it("a second port is refused", async () => {
    const { page, store } = pair();
    const other = new MessageChannel();
    store.takePort(other.port2);
    await store.set("a", "1");
    expect(page.kept.get("a")).toBe("1");
    other.port1.close();
  });
});
