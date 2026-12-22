/**
 * How often a site has had something signed, kept in the browser (docs/sign-in-window.md, "The count"). Taken here, one
 * at a time across every frame and tab of BitLogin's own storage, and written before anything is answered: a page
 * loaded again, or a second frame, finds the same count.
 *
 * Where the site's permission outlives the page, a count that can't be written refuses. Where the permission ends with
 * the page there is nothing for a reload to get round, so the count is this worker's memory and the site goes on.
 */
import { createSignGate } from "../embedded/policy.js";

export interface CountLimits {
  burst: number;
  perMs: number;
  hourly: number;
}
/** "unsaved": the browser couldn't write it, twice. */
export type CountAnswer = "ok" | "slow" | "unsaved";

export interface KeptCount {
  store: { get(key: string): Promise<string | null | undefined>; set(key: string, value: string): Promise<void> };
  memory: Map<string, number[]>;
  key: string;
  limits: CountLimits;
  /** The permission is there after the page is loaded again. */
  outlives: boolean;
  /** Written at all. False for a count too busy for it, or a site let sign for this visit only. */
  write: boolean;
  now: () => number;
  locks?: CountLocks | undefined;
}
/** `navigator.locks`, as far as it is used here. The browser gives a turn back when its frame closes or its worker stops. */
export interface CountLocks {
  request(name: string, options: { signal?: AbortSignal; ifAvailable?: boolean }, work: (lock: unknown) => Promise<unknown>): Promise<unknown>;
}
/** How long a turn is waited for. One not given by then (a frame stopped half way, still open) is gone on without. */
export const COUNT_TURN_MS = 2000;
const lockName = (key: string) => `bitlogin:count:${key}`;
const HOUR_MS = 3_600_000;

/** A time further ahead than this is a clock's that was wrong when it was written, and has been put right. */
const AHEAD_MS = 5000;

/** The times in a list that still count: of the last hour, and not ahead of the clock. */
const recent = (value: unknown, now: number): number[] =>
  Array.isArray(value) ? value.filter((t): t is number => typeof t === "number" && Number.isFinite(t) && now - t < HOUR_MS && t - now <= AHEAD_MS) : [];
/** Everything in either list, once: a time both hold is the same signature. */
const joined = (a: readonly number[], b: readonly number[]): number[] => {
  const left = [...a];
  const more = b.filter((t) => {
    const at = left.indexOf(t);
    if (at < 0) return true;
    left.splice(at, 1);
    return false;
  });
  return [...a, ...more].sort((x, y) => x - y);
};

export async function takeKeptCount(o: KeptCount): Promise<CountAnswer> {
  const take = async (): Promise<CountAnswer> => {
    const now = o.now();
    let already = recent(o.memory.get(o.key), now);
    if (o.write) {
      try {
        // Read each time: another frame of the site may have counted since. What this worker counted and the browser
        // couldn't write isn't forgotten either, while the page is open.
        already = joined(recent(JSON.parse((await o.store.get(o.key)) ?? "[]"), now), already);
      } catch {
        /* nothing readable: what this worker counted */
      }
    }
    const gate = createSignGate(o.limits, already);
    if (!gate.take(now)) return "slow";
    const counted = gate.times();
    if (o.write) {
      const put = () => o.store.set(o.key, JSON.stringify(counted)).then(() => true, () => false);
      if (!((await put()) || (await put())) && o.outlives) return "unsaved";
    }
    o.memory.set(o.key, counted);
    return "ok";
  };
  if (!o.write || !o.locks) return take();
  let begun = false;
  let answer: CountAnswer = "unsaved";
  try {
    await o.locks.request(lockName(o.key), { signal: AbortSignal.timeout(COUNT_TURN_MS) }, async () => {
      begun = true;
      return (answer = await take());
    });
    return answer;
  } catch {
    // No locks for this frame (its storage is closed to it), or no turn in time: counted without.
    return begun ? answer : take();
  }
}

/**
 * Lists with nothing in the last hour count for nothing, and say only that a site was once used: deleted (2026-12-22).
 * One being taken just now is left for the next time.
 */
export async function sweepCounts(o: { store: { keys(prefix: string): Promise<string[]>; get(key: string): Promise<string | null | undefined>; delete(key: string): Promise<void> }; prefix: string; memory: Map<string, number[]>; now: () => number; locks?: CountLocks | undefined }): Promise<void> {
  const over = (list: unknown) => recent(list, o.now()).length === 0;
  for (const [key, list] of o.memory) if (over(list)) o.memory.delete(key);
  for (const key of await o.store.keys(o.prefix).catch(() => [])) {
    const look = async () => {
      let list: unknown = [];
      try {
        list = JSON.parse((await o.store.get(key)) ?? "[]");
      } catch {
        /* not a list: nothing to keep */
      }
      if (over(list)) await o.store.delete(key);
    };
    await (o.locks ? o.locks.request(lockName(key), { ifAvailable: true }, async (lock) => (lock ? look() : undefined)) : look()).catch(() => undefined);
  }
}
