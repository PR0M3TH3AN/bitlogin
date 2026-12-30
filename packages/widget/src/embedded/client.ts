/**
 * For an application that signs in with BitLogin's window
 * (docs/sign-in-window.md §SW8, §SW9). This is the application's side: it
 * holds no key and no secret, and runs in the application's own page.
 *
 *   import { createBitLoginClient } from "./vendor/bitlogin/bitlogin-client.js";
 *
 *   const bitlogin = createBitLoginClient({
 *     at: "https://bitlogin.network",
 *     permissions: { name: "My app", sign: [1, 7, 27235] }
 *   });
 *   await bitlogin.ready();
 *   button.onclick = () => bitlogin.signIn();          // from a press: it opens a window
 *   const signed = await bitlogin.signEvent({ kind: 1, content: "hello", tags: [] });
 *
 * It embeds the sign-in address's signer, unseen, tells it what the
 * application wants, and opens the sign-in address's window when asked to.
 * After the user has allowed the application there, signing happens in the
 * background with no prompt, until they sign out of it or take it back.
 *
 * Everything the signer hands back is checked here: that it came from the
 * frame this made, at the address it was made for, and that a signed event
 * really is signed, by the same person, and says what was asked.
 */
import { heldForLess, howLong } from "./clientState.js";
import { readBacklog, checkedBacklogResult, rosterTooNew, type BacklogRequest, type BacklogResult } from "./backlog.js";
export type { BacklogRequest, BacklogResult } from "./backlog.js";
import { approvalWindowFeatures } from "./headset.js";
import { buildLookNote, isLookNote, readLookAsk, type LookModel, type LookParts } from "./look.js";
import { verifyNostrEvent, type NostrEvent } from "@bitlogin/core/nostr";
import { readPermissions, type AppPermissions } from "./permissions.js";
import { ASK_WAIT_MS, ASKED_KINDS, backlogWait, cleanOrigin, ORDER_ID, MONEY_RECORD_KINDS, PROTOCOL_VERSION, SIGNER_PROTOCOL, SITE_TAG } from "./policy.js";
import { cleanInvoice } from "../ecash/nip60.js";
import { cleanSats } from "../pay/lightning.js";
import { cleanCoordinate, localService, readReceipt as readReceiptOf, receiptGood, UNLOCK_SERVICES } from "../pay/listing.js";
import { buyingOpenAt, isLocalAddress } from "./permissions.js";
import { PANEL_SITE_MODES, panelMessage, readPanelReply, type PanelMode } from "./panel.js";
/** The account page's name and its button, for a world's own menu to say what BitLogin's pages say. */
export { ACCOUNT_NAME, ACCOUNT_OPEN } from "./names.js";

export interface BitLoginClientOptions {
  /** The sign-in address: an origin, such as "https://bitlogin.network". */
  at: string;
  /** What the application wants to be allowed (§SW9.2). The user sees all of it in the window. */
  permissions: unknown;
  /** Where the unseen frame is put. The page's body by default. */
  mount?: HTMLElement;
  /** How long one request may take, in milliseconds. */
  timeoutMs?: number;
  /**
   * For trying a local copy of BitLogin against a local selling service only: `http://127.0.0.1:<port>|<its key>`.
   * Ignored unless `at` is an address on this machine or a private network.
   */
  localUnlockService?: string;
  /**
   * The family of sites this application is one of, written as BitLogin writes a family:
   * `https://*.bitblocks.network` (docs/site-family.md SF5a). Asked for before the first sign-in, as a world asks;
   * BitLogin takes it only where it is this page's own family, by the browser's address for it, and one it knows.
   * Where taken, BitLogin's window offers, beside this application's own set, to keep the person signed in at every
   * site of the family: for a note and a reaction there, never this application's kinds. Read `familyTaken`.
   */
  family?: string;
  /**
   * With `family`: where nobody is signed in on this browser, be the family's guest account at once, with nothing
   * pressed (docs/guest-accounts.md): an account BitLogin makes and keeps in this browser, the same in every site of
   * the family, not yet secured. It may sign a note, a reaction and its bag, and nothing of this application's set.
   * Read `guest` in the state.
   */
  guest?: boolean;
  /**
   * Who the visitor is where nothing is allowed here yet: the person signed in to BitLogin, by public key and name
   * (docs/storage-access.md SA8). Only where they let BitLogin's frame keep its own storage ("Stay signed in across
   * worlds"). It lets this page do nothing as them: signing waits for an Allow. Absent once `signedIn`.
   */
  known?: { pubkey: string; name?: string; picture?: string };
}

export interface BitLoginClientState {
  /** Whether the application may act as someone now: they allowed it, for everything it wants. */
  signedIn: boolean;
  pubkey?: string;
  /** The name the sign-in address knew them by, if any. */
  name?: string;
  /** The picture from their own signed profile, an https address, where they have one (2026-12-04). */
  picture?: string;
  /** The few words from their own signed profile, where they have them (2026-12-04). */
  about?: string;
  /** The banner from their own signed profile, an https address, where they have one (2026-12-04). */
  banner?: string;
  /** When what they allowed stops, in seconds. */
  until?: number;
  /**
   * Whether this browser keeps what they allowed, with `signedIn`: true where it is kept, and they are signed in here
   * again when the page next loads; false where it lasts this visit only (they unticked "remember", their lock is on,
   * or this browser gave BitLogin nowhere to keep it): then a new tab starts signed out too. A site may use it to tell
   * a sign-in for this visit from a kept one, without reading itself again, and to say so before a reload. Absent means
   * not known: a signer too old to say, or someone signed in with no Allow whose BitLogin lock is on.
   */
  remembered?: boolean;
  /** True when they allowed this site before, but for less than it now wants: they have to be asked again. Never for a guest. */
  needsMore?: boolean;
  /**
   * False when BitLogin will not show this permission set to a user at this
   * address (it names a kind reserved to another address, say): signing in
   * would give a note and a reaction and nothing the application asked
   * for. Known once `ready()` has resolved; absent from a signer too old
   * to say. Fall back, or say so, before opening the window.
   */
  canAsk?: boolean;
  /**
   * Whether BitLogin will offer the family asked for in `family` beside this application's set. False where it won't
   * (not this page's family, or one it doesn't know), and false where the signer is too old to say: then nothing is
   * offered. Absent where no family was asked for. Known once `ready()` has resolved.
   */
  familyTaken?: boolean;
  /**
   * True while this browser is signed in here as the family's guest account (with `pubkey`): not yet secured, and
   * not signed in to this application's set (`signedIn` stays false). Absent otherwise.
   */
  guest?: boolean;
}

export interface UnsignedEvent {
  kind: number;
  content: string;
  tags: string[][];
  created_at?: number;
}

export interface BitLoginClient {
  /** Resolves once the signer has loaded and said whether this site is already allowed. */
  ready(): Promise<BitLoginClientState>;
  state(): BitLoginClientState;
  /** Called whenever the state changes. Returns a function that stops it. */
  onChange(listener: (state: BitLoginClientState) => void): () => void;
  /**
   * Open the sign-in window. Call it from the user's own press, or the
   * browser blocks the window. Resolves true once they allowed the
   * application, false if they closed the window or said no.
   */
  signIn(): Promise<boolean>;
  /**
   * Open the sign-in window at its account chooser, so the user can carry
   * on here as another of the accounts kept on their device, or sign in as
   * one that is not. Call it from the user's own press. Resolves once the
   * window has closed: true if someone is signed in here then (the same
   * account or another: read `state()`), false if nobody is. The
   * application never sees the list of accounts, only the one chosen.
   */
  switchAccount(): Promise<boolean>;
  /**
   * "Not now", pressed in this page's own menu while BitLogin's window is open: the window is asked to close. "closed":
   * it is, and the question ends as any other does, through its own promise and `why`. "paying": it stays, since money
   * may be on its way, so say that it is still being checked. "none": nothing of this page's was open.
   */
  notNow(): Promise<"closed" | "paying" | "none">;
  /** Sign out of this application: the signer forgets this site. */
  signOut(): Promise<void>;
  /**
   * A room pass (NSWP-12) for this site, made and signed by BitLogin for `session` (the room session's public key,
   * hex), for an account or a guest: a guest's says so (`["nswp:guest", "1"]`). The site never writes what it says.
   * For an application, only where the set the user approved signs the pass's kind (27300). Throws where refused.
   */
  roomPass(session: string): Promise<NostrEvent>;
  /**
   * Sign this device in from the person's phone (docs/pair-a-headset.md), for a headset where nothing can be typed.
   * `onCode` is told the code and the address to show (draw `url` as a QR), and again once the phone has found it,
   * with the `number` the phone asks the person to tap. `done` is true once signed in; false where the code ran out,
   * the phone said no, or `cancel()` was called. Only where nobody is signed in here, or it is a guest.
   */
  pair(onCode: (shown: BitLoginPairing) => void): { done: Promise<boolean>; cancel(): void };
  /**
   * Sign in from the person's phone, for a headset (docs/pair-a-headset.md, Way 1). Call it from the user's own press,
   * after leaving immersive VR: it opens BitLogin's own /headset/ page in a window, where the code, its QR and the
   * number to match are shown, never in the site. `opened` is false where the browser refused the window: then offer
   * a press of the person's own to try again. `done` settles once the window has closed: true if someone is signed in
   * here then, false otherwise (and at once where it never opened). The site is told nothing else.
   */
  signInFromPhone(): { opened: boolean; done: Promise<boolean> };
  /**
   * "Create an account using Phone": secure this headset's guest as an account made on the person's phone, keeping
   * its key and everything it has. Opens BitLogin's own page, as `signInFromPhone` does, from the person's press.
   * `done` settles once that page closes: true if this site is then signed in as an account, no longer a guest.
   * Not offered yet: until it is, the page says so and nothing is changed.
   */
  createFromPhone(): { opened: boolean; done: Promise<boolean> };
  getPublicKey(): Promise<string>;
  /**
   * Sign an event of a kind the application may have signed. A deletion (5) by a BitBlocks app signed in with no Allow
   * (docs/no-allow.md NA9) is put to the person on BitLogin's page first, as `propose` is: call it from a press, or pass
   * `show` where the host shows BitLogin's panel itself.
   */
  signEvent(event: UnsignedEvent, options?: AskOptions): Promise<NostrEvent>;
  nip44: { encrypt(peer: string, plaintext: string): Promise<string>; decrypt(peer: string, ciphertext: string): Promise<string> };
  nip04: { encrypt(peer: string, plaintext: string): Promise<string>; decrypt(peer: string, ciphertext: string): Promise<string> };
  /**
   * The content of a whole signed event of a kind the application may read. A NIP-60 wallet record (7374, 7375, 7376, 17375)
   * opened by a BitBlocks app signed in with no Allow (docs/no-allow.md NA9) is asked on BitLogin's page each time:
   * call it from a press, or pass `show` where the host shows BitLogin's panel itself.
   */
  decryptEvent(event: NostrEvent, options?: AskOptions): Promise<string>;
  /**
   * Put a careful kind to the user: a profile (0), a deletion (5) or a relay
   * list (10002) (§SW20). The application can't have these signed on its own
   * say. BitLogin's own page shows what it says, in words, and signs it only
   * on a press there. Call it from the user's own press. Resolves with the
   * signed event, checked to be exactly what was asked, or null: they said
   * no, nobody answered, or the application isn't signed in.
   */
  propose(event: UnsignedEvent, options?: AskOptions): Promise<NostrEvent | null>;
  /** True only after the signed-in BitLogin frame advertises owner-reviewed import. */
  readonly supportsBacklogImport: boolean;
  /** True only where one review may sign and publish a whole backlog (`bring`). */
  readonly supportsBacklogBring: boolean;
  /** From a press, BitPortal only. Only import and bring publish. No continuing permission. */
  reviewBacklog(request: BacklogRequest, options?: AskOptions): Promise<BacklogResult | null>;
  /**
   * Put a look to the user (docs/look-signed-once.md): NSWP-05's parts only,
   * each from its list, and a model of their own if any. BitLogin builds the
   * note, shows it on its own page in words and a figure, and signs and
   * publishes it only on a press there. Resolves with the signed look note,
   * checked to be a look built from exactly these parts, or null: they said
   * no, nobody answered, a part was off its list, or a guest (whose look
   * stays on the device).
   */
  look(parts: LookParts, options?: AskOptions & { model?: LookModel }): Promise<NostrEvent | null>;
  /**
   * Ask to be paid: a Lightning invoice, paid from the user's own ecash
   * wallet if they press Pay on BitLogin's page (docs/ecash.md). The
   * application never sees the wallet. Call it from the user's own press.
   * Resolves with the proof of payment where the mint gave one (check it
   * against the invoice, or go by your own word from whoever made the
   * invoice), or null: not known to be paid. Mostly they said no. Where that
   * isn't what it means, `options.why` is told first, so don't offer the
   * press again before it has had its say.
   */
  pay(invoice: string, options?: AskOptions): Promise<{ preimage?: string } | null>;
  /**
   * Ask for a tip to be sent (docs/paying.md): this many sats to a person,
   * by their key, or with no `to`, to this application's own address (the
   * `tip` in its `/.well-known/nswp.json`). The application names no
   * invoice: BitLogin's page finds the lightning address, shows who it is
   * for, and pays at a press. Resolves as `pay` does, or null.
   */
  tip(tip: { to?: string; sats: number }, options?: AskOptions): Promise<{ preimage?: string } | null>;
  /**
   * Ask to buy what a listing sells, by its coordinate. BitLogin's page
   * runs the purchase and keeps the receipt with the account. Resolves with
   * the receipt, checked here to be a known service's, for this listing and
   * this account, and with what the purchase delivers where it delivers
   * something; or null. Something already held is answered with its
   * receipt, and nothing is charged.
   */
  buy(listing: string, options?: BuyOptions): Promise<BuyResult | null>;
  /**
   * The pages that may show BitLogin's panel inside themselves for `buy` (its `panel` option), by exact origin. A
   * page not named here gets BitLogin's window. Check `panelHosts.includes(location.origin)` before offering it.
   */
  readonly panelHosts: readonly string[];
  /**
   * Opens BitLogin's own page of what it refused lately, and why (errors with context): for a site's "See why in
   * BitLogin" button, after a refusal. Call it from the person's press. The site is never told the reason: the
   * person reads it there, with the one thing that fixes it. False where the browser blocked the window.
   */
  whyRefused(): boolean;
  /**
   * The person's Drive, shown inside this page (the Drive everywhere, 2026-12-17): BitLogin's own panel, in `panel`,
   * where this site is one BitLogin lets show it (`panelHosts`). The page sees none of it. Delete and Make public
   * wait a moment and name the file there, since a page could cover the panel. Null where it can't be shown here.
   */
  files(options: { panel: HTMLElement }): { close(): void } | null;
  /**
   * The hashes of the person's Drive files on this site's own file server, so its own list can leave them out.
   * Only for a site allowed in, and only its own server; empty where refused.
   */
  driveHashes(): Promise<string[]>;
  /**
   * Whether the user holds a receipt for a listing, whoever sold it and
   * wherever it was bought (2026-12-04), where they let worlds be told. No
   * question is put. Null where they hold none, or none this application may
   * be told of. Whether it was taken back since is the selling service's to
   * say: ask it.
   *
   * A receipt proves what the key named in it holds. Before believing it,
   * know who presents it: the key `state` gives you here, after the user's
   * Allow. Never the key the receipt names on its own.
   */
  have(listing: string): Promise<NostrEvent | null>;
  /**
   * The same for several listings at once (at most 100), in one answer: a
   * shop marking what is already owned. Only receipts for listings named here
   * come back, at most one each. Nothing else held is told.
   */
  haveAll(listings: string[]): Promise<NostrEvent[]>;
  /** Remove the frame and stop listening. */
  destroy(): void;
}

/**
 * What `buy` ends with (docs/paying.md PY16). "bought": the receipt, checked here to be a known service's, for this
 * listing and this account. "paid-unconfirmed": money went and there is no receipt this page can be given yet. Part
 * was paid, or all of it with the service not unlocking yet, or a receipt didn't check out. Tell the person not to
 * pay again: it is finished from Purchases on BitLogin, or by asking again, and is never charged twice. Null: not
 * confirmed. Only `options.why` told "declined" is certain that nothing was paid: otherwise look before you ask again.
 * "unknown", only where `options.unknown` asks for it: it isn't known whether anything was paid. Say that, that they
 * shouldn't pay again, and that Purchases on BitLogin shows how it ended. Without the option it is "paid-unconfirmed".
 */
export type BuyResult = { status: "bought"; receipt: NostrEvent; delivery?: string } | { status: "paid-unconfirmed" | "unknown"; order?: string };

export interface AskOptions {
  /**
   * Called once, when BitLogin has taken the question and its page must be
   * shown. Return true if the host showed it itself (a client that keeps the
   * screen, asking its shell for BitLogin's panel). Return false, or leave
   * this out, and the sign-in window is opened, as `signIn()` opens it.
   */
  show?: () => boolean | Promise<boolean>;
  /**
   * Called before the answer null. "declined": the person said no, and nothing was paid. "slow": this page asked too
   * often, so the person was never asked, and nothing was paid: let them try again in a minute. Only these two are certain.
   * "open": an earlier question of this page still stands in BitLogin's window, which was brought to the front, and
   * this one was not put: say that it is finished there first. "failed": they said yes, and it couldn't be done: nothing
   * was, so offer it again. Never said of a payment. "unclear": anything else. It isn't confirmed, so look
   * before you ask again.
   */
  why?: (reason: "declined" | "slow" | "open" | "failed" | "unclear") => void;
}

/** BitLogin's window with a question in it, for every client on this page: they all open it under the one name. */
const SHOWN = Symbol.for("bitlogin:question-window");
type Shown = { window: Window; mine: object; /** Its own signer's word: the question stands, and the window answers. */ stands: () => Promise<boolean> };
const shownNow = (): Shown | null => {
  const held = (globalThis as { [SHOWN]?: Shown | null })[SHOWN];
  return held && !held.window.closed ? held : null;
};
const setShown = (shown: Shown | null): void => void ((globalThis as { [SHOWN]?: Shown | null })[SHOWN] = shown);
/** The open question's window, brought to the front. False where there is none, or it crashed: then nothing is in the way. */
const toFront = async (): Promise<boolean> => {
  const shown = shownNow();
  if (!shown || !(await shown.stands().catch(() => false))) return false;
  shown.window.focus();
  return true;
};

export interface BuyOptions extends AskOptions {
  /**
   * An element of this page to show BitLogin's panel in, in place of its window, where this page is one of
   * `panelHosts` (docs/paying.md PY15). BitLogin adds its own frame to the element, sizes it, and takes it away when
   * the purchase ends. The element is used as it is given: it may be inside a shadow root.
   */
  panel?: HTMLElement;
  /** This page has words for "unknown" (BuyResult), and is told it apart from "paid-unconfirmed". */
  unknown?: true;
}

/** What a pairing shows: the code, the address of BitLogin's /pair with it (for a QR), until when, and the number. */
export interface BitLoginPairing {
  code: string;
  url: string;
  /** In seconds. */
  expires: number;
  /** Shown beside the code once the phone found it: "Your phone asks: 47". */
  number?: number;
}

export class BitLoginRefused extends Error {
  constructor(what: string) {
    // The signer never says why (§SW5): locked, not allowed, over a limit and malformed all look the same.
    super(`BitLogin refused to ${what}. The application may not be allowed to, or the user may have signed out.`);
    this.name = "BitLoginRefused";
  }
}

const covers = (granted: AppPermissions | undefined, wanted: AppPermissions): boolean =>
  !!granted &&
  wanted.sign.every((k) => granted.sign.includes(k)) &&
  wanted.read.every((k) => granted.read.includes(k)) &&
  wanted.appData.every((p) => granted.appData.includes(p) || granted.appData.includes("*")) &&
  wanted.proofs.every((o) => granted.proofs.includes(o)) &&
  wanted.peers.every((k) => granted.peers.includes(k));

/** How long an older signer's silence about a family is waited for before it counts as "not offered". */
const FAMILY_WAIT_MS = 3000;

export function createBitLoginClient(options: BitLoginClientOptions): BitLoginClient {
  const at = cleanOrigin(options.at);
  /** Where `buy` may show the panel in the page (PY15): the listed sites at BitLogin's address; on a local copy, a local page. */
  const panelHosts: readonly string[] = at && isLocalAddress(at) ? (typeof location !== "undefined" && isLocalAddress(location.origin) ? [location.origin] : []) : Object.keys(PANEL_SITE_MODES);
  if (!at) throw new Error("`at` must be the sign-in address's origin, such as https://bitlogin.network");
  const wanted = readPermissions(options.permissions);
  if (!wanted) throw new Error("`permissions` is not a permission set BitLogin will show a user. See docs/sign-in-window.md §SW9.2.");
  const timeoutMs = options.timeoutMs ?? 20_000;
  // A local copy of BitLogin, tried against a local selling service, may be told which. The real address never is.
  const tried = isLocalAddress(at) ? localService(options.localUnlockService) : null;
  const readReceipt = (event: unknown) => readReceiptOf(event, tried ? [...UNLOCK_SERVICES, tried] : UNLOCK_SERVICES);

  const frame = document.createElement("iframe");
  frame.src = `${at}/signer/`;
  frame.title = "BitLogin signer";
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  // Out of sight, not `display: none`: some browsers do not load or run a frame that is not laid out.
  frame.style.cssText = "position:absolute;width:1px;height:1px;left:-9999px;top:0;border:0;opacity:0;pointer-events:none";

  let importAvailable = false;
  let bringAvailable = false;
  let current: BitLoginClientState = { signedIn: false };
  const readKnown = (known: unknown): { known?: { pubkey: string; name?: string; picture?: string } } => {
    const k = known as { pubkey?: unknown; name?: unknown; picture?: unknown } | null;
    if (!k || typeof k !== "object" || typeof k.pubkey !== "string" || !/^[0-9a-f]{64}$/.test(k.pubkey)) return {};
    return { known: { pubkey: k.pubkey, ...(typeof k.name === "string" && k.name ? { name: k.name.slice(0, 100) } : {}), ...(typeof k.picture === "string" && k.picture ? { picture: k.picture.slice(0, 2000) } : {}) } };
  };
  let raw: { unlocked: boolean; pubkey?: string } = { unlocked: false };
  /** Whether the signer said this set may be shown here. Undefined until it has, or where it is too old to. */
  let canAsk: boolean | undefined;
  /** Whether the signer took the family asked for. Undefined where none was asked. */
  let familyTaken: boolean | undefined;
  const family = typeof options.family === "string" ? options.family : undefined;
  const asGuest = family !== undefined && options.guest === true;
  const listeners = new Set<(state: BitLoginClientState) => void>();
  const waiting = new Map<string, { resolve(value: Record<string, unknown>): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> }>();
  let stopped = false;

  const streams = new Map<string, (d: Record<string, unknown>) => void>();
  const newId = (): string => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");

  const take = (d: Record<string, unknown>) => {
    const unlocked = d.unlocked === true && typeof d.pubkey === "string";
    if (typeof d.taken === "boolean") canAsk = d.taken;
    if (family !== undefined && typeof d.familyTaken === "boolean") familyTaken = d.familyTaken;
    const granted = unlocked ? (readPermissions(d.permissions) ?? undefined) : undefined;
    const enough = unlocked && covers(granted, wanted);
    importAvailable = enough && d.guest !== true && d.supportsBacklogImport === true;
    bringAvailable = enough && d.guest !== true && d.supportsBacklogBring === true;
    raw = { unlocked, ...(unlocked ? { pubkey: d.pubkey as string } : {}) };
    const next: BitLoginClientState = {
      signedIn: enough,
      ...(enough ? { pubkey: d.pubkey as string } : {}),
      ...(enough && typeof d.name === "string" ? { name: d.name } : {}),
      ...(enough && typeof d.picture === "string" ? { picture: d.picture } : {}),
      ...(enough && typeof d.about === "string" ? { about: d.about } : {}),
      ...(enough && typeof d.banner === "string" ? { banner: d.banner } : {}),
      ...(enough && typeof d.until === "number" ? { until: d.until } : {}),
      ...(enough ? howLong(d) : {}),
      ...heldForLess(unlocked, enough, d),
      ...(canAsk !== undefined ? { canAsk } : {}),
      ...(familyTaken !== undefined ? { familyTaken } : {}),
      // A guest is who they are here, for what a guest may do: not this application's set.
      ...(unlocked && d.guest === true ? { guest: true, pubkey: d.pubkey as string } : {}),
      ...(!enough ? readKnown(d.known) : {})
    };
    const changed = JSON.stringify(next) !== JSON.stringify(current);
    current = next;
    if (changed) for (const listener of listeners) listener(current);
  };

  const onMessage = (e: MessageEvent) => {
    // Only the frame this made, at the address it was made for.
    if (e.source !== frame.contentWindow || e.origin !== at) return;
    const d = e.data as Record<string, unknown> | null;
    if (!d || typeof d !== "object" || d.nswp !== SIGNER_PROTOCOL || d.v !== PROTOCOL_VERSION) return;
    if (d.t === "ready") return void frameIsUp();
    if (d.t === "state") take(d);
    if (typeof d.id !== "string") return;
    // A pairing hears more than one answer to its one ask.
    const stream = streams.get(d.id);
    if (stream) return stream(d);
    const pending = waiting.get(d.id);
    if (!pending) return;
    waiting.delete(d.id);
    clearTimeout(pending.timer);
    pending.resolve(d);
  };

  const post = (message: Record<string, unknown>) => frame.contentWindow?.postMessage({ nswp: SIGNER_PROTOCOL, v: PROTOCOL_VERSION, ...message }, at);

  const request = (message: Record<string, unknown>): Promise<Record<string, unknown>> =>
    new Promise((resolve, reject) => {
      if (stopped) return reject(new Error("This BitLogin client was destroyed."));
      const id = newId();
      const timer = setTimeout(() => {
        waiting.delete(id);
        reject(new Error("BitLogin's signer did not answer."));
      }, timeoutMs);
      waiting.set(id, { resolve, reject, timer });
      void frameUp.then(() => post({ ...message, id }));
    });

  /**
   * Nothing is said to the frame until the signer's own page is in it. Before
   * that the frame holds an empty page of another origin, and a message
   * addressed to the sign-in address is dropped without a word. A caller who
   * asks `ready()` straight away would wait for an answer that cannot come.
   */
  let frameIsUp: () => void = () => {};
  const frameUp = new Promise<void>((resolve) => {
    frameIsUp = resolve;
  });

  let introduced: Promise<BitLoginClientState> | null = null;
  /** Say what the application wants, and learn whether this site is already allowed. */
  const introduce = (): Promise<BitLoginClientState> =>
    (introduced ??= (async () => {
      await frameUp;
      // The family first, on its own, as a world asks for it. A signer too old to know the question says nothing:
      // after a short wait that is "not offered", and the application's own question goes on as before.
      if (family !== undefined) {
        const answered = await Promise.race([request({ t: "want", family, ...(asGuest ? { guest: true } : {}) }).then(() => true, () => false), new Promise<boolean>((done) => setTimeout(() => done(false), FAMILY_WAIT_MS))]);
        if (!answered || familyTaken === undefined) familyTaken = false;
      }
      // `asks`: this client waits through BitLogin's question on a wallet record or a deletion (docs/no-allow.md NA9).
      await request({ t: "want", permissions: wanted, asks: true });
      return current;
    })().catch((error: unknown) => {
      introduced = null;
      throw error;
    }));

  window.addEventListener("message", onMessage);
  // The signer says "ready" where the browser tells it which page embeds it. Where it does not, it says nothing
  // until asked, and the frame having loaded is the sign that it can be.
  frame.addEventListener("load", () => frameIsUp());
  (options.mount ?? document.body).append(frame);
  void introduce().catch(() => {});

  const text = async (message: Record<string, unknown>, what: string): Promise<string> => {
    const reply = await request(message);
    if (reply.t !== "text" || typeof reply.text !== "string") throw new BitLoginRefused(what);
    return reply.text;
  };
  const crypt = (scheme: "nip44" | "nip04") => ({
    encrypt: (peer: string, plaintext: string) => text({ t: "encrypt", peer, text: plaintext, scheme }, "encrypt that"),
    decrypt: (peer: string, ciphertext: string) => text({ t: "decrypt", peer, text: ciphertext, scheme }, "decrypt that")
  });

  /** The window this opened last, for a sign-in or a question. */
  let latest: Window | null = null;
  /** The headset page this opened and is still open, with what was said of it: a second press comes back to it. */
  let phonePage: { window: Window; mode: string; done: Promise<boolean> } | null = null;
  /** BitLogin's own headset page, opened from the person's press: to sign in from a phone, or to secure the guest there. */
  const fromPhone = (mode: "" | "#create", ok: () => boolean): { opened: boolean; done: Promise<boolean> } => {
    // Pressed again while its page is still open (a headset may keep the window behind the world, 2026-12-07): that
    // page is brought forward, and its code kept. Opening it again reloaded it with a new code, and the phone that
    // already had the first was told no headset showed it.
    if (phonePage && !phonePage.window.closed && phonePage.mode === mode) {
      try {
        phonePage.window.focus();
      } catch {
        /* brought forward where the browser lets it */
      }
      return { opened: true, done: phonePage.done };
    }
    // Opened first, in the press itself: a wait before it can cost the press, and the browser then refuses the window.
    // Without `noopener`: the page finds this page's frame through its link back, as the sign-in window does.
    const opened = window.open(`${at}/headset/${mode}`, "bitlogin-headset", "popup");
    if (!opened) return { opened: false, done: Promise.resolve(false) };
    void introduce().catch(() => {});
    const done = new Promise<boolean>((resolve) => {
      // Signed in, the moment the signer says so (2026-12-07): as `signIn` resolves, not only once the page has gone.
      // A headset may keep the page open, or behind the world, after it said it signed in.
      const stop = onChangeOnce(() => {
        if (!ok()) return false;
        clearInterval(watch);
        resolve(true);
        return true;
      });
      const watch = setInterval(() => {
        if (!opened.closed) return;
        clearInterval(watch);
        void request({ t: "state" })
          .catch(() => undefined)
          .then(() => {
            stop();
            resolve(ok());
          });
      }, 400);
    });
    phonePage = { window: opened, mode, done };
    void done.then(() => {
      if (phonePage?.done === done) phonePage = null;
    });
    return { opened: true, done };
  };
  return {
    panelHosts,
    whyRefused: () => !!at && !!window.open(`${at}/sites/`, "bitlogin-sites", "popup,width=480,height=760"),
    files: ({ panel }) => {
      if (!(panel instanceof HTMLElement) || !panelHosts.includes(location.origin)) return null;
      const shown = hostPanel(panel, "files");
      shown.show();
      return { close: shown.close };
    },
    driveHashes: async () => {
      const reply = await request({ t: "driveHashes" }).catch(() => null);
      const sent = reply?.t === "hashes" && Array.isArray(reply.hashes) ? (reply.hashes as unknown[]) : [];
      return [...new Set(sent.filter((h): h is string => typeof h === "string" && /^[0-9a-f]{64}$/u.test(h)))];
    },
    ready: () => introduce(),
    state: () => current,
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async signIn() {
      await introduce();
      if (await toFront()) return false;
      // Without `noopener`: the window finds this page's frame through its link back to this page.
      const opened = window.open(`${at}/connect/`, "bitlogin-connect", approvalWindowFeatures(navigator.userAgent));
      if (!opened) return false;
      latest = opened;
      return new Promise<boolean>((resolve) => {
        const stop = onChangeOnce((state) => {
          if (!state.signedIn) return false;
          clearInterval(watch);
          resolve(true);
          return true;
        });
        const watch = setInterval(() => {
          if (!opened.closed) return;
          clearInterval(watch);
          // The window is gone. Ask once more: Allow closes it a moment before the signer says so.
          void request({ t: "state" })
            .catch(() => undefined)
            .then(() => {
              stop();
              resolve(current.signedIn);
            });
        }, 400);
      });
    },
    signInFromPhone() {
      return fromPhone("", () => current.signedIn);
    },
    createFromPhone() {
      return fromPhone("#create", () => current.signedIn && !current.guest);
    },
    async switchAccount() {
      await introduce();
      if (await toFront()) return false;
      const opened = window.open(`${at}/connect/#switch`, "bitlogin-connect", approvalWindowFeatures(navigator.userAgent));
      if (!opened) return false;
      latest = opened;
      return new Promise<boolean>((resolve) => {
        const watch = setInterval(() => {
          if (!opened.closed) return;
          clearInterval(watch);
          void request({ t: "state" })
            .catch(() => undefined)
            .then(() => resolve(current.signedIn));
        }, 400);
      });
    },
    async roomPass(session: string) {
      await introduce();
      const reply = await request({ t: "pass", session });
      if (reply.t !== "signed" || !verifyNostrEvent(reply.event as NostrEvent)) throw new BitLoginRefused("make a room pass");
      return reply.event as NostrEvent;
    },
    async notNow() {
      const reply = await request({ t: "notNow" }).catch(() => null);
      const how = reply?.t === "putAway" && (reply.how === "closed" || reply.how === "paying") ? reply.how : "none";
      if (how === "paying") return how;
      // A sign-in has no question to put away, and a window that stopped answering can't close itself. Money that may
      // be moving there, for something of the person's own, holds it open: its browser asks them first.
      if (!latest || latest.closed) return how;
      latest.close();
      for (let i = 0; i < 20 && !latest.closed; i++) await new Promise((done) => setTimeout(done, 100));
      return latest.closed ? "closed" : "paying";
    },
    async signOut() {
      await request({ t: "lock" });
    },
    pair(onCode) {
      const id = newId();
      let finish: (ok: boolean) => void = () => {};
      const done = new Promise<boolean>((resolve) => {
        finish = (ok) => {
          streams.delete(id);
          resolve(ok);
        };
      });
      streams.set(id, (d) => {
        if (d.t === "pairing" && typeof d.code === "string" && typeof d.url === "string" && d.url.startsWith(`${at}/pair/#`) && typeof d.expires === "number") {
          onCode({ code: d.code, url: d.url, expires: d.expires, ...(typeof d.number === "number" ? { number: d.number } : {}) });
          return;
        }
        if (d.t === "paired") return finish(true);
        if (d.t === "pairing-expired" || d.t === "refused") return finish(false);
      });
      void introduce()
        .then(() => post({ t: "pair", id }))
        .catch(() => finish(false));
      return {
        done,
        cancel() {
          if (!streams.has(id)) return;
          post({ t: "pairCancel", id });
          finish(false);
        }
      };
    },
    get supportsBacklogImport() { return !stopped && importAvailable; },
    get supportsBacklogBring() { return !stopped && bringAvailable; },
    async reviewBacklog(input, options) {
      let request: BacklogRequest | null;
      try {
        request = readBacklog(structuredClone(input));
      } catch {
        return null;
      }
      if (!request && bringAvailable && rosterTooNew(input)) return { results: [], stopped: "roster" };
      if (!request || (request.op === "import" && !importAvailable) || (request.op === "bring" && !bringAvailable) || !current.signedIn || current.pubkey !== request.owner) return null;
      const answer = await askThePerson({ t: "backlog", request }, options);
      if (answer?.t !== "backlog-result" || !current.signedIn || current.pubkey !== request.owner) return null;
      return checkedBacklogResult(request, answer.result);
    },
    async propose(event, options) {
      if (!ASKED_KINDS.includes(event.kind)) return null;
      const reply = await askThePerson({ t: "propose", event: { kind: event.kind, content: event.content, tags: event.tags } }, options);
      const signed = reply?.event;
      if (reply?.t !== "signed" || !verifyNostrEvent(signed)) return null;
      // Believed only as far as its signature goes, and only if it is what was asked: BitLogin's mark aside.
      const unmarked = (tags: string[][]) => JSON.stringify(tags.filter((tag) => tag[0] !== SITE_TAG));
      if (signed.pubkey !== raw.pubkey || signed.kind !== event.kind || signed.content !== event.content || unmarked(signed.tags) !== unmarked(event.tags)) return null;
      return signed;
    },
    async look(parts, options) {
      const read = readLookAsk(parts, options?.model);
      if ("why" in read) return null;
      const { model: _model, ...asking } = options ?? {};
      const reply = await askThePerson({ t: "look", look: read.parts, ...(read.model ? { model: read.model } : {}) }, asking);
      const signed = reply?.event as NostrEvent | undefined;
      if (reply?.t !== "signed" || !signed || !verifyNostrEvent(signed) || signed.pubkey !== raw.pubkey || !isLookNote(signed)) return null;
      // Only a look built from exactly these parts and this model: BitLogin's own building, compared tag for tag.
      return JSON.stringify(buildLookNote(read.parts, read.model, signed.created_at).tags) === JSON.stringify(signed.tags) ? signed : null;
    },
    async pay(invoice, options) {
      const clean = cleanInvoice(invoice);
      if (!clean) return null;
      const reply = await askThePerson({ t: "pay", invoice: clean }, options);
      if (reply?.t !== "paid") return null;
      return typeof reply.preimage === "string" && /^[0-9a-f]{64}$/u.test(reply.preimage) ? { preimage: reply.preimage } : {};
    },
    async tip(tip, options) {
      const sats = cleanSats(tip.sats);
      if (!sats || (tip.to !== undefined && !/^[0-9a-f]{64}$/u.test(tip.to))) return null;
      const reply = await askThePerson({ t: "tip", sats, ...(tip.to ? { to: tip.to } : {}) }, options);
      if (reply?.t !== "paid") return null;
      return typeof reply.preimage === "string" && /^[0-9a-f]{64}$/u.test(reply.preimage) ? { preimage: reply.preimage } : {};
    },
    async buy(listing, options) {
      const coordinate = cleanCoordinate(listing);
      // Not yet open at every sign-in address (permissions.ts): there, nothing is asked and nothing is bought.
      if (!coordinate || !buyingOpenAt(at)) return null;
      const inPage = options?.panel && panelHosts.includes(location.origin) ? hostPanel(options.panel, "ask") : null;
      const reply = await askThePerson({ t: "buy", listing: coordinate }, inPage ? { ...options, show: inPage.show } : options).finally(() => inPage?.close());
      // Believed only as far as the receipt goes: a known service signed it, for this listing and this account.
      // Money went and no receipt can be given: never null, so a page never asks for it again (PY16).
      if (reply?.t === "unconfirmed") return { status: reply.unsure === true && options?.unknown === true ? "unknown" : "paid-unconfirmed", ...(typeof reply.order === "string" && ORDER_ID.test(reply.order) ? { order: reply.order } : {}) };
      const receipt = reply?.t === "bought" ? readReceipt(reply.receipt) : null;
      if (!receiptGood(receipt, { buyer: raw.pubkey ?? "", listing: coordinate, now: Date.now() / 1000 })) return reply?.t === "bought" ? { status: "paid-unconfirmed" } : null;
      return { status: "bought", receipt: receipt!.event, ...(typeof reply!.delivery === "string" ? { delivery: reply!.delivery as string } : {}) };
    },
    async have(listing) {
      const coordinate = cleanCoordinate(listing);
      if (!coordinate) return null;
      const reply = await request({ t: "have", listing: coordinate }).catch(() => null);
      const receipt = reply?.t === "receipt" ? readReceipt(reply.receipt) : null;
      return receiptGood(receipt, { buyer: raw.pubkey ?? "", listing: coordinate, now: Date.now() / 1000 }) ? receipt!.event : null;
    },
    async haveAll(listings) {
      const named = [...new Set((Array.isArray(listings) ? listings : []).map(cleanCoordinate).filter((c): c is string => !!c))].slice(0, 100);
      if (named.length === 0) return [];
      const reply = await request({ t: "have", listings: named }).catch(() => null);
      const sent = reply?.t === "receipts" && Array.isArray(reply.receipts) ? (reply.receipts as unknown[]) : [];
      const now = Date.now() / 1000;
      // Believed only as far as each receipt goes, and only for what was asked: anything else is dropped.
      return sent.map((event) => readReceipt(event)).filter((r): r is NonNullable<typeof r> => !!r && named.includes(r.listing) && receiptGood(r, { buyer: raw.pubkey ?? "", listing: r.listing, now })).map((r) => r.event);
    },
    async getPublicKey() {
      if (!current.signedIn || !current.pubkey) throw new BitLoginRefused("say who is signed in");
      return current.pubkey;
    },
    async signEvent(event, options) {
      // A deletion may be put to the person first (NA9); an application allowed the old way is answered at once.
      const reply = event.kind === 5 ? ((await askThePerson({ t: "sign", event }, options, true)) ?? {}) : await request({ t: "sign", event });
      const signed = reply.event;
      // A signer is believed only as far as its signature goes.
      if (reply.t !== "signed" || !verifyNostrEvent(signed)) throw new BitLoginRefused("sign that");
      if (signed.pubkey !== raw.pubkey || signed.kind !== event.kind || signed.content !== event.content) throw new BitLoginRefused("sign that");
      return signed;
    },
    nip44: crypt("nip44"),
    nip04: crypt("nip04"),
    async decryptEvent(event, options) {
      if (!MONEY_RECORD_KINDS.includes(event?.kind)) return text({ t: "read", event }, "read that");
      // A wallet record may be put to the person first (NA9); an application allowed the old way is answered at once.
      const reply = await askThePerson({ t: "read", event }, options, true);
      if (reply?.t !== "text" || typeof reply.text !== "string") throw new BitLoginRefused("read that");
      return reply.text;
    },
    destroy() {
      stopped = true;
      window.removeEventListener("message", onMessage);
      for (const pending of waiting.values()) {
        clearTimeout(pending.timer);
        pending.reject(new Error("This BitLogin client was destroyed."));
      }
      waiting.clear();
      listeners.clear();
      frame.remove();
    }
  };

  /**
   * Put something to the person (§SW20): send it, and once the signer says
   * "asking", have BitLogin's page shown and wait for the answer under the
   * same id. Null for every way it can end without one.
   */
  /**
   * BitLogin's panel, shown inside the page for a purchase (PY15): its own frame, added to the element the page gave,
   * told which page it is for, and sized as it asks. Taken away when the purchase ends or the panel says it's done.
   */
  function hostPanel(element: HTMLElement, mode: PanelMode): { show: () => boolean; close: () => void } {
    let frame: HTMLIFrameElement | null = null;
    let hello: ReturnType<typeof setInterval> | undefined;
    const close = () => {
      clearInterval(hello);
      removeEventListener("message", heard);
      frame?.remove();
      frame = null;
    };
    const heard = (e: MessageEvent) => {
      if (!frame || e.source !== frame.contentWindow || e.origin !== at) return;
      const said = readPanelReply(e.data);
      if (!said) return;
      if (said.t === "ready") clearInterval(hello);
      else if (said.t === "size") frame.style.height = `${said.height ?? (said.size === "tall" ? 640 : 420)}px`;
      else if (said.t === "close" || said.t === "no-storage") close();
    };
    const show = () => {
      frame = document.createElement("iframe");
      frame.src = `${at}/connect/panel/`;
      frame.title = "BitLogin";
      // Passkeys and the browser's storage-access question are BitLogin's own, asked inside its frame.
      frame.allow = "publickey-credentials-get; storage-access";
      frame.style.cssText = "display:block;width:100%;height:420px;border:0;background:transparent";
      addEventListener("message", heard);
      element.appendChild(frame);
      const say = () => frame?.contentWindow?.postMessage(panelMessage({ t: "hello", mode, world: location.origin }), at);
      // Said again until it answers "ready": a hello sent before the panel listened is not lost.
      hello = setInterval(say, 300);
      frame.addEventListener("load", say);
      return true;
    };
    return { show, close };
  }

  async function askThePerson(message: Record<string, unknown>, options?: AskOptions, /** An answer at once, with no question, is the answer. */ direct = false): Promise<Record<string, unknown> | null> {
    if (!raw.unlocked) return null;
    await introduce();
    const nothing = (why: "declined" | "slow" | "open" | "failed" | "unclear"): null => {
      options?.why?.(why);
      return null;
    };
    // Another client's, on this page: its signer is another, and knows nothing of this one's question.
    if (!direct && !options?.show && (await toFront())) return nothing("open");
    const id = newId();
    const answer = (waitMs: number) =>
      new Promise<Record<string, unknown> | null>((resolve) => {
        const timer = setTimeout(() => {
          waiting.delete(id);
          resolve(null);
        }, waitMs);
        waiting.set(id, { resolve, reject: () => resolve(null), timer });
      });
    const first = answer(8000);
    post({ ...message, id });
    const got = await first;
    if (got?.t === "refused" && got.why === "open") {
      shownNow()?.window.focus();
      return nothing("open");
    }
    if (direct && got && got.t !== "asking") return got;
    // Said at once, so it was put to nobody. As a later answer it would be certain of nothing.
    if (got?.t === "refused" && got.why === "slow") return nothing("slow");
    if (got?.t !== "asking") return nothing("unclear");
    // The answer comes later, under the same id, once they have answered on BitLogin's page.
    const second = answer((message.t === "backlog" ? backlogWait(message.request as BacklogRequest) : ASK_WAIT_MS) + 10_000);
    let shown = false;
    try {
      shown = (await options?.show?.()) === true;
    } catch {
      shown = false;
    }
    // Without `noopener`, as for signing in: the window finds this page's frame through its link back to this page.
    const opened = shown ? null : window.open(`${at}/connect/`, "bitlogin-connect", approvalWindowFeatures(navigator.userAgent));
    if (!shown && !opened) {
      const pending = waiting.get(id);
      if (pending) {
        clearTimeout(pending.timer);
        waiting.delete(id);
      }
      return nothing("unclear");
    }
    if (opened) latest = opened;
    const mine = {};
    if (opened && ["pay", "tip", "buy", "propose", "sign"].includes(String(message.t))) setShown({ window: opened, mine, stands: async () => (await request({ t: "standing" })).open === true });
    const reply = await second;
    // Kept while its window goes on with a payment this page stopped waiting for.
    if (shownNow()?.mine === mine && reply !== null) setShown(null);
    if (reply === null || reply.t === "refused") return nothing(reply?.why === "declined" ? "declined" : (reply?.why === "failed" || reply?.why === "host") && !["pay", "tip", "buy"].includes(String(message.t)) ? "failed" : "unclear");
    return reply;
  }

  /** Listen until `listener` returns true. */
  function onChangeOnce(listener: (state: BitLoginClientState) => boolean): () => void {
    const wrapped = (state: BitLoginClientState) => {
      if (listener(state)) listeners.delete(wrapped);
    };
    listeners.add(wrapped);
    return () => listeners.delete(wrapped);
  }
}
