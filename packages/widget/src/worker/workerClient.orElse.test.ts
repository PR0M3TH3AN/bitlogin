import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { orElse, STARTED_PROBE, type Channel } from "./workerClient.js";

/** A stand-in channel: it keeps what was posted, and fails or answers only when told to. */
function fake() {
  const posted: unknown[] = [];
  let on: ((event: MessageEvent) => void) | null = null;
  let failure: (() => void) | null = null;
  let ended = false;
  const channel: Channel = {
    post: (message) => posted.push(message),
    listen: (listener) => (on = listener),
    failed: (f) => (failure = f),
    end: () => (ended = true)
  };
  return { channel, posted, fail: () => failure?.(), answer: (data: unknown) => on?.({ data } as MessageEvent), ended: () => ended };
}

describe("a worker on the handle, or a dedicated one if it never starts", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("only sends the probe to a silent worker, then delivers each call once to the fallback", () => {
    const first = fake();
    const second = fake();
    const settled = vi.fn();
    const heard = vi.fn();
    const failed = vi.fn();
    const channel = orElse(first.channel, () => second.channel, settled);
    channel.listen(heard);
    channel.failed(failed, failed);
    channel.post("one");
    first.answer({ notify: "locked" });
    channel.post("two");
    vi.advanceTimersByTime(7999);
    expect(first.posted).toEqual([STARTED_PROBE]);
    expect(second.posted).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(first.ended()).toBe(true);
    first.answer({ id: STARTED_PROBE.id, ok: false });
    first.fail();
    expect(settled.mock.calls).toEqual([[false]]);
    expect(failed).not.toHaveBeenCalled();
    expect(heard).not.toHaveBeenCalled();
    channel.post("three");
    expect(second.posted).toEqual(["one", "two", "three"]);
    second.answer("ok");
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it("flushes queued calls on the probe reply and cancels the deadline", () => {
    const first = fake();
    const fallback = vi.fn(() => fake().channel);
    const settled = vi.fn();
    const channel = orElse(first.channel, fallback, settled);
    channel.post("one");
    channel.post("two");
    expect(first.posted).toEqual([STARTED_PROBE]);
    first.answer({ id: STARTED_PROBE.id, ok: false });
    vi.runAllTimers();
    expect(first.posted).toEqual([STARTED_PROBE, "one", "two"]);
    expect(settled.mock.calls).toEqual([[true]]);
    expect(fallback).not.toHaveBeenCalled();
  });

  it("does not start a worker or replay calls after the frame closes", () => {
    const first = fake();
    const fallback = vi.fn(() => fake().channel);
    const settled = vi.fn();
    const channel = orElse(first.channel, fallback, settled);
    channel.post("pending");
    channel.end();
    first.fail();
    first.answer({ id: STARTED_PROBE.id });
    vi.runAllTimers();
    expect(first.ended()).toBe(true);
    expect(first.posted).toEqual([STARTED_PROBE]);
    expect(settled.mock.calls).toEqual([[false]]);
    expect(fallback).not.toHaveBeenCalled();
  });

  it("reports failure if the dedicated worker cannot start", () => {
    const first = fake();
    const failed = vi.fn();
    const channel = orElse(first.channel, () => { throw new Error("unavailable"); }, () => {});
    channel.failed(failed, vi.fn());
    channel.post("pending");
    first.fail();
    vi.runAllTimers();
    expect(failed).toHaveBeenCalledTimes(1);
    expect(first.posted).toEqual([STARTED_PROBE]);
    expect(first.ended()).toBe(true);
  });

  it("asks the first worker at once whether it started", () => {
    const first = fake();
    orElse(first.channel, () => fake().channel, () => {});
    expect(first.posted).toEqual([STARTED_PROBE]);
  });

  it("goes on with a dedicated worker, and posts there everything kept, when the first fails before answering", () => {
    const first = fake();
    const second = fake();
    const kept: boolean[] = [];
    const heard: unknown[] = [];
    const channel = orElse(first.channel, () => second.channel, (k) => kept.push(k));
    channel.listen((event) => heard.push(event.data));
    channel.post({ id: "1", action: "a" });
    channel.post({ id: "2", action: "b" });
    first.fail();
    expect(first.ended()).toBe(true);
    expect(kept).toEqual([false]);
    expect(second.posted).toEqual([{ id: "1", action: "a" }, { id: "2", action: "b" }]);
    channel.post({ id: "3", action: "c" });
    expect(second.posted).toHaveLength(3);
    second.answer({ id: "1", ok: true });
    expect(heard).toEqual([{ id: "1", ok: true }]);
    first.answer({ id: "late" });
    expect(heard).toHaveLength(1);
  });

  it("keeps a worker that has answered, and fails the calls if it stops later, as before", () => {
    const first = fake();
    let made = 0;
    const kept: boolean[] = [];
    let failed = 0;
    const channel = orElse(first.channel, () => (made++, fake().channel), (k) => kept.push(k));
    channel.listen(() => {});
    channel.failed(() => failed++, () => {});
    first.answer({ id: STARTED_PROBE.id, ok: false });
    expect(kept).toEqual([true]);
    first.fail();
    expect(made).toBe(0);
    expect(failed).toBe(1);
    expect(first.ended()).toBe(false);
  });
});
