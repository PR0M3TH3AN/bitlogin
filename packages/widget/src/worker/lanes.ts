/**
 * Which line of the worker's queue each action takes (serialQueue.ts `LaneQueue`), kept apart from the worker so the
 * order can be tested without one.
 */

/**
 * Each store's own line (docs/panel-speed-2026-11-23.md): its reads and writes run one at a time, in order, and
 * beside the other stores'. Each touches only its own records, in this browser and on relays, and reads the session
 * without changing it. Everything else runs alone, as every action did before: signing in and out, the lock and
 * switching accounts wait for every line, and hold every line until they are done.
 */
export const LANE: Record<string, string> = {
  ecashLoad: "ecash", ecashSetMints: "ecash", ecashRoll: "ecash", ecashKeepTrial: "ecash", ecashNoteLists: "ecash",
  // Written before a mint is asked, in this browser alone: never behind a read of relays.
  ecashBegun: "ecashBegun", ecashFunding: "ecashBegun",
  // The seed's outputs and this browser's lanes (docs/ecash-seed-counter.md): no relay, no wait behind a wallet read.
  ecashLaneGet: "seed", ecashDraw: "seed", ecashReserve: "seed", ecashForward: "seed", ecashBlinded: "seed", ecashUnblind: "seed", ecashTrialOutput: "seed", ecashRepin: "seed",
  driveLoad: "drive", driveSave: "drive", blossomServers: "drive", blossomSetServers: "drive", blossomAuth: "drive",
  receiptsLoad: "receipts", receiptsKeep: "receipts",
  paySettingsLoad: "paySettings", paySettingsSave: "paySettings",
  // Signing and the key's own sums (2026-12-08): a line of their own, so a world's sign request doesn't wait behind
  // a wallet, drive or receipts read of relays. They still wait for signing in and out, the lock and switching
  // accounts, which run alone, so nothing is signed with a key that is being put away.
  getPublicKey: "sign", signEvent: "sign", nip44Encrypt: "sign", nip44Decrypt: "sign", nip04Encrypt: "sign", nip04Decrypt: "sign",
  // Taken just before a signature, from this browser alone (keptCounts.ts).
  signerCount: "sign"
};

/**
 * Asked outside the queue (2026-12-08): they only read relays, and nothing after them waits. A sign-out used to wait
 * for them, about 3 s on slow relays (each relay question has a 4 s limit), with the press showing nothing.
 * `signOutTold` waits for a note already on its way after a sign-out: the next sign-in doesn't.
 * `loadProfile` keeps what it read only if the session is still the one that asked, and queues its one write (its
 * case in the worker).
 */
export const READS_OUTSIDE_QUEUE = new Set(["loadProfile", "profileContent", "ecashMints", "signOutTold"]);

/**
 * The line to the person's agents (agentsLine.ts): it waits on relays and computers, holds its own order, and is closed
 * whole when the session goes, after which it seals and sends nothing. A sign-out never waits for it.
 */
export const AGENTS_OUTSIDE_QUEUE = new Set(["agentsSessions", "agentsComment", "agentsComments", "agentsAllowed", "siteYesList", "siteYesSet"]);

/** A world's records on their way to BitRelay (worldSends.ts): in a line of their own, dropped when the session goes. */
export const SENDS_OUTSIDE_QUEUE = new Set(["relayPublish"]);

/**
 * A site's own worlds in the person's files (drive/ownFiles.ts): a save waits on relays and a file server for minutes,
 * and holds its own order. Nothing is signed for it once the session is gone, and a sign-out never waits for it.
 */
export const OWN_OUTSIDE_QUEUE = new Set(["ownAllowed", "ownPut", "ownWorlds", "ownVersions", "ownGet", "ownName", "ownRemove"]);

/**
 * Run outside the queue. NIP-46 calls touch none of the account/vault state the queue exists to order, and a signer
 * waiting minutes for a human's approval must not block every other worker call behind it (getSessionStatus, vault
 * requests, even logout). The peeks read the browser's own sealed copy and change nothing, and they are what is on
 * screen while the queue is busy asking relays (docs/panel-speed-2026-11-23.md).
 */
export function outsideQueue(action: string): boolean {
  return action.startsWith("nip46") || action === "ecashPeek" || action === "drivePeek" || action === "receiptsPeek" || AGENTS_OUTSIDE_QUEUE.has(action) || OWN_OUTSIDE_QUEUE.has(action) || SENDS_OUTSIDE_QUEUE.has(action) || READS_OUTSIDE_QUEUE.has(action);
}

/** The action's line, or null to run alone. */
export function laneFor(action: string): string | null {
  return LANE[action] ?? null;
}
