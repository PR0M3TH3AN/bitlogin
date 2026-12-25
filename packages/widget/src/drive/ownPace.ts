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
/** Each server counts by itself; `last` is the one a file went to last. */
interface Day {
  day: number;
  last: string;
  servers: Record<string, OwnToday>;
}
const DAY_MS = 86_400_000;
const TURN_MS = 2000;

const readDay = (raw: unknown, day: number): Day | null => {
  const d = raw as Partial<Day> | null;
  if (!d || typeof d !== "object" || d.day !== day || typeof d.last !== "string" || !d.servers || typeof d.servers !== "object") return null;
  const whole = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
  return { day, last: d.last, servers: Object.fromEntries(Object.entries(d.servers).filter(([, n]) => whole(n?.used) && whole(n?.of)).slice(0, 20).map(([server, n]) => [server, { used: n.used, of: n.of }])) };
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
    if (!found || !mine) return found ?? mine;
    const servers = { ...found.servers };
    for (const [server, n] of Object.entries(mine.servers)) servers[server] = { used: Math.max(n.used, servers[server]?.used ?? 0), of: servers[server]?.of ?? n.of };
    return { ...found, servers };
  };
  const count = async (server: string, says?: { used: number; of: number }): Promise<OwnWait | null> => {
    const was = await kept();
    const of = says ? Math.floor(says.of * OWN_PACE.share) : server === SUGGESTED_SERVER ? OWN_PACE.unsaid.bitrelay : OWN_PACE.unsaid.other;
    const used = was?.servers[server]?.used ?? 0;
    if (used >= of) return { why: "too-many-today", after: Math.max(1, Math.ceil(((day() + 1) * DAY_MS - o.now()) / 1000)) };
    if ((await takeKeptCount({ store: o.store, memory, key: `${o.key}:minute`, limits: OWN_PACE.minute, outlives: false, write: true, now: o.now, locks: undefined })) !== "ok") return { why: "slow", after: 60 };
    here = { day: day(), last: server, servers: { ...was?.servers, [server]: { used: used + 1, of } } };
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
        const had = was?.servers[server];
        if (!was || !had?.used) return;
        here = { ...was, servers: { ...was.servers, [server]: { ...had, used: had.used - 1 } } };
        await o.store.set(o.key, JSON.stringify(here)).catch(() => {});
      }),
    async today() {
      const now = await kept();
      return now?.servers[now.last];
    }
  };
}
