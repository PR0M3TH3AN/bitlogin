/**
 * How often one site may have a file of its own sent (docs/own-files.md). A file server takes so many a day from one
 * account, whoever sends them: a site gets a share, so that the person's own uploads and other apps still go through.
 * Kept in this browser, so that a page loaded again, or a second tab, finds the same count.
 */
import { takeKeptCount, type CountLocks } from "../worker/keptCounts.js";
import { SUGGESTED_SERVER } from "./tree.js";

export const OWN_PACE = {
  minute: { burst: 10, perMs: 60_000, hourly: 300 },
  /** Of what the server takes from the account in a day. */
  share: 0.6,
  /** Where a server doesn't say: BitRelay's share for an account that hasn't claimed its allowance, and for any other. */
  unsaid: { bitrelay: 12, other: 60 }
} as const;

/** This site's files today, by UTC as the server counts, and how many it may send. */
export interface OwnToday {
  used: number;
  of: number;
}
export type OwnWait = { why: "slow" | "too-many-today"; after: number };
export interface OwnPace {
  /** Counts one more file for this server, or says why not now. `says`: what the server said of its own day. */
  take(server: string, says?: { used: number; of: number }): Promise<OwnWait | null>;
  /** The last one counted for this server didn't go after all: the server took nothing of it, so the day doesn't lose it. */
  back(server: string): Promise<void>;
  today(): Promise<OwnToday | undefined>;
}
interface Day extends OwnToday {
  day: number;
  server: string;
}
const DAY_MS = 86_400_000;
const TURN_MS = 2000;

const readDay = (raw: unknown, day: number): Day | null => {
  const d = raw as Partial<Day> | null;
  const whole = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
  return d && typeof d === "object" && d.day === day && whole(d.used) && whole(d.of) && typeof d.server === "string" ? { day, used: d.used, of: d.of, server: d.server } : null;
};

export function createOwnPace(o: {
  store: { get(key: string): Promise<string | null | undefined>; set(key: string, value: string): Promise<void> };
  /** Of this account and this site. */
  key: string;
  now(): number;
  locks?: CountLocks | undefined;
}): OwnPace {
  const memory = new Map<string, number[]>();
  /** What this page counted and the browser couldn't write. */
  let here: Day | null = null;
  const day = (): number => Math.floor(o.now() / DAY_MS);
  const kept = async (): Promise<Day | null> => {
    let found: Day | null = null;
    try {
      found = readDay(JSON.parse((await o.store.get(o.key)) ?? "null"), day());
    } catch {
      /* nothing readable: what was counted here */
    }
    const mine = here?.day === day() ? here : null;
    return found && mine && found.server === mine.server ? { ...found, used: Math.max(found.used, mine.used) } : (found ?? mine);
  };
  const count = async (server: string, says?: { used: number; of: number }): Promise<OwnWait | null> => {
    const was = await kept();
    const of = says ? Math.floor(says.of * OWN_PACE.share) : server === SUGGESTED_SERVER ? OWN_PACE.unsaid.bitrelay : OWN_PACE.unsaid.other;
    // Another server counts by itself.
    const used = was?.server === server ? was.used : 0;
    if (used >= of) return { why: "too-many-today", after: Math.max(1, Math.ceil(((day() + 1) * DAY_MS - o.now()) / 1000)) };
    if ((await takeKeptCount({ store: o.store, memory, key: `${o.key}:minute`, limits: OWN_PACE.minute, outlives: false, write: true, now: o.now, locks: undefined })) !== "ok") return { why: "slow", after: 60 };
    here = { day: day(), used: used + 1, of, server };
    await o.store.set(o.key, JSON.stringify(here)).catch(() => {});
    return null;
  };
  /** One at a time across the frames of this browser. A turn not given in time is gone on without. */
  const inTurn = async <T>(work: () => Promise<T>): Promise<T> => {
    if (!o.locks) return work();
    let begun = false;
    let answer!: T;
    try {
      await o.locks.request(`bitlogin:count:${o.key}`, { signal: AbortSignal.timeout(TURN_MS) }, async () => {
        begun = true;
        answer = await work();
      });
      return answer;
    } catch (err) {
      if (begun) throw err;
      return work();
    }
  };
  return {
    take: (server, says) => inTurn(() => count(server, says)),
    back: (server) =>
      inTurn(async () => {
        const was = await kept();
        if (was?.server !== server || was.used === 0) return;
        here = { ...was, used: was.used - 1 };
        await o.store.set(o.key, JSON.stringify(here)).catch(() => {});
      }),
    async today() {
      const now = await kept();
      return now ? { used: now.used, of: now.of } : undefined;
    }
  };
}
