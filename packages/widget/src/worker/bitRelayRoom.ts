/**
 * The room BitRelay keeps for a person who claimed it (docs/bitrelay-enroll.md), for BitLogin's own records.
 *
 * BitRelay gives that room only to a connection signed in as the person. So where it refuses a record of theirs for
 * want of a sign-in, it is signed in to, as them, and sent the record again. BitRelay alone, and only then: never for
 * a guest or a headset's own key, nor where the person stopped using BitRelay.
 *
 * And what it was not given earlier is brought to it: wherever BitLogin reads a record of its own, from BitRelay and
 * others together, and BitRelay has no copy or an older one, the newest is sent on as it was signed. Only for someone
 * whose claimed room has space to spare: without it, old records would use up the little there is for new ones. Nothing
 * is said, nothing waits on it, and what the person has deleted since is not brought back.
 */
import { KIND_DELETION_REQUEST, KIND_RELAY_LIST, KIND_DM_RELAY_LIST, KIND_APP_DATA, type NostrEvent, type NostrFilter, type PublishResult, type RelayQueryOutcome } from "@bitlogin/core/nostr";

/** The wallet's token and history records (NIP-60): each stands for itself, and none replaces another. */
const SINGLE = new Set([7375, 7376]);
/** The wallet itself, the person's relays, and their file servers: the newest of each kind is the one. */
const NEWEST = new Set([17375, KIND_RELAY_LIST, KIND_DM_RELAY_LIST, 10063]);
/** Answers to the same question are gathered this long: some screens ask each relay by itself. */
export const GATHER_MS = 3000;
/** At most this many are brought in one session, one after another. */
export const BRING_MOST = 200;
/** What BitRelay answers to more than it takes at once, and how long until it is asked again. */
const SLOW_DOWN = "rate-limited: slow down";
const SLOW_MS = 1000;
/** After a no from BitRelay, or a room not known to have space, nothing is brought for this long. */
export const QUIET_MS = 10 * 60_000;
/** Left free for what the person saves next. */
const SPARE_BYTES = 1_000_000;
const SPARE_RECORDS = 300;
/** The choice of relays is read again after this long: another device may have changed it. */
const CHOICE_FRESH_MS = 10 * 60_000;

const dOf = (e: NostrEvent): string => e.tags.find((t) => t[0] === "d")?.[1] ?? "";
/** What a record stands in for: its address, or itself. "" for anything that isn't BitLogin's own to look after. */
export const placeOf = (e: NostrEvent): string => {
  if (SINGLE.has(e.kind)) return e.id;
  if (NEWEST.has(e.kind)) return `${e.kind}:${e.pubkey}:`;
  return e.kind === KIND_APP_DATA && /^bitlogin[-:]/u.test(dOf(e)) ? `${e.kind}:${e.pubkey}:${dOf(e)}` : "";
};
const later = (a: NostrEvent, b: NostrEvent): boolean => a.created_at > b.created_at || (a.created_at === b.created_at && a.id < b.id);
const newestByPlace = (events: Iterable<NostrEvent>): Map<string, NostrEvent> => {
  const out = new Map<string, NostrEvent>();
  for (const e of events) {
    const place = placeOf(e);
    const had = place && out.get(place);
    if (place && (!had || later(e, had))) out.set(place, e);
  }
  return out;
};

type Heard = Pick<RelayQueryOutcome, "relayUrl" | "events" | "responded">;

/** The records BitRelay lacks, of what one question found there and elsewhere. */
export function lackingAt(url: string, filter: NostrFilter, heard: readonly Heard[], me: string, nowSec: number): NostrEvent[] {
  const there = heard.filter((o) => o.relayUrl === url && o.responded).flatMap((o) => o.events);
  if (!heard.some((o) => o.relayUrl === url && o.responded)) return [];
  const has = newestByPlace(there);
  // It gave as many as were asked for: an older one it didn't name, it may have.
  const full = filter.limit !== undefined && there.length >= filter.limit;
  const oldest = Math.min(...there.map((e) => e.created_at));
  return [...newestByPlace(heard.filter((o) => o.relayUrl !== url).flatMap((o) => o.events))]
    .filter(([place, e]) => {
      const ends = e.tags.find((t) => t[0] === "expiration")?.[1];
      if (e.pubkey !== me || (ends !== undefined && !(Number(ends) > nowSec))) return false;
      const held = has.get(place);
      return held ? later(e, held) : !(full && e.created_at <= oldest);
    })
    .map(([, e]) => e);
}

/** Whether BitRelay's own count (`/v1/me/usage`) shows a room beyond the free one, with space to spare. */
export function roomToSpare(usage: unknown): boolean {
  const u = (usage && typeof usage === "object" ? usage : {}) as { account?: { enrolled?: unknown }; paid?: { plan?: unknown }; live?: { bytes?: unknown; limitBytes?: unknown }; daily?: { events?: unknown; limit?: unknown } };
  if (u.account?.enrolled !== true && !u.paid?.plan) return false;
  const left = (most: unknown, used: unknown): number => (typeof most === "number" && typeof used === "number" ? most - used : 0);
  return left(u.live?.limitBytes, u.live?.bytes) >= SPARE_BYTES && left(u.daily?.limit, u.daily?.events) >= SPARE_RECORDS;
}

/** What is to be sent for `lacking`: each record, or in its place the person's own deletion of it. */
export function lessDeleted(lacking: readonly NostrEvent[], deletions: readonly NostrEvent[], me: string): NostrEvent[] {
  const out = new Map<string, NostrEvent>();
  for (const e of lacking) {
    const place = placeOf(e);
    const gone = deletions.find(
      (d) => d.kind === KIND_DELETION_REQUEST && d.pubkey === me && d.tags.some((t) => (t[0] === "e" && t[1] === e.id) || (t[0] === "a" && t[1] === place && d.created_at >= e.created_at))
    );
    out.set((gone ?? e).id, gone ?? e);
  }
  return [...out.values()];
}

export interface BitRelayRoomDeps {
  url: string;
  /** The signed-in person's public key; null for nobody, a guest, or a headset's own key. */
  person: () => string | null;
  key: () => Uint8Array | null;
  /** Whether the person uses BitRelay, by their own choice of relays. */
  used: () => Promise<boolean>;
  /** BitRelay and the person's other relays, to ask what was deleted. */
  relays: () => { queryQuorum(filter: NostrFilter, timeoutMs?: number): Promise<{ outcomes: Heard[] }> };
  send: (event: NostrEvent) => Promise<PublishResult>;
  /** BitRelay's count of what the person has there. */
  usage: () => Promise<unknown>;
}

export class BitRelayRoom {
  private choice: { me: string; at: number; used: Promise<boolean> } | null = null;
  private gathering = new Map<string, Heard[]>();
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private brought = new Set<string>();
  private line: Promise<unknown> = Promise.resolve();
  /** Raised as the session goes: what was under way for the one before stops there. */
  private round = 0;
  private quietUntil = 0;

  constructor(private readonly deps: BitRelayRoomDeps) {}

  /** The session is gone. */
  clear(): void {
    this.round++;
    this.forgetChoice();
    this.quietUntil = 0;
    this.gathering.clear();
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    this.brought.clear();
  }

  /** The person has just changed which relays they use. */
  forgetChoice(): void {
    this.choice = null;
  }

  /** The person's key, where BitRelay may be signed in to for a record signed by `pubkey`. */
  signInAs = async (pubkey: string): Promise<Uint8Array | null> => {
    if (this.deps.person() !== pubkey || !(await this.uses(pubkey))) return null;
    return this.deps.person() === pubkey ? this.deps.key() : null;
  };

  private uses(me: string): Promise<boolean> {
    if (this.choice?.me === me && Date.now() - this.choice.at < CHOICE_FRESH_MS) return this.choice.used;
    const mine = { me, at: Date.now(), used: Promise.resolve(false) };
    this.choice = mine;
    mine.used = this.deps
      .used()
      .catch(() => false)
      .then((used) => {
        // A no may be "couldn't be read": asked again the next time.
        if (!used && this.choice === mine) this.choice = null;
        return used;
      });
    return mine.used;
  }

  /** What relays answered to one question. Looked at a moment later, once the others asked the same have answered. */
  heard(filter: NostrFilter, outcomes: readonly Heard[]): void {
    const me = this.deps.person();
    if (!me || filter.authors?.length !== 1 || filter.authors[0] !== me || filter.kinds?.includes(KIND_DELETION_REQUEST)) return;
    const question = JSON.stringify(filter);
    const had = this.gathering.get(question);
    if (had) return void had.push(...outcomes);
    this.gathering.set(question, [...outcomes]);
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      const all = this.gathering.get(question) ?? [];
      this.gathering.delete(question);
      const lacking = lackingAt(this.deps.url, filter, all, me, Date.now() / 1000).filter((e) => !this.brought.has(e.id));
      if (lacking.length > 0) this.line = this.line.then(() => this.bring(me, lacking)).catch(() => undefined);
    }, GATHER_MS);
    this.timers.add(timer);
  }

  private async bring(me: string, found: readonly NostrEvent[]): Promise<void> {
    const round = this.round;
    const still = () => this.round === round && this.deps.person() === me;
    const lacking = found.filter((e) => !this.brought.has(e.id)).slice(0, Math.max(0, BRING_MOST - this.brought.size));
    if (lacking.length === 0 || !still() || Date.now() < this.quietUntil || !(await this.uses(me)) || !still()) return;
    // Until every one has gone through, below.
    this.quietUntil = Date.now() + QUIET_MS;
    if (!roomToSpare(await this.deps.usage()) || !still()) return;
    const places = lacking.filter((e) => !SINGLE.has(e.kind)).map(placeOf);
    const asked = await Promise.all([
      this.deps.relays().queryQuorum({ kinds: [KIND_DELETION_REQUEST], authors: [me], "#e": lacking.map((e) => e.id), limit: 500 }),
      ...(places.length ? [this.deps.relays().queryQuorum({ kinds: [KIND_DELETION_REQUEST], authors: [me], "#a": places, limit: 500 })] : [])
    ]);
    // Not known from any other relay: it stays as it is, and is looked at again the next time.
    if (!asked.every((a) => a.outcomes.some((o) => o.responded && o.relayUrl !== this.deps.url))) return;
    const deletions = asked.flatMap((a) => a.outcomes.flatMap((o) => o.events));
    for (const event of lessDeleted(lacking, deletions, me)) {
      for (let tries = 0; ; tries++) {
        if (!still() || tries >= 5) return;
        const said = await this.deps.send(event);
        if (said.message.startsWith(SLOW_DOWN)) {
          await new Promise((resolve) => setTimeout(resolve, SLOW_MS));
          continue;
        }
        // No room, or no answer: the rest would fare the same. The next reading finds them again.
        if (!said.ok && !/^(?:invalid|blocked|duplicate)/u.test(said.message)) return;
        break;
      }
    }
    // Once in a session is enough, whatever it said to one of them.
    if (!still()) return;
    for (const e of lacking) this.brought.add(e.id);
    this.quietUntil = 0;
  }
}
