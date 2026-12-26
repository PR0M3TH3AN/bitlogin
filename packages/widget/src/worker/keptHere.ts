/**
 * Small rules for what a wallet writes down in this browser (2026-12-26): one change at a time across tabs, a read that
 * fails is never "nothing there", and what can't be understood is kept as it is before anything takes its place.
 */
import type { NostrSigner } from "@bitlogin/core/account";
import type { KeyValueStore } from "@bitlogin/core/storage";
import { workerLock } from "./ecashLanes.js";

const chains = new Map<string, Promise<unknown>>();
/** One at a time under this name: across tabs where the browser has locks, within this worker where not. */
export function oneAtATime<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const lock = workerLock();
  if (lock) return lock(name, fn);
  const run = (chains.get(name) ?? Promise.resolve()).then(fn, fn);
  chains.set(name, run.catch(() => {}));
  return run;
}

/** A read that fails is tried again after these waits. */
const READ_AGAIN_MS = [150, 600];
/** What is under this key. Where the browser doesn't give it, asked three times over, this throws `words`. */
export async function readKept(store: KeyValueStore, key: string, words: string): Promise<string | null> {
  for (let again = 0; ; again++) {
    try {
      return (await store.get(key)) || null;
    } catch {
      if (again >= READ_AGAIN_MS.length) throw new Error(words);
      await new Promise((done) => setTimeout(done, READ_AGAIN_MS[again]));
    }
  }
}

/** What was put aside under this key, each as it was. */
export async function readAside(store: KeyValueStore, key: string): Promise<string[]> {
  const kept = await store.get(key);
  if (!kept) return [];
  try {
    const list: unknown = JSON.parse(kept);
    if (Array.isArray(list) && list.every((one) => typeof one === "string")) return list as string[];
  } catch {
    // Not a list: kept as one of them, whatever it is.
  }
  return [kept];
}
/** Keep this as it is, beside what is there. Throws where it can't be: then nothing may take its place. */
export async function putAside(store: KeyValueStore, key: string, as: string): Promise<void> {
  const aside = await readAside(store, key);
  if (!aside.includes(as)) await store.set(key, JSON.stringify([...aside, as]));
}

export const LIST_UNREAD = "What this browser wrote down for your wallet couldn't be read just now, so nothing was changed. Try again.";
/**
 * A list of sealed notes. `keep` is called before a changed list takes its place: where not all of it was understood,
 * the whole of it is put aside first.
 */
export async function readNotes<T>(store: KeyValueStore, signer: NostrSigner, key: string, asideKey: string, good: (one: T) => boolean): Promise<{ notes: T[]; keep(): Promise<void> }> {
  const me = signer.getPublicKey();
  const raw = await readKept(store, key + me, LIST_UNREAD);
  let read: unknown = null;
  try {
    read = raw ? JSON.parse(raw) : [];
  } catch {
    read = null;
  }
  const notes = Array.isArray(read) ? (read as T[]).filter(good) : [];
  const whole = Array.isArray(read) && notes.length === read.length;
  return { notes, keep: async () => (whole || !raw ? undefined : putAside(store, asideKey + me, raw)) };
}
