import { describe, expect, it } from "vitest";
import { COUNT_TURN_MS, sweepCounts, takeKeptCount, type CountLocks, type KeptCount } from "./keptCounts.js";

const LIMITS = { burst: 3, perMs: 60_000, hourly: 5 };
/** One browser's storage; `o` makes one page's worker on it, with its own memory, as each load or frame has. */
const browser = () => {
  const held = new Map<string, string>();
  let failing = 0;
  let slowMs = 0;
  let line: Promise<unknown> = Promise.resolve();
  const store = {
    get: async (key: string) => held.get(key) ?? null,
    set: async (key: string, value: string) => {
      if (slowMs) await new Promise((done) => setTimeout(done, slowMs));
      if (failing > 0) {
        failing--;
        throw new Error("QuotaExceededError");
      }
      held.set(key, value);
    }
  };
  const locks: CountLocks = {
    request: (_name, _options, work) => {
      const mine = line.then(() => work({}));
      line = mine.catch(() => {});
      return mine;
    }
  };
  const page = (more: Partial<KeptCount> = {}) => {
    const memory = new Map<string, number[]>();
    return (at: number) => takeKeptCount({ store, memory, key: "note:https://w.example", limits: LIMITS, outlives: true, write: true, locks, now: () => at, ...more });
  };
  return { page, held, fail: (times: number) => (failing = times), slow: (ms: number) => (slowMs = ms) };
};

describe("how often a site has had something signed, kept (keptCounts.ts)", () => {
  it("is written before it is answered, so a page loaded again at once finds it", async () => {
    const b = browser();
    b.slow(50);
    expect(await b.page()(0)).toBe("ok");
    expect(JSON.parse(b.held.get("note:https://w.example")!)).toEqual([0]);
    expect(await b.page()(1)).toBe("ok");
    expect(await b.page()(2)).toBe("ok");
    expect(await b.page()(3)).toBe("slow");
    // A minute on there is room again, up to the hour's.
    expect(await b.page()(60_001)).toBe("ok");
    expect(await b.page()(120_002)).toBe("ok");
    expect(await b.page()(180_003)).toBe("slow");
    expect(await b.page()(3_600_001)).toBe("ok");
  });

  it("is one count for frames open together", async () => {
    const b = browser();
    b.slow(5);
    const frames = Array.from({ length: 6 }, () => b.page());
    const said = await Promise.all(frames.map((take) => take(10)));
    expect(said.filter((s) => s === "ok")).toHaveLength(3);
    expect(said.filter((s) => s === "slow")).toHaveLength(3);
  });

  it("is one count for frames left open for hours, each with old times of its own", async () => {
    const b = browser();
    const roomy = { burst: 3, perMs: 60_000, hourly: 20 };
    const frames = Array.from({ length: 5 }, () => b.page({ limits: roomy }));
    for (const [n, take] of frames.entries()) for (let i = 0; i < 3; i++) expect(await take(n * 60_000 + i)).toBe("ok");
    const said: string[] = [];
    const later = 2 * 3_600_000;
    for (const take of [...frames].reverse()) for (let i = 0; i < 3; i++) said.push(await take(later + said.length));
    expect(said.filter((s) => s === "ok")).toHaveLength(3);
    expect(JSON.parse(b.held.get("note:https://w.example")!)).toEqual([later, later + 1, later + 2]);
  });

  it("keeps what one frame counted and couldn't write, beside what another wrote since", async () => {
    const b = browser();
    const one = b.page({ outlives: false });
    const other = b.page();
    b.fail(2);
    expect(await one(0)).toBe("ok");
    expect([await other(1), await other(2)]).toEqual(["ok", "ok"]);
    expect(await one(3)).toBe("slow");
    // Two frames in the same millisecond are two.
    const same = browser();
    expect([await same.page()(5), await same.page()(5), await same.page()(5), await same.page()(5)]).toEqual(["ok", "ok", "ok", "slow"]);
  });

  it("isn't held up by times written while the clock was ahead", async () => {
    const b = browser();
    const take = b.page();
    const day = 24 * 3_600_000;
    for (let i = 0; i < 3; i++) expect(await take(day + i)).toBe("ok");
    expect(await take(day + 3)).toBe("slow");
    // Put right: from here on as ever, in this frame and in a new one.
    expect([await take(10), await b.page()(11), await take(12), await b.page()(13)]).toEqual(["ok", "ok", "ok", "slow"]);
    // A moment ahead, as clocks are put right by all day, still counts.
    const c = browser();
    for (let i = 0; i < 3; i++) await c.page()(4000 + i);
    expect(await c.page()(0)).toBe("slow");
  });

  it("refuses where it can't be written and the permission outlives the page: tried twice, and not counted", async () => {
    const b = browser();
    const take = b.page();
    b.fail(1);
    expect(await take(0)).toBe("ok");
    b.fail(2);
    expect(await take(1)).toBe("unsaved");
    expect(await take(2)).toBe("ok");
    expect(JSON.parse(b.held.get("note:https://w.example")!)).toEqual([0, 2]);
  });

  it("goes on in memory where the permission ends with the page, and still counts", async () => {
    const b = browser();
    const take = b.page({ outlives: false });
    b.fail(100);
    expect([await take(0), await take(1), await take(2), await take(3)]).toEqual(["ok", "ok", "ok", "slow"]);
    const visit = browser();
    const once = visit.page({ outlives: false, write: false });
    expect([await once(0), await once(1), await once(2), await once(3)]).toEqual(["ok", "ok", "ok", "slow"]);
    expect(visit.held.size).toBe(0);
  });

  it("counts without locks, or where asking for one is refused; and never twice for one ask", async () => {
    const b = browser();
    const refused = b.page({ locks: { request: () => Promise.reject(new Error("SecurityError")) } });
    expect(await refused(0)).toBe("ok");
    expect(await b.page({ locks: undefined })(1)).toBe("ok");
    const lateError = b.page({ locks: { request: async (_n, _o, work) => (await work({}), Promise.reject(new Error("gone"))) } });
    expect(await lateError(2)).toBe("ok");
    expect(JSON.parse(b.held.get("note:https://w.example")!)).toEqual([0, 1, 2]);
  });

  it("goes on without a turn that never comes", async () => {
    const b = browser();
    const never: CountLocks = { request: (_n, options) => new Promise((_done, no) => options.signal!.addEventListener("abort", () => no(options.signal!.reason))) };
    const at = Date.now();
    expect(await b.page({ locks: never })(0)).toBe("ok");
    expect(Date.now() - at).toBeLessThan(COUNT_TURN_MS + 2000);
    expect(b.held.size).toBe(1);
  });

  it("lets go of a list with nothing in the last hour, and no other; one being taken is left", async () => {
    const held = new Map([["c:old", "[0,5]"], ["c:new", "[0,3600000]"], ["c:odd", "nonsense"], ["c:busy", "[0]"], ["c:ahead", "[90000000]"], ["other:old", "[0]"]]);
    const store = { keys: async (p: string) => [...held.keys()].filter((k) => k.startsWith(p)), get: async (k: string) => held.get(k), delete: async (k: string) => void held.delete(k) };
    const locks: CountLocks = { request: async (name, _o, work) => work(name.endsWith("c:busy") ? null : {}) };
    const memory = new Map([["c:old", [0]], ["c:new", [3_600_000]]]);
    await sweepCounts({ store, prefix: "c:", memory, now: () => 3_600_006, locks });
    expect([...held.keys()]).toEqual(["c:new", "c:busy", "other:old"]);
    expect([...memory.keys()]).toEqual(["c:new"]);
  });

  it("reads what is kept with care", async () => {
    const b = browser();
    b.held.set("note:https://w.example", '{"not":"a list"}');
    expect(await b.page()(0)).toBe("ok");
    b.held.set("note:https://w.example", '["x",null,0,1,2]');
    expect(await b.page()(3)).toBe("slow");
  });
});
