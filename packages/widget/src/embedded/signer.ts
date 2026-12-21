/**
 * BitLogin's embedded signer (docs/sign-in-window.md §SW2, §SW5): the whole
 * of a page with no interface, embedded unseen in a site that asks.
 *
 *   <script type="module">
 *     import { startEmbeddedSigner } from "./vendor/bitlogin/bitlogin-signer.js";
 *     startEmbeddedSigner();
 *   </script>
 *
 * A site asks it to sign. It answers with the signed event, or with a refusal
 * that says nothing. It never hands out a key, and nothing is typed into it.
 *
 * It is locked in a site until BitLogin's own window (embedded/window.ts),
 * where the user pressed Allow, hands it a key that can only sign. It then
 * remembers that site, so they are not asked again each time its page is
 * loaded: until they take it back or sign out of the site (§SW11).
 *
 * It never restores this origin's own session, even where a browser would
 * let it: what it takes up is only what it kept for the site it is in, and
 * a site that shares a registrable domain with the sign-in address is
 * treated like any other.
 *
 * Who is asking is what the browser says, never what the site says.
 *
 * A site may also be signed in by its family's grant (docs/site-family.md),
 * where the user allowed every site under one domain. Which family a site is
 * in is worked out here, from the address the browser gave, by the Public
 * Suffix List: never by the site, and never by the window.
 */
import { encodeNpub, verifyNostrEvent, type NostrEvent } from "@bitlogin/core/nostr";
import { backlogSite, checkedBacklogResult, importOrigin } from "./backlog.js";
import { createBatchPost, readBatchResult, type BatchSaved } from "./batch.js";
import { actName, DANGER_OPS, driveApiAllowed, DRIVE_DANGER_LIMITS, driveErrorCode, noteDriveAct, READ_OPS, runDrive } from "./driveApi.js";
import { isListAsked } from "./guests.js";
import { CARRY_FROM, CARRY_TO, type CarryRefusal } from "./carry.js";
import { buildLookNote, isLookNote, LOOK_WORDS, readLookAsk } from "./look.js";
import { readItemAsk, readLookBytes, savedFiles, standinsFilled, type ItemRefusal } from "./itemAsk.js";
import { bestReceipt, localService, readReceipt, receiptGood, UNLOCK_SERVICES, type Receipt, type UnlockService } from "../pay/listing.js";
import { createHeadlessSigner, type HeadlessSigner } from "../headless.js";
import { allowsInVr, knownFamily } from "./family.js";
import { deviceLabel, PAIRING_PAUSED, pairUrl } from "./pair.js";
import { FROM_PHONE } from "./deviceGrant.js";
import { createVrHandler, isVrAsk, isVrDrawn, openDriveServers, readWorldFile, VR_REFUSED, type VrAsk } from "./vrSigner.js";
import { createConfirmGate, VR_LISTS, VR_PARTS } from "./vrWay.js";
import { familyOf } from "./publicSuffix.js";
import { APP_LIMITS, buyingOpenAt, describePermissions, isLocalAddress, knownAppName, limitClass, mayHold, prepareForApp, touchesMoney, whyAppRefuses, type AppPermissions } from "./permissions.js";
import { noteRefusal } from "./refusals.js";
import { startSignerLog, workerWhy, type Dropped, type RefusedWhy } from "./signerLog.js";
import type { Profile } from "./profile.js";
import {
  ASK_LIMITS,
  SIGNED_IN_MEANS_SIGNED_IN,
  ASK_WAIT_MS,
  cleanOrigin,
  cleanWalletUri,
  heldReceipts,
  answerHave,
  prepareAsked,
  type Asked,
  type LookRefusal,
  type ItemNote,
  createSignGate,
  handoffMessage,
  MONEY_RECORD_KINDS,
  passAllowed,
  prepareForGuest,
  prepareForSite,
  readHandoffMessage,
  readSignerRequest,
  SIGN_LIMITS,
  signerMessage,
  type HandoffMessage,
  type SignGate,
  type SignerReply,
  DRIVE_HASH_SERVERS,
  DRIVE_HASHES_MOST
} from "./policy.js";
import { WORLD_MORE, type WorldMore } from "./follows.js";
import { offeredWith, type BagRefusal } from "./bag.js";
import { grantedStorageHandle } from "../storageAccess.js";
import { SIGNER_CHANNEL } from "../publicSession.js";
import { createHelloKeys } from "./helloKey.js";


/** Allow in VR's card (docs/vr-way.md): the window's own words for each part, in its groups. Never the world's. */
const ALLOW_WORDS: Readonly<Record<WorldMore, string>> = { follows: "Change who you follow", messages: "Send and read your private messages", items: "Put things it offers in your bag" };
const ALLOW_GROUPS: Readonly<Record<WorldMore, string>> = { follows: "People", messages: "Messages", items: "Your bag" };
/** An application's set on the card, in the window's two lists (describePermissions). */
const APP_GROUP = "It may";
const APP_SENSITIVE_GROUP = "Worth a second look";

export interface EmbeddedSignerHandle {
  /** Whether it is running embedded. False when the page was opened on its own: then it does nothing. */
  readonly embedded: boolean;
  stop(): void;
}

export interface EmbeddedSignerOptions {
  /** Relays other than BitLogin's own list. The live page names none. */
  vaultRelays?: string[];
  discoveryRelays?: string[];
}

/** A world owner changing who may come in: ten changes a minute and sixty an hour for one world, each asked on BitLogin's page. */
const GUEST_LIMITS = { burst: 10, perMs: 60_000, hourly: 60 } as const;
/** How long a signer frame keeps its worker after a sign-out by clearing: for sats a VR wallet already holds (2026-12-03). */
const CLEARED_KEEP_MS = 5 * 60_000;

/** A look's or an item's own reason, in the log's words. */
const askWhy = (why: string | undefined, inVr: boolean): RefusedWhy => (why === "guest" ? "guest" : why === "slow" ? "too-often" : why ? "bad-request" : inVr ? "not-here" : "signed-out");

export function startEmbeddedSigner(options: EmbeddedSignerOptions = {}): EmbeddedSignerHandle {
  if (typeof window === "undefined" || window.parent === window) return { embedded: false, stop() {} };
  const me = location.origin;
  /** The site this page is embedded in: the browser's word for it. */
  let site = cleanOrigin((location as Location & { ancestorOrigins?: DOMStringList }).ancestorOrigins?.[0] ?? "");
  let headless: HeadlessSigner | null = null;
  /** Why requests were refused, kept in this browser for the person to read (signerLog.ts). Never said to the site. */
  const notes = startSignerLog();
  let pubkey: string | null = null;
  /**
   * Way 2: this headset holds a key of its own, D, never the account's. `pubkey` is the account; D signs passes, with
   * the account's grant beside them, and everything else is the phone's.
   */
  let deviceGrant: NostrEvent | null = null;
  let devicePub: string | null = null;
  /** VR way, chosen at the pairing: the world's kit draws the wallet and files from what this frame answers. */
  let vr = false;
  let name: string | null = null;
  /** Their own signed profile, as BitLogin's worker read it out of the sealed hand-off or the kept grant (§SW16). */
  let profile: Profile | null = null;
  /** When what the user allowed stops, in seconds. */
  let until = 0;
  /** Whether this site is kept across page loads, or allowed for this visit only (§SW11). */
  let remembered = false;
  /**
   * Signed in means signed in (docs/no-allow.md, the owner 2026-12-16): this frame holds the account signed in to
   * BitLogin itself, with nothing kept for this site. Posting and follows ask "are you sure?" on BitLogin's page the
   * first time in a world; that yes stands for both from then (`noAsk`, the owner 2026-12-16), until /sites/ takes it
   * back. A no is for that one ask only.
   */
  let visitor = false;
  let noAsk = false;
  let gate: SignGate = createSignGate();
  /** Room passes, counted apart from notes (§SW16). */
  const passLimits = { burst: SIGN_LIMITS.passBurst, perMs: SIGN_LIMITS.perMs, hourly: SIGN_LIMITS.passHourly };
  let passGate: SignGate = createSignGate(passLimits);
  /** What an application was approved for (§SW9), as BitLogin's worker read it out of the sealed hand-off or the
   *  grant kept from one. Null for a site that declared nothing: a note and a reaction, as §SW5 has it. */
  let app: AppPermissions | null = null;
  /** What the site has said it wants, for the window to show the next time it is opened. Approves nothing. */
  let wanted: AppPermissions | null = null;
  /**
   * The page's client said it waits through "asking" (NA9). A BitBlocks app holds its set with no Allow either way; a
   * wallet record or a deletion is asked of a client that waits, and refused to one that would take the question for a
   * refusal (the orchestrator for the owner, 2026-12-16).
   */
  let wantedAsks = false;
  /** The site asked for a set it may not hold at this address. The window says so, so the user is not shown the
   *  plain question with no word that more was asked. */
  let turnedDown = false;
  /** What a world was let do beyond a note and a reaction, and what it has asked to be, by name (follows.ts). */
  let more: WorldMore[] = [];
  let wantedMore: WorldMore[] = [];
  /** The family the grant taken up here was made for, or made within (`memberOf`): Allow in VR is only ever on it. */
  let grantFamily: string | null = null;
  /** Allow in VR's cards (docs/vr-way.md), each answered once, after the press guard and within a minute. */
  const allowGate = createConfirmGate<{ site: string; more: WorldMore[]; app?: AppPermissions }>();
  /** At most one Allow card at a time, and no more of them than of any careful ask (ASK_LIMITS). */
  let allowShown: string | null = null;
  const allowPace = createSignGate(ASK_LIMITS);
  /** The world asked for its own family, one BitLogin knows (site-family.md SF4a): the window offers it. */
  let familyAsked = false;
  /** An application's counts, apart from a world's (§SW9.6). Only the public and the sensitive are kept across
   *  page loads: they are what a reload could be used to get round. */
  /** The Drive API's deleting and publishing, per signer (DRIVE_DANGER_LIMITS); and the Drive it opens, once. */
  const driveDanger = createSignGate(DRIVE_DANGER_LIMITS);
  let driveOpen: Promise<ReturnType<typeof import("../drive/files.js").createFiles>> | null = null;
  const openDrive = () =>
    (driveOpen ??= (async () => {
      const { createFiles } = await import("../drive/files.js");
      if (!headless) throw new Error("locked");
      // No payer: no storage is ever paid for from a site's page. A server that charges is refused, and asks on BitLogin's.
      const holder = headless;
      const files = createFiles(holder.drive, { confirmPay: async () => false });
      await files.open();
      // This frame's guard lets the Drive reach the person's own file servers, and shuts of itself: signed out, locked or
      // changed to another account, the signer this was opened with is no longer the one held, and nothing is named.
      openDriveServers(() => (headless === holder ? files.reaches() : []));
      return files;
    })().catch((err) => {
      driveOpen = null;
      throw err;
    }));
  let gates = { quiet: createSignGate(APP_LIMITS.quiet), public: createSignGate(APP_LIMITS.public), sensitive: createSignGate(APP_LIMITS.sensitive), read: createSignGate(APP_LIMITS.read) };
  const appGates = (signedPublic: number[] = [], signedSensitive: number[] = []) => ({
    quiet: createSignGate(APP_LIMITS.quiet),
    public: createSignGate(APP_LIMITS.public, signedPublic),
    sensitive: createSignGate(APP_LIMITS.sensitive, signedSensitive),
    read: createSignGate(APP_LIMITS.read)
  });
  /**
   * What the site has put to the person, and is waiting on (§SW20): one thing at a time. This page signs none of
   * it and shows none of it. BitLogin's panel or window shows it, and brings back the answer.
   */
  /** `follow`: the visitor's list the world handed over, kept here until the person says yes; never sent to the window. */
  let pending: { id: string; ask: Asked; reviewUntil?: number; timer: ReturnType<typeof setTimeout>; list?: unknown; /** `unseal`: the record, kept here and never sent to the page. */ sealed?: unknown; /** A batch: the files its page said were saved so far, checked. */ batchDone?: BatchSaved[] } | null = null;
  /** The one note a whole batch's yes covers (batch.ts). */
  const batchPost = createBatchPost();
  /** Counted apart: asking for a wallet does not use up a question about a profile, nor the other way round. */
  const backlogGates = { import: createSignGate(ASK_LIMITS), roster: createSignGate(ASK_LIMITS), propose: createSignGate(ASK_LIMITS), export: createSignGate(ASK_LIMITS) };
  const askGates: Record<Exclude<Asked["what"], "backlog">, SignGate> = { look: createSignGate(ASK_LIMITS), sign: createSignGate(ASK_LIMITS), wallet: createSignGate(ASK_LIMITS), pay: createSignGate(ASK_LIMITS), tip: createSignGate(ASK_LIMITS), buy: createSignGate(ASK_LIMITS), guests: createSignGate(GUEST_LIMITS), save: createSignGate(ASK_LIMITS), pick: createSignGate(ASK_LIMITS), post: createSignGate(ASK_LIMITS), follow: createSignGate(ASK_LIMITS), unseal: createSignGate(ASK_LIMITS), item: createSignGate(ASK_LIMITS), batch: createSignGate(ASK_LIMITS) };
  /** The question is over, unanswered: the site is told "refused", like every other no. */
  const dropPending = (how: Dropped = "replaced") => {
    if (!pending) return;
    clearTimeout(pending.timer);
    const { id, batchDone } = pending;
    pending = null;
    notes.dropped(id, how);
    // A batch that stopped partway, its page gone: the files already saved are said, so the world can retry the rest.
    const reply: SignerReply = batchDone?.length ? { t: "files-saved", id, files: batchDone, partial: true, reason: "window-closed" } : { t: "refused", id };
    if (site) window.parent.postMessage(signerMessage(reply), site);
  };
  /** The hand-off in flight: the window that asked, and the word it gave. */
  let asking: { nonce: string; from: MessageEventSource } | null = null;
  /**
   * The one-time key begun for a window's hello, by its word (2026-12-07): every hello with one word gets the one key.
   * Forgotten with the worker it lives in (2026-12-14, helloKey.ts): the next hello gets a fresh one.
   */
  const helloKeys = createHelloKeys(() => load().then((signer) => signer.beginHandoff()));
  /** The hand-off last taken from a window, and how it went: the same one again is answered, not opened again. */
  let taken: { from: MessageEventSource; nonce: string; payload: string; ok: Promise<{ ok: boolean; forVisit: boolean }> } | null = null;
  /** The last hand-off taken up asked to be kept, and couldn't be: it is for this visit only (2026-12-11). */
  let keptForVisit = false;
  /** The last window or panel of BitLogin's that said hello: the one that may hand over the person's receipts. */
  let lastWindow: { nonce: string; from: MessageEventSource } | null = null;

  /**
   * The person's receipts for this site's own listings (docs/paying.md), as BitLogin's page handed them over: what
   * `have` is answered from. This page can reach no selling service, so it holds only what it was given, and
   * believes each only as far as its signature goes. Kept across page loads where the site is,
   * through the worker, beside its grant.
   */
  const local = isLocalAddress(me) ? localService(document.documentElement.dataset.unlockService) : null;
  const services: readonly UnlockService[] = local ? [...UNLOCK_SERVICES, local] : UNLOCK_SERVICES;
  let held: NostrEvent[] = [];
  /** Kept by the worker, beside the site's grant, and only where the site itself is kept: never for one visit. */
  const keepHeld = () => {
    if (remembered && pubkey && site) void headless?.holdReceipts(site, held).catch(() => {});
  };
  const takeUpHeld = async () => {
    held = [];
    if (!pubkey || !site || !headless) return;
    held = heldReceipts(await headless.heldReceipts(site).catch(() => []), pubkey, services);
  };
  /** Let go here. What the worker kept goes when the site is forgotten, with its grant. */
  const forgetHeld = () => {
    held = [];
  };
  const heldFor = (listing: string): Receipt | null =>
    pubkey ? bestReceipt(held.map((event) => readReceipt(event, services)).filter((r): r is Receipt => !!r), { buyer: pubkey, listing, now: Date.now() / 1000 }) : null;

  // Never restore(): this origin's own session is not the asking site's to use.
  const load = async (): Promise<HeadlessSigner> => {
    if (headless) return headless;
    const from = performance.now();
    const made = await createHeadlessSigner(options).catch((err: unknown) => {
      notes.worker("stopped", from);
      throw err;
    });
    notes.worker("ready", from);
    if (headless) {
      made.destroy();
      return headless;
    }
    // This browser's BitLogin data was cleared under the page (2026-12-03): signed out here, and the world is told,
    // as after a take-back. The worker is let go a few minutes later: sats a VR wallet already holds are still kept.
    made.onSignedOut(() => {
      if (headless !== made) return;
      if (pubkey) notes.ended("data-cleared");
      drop(CLEARED_KEEP_MS);
      say(state());
    });
    // Taken back elsewhere, heard while this page was visible: the worker ended the grant. Locked, as at a check.
    made.onTakenBack(() => {
      if (headless !== made) return;
      if (pubkey) notes.ended("taken-back");
      drop();
      say(state());
    });
    driveOpen = null;
    return (headless = made);
  };
  /** No longer unlocked, with nothing forgotten: the grant is gone already (taken back), or is to be kept (too
   *  long unchecked, and no relay answered). */
  /** `later`: the worker is destroyed after that long, not at once (a sign-out by clearing, above). */
  /**
   * A take-back made elsewhere, learned within seconds while this page is visible (2026-12-04, the owner: "Yes to
   * all", for a lost or borrowed device). The worker listens on the account's own write relays (at most 4, from the
   * grant; BitLogin's own, where every take-back is also published, where the grant knows none yet) and, on a new
   * record, checks afresh and tells this frame if the grant ended. This page opens no socket of its own (vrWay.ts's
   * guard). Only while visible: hidden, the worker lets the relays go, and the hourly check and the next load stay as
   * they were.
   */
  let watchingFor: HeadlessSigner | null = null;
  const stopWatching = () => {
    const was = watchingFor;
    watchingFor = null;
    if (was) void was.watchTakenBack(false).catch(() => {});
  };
  const startWatching = () => {
    if (document.visibilityState !== "visible" || !headless || !pubkey || !remembered || guest || !site || deviceGrant) return stopWatching();
    if (watchingFor === headless) return;
    watchingFor = headless;
    void headless.watchTakenBack(true).catch(() => {});
  };
  document.addEventListener("visibilitychange", () => (document.visibilityState === "visible" ? startWatching() : stopWatching()));
  /** What is held for the account in hand let go, with the worker kept: its hello keys stay good. */
  const release = () => {
    dropPending("gone");
    stopWatching();
    pubkey = null;
    batchPost.clear();
    name = null;
    profile = null;
    until = 0;
    remembered = false;
    app = null;
    held = [];
    deviceGrant = null;
    devicePub = null;
    vr = false;
  };
  const drop = (later?: number) => {
    release();
    const was = headless;
    headless = null;
    driveOpen = null;
    // A key given for a hello lived in that worker: gone with it, and a fresh one given at the next hello.
    helloKeys.forget();
    if (later && was) setTimeout(() => was.destroy(), later);
    else was?.destroy();
  };
  /**
   * Ask the user's relays whether this site was taken back (docs/take-back.md). The worker asks on every load and
   * hourly while the page stays open, and says what it found. Taken back, or too long unchecked with no relay answering: this stops signing,
   * and the site is told only that it is locked.
   */
  const checkTakenBack = async (fresh = false): Promise<void> => {
    const was = headless;
    if (!was || !pubkey || !remembered || !site) return;
    const found = await was.checkTakenBack(site, fresh).catch(() => "ok" as const);
    if (found === "ok" || headless !== was) return;
    // VR way turned off on BitLogin's page: still signed in, and nothing more is drawn in VR.
    if (found === "vr-off") {
      vr = false;
      vrHandler.reset();
      return say(state());
    }
    notes.ended(found === "stale" ? "unchecked" : "taken-back");
    drop();
    say(state());
  };
  /**
   * A headset being signed in from a phone (docs/pair-a-headset.md): which ask it answers, and the next look at how
   * it stands. One at a time: a new one, a lock or a cancel ends it.
   */
  let pairing: { id: string; timer: ReturnType<typeof setTimeout> | null } | null = null;
  const pairGate = createSignGate(ASK_LIMITS);
  const stopPairing = () => {
    if (!pairing) return;
    if (pairing.timer) clearTimeout(pairing.timer);
    pairing = null;
    void headless?.pairCancel().catch(() => {});
  };
  /** Lock: the site is forgotten, and the key goes with the worker that held it. */
  const lock = (): Promise<void> => {
    stopPairing();
    dropPending("gone");
    stopWatching();
    const was = headless;
    const forSite = site;
    const forFamily = familyOf(site) || undefined;
    headless = null;
    driveOpen = null;
    pubkey = null;
    batchPost.clear();
    name = null;
    profile = null;
    until = 0;
    remembered = false;
    app = null;
    more = [];
    guest = false;
    deviceGrant = null;
    devicePub = null;
    vr = false;
    forgetHeld();
    // Answered only once the grant is forgotten (2026-12-07): a page loaded again at once must not find it kept. The
    // take-back listener added work to the worker's queue on load, and a sign-out answered first lost that race.
    if (!was) return Promise.resolve();
    return (forSite ? was.forgetSignerGrant(forSite, forFamily) : Promise.resolve()).catch(() => {}).finally(() => (was.destroy(), tellBeside()));
  };
  /**
   * Take up what was kept for this site, once, as soon as it is known which
   * site this is. Everything a site asks waits for it, so a page loaded
   * again is answered "unlocked" from the first question.
   */
  let remembering: Promise<void> | null = null;
  /**
   * Whether this frame's page declared an application's set (`want` with permissions). Only such a frame takes up a
   * grant that carries a set; any other at the same address is a site of the family (signerGrant.ts, `ownGrantFor`).
   */
  let declares = false;
  /** This signer is a guest account (docs/guest-accounts.md): its bag with no press, nothing more than a site's else. */
  let guest = false;
  /**
   * Who is signed in to BitLogin, where this frame runs on BitLogin's own storage and nothing is allowed here
   * (docs/storage-access.md SA8): said to the world by public key and name, and nothing done as them.
   */
  let known: { pubkey: string; name?: string; picture?: string } | null = null;
  /** Take up what is kept, or (`makeGuest`) the family's guest account where nobody is signed in here. */
  const takeUp = async (makeGuest = false): Promise<void> => {
    if (!site) return;
    const kept = await (await load()).restoreSignerGrant(site, familyOf(site) || undefined, makeGuest, declares, SIGNED_IN_MEANS_SIGNED_IN, declares && wanted ? wanted : undefined);
    if (!kept) return;
    visitor = kept.visitor === true;
    noAsk = visitor && kept.noAsk === true;
    guest = kept.guest === true;
    deviceGrant = kept.deviceGrant ?? null;
    vr = kept.vr === true;
    grantFamily = kept.family ?? kept.memberOf ?? null;
    devicePub = kept.devicePubkey ?? null;
    pubkey = kept.pubkey;
    name = kept.name ?? null;
    profile = kept.profile ?? null;
    until = kept.until;
    // A guest isn't a grant kept for the site, nor is a visitor: nothing was allowed, so nothing is "remembered".
    remembered = !guest && !visitor;
    app = kept.permissions ?? null;
    more = app ? [] : (kept.more ?? []);
    if (app) gates = appGates(kept.signed, kept.signedSensitive);
    else gate = createSignGate(SIGN_LIMITS, kept.signed);
    // Too long unchecked: the answer waits for the check. Otherwise the check is made behind the answer.
    if (kept.check === "overdue") await checkTakenBack();
    else if (kept.check === "due") void checkTakenBack();
    passGate = createSignGate(passLimits, kept.signedPass);
    await takeUpHeld();
    // Visible now: listen for a take-back made elsewhere.
    startWatching();
  };
  /**
   * The first time this frame runs on BitLogin's own storage in this world (docs/storage-access.md SA6): what the
   * world's own store kept for it (its grant, its family's, the family's guest) is carried into BitLogin's own, sealed
   * between two workers of BitLogin's own, and let go from the world's store once it is kept. Never over anything
   * BitLogin's own storage has: a second guest is kept apart. Tried once per world, as BitLogin's own storage notes;
   * nothing is lost if it stops.
   */
  const lift = async (): Promise<void> => {
    if (!site) return;
    const own = await load();
    if (!(await own.onOwnStorage())) return;
    const family = familyOf(site) || undefined;
    let theirs: HeadlessSigner | null = null;
    try {
      const wants = await own.liftReady(site, family);
      if (!wants.to) return;
      theirs = await createHeadlessSigner({ ...options, ownStorage: false });
      const sealed = await theirs.liftSeal({ site, ...(family ? { family } : {}), to: wants.to, grant: wants.grant, familyGrant: wants.familyGrant, guest: wants.guest });
      if (!sealed) return;
      const opened = await own.liftOpen({ site, ...(family ? { family } : {}), sealed });
      await theirs.liftDone({ site, ...(family ? { family } : {}), kept: opened.kept, guest: opened.guest !== null });
    } catch {
      /* what the world's store kept stays there: nothing is lost */
    } finally {
      theirs?.destroy();
    }
  };
  const remember = (): Promise<void> =>
    (remembering ??= (async () => {
      const from = performance.now();
      try {
        await lift().catch(() => {});
        await takeUp();
        known = pubkey ? null : await (await load()).knownVisitor().catch(() => null);
        notes.found(!pubkey ? (known ? "known" : "nobody") : guest ? "guest" : visitor ? "visitor" : "allowed", from);
      } catch {
        notes.found("failed", from);
        /* nothing kept, or no storage here: the user is asked, as before */
      }
    })());
  const say = (reply: SignerReply) => {
    notes.said(reply);
    if (site) window.parent.postMessage(signerMessage(reply), site);
  };
  /**
   * Take up again what is kept now, from nothing: after this frame's page declared a set, or after another signer
   * frame at this address changed what is kept (a page may hold two: an application's client and a family site's
   * signer beside it). What is in hand is let go without being forgotten.
   */
  const again = async (keepWorker = false): Promise<void> => {
    vrHandler.reset();
    if (keepWorker) release();
    else drop();
    guest = false;
    visitor = false;
    noAsk = false;
    more = [];
    remembering = null;
    await remember();
  };
  /**
   * The other signer frames of this address, in this browser and under this site: told when what is kept changes. On
   * BitLogin's own storage (docs/storage-access.md), the handle's channel, so frames sharing that storage hear it.
   */
  let beside: BroadcastChannel | null = null;
  const changedElsewhere = (was: string | null) => () => {
    if (was && pubkey !== was) notes.ended("changed-elsewhere");
    say(state());
  };
  const tellBeside = () => {
    if (site) beside?.postMessage({ site });
  };
  void grantedStorageHandle()
    .catch(() => null)
    .then((handle) => {
      // The handle's channel is a method of it, called on it; this page's own a constructor.
      const made = handle?.BroadcastChannel ? handle.BroadcastChannel(SIGNER_CHANNEL) : typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(SIGNER_CHANNEL);
      if (!made) return;
      beside = made;
      beside.onmessage = (e: MessageEvent) => {
        // Only where this frame has taken something up already, or been asked: one that hasn't yet has nothing stale.
        if (!site || !remembering) return;
        const news = e.data as { site?: unknown; account?: unknown } | null;
        // Who is signed in to BitLogin changed, in any world or on BitLogin's own page (docs/no-allow.md NA8): taken
        // up again, and the world told unasked. A grant kept for this site stays what it was.
        // In the same worker (2026-12-16): a panel or window may be mid-conversation with this frame, its Allow sealed to
        // a hello key that lives in the worker. Let go with it, the Allow could never be opened (SW19 hung there).
        if (news?.account === true) return void again(true).then(changedElsewhere(pubkey));
        if (news?.site !== site) return;
        void again().then(changedElsewhere(pubkey));
      };
    });
  /**
   * Allow in VR (docs/vr-way.md): only a world of a family whose code is ours, signed in here by that family's grant a
   * phone pairing made with the VR way chosen, or by the family's own guest (the one exception, the orchestrator
   * 2026-12-09: made for these worlds so a visitor never meets a prompt). Never a headset's own key, never an
   * application's set. The worker holds the same line again where the grant is written.
   */
  const allowInVrHere = (): boolean => !!pubkey && !deviceGrant && !app && !!site && allowsInVr(familyOf(site)) && (guest || (vr && grantFamily === familyOf(site)));
  /** A yes to a post or follow on BitLogin's page: from now no more asks for either in this world, kept for the next visit. */
  const keepNoAsk = async (): Promise<void> => {
    if (!visitor) return;
    noAsk = true;
    await headless?.noAskSet().catch(() => false);
  };
  const state = (id?: string): SignerReply => {
    if (pubkey && Date.now() / 1000 >= until) {
      notes.ended("ran-out");
      void lock();
    }
    return {
      t: "state",
      ...(id ? { id } : {}),
      unlocked: !!pubkey,
      ...(pubkey && app && !guest && backlogSite(site) && importOrigin(me) ? { supportsBacklogImport: true as const } : {}),
      ...(pubkey && !guest && !deviceGrant && !(vr && !app) ? { supportsFileBatch: true as const } : {}),
      ...(pubkey ? { pubkey, until, remembered } : {}),
      ...(pubkey && guest ? { guest: true as const } : {}),
      // The name in their own signed profile, where they have one; else the name the sign-in address knew them by.
      ...(pubkey && (profile?.name || name) ? { name: profile?.name || name! } : {}),
      ...(pubkey && profile?.picture ? { picture: profile.picture } : {}),
      ...(pubkey && profile?.about ? { about: profile.about } : {}),
      // The banner, with the look (2026-12-04, the owner): so a world can draw it before any pass. Never a guest's.
      ...(pubkey && !guest && profile?.banner ? { banner: profile.banner } : {}),
      // An application is told what it was approved for, so it can tell that from what it now wants.
      ...(pubkey && app ? { permissions: app } : {}),
      // A world is told what more it was let do, so it asks for nothing that isn't there.
      ...(pubkey && !app && more.length ? { more } : {}),
      // What can be asked for here at all, said locked or unlocked. Not to an application: it is held to its set.
      ...(!app ? { offers: [...WORLD_MORE] } : {}),
      // Who the visitor is, where nothing is allowed here yet and they let BitLogin's frame keep its own storage.
      ...(!pubkey && known ? { known } : {}),
      ...(pubkey && deviceGrant ? { device: true as const } : {}),
      ...(pubkey && vr ? { vr: VR_PARTS.filter((part) => (part !== "buy" || buyingOpenAt(me)) && (part !== "lists" || VR_LISTS)) } : {}),
      ...(allowInVrHere() ? { allowInVr: true as const } : {})
    };
  };

  /** VR way's answers (vrSigner.ts), from this frame's own session. */
  const vrHandler = createVrHandler({
    signer: () => headless,
    site: () => site,
    say,
    pubkey: () => pubkey,
    services: () => services,
    // As a receipt from BitLogin's page is taken: only one a known service signed, for this account, not run out,
    // and for the listing asked about where one was. Then it is among what `have` answers from.
    holds: (listing) => heldFor(listing) !== null,
    tookReceipt: (event, listing) => {
      const receipt = readReceipt(event, services);
      if (!pubkey || !receipt || !receiptGood(receipt, { buyer: pubkey, listing: listing || receipt.listing, now: Date.now() / 1000 })) return false;
      held = heldReceipts([receipt.event, ...held.filter((kept) => kept.id !== receipt.event.id)], pubkey, services);
      keepHeld();
      return true;
    }
  });

  const fromSite = async (e: MessageEvent) => {
    const from = cleanOrigin(e.origin);
    if (!from) return;
    // The first page to speak from outside is the one this is embedded in. Nothing else is listened to after.
    site ||= from;
    if (from !== site) return;
    if (e.data?.t === "backlog" && !backlogSite(site)) return;
    const ask = readSignerRequest(e.data);
    if (!ask) return;
    // Buying is not yet open at every address BitLogin runs at (permissions.ts). Where it isn't, `buy` is not a
    // request this signer knows, and gets no answer.
    if (ask.t === "buy" && !buyingOpenAt(me)) return;
    notes.began(ask.id, ask.t);
    await remember();
    if (ask.t === "state") return say(state(ask.id));
    if (ask.t === "lock") {
      if (pubkey) notes.ended("signed-out");
      await lock();
      return say(state(ask.id));
    }
    if (ask.t === "wantFamily") {
      // Only its own family, as the browser's address for it says, and one BitLogin knows. It approves nothing.
      familyAsked = !!ask.family && ask.family === familyOf(site) && knownFamily(ask.family);
      // And its guest account, where nobody is signed in here: made at once, with nothing pressed. An account wins.
      // Not where the person signed in to BitLogin is known here (docs/storage-access.md SA8): they are one account in
      // every world, never a guest beside it.
      if (ask.guest && familyAsked && !pubkey && !known) await takeUp(true).catch(() => {});
      return say({ ...(state(ask.id) as Extract<SignerReply, { t: "state" }>), familyTaken: familyAsked, ...(ask.guest ? { guestTaken: familyAsked && guest && !!pubkey } : {}) });
    }
    if (ask.t === "wantMore") {
      // Remembered for the window to show, in BitLogin's own words. It approves nothing.
      wantedMore = ask.more;
      return say(state(ask.id));
    }
    if (ask.t === "want") {
      // Remembered for the window to show. It approves nothing: only Allow, in the window, does. A set this site
      // may not hold at all (a kind reserved to another address) is not remembered, so the window never shows it.
      const taken = mayHold(site, ask.permissions);
      wanted = taken ? ask.permissions : null;
      wantedAsks = ask.asks === true;
      turnedDown = !taken;
      // The page is an application's own client: from here this frame may take up the address's own set, where one
      // was allowed. Until it said so, it was a site of the family, as any frame here that declares nothing stays.
      if (taken && !declares) {
        declares = true;
        if (!app) await again();
      }
      // The site is told whether the set can be shown at all, so it need not open the window to find out.
      return say({ ...(state(ask.id) as Extract<SignerReply, { t: "state" }>), taken });
    }
    if (ask.t === "pairCancel") {
      if (pairing?.id === ask.id) stopPairing();
      return say(state(ask.id));
    }
    if (ask.t === "pair") {
      if (PAIRING_PAUSED) return say({ t: "pairing-expired", id: ask.id, why: "paused" });
      // Only where nobody is signed in here, or it is the guest: an account is never written over from a phone.
      if ((pubkey && !guest) || !pairGate.take(Date.now())) {
        notes.why(ask.id, pubkey && !guest ? "bad-request" : "too-often");
        return say({ t: "refused", id: ask.id });
      }
      stopPairing();
      const id = ask.id;
      try {
        const signer = await load();
        const begun = await signer.pairBegin(site, deviceLabel(navigator.userAgent));
        const shown: SignerReply = { t: "pairing", id, code: begun.code, url: pairUrl(me, begun.code), expires: begun.expires };
        pairing = { id, timer: null };
        say(shown);
        let number: number | undefined;
        const look = async (): Promise<void> => {
          if (pairing?.id !== id || headless !== signer) return;
          const now = await signer.pairPoll().catch(() => ({ status: "expired" as const, number: undefined, got: undefined }));
          if (pairing?.id !== id || headless !== signer) return;
          if (now.status === "found" && now.number !== undefined && now.number !== number) {
            number = now.number;
            say({ ...shown, number } as SignerReply);
          }
          if (now.status === "paired" && now.got) {
            pairing = null;
            const from = performance.now();
            try {
              await takeHandoff(signer, now.got);
              notes.allow("phone", keptForVisit ? "this-visit" : "ok", from);
            } catch {
              notes.allow("phone", "other-site", from);
              // Sealed for another site or family: nothing of it is taken up, and the worker that opened it goes.
              drop();
              say(state());
              return say({ t: "pairing-expired", id, why: "refused" });
            }
            say(state());
            return say({ t: "paired", id });
          }
          if (now.status === "ended" || now.status === "expired" || now.status === "paired") {
            pairing = null;
            notes.why(id, now.status === "ended" ? "person-said-no" : "person-no-answer");
            return say(now.status === "ended" ? { t: "pairing-expired", id, why: "refused" } : { t: "pairing-expired", id });
          }
          pairing.timer = setTimeout(() => void look(), 700);
        };
        pairing.timer = setTimeout(() => void look(), 700);
      } catch (err) {
        pairing = null;
        notes.why(id, workerWhy(err));
        say({ t: "refused", id });
      }
      return;
    }
    if (ask.t === "carryReady" || ask.t === "carrySeal" || ask.t === "carryOpen") {
      // Carrying a guest from BitPortal's old address to its new one (embedded/carry.ts). Asked of a signer with nobody
      // signed in too: the new side is empty by design. Only BitPortal's own pages, at
      // their exact addresses, which the browser vouches for; the worker checks again and holds every other pin.
      const carryNo = (why?: CarryRefusal) => say({ t: "refused", id: ask.id, ...(why ? { why } : {}) });
      if (!site || !(ask.t === "carrySeal" ? CARRY_FROM : CARRY_TO).includes(site)) {
        notes.why(ask.id, "not-here");
        return carryNo("address");
      }
      try {
        const h = await load();
        if (ask.t === "carryReady") return say({ t: "carryTo", id: ask.id, to: await h.carryReady(site) });
        if (ask.t === "carrySeal") return say({ t: "carrySealed", id: ask.id, sealed: await h.carrySeal(site, ask.to) });
        const carried = await h.carryOpen(site, ask.sealed);
        return say({ t: "carried", id: ask.id, pubkey: carried });
      } catch (err) {
        const code = (err as { code?: unknown }).code;
        notes.why(ask.id, workerWhy(err));
        return carryNo(typeof code === "string" && code.startsWith("carry-") ? (code.slice(6) as CarryRefusal) : undefined);
      }
    }

    // Everything else is asked of an unlocked signer. Every way it can fail says the same thing: refused.
    const refuse = (why: RefusedWhy = "other") => {
      notes.why(ask.id, why);
      say({ t: "refused", id: ask.id });
    };
    if (pubkey && Date.now() / 1000 >= until) {
      notes.ended("ran-out");
      void lock();
    }
    // Why, for the person, in BitLogin's own storage: the site still hears only "refused" (refusals.ts).
    if (!headless || !pubkey) {
      noteRefusal(known ? { site, why: "BitLogin is locked on this browser, so it signed nothing for this site.", fix: "unlock" } : { site, why: "Nobody is signed in to BitLogin on this browser, so it signed nothing for this site.", fix: "sign-in" });
      return refuse(known ? "locked" : "signed-out");
    }
    if (ask.t === "driveHashes") {
      // Only an application allowed in, about its own file server only (DRIVE_HASH_SERVERS), at the read pace.
      const server = Object.hasOwn(DRIVE_HASH_SERVERS, site) ? DRIVE_HASH_SERVERS[site] : null;
      if (!app || !server) return refuse(server ? "not-allowed" : "not-here");
      if (!gates.read.take(Date.now())) return refuse("too-often");
      const drive = await headless.drive.peek().catch(() => null);
      if (!drive) return refuse("worker-refused");
      const hashes = new Set<string>();
      for (const folder of drive.folders) for (const file of folder.files) if (file.servers.includes(server)) hashes.add(file.sha256);
      return say({ t: "hashes", id: ask.id, hashes: [...hashes].slice(0, DRIVE_HASHES_MOST) });
    }
    if (ask.t === "drive") {
      // The Drive API (docs/files.md F6c): the one site chosen to hold the Drive, an application the person allowed,
      // on the full account. Never a guest, a headset's own key, or a page anywhere else.
      if (!app || guest || deviceGrant || !driveApiAllowed(site, me)) return refuse(guest ? "guest" : deviceGrant ? "headset-key" : app ? "not-here" : "not-allowed");
      const op = ask.ask.op;
      // Reads at the read pace, changes at the sensitive pace; deleting and publishing also under DRIVE_DANGER_LIMITS.
      const pace = READ_OPS.includes(op) ? gates.read : gates.sensitive;
      if (!pace.take(Date.now()) || (DANGER_OPS.includes(op) && !driveDanger.take(Date.now()))) return say({ t: "drive-error", id: ask.id, code: "too-fast" });
      try {
        const files = await openDrive();
        const noted = DANGER_OPS.includes(op) ? actName(files, ask.ask) : null;
        const value = await runDrive(files, ask.ask);
        if (noted) noteDriveAct({ site, what: op as "remove" | "removeOther" | "share", ...noted });
        return say({ t: "drive-result", id: ask.id, value });
      } catch (err) {
        notes.why(ask.id, workerWhy(err));
        return say({ t: "drive-error", id: ask.id, ...driveErrorCode(err) });
      }
    }
    // Way 2: a headset holding its own key makes passes and nothing else, and says so in words a world can show.
    if (deviceGrant) notes.why(ask.id, "headset-key");
    if (deviceGrant && ask.t !== "pass") return say({ t: "refused", id: ask.id, words: FROM_PHONE });
    // VR way: off can be pressed in VR, the safe direction. On again only at a pairing.
    if (ask.t === "vrOff") {
      if (vr) {
        vr = false;
        vrHandler.reset();
        await headless.vrOff().catch(() => {});
        tellBeside();
      }
      return say(state(ask.id));
    }
    // Allow in VR (docs/vr-way.md): the press that needs a say, answered with BitLogin's card, worked out whole here.
    // What is asked is what `want` named and this site doesn't have yet. Anything else, the window's, as before.
    if (ask.t === "allow") {
      // An application's own client, whose page declared its set (`want` with permissions): the set, as the window
      // would show it. Not a guest's, and never a set that touches money (VS3a): that one goes to the window whole.
      const appAsked = wanted && declares && !guest ? wanted : null;
      const asked = appAsked ? [] : wantedMore.filter((name) => !more.includes(name));
      if (!allowInVrHere() || (appAsked ? touchesMoney(appAsked) || !mayHold(site, appAsked) : !asked.length)) return refuse("not-allowed");
      if (!allowPace.take(Date.now())) return refuse("too-often");
      const who = profile?.name || name || (guest ? "Guest" : "");
      const npub = encodeNpub(pubkey);
      if (allowShown) allowGate.forget(allowShown);
      allowShown = allowGate.issue({ site, more: asked, ...(appAsked ? { app: appAsked } : {}) });
      const words = appAsked ? describePermissions(appAsked, site) : null;
      return say({
        t: "confirm",
        id: ask.id,
        confirm: allowShown,
        what: "allow",
        site,
        lines: words
          ? [...words.ordinary.map((line) => ({ group: APP_GROUP, words: line })), ...words.sensitive.map((line) => ({ group: APP_SENSITIVE_GROUP, words: line, sensitive: true }))]
          : asked.map((part) => ({ group: ALLOW_GROUPS[part], words: ALLOW_WORDS[part], ...(part === "messages" ? { sensitive: true } : {}) })),
        accounts: [{ n: 1, name: who || `${npub.slice(0, 12)}…`, short: `${npub.slice(0, 12)}…`, ...(profile?.picture ? { picture: profile.picture } : {}) }],
        chosen: 1
      });
    }
    // The press on that card. Only the account offered, by its number; nothing else it carries is read.
    if (ask.t === "confirmed" && allowGate.has(ask.confirm)) {
      const yes = ask.yes && ask.answer === "allow" && ask.account === 1;
      const card = allowGate.answer(ask.confirm, yes);
      // Too soon after the card was sent: not taken, and the card stays up for a person's later press.
      if (!card && allowGate.has(ask.confirm)) return refuse("too-often");
      const from = performance.now();
      // Not now, late, or not exactly what was offered: nothing is granted, and the world goes on as it was.
      if (!card || !allowInVrHere() || card.site !== site) {
        notes.allow("vr", card ? "other-site" : yes ? "late" : "said-no", from);
        return say(state(ask.id));
      }
      if (card.app) {
        // Kept as the application's own grant by the worker, then taken up here as the window's Allow is.
        const kept = await headless.vrAllowApp(card.app).catch(() => false);
        notes.allow("vr", kept ? "ok" : "worker-failed", from);
        if (!kept) return say(state(ask.id));
        await again();
        tellBeside();
        return say(state(ask.id));
      }
      try {
        more = await headless.vrAllowMore(card.more);
        notes.allow("vr", "ok", from);
      } catch {
        notes.allow("vr", "worker-failed", from);
        return say(state(ask.id));
      }
      wantedMore = wantedMore.filter((name) => !more.includes(name));
      tellBeside();
      return say(state(ask.id));
    }
    if (ask.t === "file-save-batch") {
      // One save's files at one press (batch.ts), on BitLogin's own page. Not for a guest, a headset's own key, or VR
      // way yet: there a world saves file by file, as before.
      if (ask.files.length === 0 || !pubkey || guest || deviceGrant || (vr && !app)) return refuse(guest ? "guest" : vr ? "not-here" : "bad-request");
      if (!askGates.batch.take(Date.now())) return refuse("too-often");
      dropPending();
      const id = ask.id;
      const asked: Asked = { what: "batch", title: ask.title, files: ask.files, post: ask.post };
      pending = { id, ask: asked, batchDone: [], timer: setTimeout(() => pending?.id === id && dropPending("time"), ASK_WAIT_MS) };
      return say({ t: "asking", id });
    }

    // VR way's asks, only where the person chose it at the pairing.
    if (isVrAsk(ask)) {
      if (!vr || app) {
        notes.why(ask.id, "vr-off");
        return say({ t: "refused", id: ask.id, words: VR_REFUSED });
      }
      return vrHandler.handle(ask);
    }

    if (ask.t === "have") {
      // Answered from what BitLogin's page handed over: the person's receipts, wherever bought, where they let worlds
      // be told (2026-12-04). Only for what is named: a world learns nothing of anything else held. No question is
      // put, and nothing is fetched. One that has run out is not one.
      if (ask.listings) return say({ t: "receipts", id: ask.id, receipts: pubkey ? answerHave(held, ask.listings, pubkey, services, Date.now() / 1000) : [] });
      const receipt = ask.listing ? heldFor(ask.listing) : null;
      return say(receipt ? { t: "receipt", id: ask.id, receipt: receipt.event } : { t: "none", id: ask.id });
    }

    if (ask.t === "backlog") {
      if (!app || !wanted || !backlogSite(site) || (ask.request.op === "import" && !importOrigin(me)) || guest || pubkey !== ask.request.owner)
        return refuse(guest ? "guest" : pubkey !== ask.request.owner ? "account-changed" : "not-allowed");
      if (pending) return refuse("one-at-a-time");
      if (!backlogGates[ask.request.op].take(Date.now())) return refuse("too-often");
      const id = ask.id;
      const review = crypto.randomUUID();
      const question: Asked = { what: "backlog", request: ask.request, review };
      pending = { id, ask: question, reviewUntil: Math.min(until * 1000, Date.now() + ASK_WAIT_MS), timer: setTimeout(() => pending?.ask === question && dropPending("time"), ASK_WAIT_MS) };
      return say({ t: "asking", id });
    }

    if (ask.t === "look") {
      // A look signed once, known in every world (docs/look-signed-once.md). Parts only: BitLogin builds every tag,
      // and the person presses on BitLogin's own page. Never without that press, and never for a guest, whose look
      // stays on the device. In VR way, not drawn yet: changed on BitLogin's page for now.
      const no = (why?: LookRefusal, words?: string) => (notes.why(ask.id, askWhy(why, !!words)), say({ t: "refused", id: ask.id, ...(why ? { why } : {}), ...(words ? { words } : {}) }));
      if (!pubkey) return no();
      if (guest) return no("guest");
      if (vr && !app) return no(undefined, LOOK_WORDS.inVr);
      // The model's bytes, given by the world (the Forge): saved to the person's own servers at the same press.
      const withBytes = !!ask.model && typeof ask.model === "object" && (ask.model as { bytes?: unknown }).bytes !== undefined;
      const read = withBytes ? await readLookBytes(ask.look, ask.model, Date.now() / 1000) : readLookAsk(ask.look, ask.model);
      if ("why" in read) return no(read.why);
      if (!askGates.look.take(Date.now())) return no("slow");
      dropPending();
      const id = ask.id;
      const asked: Asked = "event" in read ? { what: "look", event: read.event, ...(read.files.length ? { files: read.files } : {}) } : { what: "look", event: buildLookNote(read.parts, read.model, Date.now() / 1000) };
      pending = { id, ask: asked, timer: setTimeout(() => pending?.id === id && dropPending("time"), ASK_WAIT_MS) };
      return say({ t: "asking", id });
    }

    if (ask.t === "item") {
      // An item the person makes (the Forge, 2026-12-16): its description, built here in NSWP's tags, and its files,
      // saved and signed on BitLogin's own page at one press. Asked each time: never via propose, so a world can't
      // replace one of their own items unseen. Never a script, never a sale (itemAsk.ts). Never for a guest.
      const no = (why?: ItemRefusal) => (notes.why(ask.id, askWhy(why, vr && !app)), say({ t: "refused", id: ask.id, ...(why ? { why } : {}) }));
      if (!pubkey) return no();
      if (guest) return no("guest");
      if (vr && !app) return no();
      const read = await readItemAsk(ask.item, ask.model, ask.thumb, Date.now() / 1000);
      if ("why" in read) return no(read.why);
      if (!askGates.item.take(Date.now())) return no("slow");
      dropPending();
      const id = ask.id;
      pending = { id, ask: { what: "item", event: read.event as ItemNote, files: read.files }, timer: setTimeout(() => pending?.id === id && dropPending("time"), ASK_WAIT_MS) };
      return say({ t: "asking", id });
    }

    // The careful asks that are the wallet's and the files', where the person chose BitLogin inside VR: drawn by the
    // kit through a `confirm`, at the pace any ask is held to. With VR way off, they go to BitLogin's page, below.
    if (vr && !app && isVrDrawn(ask) && (ask.t !== "guests" || VR_LISTS)) {
      const what = ask.t === "file-save" ? "save" : ask.t === "file-pick" ? "pick" : ask.t === "propose" ? "sign" : ask.t;
      // A note the world proposes is prepared here, as for BitLogin's page: only a careful kind that may be asked,
      // with this site's mark. Anything else is refused, as there.
      const proposed = ask.t === "propose" ? prepareAsked(ask.event, site, Date.now() / 1000) : null;
      if (!pubkey || (ask.t === "propose" && !proposed)) return refuse("bad-request");
      if (!askGates[what as Exclude<Asked["what"], "backlog">].take(Date.now())) return refuse("too-often");
      return vrHandler.handle((proposed ? { t: "propose", id: ask.id, event: proposed } : ask) as unknown as VrAsk);
    }

    if (ask.t === "propose" || ask.t === "wallet" || ask.t === "pay" || ask.t === "tip" || ask.t === "buy" || ask.t === "guests" || ask.t === "file-save" || ask.t === "file-pick") {
      // Put to the person on a page of BitLogin's own. An application the user approved may ask too (BitPortal's own
      // room is one, and should behave as a world does): asking widens nothing it may do on its own say, because
      // every answer is a press on BitLogin's page, and what is signed there is signed by BitLogin's own session.
      // Not a wallet: an application asks for one through the widget, at its own address.
      const asked: Asked | null = app && ask.t === "wallet" ? null : ask.t === "wallet" ? { what: "wallet" } : ask.t === "pay" ? { what: "pay", invoice: ask.invoice } : ask.t === "tip" ? { what: "tip", sats: ask.sats, ...(ask.to ? { to: ask.to } : {}) } : ask.t === "buy" ? { what: "buy", listing: ask.listing } : ask.t === "guests" ? (app ? null : { what: "guests", world: ask.world, list: (ask.list as never) ?? null, change: ask.change, key: ask.key, none: ask.none }) : ask.t === "file-pick" ? { what: "pick" } : ask.t === "file-save" ? { what: "save", name: ask.name, type: ask.type, bytes: ask.bytes, private: ask.private } : ((event) => (event ? { what: "sign", event } : null))(prepareAsked(ask.event, site, Date.now() / 1000));
      if (!asked) return refuse(app && ask.t === "wallet" ? "not-allowed" : "bad-request");
      if (!askGates[asked.what].take(Date.now())) return refuse("too-often");
      // One question at a time: a new one ends the one before it.
      dropPending();
      const id = ask.id;
      pending = { id, ask: asked, timer: setTimeout(() => pending?.id === id && dropPending("time"), ASK_WAIT_MS) };
      return say({ t: "asking", id });
    }

    if (ask.t === "encrypt" || ask.t === "decrypt" || ask.t === "read") {
      // Only an application the user approved may ask, and BitLogin's worker holds it to what they approved.
      if (!app) return refuse("not-allowed");
      if (ask.t !== "encrypt" && !gates.read.take(Date.now())) return refuse("too-often");
      // A BitBlocks app holding its set with no Allow (docs/no-allow.md NA9): a NIP-60 wallet record is money, so it is
      // opened only once the person says yes on BitLogin's page, each time. The record stays here until then.
      const record = ask.t === "read" && typeof ask.event === "object" && ask.event ? (ask.event as { kind?: unknown; created_at?: unknown }) : null;
      if (visitor && record && typeof record.kind === "number" && MONEY_RECORD_KINDS.includes(record.kind)) {
        if (!wantedAsks || !pubkey) return refuse("not-allowed");
        if (!askGates.unseal.take(Date.now())) return refuse("too-often");
        dropPending();
        const id = ask.id;
        const created = typeof record.created_at === "number" && Number.isInteger(record.created_at) && record.created_at >= 0 ? record.created_at : 0;
        pending = { id, ask: { what: "unseal", kind: record.kind, created }, sealed: record, timer: setTimeout(() => pending?.id === id && dropPending("time"), ASK_WAIT_MS) };
        return say({ t: "asking", id });
      }
      try {
        const text =
          ask.t === "read"
            ? await headless.appDecryptEvent(ask.event)
            : ask.t === "encrypt"
              ? await headless.appEncrypt(ask.peer, ask.text, ask.scheme)
              : await headless.appDecrypt(ask.peer, ask.text, ask.scheme);
        return say({ t: "text", id: ask.id, text });
      } catch (err) {
        return refuse(workerWhy(err));
      }
    }

    if (ask.t === "save" || ask.t === "find" || ask.t === "open") {
      // What a world keeps for its visitor (NSWP-12). Not for an application. The worker does all of it, for the
      // site the hand-off was sealed for: where a save is kept, what is in it and the count are never the site's.
      if (app) return refuse("not-allowed");
      try {
        if (ask.t === "find") return say({ t: "found", id: ask.id, d: await headless.worldFind(ask.slot) });
        if (ask.t === "open") return say({ t: "opened", id: ask.id, ...(await headless.worldOpen(ask.event)) });
        const save = await headless.worldSave(ask.slot, ask.data);
        if (save.pubkey !== pubkey) return refuse("account-changed");
        return say({ t: "signed", id: ask.id, event: save });
      } catch (err) {
        return refuse(workerWhy(err));
      }
    }

    if (ask.t === "follow") {
      // Only a world the user let change who they follow, by name, in the window. The worker checks the list is
      // theirs, looks at their relays itself, makes the one change and counts it.
      if (app || !more.includes("follows")) return refuse("not-allowed");
      // A visitor with no grant here: "are you sure?" on BitLogin's page first (docs/no-allow.md NA2).
      if (visitor && !noAsk) {
        if (!askGates.follow.take(Date.now())) return refuse("too-often");
        dropPending();
        const id = ask.id;
        pending = { id, ask: { what: "follow", ...(ask.add ? { add: ask.add } : { remove: ask.remove! }) }, list: ask.list, timer: setTimeout(() => pending?.id === id && dropPending("time"), ASK_WAIT_MS) };
        return say({ t: "asking", id });
      }
      try {
        const list = await headless.worldFollow(ask.list, ask.add ? { add: ask.add } : { remove: ask.remove! });
        if (list.pubkey !== pubkey) return refuse("account-changed");
        return say({ t: "signed", id: ask.id, event: list });
      } catch (err) {
        return refuse(workerWhy(err));
      }
    }

    if (ask.t === "bagAdd") {
      // For a guest, unasked; for an account, only a world it let put things in its bag, by name, in the window.
      // Only an item the world's own file says it offers. The worker finds the bag, checks the item and counts.
      if (app || !(guest || more.includes("items"))) return refuse("not-allowed");
      const no = (why: BagRefusal) => (notes.why(ask.id, "bad-request"), say({ t: "refused", id: ask.id, why }));
      const offered = offeredWith(await readWorldFile(site)).find((one) => one.item === ask.item);
      if (!offered) return no("item");
      try {
        const answer = await headless.worldBagAdd(ask.item, ask.bag, offered.relays);
        if ("why" in answer) return no(answer.why);
        if (answer.event.pubkey !== pubkey) return refuse("account-changed");
        return say({ t: "bagAdded", id: ask.id, event: answer.event, ...(answer.had ? { had: true as const } : {}) });
      } catch (err) {
        return refuse(workerWhy(err));
      }
    }

    if (ask.t === "score" || ask.t === "achieve") {
      // For any world its visitor allowed, and not for an application. Built whole in the worker, for the site the
      // hand-off was sealed for.
      if (app) return refuse("not-allowed");
      try {
        const score = ask.t === "score" ? await headless.worldScore(ask.world, ask.board, ask.score, { ...(ask.title ? { title: ask.title } : {}), ...(ask.format ? { format: ask.format } : {}) }) : await headless.worldAchieve(ask.world, ask.achievement, ask.title);
        if (score.pubkey !== pubkey) return refuse("account-changed");
        return say({ t: "signed", id: ask.id, event: score });
      } catch (err) {
        return refuse(workerWhy(err));
      }
    }

    if (ask.t === "seal" || ask.t === "unwrap" || ask.t === "reach" || ask.t === "messagesAuth") {
      // Only a world the user let send and read their private messages, by name, in the window.
      if (app || !more.includes("messages")) return refuse("not-allowed");
      try {
        // A relay that asked Messages to sign in (docs/message-relay-sign-in.md): built whole in the worker.
        if (ask.t === "messagesAuth") {
          if (guest) return refuse("guest");
          const auth = await headless.messagesAuth(ask.relay, ask.challenge);
          if (auth.pubkey !== pubkey || auth.kind !== 22242) return refuse("account-changed");
          return say({ t: "signed", id: ask.id, event: auth });
        }
        if (ask.t === "unwrap") return say({ t: "message", id: ask.id, message: await headless.worldUnwrap(ask.event) });
        if (ask.t === "reach") {
          const list = await headless.worldReach(ask.relays);
          if (list.pubkey !== pubkey) return refuse("account-changed");
          return say({ t: "signed", id: ask.id, event: list });
        }
        const sealed = await headless.worldSeal(ask.to, ask.text);
        if (sealed.message.pubkey !== pubkey || sealed.seals.some((seal) => seal.pubkey !== pubkey)) return refuse("account-changed");
        return say({ t: "sealed", id: ask.id, message: sealed.message, seals: sealed.seals });
      } catch (err) {
        return refuse(workerWhy(err));
      }
    }

    if (ask.t === "sessionsAuth" || ask.t === "sessionsSeal" || ask.t === "sessionsOpen") {
      // Your sessions relay (docs/sessions-relay.md): never for an application's set. The worker holds the rest: the
      // relay set with the account, and this site being that relay's own address, read again before each sign-in.
      if (app) return refuse("not-allowed");
      try {
        if (ask.t === "sessionsAuth") {
          const auth = await headless.sessionsAuth(ask.relay, ask.challenge);
          if (auth.pubkey !== pubkey || auth.kind !== 22242) return refuse("account-changed");
          return say({ t: "signed", id: ask.id, event: auth });
        }
        if (ask.t === "sessionsSeal") {
          const sealed = await headless.sessionsSeal(ask.to, ask.text, ask.replyTo);
          if (sealed.message.pubkey !== pubkey || sealed.seals.some((seal) => seal.pubkey !== pubkey)) return refuse("account-changed");
          return say({ t: "sessionsSealed", id: ask.id, message: sealed.message, seals: sealed.seals });
        }
        const opened = await headless.sessionsOpen(ask.event);
        if ("refused" in opened) return (notes.why(ask.id, "worker-refused"), say({ t: "refused", id: ask.id, ...(opened.refused === "not-sessions" ? { why: "not-sessions" as const } : {}) }));
        return say({ t: "sessionsMessage", id: ask.id, message: opened.message });
      } catch (err) {
        return refuse(workerWhy(err));
      }
    }

    if (ask.t === "pass") {
      // Not for an application: it is held to the set the user read. Counted apart from notes, so that signing
      // in does not use up a post. The worker builds all of it, for the site the hand-off was sealed for.
      // For an application only where the set it was approved for signs the pass's kind (passAllowed).
      if (!passAllowed(app) || ask.session === pubkey) return refuse(ask.session === pubkey ? "bad-request" : "not-allowed");
      if (!passGate.take(Date.now())) return refuse("too-often");
      try {
        const pass = await headless.roomPass(ask.session);
        // Signed by the account, or (Way 2) by the headset's own key, with the account's grant for it beside it.
        if (pass.pubkey !== (deviceGrant ? devicePub : pubkey)) return refuse();
        say({ t: "signed", id: ask.id, event: pass, ...(deviceGrant ? { device: deviceGrant } : {}) });
        void headless.touchSignerGrant(site, gate.times(), undefined, passGate.times()).catch(() => {});
      } catch (err) {
        refuse(workerWhy(err));
      }
      return;
    }

    // "sign".
    const now = Date.now();
    const prepared = app ? prepareForApp(app, ask.event, site, now / 1000) : guest ? prepareForGuest(ask.event, site, now / 1000) : prepareForSite(ask.event, site, now / 1000);
    if (!prepared) {
      noteRefusal({ site, why: app ? whyAppRefuses(app, ask.event, site) : "What it asked to sign isn't something BitLogin signs for a site.", fix: "site" });
      return refuse("not-allowed");
    }
    // A visitor with no grant here: a note asks "are you sure?" on BitLogin's page first; a reaction doesn't
    // (docs/no-allow.md NA2).
    // A BitBlocks app holding its set with no Allow (docs/no-allow.md NA9): a deletion in its set is still put to the
    // person on BitLogin's page, each time, as `propose` puts one. Signed there, at the yes.
    if (visitor && app && prepared.kind === 5) {
      const asked = prepareAsked(ask.event, site, now / 1000);
      if (!wantedAsks || !asked) return refuse(asked ? "not-allowed" : "bad-request");
      if (!askGates.sign.take(now)) return refuse("too-often");
      dropPending();
      const id = ask.id;
      pending = { id, ask: { what: "sign", event: asked }, timer: setTimeout(() => pending?.id === id && dropPending("time"), ASK_WAIT_MS) };
      return say({ t: "asking", id });
    }
    // The one note a whole batch's yes covers (batch.ts): spent by the next note, whether or not it would have asked.
    const covered = prepared.kind === 1 && batchPost.use(pubkey, site, now);
    if (visitor && !noAsk && !app && !guest && prepared.kind === 1 && !covered) {
      if (!askGates.post.take(now)) return refuse("too-often");
      dropPending();
      const id = ask.id;
      pending = { id, ask: { what: "post", event: prepared }, timer: setTimeout(() => pending?.id === id && dropPending("time"), ASK_WAIT_MS) };
      return say({ t: "asking", id });
    }
    const counted = app ? limitClass(prepared.kind) : null;
    if (!(counted ? gates[counted] : gate).take(now)) {
      noteRefusal({ site, why: "It asked BitLogin to sign more often than BitLogin allows a site, so the rest were refused for a while.", fix: "wait" });
      return refuse("too-often");
    }
    try {
      const signed = await headless.signEvent(prepared);
      if (signed.pubkey !== pubkey) return refuse("account-changed");
      say({ t: "signed", id: ask.id, event: signed });
      // Counted where loading the page again can't lose the count. What an application signs on timers is not
      // written down each time: that count starts again with the page, and is generous either way.
      if (!counted) void headless.touchSignerGrant(site, gate.times()).catch(() => {});
      else if (counted !== "quiet") void headless.touchSignerGrant(site, gates.public.times(), gates.sensitive.times()).catch(() => {});
    } catch (err) {
      refuse(workerWhy(err));
    }
  };

  /**
   * Take up a hand-off BitLogin's own page sealed for this site: from the window's Allow, or from a phone that signed
   * this headset in (docs/pair-a-headset.md). The same checks, the same grant, whichever way it came.
   */
  const takeHandoff = async (signer: HeadlessSigner, got: Awaited<ReturnType<HeadlessSigner["acceptHandoff"]>>, fromName?: string): Promise<void> => {
    // A hand-off sealed for an application names the site it was approved for. For another site it is refused.
    if ((got.app && got.app.site !== site) || (got.site && got.site !== site)) throw new Error("for another site");
    // A hand-off for a family is for this site's own family, as this page works it out, and no other.
    if (got.family && got.family !== familyOf(site)) throw new Error("for another family");
    profile = got.profile ?? null;
    // Signed in as an account by BitLogin's own page: no longer the guest, here.
    guest = false;
    deviceGrant = got.deviceGrant ?? null;
    vr = got.vr === true;
    grantFamily = got.family ?? null;
    devicePub = got.devicePubkey ?? null;
    app = got.app?.permissions ?? null;
    more = app || got.family ? [] : (got.more ?? []);
    gates = appGates();
    pubkey = got.pubkey;
    name = fromName ?? null;
    gate = createSignGate();
    passGate = createSignGate(passLimits);
    dropPending("gone");
    // Another account's receipts are not this one's: what was held is let go until BitLogin's page hands over more.
    forgetHeld();
    // A site the user left "remember" ticked for is kept, so they are not asked again when its page is next
    // loaded: until they take it back or sign out of it there, with no end of its own (2026-12-04, the owner). A
    // site they unticked it for is allowed for this visit: it lasts as long as the page does, and nothing is
    // written down. So does one that can't be kept (a browser that gives an embedded page no storage), and every
    // site while the lock is on. A family is kept by the family's own name; an application allowed with its family
    // too (SF5a) is kept as itself, by its own address.
    // A site let read private messages is asked again after seven days, however well BitLogin knows it: what
    // was read can't be unread, so the say is not left standing (the owner, 2026-11-20).
    const nowSec = Math.floor(Date.now() / 1000);
    until = !got.remember ? nowSec + SIGN_LIMITS.visitSec : more.includes("messages") ? nowSec + SIGN_LIMITS.messagesSec : SIGN_LIMITS.openUntil;
    // Way 2: never past the account's grant for the headset's own key.
    if (deviceGrant) until = Math.min(until, Number(deviceGrant.tags.find((t) => t[0] === "expiration")?.[1]) || 0);
    remembered = got.remember === true && (await signer.keepSignerGrant({ site, until, ...(name ? { name } : {}) }).catch(() => false));
    keptForVisit = got.remember === true && !remembered;
    // Another signer frame at this address takes up what is kept now (a sign-in for the family reaches both).
    tellBeside();
    if (!remembered) until = Math.min(until, Math.floor(Date.now() / 1000) + SIGN_LIMITS.visitSec);
    // What an account before this one held here is written over: nothing of theirs is left for this one.
    keepHeld();
  };

  const fromWindow = async (e: MessageEvent) => {
    const msg = readHandoffMessage(e.data);
    if (!msg || !e.source) return;
    const back = (m: HandoffMessage) => (e.source as Window).postMessage(handoffMessage(m), me);
    if (msg.t === "hello") {
      // Not yet known which site this is in (it hasn't spoken): the window is left to ask again.
      if (!site) return;
      await remember();
      try {
        const recipient = await helloKeys.for(msg.nonce, e.source);
        // A suspended frame can miss its timer. Never reconfirm expired consent to a waiting window.
        if (pending?.reviewUntil !== undefined && Date.now() >= pending.reviewUntil) dropPending("time");
        asking = { nonce: msg.nonce, from: e.source };
        if (pending) notes.shown(pending.id);
      lastWindow = asking;
        back({ t: "frame", nonce: msg.nonce, world: site, recipient, ...(guest && pubkey ? { guest: true as const } : {}), ...(vr && pubkey ? { vr: true as const } : {}), ...(wanted ? { wants: wanted } : {}), ...(turnedDown ? { turnedDown: true } : {}), ...(!wanted && wantedMore.length ? { more: wantedMore } : {}), ...(!wanted && pubkey && !app && more.length ? { has: more } : {}), ...(familyAsked && !wantedMore.length ? { family: true as const } : {}), ...(pubkey && pending ? { ask: pending.ask, pubkey } : {}) });
      } catch {
        /* no worker: the window finds no signer, and offers nothing */
      }
      return;
    }
    if (msg.t === "answer") {
      // Only from the window that said hello, with the word it gave, and for the site this is really in.
      if (!asking || asking.nonce !== msg.nonce || asking.from !== e.source || msg.world !== site) return;
      const was = pending;
      // A review can outlive its request. Even an old "no" must never answer a later question.
      if (!was || !pubkey || msg.review !== (was.ask.what === "backlog" ? was.ask.review : undefined)) return back({ t: "done", nonce: msg.nonce, ok: false });
      clearTimeout(was.timer);
      pending = null;
      const yes = !!(msg.batch || msg.backlog || msg.event || msg.wallet || msg.paid || msg.saved || msg.file || msg.tipped || msg.bought || msg.listed || msg.confirmed || msg.unconfirmed || msg.failed);
      notes.pressed(was.id, yes);
      let reply: SignerReply = { t: "refused", id: was.id };
      if (was.ask.what === "batch") {
        const result = msg.batch !== undefined ? readBatchResult(msg.batch, was.ask.files) : null;
        if (result) {
          reply = { t: "files-saved", id: was.id, ...result };
          // The pace is against questions nobody wanted. This one had the person's press, which no world can give itself,
          // so the count starts again: a big save is more than one batch, and a retry follows one that stopped partway.
          if (result.files.length > 0) askGates.batch = createSignGate(ASK_LIMITS);
          if (!result.partial && was.ask.post) batchPost.allow(pubkey, site, Date.now());
        } else if (was.batchDone?.length) reply = { t: "files-saved", id: was.id, files: was.batchDone, partial: true, reason: "window-closed" };
      }
      if (was.ask.what === "backlog" && msg.backlog && was.ask.request.owner === pubkey && Date.now()/1000 < until) {
        const result = checkedBacklogResult(was.ask.request, msg.backlog);
        if (result) reply = { t: "backlog-result", id: was.id, result };
      }
      if (was.ask.what === "wallet" && cleanWalletUri(msg.wallet)) reply = { t: "wallet", id: was.id, uri: cleanWalletUri(msg.wallet) };
      // Paid: only where it is the invoice this site asked to have paid. The site learns that, and nothing of the wallet.
      if (was.ask.what === "pay" && msg.paid?.invoice === was.ask.invoice) reply = { t: "paid", id: was.id, ...(msg.paid.preimage ? { preimage: msg.paid.preimage } : {}) };
      // A tip: only for the amount this site asked. Whom it went to was BitLogin's page's to find, and is not said.
      if (was.ask.what === "tip" && msg.tipped?.sats === was.ask.sats) reply = { t: "paid", id: was.id, ...(msg.tipped.preimage ? { preimage: msg.tipped.preimage } : {}) };
      // Bought: only with a receipt a known service signed, for this listing and this account, that has not run out.
      if (was.ask.what === "buy" && msg.bought) {
        const receipt = readReceipt(msg.bought.receipt, services);
        if (receiptGood(receipt, { buyer: pubkey, listing: was.ask.listing, now: Date.now() / 1000 })) {
          reply = { t: "bought", id: was.id, receipt: receipt!.event, ...(msg.bought.delivery ? { delivery: msg.bought.delivery } : {}) };
          held = heldReceipts([receipt!.event, ...held.filter((event) => event.id !== receipt!.event.id)], pubkey, services);
          keepHeld();
        } else reply = { t: "unconfirmed", id: was.id }; // BitLogin's page said bought: never "refused" after that (PY16).
      }
      if (was.ask.what === "buy" && msg.unconfirmed) reply = { t: "unconfirmed", id: was.id, order: msg.unconfirmed.order };
      // A world's list: passed on only if it is exactly the list the world handed over, with the one change, signed by
      // this account, for that world. What the page built is checked here again, as a proposed profile is.
      if (was.ask.what === "guests" && msg.listed && isListAsked(msg.listed, { pubkey, world: was.ask.world, change: was.ask.change, key: was.ask.key, list: was.ask.list, now: Date.now() / 1000 })) reply = { t: "signed", id: was.id, event: msg.listed };
      // A file saved, or the one file the person chose: passed on as BitLogin's own page gave it.
      if (was.ask.what === "save" && msg.saved) reply = { t: "file-saved", id: was.id, ...msg.saved };
      if (was.ask.what === "pick" && msg.file) reply = { t: "file", id: was.id, ...msg.file };
      if (was.ask.what === "look" && msg.event) {
        // Signed and published by BitLogin's own page, at the person's press. Passed on only if it is exactly the note
        // that was put to them, by this account, and a look note in every tag (its time is the page's to set later
        // than their newest look, so it is checked to be near now, not equal).
        const signed = msg.event;
        const asked = was.ask.event;
        // Its files saved at the press: each stand-in now an address that names the same hash, and nothing else changed.
        const sameAsAsked = verifyNostrEvent(signed) && signed.pubkey === pubkey && signed.kind === asked.kind && signed.content === "" && (was.ask.files ? standinsFilled(asked.tags, signed.tags) : JSON.stringify(signed.tags) === JSON.stringify(asked.tags)) && isLookNote(signed) && Math.abs(signed.created_at - Date.now() / 1000) < 600;
        if (sameAsAsked) reply = { t: "signed", id: was.id, event: signed, ...(was.ask.files ? { files: savedFiles(was.ask.files, asked.tags, signed.tags) } : {}) };
      }
      if (was.ask.what === "item" && msg.event) {
        // Signed and published by BitLogin's own page: exactly the item built here, its files where they were saved.
        const signed = msg.event;
        const asked = was.ask.event;
        const sameAsAsked = verifyNostrEvent(signed) && signed.pubkey === pubkey && signed.kind === 37303 && signed.content === "" && standinsFilled(asked.tags, signed.tags) && Math.abs(signed.created_at - Date.now() / 1000) < 600;
        if (sameAsAsked) reply = { t: "signed", id: was.id, event: signed, files: savedFiles(was.ask.files, asked.tags, signed.tags) };
      }
      // Nothing took the files: said, so the world can say why.
      if ((was.ask.what === "item" || was.ask.what === "look") && msg.failed === "host") reply = { t: "refused", id: was.id, why: "host" };
      if (was.ask.what === "post" && msg.event) {
        // As `sign`, below: passed on only if it is exactly the note that was put to them, by this account, and now.
        const signed = msg.event;
        const asked = was.ask.event;
        const sameAsAsked = verifyNostrEvent(signed) && signed.pubkey === pubkey && signed.kind === asked.kind && signed.content === asked.content && JSON.stringify(signed.tags) === JSON.stringify(asked.tags) && Math.abs(signed.created_at - Date.now() / 1000) < 600;
        if (sameAsAsked) {
          reply = { t: "signed", id: was.id, event: signed };
          // The first yes in a world is its standing yes for posting and following there (the owner, 2026-12-16).
          await keepNoAsk();
        }
      }
      if (was.ask.what === "unseal" && msg.confirmed && headless) {
        // Opened here, at the person's yes, by the worker that holds the app to its set: the page never saw it.
        try {
          reply = { t: "text", id: was.id, text: await headless.appDecryptEvent(was.sealed) };
        } catch (err) {
          notes.why(was.id, workerWhy(err));
          /* refused, below */
        }
      }
      if (was.ask.what === "follow" && msg.confirmed && headless) {
        try {
          const list = await headless.worldFollow(was.list, was.ask.add ? { add: was.ask.add } : { remove: was.ask.remove! });
          if (list.pubkey === pubkey) {
            reply = { t: "signed", id: was.id, event: list };
            // The first yes in a world is its standing yes for posting and following there (the owner, 2026-12-16).
            await keepNoAsk();
          }
        } catch (err) {
          notes.why(was.id, workerWhy(err));
          /* refused, below */
        }
      }
      if (was.ask.what === "sign" && msg.event) {
        // BitLogin's own page signed it, with the person's say. It is passed on only if it is exactly what was
        // put to them: signed by the account this site is signed in as, the same kind, words and tags, and now.
        const signed = msg.event;
        const asked = was.ask.event;
        const sameAsAsked = verifyNostrEvent(signed) && signed.pubkey === pubkey && signed.kind === asked.kind && signed.content === asked.content && JSON.stringify(signed.tags) === JSON.stringify(asked.tags) && Math.abs(signed.created_at - Date.now() / 1000) < 600;
        if (sameAsAsked) reply = { t: "signed", id: was.id, event: signed };
      }
      say(reply);
      return back({ t: "done", nonce: msg.nonce, ok: reply.t !== "refused" || (!msg.batch && !msg.backlog && !msg.event && !msg.wallet && !msg.paid && !msg.saved && !msg.file && !msg.tipped && !msg.bought && !msg.listed && !msg.confirmed) });
    }
    if (msg.t === "progress") {
      // One more file of a batch saved: from the window that asked, for this site, and checked against what was asked.
      if (!asking || asking.nonce !== msg.nonce || asking.from !== e.source || msg.world !== site) return;
      const now = pending;
      if (!now || now.ask.what !== "batch" || msg.total !== now.ask.files.length) return;
      const files = [...(now.batchDone ?? []), msg.saved];
      const so = readBatchResult(files.length < now.ask.files.length ? { files, partial: true, reason: "window-closed" } : { files }, now.ask.files);
      if (!so || so.files.length !== msg.done) return;
      now.batchDone = so.files;
      // Still at work: the wait starts again with each file, so a long save isn't dropped halfway.
      clearTimeout(now.timer);
      const id = now.id;
      now.timer = setTimeout(() => pending?.id === id && dropPending("time"), ASK_WAIT_MS);
      return say({ t: "files-saving", id, done: msg.done, total: msg.total });
    }
    if (msg.t === "held") {
      // From the window or panel that last said hello, for the site this is really in, and only once signed in.
      if (!lastWindow || lastWindow.nonce !== msg.nonce || lastWindow.from !== e.source || msg.world !== site || !pubkey) return;
      held = heldReceipts(msg.receipts, pubkey, services);
      keepHeld();
      return;
    }
    if (msg.t === "guestSeal") {
      // Only from the window that said hello, with the word it gave, and for the site this is really in. That window is
      // BitLogin's own: the headset page, which asks only once the phone typed the number it shows, or the sign-in window,
      // at the guest's press on "Secure this account" (docs/guest-accounts.md G6a). At the pairing's pace.
      if (!asking || asking.nonce !== msg.nonce || asking.from !== e.source || msg.world !== site) return;
      const sealed = guest && pubkey && pairGate.take(Date.now()) ? await (await load()).sealGuest(msg.to).catch(() => null) : null;
      return back({ t: "guestSealed", nonce: msg.nonce, sealed });
    }
    if (msg.t !== "grant") return;
    // The same hand-off again, from the window that passed it on, with its word: a page that heard no answer asks again
    // (a world held back answers late). It is told how that one went, and it is never opened twice: its key is gone
    // once used, and a second opening would fail and lock the account it just signed in.
    if (taken && taken.from === e.source && taken.nonce === msg.nonce && taken.payload === msg.sealed.payload) {
      const how = await taken.ok;
      return back({ t: "done", nonce: msg.nonce, ok: how.ok, ...(how.ok && how.forVisit ? { forVisit: true as const } : {}) });
    }
    // Only from the window that said hello, with the word it gave, and for the site this is really in.
    if (!asking || asking.nonce !== msg.nonce || asking.from !== e.source || msg.world !== site) return;
    asking = null;
    const ok = (async () => {
      const from = performance.now();
      try {
        const signer = await load();
        await takeHandoff(signer, await signer.acceptHandoff(msg.sealed), msg.name);
        notes.allow("window", keptForVisit ? "this-visit" : "ok", from);
        return { ok: true, forVisit: keptForVisit };
      } catch (err) {
        notes.allow("window", err instanceof Error && err.message.startsWith("for another ") ? "other-site" : "worker-failed", from);
        if (pubkey) notes.ended("bad-hand-off");
        void lock();
        return { ok: false, forVisit: false };
      }
    })();
    taken = { from: e.source, nonce: msg.nonce, payload: msg.sealed.payload, ok };
    const how = await ok;
    back({ t: "done", nonce: msg.nonce, ok: how.ok, ...(how.ok && how.forVisit ? { forVisit: true as const } : {}) });
    say(state());
  };

  const onMessage = (e: MessageEvent) => {
    if (e.source === window.parent) return void fromSite(e);
    // Anything else must be a page of this origin. The browser vouches for where a message came from.
    if (e.origin === me && e.source !== window) void fromWindow(e);
  };
  window.addEventListener("message", onMessage);
  // While the page stays open, the worker is asked again every hour.
  const watch = setInterval(() => void checkTakenBack(), 3_600_000);
  // Said to the page that embeds this, where the browser says which page that is: it is here. Nothing is ever sent
  // to an address this doesn't know. Where the browser doesn't say (no ancestorOrigins), nothing is said: the site
  // asks "state" once the frame has loaded, and the answer goes to the address that question came from.
  if (site) {
    window.parent.postMessage(signerMessage({ t: "ready" }), site);
    // And if this site was allowed before, it is told so without having to ask.
    void remember().then(() => {
      if (pubkey) say(state());
    });
  }
  return {
    embedded: true,
    stop() {
      clearInterval(watch);
      window.removeEventListener("message", onMessage);
      void lock();
    }
  };
}
