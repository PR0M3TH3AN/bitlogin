/**
 * A frame's crypto worker's side of the lock-keeper (lockKeeper.ts). It is given the keeper's port by its own frame
 * page, once; what the keeper offers is held here until the worker needs the lock's key, and a clearing anywhere
 * reaches the worker at once.
 */
import { PING_MS, readFromKeeper, type ClearedWhy, type ToKeeper } from "./lockKeeper.js";

let port: MessagePort | null = null;
let offered: Uint8Array | null = null;
let onCleared: ((why: ClearedWhy) => void) | null = null;
let usedSent = 0;
let pinging: ReturnType<typeof setInterval> | null = null;

const say = (message: ToKeeper) => port?.postMessage(message);
const wipe = () => {
  offered?.fill(0);
  offered = null;
};

/** The keeper's port, from this worker's own frame page. Only the first is taken. */
export function takeKeeperPort(given: MessagePort): void {
  if (port) return given.close();
  port = given;
  port.addEventListener("message", (event: MessageEvent) => {
    const m = readFromKeeper(event.data);
    if (!m) return;
    if (m.t === "key") {
      wipe();
      offered = m.key;
      return;
    }
    wipe();
    onCleared?.(m.why);
  });
  port.start();
  say({ t: "ping" });
  pinging = setInterval(() => say({ t: "ping" }), PING_MS);
}

/** The keeper never loaded (its page heard its error): no keeper, no pings, and this frame keeps its own lock. */
export function dropKeeper(): void {
  if (pinging !== null) clearInterval(pinging);
  pinging = null;
  port?.close();
  port = null;
  wipe();
}

/** Whether this worker has a keeper to speak to. */
export const hasKeeper = (): boolean => port !== null;

/** A copy of the key the keeper holds, or null. */
export const keeperOffers = (): Uint8Array | null => (offered ? offered.slice() : null);

/** Whether the keeper holds the key: then it keeps the idle rule, across every world. */
export const keeperHolds = (): boolean => offered !== null;

/** The lock was just opened, or turned on, here: the keeper holds the key for every frame. */
export function keeperHold(key: Uint8Array): void {
  if (!port) return;
  wipe();
  offered = key.slice();
  say({ t: "hold", key: key.slice() });
}

/** Locked, removed or turned off here: the keeper lets the key go, and every other frame's worker is told. */
export function keeperClear(why: ClearedWhy): void {
  wipe();
  say({ t: "clear", why });
}

/** A session was used here: the idle rule counts from now, in every world. At most every ten seconds. */
export function keeperUsed(): void {
  const at = Date.now();
  if (!port || at - usedSent < 10_000) return;
  usedSent = at;
  say({ t: "used" });
}

/** What to do when the keeper clears the key on another frame's word. */
export function whenKeeperClears(on: (why: ClearedWhy) => void): void {
  onCleared = on;
}
