/**
 * A price divided between several people (docs/paying.md PY14; the rule is
 * NSWP's, `protocol/10-identity.md` "Shares", and this is run against its
 * vectors).
 *
 * A listing carries one `["nswp:share", <key or the word client>, <parts in
 * 10000>, <a word>]` for each person its price is divided between, the
 * seller among them. BitLogin works the division out for itself from the
 * listing its seller signed, and holds the selling service's payment plan to
 * it: how many parts, how much each, and which key each is said to be for.
 *
 * What that proves: nobody is paid an amount the seller didn't write, no
 * share is left out or added, and none is labelled for a key the seller
 * didn't name. What it does not prove: that an invoice really pays the key
 * it is labelled for. An invoice doesn't say whose it is. That rests on the
 * service being one BitLogin pins, as the seller's own part always has.
 */
const HEX64 = /^[0-9a-f]{64}$/u;
export const SHARE_TAG = "nswp:share";
export const SHARE_CLIENT = "client";
export const SHARE_LIMITS = { most: 4, whole: 10_000, least: 10, label: 32 } as const;

/**
 * The place of a sale (NSWP selling-in-its-final-form, "Shops"; the orchestrator's stage 1, 2026-12-03): a share a
 * seller may offer to whichever world the buyer was standing in. Names settled by the orchestrator on 2026-12-03:
 * - `SHARE_PLACE`: the word in a listing's `nswp:share` for the world it sold in, as `client` is for the client;
 * - `PLACE_WORLD_PARAM`: the field in the quote naming the world, its coordinate `37300:<key>:<d>`, beside
 *   `clientPubkey`. The coordinate is the one world the world's own `/.well-known/nswp.json` says is at the address
 *   the browser says the question came from (lightning.ts, `readWorld`): never the client's word, nor the world's
 *   message.
 * - The key a place is paid at is the key in that coordinate: the key that signs the world's announcement, which the
 *   service reads for who the world is and what it stocks (changed by the orchestrator, 2026-12-03, before anything
 *   was built on it). There is no separate key for it, and a place doesn't use the manifest's `share`: that stays the
 *   client's, which has no announcement.
 *
 * The service pays a place only where its terms let that world be a shop, the world stocks the item, and the key is
 * none of the buyer's, the seller's or the maker's. Where it doesn't, the sale still goes through: so nothing may
 * promise a world its share before the service's plan says so.
 *
 * An unpaid `client` or `place` share falls to the listing's author, who also keeps what rounding leaves (NSWP-10,
 * settled 2026-12-03, NSWP a7759d1's vectors). For every listing that exists the author is the seller.
 *
 * Off (`PLACE_SHARE_OPEN`): a listing naming the place reads as one whose shares don't read, as any listing naming a
 * word BitLogin doesn't know is today, and is not sold. The quote never names a place.
 */
export const SHARE_PLACE = "place";

/** The tag on a maker's own note naming a platform that may sell it, one each (NSWP-10, core `shares.ts` a7759d1). */
export const PLATFORM_TAG = "nswp:platform";
/** The platforms a maker's own note names: each a key, in the order given, each once. A malformed tag names none. */
export function readPlatforms(tags: unknown): string[] {
  if (!Array.isArray(tags)) return [];
  const out: string[] = [];
  for (const t of tags) if (Array.isArray(t) && t.length === 2 && t[0] === PLATFORM_TAG && typeof t[1] === "string" && HEX64.test(t[1]) && !out.includes(t[1])) out.push(t[1]);
  return out;
}
/** The world it sold in (`37300:<key>:<d>`): a key may publish several worlds, and the service reads that one's stock. */
export const PLACE_WORLD_PARAM = "placeWorld";
export const WORLD_COORDINATE = /^37300:[0-9a-f]{64}:[a-z0-9][a-z0-9-]{0,63}$/u;
/** The key a place is paid at: the one in its coordinate, the key that signs its announcement. "" for anything else. */
export const placeKeyOf = (world: unknown): string => (typeof world === "string" && WORLD_COORDINATE.test(world) ? world.split(":")[1]! : "");
export const PLACE_SHARE_OPEN = false;

export interface Share {
  /** A key, or the word "client": the client that brought the buyer. */
  to: string;
  /** Parts in ten thousand. */
  parts: number;
  /** What the share is for, in the seller's word. */
  label: string;
}
export type SharesRead = { ok: true; shares: Share[] } | { ok: false; why: "not-a-share" | "too-many" | "twice" | "not-whole" | "no-seller" };

/** A share's word: trimmed, of plain characters, and not long. Empty for anything else. */
export function cleanShareLabel(input: unknown): string {
  if (typeof input !== "string") return "";
  const text = input.trim();
  if (!text || text.length > SHARE_LIMITS.label) return "";
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    // No control, direction-changing or unseen characters: a word can't rearrange or hide in the line it is shown on.
    if (c <= 0x1f || (c >= 0x7f && c <= 0x9f) || (c >= 0x200b && c <= 0x200f) || (c >= 0x2028 && c <= 0x202f) || (c >= 0x2060 && c <= 0x206f) || c === 0xfeff) return "";
  }
  return text;
}

/**
 * Read a listing's shares. None at all is no division: the seller is paid
 * everything. Otherwise every one must read, nobody twice, the seller among
 * them, four at most, adding up to exactly ten thousand. Nothing is made to
 * fit: a listing whose shares don't read is not one that can be sold.
 */
export function readShares(tags: unknown, seller: unknown, o: { /** For tests: the place's share, as if switched on. */ placeOpen?: boolean } = {}): SharesRead {
  const placeOpen = o.placeOpen ?? PLACE_SHARE_OPEN;
  const no = (why: Exclude<SharesRead, { ok: true }>["why"]): SharesRead => ({ ok: false, why });
  if (!Array.isArray(tags)) return no("not-a-share");
  const mine = tags.filter((t): t is unknown[] => Array.isArray(t) && t[0] === SHARE_TAG);
  if (mine.length === 0) return { ok: true, shares: [] };
  if (typeof seller !== "string" || !HEX64.test(seller)) return no("no-seller");
  if (mine.length > SHARE_LIMITS.most) return no("too-many");
  const shares: Share[] = [];
  for (const t of mine) {
    const [, to, parts, label] = t;
    if (t.length < 3 || t.length > 4) return no("not-a-share");
    if (typeof to !== "string" || (to !== SHARE_CLIENT && !(placeOpen && to === SHARE_PLACE) && !HEX64.test(to))) return no("not-a-share");
    if (typeof parts !== "string" || !/^[1-9][0-9]{0,4}$/u.test(parts) || Number(parts) > SHARE_LIMITS.whole) return no("not-a-share");
    const word = label === undefined ? (to === SHARE_CLIENT ? "client" : to === SHARE_PLACE ? "place" : to === seller ? "seller" : "share") : cleanShareLabel(label);
    if (!word) return no("not-a-share");
    if (shares.some((s) => s.to === to)) return no("twice");
    shares.push({ to, parts: Number(parts), label: word });
  }
  if (!shares.some((s) => s.to === seller)) return no("no-seller");
  if (shares.reduce((sum, s) => sum + s.parts, 0) !== SHARE_LIMITS.whole) return no("not-whole");
  return { ok: true, shares };
}

export interface SharePart {
  to: string;
  sats: number;
  label: string;
  seller: boolean;
}
export type SplitRead = { ok: true; parts: SharePart[] } | { ok: false; why: "not-a-price" | "no-seller" | "no-author" | "too-small" };

/**
 * Divide a price, as NSWP's `splitPrice` does (core `shares.ts` at a7759d1, run against its vectors).
 *
 * `author` is whoever signed the listing: left out, or the seller, it is the seller, which is every listing today.
 * Everyone but the author is paid exactly their parts, rounded down, the seller among them, with the service's charge
 * out of the seller's part. The author is paid what is left: their own parts, any client or place share that isn't
 * paid, and what rounding left. An author who isn't the seller and has no share of their own: refused.
 *
 * `client` is the client that brought the buyer; `place` the world the buyer stood in (shares.ts, above). Either is
 * not paid where it is the seller or the author, nor a place that is the `buyer`: then that share is the author's. A
 * key named twice is one person, paid once. No part under ten sats. Given smallest first, two of a size by key, and
 * the seller last: the order they are paid in.
 */
export function splitPrice(price: unknown, shares: readonly Share[], seller: unknown, o: { client?: string; place?: string; buyer?: string; author?: string; charge?: number } = {}): SplitRead {
  const no = (why: Exclude<SplitRead, { ok: true }>["why"]): SplitRead => ({ ok: false, why });
  const charge = o.charge ?? 0;
  if (typeof price !== "number" || !Number.isSafeInteger(price) || price < 1 || !Number.isSafeInteger(price * SHARE_LIMITS.whole)) return no("not-a-price");
  if (!Number.isSafeInteger(charge) || charge < 0) return no("not-a-price");
  if (typeof seller !== "string" || !HEX64.test(seller)) return no("no-seller");
  if (shares.length > 0 && !shares.some((s) => s.to === seller)) return no("no-seller");
  if (o.author !== undefined && !(typeof o.author === "string" && HEX64.test(o.author))) return no("no-author");
  const author = o.author ?? seller;
  if (author !== seller && !shares.some((s) => s.to === author)) return no("no-author");
  const key = (k: unknown): k is string => typeof k === "string" && HEX64.test(k);
  const client = key(o.client) && o.client !== seller && o.client !== author ? o.client : null;
  const place = key(o.place) && o.place !== seller && o.place !== author && o.place !== o.buyer ? o.place : null;
  const paid = new Map<string, { sats: number; label: string }>();
  for (const s of shares) {
    if (s.to === author) continue;
    const to = s.to === SHARE_CLIENT ? client : s.to === SHARE_PLACE ? place : s.to;
    if (!to) continue;
    const sats = Math.floor((price * s.parts) / SHARE_LIMITS.whole);
    const had = paid.get(to);
    paid.set(to, had ? { sats: had.sats + sats, label: had.label } : { sats, label: s.label });
  }
  const given = [...paid.values()].reduce((sum, p) => sum + p.sats, 0);
  const left = price - given - (author === seller ? charge : 0);
  const authorLabel = shares.find((s) => s.to === author)?.label ?? "seller";
  if (author !== seller) {
    const own = paid.get(seller) ?? { sats: 0, label: "seller" };
    paid.set(seller, { sats: own.sats - charge, label: own.label });
    paid.set(author, { sats: left, label: authorLabel });
  }
  const parts: SharePart[] = [...paid].filter(([to]) => to !== seller).map(([to, p]) => ({ to, sats: p.sats, label: p.label, seller: false }));
  parts.sort((a, b) => a.sats - b.sats || (a.to < b.to ? -1 : 1));
  const sellerPart = author === seller ? { sats: left, label: authorLabel } : paid.get(seller)!;
  parts.push({ to: seller, sats: sellerPart.sats, label: sellerPart.label, seller: true });
  if (parts.some((p) => p.sats < SHARE_LIMITS.least)) return no("too-small");
  return { ok: true, parts };
}
