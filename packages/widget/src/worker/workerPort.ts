/**
 * The crypto worker's one line to its page: `self`, for a dedicated worker; or, for a SharedWorker started from a
 * frame's storage-access handle (docs/storage-access.md, SA3 step 1), the port of the one frame that started it.
 *
 * Step 1 keeps one session per frame, as a dedicated worker does: the first connection is the worker's, and any later
 * one is closed at once, unanswered. A name no other frame uses makes that the rule anyway; this holds it here too, so
 * one frame's session can never answer another's.
 */

/** The frame a frame's client sends to let the session go and close (workerClient.ts CLOSE_WORKER). */
export const CLOSE_WORKER = "bitlogin:close-worker";

type Listener = (event: MessageEvent) => void;

interface SharedScope {
  addEventListener(type: "connect", on: (event: MessageEvent) => void): void;
  close(): void;
}

/** Whether this worker is a SharedWorker: it runs on BitLogin's own storage, started from a frame's handle. */
export const shared = typeof (globalThis as { SharedWorkerGlobalScope?: unknown }).SharedWorkerGlobalScope === "function" && self instanceof (globalThis as unknown as { SharedWorkerGlobalScope: new () => object }).SharedWorkerGlobalScope;

let port: MessagePort | null = null;
const listeners: Listener[] = [];
/** What is said before the frame has connected waits for it (nothing should be, but nothing is lost). */
const waiting: unknown[] = [];
let onClose: (() => void) | null = null;

if (shared) {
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
  if (!shared) return self.addEventListener("message", on as EventListener);
  listeners.push(on);
}

/** What to do before a SharedWorker closes at its frame's word: let the session go. */
export function beforeClose(on: () => void): void {
  onClose = on;
}
