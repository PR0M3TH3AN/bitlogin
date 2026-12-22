/** Multi-relay coordination: quorum reads and best-effort broadcast publishing (§16.1, §16.2, §17.3, §19.3). */
import { RelayConnection, RelayRefusedError, type NostrFilter, type PublishResult } from "./relay.js";
import type { NostrEvent } from "./event.js";
import { UNCOUNTED_VAULT_RELAYS } from "./bootstrap.js";

export interface RelayQueryOutcome {
  relayUrl: string;
  events: NostrEvent[];
  responded: boolean;
  error?: string;
}

export interface QuorumQueryResult {
  outcomes: RelayQueryOutcome[];
  /** True when at least ceil(N/2) of the N configured relays responded (§16.2 step 1). */
  quorumMet: boolean;
  respondedCount: number;
  totalCount: number;
}

export interface RelayPublishOutcome {
  relayUrl: string;
  result: PublishResult;
}

export interface RelayPoolOptions {
  authPrivateKey?: Uint8Array;
  connectTimeoutMs?: number;
  /**
   * Ask or send to this many relays at a time, letting go of each connection when it has answered, and try once more,
   * a moment later, a relay that refused the connection. For a careful look at every relay, where nobody waits on the
   * first answers: a refusal may be of one connection too many, by the browser or the relay, and says nothing of what
   * the relay holds. Not for kept connections.
   */
  atOnce?: number;
  /**
   * Connections kept by the caller, open between pools (the worker's: docs/panel-speed-2026-11-23.md). `closeAll`
   * then leaves them open: they are the caller's to close.
   */
  connectionFor?: (url: string) => RelayConnection;
  /**
   * Relays that failed a moment ago: asked nothing, and sent records without being waited for. Where every relay is
   * one, all are asked anyway, so a pool never asks nobody.
   */
  notWaitedFor?: (url: string) => boolean;
  /**
   * Relays that are only an extra copy (UNCOUNTED_VAULT_RELAYS where not given): once every other one has finished they
   * get EXTRA_WAIT_MS more, and are then reported as not having finished. What was sent to them is on its way all the
   * same. Not where a few are asked at a time, nor where there is nobody else to ask. Empty: all are waited for alike.
   */
  extras?: readonly string[];
  /** Told, for each relay asked or sent to, whether it answered (EOSE, or OK either way) or failed. */
  heard?: (url: string, answered: boolean) => void;
}

/** Careful work's `atOnce` (health.ts, repair.ts), and how long after a refusal the one fresh try comes. */
export const FEW_AT_ONCE = 6;
const AGAIN_AFTER_MS = 1000;
/** So one that has stalled costs a moment at each step of a sign-in, and not the whole wait (2026-12-22). */
export const EXTRA_WAIT_MS = 2000;
const EXTRA_LATE = "timeout: an extra copy, not waited for longer than the rest";

const NOT_WAITED = "Not waited for: it didn't answer a moment ago.";

export class RelayPool {
  private readonly connections: Map<string, RelayConnection> = new Map();
  private readonly kept: boolean;
  private readonly atOnce: number;
  private readonly notWaitedFor: (url: string) => boolean;
  private readonly extras: readonly string[];
  private readonly heard: (url: string, answered: boolean) => void;

  constructor(relayUrls: string[], options: RelayPoolOptions = {}) {
    this.kept = Boolean(options.connectionFor);
    this.atOnce = this.kept ? 0 : (options.atOnce ?? 0);
    this.notWaitedFor = options.notWaitedFor ?? (() => false);
    this.heard = options.heard ?? (() => {});
    this.extras = options.extras ?? UNCOUNTED_VAULT_RELAYS;
    for (const url of new Set(relayUrls)) {
      this.connections.set(url, options.connectionFor ? options.connectionFor(url) : new RelayConnection(url, options));
    }
  }

  /** `work` for each relay, answers in the order given: all together, or `atOnce` at a time. */
  private async each<T>(entries: [string, RelayConnection][], work: (entry: [string, RelayConnection]) => Promise<T>, late: (url: string) => T): Promise<T[]> {
    if (!this.atOnce) {
      const going = entries.map((entry) => ({ url: entry[0], extra: this.extras.includes(entry[0]), done: work(entry) }));
      const others = going.filter((one) => !one.extra);
      if (others.length === 0 || others.length === going.length) return Promise.all(going.map((one) => one.done));
      let timer: ReturnType<typeof setTimeout> | undefined;
      const enough = Promise.all(others.map((one) => one.done)).then(() => new Promise<void>((resolve) => (timer = setTimeout(resolve, EXTRA_WAIT_MS))));
      try {
        return await Promise.all(going.map((one) => (one.extra ? Promise.race([one.done, enough.then(() => late(one.url))]) : one.done)));
      } finally {
        clearTimeout(timer);
      }
    }
    const out: T[] = [];
    let next = 0;
    const turns = async () => {
      while (next < entries.length) {
        const i = next++;
        out[i] = await work(entries[i]!).finally(() => entries[i]![1].closeAndWait());
      }
    };
    await Promise.all(Array.from({ length: this.atOnce }, turns));
    return out;
  }

  /** Ask or send; where work goes a few at a time, a refused connection gets one fresh try. */
  private async tried<T>(ask: () => Promise<T>): Promise<T> {
    try {
      return await ask();
    } catch (err) {
      if (!this.atOnce || !(err instanceof RelayRefusedError)) throw err;
      await new Promise((resolve) => setTimeout(resolve, AGAIN_AFTER_MS));
      return ask();
    }
  }

  /** The relays waited for this time, and the ones not: those that failed a moment ago, unless that is every one. */
  private split(): { waited: [string, RelayConnection][]; skipped: [string, RelayConnection][] } {
    const entries = [...this.connections.entries()];
    const skipped = entries.filter(([url]) => this.notWaitedFor(url));
    if (skipped.length === entries.length) return { waited: entries, skipped: [] };
    return { waited: entries.filter(([url]) => !this.notWaitedFor(url)), skipped };
  }

  /** A record sent to a relay not waited for: it has the copy when it comes back, and nothing waits on it. */
  private sendUnwaited(skipped: [string, RelayConnection][], event: NostrEvent, timeoutMs: number): RelayPublishOutcome[] {
    for (const [relayUrl, conn] of skipped) {
      void conn.publish(event, timeoutMs).then(
        (result) => this.heard(relayUrl, true),
        () => this.heard(relayUrl, false)
      );
    }
    return skipped.map(([relayUrl]) => ({ relayUrl, result: { ok: false, message: NOT_WAITED } }));
  }

  get relayUrls(): string[] {
    return [...this.connections.keys()];
  }

  /** Queries every configured relay and waits for a quorum of responses (or all timeouts) before returning (§16.2). */
  async queryQuorum(filter: NostrFilter, timeoutMs = 8000): Promise<QuorumQueryResult> {
    const { waited, skipped } = this.split();
    const asked = await this.each(waited, async ([relayUrl, conn]): Promise<RelayQueryOutcome> => {
      try {
        const events = await this.tried(() => conn.queryOnce(filter, timeoutMs));
        this.heard(relayUrl, true);
        return { relayUrl, events, responded: true };
      } catch (err) {
        this.heard(relayUrl, false);
        return { relayUrl, events: [], responded: false, error: (err as Error).message };
      }
    }, (relayUrl) => ({ relayUrl, events: [], responded: false, error: EXTRA_LATE }));
    const outcomes = [...asked, ...skipped.map(([relayUrl]): RelayQueryOutcome => ({ relayUrl, events: [], responded: false, error: NOT_WAITED }))];
    const respondedCount = outcomes.filter((o) => o.responded).length;
    const totalCount = outcomes.length;
    return {
      outcomes,
      quorumMet: respondedCount >= Math.ceil(totalCount / 2),
      respondedCount,
      totalCount
    };
  }

  /** Publishes an event to every configured relay, best-effort (§15.6, §24.4). */
  async publishAll(event: NostrEvent, timeoutMs = 8000): Promise<RelayPublishOutcome[]> {
    const { waited, skipped } = this.split();
    const unwaited = this.sendUnwaited(skipped, event, timeoutMs);
    const sent = await this.each(waited, async ([relayUrl, conn]): Promise<RelayPublishOutcome> => {
      try {
        const result = await this.tried(() => conn.publish(event, timeoutMs));
        this.heard(relayUrl, !result.message.startsWith("timeout"));
        return { relayUrl, result };
      } catch (err) {
        this.heard(relayUrl, false);
        return { relayUrl, result: { ok: false, message: (err as Error).message } };
      }
    }, (relayUrl) => ({ relayUrl, result: { ok: false, message: EXTRA_LATE } }));
    return [...sent, ...unwaited];
  }

  /**
   * Sent to every relay, as `publishAll`; but finished once every relay has answered, or `graceMs` after `enough` of
   * them have taken it. A relay that connects and never answers then costs the grace, not the whole timeout. With
   * fewer than `enough` taking it, the whole timeout is waited, so nothing is called taken out of impatience. A relay
   * not waited for is reported as not having taken it.
   */
  publishEnough(event: NostrEvent, timeoutMs = 8000, enough = 2, graceMs = 1500): Promise<RelayPublishOutcome[]> {
    const { waited: entries, skipped } = this.split();
    const unwaited = this.sendUnwaited(skipped, event, timeoutMs);
    return new Promise((resolve) => {
      const got = new Map<string, RelayPublishOutcome>();
      let took = 0;
      let grace: ReturnType<typeof setTimeout> | null = null;
      let over = false;
      const finish = () => {
        if (over) return;
        over = true;
        if (grace) clearTimeout(grace);
        resolve([...entries.map(([relayUrl]) => got.get(relayUrl) ?? { relayUrl, result: { ok: false, message: "Not waited for." } }), ...unwaited]);
      };
      if (entries.length === 0) return finish();
      for (const [relayUrl, conn] of entries) {
        conn
          .publish(event, timeoutMs)
          .then(
            (result) => (this.heard(relayUrl, !result.message.startsWith("timeout")), { relayUrl, result }),
            (err: unknown) => (this.heard(relayUrl, false), { relayUrl, result: { ok: false, message: (err as Error).message } })
          )
          .then((outcome) => {
            if (over) return;
            got.set(relayUrl, outcome);
            if (outcome.result.ok) took++;
            if (got.size === entries.length) return finish();
            if (took >= Math.min(enough, entries.length) && !grace) grace = setTimeout(finish, graceMs);
          });
      }
    });
  }

  closeAll(): void {
    // Kept connections are the caller's: they stay open for the next pool.
    if (this.kept) return;
    for (const conn of this.connections.values()) conn.close();
  }
}

export function countAcknowledgements(outcomes: RelayPublishOutcome[]): number {
  return outcomes.filter((o) => o.result.ok).length;
}
