/** IndexedDB-backed KeyValueStore (§21) — usable from the main thread or a Web Worker. */
import type { KeyValueStore } from "@bitlogin/core/storage";

const DB_NAME = "bitlogin";
const STORE_NAME = "kv";
const KEY_STORE_NAME = "device-keys";
const DB_VERSION = 2;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
      if (!db.objectStoreNames.contains(KEY_STORE_NAME)) {
        db.createObjectStore(KEY_STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/**
 * One connection, kept while it lives, and opened again when it doesn't (2026-12-03). A worker keeps this store for as
 * long as its page is open: the panel's, in a frame a shell keeps between openings, for hours. The browser can close
 * that connection under it (the site's data cleared, the frame's storage let go), and every transaction on it then
 * throws "The database connection is closing", for good. That was read as "nobody is signed in": the panel said
 * "Sign in first" to someone signed in below, until a reload made a new worker. A failed open was kept the same way.
 * Now a closed connection is let go when the browser says so, a failed open is not kept, and an action that finds
 * its connection closed opens it again and is tried once more.
 */
export class IndexedDbKeyValueStore implements KeyValueStore {
  private dbPromise: Promise<IDBDatabase> | null = null;
  /**
   * Told when the browser closed the connection under this store (its close event, or a transaction that found it
   * closing): not when it was asked to close for a newer version, nor when an open failed. Whoever holds a session
   * then reads whether its record is still here (worker/stillHere.ts).
   */
  onClosedUnder: (() => void) | null = null;

  private db(): Promise<IDBDatabase> {
    if (!this.dbPromise) {
      const opening = openDb().then(
        (db) => {
          // Closed by the browser, or asked to close for a newer version elsewhere: the next action opens anew.
          db.onclose = () => {
            this.forget(opening);
            this.onClosedUnder?.();
          };
          db.onversionchange = () => {
            db.close();
            this.forget(opening);
          };
          return db;
        },
        (error: unknown) => {
          this.forget(opening);
          throw error;
        }
      );
      this.dbPromise = opening;
    }
    return this.dbPromise;
  }

  /** Not used any more: what is under way is finished first. */
  close(): void {
    const opening = this.dbPromise;
    this.dbPromise = null;
    void opening?.then((db) => db.close(), () => undefined);
  }

  /** Let this connection go, unless a newer one has already taken its place. */
  private forget(which: Promise<IDBDatabase>): void {
    if (this.dbPromise === which) this.dbPromise = null;
  }

  /**
   * Start a transaction, on a connection that is open. Where the kept connection turns out to be closed (the browser
   * closed it before its close event was heard), it is let go and one new connection is opened, once.
   */
  private async transaction(storeName: string, mode: IDBTransactionMode): Promise<IDBTransaction> {
    for (let attempt = 0; ; attempt++) {
      const opening = this.db();
      let db: IDBDatabase;
      try {
        db = await opening;
      } catch (error) {
        if (attempt > 0) throw error;
        continue;
      }
      try {
        return db.transaction(storeName, mode);
      } catch (error) {
        this.forget(opening);
        const closing = error instanceof DOMException && error.name === "InvalidStateError";
        if (closing && attempt === 0) this.onClosedUnder?.();
        if (attempt > 0 || !closing) throw error;
      }
    }
  }

  private async read<T>(storeName: string, key: string): Promise<T | undefined> {
    const tx = await this.transaction(storeName, "readonly");
    return new Promise((resolve, reject) => {
      const request = tx.objectStore(storeName).get(key);
      request.onsuccess = () => resolve(request.result as T | undefined);
      request.onerror = () => reject(request.error);
      tx.onabort = () => reject(tx.error ?? new DOMException("The read was stopped.", "AbortError"));
    });
  }

  private async write(storeName: string, change: (store: IDBObjectStore) => void): Promise<void> {
    const tx = await this.transaction(storeName, "readwrite");
    return new Promise((resolve, reject) => {
      change(tx.objectStore(storeName));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new DOMException("The write was stopped.", "AbortError"));
    });
  }

  async get(key: string): Promise<string | undefined> {
    return this.read<string>(STORE_NAME, key);
  }

  async set(key: string, value: string): Promise<void> {
    return this.write(STORE_NAME, (store) => store.put(value, key));
  }

  /** The keys kept under a prefix (docs/one-site-login.md: which sites' grants are kept here). */
  async keys(prefix: string): Promise<string[]> {
    const tx = await this.transaction(STORE_NAME, "readonly");
    return new Promise((resolve, reject) => {
      const request = tx.objectStore(STORE_NAME).getAllKeys(IDBKeyRange.bound(prefix, `${prefix}\uffff`));
      request.onsuccess = () => resolve((request.result as IDBValidKey[]).filter((k): k is string => typeof k === "string"));
      request.onerror = () => reject(request.error);
      tx.onabort = () => reject(tx.error ?? new DOMException("The read was stopped.", "AbortError"));
    });
  }

  async delete(key: string): Promise<void> {
    return this.write(STORE_NAME, (store) => store.delete(key));
  }

  /**
   * Returns a non-extractable AES-GCM key kept by the browser's IndexedDB
   * implementation. The key is deliberately separate from the string-only KV
   * API so callers cannot accidentally serialize it as application data.
   */
  async getOrCreateDeviceKey(key: string): Promise<CryptoKey> {
    const existing = await this.read<CryptoKey>(KEY_STORE_NAME, key);
    if (existing) return existing;

    const created = await crypto.subtle.generateKey(
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );

    try {
      // add(), rather than put(), means a concurrent page keeps the key it
      // won the race to create instead of orphaning its encrypted session.
      await this.write(KEY_STORE_NAME, (store) => store.add(created, key));
      return created;
    } catch {
      const raced = await this.read<CryptoKey>(KEY_STORE_NAME, key);
      if (raced) return raced;
      throw new Error("Unable to create the browser-bound session key.");
    }
  }

  async deleteDeviceKey(key: string): Promise<void> {
    return this.write(KEY_STORE_NAME, (store) => store.delete(key));
  }
}
