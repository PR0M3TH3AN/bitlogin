/**
 * The store's one connection, and what happens when the browser closes it under a long-lived worker (2026-12-03: the
 * panel's worker read every session as none, and the panel said "Sign in first" until a reload). A small stand-in for
 * IndexedDB: one database, kept in memory, whose connections can be closed by the test as a browser closes them.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IndexedDbKeyValueStore } from "./indexedDbStore.js";

class FakeRequest<T> {
  result: T | undefined = undefined;
  error: DOMException | null = null;
  onsuccess: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onupgradeneeded: (() => void) | null = null;
}

class FakeDatabase {
  closed = false;
  onclose: (() => void) | null = null;
  onversionchange: (() => void) | null = null;
  readonly objectStoreNames = { contains: (name: string) => this.stores.has(name) };
  constructor(private readonly stores: Map<string, Map<string, unknown>>) {}
  createObjectStore(name: string) {
    this.stores.set(name, new Map());
  }
  close() {
    this.closed = true;
  }
  transaction(name: string) {
    if (this.closed) throw new DOMException("The database connection is closing.", "InvalidStateError");
    const data = this.stores.get(name)!;
    const tx = { oncomplete: null as null | (() => void), onerror: null as null | (() => void), onabort: null as null | (() => void), error: null as DOMException | null, objectStore: () => store };
    const done = <T>(request: FakeRequest<T>, act: () => T) =>
      queueMicrotask(() => {
        try {
          request.result = act();
          request.onsuccess?.();
          tx.oncomplete?.();
        } catch (error) {
          request.error = tx.error = error as DOMException;
          request.onerror?.();
          tx.onerror?.();
        }
      });
    const store = {
      get: (key: string) => {
        const r = new FakeRequest<unknown>();
        done(r, () => data.get(key));
        return r;
      },
      put: (value: unknown, key: string) => {
        const r = new FakeRequest<string>();
        done(r, () => (data.set(key, value), key));
        return r;
      },
      add: (value: unknown, key: string) => {
        const r = new FakeRequest<string>();
        done(r, () => {
          if (data.has(key)) throw new DOMException("Key already exists.", "ConstraintError");
          data.set(key, value);
          return key;
        });
        return r;
      },
      delete: (key: string) => {
        const r = new FakeRequest<undefined>();
        done(r, () => void data.delete(key));
        return r;
      }
    };
    return tx;
  }
  /** As the browser does when the site's data is cleared under a live page: closed, and told so. */
  closeByBrowser(clear: boolean) {
    this.closed = true;
    if (clear) for (const store of this.stores.values()) store.clear();
    this.onclose?.();
  }
}

/** One in-memory database; `failOpens` opens fail before any succeeds. */
function fakeIndexedDb() {
  const stores = new Map<string, Map<string, unknown>>();
  const connections: FakeDatabase[] = [];
  const state = { failOpens: 0, opens: 0 };
  const api = {
    open: () => {
      const request = new FakeRequest<FakeDatabase>();
      state.opens++;
      queueMicrotask(() => {
        if (state.failOpens > 0) {
          state.failOpens--;
          request.error = new DOMException("Internal error opening backing store.", "UnknownError");
          return request.onerror?.();
        }
        const db = new FakeDatabase(stores);
        connections.push(db);
        request.result = db;
        if (!stores.has("kv")) request.onupgradeneeded?.();
        request.onsuccess?.();
      });
      return request;
    }
  };
  return { api, connections, state };
}

describe("IndexedDbKeyValueStore's connection", () => {
  let fake: ReturnType<typeof fakeIndexedDb>;
  beforeEach(() => {
    fake = fakeIndexedDb();
    vi.stubGlobal("indexedDB", fake.api);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("keeps one connection while it lives", async () => {
    const store = new IndexedDbKeyValueStore();
    await store.set("a", "1");
    expect(await store.get("a")).toBe("1");
    await store.delete("a");
    expect(await store.get("a")).toBeUndefined();
    expect(fake.state.opens).toBe(1);
  });

  it("opens again after the browser closes it, and reads what is there now", async () => {
    const store = new IndexedDbKeyValueStore();
    await store.set("bitlogin:session:v1", "old");
    fake.connections[0]!.closeByBrowser(true);
    // Signed in again meanwhile, by another worker with a connection of its own.
    const other = new IndexedDbKeyValueStore();
    await other.set("bitlogin:session:v1", "new");
    expect(await store.get("bitlogin:session:v1")).toBe("new");
    expect(fake.state.opens).toBe(3);
  });

  it("opens again when its connection is found closed before the browser said so", async () => {
    const store = new IndexedDbKeyValueStore();
    await store.set("k", "v");
    // Closed, with no close event heard yet: the transaction throws, as Chromium's does.
    fake.connections[0]!.closed = true;
    expect(await store.get("k")).toBe("v");
    await store.set("k", "w");
    expect(await store.get("k")).toBe("w");
    expect(fake.state.opens).toBe(2);
  });

  it("does not keep a failed open", async () => {
    const store = new IndexedDbKeyValueStore();
    // Two failures: the first action's one try again also fails, and the action says so.
    fake.state.failOpens = 2;
    await expect(store.get("k")).rejects.toMatchObject({ name: "UnknownError" });
    // The next action opens anew, and works.
    await store.set("k", "v");
    expect(await store.get("k")).toBe("v");
  });

  it("tries a failed open once more within the same action", async () => {
    const store = new IndexedDbKeyValueStore();
    fake.state.failOpens = 1;
    await store.set("k", "v");
    expect(await store.get("k")).toBe("v");
    expect(fake.state.opens).toBe(2);
  });

  it("lets its connection go when a newer version asks", async () => {
    const store = new IndexedDbKeyValueStore();
    await store.set("k", "v");
    fake.connections[0]!.onversionchange?.();
    expect(fake.connections[0]!.closed).toBe(true);
    expect(await store.get("k")).toBe("v");
    expect(fake.state.opens).toBe(2);
  });

  it("says when the browser closed it under the store, and only then", async () => {
    const store = new IndexedDbKeyValueStore();
    let told = 0;
    store.onClosedUnder = () => told++;
    await store.set("k", "v");
    // A newer version asking: not closed under it.
    fake.connections[0]!.onversionchange?.();
    expect(told).toBe(0);
    await store.get("k");
    // The browser's close event.
    fake.connections[1]!.closeByBrowser(false);
    expect(told).toBe(1);
    await store.get("k");
    // Found closing before any event was heard.
    fake.connections[2]!.closed = true;
    await store.get("k");
    expect(told).toBe(2);
    // A failed open is not a close.
    fake.connections[3]!.closeByBrowser(false);
    fake.state.failOpens = 1;
    await store.get("k");
    expect(told).toBe(3);
  });

  it("the device key: one, however many ask for it in the same moment, each with a store of its own", async () => {
    const stores = [1, 2, 3].map(() => new IndexedDbKeyValueStore());
    const keys = await Promise.all(stores.map((store) => store.getOrCreateDeviceKey("bitlogin:signer-grant-device-key:v1")));
    expect(new Set(keys).size).toBe(1);
    expect(await new IndexedDbKeyValueStore().getOrCreateDeviceKey("bitlogin:signer-grant-device-key:v1")).toBe(keys[0]);
  });

  it("the device key: made once, kept across a reopened connection", async () => {
    const store = new IndexedDbKeyValueStore();
    const key = await store.getOrCreateDeviceKey("bitlogin:session-device-key:v1");
    fake.connections[0]!.closeByBrowser(false);
    expect(await store.getOrCreateDeviceKey("bitlogin:session-device-key:v1")).toBe(key);
  });
});
