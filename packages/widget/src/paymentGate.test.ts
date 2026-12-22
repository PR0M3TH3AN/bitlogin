import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { afterPayments, leavingWaits, paymentBegins, paymentGoing } from "./paymentGate.js";

/** The browser's locks as its standard describes them: one queue for each name, and a waiting request blocks those behind it. */
function standInLocks() {
  type Mode = "shared" | "exclusive";
  type Wait = { mode: Mode; go: () => void };
  const held = new Map<string, Mode[]>();
  const queue = new Map<string, Wait[]>();
  const free = (name: string, mode: Mode) => {
    const now = held.get(name) ?? [];
    return now.length === 0 || (mode === "shared" && now.every((m) => m === "shared"));
  };
  const next = (name: string) => {
    const waiting = queue.get(name) ?? [];
    while (waiting.length && free(name, waiting[0]!.mode)) waiting.shift()!.go();
  };
  return {
    query: async () => ({ held: [...held].flatMap(([name, modes]) => modes.map((mode) => ({ name, mode }))), pending: [...queue].flatMap(([name, waits]) => waits.map(({ mode }) => ({ name, mode }))) }),
    request(name: string, options: { mode: Mode; ifAvailable?: boolean; signal?: AbortSignal }, work: (lock: object | null) => unknown) {
      return new Promise((resolve, reject) => {
        const go = () => {
          held.set(name, [...(held.get(name) ?? []), options.mode]);
          Promise.resolve()
            .then(() => work({ name }))
            .then(resolve, reject)
            .finally(() => {
              const now = held.get(name)!;
              now.splice(now.indexOf(options.mode), 1);
              next(name);
            });
        };
        const waiting = queue.get(name) ?? queue.set(name, []).get(name)!;
        if (waiting.length === 0 && free(name, options.mode)) return go();
        if (options.ifAvailable) return void Promise.resolve(work(null)).then(resolve, reject);
        const one = { mode: options.mode, go };
        waiting.push(one);
        options.signal?.addEventListener("abort", () => {
          const at = waiting.indexOf(one);
          if (at < 0) return;
          waiting.splice(at, 1);
          reject(options.signal!.reason);
          next(name);
        });
      });
    }
  };
}

describe("signing out during a payment", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("navigator", { locks: standInLocks() });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("says a sign-out is waiting while it is, to a page that still has its hold", async () => {
    expect(await leavingWaits()).toBe(false);
    const over = (await paymentBegins())!;
    expect(await leavingWaits(), "another payment is no sign-out").toBe(false);
    const out = afterPayments(async () => "out");
    await vi.advanceTimersByTimeAsync(0);
    expect(await leavingWaits()).toBe(true);
    over();
    expect(await out).toBe("out");
    expect(await leavingWaits()).toBe(false);
    vi.stubGlobal("navigator", {});
    expect(await leavingWaits(), "a browser without these locks pays as before").toBe(false);
  });

  it("signs out at once, with nothing said or saved, where nothing is being paid", async () => {
    const [waiting, save] = [vi.fn(), vi.fn(async () => {})];
    expect(await afterPayments(async () => "out", { waiting, save })).toBe("out");
    expect(waiting).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it("waits for every payment, lets none begin meanwhile, saves what is left, and then signs out", async () => {
    const [one, two] = [await paymentBegins(), await paymentBegins()];
    const said: string[] = [];
    const out = afterPayments(async () => void said.push("out"), { waiting: () => said.push("waiting"), save: async () => void said.push("saved") });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(said).toEqual(["waiting"]);
    expect(await paymentBegins()).toBeNull();
    one!();
    await vi.advanceTimersByTimeAsync(1000);
    expect(said).toEqual(["waiting"]);
    two!();
    await out;
    expect(said).toEqual(["waiting", "saved", "out"]);
    expect(await paymentBegins()).toBeTypeOf("function");
  });

  it("waits 90 seconds at most, still saves, and signs out once", async () => {
    await paymentBegins();
    const signOut = vi.fn(async () => "out");
    const save = vi.fn(async () => {});
    const out = afterPayments(signOut, { save });
    await vi.advanceTimersByTimeAsync(89_900);
    expect(signOut).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(await out).toBe("out");
    expect(save).toHaveBeenCalledTimes(1);
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it("isn't held up by relays that never answer, nor by a save that fails", async () => {
    for (const save of [() => new Promise<never>(() => {}), () => Promise.reject(new Error("no relay"))]) {
      const over = await paymentBegins();
      const signOut = vi.fn(async () => "out");
      const out = afterPayments(signOut, { save });
      over!();
      await vi.advanceTimersByTimeAsync(10_100);
      expect(await out).toBe("out");
      expect(signOut).toHaveBeenCalledTimes(1);
    }
  });

  it("passes on a sign-out's own failure, never trying it twice", async () => {
    const fails = vi.fn(async () => Promise.reject(new Error("couldn't")));
    await expect(afterPayments(fails)).rejects.toThrow("couldn't");
    const over = await paymentBegins();
    const out = expect(afterPayments(fails)).rejects.toThrow("couldn't");
    over!();
    await vi.advanceTimersByTimeAsync(100);
    await out;
    expect(fails).toHaveBeenCalledTimes(2);
  });

  it("knows whether a payment is going, and a sign-out is not one", async () => {
    expect(await paymentGoing()).toBe(false);
    const over = await paymentBegins();
    expect(await paymentGoing()).toBe(true);
    over!();
    await vi.advanceTimersByTimeAsync(1);
    let during: boolean | null = null;
    await afterPayments(async () => void (during = await paymentGoing()));
    expect(during).toBe(false);
  });

  it("pays and signs out as before in a browser without these locks", async () => {
    vi.stubGlobal("navigator", {});
    expect(await paymentBegins()).toBeTypeOf("function");
    expect(await paymentGoing()).toBe(false);
    expect(await afterPayments(async () => "out")).toBe("out");
  });
});
