import { describe, expect, it } from "vitest";
import { createHelloKeys } from "./helloKey.js";

describe("the one-time key a signer frame gives for a window's hello", () => {
  const counting = () => {
    let n = 0;
    return { begin: async () => `key${++n}`, made: () => n };
  };
  const windowA = {};
  const windowB = {};

  it("is the one key for every hello with one word, from one window", async () => {
    const c = counting();
    const keys = createHelloKeys(c.begin);
    expect(await keys.for("w1", windowA)).toBe("key1");
    expect(await keys.for("w1", windowA)).toBe("key1");
    expect(c.made()).toBe(1);
    // Another word, or another window: a key of its own.
    expect(await keys.for("w2", windowA)).toBe("key2");
    expect(await keys.for("w2", windowB)).toBe("key3");
  });

  it("is fresh at the next hello once the worker it lived in is gone, mid-hand-off (2026-12-14)", async () => {
    const c = counting();
    const keys = createHelloKeys(c.begin);
    expect(await keys.for("w1", windowA)).toBe("key1");
    // The frame's world said its set after the hello: the frame reloads what it holds, and its worker goes.
    keys.forget();
    // The same window's next hello, with the same word: a key that can be opened, not the one gone.
    expect(await keys.for("w1", windowA)).toBe("key2");
    expect(await keys.for("w1", windowA)).toBe("key2");
  });

  it("begins again at the next hello where a key couldn't be begun", async () => {
    let fail = true;
    const keys = createHelloKeys(async () => {
      if (fail) throw new Error("no worker");
      return "late";
    });
    await expect(keys.for("w1", windowA)).rejects.toThrow("no worker");
    fail = false;
    expect(await keys.for("w1", windowA)).toBe("late");
  });
});
