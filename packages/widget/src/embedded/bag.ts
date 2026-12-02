/**
 * A world putting one thing it offers in its visitor's bag (docs/bag-add.md; NSWP-17, "A visitor's bag").
 *
 * The pure parts. A bag is one replaceable note (kind 37308, `d` "bag") naming each item by its coordinate. A world
 * never signs one, and never hands over one to be signed as it is: it names one item, and the worker finds the
 * newest bag itself, puts that one item last, keeps everything else, and signs. Never a removal, never a reorder,
 * never more than one item an ask.
 *
 * The shapes match NSWP's `itemCoordinate`, `bagIn` and `changeBag` (core `bag.ts`), so a bag made here is one a
 * world's kit reads.
 */
import { decodeNaddr, verifyNostrEvent, type NostrEvent } from "@bitlogin/core/nostr";

export const BAG_KIND = 37308;
export const BAG_D = "bag";
export const ITEM_KIND = 37303;
const BAG_ALT = "A bag: the items this person has";

export const BAG_LIMITS = {
  /** No more than this many items are in a bag (NSWP reads 200). A full bag is refused: nothing is dropped to make room. */
  items: 200,
  /** A world's own file is not read past this many offered items. */
  offered: 60,
  /** No more than this many relay hints are taken for one offered item (an `naddr`'s), each this long at most. */
  hints: 3,
  hintChars: 200,
  /** A bag is not read past this many tags, or tags this wide. */
  tags: 2000,
  tagItems: 16,
  tagChars: 1000
} as const;

/** How often one world may add: the pace of a person pressing a button. */
export const BAG_ADD_LIMITS = { burst: 3, perMs: 60_000, hourly: 20 } as const;
/** And in any one day, for one world. */
export const BAG_ADD_A_DAY = 20;
/** How often one world may have the bag looked for at all, whatever comes of it. */
export const BAG_LOOK_LIMITS = { burst: 6, perMs: 60_000, hourly: 60 } as const;

/** Why an ask was refused, as a world may be told: so it can say something true. */
export type BagRefusal = "full" | "unread" | "item" | "slow";

export interface UnsignedBag {
  kind: number;
  created_at: number;
  tags: string[][];
  content: string;
}

/** The marks a signer puts on what it signs for a site. Never carried from one bag into the next. */
const SITE_MARKS: readonly string[] = ["nswp:world", "bitlogin:site"];
const HEX64 = /^[0-9a-f]{64}$/u;
const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/u;

/** An item's coordinate as it may be used: `37303:<maker>:<name>`. "" for anything else. */
export function itemCoordinate(input: unknown): string {
  if (typeof input !== "string" || input.length > 200) return "";
  const [kind, maker, ...rest] = input.split(":");
  const d = rest.join(":");
  return kind === String(ITEM_KIND) && HEX64.test(maker ?? "") && NAME.test(d) ? `${ITEM_KIND}:${maker}:${d}` : "";
}

/** The items a bag names, in its order, each once. */
export function bagIn(event: { tags: readonly (readonly string[])[] } | null | undefined): string[] {
  if (!event || !Array.isArray(event.tags)) return [];
  const seen = new Set<string>();
  for (const t of event.tags) {
    if (!Array.isArray(t) || t[0] !== "a") continue;
    const item = itemCoordinate(t[1]);
    if (item && seen.size < BAG_LIMITS.items) seen.add(item);
  }
  return [...seen];
}

/** A bag that is this person's, validly signed, and of a size that is read. Null for anything else. */
export function readBag(event: unknown, pubkey: string): NostrEvent | null {
  if (!event || typeof event !== "object") return null;
  const e = event as Partial<NostrEvent>;
  if (e.kind !== BAG_KIND || e.pubkey !== pubkey || !Array.isArray(e.tags) || e.tags.length > BAG_LIMITS.tags) return null;
  for (const tag of e.tags) {
    if (!Array.isArray(tag) || tag.length > BAG_LIMITS.tagItems || !tag.every((item) => typeof item === "string" && item.length <= BAG_LIMITS.tagChars)) return null;
  }
  const names = e.tags.filter((t) => t[0] === "d");
  if (names.length !== 1 || names[0]![1] !== BAG_D) return null;
  return verifyNostrEvent(event) ? event : null;
}

/** The newest of these that is this person's bag, or null. */
export function newestBag(events: readonly unknown[], pubkey: string): NostrEvent | null {
  let best: NostrEvent | null = null;
  for (const event of events) {
    const bag = readBag(event, pubkey);
    if (bag && (!best || bag.created_at > best.created_at || (bag.created_at === best.created_at && bag.id < best.id))) best = bag;
  }
  return best;
}

/**
 * Whether enough relays answered for the newest bag found to be taken as the newest there is: two at least (or the
 * one, where only one could be asked), and one of the person's own write relays among them where they have any.
 */
export function enoughAnswered(outcomes: readonly { relayUrl: string; responded: boolean }[], theirs: readonly string[]): boolean {
  const answered = outcomes.filter((o) => o.responded);
  if (answered.length < Math.min(2, outcomes.length) || answered.length === 0) return false;
  const own = new Set(theirs);
  const asked = outcomes.filter((o) => own.has(o.relayUrl));
  return asked.length === 0 || answered.some((o) => own.has(o.relayUrl));
}

/** One thing a world offers: its coordinate, and where its note may be found besides the usual relays. */
export interface OfferedItem {
  item: string;
  /** Relay hints, as the world's file wrote them (an `naddr`'s): three at most. The worker cleans them before any is asked. */
  relays: string[];
}

/**
 * The items a world's own file (`/.well-known/nswp.json`) says it offers: `items_offered`, the first 60 read. Each
 * entry is an item's coordinate, or an `naddr` naming one, whose relay hints say where its note is kept. Each item
 * once: the first entry that names it.
 */
export function offeredWith(manifest: unknown): OfferedItem[] {
  const list = manifest && typeof manifest === "object" && !Array.isArray(manifest) ? (manifest as { items_offered?: unknown }).items_offered : null;
  if (!Array.isArray(list)) return [];
  const out = new Map<string, OfferedItem>();
  for (const entry of list.slice(0, BAG_LIMITS.offered)) {
    const named = decodeNaddr(entry);
    const item = named ? itemCoordinate(`${named.kind}:${named.pubkey}:${named.identifier}`) : itemCoordinate(entry);
    if (!item || out.has(item)) continue;
    out.set(item, { item, relays: (named?.relays ?? []).filter((relay) => relay.length <= BAG_LIMITS.hintChars).slice(0, BAG_LIMITS.hints) });
  }
  return [...out.values()];
}

/** Those items, by coordinate alone. */
export function offeredIn(manifest: unknown): string[] {
  return offeredWith(manifest).map((offered) => offered.item);
}

/**
 * An item's own note, where it is that item's: kind 37303, by the maker its coordinate names, under the name it
 * names, validly signed. Null for anything else. A relay is untrusted transport.
 */
export function readItem(event: unknown, coordinate: string): NostrEvent | null {
  const item = itemCoordinate(coordinate);
  if (!item || !verifyNostrEvent(event)) return null;
  const [, maker, d] = item.split(":") as [string, string, string];
  if (event.kind !== ITEM_KIND || event.pubkey !== maker) return null;
  const names = event.tags.filter((t) => t[0] === "d");
  return names.length === 1 && names[0]![1] === d ? event : null;
}

/** The newest note among these that is that item's, or null. */
export function newestItem(events: readonly unknown[], coordinate: string): NostrEvent | null {
  let best: NostrEvent | null = null;
  for (const event of events) {
    const item = readItem(event, coordinate);
    if (item && (!best || item.created_at > best.created_at)) best = item;
  }
  return best;
}

/** Whether an item's maker keeps guests from it (NSWP-17, "Guests": `["guests", "no"]`). */
export function keptFromGuests(item: { tags: readonly (readonly string[])[] }): boolean {
  return item.tags.some((t) => t[0] === "guests" && t[1] === "no");
}

/**
 * A bag with one item put last, ready for its owner's key to sign. `base` is their newest bag, already read, or
 * null where they truly have none. Everything else in it is kept as it was, in its order.
 *
 * `had`: it is there already, so there is nothing to sign. `full`: there are 200, and none is dropped.
 */
export function addToBag(base: Pick<NostrEvent, "created_at" | "tags"> | null, add: string, nowSeconds: number): { next: UnsignedBag } | { had: true } | { full: true } | null {
  const item = itemCoordinate(add);
  if (!item) return null;
  const kept = base ? base.tags.filter((t) => !SITE_MARKS.includes(t[0] ?? "") && t[0] !== "d" && t[0] !== "alt").map((t) => [...t]) : [];
  if (kept.some((t) => t[0] === "a" && itemCoordinate(t[1]) === item)) return { had: true };
  if (bagIn({ tags: kept }).length >= BAG_LIMITS.items) return { full: true };
  return {
    next: {
      kind: BAG_KIND,
      created_at: Math.max(Math.floor(nowSeconds), base ? base.created_at + 1 : 0),
      tags: [["d", BAG_D], ...kept, ["a", item], ["alt", BAG_ALT]],
      content: ""
    }
  };
}

/** The times kept of one world's adds in the last day, and whether one more may be made now. */
export function dayCount(times: unknown, nowMs: number): { times: number[]; ok: boolean } {
  const kept = (Array.isArray(times) ? times : []).filter((t): t is number => typeof t === "number" && Number.isFinite(t) && t > nowMs - 86_400_000 && t <= nowMs).slice(-BAG_ADD_A_DAY);
  return { times: kept, ok: kept.length < BAG_ADD_A_DAY };
}
