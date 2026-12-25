/**
 * The crypto worker's one line to its page: `self`, for a dedicated worker; or, for a SharedWorker started from a
 * frame's storage-access handle (docs/storage-access.md, SA3 step 1), the port of the one frame that started it.
 *
 * Step 1 keeps one session per frame, as a dedicated worker does: the first connection is the worker's, and any later
 * one is closed at once, unanswered. A name no other frame uses makes that the rule anyway; this holds it here too, so
 * one frame's session can never answer another's.
 */

import { KEEPER_GONE, KEEPER_PORT, LEGACY_KEEPER_NAME, runKeeper } from "./lockKeeper.js";
import { dropKeeper, takeKeeperPort } from "./keeperLink.js";
import { LOCK_LIMITS } from "./lock.js";
import { PAGE_STORE } from "../storage/pageStore.js";

/** The frame a frame's client sends to let the session go and close (workerClient.ts CLOSE_WORKER). */
export const CLOSE_WORKER = "bitlogin:close-worker";

type Listener = (event: MessageEvent) => void;

interface SharedScope {
  addEventListener(type: "connect", on: (event: MessageEvent) => void): void;
  close(): void;
}

/** Whether this worker is a SharedWorker: it runs on BitLogin's own storage, started from a frame's handle. */
export const shared = typeof (globalThis as { SharedWorkerGlobalScope?: unknown }).SharedWorkerGlobalScope === "function" && self instanceof (globalThis as unknown as { SharedWorkerGlobalScope: new () => object }).SharedWorkerGlobalScope;

/**
 * Started under the keeper's name from before it was its own script (lockKeeper.ts LEGACY_KEEPER_NAME): a page from
 * before is still served, and this SharedWorker is the lock-keeper, and nothing else. Today's pages start
 * `bitlogin-lock-keeper.js` instead (keeperWorker.ts).
 */
export const keeper = shared && (self as unknown as { name?: string }).name === LEGACY_KEEPER_NAME;

/** What to do with the port to the store the page keeps for this worker (storage/pageStore.ts). */
let onPageStore: ((port: MessagePort) => void) | null = null;
export function whenPageStore(on: (port: MessagePort) => void): void {
  onPageStore = on;
}

/** The page's answer to a file request it carried (drive/fileDoor.ts). */
export const FILE_CARRIED = "bitlogin:file-carried";
let onCarried: ((id: unknown, answer: unknown) => void) | null = null;
export function whenCarried(on: (id: unknown, answer: unknown) => void): void {
  onCarried = on;
}

/** The frame page handing over a port, the keeper's or its store's, or an answer it carried: taken, and not passed on as a request. */
const portIn = (event: MessageEvent): boolean => {
  const data = event.data as { t?: unknown } | null;
  if (!data || typeof data !== "object") return false;
  if (data.t === PAGE_STORE) {
    if (event.ports[0]) onPageStore?.(event.ports[0]);
    return true;
  }
  if (data.t === FILE_CARRIED) {
    onCarried?.((data as { id?: unknown }).id, (data as { answer?: unknown }).answer);
    return true;
  }
  if (data.t === KEEPER_GONE) {
    dropKeeper();
    return true;
  }
  if (data.t !== KEEPER_PORT) return false;
  const given = event.ports[0];
  if (given) takeKeeperPort(given);
  return true;
};

let port: MessagePort | null = null;
const listeners: Listener[] = [];
/** What is said before the frame has connected waits for it (nothing should be, but nothing is lost). */
const waiting: unknown[] = [];
let onClose: (() => void) | null = null;

if (keeper) {
  runKeeper(self as unknown as SharedScope, LOCK_LIMITS.idleSec * 1000);
} else if (shared) {
  (self as unknown as SharedScope).addEventListener("connect", (event: MessageEvent) => {
    const offered = event.ports[0];
    if (!offered) return;
    if (port) {
      offered.close();
      return;
    }
    port = offered;
    port.addEventListener("message", (e: MessageEvent) => {
      if (e.data === CLOSE_WORKER) {
        onClose?.();
        port?.close();
        (self as unknown as SharedScope).close();
        return;
      }
      if (portIn(e)) return;
      for (const on of listeners) on(e);
    });
    port.start();
    for (const message of waiting.splice(0)) port.postMessage(message);
  });
}

/** Say something to the page. */
export function toPage(message: unknown): void {
  if (!shared) return (self as unknown as Worker).postMessage(message);
  if (port) port.postMessage(message);
  else waiting.push(message);
}

/** Listen to the page. */
export function fromPage(on: Listener): void {
  if (keeper) return;
  if (!shared) return self.addEventListener("message", ((e: MessageEvent) => portIn(e) || on(e)) as EventListener);
  listeners.push(on);
}

/** What to do before a SharedWorker closes at its frame's word: let the session go. */
export function beforeClose(on: () => void): void {
  onClose = on;
}
