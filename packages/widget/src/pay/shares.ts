/**
 * A price divided between several people (docs/paying.md PY14). The rule is NSWP's (`protocol/10-identity.md`
 * "Shares"; its `packages/core/src/shares.ts`), and this is that file's code, the same line for line, taken at NSWP
 * 6a472b3a (2026-12-14; last changed there 2026-12-03). It is run against NSWP's own vectors (`vectors/shares.json`,
 * the same commit), as the kit and BitUnlock are: three that must agree on one division. Change it there, and take it
 * again here; never only here.
 *
 * WRITTEN DOWN, AND NOT IN FORCE: nothing pays a share yet, and real money stays off.
 *
 * BitLogin works the division out for itself from the listing its seller (or, under a platform, its author) signed,
 * and holds the selling service's payment plan to it (unlock.ts, holdToListing): how many parts, how much each, and
 * which key each is said to be for. What that proves: nobody is paid an amount the listing didn't write, no share is
 * left out or added, and none is labelled for a key the listing didn't name. What it does not prove: that an invoice
 * really pays the key it is labelled for. An invoice doesn't say whose it is. That rests on the service being one
 * BitLogin pins, as the seller's own part always has.
 */
const HEX64 = /^[0-9a-f]{64}$/u;
function isHex64(v: unknown): v is string {
  return typeof v === "string" && HEX64.test(v);
}


/** The tag a share is written in, on a listing. */
export const SHARE_TAG = "nswp:share";
/** Who a share is for when it is for whichever client brought the buyer: this word, where a key would be. */
export const SHARE_CLIENT = "client";
/**
 * Who a share is for when it is for the world the buyer stood in when they bought (a shop's share): this word, where a
 * key would be. Not `client`, which already means the client that brought the buyer in listings people have signed,
 * and a client and a world can differ. Paid only where the selling service says the place may be (the platform's
 * terms let it be a shop, it stocks the thing (stock.ts), and it is none of the buyer, the seller and the author).
 */
export const SHARE_PLACE = "place";
/**
 * The words a kit writes on the shares of a thing sold under a platform: the platform's own share, the maker's, and a
 * shop's. Only words, shown to the buyer: the rule doesn't depend on them.
 */
export const SHARE_WORDS = { platform: "platform", maker: "maker", shop: "shop" } as const;
/**
 * The tag on a maker's own note naming a platform that may sell it, one tag for each: `["nswp:platform", <its key>]`.
 * A note with none is sold by nobody but its maker.
 */
export const PLATFORM_TAG = "nswp:platform";
/**
 * The limits. `most`: how many shares a listing may have, the seller's among them (each is its own payment, from
 * its own place, and a buyer waits for every one: four to begin, at the selling service's asking).
 * `whole`: what the parts add up to. `least`: the least any one payment may be, in sats (a smaller one costs more to
 * send than it carries). `label`: the longest a share's word may be.
 */
export const SHARE_LIMITS = { most: 4, whole: 10_000, least: 10, label: 32 } as const;

/** One share, as a listing gives it. */
export interface Share {
  /** Whose it is: a key, `client` or `place`. */
  readonly to: string;
  /** How much: parts in ten thousand of the price. */
  readonly parts: number;
  /** What it is for, in a word or two, as the buyer is shown it. */
  readonly label: string;
}

export type SharesRefusal = "not-a-share" | "too-many" | "twice" | "not-whole" | "no-seller";
export type SharesRead = { readonly ok: true; readonly shares: readonly Share[] } | { readonly ok: false; readonly why: SharesRefusal };

/** A share's word, as one: a line of at most `SHARE_LIMITS.label` characters with nothing unseen in it, or "". */
export function cleanShareLabel(input: unknown): string {
  if (typeof input !== "string") return "";
  const text = input.trim();
  // Nothing a reader can't see: no line breaks, no control characters, none of the marks that hide or reorder text.
  if (!text || text.length > SHARE_LIMITS.label || /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202f\u2060-\u206f\ufeff]/.test(text)) return "";
  return text;
}

/**
 * The platforms a maker's own note names as ones that may sell it (`nswp:platform`): each a key, in the order given,
 * each once. A tag that isn't exactly `["nswp:platform", <64 lowercase hex>]` is left out, so a malformed one names no
 * platform rather than some other.
 */
export function readPlatforms(tags: unknown): string[] {
  if (!Array.isArray(tags)) return [];
  const out: string[] = [];
  for (const t of tags) if (Array.isArray(t) && t.length === 2 && t[0] === PLATFORM_TAG && isHex64(t[1]) && !out.includes(t[1])) out.push(t[1]);
  return out;
}

/**
 * The shares a listing's tags give, for a listing sold by `seller`. A listing with no `nswp:share` at all has none
 * (`shares` is empty: the seller is paid everything). One with any must have them all right, or the listing can't be
 * sold with shares at all: nothing is guessed, dropped or made to fit.
 *
 * Right means: each is exactly `["nswp:share", <a key, "client" or "place">, <parts: 1 to 10000, in digits>]` with, if
 * it likes, a word after; at most `SHARE_LIMITS.most` of them; nobody twice; the seller among them; adding up to the
 * whole.
 */
export function readShares(tags: unknown, seller: unknown): SharesRead {
  const no = (why: SharesRefusal): SharesRead => ({ ok: false, why });
  if (!Array.isArray(tags)) return no("not-a-share");
  const mine = tags.filter((t): t is unknown[] => Array.isArray(t) && t[0] === SHARE_TAG);
  if (mine.length === 0) return { ok: true, shares: [] };
  if (!isHex64(seller)) return no("no-seller");
  if (mine.length > SHARE_LIMITS.most) return no("too-many");
  const shares: Share[] = [];
  for (const t of mine) {
    const [, to, parts, label] = t;
    if (t.length < 3 || t.length > 4) return no("not-a-share");
    if (to !== SHARE_CLIENT && to !== SHARE_PLACE && !isHex64(to)) return no("not-a-share");
    if (typeof parts !== "string" || !/^[1-9][0-9]{0,4}$/.test(parts) || Number(parts) > SHARE_LIMITS.whole) return no("not-a-share");
    const word = label === undefined ? (to === SHARE_CLIENT ? "client" : to === SHARE_PLACE ? "place" : to === seller ? "seller" : "share") : cleanShareLabel(label);
    if (!word) return no("not-a-share");
    if (shares.some((s) => s.to === to)) return no("twice");
    shares.push({ to: to as string, parts: Number(parts), label: word });
  }
  if (!shares.some((s) => s.to === seller)) return no("no-seller");
  if (shares.reduce((sum, s) => sum + s.parts, 0) !== SHARE_LIMITS.whole) return no("not-whole");
  return { ok: true, shares };
}

/** One payment a price comes to. */
export interface SharePart {
  /** Who is paid: a key. */
  readonly to: string;
  /** How much, in sats. */
  readonly sats: number;
  /** What it is for, as the buyer is shown it. */
  readonly label: string;
  /** Whether this is the seller's own part: the one paid last, and the one the service's charge came out of. */
  readonly seller: boolean;
}

export type SplitRefusal = "not-a-price" | "no-seller" | "no-author" | "too-small";
export type SplitRead = { readonly ok: true; readonly parts: readonly SharePart[] } | { readonly ok: false; readonly why: SplitRefusal };

/**
 * What a price comes to, person by person, in the order it is to be paid: the smallest first and the seller last,
 * so that a payment cut short leaves as little astray as it can.
 *
 * `shares` is what `readShares` gave (empty for a listing with none). `charge` is what the selling service takes, in
 * sats: it comes out of the seller's part.
 *
 * `author` is whoever signed the listing. Left out, or the seller, it is the seller: every listing today. Where it is
 * someone else (a maker whose own note a platform sells), they must have a share of their own, or this is refused.
 * The author is paid what is left: their own parts, whatever share wasn't paid, and what rounding down left over. So
 * every other person, the seller included, is paid exactly their parts rounded down, and the seller's charge comes out
 * of that. Where the author is the seller, that is the rule as it always was.
 *
 * `client` is the key of the client that brought the buyer, where one did and can be paid. `place` is the key of the
 * world the buyer stood in, where the selling service says it may be paid (it is a shop under the platform's terms,
 * it stocks the thing, and it is none of the buyer, the seller and the author). Left out, or the seller's or the
 * author's own key (or, for `place`, the `buyer`'s), and that share is the author's. A key named twice (a client or a
 * place who is also named in the listing) is one person, paid once.
 *
 * Whether a client or a place can be paid is the selling service's to say. So for one listing there are several right
 * answers, with and without each of them, and whoever checks the service's plan against the listing takes any of
 * those, and nothing else.
 *
 * Refused, and so not to be sold this way, where any one payment would be under `SHARE_LIMITS.least`.
 */
export function splitPrice(price: unknown, shares: readonly Share[], seller: unknown, o: { client?: string; place?: string; buyer?: string; author?: string; charge?: number } = {}): SplitRead {
  const no = (why: SplitRefusal): SplitRead => ({ ok: false, why });
  const charge = o.charge ?? 0;
  if (typeof price !== "number" || !Number.isSafeInteger(price) || price < 1 || !Number.isSafeInteger(price * SHARE_LIMITS.whole)) return no("not-a-price");
  if (!Number.isSafeInteger(charge) || charge < 0) return no("not-a-price");
  if (!isHex64(seller)) return no("no-seller");
  if (shares.length > 0 && !shares.some((s) => s.to === seller)) return no("no-seller");
  if (o.author !== undefined && !isHex64(o.author)) return no("no-author");
  const author = o.author ?? (seller as string);
  if (author !== seller && !shares.some((s) => s.to === author)) return no("no-author");
  // Who is paid for the client's and the place's shares: nobody where they can't be, and then it is the author's.
  const client = isHex64(o.client) && o.client !== seller && o.client !== author ? o.client : null;
  const place = isHex64(o.place) && o.place !== seller && o.place !== author && o.place !== o.buyer ? o.place : null;
  // Everyone but the author: their parts of the price, rounded down. The seller among them, with the charge out of it.
  const paid = new Map<string, { sats: number; label: string }>();
  for (const s of shares) {
    if (s.to === author) continue;
    const to = s.to === SHARE_CLIENT ? client : s.to === SHARE_PLACE ? place : s.to;
    if (!to) continue;
    const sats = Math.floor((price * s.parts) / SHARE_LIMITS.whole);
    const had = paid.get(to);
    // Someone named twice (a client or a place also named in the listing) is one person, paid once.
    paid.set(to, had ? { sats: had.sats + sats, label: had.label } : { sats, label: s.label });
  }
  const given = [...paid.values()].reduce((sum, p) => sum + p.sats, 0);
  const left = price - given - (author === seller ? charge : 0);
  const authorLabel = shares.find((s) => s.to === author)?.label ?? "seller";
  if (author !== seller) {
    // The seller isn't the author: its part is its parts rounded down, less the charge.
    const own = paid.get(seller as string) ?? { sats: 0, label: "seller" };
    paid.set(seller as string, { sats: own.sats - charge, label: own.label });
    paid.set(author, { sats: left, label: authorLabel });
  }
  const parts: SharePart[] = [...paid].filter(([to]) => to !== seller).map(([to, p]) => ({ to, sats: p.sats, label: p.label, seller: false }));
  // Smallest first, and where two are the same, in the order of their keys: so that everyone computes one order.
  parts.sort((a, b) => a.sats - b.sats || (a.to < b.to ? -1 : 1));
  const sellerPart = author === seller ? { sats: left, label: authorLabel } : paid.get(seller as string)!;
  parts.push({ to: seller as string, sats: sellerPart.sats, label: sellerPart.label, seller: true });
  if (parts.some((p) => p.sats < SHARE_LIMITS.least)) return no("too-small");
  return { ok: true, parts };
}
