/**
 * The lock-keeper (docs/storage-access.md SA10, SA-D5): one SharedWorker on BitLogin's own storage that keeps the
 * lock's opened key while any BitLogin frame is open, and five minutes after the last, so a person with the lock on
 * types the PIN once and then crosses from world to world without it (the owner, 2026-12-09: "zero friction moving
 * from world to world").
 *
 * Each frame's own crypto worker stays its own, with its own session (step 1): nothing but the lock's key crosses.
 * The keeper is its own classic script, `bitlogin-lock-keeper.js` (keeperWorker.ts; until 12-16 it was `cryptoWorker.js`
 * itself, which BitBrowser never loaded as a SharedWorker), started under a fixed name; its port is handed from the frame
 * page to the frame's crypto worker at once, and only the workers speak to it.
 *
 * - It wipes the key: at "Lock now", a removal for wrong tries, or the lock turned off, in any frame (every frame's
 *   worker is told); when nothing anywhere has used a session for the lock's idle time (never a shorter idle lock than
 *   today's); and five minutes after the last frame stopped answering.
 * - It keeps nothing anywhere but in its memory. Closed by the browser, it is gone, and the PIN is asked again.
 *
 * The risk, as decided: a script running on BitLogin's own origin can ask the keeper for the key inside that window.
 * Such a script can already read the PIN as it is typed (the PIN is typed into BitLogin's own page and passed to the
 * worker), so the keeper adds timing only: a script that would get in at the next unlock gets in sooner.
 */

/**
 * The keeper's fixed name: the same on every call, with the same options, or Chromium refuses the connection. "-2"
 * since it became its own classic script (K1.2), so a page from before and a page after never meet under one name.
 */
export const LOCK_KEEPER_NAME = "bitlogin-lock-keeper-2";
/** The name the keeper had as `cryptoWorker.js` itself (until 12-16): a page from before may still start it so. */
export const LEGACY_KEEPER_NAME = "bitlogin-lock-keeper";
/** The keeper's own file, beside `cryptoWorker.js`; its name built at run time, as the worker's is (workerClient.ts). */
export const KEEPER_FILE = ["bitlogin-lock-keeper", ".js"].join("");
/** The frame page's word to its crypto worker that the keeper didn't load: no keeper, and nothing more sent to it. */
export const KEEPER_GONE = "bitlogin:lock-keeper-gone";
/** The lock's idle time, in seconds (lock.ts LOCK_LIMITS.idleSec): here, so the keeper's script needs nothing else. */
export const LOCK_IDLE_SEC = 15 * 60;
/** The frame page's word to its crypto worker, carrying the keeper's port. */
export const KEEPER_PORT = "bitlogin:lock-keeper-port";
/** Kept this long after the last frame stops answering. */
export const KEEP_AFTER_MS = 5 * 60_000;
/** A worker says it is still there this often; one silent for three of these is counted gone. */
export const PING_MS = 20_000;
const GONE_MS = 3 * PING_MS;
const KEY_BYTES = 32;

export type ClearedWhy = "locked" | "off";
export type ToKeeper = { t: "hold"; key: Uint8Array } | { t: "clear"; why: ClearedWhy } | { t: "used" } | { t: "ping" };
export type FromKeeper = { t: "key"; key: Uint8Array } | { t: "cleared"; why: ClearedWhy };

export interface KeeperPort {
  post(message: FromKeeper): void;
}

/** A key as the keeper takes one: 32 bytes, copied. Anything else is not a key. */
export function readKey(input: unknown): Uint8Array | null {
  return input instanceof Uint8Array && input.length === KEY_BYTES ? input.slice() : null;
}

export function readToKeeper(input: unknown): ToKeeper | null {
  if (!input || typeof input !== "object") return null;
  const m = input as Record<string, unknown>;
  if (m.t === "hold") {
    const key = readKey(m.key);
    return key ? { t: "hold", key } : null;
  }
  if (m.t === "clear") return m.why === "off" || m.why === "locked" ? { t: "clear", why: m.why } : null;
  if (m.t === "used" || m.t === "ping") return { t: m.t };
  return null;
}

export function readFromKeeper(input: unknown): FromKeeper | null {
  if (!input || typeof input !== "object") return null;
  const m = input as Record<string, unknown>;
  if (m.t === "key") {
    const key = readKey(m.key);
    return key ? { t: "key", key } : null;
  }
  if (m.t === "cleared") return m.why === "off" || m.why === "locked" ? { t: "cleared", why: m.why } : null;
  return null;
}

/** The keeper's state and rules, apart from the worker it runs in (lockKeeper.test.ts). */
export function createKeeper(now: () => number, idleMs: number) {
  let key: Uint8Array | null = null;
  let used = 0;
  /** When some frame last answered. */
  let seen = now();
  const ports = new Map<KeeperPort, number>();

  const wipe = () => {
    key?.fill(0);
    key = null;
  };
  const clear = (why: ClearedWhy, except?: KeeperPort) => {
    wipe();
    for (const port of ports.keys()) if (port !== except) port.post({ t: "cleared", why });
  };

  return {
    connect(port: KeeperPort): void {
      ports.set(port, now());
      seen = now();
      if (key) port.post({ t: "key", key: key.slice() });
    },
    message(port: KeeperPort, input: unknown): void {
      const m = readToKeeper(input);
      ports.set(port, now());
      seen = now();
      if (!m) return;
      if (m.t === "hold") {
        wipe();
        key = m.key;
        used = now();
        for (const other of ports.keys()) if (other !== port) other.post({ t: "key", key: key.slice() });
      } else if (m.t === "clear") {
        clear(m.why, port);
      } else if (m.t === "used") {
        used = now();
      }
    },
    /** Run every few seconds: frames gone silent are let go, and the key with them, or when nothing has used it. */
    sweep(): void {
      const at = now();
      for (const [port, last] of ports) if (at - last > GONE_MS) ports.delete(port);
      if (ports.size) seen = at;
      if (!key) return;
      if (at - used > idleMs || (!ports.size && at - seen > KEEP_AFTER_MS)) clear("locked");
    },
    holds: (): boolean => key !== null,
    frames: (): number => ports.size
  };
}

interface ConnectScope {
  addEventListener(type: "connect", on: (event: MessageEvent) => void): void;
}

/** Run the keeper in this SharedWorker. */
export function runKeeper(scope: ConnectScope, idleMs: number): void {
  const keeper = createKeeper(() => Date.now(), idleMs);
  scope.addEventListener("connect", (event: MessageEvent) => {
    const port = event.ports[0];
    if (!port) return;
    const as: KeeperPort = { post: (message) => port.postMessage(message) };
    port.addEventListener("message", (e: MessageEvent) => keeper.message(as, e.data));
    port.start();
    keeper.connect(as);
  });
  setInterval(() => keeper.sweep(), 5_000);
}
