/**
 * Which receipts a world is told of without asking (the owner's decision 7, NSWP `docs/plans/selling-what-a-world-
 * learns.md`; settled 2026-12-03). A world learns of a purchase only where:
 *
 * 1. **it sells it:** the thing or listing is in what its own `/.well-known/nswp.json` sells (`access` in the world's
 *    own entry, and `items_offered`);
 * 2. **it stocks it:** its own signed announcement (kind 37300) names the thing, or its maker, in `stock`, and takes
 *    it (NSWP-17: an item its `items` rule or its lists refuse is never stocked);
 * 3. **it was bought there:** the receipt was kept as bought through that very site;
 * 4. **the visitor shows it there,** at their own press (`show`): not here.
 *
 * Never by the seller's key: under a platform that is BitPortal's for everything, and would tell every world of every
 * purchase. Nothing here fetches anything: it reads what it is given.
 */
import { verifyNostrEvent, type NostrEvent } from "@bitlogin/core/nostr";

const HEX64 = /^[0-9a-f]{64}$/u;
const ITEM_KIND = "37303";
const ENTRY = /^3[0-9]{4}:[0-9a-f]{64}:[^\s:]{1,200}$/u;
/** NSWP-17's limit on each list a world names. A reader ignores whatever comes past it. */
const LISTED_MOST = 64;

/** A world's own announcement, as it may be believed: kind 37300, signed by the key and under the name its coordinate names. */
export function readAnnouncement(event: unknown, world: string): NostrEvent | null {
  const m = /^37300:([0-9a-f]{64}):([^\s:]{1,200})$/u.exec(world);
  const e = event as NostrEvent | null;
  if (!m || !e || typeof e !== "object" || !Array.isArray(e.tags) || !verifyNostrEvent(e)) return null;
  const names = e.tags.filter((t) => t[0] === "d");
  return e.kind === 37300 && e.pubkey === m[1] && names.length === 1 && names[0]![1] === m[2] ? e : null;
}

/** The entries of one of a world's lists, as NSWP-17 reads them: a thing's coordinate or a maker's key, each once. */
const listed = (tags: readonly (readonly string[])[], name: string): { entries: string[]; present: boolean } => {
  const said = tags.filter((t) => t[0] === name).slice(0, LISTED_MOST);
  const entries = [...new Set(said.map((t) => t[1] ?? "").filter((v) => HEX64.test(v) || ENTRY.test(v)))];
  return { entries, present: said.length > 0 };
};

/** Whether a world (by its announcement) takes this item: its `items` rule, then its lists, a refusal beating an allowing. */
function takes(tags: readonly (readonly string[])[], item: string): boolean {
  const rule = tags.find((t) => t[0] === "items")?.[1];
  // An unknown word is "none": a place that said something unreadable has turned items off, never on.
  if (rule !== undefined && rule !== "allowed" && rule !== "play") return false;
  const maker = item.split(":")[1]!;
  const names = (list: string[]) => list.includes(item) || list.includes(maker);
  const refused = listed(tags, "items-refused");
  if (names(refused.entries)) return false;
  const only = listed(tags, "items-only");
  // A list "only these" that is present with nothing usable in it lets no item in.
  if (only.present && !names(only.entries)) return false;
  return true;
}

/** Whether a world's announcement stocks this thing (NSWP-17, "What a world stocks"; core `stocks`). */
export function stocks(announcement: Pick<NostrEvent, "tags"> | null, thing: string): boolean {
  if (!announcement || !ENTRY.test(thing)) return false;
  const { entries } = listed(announcement.tags, "stock");
  if (!entries.includes(thing) && !entries.includes(thing.split(":")[1]!)) return false;
  return thing.startsWith(`${ITEM_KIND}:`) ? takes(announcement.tags, thing) : true;
}

export interface WorldSays {
  /** The site, as the browser names it. */
  site: string;
  /** What its own file says it sells: its entry's `access` and `items_offered` (lightning.ts, `readWorld`). */
  sells: readonly string[];
  /** Its own signed announcement, where it was found; null where it wasn't, which stocks nothing. */
  announcement: Pick<NostrEvent, "tags"> | null;
}

/** Whether a world is told of a receipt for `listing`, bought through `via`, without asking. */
export function isOwn(listing: string, world: WorldSays, via?: string): boolean {
  return world.sells.includes(listing) || stocks(world.announcement, listing) || (!!via && via === world.site);
}
