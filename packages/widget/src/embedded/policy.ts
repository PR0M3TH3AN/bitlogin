/**
 * The embedded signer's rules (docs/sign-in-window.md §SW5): the pure parts.
 *
 * A site that asks BitLogin's signer to sign something is held to a short
 * list. This file is that list, and the shape of what a site and the signer
 * say to each other. Nothing here signs anything, and nothing here is secret.
 *
 * The messages are those of NSWP-10, "Signing from a world", version 1: the
 * first protocol written for this, kept exactly so that a site built against
 * it works unchanged. An application's own permission list (§SW9) will be a
 * later version.
 */
import type { RelaySent } from "../worker/worldSends.js";
import { backlogSite, readBacklog, type BacklogRequest, type BacklogResult } from "./backlog.js";
import { UPLOAD_STANDIN, type FileToSave, type ItemRefusal } from "./itemAsk.js";
import type { NostrEvent } from "@bitlogin/core/nostr";
import { readPermissions, type AppPermissions } from "./permissions.js";
import { cleanSlot, fitsInSave } from "./saves.js";
import { cleanInvoice } from "../ecash/nip60.js";
import { cleanSats } from "../pay/lightning.js";
import { GUEST_CHANGES, isListSubject, type GuestChange } from "./guests.js";
import { bestReceipt, cleanCoordinate, readReceipt, type UnlockService } from "../pay/listing.js";
import { isLookNote, type LookNote } from "./look.js";
import { readCarried, type CarryRefusal } from "./carry.js";
import { cleanFileName } from "../drive/tree.js";
import { cleanMore, type WorldMore } from "./follows.js";
import { AGENTS_LIMITS, COMMENT_ID, HANDLE as AGENT_HANDLE, mayCommentToAgents, type SessionsForWorld } from "./agents.js";
import type { CommentState } from "../worker/agentsLine.js";
import type { AgentsRefusal } from "../worker/protocol.js";
import { mayHaveOwnFolder } from "./ownFolder.js";
import { OWN_FILES, readOwnRequest, type OwnReply, type OwnRequest } from "./ownFrame.js";
import { itemCoordinate, type BagRefusal } from "./bag.js";
import { readFamily } from "./family.js";
export { WORLD_MORE } from "./follows.js";
import { cleanMessage, type ReadMessage, type WrittenMessage } from "./messages.js";
import type { SessionsMessage } from "../worker/sessionsRelay.js";
import { cleanBoard, cleanBoardTitle, cleanScore, worldCoordinate } from "./scores.js";
import { cleanAchievementId, cleanTitle } from "./achievements.js";

export const SIGNER_PROTOCOL = "nswp-signer";
export const HANDOFF_PROTOCOL = "nswp-handoff";
export const PROTOCOL_VERSION = 1;

export const SIGN_LIMITS = {
  /** The longest a note's content may be, in characters. */
  contentChars: 8000,
  tags: 60,
  tagItems: 8,
  tagChars: 400,
  /**
   * A remembered site has no end (2026-12-04, the owner, from NSWP's list of what BitLogin narrowed for privacy): it
   * stays allowed until the user takes it back on Sites you allowed, or signs out of it there. Held as a date far
   * ahead (9999-12-31, in seconds), so everything that reads an end still can.
   */
  openUntil: 253402300799,
  /** A site let read private messages is asked again after seven days, however well BitLogin knows it (the owner, 2026-11-20). */
  messagesSec: 7 * 24 * 3600,
  /** A headset signed in with its own key (Way 2) is held to its grant's own end: thirty days for a site BitLogin knows. */
  grantSec: 30 * 24 * 3600,
  /** The same for a site BitLogin does not know: seven days. */
  unknownGrantSec: 7 * 24 * 3600,
  /** How long a site that is not remembered stays allowed while its page stays open, in seconds (§SW11). */
  visitSec: 12 * 3600,
  /** No more than this many signatures for one site in `perMs`. The same numbers as NSWP's own (kit 0.28.0). */
  burst: 3,
  perMs: 60_000,
  /** And no more than this many in an hour. */
  hourly: 20,
  /** Room passes are counted apart from notes (§SW16), so signing in does not use up a post: this many in `perMs`. */
  passBurst: 10,
  /**
   * And this many in an hour. As for the visitor's below (the owner, 2026-12-22; it was two and ten): somebody signed in
   * who goes through doors or loads a room again needs a pass each time, and met the old number.
   */
  passHourly: 120,
  /**
   * The same for the account signed in to BitLogin itself, and a family's guest, with nothing allowed for the site
   * (2026-12-22): more than anyone meets by walking between worlds under one address, as a guest there gets a new pass
   * at each load. A pass is good for four hours, so another gives a site little that the first didn't.
   */
  visitorPassBurst: 10,
  visitorPassHourly: 120
} as const;

/** "ordinary": allowed once the user has unlocked the signer for that site. "careful": only with their say each
 *  time (not built: refused). "never": refused, whatever anyone says. */
export type SignClass = "ordinary" | "careful" | "never";

/** What a site may have signed once the user has said yes to it: a note, and a reaction to one. */
export const ORDINARY_KINDS: readonly number[] = [1, 7];

/**
 * What is never signed for a site: private messages and their wrappings,
 * passes and room signals, anything that proves who someone is to a server
 * or a relay, wallet and remote-signer traffic, and application data, which
 * is where BitLogin keeps an account (kind 30078).
 */
export const NEVER_KINDS: readonly number[] = [4, 13, 14, 15, 1059, 1060, 13194, 22242, 23194, 23195, 24133, 27235, 27300, 27301, 30078];

/**
 * The careful kinds a world may have put to the person, each time, on a page of BitLogin's own (§SW20): a profile,
 * a deletion, and the list of relays they use. Not a follow list: a whole list signed for a site could unfollow
 * everyone, and following is done one person at a time (follows.ts). Nothing else that is "careful" is askable.
 */
export const ASKED_KINDS: readonly number[] = [0, 5, 10002];

/** How many times a site may put something to the person: this many in a minute, and this many in an hour. */
export const ASK_LIMITS = { burst: 2, perMs: 60_000, hourly: 10 } as const;
/**
 * Signed in means signed in (docs/no-allow.md, the owner 2026-12-16: "We can always add this back in later"): a world
 * with no grant kept for it signs as the account signed in to BitLogin itself, where its frame has BitLogin's own
 * storage. False puts the per-world Allow back in front of everything; grants and "Don't ask again" are kept.
 */
export const SIGNED_IN_MEANS_SIGNED_IN = true;
/** On screen; put away with money still on its way; or put away, and over or not known. */
export type HowItStands = "shown" | "paying" | "gone";
/** What came of a page asking for its question to be put away. */
export type PutAway = "closed" | "paying" | "none";
/** How long a question waits for the person before it is dropped, in milliseconds. */
export const ASK_WAIT_MS = 5 * 60_000;
/** A whole backlog's review alone (docs/agents-backlog.md): so long to read it, and then so long from the press. */
export const BRING_READ_MS = 15 * 60_000;
export const BRING_RUN_MS = 15 * 60_000;
/** How long the page and its signer wait for the answer to this request: for a whole backlog, with time to open and look first. */
export const backlogWait = (request: { op: string }): number => (request.op === "bring" ? BRING_READ_MS + BRING_RUN_MS + ASK_WAIT_MS : ASK_WAIT_MS);

export function signClass(kind: unknown): SignClass {
  if (typeof kind !== "number" || !Number.isInteger(kind) || kind < 0 || kind > 65535) return "never";
  if (NEVER_KINDS.includes(kind)) return "never";
  if (ORDINARY_KINDS.includes(kind)) return "ordinary";
  return "careful";
}

/** The tag the signer puts on everything it signs for a site: which site asked. A site can't leave it off. */
export const SITE_TAG = "nswp:world";

/** A site as it may be named in a tag or shown to someone: an http(s) origin, or "". */
export function cleanOrigin(input: unknown): string {
  if (typeof input !== "string" || input.length > 300) return "";
  try {
    const u = new URL(input);
    return (u.protocol === "https:" || u.protocol === "http:") && u.origin !== "null" ? u.origin : "";
  } catch {
    return "";
  }
}

/** A name as it may be shown: one line, nothing invisible that reorders or hides text, at most 48 characters. Cut, it ends in dots.
 * For showing only: what is written to a profile is checked against this, never made with it (worker/profileEdit.ts). */
export function cleanName(input: unknown): string {
  if (typeof input !== "string") return "";
  let out = "";
  for (const ch of input.slice(0, 400).normalize("NFC")) {
    const c = ch.codePointAt(0)!;
    const unseen = c <= 0x1f || (c >= 0x7f && c <= 0x9f) || (c >= 0x200b && c <= 0x200f) || (c >= 0x2028 && c <= 0x202f) || (c >= 0x2060 && c <= 0x206f) || c === 0xfeff;
    out += unseen ? " " : ch;
  }
  const chars = [...out.replace(/\s+/gu, " ").trim()];
  return chars.length > 48 ? `${chars.slice(0, 47).join("").trimEnd()}…` : chars.join("");
}

export interface UnsignedForSite {
  kind: number;
  created_at: number;
  tags: string[][];
  content: string;
}

/**
 * What a site asked to have signed, as it may be signed for that site: an
 * ordinary kind, its words within the limit, its tags tidied, and marked with
 * the site that asked. The time is the signer's own, never the site's. Null
 * for anything else.
 */
export function prepareForSite(input: unknown, site: string, nowSeconds: number): UnsignedForSite | null {
  return prepare(input, site, nowSeconds, (kind) => signClass(kind) === "ordinary");
}

/** The room pass's kind (NSWP-12; profile.ts ROOM_PASS_KIND). */
const PASS_KIND = 27300;
/**
 * Whether a room pass may be made for this signer (2026-11-25): for a world or a guest, and for an application only
 * where the set the user approved already signs the pass's kind. It widens nothing the person didn't read.
 */
export function passAllowed(app: { sign: readonly number[] } | null): boolean {
  return !app || app.sign.includes(PASS_KIND);
}

/**
 * What a guest account's signer signs with no press (docs/guest-accounts.md G4, the owner's word of 2026-11-25): a
 * note and a reaction, as any site may, and nothing else. Its bag (NSWP-17: kind 37308, `d` "bag") whole only at
 * BitPortal's own address, the family's own client (docs/bag-add.md, "A guest's whole bag", the owner's word of
 * 2026-12-02): a world could otherwise empty a guest's bag or fill it. A world puts one thing in with `bagAdd`.
 */
export const GUEST_BAG_KIND = 37308;
/** Where a guest's bag may be signed whole: the family's own client, by its exact address. */
export const GUEST_BAG_SITES: readonly string[] = ["https://portal.bitblocks.network", "https://bitportal.network", "https://www.bitportal.network"];
export function prepareForGuest(input: unknown, site: string, nowSeconds: number): UnsignedForSite | null {
  const e = input as { kind?: unknown; tags?: unknown } | null;
  const bag = GUEST_BAG_SITES.includes(site) && e?.kind === GUEST_BAG_KIND && Array.isArray(e.tags) && e.tags.some((t) => Array.isArray(t) && t[0] === "d") && e.tags.filter((t) => Array.isArray(t) && t[0] === "d").every((t) => (t as unknown[])[1] === "bag" && (t as unknown[]).length === 2);
  return prepare(input, site, nowSeconds, (kind) => signClass(kind) === "ordinary" || (kind === GUEST_BAG_KIND && bag));
}

/**
 * The same, for a careful kind that may be put to the person (§SW20). It signs nothing and allows nothing: it is
 * what BitLogin's own page will show them, word for word, and what is signed if they say yes there.
 */
export function prepareAsked(input: unknown, site: string, nowSeconds: number): UnsignedForSite | null {
  return prepare(input, site, nowSeconds, (kind) => signClass(kind) === "careful" && ASKED_KINDS.includes(kind as number));
}

function prepare(input: unknown, site: string, nowSeconds: number, kindAllowed: (kind: unknown) => boolean): UnsignedForSite | null {
  const origin = cleanOrigin(site);
  if (!origin || !input || typeof input !== "object") return null;
  const e = input as { kind?: unknown; content?: unknown; tags?: unknown };
  if (!kindAllowed(e.kind)) return null;
  if (typeof e.content !== "string" || [...e.content].length > SIGN_LIMITS.contentChars) return null;
  if (!Array.isArray(e.tags) || e.tags.length > SIGN_LIMITS.tags) return null;
  const tags: string[][] = [];
  for (const tag of e.tags) {
    if (!Array.isArray(tag) || tag.length === 0 || tag.length > SIGN_LIMITS.tagItems) return null;
    if (!tag.every((item) => typeof item === "string" && item.length <= SIGN_LIMITS.tagChars)) return null;
    // The mark is the signer's to write. A site's own is dropped, whatever it says.
    if (tag[0] === SITE_TAG) continue;
    tags.push([...(tag as string[])]);
  }
  tags.push([SITE_TAG, origin]);
  return { kind: e.kind as number, created_at: Math.floor(nowSeconds), tags, content: e.content };
}

export interface SignGate {
  /** Whether another signature may be made for this site now. Counts it if so. `now` is in milliseconds. */
  take(now: number): boolean;
  /** How long until `take` says yes again, in milliseconds. 0: it would now. Counts nothing. */
  wait(now: number): number;
  /** When the counted signatures were made, to keep across a page load. */
  times(): number[];
}

/**
 * One site's signatures, counted: a site the user said yes to still can't
 * pour notes out under their name. `already` is what was counted before this
 * page was loaded, so that loading the page again is not a way round it.
 */
export function createSignGate(limits: { burst: number; perMs: number; hourly: number } = SIGN_LIMITS, already: number[] = []): SignGate {
  let times: number[] = already.filter((t) => typeof t === "number" && Number.isFinite(t));
  return {
    times: () => [...times],
    wait(now) {
      // The one that has to be `ms` old first, for fewer than `most` to be left within that time.
      const until = (most: number, ms: number) => (times.filter((t) => now - t < ms).sort((a, b) => b - a)[most - 1] ?? -Infinity) + ms - now;
      return Math.max(0, until(limits.hourly, 3_600_000), until(limits.burst, limits.perMs));
    },
    take(now) {
      times = times.filter((t) => now - t < 3_600_000);
      if (times.length >= limits.hourly) return false;
      if (times.filter((t) => now - t < limits.perMs).length >= limits.burst) return false;
      times.push(now);
      return true;
    }
  };
}

// ---- What a site and the signer say to each other: `{ nswp: "nswp-signer", v: 1, t, ... }`.

/** The one file server a site may ask about with `driveHashes`, by the site: its own, and no other. */
export const DRIVE_HASH_SERVERS: Readonly<Record<string, string>> = { "https://relay.bitblocks.network": "https://blossom.bitblocks.network" };
/** At most this many hashes in an answer. */
export const DRIVE_HASHES_MOST = 5000;

/** A selling service's order id, as BitUnlock gives them. */
export const ORDER_ID = /^order_[A-Za-z0-9_-]{12,80}$/u;

export type SignerRequest =
  | { t: "state"; id: string }
  /** Does a payment or a note of this page's still stand in BitLogin's window? Answered `standing` (openAsk.ts). */
  | { t: "standing"; id: string }
  /** "Not now", pressed in the page's own menu: put BitLogin's question to this page away. Answered `putAway` (openAsk.ts). */
  | { t: "notNow"; id: string }
  | { t: "lock"; id: string }
  | { t: "sign"; id: string; event: unknown }
  // Put to the person each time, on a page of BitLogin's own (§SW20). Answered "asking" at once, and later
  // "signed" / "wallet" or "refused", under the same id, once they have answered there.
  /** A careful kind: a profile, a deletion, a relay list. */
  | { t: "propose"; id: string; event: unknown }
  /** Carrying a guest from BitPortal's old address to its new one (embedded/carry.ts): BitPortal's own pages only. */
  | { t: "carryReady"; id: string }
  | { t: "carrySeal"; id: string; to: string }
  | { t: "carryOpen"; id: string; sealed: { senderPublicKey: string; payload: string } }
  /** A look, by parts only (docs/look-signed-once.md): BitLogin builds every tag, and the person presses on its page. */
  | { t: "look"; id: string; look: unknown; model?: unknown }
  /** An item the person makes (the Forge, 2026-12-16): its description, and its files as bytes or addresses (itemAsk.ts). */
  | { t: "item"; id: string; item: unknown; model: unknown; thumb?: unknown }
  /** A wallet connection for this world to use. */
  | { t: "wallet"; id: string }
  /** A Lightning invoice, paid from the person's own ecash wallet if they say so (docs/ecash.md). The site never sees the wallet. */
  | { t: "pay"; id: string; invoice: string }
  /**
   * A tip of this many sats (docs/paying.md): to a person, by their key, or with no `to`, to the site itself. The
   * site names no invoice and no address: BitLogin's page finds the lightning address and pays only what was asked.
   */
  | { t: "tip"; id: string; to?: string; sats: number }
  /** Buy what a listing sells, by its coordinate. BitLogin's page runs the purchase; the site learns the receipt. */
  | { t: "buy"; id: string; listing: string }
  /**
   * Change one person on this world's guest list or block list (embedded/guests.ts): the newest list the world found
   * (or null, with `none` where it found none and says so), and the one change. BitLogin's page shows it in words,
   * every time, and builds the new list itself.
   */
  | { t: "guests"; id: string; world: string; list: unknown | null; change: GuestChange; key: string; none: boolean }
  /** Does the person hold a receipt for this listing? Answered at once, with no question, and only for a listing that is this site's own. */
  /** One listing, or several (`listings`): answered only for what is named, never for anything else held. */
  | { t: "have"; id: string; listing?: string; listings?: string[] }
  /**
   * Which of the person's Drive files are on this site's own file server, by hash only (the Drive everywhere,
   * 2026-12-17): so the site's own file list can leave out what the Drive already shows. Only for a site allowed in,
   * only for the one server DRIVE_HASH_SERVERS names for it, which already knows who uploaded what there.
   */
  | { t: "driveHashes"; id: string }
  | { t: "backlog"; id: string; request: BacklogRequest }
  // Files (docs/files.md). The person's own file browser is shown: the site sees none of it.
  /** Offer a file to be saved in the person's files: in this site's own folder, unless they choose another. */
  | { t: "file-save"; id: string; name: string; type: string; bytes: Uint8Array; private: boolean }
  /** Ask the person for one of their files. They choose it, or say no. */
  | { t: "file-pick"; id: string }
  /** A room pass for this site, naming the given session key (§SW16). Everything else in it is the signer's. */
  | { t: "pass"; id: string; session: string }
  // What a world keeps for its visitor (NSWP-12; saves.ts). Not for an application.
  /** Keep this for me. The world gives a slot's name and the words; where it is kept is the signer's to say. */
  | { t: "save"; id: string; slot: string; data: string }
  /** Where is my save in this slot kept? So the world can ask a relay for it. */
  | { t: "find"; id: string; slot: string }
  /** Open this save, which a relay gave me. Opened only if it is this world's. */
  | { t: "open"; id: string; event: unknown }
  /**
   * Send this record, signed for this page in the last ten minutes, to BitRelay, signed in there as the person: only so
   * does it use the room they claimed (docs/bitrelay-enroll.md). Puts no question. The page is never given the sign-in.
   */
  | { t: "relayPublish"; id: string; event: unknown }
  // From an application (§SW9). A world sends none of these.
  /** What the application would like to be approved for. Shown in the window the next time it is opened. */
  | {
      t: "want";
      id: string;
      permissions: AppPermissions;
      /**
       * The client waits through "asking" on `read` and `sign` (docs/no-allow.md NA9). At a BitBlocks address, only such a
       * client is asked about a wallet record or a deletion; an older one, which would take the question for a refusal,
       * is refused them.
       */
      asks?: true;
    }
  // From a world that would be let do more than a note and a reaction (NSWP-10, "Asking for more"; follows.ts).
  /** By name, from a short closed list. It approves nothing: the window shows it, in BitLogin's words. */
  | { t: "wantMore"; id: string; more: WorldMore[]; /** And a folder of its own in the person's files (ownFrame.ts). */ own?: true }
  | OwnRequest
  /**
   * A world asking, before its first sign-in, to be offered its whole family (docs/site-family.md SF4a): every site
   * under its domain. Written as BitLogin writes a family, or "" where it isn't one. It approves nothing: the signer
   * takes it only for its own family, one BitLogin knows, and the window offers it beside "Just this one".
   */
  /**
   * A headset asking to be signed in from a phone (docs/pair-a-headset.md): the signer answers `pairing` with a code
   * and an address to show, then `paired`, or `pairing-expired`. Only where nobody is signed in, or it is a guest.
   */
  | { t: "pair"; id: string }
  /**
   * VR way (NSWP everything-in-vr; names given): where the person chose it at the pairing, the world's kit draws the
   * wallet and files from these. Money and files move only after a `confirm` the signer makes, `confirmed` by the kit.
   */
  | { t: "walletState"; id: string }
  | { t: "walletReceive"; id: string; sats: number; mint?: string }
  | { t: "walletClaim"; id: string; quote: string }
  | { t: "walletSend"; id: string; invoice: string }
  | { t: "walletToken"; id: string; sats: number }
  | { t: "walletTake"; id: string; token: string }
  | { t: "filesList"; id: string }
  | { t: "fileOpen"; id: string; file: string }
  | { t: "fileSave"; id: string; name: string; type: string; bytes: Uint8Array; private: boolean }
  | { t: "confirmed"; id: string; confirm: string; yes: boolean; /** For a `pick`: the one file chosen, by its id. */ file?: string; /** For an `allow`: the press, and the account chosen by its number. */ answer?: "allow" | "no"; account?: number }
  | { t: "vrOff"; id: string }
  /** Allow in VR (docs/vr-way.md): the press that needs a say, after `want`. Answered with BitLogin's card, or `refused`. */
  | { t: "allow"; id: string }
  | { t: "pairCancel"; id: string }
  | { t: "wantFamily"; id: string; family: string; /** And a guest account, where nobody is signed in here (docs/guest-accounts.md). */ guest?: true }
  /** Follow or unfollow one person: the visitor's newest follow list as the world found it (or null), and the one change. */
  | { t: "follow"; id: string; list: unknown; add?: string; remove?: string }
  // One thing the world offers, put in the visitor's bag (bag.ts). `bag` is their bag as the world found it, weighed
  // only as a newer one than relays gave; it is never signed as handed over.
  | { t: "bagAdd"; id: string; item: string; bag?: unknown }
  /** A score on one of a world's boards (NSWP-15; scores.ts). For any world its visitor allowed: less than a note. */
  | { t: "score"; id: string; world: string; board: string; score: number; /** What the board is called. */ title?: string; /** "time" where the score counts thousandths of a second. */ format?: "time" }
  /** An achievement held in a world (NSWP-16; achievements.ts). For any world its visitor allowed, as a score is. */
  | { t: "achieve"; id: string; world: string; achievement: string; title: string }
  // Private messages, for a world let do that by name (NSWP-14; messages.ts).
  /** Write a message to this reader with these words, and seal it to them and to its writer. */
  | { t: "seal"; id: string; to: string; text: string }
  /** Open this wrap (kind 1059), which a relay gave me. */
  | { t: "unwrap"; id: string; event: unknown }
  /**
   * Your sessions relay (docs/sessions-relay.md), for a world served from the relay's own address only: its sign-in
   * (the signer builds the 22242 from these two), a message to a session that announced itself, and a wrap opened.
   */
  | { t: "sessionsAuth"; id: string; relay: string; challenge: string }
  /** Messages signing in to a relay that asked (docs/message-relay-sign-in.md): the signer builds the 22242. */
  | { t: "messagesAuth"; id: string; relay: string; challenge: string }
  /**
   * A comment straight to the person's own agents (NSWP-19; embedded/agents.ts), for a world on BitLogin's list: the
   * sessions there are; the yes asked for, on BitLogin's own page; one comment sent; and where comments stand.
   */
  | { t: "agents"; id: string }
  | { t: "agentsAllow"; id: string; /** For starting new chats too, from the press that starts one. */ start?: true }
  | { t: "agentsSend"; id: string; to: string; comment: object; points?: number; /** Leave to build, read whole by the worker. */ build?: unknown }
  | { t: "agentsComments"; id: string; ids: string[] }
  | { t: "sessionsSeal"; id: string; to: string; text: string; replyTo?: string }
  | { t: "sessionsOpen"; id: string; event: unknown }
  /** Sign the list of where their messages reach them, naming these relays. */
  | { t: "reach"; id: string; relays: string[] }
  | { t: "encrypt"; id: string; peer: string; text: string; scheme: "nip44" | "nip04" }
  | { t: "decrypt"; id: string; peer: string; text: string; scheme: "nip44" | "nip04" }
  | { t: "read"; id: string; event: unknown };

export type SignerReply =
  | { t: "ready" }
  | {
      t: "state";
      supportsBacklogImport?: true;
      supportsBacklogBring?: true;
      /** This world's records can be sent to BitRelay as the person: `relayPublish` is a request here. Never a guest's, nor an application's. */
      supportsRelayPublish?: true;
      id?: string;
      unlocked: boolean;
      pubkey?: string;
      name?: string;
      picture?: string;
      about?: string;
      /** The wide picture of their profile (kind 0's `banner`), by the picture's rules. Never a guest's. */
      banner?: string;
      until?: number;
      remembered?: boolean;
      /** Only where nothing is kept for the site and none is needed (docs/no-allow.md): whether a page loaded again knows them. False: not known. */
      stays?: boolean;
      permissions?: AppPermissions;
      /** What a world was let do beyond a note and a reaction, by name. */
      more?: (WorldMore | typeof OWN_FILES)[];
      /** What a world can ask this signer to be let do, by name, said locked or unlocked: so it asks for nothing there is no question for. */
      offers?: (WorldMore | typeof OWN_FILES)[];
      /** This world can send comments to the person's agents, once they said yes (embedded/agents.ts): `agents` is a request here. */
      agents?: true;
      /** Way 2: this headset holds a key of its own; its passes come with the account's grant (`device` in `signed`). */
      device?: true;
      /** VR way, chosen at the pairing: what the world's kit may draw in VR from this frame's answers. */
      vr?: string[];
      /**
       * Allow in VR (docs/vr-way.md): this frame answers `allow` with its card, and the kit may draw it in a headset.
       * Only to worlds of a family whose code is ours, signed in by the family's grant a phone pairing made with the VR
       * way chosen. Every other site's Allow is the window's.
       */
      allowInVr?: true;
      /** In answer to `want` only: whether that set may be shown to the user at this address. False approves
       *  nothing and true approves nothing: it says whether asking is worth it. */
      taken?: boolean;
      /** In answer to a `want` for a family only: whether the window will offer it. Approves nothing. */
      familyTaken?: boolean;
      /**
       * Who the visitor is, where nothing is allowed here yet: the person signed in to BitLogin, by public key and name
       * (docs/storage-access.md SA8). Only where they let BitLogin's frame have its own storage ("Stay signed in across
       * worlds"). It lets the world do nothing as them: acting is asked for (Allow).
       */
      known?: { pubkey: string; name?: string; picture?: string };
      /** In answer to a `want` for a guest: whether this signer is, or will be, a guest here (docs/guest-accounts.md). */
      guestTaken?: boolean;
      /** This signer is a guest account: made by BitLogin for a visitor who arrived signed out, not yet secured. */
      guest?: true;
    }
  | { t: "signed"; id: string; event: NostrEvent; /** An item or look whose files were saved at the press: where each is, by what it is in the note ("model", "thumb", "sound boom"). */ files?: Record<string, { url: string; sha256: string }>; /** Way 2: a pass signed by the headset's own key, with the account's grant for it (kind 27305). */ device?: NostrEvent }
  /** A pairing under way: the code and address to show, until when, and, once a phone found it, its number. */
  | { t: "pairing"; id: string; code: string; url: string; expires: number; number?: number }
  /** The phone signed this headset in: the signer is unlocked, and says so in `state` too. */
  | { t: "paired"; id: string }
  /** The code ran out, the phone said no (a wrong number, or "Not this one"), or pairing is paused: `why` says which. */
  | { t: "pairing-expired"; id: string; why?: "refused" | "paused" }
  /** Answers `propose` and `wallet` at once: the question is waiting for the person. Show BitLogin's panel or window. */
  | { t: "asking"; id: string }
  /** Answers `wallet`, once the person agreed: the connection this world may use. */
  | { t: "wallet"; id: string; uri: string }
  /** Answers `pay`, once it was paid: the proof of payment, where the mint gave one. Nothing about the wallet. */
  | { t: "paid"; id: string; preimage?: string }
  /** Answers `buy`, once bought (or already held): the receipt, whole, and what the purchase delivers, where it delivers something. */
  | { t: "bought"; id: string; receipt: NostrEvent; delivery?: string }
  /**
   * Answers `buy` where money went and there is no receipt this site can be given (docs/paying.md PY16): part paid, or
   * paid in full with the service not unlocking yet, or a receipt that didn't check out. Never "refused" after money
   * moved: the site must not ask the person to pay again. `order` is the service's order id, where BitLogin's page had it.
   * `unsure`: nobody knows whether any of it was paid.
   */
  | { t: "unconfirmed"; id: string; order?: string; unsure?: true }
  /** Answers `have`: the receipt held for that listing. */
  | { t: "receipt"; id: string; receipt: NostrEvent }
  /** Answers `have`: none is held that this site may be told of. */
  | { t: "none"; id: string }
  /** Carrying a guest (embedded/carry.ts): the new side's one-time key, the old side's sealed box, the guest kept. */
  | { t: "carryTo"; id: string; to: string }
  | { t: "carrySealed"; id: string; sealed: { senderPublicKey: string; payload: string } }
  | { t: "carried"; id: string; pubkey: string }
  /** Answers `have` with `listings`: the receipts held among those named, one per listing at most, and nothing else. */
  | { t: "receipts"; id: string; receipts: NostrEvent[] }
  /** Answers `driveHashes`: hashes, nothing else. */
  | { t: "hashes"; id: string; hashes: string[] }
  | { t: "backlog-result"; id: string; result: BacklogResult }
  /** Answers `file-save`, once saved: the name it was given, and where anyone can fetch it if the person kept it public. Not where it is. */
  | { t: "file-saved"; id: string; name: string; size: number; private: boolean; url?: string }
  /** Answers `file-pick`: the one file the person chose. */
  | { t: "file"; id: string; name: string; type: string; bytes: Uint8Array; url?: string }
  | { t: "text"; id: string; text: string }
  /** Answers `seal`: the message as written (never signed), and its two seals: for the reader, then for the writer. */
  | { t: "sealed"; id: string; message: WrittenMessage; seals: [NostrEvent, NostrEvent] }
  /** Answers `sessionsSeal`: the message as written (never signed), and its two seals: for the session, then for the writer. */
  | { t: "sessionsSealed"; id: string; message: SessionsMessage; seals: [NostrEvent, NostrEvent] }
  /** Answers `sessionsOpen`: a message of the threads. Anything else is refused, with `why: "not-sessions"` where it was a wrap but not theirs. */
  | { t: "sessionsMessage"; id: string; message: SessionsMessage }
  /** About a site's own worlds in the person's files (ownFrame.ts). */
  | OwnReply
  /** Answers `agents`: the person's computers and the sessions on them that take a comment. */
  | ({ t: "agents"; id: string } & SessionsForWorld)
  /** Answers `agentsAllow`: this world may, by the person's own yes. */
  | { t: "agents-allowed"; id: string }
  /** Answers `agentsSend`: the comment's id, and where it stands. */
  | { t: "agents-sent"; id: string; comment: CommentState }
  /** Answers `agentsComments`: those this world sent from this browser, where each stands. */
  | { t: "agents-comments"; id: string; comments: CommentState[] }
  /** Said by itself: the list, or a comment's step, has changed. Says nothing else. */
  | { t: "agents-changed" }
  /** Answers `unwrap`: the message that was inside. */
  | { t: "message"; id: string; message: ReadMessage }
  /** Answers `find`: the `d` of this world's save in that slot. */
  | { t: "found"; id: string; d: string }
  /** Answers `relayPublish`: BitRelay has it (`ok`), its own words (`said`), or why it wasn't sent. */
  | ({ t: "relayPublished"; id: string } & RelaySent)
  /** Answers `open`: what was kept, in which slot, and when. */
  | { t: "opened"; id: string; slot: string; data: string; at: number }
  | { t: "refused"; id: string; /** Words a world can show, where there are some: "Do this from your phone." */ words?: string; /** For `bagAdd` only: the bag is full, the bag couldn't be read, the item isn't one to add, or try later. */ why?: AgentsRefusal | BagRefusal | LookRefusal | ItemRefusal | CarryRefusal | "not-sessions" | /** For `sign` and `pass`: the browser couldn't write the count. ("slow", there too: asked too often, try in a minute.) */ "unsaved" | /** The person's own no, with nothing paid: the only one that is certain. */ "declined" | /** ("slow", to one of those: this site asked too often, so the person was never asked, and nothing was paid.) To a question put to the person: an earlier one still stands in BitLogin's window, and goes on. */ "open" | /** It was pressed, and how it ended isn't known: it may have been paid. */ "unclear" | /** They said yes, it couldn't be done, and nothing was. Never said of money. */ "failed" }
  | { t: "standing"; id: string; open: boolean }
  /** Answers `notNow`: put away, and the question itself answered under its own id; staying, since money may be on its way; or there was none. */
  | { t: "putAway"; id: string; how: PutAway }
  /** Answers `bagAdd`: the visitor's bag with that item in it, signed, for the world to publish. `had`: it was there already, and this is their bag as it is. */
  | { t: "bagAdded"; id: string; event: NostrEvent; had?: true }
  // VR way's answers (NSWP everything-in-vr; names given). Amounts are BitLogin's own reading.
  | { t: "wallet-state"; id: string; balance: number; mints: { mint: string; sats: number }[]; claimed?: boolean }
  | { t: "invoice"; id: string; invoice: string; quote: string; sats: number }
  | { t: "token"; id: string; token: string }
  | { t: "files"; id: string; files: { id: string; name: string; size: number; type: string; private: boolean; folder: string }[] }
  /** Put to the kit to draw, and answered by its press (`confirmed`), once, after the press guard and within a minute. */
  /**
   * Allow in VR (docs/vr-way.md): BitLogin's card, worked out whole by this frame, for the kit to draw. Every word is
   * BitLogin's own; the site is the one the browser reported. The press comes back as `confirmed` with `answer` and the
   * account's number.
   */
  | { t: "confirm"; id: string; confirm: string; what: "allow"; site: string; lines: { group: string; words: string; sensitive?: boolean }[]; accounts: { n: number; name: string; short: string; picture?: string }[]; chosen: number }
  | { t: "confirm"; id: string; confirm: string; what: "pay" | "take" | "save" | "buy" | "have" | "pick" | "sign" | "list"; /** A note to sign, or a list to change: BitLogin's own words for it. */ warning?: string; words?: string[]; starting?: boolean; sats?: number; fee?: number; mint?: string; name?: string; size?: number; private?: boolean; /** A purchase: what it is, who sells it, each part of its price, and through which service. */ title?: string; seller?: string; sellerKey?: string; total?: number; service?: string; lasts?: number; lines?: { role: string; sats: number; paid: boolean; label?: string }[]; /** A pick: the files to choose one of. */ files?: { id: string; name: string; size: number; type: string; private: boolean; folder: string }[] };

const ID = /^[0-9a-z-]{1,40}$/iu;
const HEX64 = /^[0-9a-f]{64}$/u;

export const signerMessage = (reply: SignerReply): Record<string, unknown> => ({ nswp: SIGNER_PROTOCOL, v: PROTOCOL_VERSION, ...reply });

/** Read what a site sent the signer. Null for anything else. The event itself is checked by `prepareForSite`. */
export function readSignerRequest(data: unknown): SignerRequest | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  if (d.nswp !== SIGNER_PROTOCOL || d.v !== PROTOCOL_VERSION || typeof d.id !== "string" || !ID.test(d.id)) return null;
  if (d.t === "backlog") {
    const request = readBacklog(d.request);
    return request ? { t: "backlog", id: d.id, request } : null;
  }
  if (d.t === "state") return { t: "state", id: d.id };
  if (d.t === "standing") return { t: "standing", id: d.id };
  if (d.t === "notNow") return { t: "notNow", id: d.id };
  if (d.t === "carryReady") return { t: "carryReady", id: d.id };
  if (d.t === "carrySeal" && typeof d.to === "string" && /^[0-9a-f]{64}$/u.test(d.to)) return { t: "carrySeal", id: d.id, to: d.to };
  if (d.t === "carryOpen" && readCarried(d.sealed)) return { t: "carryOpen", id: d.id, sealed: readCarried(d.sealed)! };
  if (d.t === "pair") return { t: "pair", id: d.id };
  // VR way's asks: read here as any ask is; whether VR way is on, and the confirm, are the signer's.
  if (d.t === "walletState" || d.t === "filesList" || d.t === "vrOff") return { t: d.t, id: d.id };
  if (d.t === "walletReceive" && cleanSats(d.sats)) return { t: "walletReceive", id: d.id, sats: cleanSats(d.sats)!, ...(typeof d.mint === "string" && d.mint.length <= 300 ? { mint: d.mint } : {}) };
  if (d.t === "walletClaim" && typeof d.quote === "string" && d.quote.length > 0 && d.quote.length <= 200) return { t: "walletClaim", id: d.id, quote: d.quote };
  if (d.t === "walletSend" && cleanInvoice(d.invoice)) return { t: "walletSend", id: d.id, invoice: cleanInvoice(d.invoice) };
  if (d.t === "walletToken" && cleanSats(d.sats)) return { t: "walletToken", id: d.id, sats: cleanSats(d.sats)! };
  if (d.t === "walletTake" && typeof d.token === "string" && /^cashu[AB][A-Za-z0-9_\-=+/]{10,20000}$/u.test(d.token.trim())) return { t: "walletTake", id: d.id, token: d.token.trim() };
  if (d.t === "fileOpen" && typeof d.file === "string" && /^[A-Za-z0-9_-]{1,80}$/u.test(d.file)) return { t: "fileOpen", id: d.id, file: d.file };
  if (d.t === "fileSave") {
    const offered = readOfferedFile(d);
    return offered ? { t: "fileSave", id: d.id, ...offered, private: d.private !== false } : null;
  }
  if (d.t === "confirmed" && typeof d.confirm === "string" && /^[0-9a-f]{24}$/u.test(d.confirm))
    return {
      t: "confirmed",
      id: d.id,
      confirm: d.confirm,
      yes: d.yes === true,
      ...(typeof d.file === "string" && d.file.length > 0 && d.file.length <= 200 ? { file: d.file } : {}),
      // An Allow's press: only a choice among what was offered, by its number. No text.
      ...(d.answer === "allow" || d.answer === "no" ? { answer: d.answer } : {}),
      ...(Number.isInteger(d.account) && (d.account as number) >= 1 && (d.account as number) <= 99 ? { account: d.account as number } : {})
    };
  if (d.t === "allow") return { t: "allow", id: d.id };
  if (d.t === "pairCancel") return { t: "pairCancel", id: d.id };
  if (d.t === "lock") return { t: "lock", id: d.id };
  if (d.t === "sign" && d.event && typeof d.event === "object") return { t: "sign", id: d.id, event: d.event };
  if (d.t === "propose" && d.event && typeof d.event === "object") return { t: "propose", id: d.id, event: d.event };
  // A look: read past 4 KB by nobody. What its parts are is the signer's to read (look.ts), so it can say why.
  if (d.t === "look" && d.look && typeof d.look === "object") {
    let size = 0;
    try {
      // A model given as bytes (itemAsk.ts) is held to the file limit there: only what is said about it counts here.
      size = JSON.stringify({ look: d.look, model: d.model, }, (key, value) => (key === "bytes" ? 0 : value)).length;
    } catch {
      return null;
    }
    return size <= 4096 ? { t: "look", id: d.id, look: d.look, ...(d.model !== undefined ? { model: d.model } : {}) } : null;
  }
  // An item: its description read past 64 KB by nobody, its files' bytes apart (each held to the file limit there).
  if (d.t === "item" && d.item && typeof d.item === "object" && !Array.isArray(d.item)) {
    let size = 0;
    try {
      size = JSON.stringify({ item: d.item, model: d.model, thumb: d.thumb }, (key, value) => (key === "bytes" ? 0 : value)).length;
    } catch {
      return null;
    }
    return size <= 65_536 ? { t: "item", id: d.id, item: d.item, model: d.model, ...(d.thumb !== undefined ? { thumb: d.thumb } : {}) } : null;
  }
  if (d.t === "wallet") return { t: "wallet", id: d.id };
  if (d.t === "pay" && cleanInvoice(d.invoice)) return { t: "pay", id: d.id, invoice: cleanInvoice(d.invoice) };
  if (d.t === "tip" && cleanSats(d.sats) && (d.to === undefined || (typeof d.to === "string" && HEX64.test(d.to)))) return { t: "tip", id: d.id, sats: cleanSats(d.sats), ...(typeof d.to === "string" ? { to: d.to } : {}) };
  if (d.t === "guests" && typeof d.world === "string" && d.world.startsWith("37300:") && isListSubject(d.world) && GUEST_CHANGES.includes(d.change as GuestChange) && typeof d.key === "string" && HEX64.test(d.key) && (d.list === null || (!!d.list && typeof d.list === "object"))) {
    return { t: "guests", id: d.id, world: d.world, list: d.list, change: d.change as GuestChange, key: d.key, none: d.none === true };
  }
  if (d.t === "have" && Array.isArray(d.listings)) {
    const named = d.listings.map(cleanCoordinate);
    if (named.length === 0 || named.length > HAVE_MOST || named.some((c) => !c)) return null;
    return { t: "have", id: d.id, listings: [...new Set(named as string[])] };
  }
  if ((d.t === "buy" || d.t === "have") && cleanCoordinate(d.listing)) return { t: d.t, id: d.id, listing: cleanCoordinate(d.listing) };
  if (d.t === "driveHashes") return { t: "driveHashes", id: d.id };
  if (d.t === "file-pick") return { t: "file-pick", id: d.id };
  if (d.t === "file-save") {
    const offered = readOfferedFile(d);
    return offered ? { t: "file-save", id: d.id, ...offered, private: d.private !== false } : null;
  }
  if (d.t === "pass" && typeof d.session === "string" && HEX64.test(d.session)) return { t: "pass", id: d.id, session: d.session };
  if (d.t === "save" && cleanSlot(d.slot) && fitsInSave(d.data)) return { t: "save", id: d.id, slot: cleanSlot(d.slot), data: d.data };
  if (d.t === "find" && cleanSlot(d.slot)) return { t: "find", id: d.id, slot: cleanSlot(d.slot) };
  if ((d.t === "open" || d.t === "relayPublish") && d.event && typeof d.event === "object") return { t: d.t, id: d.id, event: d.event };
  // A world asking for more, by name. A message that carries a permission set is an application's, below.
  if (d.t === "want" && d.permissions === undefined && Array.isArray(d.more)) return { t: "wantMore", id: d.id, more: cleanMore(d.more), ...(d.more.includes(OWN_FILES) ? { own: true as const } : {}) };
  // A world asking for its family, and nothing else with it.
  if (d.t === "want" && d.permissions === undefined && d.more === undefined && d.family !== undefined) return { t: "wantFamily", id: d.id, family: readFamily(d.family), ...(d.guest === true ? { guest: true as const } : {}) };
  if (d.t === "bagAdd") return itemCoordinate(d.item) ? { t: "bagAdd", id: d.id, item: itemCoordinate(d.item), ...(d.bag && typeof d.bag === "object" ? { bag: d.bag } : {}) } : null;
  if (d.t === "follow" && (d.list === null || (!!d.list && typeof d.list === "object"))) {
    const add = typeof d.add === "string" && HEX64.test(d.add);
    const remove = typeof d.remove === "string" && HEX64.test(d.remove);
    if (add === remove) return null;
    return { t: "follow", id: d.id, list: d.list, ...(add ? { add: d.add as string } : { remove: d.remove as string }) };
  }
  if (d.t === "score" && worldCoordinate(d.world) && cleanBoard(d.board) && cleanScore(d.score) !== null) return { t: "score", id: d.id, world: worldCoordinate(d.world), board: cleanBoard(d.board), score: cleanScore(d.score)!, ...(cleanBoardTitle(d.title) ? { title: cleanBoardTitle(d.title) } : {}), ...(d.format === "time" ? { format: "time" as const } : {}) };
  if (d.t === "achieve" && worldCoordinate(d.world) && cleanAchievementId(d.achievement) && cleanTitle(d.title)) {
    return { t: "achieve", id: d.id, world: worldCoordinate(d.world), achievement: cleanAchievementId(d.achievement), title: cleanTitle(d.title) };
  }
  if (d.t === "seal" && typeof d.to === "string" && HEX64.test(d.to) && cleanMessage(d.text)) return { t: "seal", id: d.id, to: d.to, text: cleanMessage(d.text) };
  if (d.t === "unwrap" && d.event && typeof d.event === "object") return { t: "unwrap", id: d.id, event: d.event };
  if (d.t === "messagesAuth" && typeof d.relay === "string" && d.relay.length <= 200 && typeof d.challenge === "string" && d.challenge.length >= 1 && d.challenge.length <= 256)
    return { t: "messagesAuth", id: d.id, relay: d.relay, challenge: d.challenge };
  if (typeof d.t === "string" && d.t.startsWith("own-")) return readOwnRequest(d as Record<string, unknown>, d.id);
  if (d.t === "agents") return { t: d.t, id: d.id };
  if (d.t === "agentsAllow") return { t: d.t, id: d.id, ...(d.start === true ? { start: true as const } : {}) };
  // Read whole by the worker, strictly: here only that there is one, and how many points it had.
  if (d.t === "agentsSend" && typeof d.to === "string" && AGENT_HANDLE.test(d.to) && d.comment && typeof d.comment === "object" && (d.points === undefined || (typeof d.points === "number" && Number.isInteger(d.points) && d.points > 0)))
    return { t: "agentsSend", id: d.id, to: d.to, comment: d.comment, ...(typeof d.points === "number" ? { points: d.points } : {}), ...((d as { build?: unknown }).build !== undefined ? { build: (d as { build?: unknown }).build } : {}) };
  if (d.t === "agentsComments" && Array.isArray(d.ids) && d.ids.length >= 1 && d.ids.length <= AGENTS_LIMITS.asked && d.ids.every((c) => typeof c === "string" && COMMENT_ID.test(c))) return { t: "agentsComments", id: d.id, ids: d.ids as string[] };
  if (d.t === "sessionsAuth" && typeof d.relay === "string" && d.relay.length <= 300 && typeof d.challenge === "string" && d.challenge.length >= 1 && d.challenge.length <= 256)
    return { t: "sessionsAuth", id: d.id, relay: d.relay, challenge: d.challenge };
  if (d.t === "sessionsSeal" && typeof d.to === "string" && HEX64.test(d.to) && typeof d.text === "string" && d.text.trim() !== "" && d.text.length <= 64_000 && (d.replyTo === undefined || (typeof d.replyTo === "string" && HEX64.test(d.replyTo))))
    return { t: "sessionsSeal", id: d.id, to: d.to, text: d.text, ...(typeof d.replyTo === "string" ? { replyTo: d.replyTo } : {}) };
  if (d.t === "sessionsOpen" && d.event && typeof d.event === "object") return { t: "sessionsOpen", id: d.id, event: d.event };
  if (d.t === "reach" && Array.isArray(d.relays) && d.relays.length <= 8 && d.relays.every((r) => typeof r === "string" && r.length <= 200)) return { t: "reach", id: d.id, relays: d.relays as string[] };
  if (d.t === "want") {
    const permissions = readPermissions(d.permissions);
    return permissions ? { t: "want", id: d.id, permissions, ...(d.asks === true ? { asks: true as const } : {}) } : null;
  }
  if ((d.t === "encrypt" || d.t === "decrypt") && typeof d.peer === "string" && HEX64.test(d.peer) && typeof d.text === "string" && d.text.length <= 200_000) {
    return { t: d.t, id: d.id, peer: d.peer, text: d.text, scheme: d.scheme === "nip04" ? "nip04" : "nip44" };
  }
  if (d.t === "read" && d.event && typeof d.event === "object") return { t: "read", id: d.id, event: d.event };
  return null;
}

// ---- What BitLogin's window and its own signer say to each other, across the asking site's page. Only ever
// delivered between two pages of this origin: the browser sees to that, and each side checks it.

export type HandoffMessage =
  /** Window to every frame of the page that opened it: "is one of you mine?" */
  | { t: "hello"; nonce: string }
  /** Signer to window: which site embeds it (as the browser says), a throwaway key to seal the hand-off to, and
   *  what that site said it wants, if it is an application (§SW9). */
  | { t: "frame"; nonce: string; world: string; recipient: string; /** It answers `begin`. */ begins?: true; /** This browser gives the site's frame nothing to keep a yes in: it lasts for this visit, and is said to before the press. */ visit?: true; /** With an `ask` for money: until when a payment for it may begin, by this computer's clock. */ payBy?: number; /** It is signed in as its family's guest account, not yet secured. */ guest?: true; /** Somebody is signed in here now, or signed out here by their own press: never signed in again without the whole question. */ full?: true; /** Its family has BitLogin inside VR here (chosen on the phone, at a pairing). */ vr?: true; wants?: AppPermissions; /** The site asked for a set it may not hold here. */ turnedDown?: boolean; /** A world asked to be let do more, by name. */ more?: WorldMore[]; /** What it was already let do, by name: kept when the user allows it again. */ has?: WorldMore[]; /** The world asked for its family (SF4a), and the signer took it. */ family?: true; /** The site asked for a folder of its own in their files, and has none yet. */ own?: true; /** Something the site put to the person (§SW20), and who it is signed in as. */ ask?: Asked; pubkey?: string }
  /** Window to signer: what the person answered to `ask`. Neither field: they said no. */
  | { t: "answer"; nonce: string; world: string; /** The person's own no, with nothing paid for it. */ declined?: true; /** Not a no: they said yes, and it failed with nothing done, or nobody knows (§SW22). An older frame passes over this, and answers as it always has. */ ended?: "failed" | "unsure"; review?: string; backlog?: BacklogResult; /** Yes to a `follow` (docs/no-allow.md). */ confirmed?: true; /** With a `post` or `follow`: "Don't ask again in this world". */ noAsk?: true; event?: NostrEvent; wallet?: string; /** It was paid: the invoice that was, and the proof where there is one. */ paid?: { invoice: string; preimage?: string }; /** A file was saved. */ saved?: { name: string; size: number; private: boolean; url?: string }; /** The file the person chose. */ file?: OfferedFile & { url?: string }; /** A tip was paid: how much, and the proof where there is one. */ tipped?: { sats: number; preimage?: string }; /** It was bought, or was held already: the receipt, and what it delivers. */ bought?: { receipt: NostrEvent; delivery?: string }; /** Money went and there is no receipt yet: the order, and how much was paid. */ unconfirmed?: { order: string; paidSats: number; /** Whether any of it was paid isn't known. An older frame passes over this. */ unsure?: true }; /** A world's list, signed on BitLogin's page with the one change made. */ listed?: NostrEvent; /** An item's or look's files couldn't be saved: none of the person's servers took them, or there are none. */ failed?: "host" }
  /** Window to signer, at the press and before any money goes: does the question still stand? And its answer (openAsk.ts). */
  | { t: "begin"; nonce: string; world: string }
  | { t: "begun"; nonce: string; ok: boolean }
  /** Signer to window: how does the question stand there? And its answer (openAsk.ts). A crashed window gives none. */
  | { t: "there"; nonce: string; how?: HowItStands; /** Signer to window: and put it away, as the person's "not now", unless money may be on its way. */ away?: true }
  /** Window to signer: the person's receipts for this site's own listings, so `have` can be answered with no question. They replace what it held. */
  | { t: "held"; nonce: string; world: string; receipts: NostrEvent[] }
  /** Window to signer, after the user pressed Allow: the sealed hand-off, for that site. */
  | { t: "grant"; nonce: string; world: string; sealed: { senderPublicKey: string; payload: string }; name?: string }
  /**
   * BitLogin's own headset page to the signer, once the phone typed the headset's number: seal the guest's phrase to
   * that phone's throwaway key ("Create an account using Phone"). And the signer's answer, sealed: no page reads it.
   */
  | { t: "guestSeal"; nonce: string; world: string; to: string }
  | { t: "guestSealed"; nonce: string; sealed: { senderPublicKey: string; payload: string } | null }
  /** Signer to window: it is unlocked, or it could not be. `forVisit`: unlocked, but a grant asked to be kept couldn't
   *  be (the browser gives this frame no storage it keeps): it ends with the page (2026-12-11). */
  | { t: "done"; nonce: string; ok: boolean; forVisit?: true };

/** What a site put to the person: a careful kind to sign, exactly as it would be signed, or the use of a wallet. */
/** Why a `look` is refused, where a world can say something true (docs/look-signed-once.md). */
export type LookRefusal = "guest" | "parts" | "model" | "slow" | "files" | "host";

export type Asked =
  | { what: "backlog"; request: BacklogRequest; review: string }
  | { what: "sign"; event: UnsignedForSite }
  /**
   * A note a world would post as a signed-in visitor it holds no grant for (docs/no-allow.md NA2): "are you sure?",
   * with "Don't ask again in this world". Signed by BitLogin's page exactly as shown, as `sign` is.
   */
  | { what: "post"; event: UnsignedForSite }
  /** Who the visitor follows, changed by one, as above. Done by the world's signer once the person said yes. */
  | { what: "follow"; add?: string; remove?: string }
  /** Whether this one world may send comments to the person's agents: the yes is kept with the account, by BitLogin's page. */
  | { what: "agents" }
  /** Whether this one site may keep its worlds in a folder of its own in their files (ownFrame.ts): kept the same way. */
  | { what: "files" }
  /**
   * A look: the note BitLogin built from the parts, signed by BitLogin's page exactly as shown. Where the world gave
   * the model's bytes, `files` are saved first, at the same press, and the note names where (itemAsk.ts).
   */
  | { what: "look"; event: LookNote; files?: FileToSave[] }
  /** An item the person makes: the note BitLogin built (kind 37303), and the files saved at the same press. */
  | { what: "item"; event: ItemNote; files: FileToSave[] }
  | { what: "wallet" }
  | { what: "pay"; invoice: string }
  | { what: "tip"; to?: string; sats: number }
  | { what: "buy"; listing: string }
  | { what: "guests"; world: string; list: NostrEvent | null; change: GuestChange; key: string; none: boolean }
  | ({ what: "save"; private: boolean } & OfferedFile)
  | { what: "pick" }
  /**
   * One of the person's NIP-60 wallet records, opened for a BitBlocks app that holds them with no Allow (docs/no-allow.md
   * NA9): asked at each opening, since what is inside is money. The record stays with the frame; the page sees only
   * which kind it is and when it was made, and answers yes or no. The frame opens it on the yes.
   */
  | { what: "unseal"; kind: number; created: number };

/** The NIP-60 records whose opening asks each time, for a BitBlocks app (NA9): sats being added, ecash proofs, their history, the wallet. */
export const MONEY_RECORD_KINDS: readonly number[] = [7374, 7375, 7376, 17375];

/** The longest text a purchase may deliver to a site (a key for a sealed world, say). */
export const DELIVERY_MOST = 20_000;
/**
 * The most receipts BitLogin's page hands a site's signer at once: every good one of this account's, wherever it was
 * bought (2026-12-04, the owner: what you bought goes with you), the newest first. A bound on a message and on
 * what is kept beside a grant, not on what a world may be told: it names what it asks about.
 */
export const HELD_MOST = 200;
/** The most listings a world may name in one `have`: enough for a shop's shelf, in one answer rather than many. */
export const HAVE_MOST = 100;

/** An item's description as BitLogin builds it (item.ts), before it is signed. */
export interface ItemNote {
  kind: 37303;
  created_at: number;
  tags: string[][];
  content: "";
}

/** A file to be saved at the press, as it passes from the frame to BitLogin's page: whole, with its hash, which is checked. */
function readFileToSave(input: unknown): FileToSave | null {
  if (!input || typeof input !== "object") return null;
  const f = input as { slot?: unknown; sha256?: unknown };
  const offered = readOfferedFile(input);
  if (!offered || typeof f.slot !== "string" || !/^[a-z][a-z0-9 -]{0,40}$/u.test(f.slot) || typeof f.sha256 !== "string" || !HEX64.test(f.sha256)) return null;
  return { slot: f.slot, name: offered.name, type: offered.type, bytes: offered.bytes, sha256: f.sha256 };
}
/** Files to save, each named by a stand-in in the note's tags, and every stand-in one of them: nothing more, nothing less. */
function readFilesFor(tags: unknown, input: unknown): FileToSave[] | null {
  if (!Array.isArray(input) || input.length > 32 || !Array.isArray(tags)) return null;
  const files = input.map(readFileToSave);
  if (files.some((f) => !f)) return null;
  const named = new Set(tags.flat().filter((v): v is string => typeof v === "string" && v.startsWith(UPLOAD_STANDIN)).map((v) => v.slice(UPLOAD_STANDIN.length)));
  const have = new Set((files as FileToSave[]).map((f) => f.sha256));
  return named.size === have.size && [...named].every((h) => have.has(h)) ? (files as FileToSave[]) : null;
}

/** A file as it passes between pages: its name, what it is, and its bytes. */
export interface OfferedFile {
  name: string;
  type: string;
  bytes: Uint8Array;
}
/** The most a site may offer, or be handed, in one file. */
export const FILE_LIMIT_BYTES = 25 * 1024 * 1024;

function readOfferedFile(input: unknown): OfferedFile | null {
  if (!input || typeof input !== "object") return null;
  const f = input as { name?: unknown; type?: unknown; bytes?: unknown };
  const name = cleanFileName(f.name);
  const bytes = f.bytes instanceof Uint8Array ? f.bytes : f.bytes instanceof ArrayBuffer ? new Uint8Array(f.bytes) : null;
  if (!name || !bytes || bytes.length === 0 || bytes.length > FILE_LIMIT_BYTES) return null;
  return { name, type: typeof f.type === "string" && /^[\x21-\x7e]{3,120}$/u.test(f.type) && f.type.includes("/") ? f.type.toLowerCase() : "application/octet-stream", bytes };
}
const httpsUrl = (input: unknown): string => {
  try {
    const u = new URL(String(input));
    return typeof input === "string" && input.length <= 400 && (u.protocol === "https:" || u.protocol === "http:") ? u.href : "";
  } catch {
    return "";
  }
};

/** A wallet connection as it may be passed on: the NWC form, and no longer than one could be. */
export const cleanWalletUri = (input: unknown): string => (typeof input === "string" && input.length <= 2000 && /^nostr\+walletconnect:\/\/[0-9a-f]{64}\?[\x21-\x7e]+$/u.test(input) ? input : "");

function readAsked(input: unknown, world: string): Asked | null {
  if (!input || typeof input !== "object") return null;
  const a = input as { what?: unknown; event?: unknown };
  if (a.what === "backlog") {
    const { request, review } = a as {request?: unknown; review?: unknown};
    const parsed = backlogSite(world) && readBacklog(request);
    return parsed && typeof review === "string" && ID.test(review) ? { what: "backlog", request: parsed, review } : null;
  }
  if (a.what === "wallet") return { what: "wallet" };
  if (a.what === "pick") return { what: "pick" };
  if (a.what === "save") {
    const offered = readOfferedFile(a);
    return offered ? { what: "save", ...offered, private: (a as { private?: unknown }).private !== false } : null;
  }
  if (a.what === "tip") {
    const t = a as { to?: unknown; sats?: unknown };
    if (!cleanSats(t.sats) || (t.to !== undefined && !(typeof t.to === "string" && HEX64.test(t.to)))) return null;
    return { what: "tip", sats: cleanSats(t.sats), ...(typeof t.to === "string" ? { to: t.to } : {}) };
  }
  if (a.what === "guests") {
    const g = a as { world?: unknown; list?: unknown; change?: unknown; key?: unknown; none?: unknown };
    if (typeof g.world !== "string" || !g.world.startsWith("37300:") || !isListSubject(g.world) || !GUEST_CHANGES.includes(g.change as GuestChange) || typeof g.key !== "string" || !HEX64.test(g.key)) return null;
    if (g.list !== null && !(g.list && typeof g.list === "object")) return null;
    return { what: "guests", world: g.world, list: (g.list as NostrEvent | null) ?? null, change: g.change as GuestChange, key: g.key, none: g.none === true };
  }
  if (a.what === "buy") return cleanCoordinate((a as { listing?: unknown }).listing) ? { what: "buy", listing: cleanCoordinate((a as { listing?: unknown }).listing) } : null;
  if (a.what === "pay") return cleanInvoice((a as { invoice?: unknown }).invoice) ? { what: "pay", invoice: cleanInvoice((a as { invoice?: unknown }).invoice) } : null;
  if (a.what === "look") {
    // Read back as itself: exactly the note BitLogin builds from the parts it holds, and nothing else.
    const event = (a as { event?: unknown }).event as LookNote | null;
    if (!(event && typeof event === "object" && Array.isArray(event.tags) && typeof event.created_at === "number" && isLookNote(event))) return null;
    const given = (a as { files?: unknown }).files;
    const files = readFilesFor(event.tags, given ?? []);
    return files ? { what: "look", event, ...(files.length ? { files } : {}) } : null;
  }
  if (a.what === "item") {
    const event = (a as { event?: unknown }).event as ItemNote | null;
    if (!event || typeof event !== "object" || event.kind !== 37303 || event.content !== "" || typeof event.created_at !== "number" || !Array.isArray(event.tags) || !event.tags.every((t) => Array.isArray(t) && t.every((v) => typeof v === "string"))) return null;
    const d = event.tags.find((t) => t[0] === "d")?.[1];
    if (!d || !/^[a-z0-9][a-z0-9-]{0,63}$/u.test(d)) return null;
    const files = readFilesFor(event.tags, (a as { files?: unknown }).files);
    return files ? { what: "item", event, files } : null;
  }
  if (a.what === "files") return mayHaveOwnFolder(world) ? { what: "files" } : null;
  if (a.what === "agents") return mayCommentToAgents(world) ? { what: "agents" } : null;
  if (a.what === "follow") {
    const f = a as { add?: unknown; remove?: unknown };
    const add = typeof f.add === "string" && HEX64.test(f.add) ? f.add : null;
    const remove = typeof f.remove === "string" && HEX64.test(f.remove) ? f.remove : null;
    return (add ? !remove && f.remove === undefined : !!remove && f.add === undefined) ? { what: "follow", ...(add ? { add } : { remove: remove! }) } : null;
  }
  if (a.what === "unseal") {
    const u = a as { kind?: unknown; created?: unknown };
    return typeof u.kind === "number" && MONEY_RECORD_KINDS.includes(u.kind) && typeof u.created === "number" && Number.isInteger(u.created) && u.created >= 0 ? { what: "unseal", kind: u.kind, created: u.created } : null;
  }
  if (a.what === "post") {
    // Only a note, prepared as a world's note is, with the site's mark, and read back as itself.
    const event = prepareForSite(a.event, world, (a.event as { created_at?: number } | null)?.created_at ?? 0);
    return event && event.kind === 1 && JSON.stringify(event.tags) === JSON.stringify((a.event as { tags?: unknown }).tags) ? { what: "post", event } : null;
  }
  if (a.what !== "sign") return null;
  const event = prepareAsked(a.event, world, (a.event as { created_at?: number } | null)?.created_at ?? 0);
  // What the signer prepared reads back as itself: the same kind, words and tags, the site's mark included.
  return event && JSON.stringify(event.tags) === JSON.stringify((a.event as { tags?: unknown }).tags) ? { what: "sign", event } : null;
}

export const handoffMessage = (message: HandoffMessage): Record<string, unknown> => ({ nswp: HANDOFF_PROTOCOL, v: PROTOCOL_VERSION, ...message });

export function readHandoffMessage(data: unknown): HandoffMessage | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  if (d.nswp !== HANDOFF_PROTOCOL || d.v !== PROTOCOL_VERSION || typeof d.nonce !== "string" || !ID.test(d.nonce)) return null;
  const hex = (v: unknown): v is string => typeof v === "string" && HEX64.test(v);
  if (d.t === "hello") return { t: "hello", nonce: d.nonce };
  if (d.t === "frame" && cleanOrigin(d.world) && hex(d.recipient)) {
    // A set that does not read as one is no frame at all: the window must not show part of what was asked.
    const wants = d.wants === undefined ? undefined : readPermissions(d.wants);
    if (wants === null) return null;
    const ask = readAsked(d.ask, cleanOrigin(d.world));
    if ((d.ask as {what?:unknown})?.what === "backlog" &&
        (ask?.what !== "backlog" || ask.request.owner !== d.pubkey || !wants || d.guest === true)) return null;
    return { t: "frame", nonce: d.nonce, world: cleanOrigin(d.world), recipient: d.recipient, ...(d.begins === true ? { begins: true as const } : {}), ...(d.visit === true ? { visit: true as const } : {}), ...(d.guest === true ? { guest: true as const } : {}), ...(d.full === true ? { full: true as const } : {}), ...(d.vr === true ? { vr: true as const } : {}), ...(wants ? { wants } : {}), ...(d.turnedDown === true ? { turnedDown: true } : {}), ...(!wants && cleanMore(d.more).length ? { more: cleanMore(d.more) } : {}), ...(!wants && cleanMore(d.has).length ? { has: cleanMore(d.has) } : {}), ...(d.family === true ? { family: true as const } : {}), ...(d.own === true && mayHaveOwnFolder(cleanOrigin(d.world)) ? { own: true as const } : {}), ...(ask && hex(d.pubkey) && !(wants && ask.what === "wallet") ? { ask, pubkey: d.pubkey, ...(typeof d.payBy === "number" && Number.isSafeInteger(d.payBy) && d.payBy > 0 ? { payBy: d.payBy } : {}) } : {}) };
  }
  if (d.t === "answer" && cleanOrigin(d.world)) {
    const wallet = d.wallet === undefined ? "" : cleanWalletUri(d.wallet);
    if (d.wallet !== undefined && !wallet) return null;
    const event = d.event && typeof d.event === "object" ? (d.event as NostrEvent) : undefined;
    const p = d.paid && typeof d.paid === "object" ? (d.paid as Record<string, unknown>) : null;
    const paid = p && cleanInvoice(p.invoice) ? { invoice: cleanInvoice(p.invoice), ...(typeof p.preimage === "string" && HEX64.test(p.preimage) ? { preimage: p.preimage } : {}) } : null;
    if (d.paid !== undefined && !paid) return null;
    const sv = d.saved && typeof d.saved === "object" ? (d.saved as Record<string, unknown>) : null;
    const saved = sv && cleanFileName(sv.name) && typeof sv.size === "number" && Number.isSafeInteger(sv.size) && sv.size >= 0 ? { name: cleanFileName(sv.name), size: sv.size, private: sv.private !== false, ...(sv.private === false && httpsUrl(sv.url) ? { url: httpsUrl(sv.url) } : {}) } : null;
    if (d.saved !== undefined && !saved) return null;
    const picked = d.file === undefined ? null : readOfferedFile(d.file);
    if (d.file !== undefined && !picked) return null;
    const file = picked ? { ...picked, ...(httpsUrl((d.file as { url?: unknown }).url) ? { url: httpsUrl((d.file as { url?: unknown }).url) } : {}) } : null;
    const tp = d.tipped && typeof d.tipped === "object" ? (d.tipped as Record<string, unknown>) : null;
    const tipped = tp && cleanSats(tp.sats) ? { sats: cleanSats(tp.sats), ...(typeof tp.preimage === "string" && HEX64.test(tp.preimage) ? { preimage: tp.preimage } : {}) } : null;
    if (d.tipped !== undefined && !tipped) return null;
    const bt = d.bought && typeof d.bought === "object" ? (d.bought as Record<string, unknown>) : null;
    const bought = bt && bt.receipt && typeof bt.receipt === "object" ? { receipt: bt.receipt as NostrEvent, ...(typeof bt.delivery === "string" && bt.delivery.length > 0 && bt.delivery.length <= DELIVERY_MOST ? { delivery: bt.delivery } : {}) } : null;
    if (d.bought !== undefined && !bought) return null;
    const uc = d.unconfirmed && typeof d.unconfirmed === "object" ? (d.unconfirmed as Record<string, unknown>) : null;
    const unconfirmed = uc && typeof uc.order === "string" && ORDER_ID.test(uc.order) && typeof uc.paidSats === "number" && Number.isSafeInteger(uc.paidSats) && uc.paidSats > 0 ? { order: uc.order, paidSats: uc.paidSats, ...(uc.unsure === true ? { unsure: true as const } : {}) } : null;
    if (d.unconfirmed !== undefined && !unconfirmed) return null;
    const listed = d.listed && typeof d.listed === "object" ? (d.listed as NostrEvent) : undefined;
    if (d.listed !== undefined && !listed) return null;
    if (d.failed !== undefined && d.failed !== "host") return null;
    // The result is checked against the pending request in the signer and again by the client.
    const review = d.review;
    if (review !== undefined && (typeof review !== "string" || !ID.test(review))) return null;
    const backlog = d.backlog as BacklogResult | undefined;
    if (backlog !== undefined && (!review || !backlog || typeof backlog !== "object" || d.noAsk !== undefined)) return null;
    if ([backlog, event, wallet, paid, saved, file, tipped, bought, unconfirmed, listed, d.confirmed === true, d.failed === "host", d.declined === true].filter(Boolean).length > 1) return null;
    return { t: "answer", nonce: d.nonce, world: cleanOrigin(d.world), ...(d.declined === true ? { declined: true as const } : d.ended === "failed" || d.ended === "unsure" ? { ended: d.ended } : {}), ...(review ? { review } : {}), ...(backlog ? { backlog } : {}), ...(d.failed === "host" ? { failed: "host" as const } : {}), ...(d.confirmed === true ? { confirmed: true as const } : {}), ...(d.noAsk === true ? { noAsk: true as const } : {}), ...(event ? { event } : {}), ...(listed ? { listed } : {}), ...(wallet ? { wallet } : {}), ...(paid ? { paid } : {}), ...(saved ? { saved } : {}), ...(file ? { file } : {}), ...(tipped ? { tipped } : {}), ...(bought ? { bought } : {}), ...(unconfirmed ? { unconfirmed } : {}) };
  }
  if (d.t === "held" && cleanOrigin(d.world) && Array.isArray(d.receipts) && d.receipts.length <= HELD_MOST && d.receipts.every((r) => r && typeof r === "object")) {
    return { t: "held", nonce: d.nonce, world: cleanOrigin(d.world), receipts: d.receipts as NostrEvent[] };
  }
  if (d.t === "grant" && cleanOrigin(d.world) && d.sealed && typeof d.sealed === "object") {
    const s = d.sealed as Record<string, unknown>;
    if (!hex(s.senderPublicKey) || typeof s.payload !== "string" || s.payload.length > 12_000) return null;
    const name = cleanName(d.name);
    return { t: "grant", nonce: d.nonce, world: cleanOrigin(d.world), sealed: { senderPublicKey: s.senderPublicKey, payload: s.payload }, ...(name ? { name } : {}) };
  }
  if (d.t === "guestSeal" && cleanOrigin(d.world) && hex(d.to)) return { t: "guestSeal", nonce: d.nonce, world: cleanOrigin(d.world), to: d.to };
  if (d.t === "guestSealed") {
    const s = d.sealed && typeof d.sealed === "object" ? (d.sealed as Record<string, unknown>) : null;
    if (s && (!hex(s.senderPublicKey) || typeof s.payload !== "string" || s.payload.length > 4000)) return null;
    return { t: "guestSealed", nonce: d.nonce, sealed: s ? { senderPublicKey: s.senderPublicKey as string, payload: s.payload as string } : null };
  }
  if (d.t === "begin" && cleanOrigin(d.world)) return { t: "begin", nonce: d.nonce, world: cleanOrigin(d.world) };
  if (d.t === "there") return { t: "there", nonce: d.nonce, ...(d.how === "shown" || d.how === "paying" || d.how === "gone" ? { how: d.how as HowItStands } : {}), ...(d.away === true ? { away: true as const } : {}) };
  if (d.t === "begun" && typeof d.ok === "boolean") return { t: "begun", nonce: d.nonce, ok: d.ok };
  if (d.t === "done" && typeof d.ok === "boolean") return { t: "done", nonce: d.nonce, ok: d.ok, ...(d.ok && d.forVisit === true ? { forVisit: true as const } : {}) };
  return null;
}

/**
 * The receipts a site's signer may hold, of those BitLogin's page handed it:
 * each really signed by a service on `services`, and this account's. What is
 * left is what `have` answers from.
 */
export function heldReceipts(input: readonly unknown[], pubkey: string, services: readonly UnlockService[]): NostrEvent[] {
  const out: NostrEvent[] = [];
  for (const item of input.slice(0, HELD_MOST)) {
    const receipt = readReceipt(item, services);
    if (receipt && receipt.buyer === pubkey) out.push(receipt.event);
  }
  return out;
}

/**
 * What `have` tells a world (docs/bought-goes-with-you.md): for each listing it named, the best good receipt held for
 * it, and for nothing it didn't name. Whoever sold it and wherever it was bought. A listing held twice is answered
 * once; one that has run out, is another account's, or isn't signed by a known service is not held.
 */
export function answerHave(held: readonly NostrEvent[], named: readonly string[], pubkey: string, services: readonly UnlockService[], nowSeconds: number): NostrEvent[] {
  const receipts = held.map((event) => readReceipt(event, services)).filter((r): r is NonNullable<typeof r> => !!r);
  const out: NostrEvent[] = [];
  for (const listing of new Set(named)) {
    const best = bestReceipt(receipts, { buyer: pubkey, listing, now: nowSeconds });
    if (best) out.push(best.event);
  }
  return out;
}
