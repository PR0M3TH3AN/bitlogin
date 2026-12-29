/**
 * Signing in a headset from your phone (docs/pair-a-headset.md): the parts that need no key and no relay. The code a
 * headset shows, its hash (what the offer carries, so no relay sees a code), the offer read back, the label a headset
 * is named by, and the three numbers the phone offers to match.
 */
import { mayHaveOwnFolder } from "./ownFolder.js";
import { labelSalt } from "@bitlogin/core/crypto";
import { cleanOrigin } from "./policy.js";
import { QR_TTL_SEC } from "./pairQr.js";
import { heldAsLocal, isLocalAddress, mayHold, readPermissions, RESERVED_KINDS, type AppPermissions } from "./permissions.js";
import { MOVE_FROM, MOVE_TO } from "../worker/move.js";

/**
 * Paused (the owner's "Yes, pause it now", 2026-11-25): a world draws everything a headset shows, the code and the
 * number too, so a hostile one could show the code of a pairing started on its own headset and be handed the key. Until
 * that is closed, no phone answers a pairing and no headset offers one. The code stays, for when it is.
 */
export const PAIRING_PAUSED = true;
export const PAUSED_WORDS = "Signing in a device from your phone is paused while we make it safe. Sign in on the device with the sign-in window instead.";
export function pairingPaused(): never {
  throw Object.assign(new Error(PAUSED_WORDS), { code: "paused" });
}

/** The kind both notes are sent as: ephemeral, passed on by relays and kept by none (the orchestrator's, 2026-11-25). */
export const PAIR_KIND = 27304;
/** How long an offer, and so a code, lasts. */
export const PAIR_TTL_SEC = 300;
/**
 * Securing a headset's guest from a phone ("Create an account using Phone", docs/pair-a-headset.md): once the phone
 * has typed the headset's number, the headset waits this long for the account to be made on the phone, in seconds.
 */
export const CREATE_WAIT_SEC = 1200;
/** How long a note from the phone lasts. */
export const ANSWER_TTL_SEC = 120;
/** The offer's tag naming the code, by its hash. */
export const PAIR_TAG = "nswp:pair";

/** Crockford base32: digits and letters, without I, L, O and U, which are read as others. */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** A new code: eight characters, shown as two groups of four, like K7QF-3MPX. */
export function makeCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const chars = Array.from(bytes, (b) => ALPHABET[b & 31]!).join("");
  return `${chars.slice(0, 4)}-${chars.slice(4)}`;
}

/** A code as a person typed it, made into the one shown: "" where it isn't one. */
export function normalizeCode(input: unknown): string {
  if (typeof input !== "string") return "";
  const plain = input.toUpperCase().replace(/[\s-]/gu, "").replace(/O/gu, "0").replace(/[IL]/gu, "1");
  if (plain.length !== 8 || ![...plain].every((c) => ALPHABET.includes(c))) return "";
  return `${plain.slice(0, 4)}-${plain.slice(4)}`;
}

/**
 * What an offer says of its code (2026-11-30; names given by the orchestrator). The code is 40 bits, and one fast
 * hash of it could be searched within the five minutes it lasts, so the offer names it by a slow hash, salted with
 * 16 random bytes of the offer's own and with the offer's own key (`pairTag`, worker/pairing.ts: it is the worker's,
 * with Argon2id). No table made once serves another offer, and no offer can be copied under another key. Beside it, a `hint`: the first 8 bits of a fast hash of the code with that salt. A phone
 * runs the slow hash only on offers whose hint fits its code, so a flood of made-up offers can't keep it busy or
 * crowd the real one out. The hint leaves 32 bits to search, each at the slow hash's cost.
 */
export const PAIR_COST = { memoryKiB: 19 * 1024, iterations: 2 } as const;
/** The most offers a phone runs the slow hash on for one code, newest first. */
export const PAIR_TRIED_MOST = 20;
const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
export const makePairSalt = (): string => hex(crypto.getRandomValues(new Uint8Array(16)));
/**
 * The hint for a code, under an offer's salt and that offer's own key: two hex characters. "" for what isn't a code,
 * a salt or a key. The key is the one that signed the note the offer came in: an offer copied word for word under
 * another key (its salt, hint and tag are public) then fits nothing, and one that fits can't be made without the code.
 */
export function pairHint(input: unknown, salt: unknown, key: unknown): string {
  const code = normalizeCode(input);
  const good = typeof salt === "string" && /^[0-9a-f]{32}$/u.test(salt) && typeof key === "string" && /^[0-9a-f]{64}$/u.test(key);
  return code && good ? hex(labelSalt(`bitlogin/pair/v2:hint:${salt}:${key}:${code}`)).slice(0, 2) : "";
}
/** What the slow hash is taken over, for a code: its bytes. Null for what isn't a code. */
export function pairSecret(input: unknown): Uint8Array | null {
  const code = normalizeCode(input);
  return code ? new TextEncoder().encode(`bitlogin/pair/v2:${code}`) : null;
}

/** The QR's address: the code in the fragment, which a browser sends to no server. */
export const pairUrl = (signIn: string, code: string): string => `${signIn}/pair/#${code}`;

/**
 * Where BitLogin's headset page at `here` sends the phone (2026-12-10, the orchestrator's, for BitPortal's switch to
 * login.bitportal.network): to bitlogin.network's /pair/ from login.bitportal.network, as the accounts people already
 * have are kept there. The phone's answer is sealed to the world's signer all the same (the offer's `to`), wherever
 * that signer is. A local copy may name another local address for its phone (`named`, the page's data-pair-at).
 */
export function phoneAddress(here: string, named?: string): string {
  if (here === MOVE_TO) return MOVE_FROM;
  if (isLocalAddress(here) && named && isLocalAddress(named) && cleanOrigin(named) === named) return named;
  return here;
}

/**
 * The QR's address for BitLogin's headset page at `here`. Where the phone's page is at another address, the headset
 * page's own address follows the code (`#K7QF-3MPX@https://login.bitportal.network`), so the phone can name the
 * address the person is to check. Still in the fragment: no server sees it.
 */
export function headsetPairUrl(here: string, code: string, named?: string): string {
  const phone = phoneAddress(here, named);
  return phone === here ? pairUrl(phone, code) : `${pairUrl(phone, code)}@${here}`;
}

/**
 * The addresses of BitLogin's headset pages a phone's /pair/ at `phone` takes codes from: its own, and
 * login.bitportal.network at bitlogin.network. A local copy takes any local address.
 */
export const headsetPagesFor = (phone: string): readonly string[] => (phone === MOVE_FROM ? [MOVE_FROM, MOVE_TO] : [phone]);

/**
 * Whether an offer's `page`, which the whole account would be sealed to (docs/phone-shows-the-code.md W2), is one of
 * BitLogin's pages this phone takes codes from. A local copy takes any local address, as for links.
 */
export const accountPageOk = (phone: string, page: unknown): boolean =>
  typeof page === "string" && cleanOrigin(page) === page && (headsetPagesFor(phone).includes(page) || (isLocalAddress(phone) && isLocalAddress(page)));

/**
 * A phone's link, read: the code, and the address of the headset page it came from where the link names one of
 * BitLogin's own that this phone takes codes from (`page`). Anything else named is not believed: `page` is then
 * this phone's own address, as before.
 */
export function readPairLink(fragment: string, phone: string): { code: string; page: string } {
  let text = fragment.replace(/^#/u, "");
  try {
    text = decodeURIComponent(text);
  } catch {
    return { code: "", page: phone };
  }
  const at = text.indexOf("@");
  const code = normalizeCode(at < 0 ? text : text.slice(0, at));
  const named = at < 0 ? "" : text.slice(at + 1);
  const known = named !== "" && cleanOrigin(named) === named && (headsetPagesFor(phone).includes(named) || (isLocalAddress(phone) && isLocalAddress(named)));
  return { code, page: known ? named : phone };
}

/** An offer, read back: the headset's one-time key, the code's hash, the site it is at, its label, until when. */
export interface PairOffer {
  id: string;
  /** The headset's one-time public key: what the phone seals to. */
  key: string;
  /** The code's slow hash under `salt` (the `nswp:pair` tag), the salt, and the hint. */
  hash: string;
  salt: string;
  hint: string;
  /** When this note was made, in seconds: the newest are tried first. */
  at: number;
  site: string;
  device: string;
  expires: number;
  /**
   * The world's signer's one-time hand-off key, where the offer comes from BitLogin's own headset page (Way 1,
   * docs/pair-a-headset.md): the phone seals to it. An offer without one is of the paused kind, and is answered by no
   * phone.
   */
  to?: string;
  /** The headset holds a guest, and asks for it to be secured as an account made on the phone. */
  create?: true;
  /**
   * The whole account (docs/phone-shows-the-code.md W1–W6; the owner, 2026-12-15): the one-time key of the worker of
   * BitLogin's own page that will open it, and that page's address (`page`). The phone seals the account only to a
   * page at one of BitLogin's sign-in addresses, and that page opens it only at its own address.
   */
  account?: string;
  page?: string;
  /** Found by the phone's own QR, not by a code (docs/phone-shows-the-code.md Q3): its number has four digits. */
  qr?: true;
  /**
   * What the world's application asks for beyond a note and a reaction, as its signer told BitLogin's headset page
   * (2026-12-07, the owner: "one approval on the phone"). Shown on the phone, every item in words, and allowed there in
   * the one Allow: the world is then signed in with nothing more to press in the headset. Read again here, and only for
   * a set this site may hold.
   */
  wants?: AppPermissions;
  /** The world asks for a folder of its own in the person's files (ownFolder.ts): only a site that may have one. */
  own?: true;
  /** The set names kinds a named address keeps, and both BitLogin and the site are local copies: the phone says so. */
  local?: true;
}

const HEX64 = /^[0-9a-f]{64}$/u;
const tag = (tags: unknown, name: string): string | undefined => (Array.isArray(tags) ? (tags.find((t) => Array.isArray(t) && t[0] === name && typeof t[1] === "string") as string[] | undefined)?.[1] : undefined);

/** An offer, where the event is one and is in date: null otherwise. Its signature is checked where it is received. */
export function readOffer(event: unknown, nowSeconds: number): PairOffer | null {
  const e = event as { id?: unknown; kind?: unknown; pubkey?: unknown; tags?: unknown; content?: unknown; created_at?: unknown } | null;
  if (!e || e.kind !== PAIR_KIND || typeof e.id !== "string" || typeof e.pubkey !== "string" || !HEX64.test(e.pubkey)) return null;
  const hash = tag(e.tags, PAIR_TAG);
  const origin = tag(e.tags, "nswp:origin");
  const expires = Number(tag(e.tags, "expiration"));
  const site = cleanOrigin(origin);
  if (!hash || !HEX64.test(hash) || !site || site !== origin) return null;
  // In date, and for no more than the five minutes a code lasts (and a little for clocks that differ).
  if (!Number.isSafeInteger(expires) || expires <= nowSeconds || expires > nowSeconds + PAIR_TTL_SEC + 30) return null;
  let device = "a device";
  let to: string | undefined;
  let create = false;
  let salt = "";
  let hint = "";
  let wants: AppPermissions | undefined;
  let own = false;
  let account: string | undefined;
  let page: string | undefined;
  try {
    const content = JSON.parse(String(e.content ?? "")) as { device?: unknown; to?: unknown; create?: unknown; salt?: unknown; hint?: unknown; wants?: unknown; own?: unknown; account?: unknown; page?: unknown };
    // Read as said: whether the page is one of BitLogin's is the phone's check, refused there in words (W2).
    if (typeof content.account === "string" && HEX64.test(content.account) && typeof content.page === "string" && cleanOrigin(content.page) === content.page) {
      account = content.account;
      page = content.page;
    }
    create = content.create === true;
    if (typeof content.salt === "string" && /^[0-9a-f]{32}$/u.test(content.salt)) salt = content.salt;
    if (typeof content.hint === "string" && /^[0-9a-f]{2}$/u.test(content.hint)) hint = content.hint;
    const said = content.device;
    if (typeof said === "string" && said.length > 0 && said.length <= 48 && /^[\p{L}\p{N} ._()-]+$/u.test(said)) device = said;
    if (typeof content.to === "string" && HEX64.test(content.to)) to = content.to;
    const set = content.wants === undefined ? null : readPermissions(content.wants);
    if (set && mayHold(site, set)) wants = set;
    own = content.own === true && mayHaveOwnFolder(site);
  } catch {
    /* "a device" */
  }
  // An offer with no salt or hint is of the kind before 2026-11-30, which named its code by a hash that could be
  // searched: it is no offer.
  if (!salt || !hint) return null;
  return { id: e.id, key: e.pubkey, hash, salt, hint, at: typeof e.created_at === "number" ? e.created_at : 0, site, device, expires, ...(to ? { to } : {}), ...(create && to ? { create: true as const } : {}), ...(account && page && !create ? { account, page } : {}), ...(wants && to ? { wants } : {}), ...(own && to ? { own: true as const } : {}), ...(wants && to && heldAsLocal(site) && [...wants.sign, ...wants.read].some((kind) => RESERVED_KINDS.includes(kind)) ? { local: true as const } : {}) };
}

/**
 * A device's answer to this phone's QR (docs/phone-shows-the-code.md Q3), its sealed content already opened with the
 * phone's key: read as an offer, as `readOffer` reads one, with `qr` set. Null where it isn't one: another QR's secret,
 * out of date, or naming no signer's key and no account. Whether the account's page is one of BitLogin's is the phone's
 * check, asked in words (W2), as for a typed code.
 */
export function readQrAnswer(event: unknown, plain: string, secret: string, nowSeconds: number): PairOffer | null {
  const e = event as { id?: unknown; kind?: unknown; pubkey?: unknown; tags?: unknown; created_at?: unknown } | null;
  if (!e || e.kind !== PAIR_KIND || typeof e.id !== "string" || typeof e.pubkey !== "string" || !HEX64.test(e.pubkey)) return null;
  const expires = Number(tag(e.tags, "expiration"));
  if (!Number.isSafeInteger(expires) || expires <= nowSeconds || expires > nowSeconds + QR_TTL_SEC + 30) return null;
  let content: { s?: unknown; site?: unknown; device?: unknown; to?: unknown; wants?: unknown; own?: unknown; account?: unknown; page?: unknown };
  try {
    content = JSON.parse(plain) as typeof content;
  } catch {
    return null;
  }
  if (!content || typeof content !== "object" || content.s !== secret) return null;
  const site = cleanOrigin(content.site);
  if (!site || site !== content.site) return null;
  const to = typeof content.to === "string" && HEX64.test(content.to) ? content.to : undefined;
  const both = typeof content.account === "string" && HEX64.test(content.account) && typeof content.page === "string" && cleanOrigin(content.page) === content.page;
  const account = both ? (content.account as string) : undefined;
  const page = both ? (content.page as string) : undefined;
  // A signer's key, or the account alone for the asking page's own address.
  if (!to && !(account && page === site)) return null;
  const said = content.device;
  const device = typeof said === "string" && said.length > 0 && said.length <= 48 && /^[\p{L}\p{N} ._()-]+$/u.test(said) ? said : "a device";
  const set = to && content.wants !== undefined ? readPermissions(content.wants) : null;
  const wants = set && mayHold(site, set) ? set : undefined;
  return {
    id: e.id,
    key: e.pubkey,
    hash: "",
    salt: "",
    hint: "",
    at: typeof e.created_at === "number" ? e.created_at : 0,
    site,
    device,
    expires,
    qr: true,
    ...(to ? { to } : {}),
    ...(account && page ? { account, page } : {}),
    ...(wants ? { wants } : {}),
    ...(to && content.own === true && mayHaveOwnFolder(site) ? { own: true as const } : {}),
    ...(wants && heldAsLocal(site) && [...wants.sign, ...wants.read].some((kind) => RESERVED_KINDS.includes(kind)) ? { local: true as const } : {})
  };
}

/** The headsets BitBrowser names at the end of its own name, as "(Quest 3S)". */
const BITBROWSER_ON = ["Quest 3S", "Quest 3", "Quest Pro", "Quest 2"] as const;

/**
 * What a headset is called on the phone, from its browser's own name for itself. Nothing more is read from it, and every
 * word shown is one of ours. BitBrowser comes first: it keeps Wolvic's name beside its own, and may name the headset.
 */
export function deviceLabel(userAgent: string): string {
  if (/\bBitBrowser\//u.test(userAgent)) {
    const headset = BITBROWSER_ON.find((name) => userAgent.includes(`(${name})`));
    return headset ? `BitBrowser on ${headset}` : "BitBrowser";
  }
  if (/OculusBrowser|Quest/u.test(userAgent)) return "Meta Quest Browser";
  if (/PicoBrowser|Pico/u.test(userAgent)) return "Pico Browser";
  if (/Wolvic/u.test(userAgent)) return "Wolvic";
  if (/visionOS|Vision Pro/u.test(userAgent)) return "Apple Vision Pro";
  return "a browser";
}

/** The three numbers the phone offers, from 10 to 99: the right one and two others, in no order that gives it away. */
export function numberChoices(right: number): number[] {
  const pick = () => 10 + (crypto.getRandomValues(new Uint32Array(1))[0]! % 90);
  const choices = new Set([right]);
  while (choices.size < 3) choices.add(pick());
  const list = [...choices];
  for (let i = list.length - 1; i > 0; i--) {
    const j = crypto.getRandomValues(new Uint32Array(1))[0]! % (i + 1);
    [list[i], list[j]] = [list[j]!, list[i]!];
  }
  return list;
}

/** A random number for the phone to send, from 10 to 99. */
export const pairNumber = (): number => 10 + (crypto.getRandomValues(new Uint32Array(1))[0]! % 90);
