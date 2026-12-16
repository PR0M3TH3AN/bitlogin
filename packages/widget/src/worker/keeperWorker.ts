/**
 * The lock-keeper's own script (docs/backlog/phone-sign-in-reliable.md K1.2): `bitlogin-lock-keeper.js`, built as a
 * classic script with no imports (vite.keeper.config.ts), and nothing but the keeper (lockKeeper.ts).
 *
 * Until 12-16 the keeper was `cryptoWorker.js` itself, started as a module SharedWorker. BitBrowser (Wolvic's
 * Chromium) never loaded it ("Failed to fetch a worker script."), so with the lock on the PIN was asked in each world.
 * A classic script with no imports is the plainest SharedWorker there is: no module loading, no chunks to fetch.
 */
import { LOCK_IDLE_SEC, runKeeper } from "./lockKeeper.js";

runKeeper(self as unknown as Parameters<typeof runKeeper>[0], LOCK_IDLE_SEC * 1000);
