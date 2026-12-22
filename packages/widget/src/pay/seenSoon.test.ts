/** Slow relays never keep a person from "Finish this purchase?". On its own: Node's fetch sets timers of its own elsewhere. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LISTING_WAIT_MS, seenSoon } from "./collect.js";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("goes on without the listing where relays are slow, and leaves no timer behind", async () => {
  let said: unknown = "waiting";
  void seenSoon(new Promise(() => undefined)).then((event) => (said = event));
  await vi.advanceTimersByTimeAsync(LISTING_WAIT_MS - 1);
  expect(said).toBe("waiting");
  await vi.advanceTimersByTimeAsync(1);
  expect(said).toBeNull();
  expect(vi.getTimerCount()).toBe(0);
});

it("takes the listing where it is found in time, and none where the look failed", async () => {
  expect(await seenSoon(Promise.resolve("note"))).toBe("note");
  expect(await seenSoon(Promise.reject(new Error("no relay")))).toBeNull();
  expect(vi.getTimerCount()).toBe(0);
});
