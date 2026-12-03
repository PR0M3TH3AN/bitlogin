/**
 * What can be bought, and the receipt for it (docs/paying.md).
 *
 * A thing for sale is a listing: a note its seller signed, naming a price and
 * the service that sells it (BitUnlock). A purchase ends in a receipt: a note
 * that service signed, naming the listing and the buyer. Both are checked
 * here, by their signatures, before a word of either is shown or believed.
 *
 * No key and no network: this reads what it is given.
 */
import { verifyNostrEvent, type NostrEvent } from "@bitlogin/core/nostr";
import { readPlatforms, readShares, type Share } from "./shares.js";

const HEX64 = /^[0-9a-f]{64}$/u;
export const LISTING_KIND = 30078;
export const RECEIPT_KIND = 30078;
const RECEIPT_D = "bitunlock:entitlement:v1:";
/** The receipt's second form (BitUnlock's docs/PLATFORM_SELLING_SHAPES.md section 1): its holder, and for a platform sale the maker. */
const RECEIPT_D_V2 = "bitunlock:entitlement:v2:";
/**
 * The kinds of a maker's own note that may be sold as a listing under a platform (BitUnlock's PLATFORM_SELLING_SHAPES,
 * section 3, "the thing's own note is the listing", settled 2026-12-03): an item (37303), and later a world (37300).
 */
export const THING_KINDS: readonly number[] = [37303, 37300];
const THING_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/u;
const PROTOCOL = "seller-unlock-service-v1";

/** A service that sells and signs receipts: where it answers, and the key it signs with. */
export interface UnlockService {
  endpoint: string;
  pubkey: string;
}

/**
 * The services BitLogin buys from and whose receipts it keeps. Pinned by key:
 * a listing that names any other service is not bought, and a receipt any
 * other key signed is not one.
 */
export const UNLOCK_SERVICES: readonly UnlockService[] = [{ endpoint: "https://api.bitunlock.network", pubkey: "66be61cf5b8d286391f7b1a72ffa7c799ec2dc49eff0830c40df1cc964e6787d" }];

/**
 * A service a local copy of BitLogin is tried against, written as
 * `http://127.0.0.1:8788|<its key>`: an address on this machine or a private
 * network, and never one on the internet. Read only where BitLogin itself is
 * a local copy: the real address knows the list above and no other.
 */
const NEAR = /^(?:localhost|127(?:\.[0-9]{1,3}){3}|10(?:\.[0-9]{1,3}){3}|192\.168(?:\.[0-9]{1,3}){2}|172\.(?:1[6-9]|2[0-9]|3[01])(?:\.[0-9]{1,3}){2})$/u;
export function localService(input: unknown): UnlockService | null {
  if (typeof input !== "string" || input.length > 300) return null;
  const [endpoint, pubkey] = input.split("|");
  try {
    const url = new URL(endpoint ?? "");
    if ((url.protocol !== "http:" && url.protocol !== "https:") || !NEAR.test(url.hostname) || url.origin !== endpoint) return null;
    return pubkey && HEX64.test(pubkey) ? { endpoint: url.origin, pubkey } : null;
  } catch {
    return null;
  }
}

/**
 * A listing's coordinate. Empty for anything else. Either BitUnlock's own listing, `30078:<seller>:<name>`, its name
 * as BitUnlock takes it (1 to 256 characters, not beginning with a colon, all on one line); or a thing's own note sold
 * under a platform, `37303:<maker>:<name>` (or 37300), its name as NSWP names a thing.
 */
export function cleanCoordinate(input: unknown): string {
  if (typeof input !== "string") return "";
  if (/^30078:[0-9a-f]{64}:[^:\r\n][^\r\n]{0,255}$/u.test(input)) return input;
  const [kind, key, ...rest] = input.split(":");
  return THING_KINDS.includes(Number(kind)) && String(Number(kind)) === kind && /^[0-9a-f]{64}$/u.test(key ?? "") && THING_NAME.test(rest.join(":")) ? input : "";
}
/**
 * The key in a listing's coordinate: whoever signed it. For BitUnlock's own listing that is its seller; for a thing's
 * own note it is the maker, the note's author, and the seller is the platform the note names (`Listing.seller`).
 */
export const sellerOf = (coordinate: string): string => coordinate.slice(6, 70);
/** The kind in a listing's coordinate. */
export const kindOf = (coordinate: string): number => Number(coordinate.slice(0, 5));
/** Whether a coordinate is a thing's own note, sold under a platform. */
export const isThing = (coordinate: string): boolean => THING_KINDS.includes(kindOf(coordinate));

export interface Listing {
  coordinate: string;
  /** Who sells it: for BitUnlock's own listing, its signer; for a thing's own note, the platform it names. */
  seller: string;
  /** Who signed it. The seller for BitUnlock's own listing; the maker for a thing's own note (NSWP-10's author). */
  author: string;
  /** The id of the very note read: a plan for a thing's own note is held to it (`listingEventId`). */
  eventId: string;
  /** What it is called, in the seller's words. Shown as text, beside the seller. */
  title: string;
  priceSats: number;
  service: UnlockService;
  /** What it is for inside NSWP, where the listing says: a world or an item, by coordinate. */
  for: string;
  /** How long it lasts, in seconds, where the listing says. 0: it doesn't say. */
  termSeconds: number;
  /** Whether it is a listing for something in a world: it carries a tag that begins `nswp:`. */
  nswp: boolean;
  /**
   * Whether its seller wrote that the price is divided between several people (`nswp:share`). Dividing a price is
   * not built yet, so such a listing is not shown for sale at all: selling it with the shares ignored would pay the
   * seller what they wrote was someone else's.
   */
  shared: boolean;
  /** Those shares, read by the rule (shares.ts): none for an ordinary listing, and null where they don't read, which is a listing that can't be sold. */
  shares: Share[] | null;
}

/**
 * The least something in a world may be sold for (owner, 2026-11-21): under it, BitUnlock's fee of ten sats at
 * least is too large a part of the price. BitUnlock holds the same floor when a listing is registered.
 */
export const LEAST_PRICE_SATS = 500;
/** Whether a listing is under that floor. Only a listing for something in a world is held to it. */
export const underFloor = (listing: Pick<Listing, "nswp" | "priceSats">): boolean => listing.nswp && listing.priceSats < LEAST_PRICE_SATS;

const tag = (event: { tags: string[][] }, name: string): string => {
  const found = event.tags.find((t) => t[0] === name);
  return typeof found?.[1] === "string" ? found[1] : "";
};
const cleanWords = (input: unknown, most: number): string =>
  typeof input === "string"
    ? Array.from(input.normalize("NFC"))
        .filter((ch) => {
          const c = ch.codePointAt(0)!;
          // No control or direction-changing characters: a title can't rearrange the line it is shown on.
          return c >= 0x20 && c !== 0x7f && !(c >= 0x200b && c <= 0x200f) && !(c >= 0x202a && c <= 0x202e) && !(c >= 0x2066 && c <= 0x2069);
        })
        .join("")
        .trim()
        .slice(0, most)
    : "";

/**
 * Read a listing a relay gave. Null unless it is really the one asked for:
 * signed, by the seller the coordinate names, for sale now, and sold by a
 * service on `services`.
 */
export function readListing(event: unknown, coordinate: string, services: readonly UnlockService[] = UNLOCK_SERVICES): Listing | null {
  const wanted = cleanCoordinate(coordinate);
  const e = event as NostrEvent | null;
  if (!wanted || !e || typeof e !== "object" || !Array.isArray(e.tags) || !verifyNostrEvent(e)) return null;
  if (e.kind !== kindOf(wanted) || e.pubkey !== sellerOf(wanted) || `${e.kind}:${e.pubkey}:${tag(e, "d")}` !== wanted) return null;
  if (e.tags.filter((t) => t[0] === "d").length !== 1 || tag(e, "br:delivery") !== PROTOCOL) return null;
  // A thing's own note sold under a platform: "for sale" is `br:status active` (a world's announcement has its own
  // `status`), and its seller is the one platform it names. A note naming several platforms is not bought here yet:
  // which of them sells it would be the page's word, and BitLogin takes no page's word for who is paid.
  const thing = isThing(wanted);
  const platforms = thing ? readPlatforms(e.tags) : [];
  if (thing ? tag(e, "br:status") !== "active" || platforms.length !== 1 || platforms[0] === e.pubkey : tag(e, "status") !== "active") return null;
  const seller = thing ? platforms[0]! : e.pubkey;
  const price = e.tags.find((t) => t[0] === "price");
  const priceSats = price && price[2] === "SAT" && /^[1-9][0-9]{0,11}$/u.test(price[1] ?? "") ? Number(price[1]) : 0;
  const service = services.find((s) => s.endpoint === tag(e, "br:unlock-service") && s.pubkey === tag(e, "br:unlock-service-pubkey"));
  if (!priceSats || !service) return null;
  let words: { title?: unknown; name?: unknown } = {};
  try {
    const parsed: unknown = JSON.parse(e.content || "{}");
    if (parsed && typeof parsed === "object") words = parsed as typeof words;
  } catch {
    words = {};
  }
  const term = tag(e, "nswp:term");
  const shares = ((read) => (read.ok ? read.shares : null))(readShares(e.tags, seller));
  // Under a platform the maker, the note's author, must have a share of their own (NSWP-10's `no-author`).
  if (thing && !(shares && shares.some((s) => s.to === e.pubkey))) return null;
  return {
    coordinate: wanted,
    seller,
    author: e.pubkey,
    eventId: e.id,
    title: cleanWords(tag(e, "title") || words.title || words.name, 80) || cleanWords(tag(e, "d"), 80),
    priceSats,
    service: { ...service },
    for: /^3730[0-9]:[0-9a-f]{64}:[^\s]{1,200}$/u.test(tag(e, "nswp:for")) ? tag(e, "nswp:for") : "",
    termSeconds: /^[1-9][0-9]{0,9}$/u.test(term) ? Number(term) : 0,
    nswp: e.tags.some((t) => typeof t[0] === "string" && t[0].startsWith("nswp:")),
    shared: e.tags.some((t) => t[0] === "nswp:share"),
    shares
  };
}

export interface Receipt {
  /** The receipt itself, whole and unchanged: it is what a world checks. */
  event: NostrEvent;
  listing: string;
  seller: string;
  /** Who holds it: the first form's buyer, the second form's `holderPubkey`. */
  buyer: string;
  /** The second form, for a platform sale: the maker, whose key the listing's coordinate names. Empty otherwise. */
  maker: string;
  order: string;
  fulfillment: string;
  issuedAt: number;
  /** When it runs out, in seconds. 0: it doesn't. */
  expiresAt: number;
  /** The service that signed it. */
  service: string;
}

/**
 * Read a receipt. Null unless a service on `services` really signed it. That
 * it is for a given buyer and listing, and has not run out, is `receiptGood`:
 * whether it was taken back is the service's to say, and is asked apart.
 */
export function readReceipt(event: unknown, services: readonly UnlockService[] = UNLOCK_SERVICES): Receipt | null {
  const e = event as NostrEvent | null;
  if (!e || typeof e !== "object" || !Array.isArray(e.tags) || typeof e.content !== "string" || e.content.length > 8000) return null;
  if (e.kind !== RECEIPT_KIND || !services.some((s) => s.pubkey === e.pubkey) || !verifyNostrEvent(e)) return null;
  let doc: Record<string, unknown>;
  try {
    doc = JSON.parse(e.content) as Record<string, unknown>;
  } catch {
    return null;
  }
  // The first form, or the second (BitUnlock's PLATFORM_SELLING_SHAPES section 1): `holderPubkey` for the first's
  // `buyerPubkey`, and for a platform sale `makerPubkey`, the listing then being the thing's own note, the maker's.
  const second = doc?.schemaVersion === 2;
  if (!doc || typeof doc !== "object" || (doc.schemaVersion !== 1 && !second) || doc.protocolVersion !== PROTOCOL || doc.status !== "active") return null;
  if (second && doc.acquired !== "bought" && doc.acquired !== "granted") return null;
  const text = (v: unknown): string => (typeof v === "string" && v.length > 0 && v.length <= 200 ? v : "");
  const listing = cleanCoordinate(doc.productCoordinate);
  const [buyer, seller, order, fulfillment] = [text(second ? doc.holderPubkey : doc.buyerPubkey), text(doc.sellerPubkey), text(doc.orderId), text(doc.fulfillmentId)];
  const maker = second && doc.makerPubkey !== undefined ? text(doc.makerPubkey) : "";
  const issuedAt = typeof doc.issuedAt === "number" && Number.isSafeInteger(doc.issuedAt) && doc.issuedAt > 0 ? doc.issuedAt : 0;
  if (!listing || !HEX64.test(buyer) || !HEX64.test(seller) || !order || !fulfillment || !issuedAt) return null;
  // Whose key the listing names: the seller's for BitUnlock's own listing, the maker's for a thing's own note.
  if (isThing(listing) ? !(second && HEX64.test(maker) && maker === sellerOf(listing) && seller !== maker) : seller !== sellerOf(listing) || (second && doc.makerPubkey !== undefined)) return null;
  if (tag(e, "d") !== (second ? RECEIPT_D_V2 : RECEIPT_D) + fulfillment) return null;
  let expiresAt = 0;
  if (doc.accessPolicy !== "perpetual-v1") {
    const term = doc.accessPolicy as { kind?: unknown; expiresAt?: unknown } | null;
    if (!term || typeof term !== "object" || term.kind !== "term-v1" || typeof term.expiresAt !== "number" || !Number.isSafeInteger(term.expiresAt) || term.expiresAt <= issuedAt) return null;
    expiresAt = term.expiresAt;
  }
  return { event: { id: e.id, pubkey: e.pubkey, created_at: e.created_at, kind: e.kind, tags: e.tags.map((t) => [...t]), content: e.content, sig: e.sig }, listing, seller, buyer, maker, order, fulfillment, issuedAt, expiresAt, service: e.pubkey };
}

/** Whether a receipt is this buyer's, for this listing, and has not run out. `now` is in seconds. */
export function receiptGood(receipt: Receipt | null, want: { buyer: string; listing: string; now: number }): boolean {
  return !!receipt && receipt.buyer === want.buyer && receipt.listing === want.listing && (receipt.expiresAt === 0 || want.now < receipt.expiresAt);
}

/** Of several receipts for one listing, the one that lasts longest: one with no end first, then the latest end. */
export function bestReceipt(receipts: readonly Receipt[], want: { buyer: string; listing: string; now: number }): Receipt | null {
  const good = receipts.filter((r) => receiptGood(r, want));
  good.sort((a, b) => (a.expiresAt === 0 ? -1 : b.expiresAt === 0 ? 1 : b.expiresAt - a.expiresAt));
  return good[0] ?? null;
}

/**
 * Whether a listing belongs to a world: its seller is a key that world
 * publishes with (its own `/.well-known/nswp.json` says which), or the
 * receipt was bought through that world. Only such a receipt is ever handed
 * to a world unasked, so a world can't go through what a person bought
 * elsewhere.
 */
export function belongsTo(listing: string, world: { publishers: readonly string[]; site: string }, boughtThrough?: string): boolean {
  return world.publishers.includes(sellerOf(listing)) || (!!boughtThrough && boughtThrough === world.site);
}
