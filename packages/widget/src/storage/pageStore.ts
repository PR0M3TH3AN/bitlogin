/**
 * A dedicated worker's store, kept by its own page (docs/storage-access.md, "Safari").
 *
 * In Safari's engine the page carries out its worker's reads and writes, so that each ends with the page as the page's
 * own do. It is of the same address, and can open the same database anyway: nothing passes through it that it couldn't
 * read there, and nothing is stored in another form than before.
 *
 * The page hands the worker a port before anything else is said. A worker that is given none, from an older page say,
 * uses the browser's database itself, as before.
 */
import { IndexedDbKeyValueStore } from "./indexedDbStore.js";

/** The page's first word to its worker, carrying the port. */
export const PAGE_STORE = "bitlogin:page-store";

const OPS = ["get", "set", "keys", "delete", "getOrCreateDeviceKey", "deleteDeviceKey"] as const;
type Op = (typeof OPS)[number];
type Asked = { id: number; op: Op; args: string[] };
type Answer = { id: number; ok: true; value: unknown } | { id: number; ok: false; name: string; message: string } | { closed: true };

/** Safari, and every browser on an iPhone or iPad: they are all this engine. */
export const storeByPage = (vendor = typeof navigator === "undefined" ? "" : navigator.vendor): boolean => /^Apple/u.test(vendor ?? "");

/** The page's side: serves one worker. Ended with it: what was already asked is finished, and nothing more is taken. */
export function servePageStore(port: MessagePort, store = new IndexedDbKeyValueStore()): () => void {
  let ended = false;
  const say = (answer: Answer) => ended || port.postMessage(answer);
  store.onClosedUnder = () => say({ closed: true });
  port.onmessage = ({ data }: MessageEvent<Asked>) => {
    if (ended || !data || typeof data.id !== "number" || !OPS.includes(data.op) || !Array.isArray(data.args)) return;
    const { id, op, args } = data;
    void (store[op] as (...args: string[]) => Promise<unknown>)(...args).then(
      (value) => say({ id, ok: true, value }),
      (error: unknown) => say({ id, ok: false, name: (error as Error | null)?.name || "Error", message: (error as Error | null)?.message || "The browser's store failed." })
    );
  };
  return () => {
    if (ended) return;
    ended = true;
    port.close();
    store.close();
  };
}

/** The worker's side: the same store, wherever it is kept. */
export class WorkerStore {
  onClosedUnder: (() => void) | null = null;
  private own: IndexedDbKeyValueStore | null = null;
  private port: MessagePort | null = null;
  private readonly waiting = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  private count = 0;

  /** The page's port. Only the first, and only before the store was used: never two at once. */
  takePort(port: MessagePort): void {
    if (this.port || this.own) return port.close();
    this.port = port;
    port.onmessage = ({ data }: MessageEvent<Answer>) => {
      if ("closed" in data) return this.onClosedUnder?.();
      const asked = this.waiting.get(data.id);
      this.waiting.delete(data.id);
      if (data.ok) asked?.resolve(data.value);
      else asked?.reject(Object.assign(new Error(data.message), { name: data.name }));
    };
  }

  private do<T>(op: Op, ...args: string[]): Promise<T> {
    const { port } = this;
    if (port) {
      return new Promise<T>((resolve, reject) => {
        const id = ++this.count;
        this.waiting.set(id, { resolve: resolve as (value: unknown) => void, reject });
        port.postMessage({ id, op, args } satisfies Asked);
      });
    }
    if (!this.own) {
      this.own = new IndexedDbKeyValueStore();
      this.own.onClosedUnder = () => this.onClosedUnder?.();
    }
    return (this.own[op] as unknown as (...args: string[]) => Promise<T>)(...args);
  }

  get = (key: string) => this.do<string | undefined>("get", key);
  set = (key: string, value: string) => this.do<void>("set", key, value);
  keys = (prefix: string) => this.do<string[]>("keys", prefix);
  delete = (key: string) => this.do<void>("delete", key);
  getOrCreateDeviceKey = (key: string) => this.do<CryptoKey>("getOrCreateDeviceKey", key);
  deleteDeviceKey = (key: string) => this.do<void>("deleteDeviceKey", key);
}
