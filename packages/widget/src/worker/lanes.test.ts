import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { laneFor, outsideQueue } from "./lanes.js";
import { LaneQueue } from "./serialQueue.js";

/** A relay read that runs to its 4 s limit, as a slow relay makes every one of them. */
const SLOW_READ_MS = 4000;
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** From a world's sign request to its answer, with `slow` asking relays in the queue ahead of it. */
async function signAnswerMs(queue: LaneQueue, slow: string, signLane: string | null): Promise<number> {
  const started = Date.now();
  const read = queue.run(laneFor(slow), () => sleep(SLOW_READ_MS));
  let answeredAt = -1;
  const sign = queue.run(signLane, async () => void (answeredAt = Date.now()));
  await vi.advanceTimersByTimeAsync(SLOW_READ_MS);
  await Promise.all([read, sign]);
  return answeredAt - started;
}

describe("the worker's lanes (2026-12-08)", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("puts signing and the key's sums in a line of their own", () => {
    for (const action of ["getPublicKey", "signEvent", "nip44Encrypt", "nip44Decrypt", "nip04Encrypt", "nip04Decrypt"]) {
      expect(laneFor(action)).toBe("sign");
      expect(outsideQueue(action)).toBe(false);
    }
  });

  it("answers a sign request at once while a wallet, drive or receipts read of slow relays is in the queue", async () => {
    const timings: Record<string, { before: number; after: number }> = {};
    for (const slow of ["ecashLoad", "driveLoad", "receiptsLoad"]) {
      // Before: signing had no line and ran alone, after every line.
      const before = await signAnswerMs(new LaneQueue(), slow, null);
      const after = await signAnswerMs(new LaneQueue(), slow, laneFor("signEvent"));
      timings[slow] = { before, after };
      expect(before).toBe(SLOW_READ_MS);
      expect(after).toBe(0);
    }
    console.log(JSON.stringify({ signRequestToAnswerMs: timings }));
  });

  it("still signs nothing until a sign-out that came first is done, and nothing after one that came before it", async () => {
    const queue = new LaneQueue();
    const seen: string[] = [];
    const out = queue.run(laneFor("logout"), async () => (await sleep(100), seen.push("signed out")));
    const sign = queue.run(laneFor("signEvent"), async () => seen.push("signed"));
    await vi.advanceTimersByTimeAsync(100);
    await Promise.all([out, sign]);
    expect(seen).toEqual(["signed out", "signed"]);

    const signFirst = queue.run(laneFor("signEvent"), async () => (await sleep(100), seen.push("signed again")));
    const outAfter = queue.run(laneFor("logout"), async () => seen.push("signed out again"));
    await vi.advanceTimersByTimeAsync(100);
    await Promise.all([signFirst, outAfter]);
    expect(seen).toEqual(["signed out", "signed", "signed again", "signed out again"]);
  });

  it("signs in order, one at a time", async () => {
    const queue = new LaneQueue();
    const seen: number[] = [];
    const first = queue.run(laneFor("signEvent"), async () => (await sleep(50), seen.push(1)));
    const second = queue.run(laneFor("nip44Encrypt"), async () => seen.push(2));
    await vi.advanceTimersByTimeAsync(50);
    await Promise.all([first, second]);
    expect(seen).toEqual([1, 2]);
  });
});
