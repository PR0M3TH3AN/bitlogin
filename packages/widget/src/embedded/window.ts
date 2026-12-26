/**
 * BitLogin's sign-in window, the part with no interface (docs/sign-in-window.md
 * §SW3): finding this origin's own embedded signer inside the page that
 * opened the window, and handing it a key that can only sign.
 *
 * The page that uses this draws the question and the Allow button, and signs
 * the user in with the ordinary widget if they aren't. This does the rest.
 *
 * It speaks only to a page of this origin. A message addressed to this
 * origin is delivered to nothing else, so a site posing as the signer hears
 * nothing; and with no signer found, there is nothing to allow.
 */
import { BEGIN_WAIT_MS, BEGIN_WITHIN_MS } from "./openAsk.js";
import type { HeadlessSigner } from "../headless.js";
import type { NostrEvent } from "@bitlogin/core/nostr";
import { handoffMessage, readHandoffMessage, type Asked, type HowItStands } from "./policy.js";
import { describePermissions, heldAsLocal, knownAppName, mayHold, nameOfAddress, RESERVED_KINDS, type AppPermissions, type PermissionWords } from "./permissions.js";
import { familyDomain, inFamily, knownFamily } from "./family.js";
import { familyOf } from "./publicSuffix.js";
import type { WorldMore } from "./follows.js";
import { framesOfClient } from "./panel.js";
import { worldSetNow, type FrameSaid } from "./worldSet.js";

export { describePermissions, knownAppName, nameOfAddress, type AppPermissions, type PermissionWords };
export { AGENT_COMMENT_SITES, AGENTS_WORDS, mayCommentToAgents } from "./agents.js";
export { FOLDER_SERVER_LINE, FOLDER_UNREAD, FOLDER_WORDS, mayHaveOwnFolder } from "./ownFolder.js";
export { declineFamily, standingFor, describeAllowed, familyDeclined, familyOffer, loadAllowed, recordAllowed, removeAllowed, saveAllowed, type AllowedSite } from "./allowed.js";
export { familyDomain, familyOf, inFamily, knownFamily };
export { askStorageAccess, askStorageHandle, grantedStorageHandle, storageAccessState } from "../storageAccess.js";
export { leavingWaits, paymentBegins } from "../paymentGate.js";
export { SIGN_LIMITS, type Asked } from "./policy.js";
export { ACCOUNT_NAME, ACCOUNT_OPEN } from "./names.js";
export { approvalWindowFeatures, inHeadsetBrowser } from "./headset.js";
export { accountPageOk, deviceLabel, headsetPagesFor, headsetPairUrl, normalizeCode, numberChoices, pairUrl, PAIRING_PAUSED, PAUSED_WORDS, phoneAddress, readPairLink, type PairOffer } from "./pair.js";
export { renderQrSvg } from "../qr.js";
export { codeOnScreen, tellBrowser } from "../browserTold.js";
export { MAKE_CODE_MS, qrNumberChoices, readQrText, SCAN_NUDGE_MS, SCAN_WAIT_MS, showQrNumber, TookTooLong, within } from "./pairQr.js";
export { isSignInAddress } from "./permissions.js";
export { knownAppsIn, VR_CHOICES, VR_LIMIT_LINE, VR_LISTED, VR_WAY, VR_WITH_SET, vrAllowedFor } from "./vrWay.js";
export { describeAsked, describeFollow, type AskedWords } from "./careful.js";
export { encodeNpub } from "@bitlogin/core/nostr";
export { forgetRefusals, loadRefusals, type Refusal, type RefusalFix } from "./refusals.js";
export { readTypedAddress } from "./takeBack.js";
export { LOOK_PARTS, LOOK_WORDS, lookLines, readLookNote, type LookModel, type LookParts } from "./look.js";
export { applyChange, keepersOf, readOwnerList, resolveOwnerList, scopeOf, type GuestChange } from "./guests.js";
export { describeItem, fillStandins } from "./itemAsk.js";
export { askLockDevice } from "../lockDevice.js";
// BitLogin's passkey window, for login.bitportal.network where the browser can't use bitlogin.network's passkeys (docs/one-site-login.md).
export { servePasskeyWindow } from "../passkeyWindowAnswer.js";
export { passkeyStoresLine, passkeySupported } from "../passkey.js";
export { passkeyCredential } from "../passkeyCredential.js";
export { PANEL_BUY_HOSTS, PANEL_CLIENTS, PANEL_FRAMED_BY, PANEL_SITE_MODES, panelClientAllowed, panelFramedBySite, panelMessage, readPanelControl, readPanelHello, type PanelHello, type PanelMode, type PanelToClient } from "./panel.js";

export interface FoundSigner {
  /** The site the signer is embedded in, as the browser reported it to the signer. Show this, exactly. */
  readonly site: string;
  /**
   * What the site said it wants, if it is an application (§SW9): already
   * read and tidied. Show it, with `describePermissions`, before Allow. Null
   * for a site that declared nothing: it is asking for a note and a reaction.
   */
  readonly wants: AppPermissions | null;
  /**
   * The set this world's application asks for, said by any of its signers, for a headset's offer (docs/pair-a-headset.md
   * P1, 2026-12-11). A page may hold two (an application's client, and the world signer beside it with no set, which is
   * the one a headset takes): the set is the application's, for the same site, whichever frame the grant goes to. Where
   * none has said one yet (a frame made anew hears its world's `want` after the first hello), they are asked again, for
   * up to `timeoutMs`. Null where none says one: the offer carries no set, and the world asks for it in the headset.
   */
  worldSet(timeoutMs?: number): Promise<AppPermissions | null>;
  /**
   * Hand the signer the session's key, sealed inside the workers. Call it
   * only after the user pressed Allow on a page that showed `site`. `remember`
   * is whether they left it ticked. Resolves
   * true once the signer says it is unlocked.
   */
  grant(session: Pick<HeadlessSigner, "exportHandoff">, name?: string, remember?: boolean, forFamily?: boolean, withMore?: boolean, /** Allowed earlier, and handed over again: when that was (allowed.ts, `standingFor`). */ at?: number): Promise<boolean>;
  /**
   * The signer holds a sign-in now, or the person signed out there: what was allowed earlier is not handed over again,
   * and the whole question is put (allowed.ts, `standingFor`).
   */
  readonly full: boolean;
  /**
   * What a world asked to be let do beyond a note and a reaction, by name
   * ("follows", "messages", "items": follows.ts).
   * Say it on the page in BitLogin's own words, and give the user a way to
   * allow the site without it. It is handed over only where `grant` is
   * called with `withMore`. Empty for an application, and never with a
   * family: it is for one site, by its own address.
   */
  readonly more: readonly WorldMore[];
  /**
   * What the site was already let do, by name, when the window opened. It
   * is kept whichever way the user allows the site again; `more` minus this
   * is what is new, and what the question is about.
   */
  readonly has: readonly WorldMore[];
  /**
   * Something the site put to the person (§SW20): a careful kind to sign, or the use of a wallet. Null when there
   * is nothing waiting. Where there is, this is what the page is for: show it, and bring back `answer`.
   */
  readonly ask: Asked | null;
  /** The account the site is signed in as, where it put something to the person: the answer must be that account's. */
  readonly askedAs: string | null;
  /** Check that the same review is still outstanding before acting on the press. */
  backlogPending(): Promise<boolean>;
  /**
   * What the person answered: the event, signed by this origin's own session, or the wallet connection, or
   * nothing (they said no). Resolves true once the signer has passed it on, or heard the no; false where it refused it;
   * null where it said nothing in time, so nobody knows.
   */
  answer(result: { backlog: import("./backlog.js").BacklogResult } | { event: NostrEvent; noAsk?: true } | { confirmed: true; noAsk?: true } | { wallet: string } | { paid: { invoice: string; preimage?: string } } | { saved: { name: string; size: number; private: boolean; url?: string } } | { file: { name: string; type: string; bytes: Uint8Array; url?: string } } | { tipped: { sats: number; preimage?: string } } | { bought: { receipt: NostrEvent; delivery?: string } } | { listed: NostrEvent } | { failed: "host" } | null): Promise<boolean | null>;
  /** This browser gives the site's frame nothing to keep a yes in: known before the press, and said there. */
  readonly visit: boolean;
  /**
   * Until when `begin` can still answer "stands", by `Date.now()`: after it the page has stopped waiting, and no payment
   * may be offered. Never where the signer is one from before `begin`.
   */
  readonly payBy: number;
  /** How this question stands here, told to its signer when it asks. A panel is kept after its question was put away. */
  onHowItStands(say: () => HowItStands, /** Its page asks for it to be put away: do so, as the person's "not now". False where it stays, since money may be on its way. */ away?: () => boolean): void;
  /**
   * At the press, before any money goes: whether the question still stands, and from then on no other of that page takes
   * its place. "over" where the page no longer waits; "silent" where its signer didn't answer in time (a phone may let a
   * page behind this one sleep). Nothing may be paid at either, and after "silent" it can be asked again.
   */
  begin(): Promise<"stands" | "over" | "silent">;
  /**
   * Hand the site's signer the person's receipts for that site's own listings (docs/paying.md), so it can answer
   * `have` with no question. Only once it is signed in. They replace what it held.
   */
  hold(receipts: NostrEvent[]): void;
  /**
   * The signer's one-time key for this hand-off: what a phone seals to, where BitLogin's own /headset/ page signs the
   * headset in from a phone (Way 1, docs/pair-a-headset.md). Nothing secret.
   */
  readonly recipient: string;
  /**
   * Pass on a hand-off sealed elsewhere (by the phone, to `recipient`), as `grant` passes one: the signer opens it, checks
   * it is for its own site, and keeps it. This page never holds the key. Resolves true once the signer took it up.
   */
  passOn(sealed: { senderPublicKey: string; payload: string }): Promise<boolean>;
  /**
   * One try at `passOn`, saying how it ended: "taken", the signer took it up; "refused", the signer opened it and turned
   * it down, so trying again can't help; "silent", no answer within 8 s (the world paused, or gone). The same sealed
   * hand-off may be passed on again: a signer that already took it says how that went, and never opens it twice.
   */
  tryPassOn(sealed: { senderPublicKey: string; payload: string }): Promise<"taken" | "refused" | "silent">;
  /**
   * Once taken: true where the signer was asked to keep the grant and couldn't (a browser that gives the world's
   * frame no storage it keeps), so it lasts for this visit only (2026-12-11). False otherwise, and before.
   */
  readonly forVisit: boolean;
  /**
   * Say hello again, with this page's own word, wherever the signer may be (a world that went quiet may have been
   * held back, or reloaded). "same": the signer whose key is `recipient` answered, and a hand-off may go to it again;
   * "new": a signer answered with another key (the world made it anew, or another BitLogin page asked it since), and a
   * hand-off sealed to `recipient` can't open there, so nothing is sent to it; "none": no answer in the time given.
   */
  findAgain(timeoutMs?: number): Promise<"same" | "new" | "none">;
  /** The signer is signed in as its family's guest account, not yet secured. */
  readonly guest: boolean;
  /** It asks for a folder of its own in the person's files (ownFolder.ts), and knows of no yes to that yet. */
  readonly own: boolean;
  /** This address has BitLogin inside VR, by the family's grant: said on the Allow screen for an application's set. */
  readonly vr: boolean;
  /**
   * Have the signer seal its guest's phrase to a phone's throwaway key ("Create an account using Phone"). Asked only by
   * BitLogin's own headset page, once that phone typed the number the page shows. Null where it holds no guest.
   */
  sealGuest(to: string): Promise<{ senderPublicKey: string; payload: string } | null>;
  /** Whether BitLogin knows this address. A remembered site is kept thirty days if it does, seven if not (§SW11). */
  readonly known: boolean;
  /**
   * The family of sites this one is in, `https://*.domain`, where one may be
   * offered (docs/site-family.md SF3), or "". Never for an application. The
   * embedded signer works it out again, and refuses a hand-off for another.
   */
  readonly family: string;
  /** Whether BitLogin knows that family: then it is kept thirty days, and otherwise seven. */
  readonly knownFamily: boolean;
  /**
   * The world asked for its family before its first sign-in (site-family.md SF4a), and it is one BitLogin knows: offer
   * it here even with no earlier site of it allowed, unless the lock is on or it was turned down lately.
   */
  readonly familyAsked: boolean;
  /**
   * The site asked for more than a note and a reaction, and may not have it
   * at this address: so `wants` is null, and what Allow gives is the plain
   * grant. Say so on the page, or the user is shown a smaller question than
   * the one the site asked with no word of it.
   */
  readonly turnedDown: boolean;
  /**
   * `wants` includes kinds reserved to a named address, held here only
   * because this BitLogin and the site are both local copies. Say so.
   */
  readonly local: boolean;
}

export interface FindSignerOptions {
  /** How long to keep asking before giving up, in milliseconds. A signer may still be loading. */
  timeoutMs?: number;
  /**
   * Look in the frames of the page that shows this one (the sign-in panel,
   * §SW19), not in the page that opened it (the window).
   */
  inClient?: boolean;
  /**
   * Opened by BitLogin's own panel, where its browser keeps nothing (2026-12-09, D3): look where the panel looks, in
   * the frames of the page that shows the panel, not in the panel. The caller checks the opener is that panel.
   */
  viaPanel?: boolean;
  /** Take only a signer that reports this site. The panel is told which world it is for, and shows no other. */
  world?: string;
  /**
   * Which signer to take where a page has two (an application's own client, and a family site's signer beside it,
   * as BitPortal's room has). "world": the one that declared no set, which is the one a headset is signed in to
   * from a phone. Otherwise the one that has something to put to the person (a question, or a set to allow), which
   * is what the sign-in window is opened for. One signer alone is taken either way.
   */
  prefer?: "world";
}

/**
 * Look for this origin's embedded signer in the page that opened this
 * window, or, for the panel, in the frames of the page that shows it.
 * Resolves with it, or with null when there is no such page, or none
 * answers: then there is nothing to allow.
 */
export function findEmbeddedSigner(opts: FindSignerOptions = {}): Promise<FoundSigner | null> {
  if (typeof window === "undefined") return Promise.resolve(null);
  const opener = opts.inClient ? null : (window.opener as Window | null);
  if (opts.inClient ? window.parent === window : !opener) return Promise.resolve(null);
  /** Where a signer may be: the opener's frames, or the client's and theirs. Read again on each try: a world may still be loading. */
  const candidates = (): Window[] =>
    opts.inClient ? framesOfClient(window) : opts.viaPanel ? framesOfClient(opener!) : Array.from({ length: opener!.frames.length }, (_, i) => opener!.frames[i]!);
  const me = location.origin;
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const nonce = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return new Promise((resolve) => {
    let frame: Window | null = null;
    let settled = false;
    let onDone: ((ok: boolean, forVisit: boolean) => void) | null = null;
    let forVisit = false;
    let howItStands: () => HowItStands = () => "shown";
    let putAway: (() => boolean) | undefined;
    let onBegun: ((said: "stands" | "over") => void) | null = null;
    let onSealed: ((sealed: { senderPublicKey: string; payload: string } | null) => void) | null = null;
    let onFrameAgain: ((source: Window, msg: Extract<NonNullable<ReturnType<typeof readHandoffMessage>>, { t: "frame" }>) => void) | null = null;
    /** Say hello to every frame of the opener. Only one of this origin's own can hear it. */
    const call = () => {
      if (frame) return;
      try {
        for (const candidate of candidates()) candidate.postMessage(handoffMessage({ t: "hello", nonce }), me);
      } catch {
        /* the page that opened this has gone, or cut its link: nothing is found */
      }
    };
    const again = setInterval(call, 350);
    const giveUp = setTimeout(() => {
      clearInterval(again);
      if (!settled) {
        settled = true;
        window.removeEventListener("message", onMessage);
        resolve(null);
      }
    }, opts.timeoutMs ?? 6000);
    const onMessage = (e: MessageEvent) => {
      // Only this origin's own pages are listened to.
      if (e.origin !== me || !e.source || e.source === window) return;
      const msg = readHandoffMessage(e.data);
      if (!msg || msg.nonce !== nonce) return;
      if (msg.t === "done" && frame && e.source === frame) return void onDone?.(msg.ok, msg.forVisit === true);
      if (msg.t === "there" && frame && e.source === frame) return void frame.postMessage(handoffMessage({ t: "there", nonce, how: msg.away && putAway ? (putAway() ? "gone" : "paying") : howItStands() }), me);
      if (msg.t === "begun" && frame && e.source === frame) return void onBegun?.(msg.ok ? "stands" : "over");
      if (msg.t === "guestSealed" && frame && e.source === frame) return void onSealed?.(msg.sealed);
      // Every signer's last answer, before and after one is chosen: one heard late still says what its world wants.
      if (msg.t === "frame") heard.set(e.source as Window, msg);
      if (msg.t === "frame" && frame) return void onFrameAgain?.(e.source as Window, msg);
      if (msg.t !== "frame" || frame) return;
      // The panel was told which world it is for: a signer in any other frame is not the one that asked.
      if (opts.world && msg.world !== opts.world) return;
      // A page may hold two signers. Each answers; a moment is given for the second, and one is chosen.
      if (answers.some((a) => a.source === e.source)) return;
      answers.push({ source: e.source as Window, msg });
      if (answers.length === 1) setTimeout(choose, 250);
    };
    const heard = new Map<Window, FrameSaid>();
    const answers: { source: Window; msg: Extract<NonNullable<ReturnType<typeof readHandoffMessage>>, { t: "frame" }> }[] = [];
    const choose = () => {
      if (frame || settled) return;
      // "world": the signer with no set, and of those the one that said it is the world's (its family, its guest) before
      // one that has said nothing yet: an application's client made a moment ago says its set only once its world asks.
      const picked =
        (opts.prefer === "world" ? (answers.find((a) => !a.msg.wants && (a.msg.guest || a.msg.family)) ?? answers.find((a) => !a.msg.wants)) : (answers.find((a) => a.msg.ask) ?? answers.find((a) => a.msg.wants))) ?? answers[0]!;
      const msg = picked.msg;
      frame = picked.source;
      clearInterval(again);
      clearTimeout(giveUp);
      settled = true;
      const { world } = msg;
      // The frame's key: what it said at first, and what it says now where it was asked again before anything was sealed
      // to it (worldSet). A frame whose worker went, between the two, gives a fresh one (helloKey.ts).
      let recipient = msg.recipient;
      /** What the chosen frame said last: its guest and its VR are read from it. */
      let chosen = msg;
      /**
       * Prefer "world", where the frame chosen hasn't said it is the world's (no family) and another of this world's
       * frames, with no set, has: that one is the world signer, answering late (2026-12-14, the forced order: an
       * application's client made anew answered first, was chosen, and had no guest to secure). Only before anything is
       * sealed: worldSet, just before the offer.
       */
      const worldSignerInstead = (m: FrameSaid & { recipient?: string }) => opts.prefer === "world" && !chosen.family && m.world === world && !m.wants && m.family === true;
      const tookWants = !!msg.wants;
      /** One try at passing on a sealed hand-off: see FoundSigner.tryPassOn. */
      const tryPassOn = async (sealed: { senderPublicKey: string; payload: string }): Promise<"taken" | "refused" | "silent"> => {
        const answered = new Promise<"taken" | "refused" | "silent">((done) => {
          onDone = (ok, visit) => {
            if (ok) forVisit = visit;
            done(ok ? "taken" : "refused");
          };
          setTimeout(() => done("silent"), 8000);
        });
        frame!.postMessage(handoffMessage({ t: "grant", nonce, world, sealed }), me);
        const how = await answered;
        // Still listening where it wasn't taken in time (2026-12-07): a world held back while this page is in front
        // answers late, and the page asks again. That answer, when it comes, is the one heard.
        if (how === "taken") window.removeEventListener("message", onMessage);
        return how;
      };
      // Checked again here, on the page that shows it: a set this site may not hold is no request at all.
      const wants = msg.wants && mayHold(world, msg.wants) ? msg.wants : null;
      const turnedDown = msg.turnedDown === true || (!!msg.wants && !wants);
      const has = wants ? [] : (msg.has ?? []);
      // What is asked now and was not had before: the question is about these.
      const more = wants ? [] : (msg.more ?? []).filter((name) => !has.includes(name));
      // More than a note and a reaction is for this one site: no family is offered beside it. An application may have
      // its family offered beside its own set only where it asked, for a family BitLogin knows (SF5a).
      const own = familyOf(world);
      const family = wants ? (msg.family === true && !!own && knownFamily(own) ? own : "") : more.length || has.length ? "" : own;
      resolve({
        site: world,
        wants,
        known: knownAppName(world) !== null,
        family,
        knownFamily: family ? knownFamily(family) : false,
        // Worked out again on this page: its own family, by the browser's address for it, and one BitLogin knows.
        familyAsked: msg.family === true && !!family && knownFamily(family),
        turnedDown,
        more,
        has,
        local: !!wants && heldAsLocal(world) && [...wants.sign, ...wants.read].some((kind) => RESERVED_KINDS.includes(kind)),
        ask: msg.ask ?? null,
        askedAs: msg.ask ? (msg.pubkey ?? null) : null,
        async backlogPending() {
          const ask = msg.ask;
          if (!frame || ask?.what !== "backlog") return false;
          return new Promise<boolean>((resolve) => {
            const end = (ok: boolean) => {
              clearTimeout(timer);
              onFrameAgain = null;
              resolve(ok);
            };
            const timer = setTimeout(() => end(false), 3000);
            onFrameAgain = (source, fresh) => {
              if (source !== frame) return;
              end(fresh.world === world && fresh.pubkey === msg.pubkey && fresh.ask?.what === "backlog" && fresh.ask.review === ask.review);
            };
            frame!.postMessage(handoffMessage({ t: "hello", nonce }), me);
          });
        },
        onHowItStands(say, away) {
          howItStands = say;
          putAway = away;
        },
        payBy: !msg.begins ? Infinity : Math.min(msg.payBy ?? Infinity, Date.now() + BEGIN_WITHIN_MS),
        async begin() {
          // A signer from before this was asked: as it always was.
          if (!msg.begins) return "stands";
          // A page opens BitLogin's window by its name. While money may go this one has another, so whatever is opened
          // meanwhile (a sign-in, a client from before this, the page loaded anew) comes beside it, never over it.
          const named = window.name;
          if (window.opener) window.name = "bitlogin-paying";
          const begun = new Promise<"stands" | "over" | "silent">((done) => {
            onBegun = done;
            setTimeout(() => done("silent"), BEGIN_WAIT_MS);
          });
          frame!.postMessage(handoffMessage({ t: "begin", nonce, world }), me);
          const said = await begun;
          if (said !== "stands" && window.opener) window.name = named;
          return said;
        },
        async answer(result) {
          const answered = new Promise<boolean | null>((done) => {
            onDone = done;
            setTimeout(() => done(null), 8000);
          });
          frame!.postMessage(handoffMessage({ t: "answer", nonce, world, ...(msg.ask?.what === "backlog" ? { review: msg.ask.review } : {}), ...(result ?? {}) }), me);
          const ok = await answered;
          window.removeEventListener("message", onMessage);
          return ok;
        },
        get recipient() {
          return recipient;
        },
        get guest() {
          return chosen.guest === true;
        },
        get visit() {
          return chosen.visit === true;
        },
        get own() {
          return !wants && chosen.own === true;
        },
        get vr() {
          return chosen.vr === true;
        },
        full: msg.full === true,
        sealGuest(to) {
          const answered = new Promise<{ senderPublicKey: string; payload: string } | null>((done) => {
            onSealed = done;
            setTimeout(() => done(null), 8000);
          });
          frame!.postMessage(handoffMessage({ t: "guestSeal", nonce, world, to }), me);
          return answered;
        },
        async passOn(sealed) {
          return (await tryPassOn(sealed)) === "taken";
        },
        tryPassOn,
        worldSet(timeoutMs = 1500) {
          // Asked once more before an offer is sealed to the chosen frame (2026-12-14): its key now, which a frame whose
          // worker went since its first answer gave anew. Then the set, from what each frame said last (`heard`): said
          // by any of this world's signers. Where one has said nothing yet, asked again until it says, or until
          // `timeoutMs`; never longer than it takes.
          return new Promise<AppPermissions | null>((done) => {
            let fresh = false;
            // A world signer heard since the choice, after it: taken now, and asked for its key below.
            for (const [source, m] of heard) {
              if (source !== frame && worldSignerInstead(m)) {
                frame = source;
                chosen = m as typeof chosen;
                break;
              }
            }
            const end = (set: AppPermissions | null) => {
              onFrameAgain = null;
              clearInterval(ask);
              clearTimeout(stop);
              done(set);
            };
            const decide = () => {
              if (!fresh) return;
              const next = worldSetNow(world, [...heard.values()], unheard());
              if (next.t !== "wait") end(next.t === "set" ? next.set : null);
            };
            /** The page's frames that have not answered at all. */
            const unheard = () => {
              try {
                return candidates().filter((candidate) => !heard.has(candidate)).length;
              } catch {
                return 0;
              }
            };
            onFrameAgain = (source, again) => {
              if (source !== frame && worldSignerInstead(again as FrameSaid)) {
                frame = source;
                fresh = false;
              }
              if (source === frame && again.world === world) {
                recipient = again.recipient;
                chosen = again as typeof chosen;
                fresh = true;
              }
              decide();
            };
            const call = () => {
              try {
                for (const candidate of candidates()) candidate.postMessage(handoffMessage({ t: "hello", nonce }), me);
              } catch {
                /* the page that opened this has gone */
              }
            };
            const ask = setInterval(call, 350);
            // Past the time given: the set as it stands, sealed to the key last heard.
            const stop = setTimeout(() => {
              const now = worldSetNow(world, [...heard.values()]);
              end(now.t === "set" ? now.set : null);
            }, timeoutMs);
            call();
          });
        },
        get forVisit() {
          return forVisit;
        },
        findAgain(timeoutMs = 6000) {
          return new Promise<"same" | "new" | "none">((done) => {
            let other = false;
            let decide: ReturnType<typeof setTimeout> | null = null;
            const end = (how: "same" | "new" | "none") => {
              onFrameAgain = null;
              clearInterval(ask);
              clearTimeout(stop);
              if (decide) clearTimeout(decide);
              done(how);
            };
            onFrameAgain = (source, again) => {
              if (again.world !== world) return;
              // The signer that holds the key the hand-off was sealed to: the one to send it to again. Matched by its key,
              // not by its window: a frame reloaded keeps its window and loses its key.
              if (again.recipient === recipient) {
                frame = source;
                return end("same");
              }
              // The very frame found, with another key: it was loaded again (a frame keeps its window when it reloads, and
              // is told its application's set only later, so its kind can't be told yet). Nothing it can open: said at once.
              if (source === frame) return end("new");
              // Another frame: a page may hold two signers, one with an application's set and one without. Only one of
              // the kind first taken stands in for it, and a moment is given for the one with the key to answer too.
              if (!!again.wants !== tookWants) return;
              other = true;
              decide ??= setTimeout(() => end("new"), 500);
            };
            const call = () => {
              try {
                for (const candidate of candidates()) candidate.postMessage(handoffMessage({ t: "hello", nonce }), me);
              } catch {
                /* the page that opened this has gone */
              }
            };
            const ask = setInterval(call, 350);
            const stop = setTimeout(() => end(other ? "new" : "none"), timeoutMs);
            call();
          });
        },
        hold(receipts) {
          // To the signer and to nothing else: addressed to this origin.
          frame!.postMessage(handoffMessage({ t: "held", nonce, world, receipts }), me);
        },
        async grant(session, name, remember, forFamily, withMore, at) {
          // What is sealed is exactly what this page was given to show: the set, for the site the browser named,
          // and its family only where the user chose that, with "remember" left on.
          const asFamily = forFamily === true && remember === true && !!family;
          const sealed = await session.exportHandoff(recipient, wants ? { site: world, permissions: wants } : undefined, world, remember === true, asFamily ? family : undefined, asFamily ? undefined : withMore === true && more.length ? [...has, ...more] : has.length ? has : undefined, at);
          const answered = new Promise<boolean>((done) => {
            onDone = (ok, visit) => {
              if (ok) forVisit = visit;
              done(ok);
            };
            setTimeout(() => done(false), 8000);
          });
          // To the signer and to nothing else: addressed to this origin.
          frame!.postMessage(handoffMessage({ t: "grant", nonce, world, sealed, ...(name ? { name } : {}) }), me);
          const ok = await answered;
          window.removeEventListener("message", onMessage);
          return ok;
        }
      });
    };
    window.addEventListener("message", onMessage);
    call();
  });
}

/**
 * Sign, on BitLogin's own page, a note a site asked for, exactly as it was shown. Nothing with a text in it that is
 * sealed to the account that signs: a site can't have what it says made theirs. Looked at here and not only in the
 * site's frame, as this is the session that signs.
 */
export async function signAsked(
  session: { sealedInside(note: { kind: number; tags: string[][]; content: string }): Promise<boolean>; signEvent(event: { kind: number; tags: string[][]; content: string; created_at: number }): Promise<NostrEvent> },
  { kind, tags, content }: { kind: number; tags: string[][]; content: string }
): Promise<NostrEvent> {
  if (await session.sealedInside({ kind, tags, content })) throw new Error("refused");
  return session.signEvent({ kind, content, tags, created_at: Math.floor(Date.now() / 1000) });
}
