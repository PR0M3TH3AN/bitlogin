/**
 * How long this device takes for BitLogin's two slow hashes (the /speed/ page, 2026-12-08): the one a password sign-in
 * runs (and the lock's PIN), at the cost accounts are made with, and the one headset pairing runs on a code, at its own
 * cost. In a worker, as BitLogin runs them, so the page stays drawn while they run.
 *
 * On random bytes made here: no password, no code, nothing of anyone's. Nothing is sent anywhere, and nothing is kept.
 * Asked `{ t: "run", rounds }`, it answers `{ t: "result", which, ms }` after each hash, then `{ t: "done" }`.
 */
import { deriveArgon2id, deriveArgon2idAt } from "@bitlogin/core/crypto";
import { PAIR_COST } from "./embedded/pair.js";

const random = (n: number): Uint8Array => crypto.getRandomValues(new Uint8Array(n));

/** The two hashes, by the names the page shows. Each on fresh random input, as a real one would be. */
const HASHES = {
  signIn: () => deriveArgon2id(random(32), random(16)),
  pairing: () => deriveArgon2idAt(random(5), random(32), PAIR_COST)
} as const;

self.addEventListener("message", async (event: MessageEvent) => {
  const asked = event.data as { t?: unknown; rounds?: unknown } | null;
  if (!asked || asked.t !== "run") return;
  const rounds = typeof asked.rounds === "number" && Number.isInteger(asked.rounds) && asked.rounds >= 1 && asked.rounds <= 5 ? asked.rounds : 3;
  try {
    for (let round = 0; round < rounds; round++) {
      for (const which of Object.keys(HASHES) as (keyof typeof HASHES)[]) {
        const start = performance.now();
        await HASHES[which]();
        self.postMessage({ t: "result", which, ms: Math.round(performance.now() - start) });
      }
    }
    self.postMessage({ t: "done" });
  } catch (error) {
    // Its kind only: a device short of memory says so as a RangeError, which is worth knowing.
    self.postMessage({ t: "failed", why: error instanceof Error && /^[A-Za-z]{1,40}$/u.test(error.name) ? error.name : "Error" });
  }
});
