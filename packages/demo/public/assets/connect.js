import { editProfile } from "./profile-editor.js";
import { pageActions } from "./page-actions.js";
import { answerHolds, paysWhile } from "./holds.js";
// BitLogin's sign-in window (docs/sign-in-window.md §SW3). A site that wants something signed opens this page in a
// window of its own. It finds BitLogin's own embedded signer inside the page that opened it, shows which site that
// is (the browser's word for it), and waits for Allow. Then the session's key moves to the signer, sealed inside
// BitLogin's workers, as a key that can only sign.
//
// This page never holds the key, and speaks only to pages of its own origin.
//
// The same page is the sign-in panel (§SW19), served at /connect/panel/: shown in a frame by a client BitLogin lists
// (BitPortal's shell), where the world's menu is, so the visitor never leaves the world. Then it finds the signer in
// the client's frames, not the opener's, and tells the client when it is done instead of closing a window. The client
// is told nothing else: no key, no name, no account.
import { followReviewDetails, showPermissions } from "./approval.js";
import { pressCounts, showHeld } from "./press-guard.js";
import { wordsBox } from "./words-box.js";
import {
  ACCOUNT_NAME,
  approvalWindowFeatures,
  tellBrowser,
  inHeadsetBrowser,
  PANEL_CLIENTS,
  panelClientAllowed,
  panelFramedBySite,
  panelMessage,
  readPanelControl,
  readPanelHello,
  askLockDevice,
  servePasskeyWindow,
  passkeyStoresLine,
  declineFamily,
  describeAsked,
  describeFollow,
  signAsked,
  describeItem,
  fillStandins,
  encodeNpub,
  VR_WITH_SET,
  describePermissions,
  familyDeclined,
  familyDomain,
  familyOffer,
  familyOf,
  knownFamily,
  findEmbeddedSigner,
  applyChange,
  keepersOf,
  readOwnerList,
  scopeOf,
  nameOfAddress,
  loadAllowed,
  saveAllowed,
  describeAllowed,
  passkeyCredential,
  passkeySupported,
  standingFor,
  recordAllowed,
  SIGN_LIMITS,
  LOOK_WORDS,
  lookLines,
  readLookNote,
  askStorageAccess,
  askStorageHandle,
  grantedStorageHandle,
  leavingWaits,
  paymentBegins,
  storageAccessState,
  AGENTS_WORDS,
  FOLDER_SERVER_LINE,
  FOLDER_UNREAD,
  FOLDER_WORDS
} from "../vendor/bitlogin/bitlogin-window.js";
import { createHeadlessSigner } from "../vendor/bitlogin/bitlogin-headless.js";
import { readCachedSession } from "../vendor/bitlogin/bitlogin-session.js";
/** Who is signed in: on BitLogin's own storage where this frame was given it (docs/storage-access.md), else this page's. */
const readWho = async () => readCachedSession({ indexedDB: (await grantedStorageHandle().catch(() => null))?.indexedDB });

import { endingOf, heardAs, toldOf } from "./endings.js";
import { broughtWords, cantBring, cardsWords, clearBring, paintBring } from "./bring-ui.js";

const $ = (id) => document.getElementById(id);
followReviewDetails(document);
/** Whether this is the panel, by its own address. /connect/ itself may never be framed. */
const inPanel = location.pathname.includes("/connect/panel/");
// In a headset's browser (docs/sign-in-window.md SW21): BitBrowser shows this window as a panel over the world, read
// from about a metre away and typed into on the headset's keyboard. Larger, and the sign-in opens at the password.
const inHeadset = inHeadsetBrowser(navigator.userAgent);
// BitBrowser's menu has sizes of its own (in-menu.css).
if (inHeadset && !document.documentElement.classList.contains("in-menu")) document.documentElement.classList.add("headset");
/**
 * Opened by its own address (docs/account-at-its-own-address.md): at the top, with no site having opened it. Then it
 * is "My account" (ACCOUNT_NAME), the panel's own account page, at bitlogin.network itself.
 */
const atOwnAddress = !inPanel && window.parent === window && !window.opener;
/** Whether the page that opened this window is BitLogin's own panel: only this origin's own page can be read so. */
const openedByOwnPanel = () => {
  try {
    return !inPanel && window.opener?.location.origin === location.origin && window.opener.location.pathname.includes("/connect/panel/");
  } catch {
    return false;
  }
};
/** Laid out for BitBrowser's menu (in-menu.js). Read where a screen is laid out, and never where something is decided. */
const inMenu = atOwnAddress && document.documentElement.classList.contains("in-menu");
/** A door opened straight from the address, at the page's own address only: `/connect/#wallet`. Nothing else is read. */
const DOORS = { profile: "profile", wallet: "wallet", files: "files", purchases: "library", "files-largest": "files" };
let withdrawMenu = () => {};
// BitBrowser routes the active menu by the committed URL. replaceState emits no
// hashchange, so withdraw the previous choices explicitly, even on the way back.
function syncOwnDoor(mode) {
  if (!atOwnAddress) return;
  withdrawMenu();
  // The menu opened one page, and it stays that page through signing in and unlocking.
  if (inMenu && mode === "account") return;
  if (location.hash && !Object.hasOwn(DOORS, location.hash.slice(1))) return;
  // Files opened at the largest things keeps its own address.
  if (Object.hasOwn(DOORS, location.hash.slice(1)) && DOORS[location.hash.slice(1)] === mode) return;
  const door = Object.keys(DOORS).find((name) => DOORS[name] === mode);
  const hash = door ? "#" + door : "";
  if (location.hash === hash) return;
  const address = new URL(location.href);
  address.hash = hash;
  history.replaceState(history.state, "", address);
}
/** The client showing the panel: the browser's word for its origin, checked against BitLogin's list. */
let client = null;
/** How tall this page's content is: the bar, what is under it, and a purchase's foot while there is one. Not the frame's own height, which is the client's. */
const contentHeight = () => Math.ceil([".nav", "main", "#shop-foot"].reduce((sum, part) => sum + (document.querySelector(part)?.getBoundingClientRect().height ?? 0), 0)) + 2;
let lastSize = "menu";
let lastHeight = 0;
/**
 * Until `ready`, sizes are held, and only the last is said, just before it (2026-11-24). A client shows the panel at
 * `ready`: it is shown once, at the size its first screen needs, not grown three times as that screen draws itself.
 */
let holdingSizes = false;
/** Which showing holds the sizes: each `show` and each `hide` is a new one (2026-11-24). */
let showing = 0;
const toClient = (message) => {
  if (!client) return;
  // A size goes with how tall the content is, so a short page is not shown with empty space under it.
  if (message.t === "size") {
    // Hidden, no size is said or kept as the last one, by any caller: its screens are put away, and the bar alone
    // would be the height a later showing starts from (2026-11-24).
    if (document.documentElement.dataset.panelHidden) return;
    lastSize = message.size;
    if (holdingSizes) return;
    // A frame not drawn has no height to give (2026-11-24): the client's own is kept until it is drawn. Only a height
    // said counts as the last one: otherwise a page then drawn at the height measured undrawn would look unchanged,
    // and its height would never be said.
    const height = contentHeight();
    const known = height > 10 && document.documentElement.clientWidth > 0;
    lastHeight = known ? height : 0;
    message = known ? { ...message, height } : message;
  }
  window.parent.postMessage(panelMessage(message), client);
};
/** The screens that say something is still being opened: the wallet's, the files' and a purchase's. */
const LOADING = '[data-ecash="loading"], [data-files="loading"], [data-shop="loading"]';
const loadingShown = () => [...document.querySelectorAll(LOADING)].some((e) => !e.hidden && !e.closest("[hidden]"));
/** The most the first `ready` waits for the first screen: well inside the six seconds a client gives a panel. */
const READY_WAIT_MS = 3000;
/** How long the content's height must stay as it is for the first screen to count as drawn. */
const STILL_MS = 150;
/**
 * Resolves once the content's height has stayed the same for STILL_MS, or at `until`, whichever comes first. Timers,
 * not animation frames: a browser gives none to a frame it isn't drawing (one a client keeps hidden or out of view
 * until `ready`, or a tab in the background), and `ready` must still be said by the cap (2026-11-24).
 */
const heightStill = (until) =>
  new Promise((done) => {
    let height = contentHeight();
    let since = performance.now();
    const look = setInterval(() => {
      const now = performance.now();
      const next = contentHeight();
      // A screen still loading isn't the one to be shown: its height is passed through, not said (2026-11-24, seen under
      // load: the wallet's "Opening your wallet" stood long enough to count as still, and its height was said).
      if (Math.abs(next - height) > 4 || loadingShown()) {
        height = next;
        since = now;
      }
      // Still, and laid out: a height of 10 or under is a page not yet laid out, and is waited past (2026-11-24, seen on
      // the live portal: five first openings in fourteen said `ready` with no height). At the cap, whatever was last.
      // Laid out at a width, too: a frame not drawn may be laid out at none, every line wrapped, and far too tall.
      if (height > 10 && document.documentElement.clientWidth > 0 && now - since >= STILL_MS) end();
    }, 50);
    const cap = setTimeout(() => end(), Math.max(0, until - performance.now()));
    const end = () => {
      clearInterval(look);
      clearTimeout(cap);
      done();
    };
  });
/** The content grew or shrank (a list arrived, a step changed): the client is told the new height. */
if (inPanel && typeof ResizeObserver === "function") {
  let waiting = false;
  const heights = new ResizeObserver(() => {
    // Hidden, nothing is said: its screens were put away, and the bar alone would become the height said last, to be
    // said again at the next showing (2026-11-24).
    if (waiting || !client || document.documentElement.dataset.panelHidden) return;
    waiting = true;
    requestAnimationFrame(() => {
      waiting = false;
      if (Math.abs(contentHeight() - lastHeight) > 4) toClient({ t: "size", size: lastSize });
    });
  });
  for (const part of ["main", "#shop-foot"]) heights.observe(document.querySelector(part));
}
// Keep live announcements when switching views without repeating the visible question.
const announce = (text) => {
  status(text);
  $("status").classList.add("approval-announcement");
};
const status = (text) => {
  $("status").classList.remove("approval-announcement");
  $("status").textContent = text;
  // The press that reloads an out-of-date page goes with the line that says so, and with nothing else.
  $("reload-updated").hidden = true;
  $("code-again").hidden = true;
};
/**
 * The code of a page opened from here (the wallet, the files, purchases) is fetched when it is opened. What was on
 * screen is put away first, so where that file didn't come nothing was left: an empty panel, with no limit and no word
 * (2026-12-22). Now `opening` is on screen meanwhile, and a fetch that fails or takes long says so, with a press that
 * asks for the file anew: a module that failed is remembered by its address, failed. One that comes late still opens.
 */
const CODE_SLOW_MS = 12_000;
/**
 * Each page's code, and the address it is asked for at: moved on where that one failed, or is still not here when the
 * person tries again; kept, for every later opening, at the one that first came. So a page that failed once doesn't
 * say so again at its next opening, and there is one copy of what it keeps.
 */
const CODE = {
  wallet: { load: (again) => import(`./ecash-ui.js${again}`), at: 1, last: 1, came: false },
  shop: { load: (again) => import(`./shop-ui.js${again}`), at: 1, last: 1, came: false },
  files: { load: (again) => Promise.all([import(`./files-ui.js${again}`), import(`./files-menu.js${again}`)]).then(([ui, menu]) => ({ ...ui, ...menu })), at: 1, last: 1, came: false }
};
const moveOn = (page, from) => {
  if (!page.came && page.at === from) page.at = ++page.last;
};
const codeOf = async (page) => {
  const at = page.at;
  try {
    const code = await page.load(at === 1 ? "" : `?again=${at}`);
    if (!page.came) Object.assign(page, { at, came: true });
    return code;
  } catch (error) {
    moveOn(page, at);
    throw error;
  }
};
let codeTurn = 0;
/** When the opening this file is the last part of began: one clock for all of it. 0 where the file is all there is. */
let openingSince = 0;
/** What stands on screen where a page doesn't open: the words, and the one press that tries again. */
const offerAgain = (words, again, advice = "Check your connection, then try again.") => {
  status(`${words} ${advice} Nothing was changed.`);
  $("code-again").onclick = again;
  $("code-again").hidden = false;
  toClient({ t: "size", size: "tall" });
};
const pageCode = (page, what, opening, after = "") =>
  new Promise((resolve) => {
    const turn = ++codeTurn;
    // Closed, gone elsewhere, or the site's question given up on: a file that still comes opens nothing.
    const question = found;
    let latest = 0;
    let waited = openingSince ? performance.now() - openingSince : 0;
    const over = () => turn !== codeTurn || found !== question;
    const go = () => {
      const mine = ++latest;
      const asked = page.at;
      // Only the latest try speaks: an earlier one that fails says nothing, and one that comes after all still opens.
      const trouble = (words) => {
        if (over() || mine !== latest) return;
        offerAgain(words, () => {
          if (over()) return;
          moveOn(page, asked);
          go();
        });
      };
      const long = () => trouble(`Opening ${what} is taking long.`);
      const left = CODE_SLOW_MS - waited;
      waited = 0;
      if (left > 0) status(opening);
      else long();
      const slow = left > 0 ? setTimeout(long, left) : 0;
      codeOf(page).then(
        (code) => {
          clearTimeout(slow);
          if (over()) return;
          codeTurn++;
          status(after);
          resolve(code);
        },
        () => {
          clearTimeout(slow);
          trouble(`BitLogin couldn't load ${what}.`);
        }
      );
    };
    go();
  });
const walletCode = (opening, after) => pageCode(CODE.wallet, "your wallet", opening, after);
const shopCode = (what, opening, after) => pageCode(CODE.shop, what, opening, after);
const filesCode = (opening, after) => pageCode(CODE.files, "your files", opening, after);

let found = null;
let who = null;
/** Whether the optional lock is on in this browser. Then nothing is kept for any site (§SW12). */
let lockOn = false;
let askedAt = 0;
let finished = false;
/** Where every site of this one's family may be allowed at once (docs/site-family.md SF4): the earlier site of it. */
let offer = null;

/** Relays other than BitLogin's own list, where the page names them. The live page names none. */
const relayList = (value) => (value || "").split(",").map((url) => url.trim()).filter(Boolean);
const relays = {
  vaultRelays: relayList(document.documentElement.dataset.vaultRelays),
  discoveryRelays: relayList(document.documentElement.dataset.discoveryRelays)
};

/**
 * The session whose key will be handed over, made ready while the question is being read: and, for a site that
 * declared nothing, the person's own signed profile, which BitLogin's worker fetches, checks and seals into the
 * hand-off (§SW16). This page never sees the key, and is not asked for the profile.
 */
let preparing = null;
let profileLoaded = Promise.resolve();
/** Their own signed profile, once relays have answered: shown so they can see which account this is. */
let profile = null;
/** The one worker this page talks to. Where the lock is on, it is the one that was unlocked. */
let worker = null;
/** Questions that have had their answer. */
const over = new WeakSet();
/** What is being paid for now, from the press until it is over: a site's question, or a payment of the person's own. */
const moneyOut = new Set();
paysWhile(() => moneyOut.size > 0);
/** What a question's site is told, in place of "no", if it is put away once money may have gone for it. */
const insteadOfNo = new WeakMap();
/** Tips and invoices whose payment ended with nobody knowing whether it went: putting them away is not a "no". */
const neverKnown = new WeakSet();
/**
 * The client is told that something here is under way, and when it is over, so it doesn't let this frame go meanwhile:
 * never what, or how much. "Over" is said a moment late, so that an answer just posted is read while its sender is here.
 */
const BUSY_OVER_MS = 1000;
let saidBusy = false;
const sayBusy = () => {
  const busy = moneyOut.size > 0;
  if (busy === saidBusy) return;
  if (busy) {
    saidBusy = true;
    return toClient({ t: "busy", busy: true });
  }
  setTimeout(() => {
    if (moneyOut.size || !saidBusy) return;
    saidBusy = false;
    toClient({ t: "busy", busy: false });
  }, BUSY_OVER_MS);
};
/**
 * The client is told that something typed stands in a field here, and when it no longer does, so a press beside the
 * panel doesn't put it away: yes or no, never what, or in which. What BitLogin or the browser filled in wasn't typed.
 */
const typedIn = new Set();
let saidTyped = null;
const lookTyped = () => {
  for (const field of typedIn) if (!field.isConnected || !field.value || !field.getClientRects().length) typedIn.delete(field);
  const typed = typedIn.size > 0;
  if (typed === !!saidTyped) return;
  clearInterval(saidTyped);
  // Its screen may go, or be emptied, with nothing pressed: looked at for as long as it stands.
  saidTyped = typed ? setInterval(lookTyped, 500) : null;
  toClient({ t: "typed", typed });
};
if (inPanel)
  addEventListener(
    "input",
    (e) => {
      const field = e.composedPath()[0];
      if (e.inputType && typeof field?.value === "string") typedIn.add(field);
      lookTyped();
    },
    true
  );
/**
 * Held from before money goes until a moment after it is over, so a sign-out in any of BitLogin's pages waits for it
 * (paymentGate.ts). One hold for this page, however many payments. False where a sign-out is waiting: nothing is paid.
 */
const HOLD_OVER_MS = 2500;
let endHold = null;
let holdSoonOver = null;
const holdPayment = async () => {
  clearTimeout(holdSoonOver);
  if (endHold) {
    if (!(await leavingWaits())) return true;
    // Still held from a payment just over, with a sign-out waiting behind it: that one waits for no new payment.
    holdOver();
    return false;
  }
  const end = await paymentBegins();
  if (!end) return false;
  if (endHold) end();
  else endHold = end;
  return true;
};
/** Late, so that what was paid for is shown and its site has its answer before a sign-out lets this frame go. */
const holdOver = () => {
  clearTimeout(holdSoonOver);
  holdSoonOver = setTimeout(() => {
    if (moneyOut.size) return;
    endHold?.();
    endHold = null;
  }, HOLD_OVER_MS);
};
/** BitLogin's own window or tab, closed while money is going: the browser asks first, in its own words, only then. */
const askBeforeLeaving = (e) => e.preventDefault();
const guardLeaving = () => {
  if (inPanel) return;
  if (moneyOut.size) addEventListener("beforeunload", askBeforeLeaving);
  else removeEventListener("beforeunload", askBeforeLeaving);
};
const moneyGoes = (what) => {
  moneyOut.add(what);
  guardLeaving();
  sayBusy();
};
const moneyOver = (what) => {
  moneyOut.delete(what);
  guardLeaving();
  afterMoney();
  if (!moneyOut.size) holdOver();
  sayBusy();
};
/**
 * One payment by the wallet, followed until the wallet itself is done with it. A screen stops waiting sooner, and its
 * site may have its answer: but the change is only in the mint's own, so until it is kept the worker and this frame are
 * needed. Five minutes from the press at most.
 */
const SETTLE_MS = 5 * 60_000;
const settling = (work) => {
  const what = {};
  moneyGoes(what);
  const timer = setTimeout(() => moneyOver(what), SETTLE_MS);
  const settled = () => {
    clearTimeout(timer);
    moneyOver(what);
  };
  work.then(settled, settled);
  return work;
};
/** Workers let go while a payment was using one: ended when no payment is. */
const lettingGo = new Set();
const afterMoney = () => {
  if (moneyOut.size) return;
  for (const session of lettingGo) session.destroy();
  lettingGo.clear();
};
/**
 * The question on screen is put away with no press on it: "no", unless money may have gone, which is never "no". A
 * tip or an invoice being paid has nothing true to say yet: it is left to hear how it ends.
 */
const putAside = (no = null) => {
  if (!found?.ask || finished || over.has(found)) return;
  const said = insteadOfNo.get(found) ?? no;
  if ((moneyOut.has(found) || neverKnown.has(found)) && !insteadOfNo.has(found)) return;
  over.add(found);
  void found.answer(said).catch(() => false);
};
/**
 * What the question's signer hears when another is put (embedded/openAsk.ts): on screen; put away with money still on
 * its way; or put away, and over or not known, where it holds nothing up.
 */
const saysHowItStands = (question) => {
  question?.onHowItStands(
    () => (found === question && !finished ? "shown" : moneyOut.has(question) ? "paying" : "gone"),
    // "Not now", pressed in the page's own menu: as pressed here, and Escape's one exception holds for it too.
    () => {
      if (moneyOut.size) return false;
      if (found === question && !finished) notNow();
      return true;
    }
  );
  return question;
};
/** The workers still starting: one that never does is ended too, with whatever it holds. */
const starting = new Set();
const theWorker = async () => {
  if (worker) return worker;
  const ends = new AbortController();
  starting.add(ends);
  const made = await createHeadlessSigner({ ...relays, signal: ends.signal }).finally(() => starting.delete(ends));
  if (worker) {
    made.destroy();
    return worker;
  }
  made.onSignedOut(() => clearedHere(made));
  return (worker = made);
};
/**
 * A worker used for one answer is ended, and forgotten. A panel is kept by its client between openings: a worker ended
 * and still remembered here was handed to the next question, which then failed ("That couldn't be set up") until the
 * page was reloaded. Someone who had just made their account in a world could not buy there (2026-12-21).
 * `after`: what it is still doing behind the tick. It is forgotten at once, and ended when that is over.
 */
const endWorker = (session, after = null) => {
  if (!session) return;
  if (session === worker) {
    worker = null;
    preparing = null;
    restoredFor = "";
  }
  const end = () => {
    if (moneyOut.size) lettingGo.add(session);
    else session.destroy();
  };
  if (after) void after.then(end, end);
  else end();
};
/** What this panel says when this browser's BitLogin data was cleared under it (2026-12-03). */
const CLEARED = "This browser's BitLogin data was cleared, so you're signed out here. Sign in again.";
/**
 * This browser's BitLogin data was cleared under the panel, and its worker let the session go. Nothing is handed over
 * from memory: a world's question still showing is answered "no", and the account page says why, with the sign-in
 * below. The worker and the frame stay: sats a wallet already holds from a mint are still kept, for a few minutes.
 */
const clearedHere = (from) => {
  if (from !== worker) return;
  restoredFor = "";
  who = null;
  startOver();
  putAside();
  clearBacklogReview();
  finished = true;
  if (document.documentElement.dataset.panelHidden) return;
  // The wallet open, perhaps with an invoice being paid: it stays, so what it has in hand is still claimed and kept.
  if (!$("ecash").hidden) return void status(CLEARED);
  showAccount();
  status(CLEARED);
};
const prepare = () =>
  (preparing ??= (async () => {
    const session = await theWorker();
    const restored = await session.restore();
    if (!restored || restored.pubkey !== who.pubkey) throw new Error("no session");
    // Their profile is read for every site, to show them which account this is, and handed to the site with the
    // key: a world and an application alike (2026-12-04). Their relay list is read too: it is where the signer
    // later looks for a take-back (docs/take-back.md).
    const forWho = who.pubkey;
    profileLoaded = session
      .loadProfile()
      .then((found_) => {
        if (who?.pubkey !== forWho) return;
        profile = found_;
        paintWho();
      })
      .catch(() => null);
    return session;
  })());
/**
 * Show the account name, picture and abbreviated key. More info includes the full key and profile line. Before relays answer, and where there is no profile, the name the sign-in address knows them by.
 * Everything is written as text. The picture is an https address the worker cleaned; where it does not load, the
 * first letter of the name stands in.
 */
const paintWho = () => {
  if (!who) return;
  const name = profile?.name || who.name || "";
  for (const pre of ["", "app-"]) {
    $(`${pre}who`).textContent = name || "An account with no name";
    $(`${pre}who-key`).textContent = who.npub;
    $(`${pre}who-full`).textContent = who.npub;
    $(`${pre}who-about`).textContent = profile?.about || "";
    $(`${pre}who-about`).hidden = !profile?.about;
    const pic = $(`${pre}who-pic`);
    const letter = () => pic.replaceChildren(document.createTextNode((name || "?").trim().slice(0, 1).toUpperCase()));
    letter();
    if (profile?.picture) {
      const img = new Image();
      img.alt = "";
      img.referrerPolicy = "no-referrer";
      img.onload = () => pic.replaceChildren(img);
      img.onerror = letter;
      img.src = profile.picture;
    }
  }
};

/** How long Allow waits for relays to answer about the profile. Without one, the site is told the key alone. */
const PROFILE_WAIT_MS = 2500;

/** Every screen of this page: what stands is one of them, or the end of a question. */
const SCREENS = ["no-storage", "passkey", "unlock", "ask", "ask-app", "look", "item", "confirm", "cards", "guests", "wallet", "prove", "ecash", "shop", "library", "files", "choose", "signin", "public-profile", "account", "ended"];
const leave = (allowed = false) => {
  finished = true;
  if (inPanel) {
    for (const id of ["ask", "ask-app", "signin", "choose"]) $(id).hidden = true;
    toClient({ t: "close", allowed: allowed === true });
    return;
  }
  window.close();
  // A browser that won't close it for us: what stood there stays, with a Close to press.
  setTimeout(() => {
    if (moneyOut.size) return;
    for (const id of SCREENS) $(id).hidden = true;
    $("ended-tick").toggleAttribute("hidden", !allowed);
    const how = "Close this window yourself, and go back to where you were.";
    $("ended-said").textContent = allowed ? "All done." : how;
    $("ended-small").textContent = allowed ? how : "";
    // Closing was tried: no button here could do more.
    $("ended-buttons").hidden = true;
    $("close").hidden = true;
    $("ended").hidden = false;
    announce(allowed ? `All done. ${how}` : how);
  }, 300);
};
/** What was asked for, as its ending names it (endings.js). */
let endTurn = 0;
let closeEnd = null;
/** Once this page is drawn in front of somebody. One never looked at again waits ten seconds, and no longer. */
const inSight = () =>
  Promise.race([
    new Promise((done) => {
      const look = () => document.visibilityState === "visible" && requestAnimationFrame(() => done());
      document.addEventListener("visibilitychange", look);
      look();
    }),
    new Promise((done) => setTimeout(done, 10_000))
  ]);
/**
 * How it ended, on screen (endings.js says what that is). `again`: does it once more, from the button that is handed to
 * it. `close`: what Close does; else it leaves. `after`: a tick stands at least until this is over.
 */
const showEnd = (end, { again = null, close = null, after = null } = {}) => {
  const turn = ++endTurn;
  const it = endingOf({ headset: inHeadset, again: !!again, ...end });
  for (const id of SCREENS) $(id).hidden = true;
  $("ended-tick").toggleAttribute("hidden", !it.tick);
  $("ended-said").textContent = it.said;
  $("ended-small").textContent = it.small;
  $("ended-buttons").hidden = it.closeMs !== null;
  const more = $("ended-again");
  more.hidden = !it.again;
  notBusy(more, it.again || "Try again");
  more.onclick = () => again?.(more);
  closeEnd = close ?? (() => leave(it.tick));
  $("ended-close").onclick = () => closeEnd();
  announce(`${it.said} ${it.small}`.trim());
  $("ended").hidden = false;
  toClient({ t: "size", size: "menu" });
  $("ended").onclick = null;
  if (it.closeMs === null) return;
  const shown = performance.now();
  // Counted from when it is in sight, and closed sooner by a press on it: one that began on what stood there before isn't.
  void Promise.all([after, Promise.race([inSight().then(() => new Promise((done) => setTimeout(done, it.closeMs))), new Promise((done) => ($("ended").onclick = () => pressCounts(shown) && done()))])]).then(() => {
    if (turn === endTurn && !$("ended").hidden) leave(true);
  });
};
/**
 * This window is on its way to the site's next question, asked while the end of the last one stood: that end closes
 * nothing any more. A window that stays after all has a Close to press.
 */
addEventListener("beforeunload", () => {
  if (finished || $("ended").hidden) return;
  endTurn++;
  $("ended-buttons").hidden = false;
});
/** A button that was pressed: it says what is going on, at once, where the person is looking. */
const busyNow = (button, words) => {
  button.dataset.busy = "";
  button.disabled = true;
  button.textContent = words;
  announce(words);
};
const notBusy = (button, words) => {
  delete button.dataset.busy;
  button.disabled = false;
  if (words) button.textContent = words;
};
/** The whole question put again from its start: this page loaded anew, as the site's signer is asked anew too. */
let shownFor = null;
const askAnew = () => {
  if (!inPanel) return location.reload();
  if (shownFor) bringUpToDate(shownFor.mode, shownFor.world);
};
/**
 * It didn't work, and the site has not been told yet: it may still be tried again. Close, or this window closed, tells
 * the site. `result`: what it is told then, where that is more than nothing.
 */
const failed = (question, end, again = null, result = null) => {
  if (found !== question || finished || over.has(question)) return;
  // A worker that couldn't be made ready is not the one the next try is given.
  preparing = null;
  clearBacklogReview();
  // They said yes, so it is never told as their "no", however this is closed: by Close, or by shutting the window.
  const told = result ?? toldOf(question.ask?.what, end.how);
  if (told) insteadOfNo.set(question, told);
  const anew = again && ((button) => (insteadOfNo.delete(question), again(button)));
  showEnd({ how: "failed", ...end }, { again: anew, close: () => void answerTo(question, insteadOfNo.get(question) ?? told) });
};
/** The way out, the same everywhere (§SW22): Close, and Escape. The site hears "not now" at once, and nothing changes. */
const notNow = () => {
  if (!$("ended").hidden && closeEnd) return closeEnd();
  // Money may be on its way: a window's browser asks first, and the site is told what is true, never "no".
  if (moneyOut.size && !inPanel) return window.close();
  if (found?.ask && !finished && !over.has(found) && !moneyOut.has(found) && !insteadOfNo.has(found) && !neverKnown.has(found)) return void answerTo(found, DECLINED);
  // Pressed already, or paid in part before: told as it is, never as their "no".
  const instead = found?.ask && !finished && !over.has(found) && !moneyOut.has(found) ? insteadOfNo.get(found) : null;
  if (instead?.ended || instead?.unconfirmed) return void answerTo(found, instead);
  leave(false);
};
addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || atOwnAddress || moneyOut.size) return;
  // Only at a question or its end; and never what they have begun to type.
  if (!found && $("ended").hidden) return;
  if (e.composedPath().some((el) => el instanceof HTMLElement && el.matches("input:not([type=checkbox]):not([type=radio]), textarea, select") && el.value)) return;
  notNow();
});

/** Said before the yes, where the site's frame knows by then that it is given nothing to keep it in. */
const WONT_KEEP = "This browser won't keep it. You'll be asked again next time.";
/** Some browsers let go of what a site's frames keep once its last tab is closed, and no page can tell beforehand. */
const NOT_KEPT = "If your browser doesn't keep it, the site asks you again.";
/** The same at the family question, wherever that is put. */
const FAMILY_LASTS = `It lasts on this device until you sign out of any one of them, which signs you out of them all, or take it back on Sites you allowed. ${NOT_KEPT}`;
/**
 * How long it lasts (§SW11). Remembered unless they untick it: until they take it back or sign out there, with no
 * end of its own (2026-12-04, the owner). Unticked, it is for this visit. With the lock on, every site is for one
 * visit, and there is no box. A site let read private messages is asked again after seven days, and says so.
 */
const lasting = (what, row, box, label, line, after) => {
  const say = () => {
    if (what === "application") {
      $("app-visit").hidden = !lockOn && $(box).checked;
      $("app-visit").textContent = (lockOn ? "Your lock is on. " : "") + "Access ends when the app page is closed or reloaded.";
    }
    $(line).textContent = !lockOn && found?.visit
      ? WONT_KEEP
      : lockOn
      ? `It lasts for this visit: until that ${what}'s page is closed or loaded again. Your lock is on, so nothing is kept for any site. A new tab asks again too.`
      : $(box).checked
        ? `It lasts on this device until you sign out of that ${what}, or take it back on Sites you allowed. ${NOT_KEPT}`
        : `It lasts for this visit: until that ${what}'s page is closed or loaded again. Then you are asked again. A new tab asks again too.`;
  };
  $(row).hidden = lockOn || found?.visit === true;
  $(label).textContent = "Remember on this device";
  $(box).checked = !lockOn;
  $(box).onchange = () => {
    say();
    after?.();
  };
  say();
};

/**
 * The family question, at the second site of a family (docs/site-family.md SF4): two buttons in place of Allow,
 * neither of them the default. Only while "remember" is ticked: a family is never allowed for one visit.
 *
 * Or at the first, where the world asked for its family and BitLogin knows it (SF4a, 2026-11-25): then choosing the
 * family is itself the remembering, and it is offered whatever the box says. Never with the lock on, and not where
 * "Just this one" was pressed for that family in the last thirty days.
 */
let familyAsked = false;
/** What a world may ask to be let do, as it is put on the button. */
const MORE_WORDS = { follows: "change who I follow", messages: "send and read my private messages", items: "put things it offers in my bag" };
/**
 * The world asks for a folder of its own in the person's files, in this same Allow. Not where they allowed that before,
 * on any device, as this browser knows it; not with the lock on; and not for a session that was itself handed over,
 * which can't keep a yes. `of`: whose it was looked up for.
 */
const folder = { of: "", shown: false, bitrelay: false };
const FOLDER_LOOK_MS = 1500;
/** Both looks begin together, and the card waits this long for them at most. */
const SERVERS_LOOK_MS = 3000;
/** "none": their list of file servers was read and is empty. "unread": it couldn't be read. "": they have some. */
const lookForServers = (session) => session.drive.servers(false, true).then(({ mine, sure }) => (mine.length ? "" : sure ? "none" : "unread"), () => "unread");
/** The site's sign-in waits this long for the yes to be kept, so its first look finds it, then goes on without. */
const FOLDER_KEEP_MS = 3000;
const lookForFolder = async () => {
  const [site, of] = [found.site, who.pubkey];
  status("One moment.");
  const servers = Promise.race([prepare().then(lookForServers).catch(() => "unread"), new Promise((done) => setTimeout(() => done("unread"), SERVERS_LOOK_MS))]);
  const known = prepare().then((session) => session.siteYesList(true)).then((list) => list.files.some((f) => f.site === site && f.on));
  const on = await Promise.race([known.catch(() => true), new Promise((done) => setTimeout(() => done(true), FOLDER_LOOK_MS))]);
  const has = on ? "" : await servers;
  if (found?.site !== site || who?.pubkey !== of || finished) return;
  Object.assign(folder, { of, shown: !on, bitrelay: has === "none" });
  status("");
  ask();
};
const familyShown = () => !lockOn && (familyAsked || (!!offer && $("remember").checked));
const showFamily = () => {
  const shown = familyShown();
  $("family").hidden = !shown;
  $("allow-family").hidden = !shown;
  // A world that asked to change who they follow: two buttons, neither the default, as for a family.
  // And so for private messages. What the site already had is kept either way; the question is about what is new.
  const asked = found ? found.more : [];
  $("more-follows").hidden = !asked.includes("follows");
  $("more-messages").hidden = !asked.includes("messages");
  $("more-items").hidden = !asked.includes("items");
  $("allow-more").hidden = asked.length === 0;
  // The plain grant's "it can't" is not said flatly beside a question that would let it, or beside what it has.
  const had = found ? found.has : [];
  const yours = (name) => MORE_WORDS[name].replace(/\bI\b/gu, "you").replace(/\bmy\b/gu, "your");
  $("has-line").hidden = had.length === 0;
  $("has-line").textContent = had.length ? `You already let it ${had.map(yours).join(" and ")}. That stays as it is whichever you choose.` : "";
  $("cant").textContent =
    had.length || asked.length || folder.shown
      ? "Apart from what is said above, it can't read your messages, change your profile or who you follow, or touch your account or anything in it."
      : "It can't read your messages, change your profile or who you follow, or touch your account or anything in it.";
  $("allow-more").textContent = `Allow, and let it ${asked.map((name) => MORE_WORDS[name]).join(" and ")}`;
  $("allow").textContent = shown ? "Just this one" : asked.length ? "Allow without that" : "Allow";
  if (!shown) return;
  const domain = familyDomain(found.family);
  // The earlier site, where there is one. At a first sign-in that asked for its family there is none to name.
  $("family-before").hidden = !offer;
  if (offer) {
    $("family-earlier").textContent = offer.site;
    $("family-when").textContent = `on ${new Date(offer.at * 1000).toLocaleDateString(undefined, { day: "numeric", month: "long" })}`;
  }
  $("family-domain").textContent = domain;
  $("family-lasts").textContent = FAMILY_LASTS;
  $("allow-family").textContent = familyAsked ? `Stay signed in at every ${domain} site` : `Allow every ${domain} site`;
};

/** A list, written as text: nothing a site sent is ever put on this page as markup. */
const fill = (id, lines) => {
  const list = $(id);
  list.replaceChildren(
    ...lines.map((line) => {
      const item = document.createElement("li");
      item.textContent = line;
      return item;
    })
  );
};

/** An application asked for more than a note and a reaction (§SW9): show all of it, in words, before Allow. */
const askApp = () => {
  const words = describePermissions(found.wants, found.site);
  $("app-site").textContent = found.site;
  // What BitLogin knows comes from the address, never from what the application says of itself.
  const known = nameOfAddress(found.site);
  const title = known || "this application";
  $("app-title-name").textContent = title;
  $("app-access").textContent = `What ${title} can do without asking again`;
  $("ask-app").classList.toggle("is-portal", known === "BitPortal");
  $("app-site").classList.toggle("recognized", !!known);
  $("app-known-name").textContent = known || "";
  $("app-known").hidden = !known;
  $("app-unknown").hidden = !!known;
  $("app-name").textContent = found.wants.name || "";
  // Its own name is shown only where BitLogin has none for it: beside a known name it would only confuse.
  $("app-name-line").hidden = !found.wants.name || !!known;
  $("app-local").hidden = !found.local;
  // Its family has BitLogin inside VR in this browser: with its set too, this one page has both. Said before the press.
  $("app-vr").hidden = !found.vr;
  $("app-vr").textContent = found.vr ? VR_WITH_SET.allow(known || found.site) : "";
  paintWho();
  lasting("application", "remember-app-row", "remember-app", "remember-app-label", "app-lasts");
  // Its family too, where it asked and BitLogin knows the family (docs/site-family.md SF5a): the application keeps its
  // own set at its own address, and every other site of the family gets a note and a reaction, nothing of the set.
  familyAsked = !lockOn && found.familyAsked === true && !!found.family && !familyDeclined(found.family);
  offer = null;
  $("app-family").hidden = !familyAsked;
  $("allow-app-family").hidden = !familyAsked;
  $("allow-app").textContent = familyAsked ? "Just this one" : "Allow";
  if (familyAsked) {
    const domain = familyDomain(found.family);
    $("app-family-domain").textContent = domain;
    $("app-family-lasts").textContent = FAMILY_LASTS;
    $("allow-app-family").textContent = `Stay signed in at every ${domain} site`;
  }
  showPermissions($("ask-app"), words);
  announce("An application is asking to act as you. Check the address, and read what it asks.");
  $("ask-app").hidden = false;
  askedAt = performance.now();
  showHeld(askedAt, $("allow-app"), $("allow-app-family"));
};

/**
 * The site put something to the person (§SW20): a careful kind, or the use of a wallet. It is answered as the
 * account the site is signed in as, and no other.
 */
const sameAccount = () => {
  if (who.pubkey === found.askedAs) return true;
  over.add(found);
  void found.answer(null);
  showEnd({ how: "failed", said: "This site knows you by another account.", small: "Use that account here, or sign out there. Then ask again from the site." });
  return false;
};
// The Portal panel stays mounted between requests. Release the snapshot, including its text and handlers.
const clearBacklogReview = () => {
  clearBring($("cards"));
  $("cards-yes").onclick = $("cards-no").onclick = null;
  if (!$("confirm").classList.contains("backlog-review")) return;
  $("confirm").classList.remove("backlog-review");
  $("confirm-lines").replaceChildren();
  for (const button of [$("confirm-yes"), $("confirm-no")]) {
    button.disabled = false;
    button.onclick = null;
  }
};
/**
 * Answers `question`, once. A client keeps this panel between openings, and a payment may end after it is put away.
 */
/** The person's own no, and nothing paid: the one answer a site may read as "it didn't go". */
const DECLINED = { declined: true };
/** What BitLogin knows a site by, from its address and never from what it says of itself. */
const siteName = (site) => nameOfAddress(site) || (/^https?:/u.test(site ?? "") ? new URL(site).host : "");
const answerTo = async (question, result, end = {}) => {
  if (over.has(question)) return moneyOver(question);
  over.add(question);
  // Over only once the answer is given: the client may let this frame go when it hears so.
  const giving = question.answer(result).catch(() => null).finally(() => moneyOver(question));
  // Put away meanwhile: answered with nothing drawn.
  if (found !== question) return void (await giving);
  clearBacklogReview();
  // No, or closed after it failed: the site has it by now, and the person isn't kept waiting for it to say so.
  if (result === null || result === DECLINED || result.failed || result.ended) {
    await Promise.race([giving, new Promise((done) => setTimeout(done, 1000))]);
    if (found === question) leave(false);
    return;
  }
  // Nobody knows, or no receipt yet: they have read so on the purchase's own card, and closed that. The site is given its
  // time to take the answer, and then this closes: no second card, with a second Close.
  if (result.unconfirmed) {
    const slow = setTimeout(() => found === question && status("One moment…"), 1000);
    await giving;
    clearTimeout(slow);
    if (found === question) leave(false);
    return;
  }
  // The card stays, with its button at work, until the site has said whether it took it: never an empty panel.
  const ok = await giving;
  if (found !== question) return;
  const money = result.paid || result.tipped || result.bought;
  showEnd({ what: question.ask?.what, ...end, to: siteName(question.site), how: ok ? (end.how ?? "done") : heardAs(question.ask?.what, ok), ...(ok ? {} : { said: "", small: "" }) });
};
/**
 * A figure in a look, drawn by BitLogin's own code from the parts, never a picture a world sent (docs/look-signed-once.md):
 * its colours, its head and its build, enough to see what is asked. An SVG built from known values only.
 */
const HEAD_PATHS = {
  round: '<circle cx="40" cy="26" r="14"/>',
  square: '<rect x="27" y="13" width="26" height="26" rx="3"/>',
  tall: '<rect x="29" y="6" width="22" height="33" rx="9"/>',
  wedge: '<path d="M26 14 L54 14 L46 39 L34 39 Z"/>',
  flat: '<rect x="24" y="20" width="32" height="18" rx="5"/>',
  faceted: '<path d="M40 11 L53 19 L53 33 L40 40 L27 33 L27 19 Z"/>'
};
const lookFigure = (parts) => {
  const colour = (value, fallback) => (/^#[0-9a-f]{6}$/u.test(value ?? "") ? value : fallback);
  const main = colour(parts.color, "#8a8f98");
  const trim = colour(parts.accent, "#c9ccd1");
  const light = colour(parts.light, "#f5f5f5");
  const head = HEAD_PATHS[parts.head] ?? HEAD_PATHS.round;
  const width = parts.build === "slight" ? 20 : parts.build === "broad" ? 34 : 27;
  return `<svg viewBox="0 0 80 110" width="80" height="110" role="img" aria-label="A figure in this look"><g fill="${main}" stroke="${trim}" stroke-width="2">${head}<rect x="${40 - width / 2}" y="44" width="${width}" height="44" rx="6"/></g><circle cx="35" cy="26" r="2.5" fill="${light}"/><circle cx="45" cy="26" r="2.5" fill="${light}"/><rect x="${40 - width / 2 + 3}" y="60" width="${width - 6}" height="3" fill="${light}"/></svg>`;
};
/** Said where a note went out and no relay has confirmed it. The same note again is the same note, however often. */
const SEND_AGAIN = "You can send it again: it won't appear twice.";
/** A call that ran out of time may still have done its work. */
const notCertain = (error) => failedAs(error) === "timeout";
/**
 * A world asked to change the person's look (docs/look-signed-once.md): BitLogin built the note from parts only. Shown
 * here in a figure and in words against their newest look, every colour as its six digits; signed by BitLogin's own
 * session and published to their relays only on "Use this look everywhere".
 */
const askLook = async () => {
  if (!sameAccount()) return;
  const question = found;
  const answered = (result, end) => answerTo(question, result, end);
  const event = found.ask.event;
  const next = readLookNote(event);
  if (!next) return failed(question, { what: "look", said: "This look can't be read, so nothing was changed." });
  status("Reading your look as it is now.");
  const read = await Promise.race([prepare().then((session) => session.lookCurrent()), new Promise((done) => setTimeout(() => done(null), 5000))]).catch(() => null);
  if (finished) return;
  // Not read in five seconds: the whole new look is shown, and a line says so. None found: their first look.
  const current = read?.answered ? (read.event ? readLookNote(read.event) ?? { parts: {} } : { parts: {} }) : null;
  const words = lookLines(current, next);
  $("look-title").textContent = LOOK_WORDS.title;
  $("look-site").textContent = `Asked by ${new URL(found.site).host}.`;
  $("look-who").textContent = who.name || "An account with no name";
  $("look-who-key").textContent = who.npub;
  $("look-before").innerHTML = lookFigure(current?.parts ?? {});
  $("look-after").innerHTML = lookFigure({ ...(current?.parts ?? {}), ...next.parts });
  fill("look-lines", words.lines);
  $("look-first").textContent = LOOK_WORDS.first;
  $("look-first").hidden = !words.first;
  void offerServer("look", found.ask.files);
  $("look-yes").textContent = LOOK_WORDS.yes;
  $("look-no").textContent = LOOK_WORDS.no;
  announce("A site is asking to change how you look in every world. Read it first.");
  toClient({ t: "size", size: "menu" });
  $("look").hidden = false;
  askedAt = performance.now();
  showHeld(askedAt, $("look-yes"));
  $("look-no").onclick = () => void answered(DECLINED);
  // BitBlocks' server is made theirs only where the line offering it was on the card when they pressed.
  let shownAtPress = false;
  /** Once signed, this very note is what goes out again: never a second one. */
  let signed = null;
  const go = async (button) => {
    busyNow(button, "Changing your look…");
    let session = null;
    try {
      session = await prepare();
      if (signed) {
        if ((await session.lookSave(signed)).accepted) return void (await answered({ event: signed }));
        return failed(question, { what: "look", how: "unheard", small: SEND_AGAIN }, go);
      }
      // Later than their newest look, so it replaces it; BitLogin's own clock otherwise.
      const newestAt = read?.event?.created_at ?? 0;
      const created_at = Math.max(Math.floor(Date.now() / 1000), newestAt + 1);
      // The model's file, where the world gave its bytes: saved first, at this same press, and named in the note.
      let tags = event.tags;
      if (found.ask.files?.length) {
        // The card again, where a server may ask to be paid for it.
        $("ended").hidden = true;
        $("look").hidden = false;
        busyNow($("look-yes"), "Saving the model…");
        const { saveForPress, NoHost } = await import("./press-files.js");
        const where = await saveForPress(session, found.site, found.ask.files, askToPay("look"), shownAtPress).catch((err) => (err instanceof NoHost ? "host" : null));
        if (where === "host") return failed(question, { what: "look", small: "There was no room for the model, or your storage didn't answer." }, go, { failed: "host" });
        tags = where && fillStandins(event.tags, where);
        if (!tags) throw new Error("not saved");
        busyNow($("look-yes"), "Changing your look…");
      }
      // Signed by BitLogin's own session, exactly as it was shown, and published to their relays (the worker's floor
      // takes only a look it builds). The site's signer checks it is the note that was asked.
      // From here a relay may have it, whatever is said back.
      insteadOfNo.set(question, { ended: "unsure" });
      const saved = await session.lookSave({ kind: event.kind, tags, content: event.content, created_at });
      signed = saved.event;
      if (!saved.accepted) return failed(question, { what: "look", how: "unheard", small: SEND_AGAIN }, go);
      await answered({ event: signed });
    } catch (error) {
      if (signed) failed(question, { what: "look", how: "unheard", small: SEND_AGAIN }, go);
      else failed(question, { what: "look", how: notCertain(error) ? "unsure" : "failed" }, go);
    } finally {
      endWorker(session);
    }
  };
  $("look-yes").onclick = () => {
    if (!pressCounts(askedAt)) return;
    shownAtPress = !$("look-server").hidden;
    void go($("look-yes"));
  };
};
/**
 * A file server's own question, before it is paid to keep a file saved at a press (as Files asks it): on this page,
 * in the card that was pressed. Its host as the address says.
 */
const askToPay = (card) => (sats, server) =>
  new Promise((resolve) => {
    const form = $(`${card}-pay`);
    let host = server;
    try {
      host = new URL(server).host;
    } catch {}
    $(`${card}-pay-words`).textContent = `${host} charges up to ${sats} sats to keep these files. Pay it from your ecash wallet?`;
    form.hidden = false;
    const end = (yes) => {
      form.hidden = true;
      form.onsubmit = null;
      resolve(yes);
    };
    form.onsubmit = (e) => {
      e.preventDefault();
      end(true);
    };
    $(`${card}-pay-no`).onclick = () => end(false);
  });
/**
 * A press that saves files, for a person who has chosen no file server: BitBlocks' own is offered on the card, said in
 * words, and made theirs by the same press (the owner, 2026-12-16). Resolves to whether it was offered.
 */
const offerServer = (card, files) => {
  $(`${card}-server`).hidden = true;
  if (!files?.length) return Promise.resolve(false);
  return prepare()
    .then(async (session) => (await import("./press-files.js")).serverToOffer(session))
    .then((address) => {
      if (!address || finished) return false;
      const words = card === "item" ? "Publishing it" : "Using this look";
      $(`${card}-server`).textContent = `You haven't chosen a file server yet. ${words} also makes ${new URL(address).host}, BitBlocks' own file server, yours, and saves the files there in public.`;
      $(`${card}-server`).hidden = false;
      return true;
    })
    .catch(() => false);
};
/**
 * An item the person makes (the Forge, 2026-12-16): what it is in words, what it replaces where they have one by that
 * name, and its files. At the one press, the files are saved to their own servers and the item, as BitLogin built it,
 * is signed and published. Asked each time. The world's signer checks it is the item that was asked.
 */
const askItem = async () => {
  if (!sameAccount()) return;
  const question = found;
  const answered = (result, end) => answerTo(question, result, end);
  const asked = found.ask;
  const words = describeItem(asked.event.tags, asked.files);
  const d = asked.event.tags.find((t) => t[0] === "d")?.[1] ?? "";
  $("item-site").textContent = `Asked by ${new URL(found.site).host}.`;
  $("item-who").textContent = who.name || "An account with no name";
  $("item-who-key").textContent = who.npub;
  $("item-name").textContent = words.title;
  fill("item-lines", words.lines);
  $("item-replaces").hidden = true;
  void offerServer("item", asked.files);
  notBusy($("item-yes"), "Publish it");
  announce("A site is asking to publish an item you made. Read it first.");
  toClient({ t: "size", size: "menu" });
  $("item").hidden = false;
  askedAt = performance.now();
  showHeld(askedAt, $("item-yes"));
  // What it replaces: their own item by that name, where relays answer in time. Said, never a refusal.
  void prepare()
    .then((session) => session.itemCurrent(d))
    .then((had) => {
      const title = had?.event?.tags.find((t) => t[0] === "title")?.[1];
      if (!had?.event || finished) return;
      $("item-replaces").textContent = `This replaces your item ${title ? `"${title}"` : d}.`;
      $("item-replaces").hidden = false;
    })
    .catch(() => {});
  $("item-no").onclick = () => void answered(DECLINED);
  // BitBlocks' server is made theirs only where the line offering it was on the card when they pressed.
  let shownAtPress = false;
  /** Once signed, this very item is what goes out again: never a second one. */
  let signed = null;
  const go = async (button) => {
    busyNow(button, "Publishing…");
    let session = null;
    try {
      session = await prepare();
      if (signed) {
        if ((await session.itemSave(signed)).accepted) return void (await answered({ event: signed }));
        return failed(question, { what: "item", how: "unheard", small: SEND_AGAIN }, go);
      }
      if (asked.files.length) {
        // The card again, where a server may ask to be paid for them.
        $("ended").hidden = true;
        $("item").hidden = false;
        busyNow($("item-yes"), "Saving its files…");
      }
      const { saveForPress, NoHost } = await import("./press-files.js");
      const where = asked.files.length ? await saveForPress(session, found.site, asked.files, askToPay("item"), shownAtPress).catch((err) => (err instanceof NoHost ? "host" : null)) : {};
      if (where === "host") return failed(question, { what: "item", small: "There was no room for its files, or your storage didn't answer." }, go, { failed: "host" });
      const tags = where && fillStandins(asked.event.tags, where);
      if (!tags) throw new Error("not saved");
      if (asked.files.length) busyNow($("item-yes"), "Publishing…");
      insteadOfNo.set(question, { ended: "unsure" });
      const saved = await session.itemSave({ kind: asked.event.kind, tags, content: "", created_at: Math.floor(Date.now() / 1000) });
      signed = saved.event;
      if (!saved.accepted) return failed(question, { what: "item", how: "unheard", small: SEND_AGAIN }, go);
      await answered({ event: signed });
    } catch (error) {
      if (signed) failed(question, { what: "item", how: "unheard", small: SEND_AGAIN }, go);
      else failed(question, { what: "item", how: notCertain(error) ? "unsure" : "failed" }, go);
    } finally {
      endWorker(session);
    }
  };
  $("item-yes").onclick = () => {
    if (!pressCounts(askedAt)) return;
    shownAtPress = !$("item-server").hidden;
    void go($("item-yes"));
  };
};
/**
 * Signed in means signed in (docs/no-allow.md, 2026-12-16): a world posting a note, or changing who the person follows,
 * with no grant kept for it. "Are you sure?", once: a yes stands for posting and following in that world from then,
 * kept by the world's signer, and shown before approval (the owner, 2026-12-16). A no is for this ask only.
 */
const askPostOrFollow = () => {
  if (!sameAccount()) return;
  const question = found;
  const answered = (result, end) => answerTo(question, result, end);
  const asked = found.ask;
  const words = asked.what === "post" ? describeAsked(asked.event) : describeFollow(asked, (hex) => encodeNpub(hex));
  $("confirm-title").textContent = words.title;
  $("confirm-site").textContent = found.site;
  $("confirm-each").textContent = "This world is asking. Nothing is done until you say yes.";
  $("confirm-who").textContent = who.name || "An account with no name";
  $("confirm-who-key").textContent = who.npub;
  $("confirm-warning").textContent = words.warning;
  fill("confirm-lines", words.lines);
  $("confirm-standing").hidden = false;
  $("confirm-yes").textContent = asked.what === "post" ? "Post it" : asked.add ? "Follow" : "Stop following";
  $("confirm-no").textContent = "Not now";
  announce(asked.what === "post" ? "A world wants to post a note as you." : "A world wants to change who you follow.");
  toClient({ t: "size", size: "menu" });
  $("confirm").hidden = false;
  askedAt = performance.now();
  showHeld(askedAt, $("confirm-yes"));
  $("confirm-no").onclick = () => void answered(DECLINED);
  $("confirm-yes").onclick = () => pressCounts(askedAt) && void go($("confirm-yes"));
  const go = async (button) => {
    if (asked.what === "follow") {
      busyNow(button, asked.add ? "Following…" : "One moment…");
      return void answered({ confirmed: true }, { what: asked.add ? "follow" : "unfollow" });
    }
    busyNow(button, "Posting…");
    let session = null;
    try {
      session = await prepare();
      // Signed here, by BitLogin's own session, exactly as it was shown. The world's signer checks it is.
      const signed = await signAsked(session, asked.event);
      await answered({ event: signed });
    } catch {
      // Nothing has left this page yet.
      failed(question, { what: "post", small: session ? "" : NOT_OPENED }, go);
    } finally {
      endWorker(session);
    }
  };
};
/**
 * What one world may do for good, asked once: send the person's comments to their own agents (embedded/agents.ts), or
 * keep its worlds in a folder of its own in their files (embedded/ownFolder.ts). A standing yes, kept with the account
 * by this page before it answers, so it counts in a headset that was signed in earlier too.
 */
const STANDING = {
  agents: { words: AGENTS_WORDS, said: "A site asks to send your comments to your agents." },
  files: { words: FOLDER_WORDS, said: "A site asks to save your worlds in your files." }
};
const askStanding = (what) => {
  if (!sameAccount()) return;
  const { words, said } = STANDING[what];
  const question = found;
  const answered = (result, end) => answerTo(question, result, end);
  $("confirm-title").textContent = words.line;
  $("confirm-site").textContent = found.site;
  $("confirm-each").textContent = "This site is asking. You are asked once, and it counts on all your devices.";
  $("confirm-who").textContent = who.name || "An account with no name";
  $("confirm-who-key").textContent = who.npub;
  $("confirm-warning").textContent = words.small;
  $("confirm-server").textContent = FOLDER_SERVER_LINE;
  fill("confirm-lines", []);
  $("confirm-what").hidden = true;
  $("confirm-who-label").textContent = "Your account";
  $("confirm-standing").hidden = true;
  $("confirm-yes").textContent = "Allow";
  $("confirm-no").textContent = "Not now";
  announce(said);
  toClient({ t: "size", size: "menu" });
  $("confirm").hidden = false;
  askedAt = performance.now();
  showHeld(askedAt, $("confirm-yes"));
  // The line about BitRelay is there before Allow counts, and the short wait starts again with it.
  const tellServers = (servers) => {
    if (found !== question || finished) return;
    if (servers === "none" && $("confirm-server").hidden) {
      $("confirm-server").hidden = false;
      askedAt = performance.now();
      showHeld(askedAt, $("confirm-yes"));
    }
    $("confirm-yes").disabled = false;
    $("confirm-files").hidden = servers !== "unread";
    status(servers === "unread" ? FOLDER_UNREAD : "");
  };
  if (what === "files") {
    $("confirm-yes").disabled = true;
    void prepare().then(lookForServers).catch(() => "unread").then(tellServers);
  } else void prepare().catch(() => {});
  $("confirm-no").onclick = () => void answered(insteadOfNo.get(question) ?? DECLINED);
  $("confirm-yes").onclick = () => pressCounts(askedAt) && void go($("confirm-yes"));
  /** What the site hears of the last try, if this is left before the next one has ended: never their "no". */
  let before = null;
  const go = async (button) => {
    busyNow(button, "Allowing…");
    if (before) insteadOfNo.set(question, before);
    const session = await prepare().catch(() => null);
    // Their relay list first, for a moment: the yes goes to their own relays too, where a headset reads.
    await Promise.race([profileLoaded, new Promise((done) => setTimeout(done, PROFILE_WAIT_MS))]);
    const kept = await session?.siteYesSet(question.site, true, what, !$("confirm-server").hidden, words.version).catch(() => null);
    endWorker(session);
    if (kept?.ok) return void answered({ confirmed: true });
    if (found !== question || finished || over.has(question)) return;
    // The question stays open: nothing was allowed, and another press tries again. Left now, it isn't their "no".
    before = before?.ended === "unsure" ? before : { ended: kept?.unsure ? "unsure" : "failed" };
    if (kept?.servers) {
      // Something new to read before the yes: back to the question.
      insteadOfNo.set(question, before);
      endTurn++;
      $("ended").hidden = true;
      $("confirm").hidden = false;
      notBusy($("confirm-yes"), "Allow");
      return tellServers(kept.servers);
    }
    status("");
    failed(question, kept?.unsure ? { what, how: "unheard", small: "You can send it again: it counts once." } : { what, small: session ? "It couldn't be saved to your account." : NOT_OPENED }, go, before);
  };
};
/**
 * A BitBlocks app opening one of the person's NIP-60 wallet records (docs/no-allow.md NA9): asked each time, with no
 * "Don't ask again", since what is inside is money. The record stays with the app's signer: this page says only which
 * kind it is and when it was made, and the signer opens it on the yes.
 */
const UNSEAL_WORDS = {
  7374: ["Open a record of sats being added?", "Anyone who reads it can collect those sats once they are paid for."],
  7375: ["Open your ecash tokens?", "These are tokens you hold. Anyone who reads them can spend them."],
  7376: ["Open your ecash wallet's history?", "This is what your wallet received and spent, and when."],
  17375: ["Open your ecash wallet?", "This holds your wallet's own key and the mints it uses. Anyone who reads it can take what the wallet receives."]
};
const askUnseal = () => {
  if (!sameAccount()) return;
  const question = found;
  const answered = (result, end) => answerTo(question, result, end);
  const asked = found.ask;
  const [title, warning] = UNSEAL_WORDS[asked.kind];
  $("confirm-title").textContent = title;
  $("confirm-site").textContent = found.site;
  $("confirm-each").textContent = "This site is asking. You are asked each time it opens one.";
  $("confirm-who").textContent = who.name || "An account with no name";
  $("confirm-who-key").textContent = who.npub;
  $("confirm-warning").textContent = warning;
  fill("confirm-lines", [asked.created ? `Saved ${new Date(asked.created * 1000).toLocaleString()}` : "When it was saved isn't known."]);
  $("confirm-standing").hidden = true;
  $("confirm-yes").textContent = "Open it";
  $("confirm-no").textContent = "Not now";
  announce("A site wants to open a record of your money.");
  toClient({ t: "size", size: "menu" });
  $("confirm").hidden = false;
  askedAt = performance.now();
  showHeld(askedAt, $("confirm-yes"));
  $("confirm-no").onclick = () => void answered(DECLINED);
  $("confirm-yes").onclick = () => {
    if (!pressCounts(askedAt)) return;
    busyNow($("confirm-yes"), "Opening…");
    void answered({ confirmed: true });
  };
};
// Review a frozen request on BitLogin's own page. No checkbox or standing grant.
/** So long to read a whole backlog, and so long from the press: the page and its signer wait for both (policy.ts). */
const BRING_READ_MS = 15 * 60_000;
const BRING_RUN_MS = 15 * 60_000;
/**
 * The whole backlog in one review (docs/agents-backlog.md): one press signs and publishes all of it. Nothing is signed
 * before the press, and it goes on only while this is still the question, its site still asks and the account is the same.
 */
const askBring = async () => {
  const question = found;
  const req = question.ask.request;
  const active = () => !finished && question === found && who?.pubkey === req.owner;
  const nothing = (ids, end) => void answerTo(question, { backlog: { results: ids.map((id) => ({ id, status: "not-tried" })), stopped: end.stopped } }, { how: "failed", said: end.said, small: end.small });
  status("Checking the cards and your room at BitRelay…");
  let plan;
  try {
    plan = await (await prepare()).previewBacklogBring(req);
  } catch {
    if (active()) failed(question, { what: "backlog", said: "These cards can't be published. Nothing was sent." });
    return;
  }
  if (!active()) return;
  const cant = cantBring(req.items.length, plan);
  if (cant) return nothing(plan.ids, cant);
  paintBring($("cards"), req, plan);
  $("cards-site").textContent = question.site;
  $("cards-who").textContent = who.name || "An account with no name";
  $("cards-who-key").textContent = who.npub;
  const [yes, no] = [$("cards-yes"), $("cards-no")];
  const all = req.items.length;
  notBusy(yes, `Publish ${cardsWords(all)}`);
  notBusy(no, "Not now");
  $("cards-going").hidden = true;
  announce("Review the cards below.");
  toClient({ t: "size", size: "menu" });
  $("cards").hidden = false;
  askedAt = performance.now();
  const shown = Date.now();
  showHeld(askedAt, yes);
  no.onclick = () => void answerTo(question, DECLINED);
  yes.onclick = async () => {
    if (yes.disabled || !pressCounts(askedAt) || document.visibilityState !== "visible" || !active()) return;
    if (Date.now() - shown > BRING_READ_MS) return nothing(plan.ids, { stopped: "closed", said: "This question ran out.", small: "Nothing was published. Ask again from your board." });
    let stop = false;
    const until = Date.now() + BRING_RUN_MS;
    // From here on some of it may be there: never told as their "no", however this is closed.
    insteadOfNo.set(question, { ended: "unsure" });
    busyNow(yes, "Publishing…");
    no.textContent = "Stop";
    no.onclick = () => {
      stop = true;
      busyNow(no, "Stopping…");
    };
    const going = (done) => {
      $("cards-count").textContent = `${done.toLocaleString("en-US")} of ${cardsWords(all)}`;
      $("cards-bar").value = done;
    };
    $("cards-bar").max = all;
    going(0);
    $("cards-going").hidden = false;
    try {
      const session = await prepare();
      // Asked twice before it is taken as over: a slow phone may miss one.
      const asks = async () => (await question.backlogPending()) || (await question.backlogPending());
      const pending = async () => !stop && active() && Date.now() < until && (await asks()) && (await session.getPublicKey()) === req.owner && !stop && active();
      const backlog = await session.bringBacklog(req, plan.ids, pending, (done) => active() && going(done));
      if (!active()) return;
      insteadOfNo.delete(question);
      await answerTo(question, { backlog }, broughtWords(backlog));
    } catch {
      if (active()) failed(question, { what: "backlog", how: "unsure", said: "We can't tell how much was published.", small: "Go on from your board: no card is put there twice." });
    }
  };
};
const askBacklog = async () => {
  if (!sameAccount()) return;
  if (found.ask.request.op === "bring") return askBring();
  const question = found;
  const answered = (result, end) => answerTo(question, result, end);
  const frame = found;
  const req = frame.ask.request;
  const active = () => !finished && frame === found && who?.pubkey === req.owner;
  const exporting = req.op === "export";
  const replacing = req.op === "roster";
  const importing = req.op === "import";
  let items = req.items;
  const lines = [];
  let save;
  if (exporting) {
    status("Checking your Drive servers…");
    try {
      const { prepareBacklogExport } = await import("../vendor/bitlogin/bitlogin-files.js");
      const plan = await prepareBacklogExport(await prepare(), frame.site, req);
      save = plan.save;
      lines.push(req.name + " · " + req.bytes.length.toLocaleString() + " bytes", "Agents folder inside this site's Drive folder", ...plan.servers);
    } catch {
      if (active()) {
        failed(question, { what: "backlog", said: "It can't be saved there.", small: "Check your Drive servers and available space. BitRelay accepts up to 1,999,972 bytes per private file." });
      }
      return;
    }
  } else {
    if (importing) {
      status("Checking the signed proposals…");
      try {
        items = await (await prepare()).previewBacklogImport(req);
        lines.push("Publish to https://relay.bitblocks.network/v1/me/import");
      } catch {
        if (active()) failed(question, { what: "backlog", said: "These proposals can't be published. Nothing was sent." });
        return;
      }
    }
    const roster = replacing ? req.event : req.roster;
    if (!replacing) lines.push("Signed roster " + roster.id);
    const labels = { relay: "Relay", decider: "Deciding relay", lease: "Lease in minutes", settle: "Settlement in seconds", claims: "Claims per agent" };
    for (const [tag, value, role, name] of roster.tags) {
      if (tag === "p") lines.push((role === "runner" ? "Runner" : "Agent " + name) + " · " + value);
      else if (labels[tag]) lines.push(labels[tag] + " · " + value);
    }
    if (!replacing)
      for (const [i, item] of items.entries()) {
        lines.push(
          [
            String(i + 1) + ". " + item.title,
            importing ? "Event " + req.events[i].id + " · Item " + req.events[i].tags[0][1] : "",
            (item.area ?? "general") + " · P" + (item.priority ?? 2),
            item.body,
            ...(item.checks ?? []).map((c) => "Check · " + c)
          ]
            .filter(Boolean)
            .join("\n")
        );
      }
  }
  if (!active()) return;
  $("confirm-title").textContent = exporting
    ? "Save a private backlog copy?"
    : replacing
      ? "Replace your backlog roster?"
      : importing
        ? "Publish " + items.length + (items.length === 1 ? " signed proposal" : " signed proposals") + " to BitRelay?"
        : "Propose " + req.items.length + (req.items.length === 1 ? " item?" : " items?");
  $("confirm-site").textContent = frame.site;
  $("confirm-each").textContent = "Your approval applies only to this request.";
  $("confirm-standing").hidden = true;
  $("confirm-who").textContent = who.name || "An account with no name";
  $("confirm-who-key").textContent = who.npub;
  $("confirm-warning").textContent = exporting
    ? "Only your account can open this Drive copy. Servers see your identity and the encrypted file size. Their storage policies apply. No payment will be made."
    : replacing
      ? "This replaces the whole roster. Runners can act for you. Agents can claim ready work. Both can read new items. Names, keys and relay choices will be public."
      : importing
        ? "This publishes the signed records now. Anyone can see reader keys and item IDs. The proposal text stays encrypted. This uses your storage and daily import allowance. Some writes may succeed even if the import stops. No payment will be made."
        : "Only you and the listed readers get decryption keys. Relays can see reader keys and item IDs. The site receives signed proposals for publication. Nothing is marked ready.";
  fill("confirm-lines", lines);
  const yes = $("confirm-yes"),
    no = $("confirm-no");
  yes.disabled = no.disabled = false;
  $("confirm").classList.add("backlog-review");
  yes.textContent = exporting ? "Save privately" : replacing ? "Sign roster" : importing ? "Publish to BitRelay" : "Sign proposals";
  no.textContent = "Not now";
  announce("Review the details below.");
  toClient({ t: "size", size: "menu" });
  $("confirm").hidden = false;
  askedAt = performance.now();
  showHeld(askedAt, $("confirm-yes"));
  no.onclick = () => void answered(DECLINED);
  yes.onclick = async () => {
    if (yes.disabled || !pressCounts(askedAt) || document.visibilityState !== "visible" || !active()) return;
    no.disabled = true;
    busyNow(yes, exporting ? "Saving…" : importing ? "Publishing…" : "Signing…");
    try {
      const session = await prepare();
      const pending = async () => active() && await frame.backlogPending() && (await session.getPublicKey()) === req.owner && active();
      if (importing) {
        const backlog = await session.importBacklog(req, pending);
        const count = backlog.results.filter(r => r.status === "stored" || r.status === "duplicate").length;
        if (active()) await answered({ backlog }, { said: "BitRelay confirmed " + count + " of " + req.events.length + ".", ...(count < req.events.length ? { small: "Refresh the backlog before you try again.", stays: true } : {}) });
        return;
      }
      if (!(await pending())) throw new Error();
      const backlog = exporting ? await save() : { events: await session.signBacklog(req) };
      if (active()) await answered({ backlog }, exporting ? { said: "Saved privately." } : {});
    } catch {
      // Never offered again here: some of it may have been taken. The site puts it anew.
      if (active()) failed(question, exporting ? { what: "backlog", how: "unsure", said: "We can't tell whether it was saved.", small: "Look in Files before you try again." } : importing ? { what: "backlog", how: "unsure", said: "We can't tell how much was published.", small: "Refresh the backlog before you try again." } : { what: "backlog", said: "Nothing was signed." });
    }
  };
};

const askSign = async () => {
  if (!sameAccount()) return;
  const question = found;
  const answered = (result, end) => answerTo(question, result, end);
  const event = found.ask.event;
  // A profile is replaced whole, so what is shown is what would change, against the one relays hold now. Where
  // that can't be read in a few seconds, the whole new one is shown, and a line says so.
  let current;
  if (event.kind === 0) {
    status("Reading your profile as it is now.");
    const read = await Promise.race([prepare().then((session) => session.profileContent()), new Promise((done) => setTimeout(() => done(null), 5000))]).catch(() => null);
    current = read?.answered ? (read.content ?? "{}") : null;
    if (finished) return;
  }
  const words = describeAsked(event, current);
  $("confirm-each").textContent = "You’re asked each time.";
  $("confirm-standing").hidden = true;
  $("confirm-yes").textContent = event.kind === 5 ? "Delete it" : "Sign it";
  $("confirm-no").textContent = event.kind === 5 ? "Keep it" : "Not now";
  $("confirm-title").textContent = words.title;
  $("confirm-site").textContent = found.site;
  $("confirm-who").textContent = who.name || "An account with no name";
  $("confirm-who-key").textContent = who.npub;
  $("confirm-warning").textContent = words.warning;
  fill("confirm-lines", words.lines);
  announce("A site is asking you to sign something that deserves a look. Read it first.");
  toClient({ t: "size", size: "menu" });
  $("confirm").hidden = false;
  askedAt = performance.now();
  showHeld(askedAt, $("confirm-yes"));
  $("confirm-no").onclick = () => void answered(DECLINED);
  $("confirm-yes").onclick = () => pressCounts(askedAt) && void go($("confirm-yes"));
  const go = async (button) => {
    busyNow(button, event.kind === 5 ? "One moment…" : "Signing…");
    let session = null;
    try {
      session = await prepare();
      // Signed here, by BitLogin's own session, exactly as it was shown. The site's signer checks it is.
      const signed = await signAsked(session, event);
      await answered({ event: signed }, event.kind === 5 ? { what: "remove" } : {});
    } catch {
      // Nothing has left this page yet.
      failed(question, { what: event.kind === 5 ? "remove" : "sign", small: session ? "" : NOT_OPENED }, go);
    } finally {
      endWorker(session);
    }
  };
};
/**
 * A site asked to be paid (docs/ecash.md): the person's own ecash wallet pays the invoice, if they press Pay. The
 * site hears that it was paid, and nothing about the wallet: not what it holds, not which mint, not a token.
 */
const NOT_OPENED = "Your account couldn't be opened just now.";
const askPay = async () => {
  $("ended").hidden = true;
  if (!sameAccount()) return;
  const question = found;
  const answered = (result, end) => answerTo(question, result, end);
  // A tip (docs/paying.md): the site named who it is for and how much, and no invoice. The wallet's screens find
  // the lightning address, show who it is for, and pay only an invoice for exactly that amount.
  const tip = question.ask.what === "tip" ? { sats: question.ask.sats, ...(question.ask.to ? { to: question.ask.to } : {}) } : null;
  const asking = tip ? "A site is asking you to send a tip from your ecash wallet." : "A site is asking to be paid from your ecash wallet.";
  const { openEcash } = await walletCode(asking, asking);
  // The wallet is the signed-in account's: its session is taken up first.
  const session = await prepare().catch(() => null);
  if (!session) return failed(question, { what: question.ask.what, small: NOT_OPENED }, () => void askPay());
  // Their own name goes in the note with a tip, where they have one: relays are given a moment to say.
  if (tip) await Promise.race([profileLoaded, new Promise((done) => setTimeout(done, PROFILE_WAIT_MS))]);
  if (found !== question) return;
  await openEcash({
    worker: session,
    // Only the name in their own public profile: never the name they sign in by, which is theirs alone.
    name: profile?.name || "",
    resize: (size) => toClient({ t: "size", size }),
    request: tip ? { site: question.site, tip } : { site: question.site, invoice: question.ask.invoice },
    active: () => found === question,
    settling,
    hold: holdPayment,
    begin: () => question.begin(),
    paying: (on, unclear) => {
      if (unclear) neverKnown.add(question);
      else neverKnown.delete(question);
      if (on) moneyGoes(question);
      else moneyOver(question);
    },
    // Nobody knows whether it was paid: its site hears nothing, since "no" may not be true.
    closed: () => leave(),
    done: (paid, how) => void answered(!paid ? null : paid.declined ? DECLINED : tip ? { tipped: { sats: tip.sats, ...(paid.preimage ? { preimage: paid.preimage } : {}) } } : { paid }, how)
  });
};
/** Who pays, for the question about a purchase: as this page itself knows them, never in a site's words (PY17). */
const payer = () => ({ now: () => ({ npub: who.npub, name: profile?.name || who.name || "", picture: profile?.picture || "" }), changed: () => profileLoaded });
/**
 * A site asked to buy something (docs/paying.md). BitLogin runs the whole purchase here, as the buyer: the site
 * named a listing and nothing else, and learns the receipt.
 */
const askBuy = async () => {
  $("ended").hidden = true;
  if (!sameAccount()) return;
  const question = found;
  const answered = (result, end) => answerTo(question, result, end);
  const asking = "A site is asking you to buy something.";
  let partPaid = false;
  const { openShop } = await shopCode("this purchase", asking, asking);
  const session = await prepare().catch(() => null);
  if (!session) return failed(question, { what: "buy", small: NOT_OPENED }, () => void askBuy());
  if (found !== question) return;
  const buyer = who.pubkey;
  await openShop({
    worker: session,
    pubkey: buyer,
    resize: (size) => toClient({ t: "size", size }),
    request: { site: question.site, listing: question.ask.listing },
    me: payer(),
    // "Try again" starts from a new worker, so whatever was wrong with this one isn't met again.
    again: () => {
      endWorker(session);
      void askBuy();
    },
    // The page showing this panel is the client that brought the buyer. In a window of BitLogin's own there is none.
    client: inPanel && client ? client : "",
    // The wallet, to add sats, and then back to this purchase: the site keeps waiting for its answer meanwhile.
    openWallet: (back, buying) => void showEcash(back, buying),
    active: () => found === question,
    settling,
    hold: holdPayment,
    begin: () => question.begin(),
    payBy: question.payBy,
    // From the press until it is over. Put away meanwhile, the site hears "unconfirmed" at once: it isn't "no", and a
    // question left open would be answered "no" by the next one this site asks.
    paying: (on, order) => {
      if (order) insteadOfNo.set(question, { unconfirmed: order });
      else if (partPaid && !on) insteadOfNo.set(question, { ended: "unsure" });
      else insteadOfNo.delete(question);
      if (on) moneyGoes(question);
      else moneyOver(question);
    },
    // Something of it was paid before: closed now, the site never hears that nothing was.
    paidBefore: () => {
      partPaid = true;
      insteadOfNo.set(question, { ended: "unsure" });
    },
    done: (result, how) => {
      // Told "unconfirmed" when it was put away, and bought after all: its signer is handed the receipt, for `have`.
      if (over.has(question) && result?.receipt)
        void codeOf(CODE.shop)
          .then(({ receiptsFor }) => receiptsFor(session, buyer, question.site, { always: true }))
          .then((held) => held.length && question.hold(held))
          .catch(() => {})
          .finally(() => moneyOver(question));
      else void answered(result?.unconfirmed ? { unconfirmed: result.unconfirmed } : result?.declined ? DECLINED : result ? { bought: result } : null, how);
    }
  });
};
/**
 * A world's owner asked to change one person on its guest list or block list (embedded/guests.ts). It is put to them
 * in words, every time. BitLogin checks the world is the site asking and that this account keeps its lists, by the
 * world's own /.well-known/nswp.json, and that the list it was handed is the newest one relays hold, so an old one
 * can't be handed over to undo a change. Then the new list is built and signed here, never by the world.
 */
const askGuests = async () => {
  if (!sameAccount()) return;
  const question = found;
  const answered = (result, end) => answerTo(question, result, end);
  const { world, list, change, key } = found.ask;
  const scope = scopeOf(change);
  const error = (text) => {
    $("guests-checking").hidden = true;
    $("guests-error").textContent = text;
    $("guests-error").hidden = false;
    $("guests-yes").hidden = true;
    $("guests-no").textContent = "Close";
  };
  $("guests-site").textContent = found.site;
  $("guests-error").hidden = true;
  $("guests-checking").hidden = true;
  $("guests-yes").hidden = false;
  notBusy($("guests-yes"), "Yes");
  $("guests-yes").disabled = true;
  $("guests-no").textContent = "Not now";
  $("guests-no").onclick = () => void answered(DECLINED);
  $("guests-new-row").hidden = true;
  $("guests-title").textContent = "Reading the list.";
  $("guests-who").textContent = "";
  $("guests-who-key").textContent = key;
  $("guests-what").textContent = "";
  announce("A world you keep is asking to change who may come in.");
  toClient({ t: "size", size: "menu" });
  $("guests").hidden = false;
  const session = await prepare().catch(() => null);
  if (!session) return error("Your account couldn't be opened just now. Nothing was changed.");
  // Who keeps this world's lists, by its own word, from its own address.
  let manifest = null;
  try {
    const response = await fetch(`${found.site}/.well-known/nswp.json`, { credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" });
    manifest = response.ok ? await response.json() : null;
  } catch {
    manifest = null;
  }
  const keeps = keepersOf(manifest, found.site, world);
  if (!keeps) return error("This site's own file doesn't say it is that world, so its list can't be changed from here. Nothing was changed.");
  if (!keeps.keepers.includes(who.pubkey)) return error("This account doesn't keep that world's lists, by the world's own file. Nothing was changed.");
  if (key === who.pubkey) return error("You keep this world: you can't be put on or taken off its lists. Nothing was changed.");
  const handed = list ? readOwnerList(list, { root: [who.pubkey] }) : null;
  if (list && (!handed.ok || handed.subject !== world || handed.scope !== scope)) return error("The list this world handed over isn't your list for it. Nothing was changed.");
  // The newest one relays hold. One newer than what the world handed over means the world's is out of date.
  const [newest, person] = await Promise.all([session.guests.find(world, scope).catch(() => ({ event: null, answered: false })), session.pay.profile(key).catch(() => ({ name: "" }))]);
  if (newest.event && (!list || newest.event.id !== list.id) && (!list || newest.event.created_at >= list.created_at)) return error("There is a newer list for this world than the one it handed over. Ask again from the world. Nothing was changed.");
  const before = handed?.ok ? handed.entries : [];
  const after = applyChange(before, change, key);
  if (!after) return error("That changes nothing: they are already as asked. Nothing was changed.");
  const name = person.name || "an account with no name";
  const place = keeps.d;
  $("guests-who").textContent = name;
  $("guests-title").textContent = { allow: `Let ${name} into ${place}?`, unallow: `Take ${name} off the list for ${place}?`, block: `Block ${name} from ${place}?`, unblock: `Unblock ${name} in ${place}?` }[change];
  $("guests-what").textContent = scope === "user-allow" ? `Your guest list for ${place} will name ${after.length} ${after.length === 1 ? "person" : "people"}.` : `Your block list for ${place} will name ${after.length} ${after.length === 1 ? "person" : "people"}.`;
  // No list was handed over: starting one is said, and ticked for, so a relay that was down can't wipe a list.
  const starting = !list;
  $("guests-new-row").hidden = !starting;
  $("guests-new").checked = false;
  $("guests-new-words").textContent = `No ${scope === "user-allow" ? "guest" : "block"} list for ${place} was found${newest.answered ? "" : ", and no relay answered"}. Start a new one, naming only ${name}.`;
  const ready = () => ($("guests-yes").disabled = starting && !$("guests-new").checked);
  $("guests-new").onchange = ready;
  ready();
  const askedNow = performance.now();
  showHeld(askedNow, $("guests-yes"));
  $("guests-yes").onclick = async () => {
    if (!pressCounts(askedNow) || (starting && !$("guests-new").checked)) return;
    void go($("guests-yes"));
  };
  const go = async (button) => {
    busyNow(button, "Changing your list…");
    // The relays are asked for the list once more before it is signed: a few seconds where they are slow.
    $("guests-checking").hidden = false;
    try {
      const signed = await session.guests.sign(world, scope, after, list ? { id: list.id, created_at: list.created_at } : null);
      await answered({ listed: signed });
    } catch (err) {
      // Changed on another device while this stood open: said here, and the world hears that nothing was done.
      if (err?.name === "ListChangedError" && found === question) return failed(question, { what: "guests", said: "This list was just changed on another device.", small: "Nothing was changed here. Ask again from the world." });
      // Signed here and handed to nobody yet.
      failed(question, { what: "guests" }, go);
    }
  };
};

/** What the person has bought, opened on its own, from the account page. */
/** For a payment of the person's own, with no site asking: its worker isn't ended under it, nor its page reloaded. */
const ownPayment = () => {
  const what = {};
  const mine = showing;
  return { me: payer(), active: () => mine === showing, settling, hold: holdPayment, paying: (on) => (on ? moneyGoes(what) : moneyOver(what)) };
};
/** Ends a proof that is being asked for, with nothing raised. */
let endProof = null;
/**
 * Before a limit is raised, the person says who they are: the password, or the passkey, of the account signed in here
 * (docs/paying.md). `from` is the screen that asked, which comes back after it. True once the worker took it.
 * In a headset no password is typed: the limit is the account's, so it is raised on a phone or computer.
 */
const proveOn = (from) => () =>
  new Promise((done) => {
    const mine = showing;
    const say = (text) => {
      $("prove-error").textContent = text;
      $("prove-error").hidden = !text;
    };
    const busy = (on) => {
      for (const el of $("prove").querySelectorAll("button, input")) el.disabled = on;
    };
    let asked = true;
    const over = (yes) => {
      if (!asked) return;
      asked = false;
      endProof = null;
      $("prove-password").value = "";
      busy(false);
      // Put away or left meanwhile: nothing comes back by itself.
      if (mine === showing && !$("prove").hidden) $(from).hidden = false;
      $("prove").hidden = true;
      done(yes);
    };
    const check = async (credential) => {
      if (!credential) return void (busy(false), say("The passkey prompt was closed, or this passkey can't be used here."));
      try {
        await (await theWorker()).proveSelf(credential);
        over(true);
      } catch (err) {
        busy(false);
        say(err?.name === "AccountNotFoundError" ? "That login name and password don't open an account. Check both." : err?.message || "That didn't work. Try again.");
      }
    };
    endProof?.();
    // The panel put away, or another screen shown: what was typed goes with it, and nothing is raised.
    endProof = () => over(false);
    say("");
    busy(false);
    $("prove-form").hidden = inHeadset;
    $("prove-passkey").hidden = inHeadset || !passkeySupported();
    $("prove-why").textContent = inHeadset
      ? "Raise this limit on your phone or computer. It counts here too."
      : "Raising this limit takes your password or passkey, so nobody who finds this open can do it.";
    $("prove-form").onsubmit = (e) => {
      e.preventDefault();
      const credential = { loginName: $("prove-name").value, password: $("prove-password").value };
      say("");
      busy(true);
      void check(credential);
    };
    $("prove-passkey").onclick = () => {
      say("");
      // The prompt, or BitLogin's passkey window, opens inside this press.
      const asked = passkeyCredential();
      busy(true);
      void asked.then(check);
    };
    $("prove-no").onclick = () => over(false);
    $(from).hidden = true;
    $("prove").hidden = false;
  });
const showLibrary = async () => {
  $("account").hidden = true;
  const { openLibrary } = await shopCode("Purchases", OWN_PAGES.library.opening);
  await openLibrary({ ...ownPayment(), worker: await theWorker(), pubkey: who.pubkey, resize: (size) => toClient({ t: "size", size }), openWallet: (back, buying) => void showEcash(back, buying), done: () => showAccount() });
};
/**
 * A site offered a file to be saved, or asked for one (docs/files.md). The person's own file browser is shown. The
 * site learns the name a saved file was given, or is handed the one file they chose, and nothing else of what they keep.
 */
const askFile = async () => {
  $("ended").hidden = true;
  if (!sameAccount()) return;
  const question = found;
  const answered = (result, end) => answerTo(question, result, end);
  const saving = found.ask.what === "save";
  const asking = saving ? "A site wants to save a file to your files." : "A site is asking you for a file.";
  const { openFiles } = await filesCode(asking, asking);
  const session = await prepare().catch(() => null);
  if (!session) return failed(question, { what: found.ask.what, small: NOT_OPENED }, () => void askFile());
  if (found !== question) return;
  await openFiles({
    worker: session,
    resize: (size) => toClient({ t: "size", size }),
    request: saving ? { site: found.site, save: { name: found.ask.name, type: found.ask.type, bytes: found.ask.bytes, private: found.ask.private } } : { site: found.site, pick: true },
    done: (result) => void answered(result ?? DECLINED)
  });
};
/** The file browser opened on its own, from the account page. */
let filesMenu = null;
const clearFilesMenu = () => {
  filesMenu?.draw(null);
  filesMenu = null;
};
const showFiles = async () => {
  clearFilesMenu();
  const account = who;
  $("account").hidden = true;
  const { openFiles, createFilesMenu } = await filesCode(OWN_PAGES.files.opening);
  const session = await theWorker();
  if (who !== account) return;
  if (atOwnAddress && account?.pubkey) {
    const menu = createFilesMenu(async () => {
      const [cached, key] = await Promise.all([readWho(), session.getPublicKey()]);
      return menu === filesMenu && session === worker && who === account && cached?.pubkey === account.pubkey && key === account.pubkey;
    });
    filesMenu = menu;
  }
  await openFiles({ worker: session, prove: proveOn("files"), menu: filesMenu, largest: atOwnAddress && location.hash === "#files-largest", resize: (size) => toClient({ t: "size", size }), done: () => showAccount(), framedBySite: !!client && panelFramedBySite(client), pays: settling, inMenu });
};
/** The account page, on the screen where the lock is turned on. Not offered in a headset: its PIN would be typed there. */
const showLock = () => {
  $("ecash").hidden = true;
  showAccount();
  $("account-slot").firstChild?.showLock?.();
};
/**
 * The wallet. `back`, where given, is where closing it leads instead of the account: a purchase waiting for sats, and
 * `buying` what that is.
 */
const showEcash = async (back, buying) => {
  $("account").hidden = true;
  const { openEcash } = await walletCode(OWN_PAGES.wallet.opening);
  await openEcash({ ...ownPayment(), buying, prove: proveOn("ecash"), setUpLock: buying || inHeadset ? null : showLock, worker: await theWorker(), resize: (size) => toClient({ t: "size", size }), done: (result) => (back ? back(result?.added === true) : showAccount()) });
};

const askWallet = () => {
  $("ended").hidden = true;
  if (!sameAccount()) return;
  const question = found;
  const answered = (result, end) => answerTo(question, result, end);
  $("wallet-site").textContent = found.site;
  announce("A site is asking to use a wallet.");
  toClient({ t: "size", size: "tall" });
  $("wallet").hidden = false;
  $("wallet-no").onclick = () => void answered(DECLINED);
  // The widget's own wallet step: a connection already made for this site, or a new one, chosen with Bitcoin
  // Connect or pasted. It is saved for this site's address, the one shown above, and for no other.
  const widget = makeWidget();
  $("wallet-slot").replaceChildren(widget);
  customElements
    .whenDefined("bitlogin-auth")
    .then(() => widget.requestNwcConnection({ appName: new URL(found.site).host, forSite: found.site }))
    .then((uri) => (uri ? answered({ wallet: uri }) : failed(question, { what: "wallet" }, () => askWallet())))
    .catch(() => failed(question, { what: "wallet" }, () => askWallet()));
};

/**
 * BitLogin's page is being shown for a site that is signed in already (it put a question): its signer is handed the
 * person's receipts for that site's own listings again (docs/paying.md), behind the question, so something bought
 * on another device reaches it without anything special being done. The signer keeps only its own account's.
 */
const handOverReceipts = () => {
  if (who.pubkey !== found.askedAs) return;
  const forSite = found;
  void prepare()
    .then(async (session) => (await codeOf(CODE.shop)).receiptsFor(session, who.pubkey, forSite.site, { always: true }))
    .then((held) => held.length && forSite.hold(held))
    .catch(() => {});
};

/**
 * What they bought (docs/paying.md) is looked up while the key is handed over, so the site's signer can say "they have
 * this" with no question. Only if they let it. `always`: looked up though nothing here says yet that they hold any.
 */
const boughtHere = (session, always = false) =>
  codeOf(CODE.shop)
    .then(({ receiptsFor }) => receiptsFor(session, who.pubkey, found.site, { always }))
    .catch(() => []);
/** Waited for a moment and no longer: signing in is not held up by a slow relay. */
const handOverBought = async (bought) => {
  const forSite = found;
  const held = await Promise.race([bought, new Promise((done) => setTimeout(() => done([]), 2500))]);
  if (held.length) forSite.hold(held);
};

/**
 * What was allowed before still stands on this browser's own list, and the site's frame no longer has it: a browser may
 * let go of what a site's frames keep once the site's last tab is closed. The same is handed over again, with the date it
 * was allowed on, and nothing more; the press at the site is the one press. Asked in full wherever that isn't certain:
 * another account, more wanted than was allowed, a sign-out there, the lock, or relays that can't say whether it was
 * taken back, all within five seconds. True where this window has done its work.
 */
const ALLOWED_CHECK_MS = 5000;
/** Of it, what the profile and their own relay list may take. The round after it has two and a half seconds of its own. */
const ALLOWED_PROFILE_MS = 1500;
const allowedAlready = async (knownAs = "") => {
  if (!who || lockOn || inPanel || found.full || found.ask || found.turnedDown || found.more.length || found.has.length) return false;
  const stands = standingFor(loadAllowed(), { site: found.site, pubkey: who.pubkey, wants: found.wants, family: found.family, familyAsked: found.familyAsked });
  if (!stands) return false;
  const day = new Date(stands.at * 1000).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
  const said = `You allowed this site on ${day}, but this browser didn't keep it.`;
  // Who it is for is said both times: by the name this browser keeps for the account, then as the profile knows them once
  // it is read. Nothing here asks them to choose.
  const forWhom = () => profile?.name || who.name || knownAs || `${who.npub.slice(0, 12)}…${who.npub.slice(-6)}`;
  status(`${said} Checking that it still stands for ${forWhom()}.`);
  const late = new Promise((done) => setTimeout(() => done(false), ALLOWED_CHECK_MS));
  let session = null;
  let over = false;
  let handedOver = null;
  try {
    // Their own relays, read with the profile, are asked too.
    const stillStands = (async () => {
      session = await prepare();
      await Promise.race([profileLoaded, new Promise((done) => setTimeout(done, ALLOWED_PROFILE_MS))]);
      return session.allowedStands({ site: found.site, ...(stands.family ? { family: found.family } : {}), at: stands.at });
    })();
    stillStands.catch(() => {});
    // The question that is put instead goes on with the same worker.
    if (!(await Promise.race([stillStands, late]))) return false;
    over = true;
    // What the site's frame held of theirs went with its sign-in, a first purchase there too.
    const bought = boughtHere(session, true);
    const ok = await found.grant(session, who.name, true, stands.family, false, stands.at);
    // The site is signed in already, and what they bought is handed over behind the tick.
    if (ok) showEnd({ what: "signin", how: "done", name: forWhom() }, { after: (handedOver = handOverBought(bought)) });
    else showEnd({ what: "signin", how: "failed" }, { again: askAnew });
    return true;
  } catch {
    over = true;
    return false;
  } finally {
    if (over) endWorker(session, handedOver);
  }
};

/** The buttons a yes turns off, so it is given once: on again for each question, in a panel kept between them. */
const YES_BUTTONS = ["allow", "allow-family", "allow-more", "allow-app", "allow-app-family", "confirm-yes", "look-yes"];

const ask = () => {
  if (!found || !who || finished) return;
  for (const id of YES_BUTTONS) notBusy($(id));
  $("ended").hidden = true;
  // Said of a folder in their files alone: never left beside the next question on that card.
  for (const id of ["confirm-server", "confirm-files"]) $(id).hidden = true;
  $("signin").hidden = true;
  // Not for a purchase: the buy screen reads the receipts itself, and hands the site the one it asked about.
  if (found.ask?.what === "backlog") return void askBacklog();
  if (found.ask && found.ask.what !== "buy") handOverReceipts();
  if (found.ask) ($("confirm-what").hidden = false), ($("confirm-who-label").textContent = "Signing as");
  if (found.ask) return found.ask.what === "wallet" ? askWallet() : found.ask.what === "pay" || found.ask.what === "tip" ? void askPay() : found.ask.what === "buy" ? void askBuy() : found.ask.what === "guests" ? void askGuests() : found.ask.what === "save" || found.ask.what === "pick" ? void askFile() : found.ask.what === "look" ? void askLook() : found.ask.what === "item" ? void askItem() : found.ask.what === "post" || found.ask.what === "follow" ? askPostOrFollow() : found.ask.what === "agents" || found.ask.what === "files" ? askStanding(found.ask.what) : found.ask.what === "unseal" ? askUnseal() : void askSign();
  toClient({ t: "size", size: "menu" });
  void prepare().catch(() => {});
  if (found.wants) return askApp();
  if (!found.own || lockOn) folder.shown = false;
  else if (folder.of !== who.pubkey) return void lookForFolder();
  $("own-folder").hidden = !folder.shown;
  $("own-folder-line").textContent = FOLDER_WORDS.line;
  $("own-folder-small").textContent = FOLDER_WORDS.small;
  $("own-folder-server").textContent = FOLDER_SERVER_LINE;
  $("own-folder-server").hidden = !folder.bitrelay;
  $("site").textContent = found.site;
  $("ask").querySelector("details").open = false;
  // It asked for more than it may have here: said plainly, so the smaller question is not mistaken for all of it.
  $("turned-down").hidden = !found.turnedDown;
  paintWho();
  // Offered only where an earlier site of the same family was allowed, as this account, and not turned down lately.
  offer = !lockOn && found.family && !familyDeclined(found.family) ? familyOffer(loadAllowed(), found.site, found.family, who.pubkey) : null;
  // Asked for by the world itself, for a family BitLogin knows (SF4a): offered at this first sign-in too.
  familyAsked = !lockOn && found.familyAsked === true && !!found.family && !familyDeclined(found.family);
  lasting("site", "remember-row", "remember", "remember-label", "lasts", showFamily);
  showFamily();
  announce("A site is asking to sign notes as you. Check the address.");
  $("ask").hidden = false;
  // Allow is never given the keys unasked: a key meant for the site, pressed as this window came up, must not land on it.
  askedAt = performance.now();
  showHeld(askedAt, $("allow"), $("allow-family"), $("allow-more"));
};

/**
 * The optional lock is on, and locked (§SW12): nothing can be handed over until it is opened, with this device's
 * own unlock where that was set up, or the PIN. A wrong try is counted; one too many signs this browser out.
 */
const unlock = (lock, then, words) => {
  status(words?.status ?? "A site is asking to sign notes as you. This browser is locked.");
  $("unlock-why").textContent = words?.why ?? "This browser is locked. Open it to answer the site that is asking.";
  $("unlock").hidden = false;
  const done = async (result) => {
    if (result.ok) {
      $("unlock").hidden = true;
      if (then) return then();
      // Open. Someone is signed in, or nobody is and one of the accounts kept here is to be chosen.
      who = await readWho();
      // Its 12 words come first, which the sign-in's own widget shows.
      return who ? ask() : result.wordsUnsaved ? signIn() : choose();
    }
    if (result.removed) {
      $("unlock").hidden = true;
      who = null;
      signIn();
      return status("Too many wrong tries. The lock and what this browser kept were removed. Sign in again the ordinary way.");
    }
    $("unlock-go").disabled = false;
    $("unlock-pin").value = "";
    status(`That didn't open it. ${result.left} ${result.left === 1 ? "try" : "tries"} left before this browser is signed out.`);
  };
  $("unlock-device").hidden = !lock.credentialId;
  $("unlock-device").onclick = async () => {
    const prfOutput = await askLockDevice(lock.credentialId);
    // Cancelled, or a device that can't: not a wrong try.
    if (!prfOutput) return status(["The device didn't unlock it. Use your PIN.", passkeyStoresLine(navigator.userAgent)].filter(Boolean).join(" "));
    await done(await (await theWorker()).lockOpen({ prfOutput }));
  };
  $("unlock-form").onsubmit = async (e) => {
    e.preventDefault();
    $("unlock-go").disabled = true;
    status("Unlocking.");
    await done(await (await theWorker()).lockOpen({ pin: $("unlock-pin").value }));
  };
};

const signIn = () => {
  status(inPanel ? "A site is asking to sign notes as you. Sign in, and the question comes next." : "A site is asking to sign notes as you.");
  $("signin").hidden = false;
  toClient({ t: "size", size: "tall" });
  // The ordinary widget, on BitLogin's own page: the one place a password is typed.
  const widget = makeWidget();
  // In a headset: at the password form, focused, so the keyboard is up at once; a passkey only where the platform says.
  if (inHeadset) widget.setAttribute("start", "sign-in");
  widget.addEventListener("bitlogin-login", async () => {
    who = await readWho();
    if (!who) return;
    widget.remove();
    $("bring-signin").hidden = true;
    ask();
  });
  // One widget at a time: this can be reached more than once in a window's life.
  $("widget-slot").replaceChildren(widget);
  offerBringInWindow(() => {
    widget.remove();
    ask();
  });
  offerSecureGuest(widget);
};

/**
 * The world's visitor is its family's guest (docs/guest-accounts.md G6a, 2026-12-10): secure that guest here, keeping
 * its key and everything it has. This window's storage isn't the world's BitLogin frame's, where the guest is kept, so
 * the frame seals the guest's phrase to a one-time key of this page's worker (guestSeal, asked only by the BitLogin
 * window that said hello to it). The phrase never passes through the world's page, and no page reads it: the worker
 * keeps it for the sign-up, as a phone keeps a headset's. Then the ordinary sign-up, and Allow hands the account, the
 * same key, to the frame, which forgets the guest. Opened at #secure, it starts at once.
 */
const offerSecureGuest = (widget) => {
  $("secure-guest").hidden = true;
  if (inPanel || who || !found?.guest || typeof found.sealGuest !== "function") return;
  $("secure-guest-none").hidden = true;
  $("secure-guest").hidden = false;
  const go = async () => {
    $("secure-guest-go").disabled = true;
    // A worker of its own for this, gone after: the page's own one is made once someone is signed in, and one made now
    // would stay signed out. The phrase is kept in this browser's storage, where the widget's sign-up reads it.
    let here = null;
    try {
      here = await createHeadlessSigner(relays);
      const sealed = await found.sealGuest(await here.windowGuestReady());
      if (!sealed) throw new Error("Not sealed.");
      await here.windowGuestOpen(sealed);
      $("secure-guest").hidden = true;
      $("bring-signin").hidden = true;
      widget.securePaired();
    } catch {
      $("secure-guest-none").hidden = false;
    } finally {
      here?.destroy();
      $("secure-guest-go").disabled = false;
    }
  };
  $("secure-guest-go").onclick = go;
  if (location.hash === "#secure") void go();
};

/** The ordinary widget, with the relays this page was given, where it names any. */
const makeWidget = () => {
  const widget = document.createElement("bitlogin-auth");
  // In the panel the widget is dark, as the panel is, whatever the browser's theme.
  if (inPanel) widget.dataset.theme = "dark";
  if (inHeadset) widget.dataset.headset = "";
  // "Sign in using phone" beside the password, and "Sign in another device" once signed in (2026-12-15).
  widget.setAttribute("phone-sign-in", "");
  if (relays.vaultRelays.length) widget.setAttribute("vault-relays", relays.vaultRelays.join(","));
  if (relays.discoveryRelays.length) widget.setAttribute("discovery-relays", relays.discoveryRelays.join(","));
  return widget;
};

/**
 * Everything else BitLogin does, in the panel (§SW19.4): the whole widget, as the account page has it, so nothing
 * needs a window of its own. Opened from the panel's "My account", or by a client that asked for it.
 */
/**
 * Carry the sign-in kept on this panel's own store onto BitLogin's own storage (SA6), sealed from one of BitLogin's
 * workers to the other: `own` runs on BitLogin's own storage, `theirs` on the panel's own store.
 */
const carrySignIn = async (own, theirs) => {
  const ready = await own.liftSessionReady();
  if (!ready.to) return;
  const sealed = await theirs.liftSessionSeal(ready.to);
  if (sealed) await own.liftSessionOpen(sealed);
};
/** The panel's own store carried once: at the press, or at the first load on BitLogin's own storage. */
const PANEL_LIFTED = "bitlogin:panel-lifted:v1";
const markLifted = () => {
  try {
    localStorage.setItem(PANEL_LIFTED, String(Math.floor(Date.now() / 1000)));
  } catch {
    /* tried again at the next load */
  }
};
/** At the press: the handle just given; this page's worker is still on the panel's own store. */
const carryAtPress = async (handle) => {
  const own = await createHeadlessSigner({ ...relays, storageHandle: handle });
  try {
    await carrySignIn(own, await theWorker());
    markLifted();
  } finally {
    own.destroy();
  }
};
/**
 * Where the browser gave BitLogin's own storage with no press (Chrome as it ships; the owner, 2026-12-09: "No press"),
 * this page's worker is on it from the start: what the panel's own store kept from before is carried, once.
 */
const carryAtLoad = async () => {
  if (!inPanel || !(await grantedStorageHandle().catch(() => null))) return;
  try {
    if (localStorage.getItem(PANEL_LIFTED)) return;
  } catch {
    // No store of the panel's own: nothing kept in it to carry.
    return;
  }
  let theirs = null;
  try {
    theirs = await createHeadlessSigner({ ...relays, ownStorage: false });
    await carrySignIn(await theWorker(), theirs);
  } finally {
    theirs?.destroy();
    markLifted();
  }
};
/**
 * Bringing BitLogin's accounts to its address under bitportal.network, once (docs/one-site-login.md). At
 * login.bitportal.network, where nobody is signed in yet, the panel offers it; the press opens bitlogin.network in a
 * window, whose worker seals what it keeps to a one-time key this panel's worker made, for this address only. These
 * pages pass only the sealed box. A local copy names the address it brings from on its page (data-bring-from).
 */
const BRING = "bitlogin-bring";
const BRUNG = "bitlogin:brought:v1";
const bringFromAddress = () => (location.origin === "https://login.bitportal.network" ? "https://bitlogin.network" : document.documentElement.dataset.bringFrom || "");
/**
 * The press that brings the account (`ids` names its box): true once brought. Shared by the panel's account screen
 * and, for BitBrowser (2026-12-10, the orchestrator's), the sign-in window's first screen at login.bitportal.network.
 */
const bringAtPress = async (from, ids) => {
  // Opened first, inside the press: a window opens only there.
  const win = window.open(`${from}/connect/#bring`, "bitlogin-bring", "popup,width=460,height=660");
  if (!win) {
    $(ids.none).hidden = false;
    return false;
  }
  const own = await theWorker();
  const to = await own.moveReady().catch(() => null);
  if (!to) {
    win.close();
    $(ids.box).hidden = true;
    return false;
  }
  const sealed = await new Promise((done) => {
    const end = (value) => {
      clearInterval(watch);
      removeEventListener("message", on);
      done(value);
    };
    const on = (e) => {
      if (e.source !== win || e.origin !== from || !e.data || e.data.bitlogin !== BRING) return;
      if (e.data.t === "ready") return void win.postMessage({ bitlogin: BRING, t: "to", to }, from);
      end(e.data.t === "sealed" ? e.data.sealed : null);
    };
    addEventListener("message", on);
    // Closed before it answered: nothing brought.
    const watch = setInterval(() => win.closed && end(null), 500);
  });
  if (!sealed) {
    $(ids.none).hidden = false;
    return false;
  }
  try {
    await own.moveOpen(sealed);
    localStorage.setItem(BRUNG, String(Math.floor(Date.now() / 1000)));
  } catch {
    $(ids.none).hidden = false;
    return false;
  }
  return true;
};
/** Whether the bring is offered here: at the new address, never brought before, with storage of its own. */
const bringOffered = () => {
  if (!bringFromAddress()) return false;
  try {
    return !localStorage.getItem(BRUNG);
  } catch {
    return false;
  }
};
const offerBring = async () => {
  $("bring").hidden = true;
  if (!inPanel || who || !bringOffered()) return;
  $("bring-none").hidden = true;
  $("bring").hidden = false;
  $("bring-go").onclick = async () => {
    // Loaded again, the panel takes up what was brought, signed in as before.
    if (await bringAtPress(bringFromAddress(), { box: "bring", none: "bring-none" })) bringUpToDate("account");
  };
};
/**
 * The sign-in window's own offer (2026-12-10, for BitBrowser, which signs in through this window and never the panel):
 * "Already have a BitLogin account?", as the panel says it. Brought, the window goes on to the site's question, signed
 * in as that account, as after a sign-in here.
 */
const offerBringInWindow = (signedIn) => {
  $("bring-signin").hidden = true;
  if (inPanel || who || !bringOffered()) return;
  $("bring-signin-none").hidden = true;
  $("bring-signin").hidden = false;
  $("bring-signin-go").onclick = async () => {
    $("bring-signin-go").disabled = true;
    const brought = await bringAtPress(bringFromAddress(), { box: "bring-signin", none: "bring-signin-none" });
    $("bring-signin-go").disabled = false;
    if (!brought) return;
    who = await readWho();
    if (!who) return void ($("bring-signin-none").hidden = false);
    $("bring-signin").hidden = true;
    signedIn();
  };
};
/** At bitlogin.network, opened by the panel's press: what is kept here, sealed for that panel's address alone. */
const bringFrom = async () => {
  document.title = "BitLogin — bring your account";
  status("Bringing your BitLogin account to BitPortal…");
  let asked = false;
  const say = (message, origin) => window.opener?.postMessage({ bitlogin: BRING, ...message }, origin);
  addEventListener("message", async (e) => {
    if (asked || e.source !== window.opener || !e.data || e.data.bitlogin !== BRING || e.data.t !== "to" || typeof e.data.to !== "string") return;
    asked = true;
    clearInterval(ready);
    const own = await theWorker();
    try {
      // The worker seals only for BitLogin's own other address; anything else is refused there.
      let sealed = await own.moveSeal(e.data.to, e.origin);
      if (sealed === "locked") {
        // Sealed under the lock: opened here first, with the PIN or the device, then sealed.
        status("");
        showAccount();
        while ((sealed = await own.moveSeal(e.data.to, e.origin)) === "locked") await new Promise((done) => setTimeout(done, 1000));
        $("account").hidden = true;
      }
      say({ t: "sealed", sealed }, e.origin);
      if (sealed) showEnd({ what: "bring", how: "done" });
      else showEnd({ what: "bring", how: "failed", said: "There was nothing to bring.", small: "No account is kept here." });
    } catch {
      say({ t: "failed" }, e.origin);
      showEnd({ what: "bring", how: "failed", small: "Close this window, and press it again at BitPortal." });
    }
  });
  // Said until it is answered: the panel may not be listening yet.
  const ready = setInterval(() => say({ t: "ready" }, "*"), 300);
  say({ t: "ready" }, "*");
};
/** "Stay signed in across worlds", on the panel's account screen, where the browser can be asked (SA4). */
const offerAcross = async () => {
  $("across").hidden = true;
  if (!inPanel || (await storageAccessState()) !== "ask") return;
  $("across-no").hidden = true;
  $("across").hidden = false;
  $("across-go").onclick = async () => {
    const handle = await askStorageHandle();
    if (!handle) return void ($("across-no").hidden = false);
    // The account signed in here is carried onto BitLogin's own storage first, sealed between BitLogin's own workers:
    // so the panel, loaded again, is signed in as it was (SA6). Where it can't be, the person signs in once there.
    await carryAtPress(handle).catch(() => {});
    bringUpToDate("account");
  };
};
/**
 * Your sessions relay (docs/sessions-relay.md): shown at BitLogin's own address only, to someone signed in. Set or
 * turned off here, and nowhere else; the worker checks the address again, and keeps it with the account.
 */
const drawSessionsRelay = async () => {
  const box = $("sessions-relay");
  box.hidden = true;
  if (!atOwnAddress) return;
  const own = await theWorker().catch(() => null);
  // The page's worker takes up the session the browser keeps here, as a door does (prepare); signed out, no box.
  const restored = own ? await own.restore().catch(() => null) : null;
  const setting = restored ? await own.sessionsRelayLoad().catch(() => null) : null;
  if (!setting) return;
  const show = (s, said = "") => {
    $("sessions-relay-now").textContent = s.on ? `On, for ${s.relay}. Worlds at ${s.relay.replace(/^wss:\/\/([^/]+).*$/u, "https://$1")} can use it.` : s.relay ? `Off. It was ${s.relay}.` : "Not set.";
    $("sessions-relay-off").hidden = !s.on;
    if (!$("sessions-relay-url").value && s.relay) $("sessions-relay-url").value = s.relay;
    $("sessions-relay-said").textContent = said;
  };
  show(setting);
  box.hidden = false;
  const save = async (change) => {
    $("sessions-relay-set").disabled = $("sessions-relay-off").disabled = true;
    try {
      const s = await own.sessionsRelaySave(change);
      show(s, s.saved ? "Saved with your account." : "Saved on this device. It goes to your other devices once a relay takes it: open this page again later.");
    } catch (err) {
      $("sessions-relay-said").textContent = err instanceof Error && err.message ? err.message : "That didn't work. Nothing changed.";
    } finally {
      $("sessions-relay-set").disabled = $("sessions-relay-off").disabled = false;
    }
  };
  box.onsubmit = (e) => {
    e.preventDefault();
    void save({ relay: $("sessions-relay-url").value.trim() });
  };
  $("sessions-relay-off").onclick = () => void save({ on: false });
};

// Only mirror visible navigation buttons from the person's own top-level account view.
// No request, payment confirmation, file picker, private link or download action belongs here.
function accountActions() {
  const account = who;
  const active = button => !!button && !button.disabled && button.getClientRects().length > 0;
  function choice(button, title, detail) {
    if (!active(button)) return [];
    return [{ title, detail, async open() {
      if (account && (await readWho().catch(() => null))?.pubkey !== account.pubkey) return;
      if (who !== account || document.hidden || !active(button)) return;
      button.click();
      if (button.isConnected) button.scrollIntoView({block:"center"});
    }}];
  }
  if (!$("files").hidden) return filesMenu ?? [];
  if (!$("ecash").hidden) {
    return ["ecash-go-fund","ecash-go-receive","ecash-go-pay","ecash-go-mint"]
      .flatMap(id => choice($(id),$(id).textContent,"Open in BitLogin"));
  }
  if (!$("account").hidden) {
    return ["open-profile","open-files","open-ecash","open-library"].flatMap(id =>
      choice($(id),$(id).querySelector(".ecash-door-name").firstChild.textContent,"Open in BitLogin"));
  }
  return [];
}
let closeEditor = null;
async function showProfile() {
  if (!atOwnAddress || !who) return;
  const account = who;
  const signer = await theWorker();
  if (who !== account) return;
  for (const id of ["account","wallet","ecash","files","library","unlock"]) $(id).hidden = true;
  status("");
  closeEditor = editProfile({
    root: $("public-profile"), worker: signer, account, close: showAccount,
    current: async () => who === account && (await readWho())?.pubkey === account.pubkey,
    published: (fields, profile) => tellBrowser(account.pubkey,profile ?? {name:fields.display_name || fields.name})
  });
}

const lookAtWords = wordsBox($("words-said"), readWho);
const showAccount = () => {
  void lookAtWords();
  codeTurn++;
  syncOwnDoor("account");
  clearFilesMenu();
  closeEditor?.();
  closeEditor = null;
  void drawSessionsRelay();
  endProof?.();
  for (const id of ["ask", "ask-app", "choose", "signin", "unlock", "confirm", "cards", "wallet", "ecash", "files", "shop", "library", "guests", "prove", "look", "item", "ended"]) $(id).hidden = true;
  void offerAcross();
  void offerBring();
  // One widget at a time.
  $("widget-slot").replaceChildren();
  if (!$("account-slot").firstChild) {
    const widget = makeWidget();
    // In the panel, and at the page's own address, the private key is shown only to someone who has just proved who
    // they are (§SW19.7; the orchestrator, on the owner's word, 2026-12-08: the two can't differ).
    if (inPanel || atOwnAddress) widget.setAttribute("fresh-secrets", "");
    // What a sign-out here can't reach is asked about by name, from this browser's own list of sites allowed. A device
    // signed in from here is another device, and a visit ends with its page: neither is "here".
    widget.signOutSites = {
      list: (pubkey) => {
        const now = Date.now() / 1000;
        return loadAllowed(now)
          .filter((entry) => entry.pubkey === pubkey && entry.remembered && !entry.device && !describeAllowed(entry, now).ended)
          .map((entry) => {
            const domain = familyDomain(entry.site);
            const href = domain ? (entry.members?.[0] ?? `https://${domain}`) : entry.site;
            return { site: entry.site, name: domain || nameOfAddress(entry.site) || new URL(entry.site).host, href };
          });
      },
      told: (sites, pubkey) => void saveAllowed(loadAllowed(Date.now() / 1000).filter((entry) => entry.device || entry.pubkey !== pubkey || !sites.includes(entry.site)))
    };
    widget.addEventListener("bitlogin-logout", async (e) => {
      who = null;
      lookAtWords.away();
      $("sessions-relay").hidden = true;
      startOver();
      // Signed out by clearing (2026-12-03): the panel's worker says so itself, and it and the frame are kept a few
      // minutes, for sats a wallet already holds from a mint.
      if (e.detail?.cleared) return void status(CLEARED);
      // Signed out: the worker that held the session is let go at once, and a client keeping this panel between
      // openings is told, so it lets the frame go too (§SW19.8). Shown or hidden; nothing about the account goes.
      if (inPanel) {
        letWorkerGo();
        // Other sites are being told, and the person reads how it went: the frame is kept until then.
        if (e.detail?.sent) await Promise.race([e.detail.read, e.detail.sent.then(whenPutAway)]);
        if (who) return;
        toClient({ t: "gone", why: e.detail?.locked ? "locked" : "signed-out" });
      }
    });
    widget.addEventListener("bitlogin-login", async () => {
      who = await readWho();
      void lookAtWords();
      // Signed in, or the guest secured: no longer a guest here.
      securingGuest = false;
      $("guest").hidden = true;
      startOver();
      // In BitBrowser's menu the sign-in stands in front of the page that was opened: that page is next.
      if (inMenu && who && location.hash) return void openFromButton(DOORS[location.hash.slice(1)] ?? "files");
      void drawSessionsRelay();
    });
    $("account-slot").replaceChildren(widget);
  }
  status("");
  // At its own address there is nothing to go back to.
  $("account-back").hidden = atOwnAddress;
  $("account").hidden = false;
  toClient({ t: "size", size: "tall" });
  void showGuest();
};

/**
 * A guest (docs/guest-accounts.md G8): where nobody is signed in here, and this browser keeps a guest account for
 * the client's family, the panel says so, says how long a guest lasts in this browser, and offers to secure it.
 * Only in the panel, for a client in a family BitLogin knows. One line for every browser: which of them forget a framed
 * site's storage, and when, a page can't tell for sure (docs/guest-accounts.md G2).
 */
let wantedOwn = "";
/** Opened on "Make this your account" (the "secure" mode): the guest line stands aside, as its button already did its part. */
let securingGuest = false;
const showGuest = async () => {
  $("guest").hidden = true;
  if (securingGuest) return;
  const family = inPanel && client ? familyOf(client) : "";
  if (who || !family || !knownFamily(family)) return;
  const kept = await (await theWorker()).guestStatus(family).catch(() => null);
  if (!kept || who) return;
  // The wallet, Files and purchases are for a secured account: nothing of value lives in a guest's browser alone.
  $("guest-first").hidden = !["wallet", "files", "library"].includes(wantedOwn);
  $("guest-secure").onclick = () => {
    const widget = $("account-slot").firstChild;
    if (!widget || typeof widget.secureGuest !== "function") return;
    $("guest").hidden = true;
    widget.secureGuest(family);
  };
  $("guest").hidden = false;
};
const leaveAccount = async () => {
  $("account").hidden = true;
  $("account-slot").replaceChildren();
  if (!found) return leave(false);
  who = await readWho();
  startOver();
  who ? ask() : signIn();
};

/** Start again as whoever is signed in now: after a switch, or a sign-in as another account. */
const startOver = () => {
  withdrawMenu();
  clearFilesMenu();
  preparing = null;
  profile = null;
  profileLoaded = Promise.resolve();
};

/**
 * The account chooser (docs/account-switching.md): the accounts kept signed in on this device, one row each. A
 * press switches to it, with no password, and the question comes next. "Sign in as another account" leaves
 * everyone here kept and offers the ordinary sign-in. The site is told nothing by any of this.
 */
const choose = async () => {
  if (finished) return;
  $("ask").hidden = true;
  $("ask-app").hidden = true;
  $("signin").hidden = true;
  let accounts = [];
  try {
    accounts = await (await theWorker()).accounts();
  } catch {
    /* no worker: there is nothing to choose from, and sign-in is offered */
  }
  if (accounts.length === 0) return addAccount();
  $("choose-site").textContent = found.site;
  $("accounts").replaceChildren(
    ...accounts.map((account) => {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "connect-account-row";
      row.dataset.pubkey = account.pubkey;
      const pic = document.createElement("span");
      pic.className = "connect-avatar";
      const letter = () => pic.replaceChildren(document.createTextNode((account.name || "?").trim().slice(0, 1).toUpperCase()));
      letter();
      if (account.picture) {
        const img = new Image();
        img.alt = "";
        img.referrerPolicy = "no-referrer";
        img.onload = () => pic.replaceChildren(img);
        img.onerror = letter;
        img.src = account.picture;
      }
      const text = document.createElement("span");
      text.className = "text";
      const name = document.createElement("strong");
      name.textContent = account.name || "An account with no name";
      const key = document.createElement("span");
      key.className = "connect-key";
      key.textContent = `${account.npub.slice(0, 14)}…${account.npub.slice(-6)}${account.active || account.pubkey === who?.pubkey ? " · signed in now" : ""}`;
      text.append(name, key);
      row.append(pic, text);
      row.addEventListener("click", () => switchTo(account.pubkey));
      const item = document.createElement("li");
      item.append(row);
      return item;
    })
  );
  status("Choose the account to use at this site.");
  $("choose").hidden = false;
};

const switchTo = async (pubkey) => {
  $("choose").hidden = true;
  status("Switching.");
  let result = null;
  try {
    result = await (await theWorker()).switchAccount(pubkey, () => status("Finishing your payment, then switching you."));
  } catch {
    result = null;
  }
  if (result?.locked) {
    // Kept under the lock: opened first, and then this is done.
    const lock = await (await theWorker()).lockStatus().catch(() => null);
    if (lock?.on) return unlock(lock, () => switchTo(pubkey));
  }
  if (!result?.pubkey) {
    status("That account is no longer kept on this device. Choose another, or sign in to it.");
    return choose();
  }
  who = await readWho();
  startOver();
  if (!who) return signIn();
  ask();
};

/** Sign in as an account that is not kept here. Everyone kept stays kept, and so does the lock. */
const addAccount = async () => {
  $("choose").hidden = true;
  try {
    await (await theWorker()).addAccount(() => status("Finishing your payment, then switching you."));
  } catch {
    return showEnd({ what: "signin", how: "failed", said: "The account couldn't be changed just now." }, { again: () => void addAccount() });
  }
  $("ended").hidden = true;
  who = null;
  startOver();
  signIn();
  status("Sign in as the account you want to use at this site.");
};

/** Signed in at the site: the tick. It stays only where something is left for the person to do. */
const signedIn = (folderSaid, after, visitOnly = false) =>
  showEnd({ what: "signin", how: "done", name: profile?.name || who?.name || "", stays: !!folderSaid, small: folderSaid.trim() || (visitOnly && !found?.visit ? WONT_KEEP : "") }, { after });
const allow = async (button, forFamily = false, withMore = false) => {
  if (!found || !who || !pressCounts(askedAt)) return;
  busyNow(button, "Allowing…");
  // Both answers to the family question are kept: "Just this one" stops it being asked again for thirty days.
  const asFamily = forFamily && familyShown();
  if (!forFamily && familyShown()) declineFamily(found.family);
  let session = null;
  let handedOver = null;
  try {
    session = await prepare();
    await Promise.race([profileLoaded, new Promise((done) => setTimeout(done, PROFILE_WAIT_MS))]);
    // Choosing the family is itself the remembering: a family is never for one visit.
    const asked = !lockOn && (asFamily || $(found.wants ? "remember-app" : "remember").checked);
    const bought = boughtHere(session);
    // The line on the card, kept with the account beside the sign-in and never in its way: said at the end only where
    // it didn't work.
    const kept = found.own && folder.shown ? session.siteYesSet(found.site, true, "files", folder.bitrelay).catch(() => ({ ok: false, unsure: true })) : Promise.resolve({ ok: true });
    await Promise.race([kept, new Promise((done) => setTimeout(done, FOLDER_KEEP_MS))]);
    const ok = await found.grant(session, who.name, asked, asFamily, withMore);
    // Asked again from its start: a key is handed over once, and a new try makes a new one.
    if (!ok) return showEnd({ what: "signin", how: "failed" }, { again: askAnew });
    handedOver = handOverBought(bought);
    const folderKept = await Promise.race([kept, new Promise((done) => setTimeout(() => done({ ok: false, unsure: true }), 9000))]);
    const folderSaid = folderKept.ok ? "" : folderKept.servers === "unread" ? " The folder in your files wasn't allowed, because your list of servers couldn't be read. Try again under Sites you allowed, or choose a place yourself under Files first." : folderKept.unsure ? " Whether the folder in your files was kept isn't sure: look under Sites you allowed." : " The folder in your files wasn't kept: allow it under Sites you allowed.";
    // Written down at the sign-in address, for the list of sites allowed. A record only: it lets nothing sign.
    const at = Math.floor(Date.now() / 1000);
    // The site's own frame has said whether it could keep it: where this browser gave it nothing to keep it in, it is
    // for this visit, whatever was ticked, and is said and written down as that.
    const visitOnly = asked && found.forVisit === true;
    const remember = asked && !visitOnly;
    if (asFamily && !visitOnly) {
      recordAllowed({ site: found.family, members: [found.site, ...(offer ? [offer.site] : [])], pubkey: who.pubkey, at, until: SIGN_LIMITS.openUntil, remembered: true });
      // An application allowed with its family keeps its own grant too, with its set: listed as its own.
      if (found.wants) recordAllowed({ site: found.site, pubkey: who.pubkey, at, until: SIGN_LIMITS.openUntil, remembered: true, wants: found.wants });
      return signedIn(folderSaid, handedOver);
    }
    // A site let read private messages is kept seven days at most, as the signer keeps it.
    const messages = [...found.has, ...(withMore ? found.more : [])].includes("messages");
    recordAllowed({ site: found.site, pubkey: who.pubkey, at, until: remember ? (messages ? at + SIGN_LIMITS.messagesSec : SIGN_LIMITS.openUntil) : at + SIGN_LIMITS.visitSec, remembered: remember, ...(found.wants ? { wants: found.wants } : {}) });
    signedIn(folderSaid, handedOver, visitOnly && !found.visit);
  } catch {
    showEnd({ what: "signin", how: "failed", small: "If you signed in with a browser extension or a phone, this isn't offered for it yet." }, { again: askAnew });
  } finally {
    endWorker(session, handedOver);
  }
};
$("allow").addEventListener("click", () => allow($("allow")));
$("allow-family").addEventListener("click", () => allow($("allow-family"), true));
$("allow-more").addEventListener("click", () => allow($("allow-more"), false, true));
$("allow-app").addEventListener("click", () => allow($("allow-app")));
$("allow-app-family").addEventListener("click", () => allow($("allow-app-family"), true));
$("deny-app").addEventListener("click", notNow);
$("switch").addEventListener("click", choose);
$("switch-app").addEventListener("click", choose);
$("add-account").addEventListener("click", addAccount);
$("deny-3").addEventListener("click", notNow);
$("deny").addEventListener("click", notNow);
$("deny-2").addEventListener("click", notNow);
$("advanced").addEventListener("click", showAccount);
/** What the person's own pages say when nobody is signed in, and when this browser is locked. */
const OWN_PAGES = {
  profile: { open: showProfile, signIn: "Sign in first, then edit your public profile.", locked: "your public profile opens" },
  files: { open: () => showFiles(), opening: "Opening your files.", signIn: "Sign in first, below. Then open Files.", locked: "your files open" },
  wallet: { open: () => showEcash(), opening: "Opening your wallet.", signIn: "Sign in first, below. Then open your wallet.", locked: "your wallet opens" },
  library: { open: () => showLibrary(), opening: "Opening your purchases.", signIn: "Sign in first, below. Then open Purchases.", locked: "what you've bought opens" }
};
/**
 * Open one of the person's own pages, on this panel's own worker: taken up for the account signed in here, or, where
 * the lock holds it, opened with the PIN first (2026-11-24). The account widget below has a worker of its own, and a
 * PIN typed there opens that one alone: this one used to stay locked, and the wallet said "Sign in first".
 */
/**
 * BitBrowser is told who is signed in here (browserTold.ts), where a door is opened by its address: the account page,
 * whose widget says it otherwise, is never drawn then, and the browser went on as if nobody were (2026-12-23). With the
 * name and picture kept here, so what it shows already isn't lost.
 */
const tellAtDoor = async (session, account) => {
  if (!atOwnAddress) return;
  const kept = (await session.accounts().catch(() => [])).find((one) => one.pubkey === account.pubkey);
  if (who === account) tellBrowser(account.pubkey, { name: kept?.name, picture: kept?.picture });
};
/** Where a new worker didn't help. */
const AGAIN_ADVICE = "If it stays like this, close your browser completely and open it again.";
const openOwnPage = async (mode, again = false) => {
  closeEditor?.();
  closeEditor = null;
  if (mode === "profile" && !atOwnAddress) return;
  if (atOwnAddress) {
    syncOwnDoor(mode);
    clearFilesMenu();
    // A direct link can also change doors without going through My account.
    for (const id of ["account", "ecash", "files", "library", "unlock"]) $(id).hidden = true;
  }
  wantedOwn = mode;
  const page = OWN_PAGES[mode];
  // Said before anything is waited for: who is signed in is read next, and the worker takes the session up.
  const turn = ++codeTurn;
  const over = () => turn !== codeTurn;
  if (page.opening) status(page.opening);
  // The browser may stall in any of these, with no limit of its own or a minute for each: said once, for all of them,
  // with a press that begins again on a new worker, the old one ended first with whatever it holds (2026-12-22). Where
  // that stalls as well, the press loads this page anew. An opening that comes late still opens, unless begun again.
  const began = performance.now();
  // What is waited for, by its name alone: said in the console where it doesn't come, and nothing else with it.
  let waitingFor = "who is signed in";
  const trouble = (how) => {
    console.warn(`BitLogin panel: "${page.opening}" stopped waiting. Not answered: ${waitingFor}${again ? ", a second time" : ""}.`);
    offerAgain(`${page.opening.replace(/\.$/u, "")} ${how}`, () => {
      if (over()) return;
      // Never while a payment is under way: a page loaded anew would lose what it still has to keep.
      if (again && !moneyOut.size) {
        codeTurn++;
        syncOwnDoor(mode);
        if (!inPanel || !bringUpToDate(mode)) location.reload();
        return;
      }
      endWorker(worker);
      for (const ends of starting) ends.abort();
      void openOwnPage(mode, true);
    }, again ? AGAIN_ADVICE : undefined);
  };
  const slow = page.opening ? setTimeout(() => over() || trouble("is taking long."), CODE_SLOW_MS) : 0;
  const nowWho = await readWho();
  if (over()) return clearTimeout(slow);
  who = nowWho;
  waitingFor = "a new worker";
  // A panel shown again, for the account its worker already took up, needn't take it up again: that would wait
  // behind whatever the worker is still reading (§SW19.8).
  let why = "";
  let noWorker = false;
  const session = () =>
    theWorker().catch((error) => {
      noWorker = true;
      throw error;
    });
  const restored = !who
    ? null
    : worker && restoredFor === who.pubkey
      ? true
      : await session()
          .then((worker) => ((waitingFor = "taking up the session"), worker.restore()))
          .catch((error) => {
            why = failedAs(error);
            return null;
          });
  if (over()) return clearTimeout(slow);
  if (restored && who) {
    clearTimeout(slow);
    restoredFor = who.pubkey;
    void tellAtDoor(worker, who);
    openingSince = began;
    void page.open();
    openingSince = 0;
    return;
  }
  // No answer at all isn't "nobody is signed in": the words above, and their press, stay. Nor is a worker that never
  // came, or died starting: that is said at once.
  if (why === "timeout" && page.opening) return;
  if (noWorker && page.opening) {
    clearTimeout(slow);
    return trouble("didn't work.");
  }
  if (who && !why) why = worker?.whyNotRestored?.() ?? "";
  waitingFor = "whether this browser is locked";
  const lock = who
    ? await theWorker()
        .then((session) => session.lockStatus())
        .catch((error) => ((why = failedAs(error)), null))
    : null;
  if (over()) return clearTimeout(slow);
  if (why === "timeout" && page.opening) return;
  clearTimeout(slow);
  if (lock?.locked) {
    endProof?.();
    for (const id of ["ask", "ask-app", "choose", "signin", "confirm", "cards", "wallet", "ecash", "files", "shop", "library", "guests", "prove", "account", "ended"]) $(id).hidden = true;
    toClient({ t: "size", size: "tall" });
    return unlock(
      lock,
      // Open now: begun again from the top, with the same clock and the same way out.
      () => openOwnPage(mode),
      { status: "This browser is locked.", why: `This browser is locked. Open it, and ${page.locked} next.` }
    );
  }
  if (who) noteNotTakenUp(why);
  showAccount();
  status(page.signIn);
};
/** A thrown error's kind, for the console: its name, or "timeout" for a call that timed out. Never its message. */
const failedAs = (error) => (/timed out/iu.test(String(error?.message ?? "")) ? "timeout" : /^[A-Za-z]{1,40}$/u.test(String(error?.name ?? "")) ? error.name : "Error");
/**
 * "Sign in first" said while this browser's public record names someone (2026-12-03): the panel's own worker couldn't
 * take the session up. One line, so it can be read in DevTools before a reload hides it: why, by an error's name. No
 * key, no value, no account.
 */
const noteNotTakenUp = (why) =>
  console.warn(`BitLogin panel: "Sign in first" shown, though this browser says someone is signed in. The panel's worker couldn't take the session up (${why || "nothing cached for it to read"}).`);
// Opened from the account page, where something may be typed: the person is asked, with one press, before a reload.
const openFromButton = async (mode) => ((await outOfDate()) ? updated(mode) : openOwnPage(mode));
$("open-files").addEventListener("click", () => void openFromButton("files"));
$("open-ecash").addEventListener("click", () => void openFromButton("wallet"));
$("open-library").addEventListener("click", () => void openFromButton("library"));
$("account-back").addEventListener("click", () => void leaveAccount());
$("close").addEventListener("click", notNow);

/** What the person is asked first, once the signer is found: as the window has always done it. */
const begin = async (wantsSwitch) => {
  who = await readWho();
  const lock = await (await theWorker()).lockStatus().catch(() => null);
  lockOn = lock?.on === true;
  // Asked for the chooser (a site's "switch account"), or more than one account is kept here and this site has
  // not been allowed before: which one is asked, never assumed.
  const kept = await (await theWorker()).accounts().catch(() => []);
  const firstTime = !loadAllowed().some((entry) => entry.site === found.site);
  const wantsChooser = wantsSwitch || (kept.length > 1 && firstTime);
  if (lock?.locked) unlock(lock, wantsChooser ? choose : undefined);
  else if (wantsChooser && kept.length > 0) choose();
  else if (!who) signIn();
  else if (wantsSwitch || !(await allowedAlready(kept.find((account) => account.pubkey === who.pubkey)?.name))) ask();
};

/**
 * The client says hello first, from the page that shows this one: its origin is the browser's word, and it is
 * listened to only if BitLogin lists it. Until then nothing is said to anyone. A client sends it again until it
 * hears "ready", so a hello sent before this page was listening is not lost.
 */
/**
 * Whether this browser lets the panel keep anything (2026-12-09, D3 of docs/panel-on-phones-and-headsets.md). The
 * panel is a frame under the client's site: a browser set to block third-party cookies or site data, or some private
 * windows, give it no storage at all. The panel's worker is under the same rule as its page, so the page's answer is
 * its too. A browser too slow to answer in a moment is taken to keep things: only a refusal turns the panel away.
 */
const storageKept = () =>
  Promise.race([
    new Promise((done) => {
      let request;
      try {
        request = indexedDB.open("bitlogin-kept-check", 1);
      } catch {
        return done(false);
      }
      request.onupgradeneeded = () => request.result.createObjectStore("s");
      request.onerror = () => done(false);
      request.onsuccess = () => {
        const db = request.result;
        try {
          const tx = db.transaction("s", "readwrite");
          tx.objectStore("s").put(1, "k");
          tx.oncomplete = () => (db.close(), done(true));
          tx.onerror = tx.onabort = () => (db.close(), done(false));
        } catch {
          db.close();
          done(false);
        }
      };
    }),
    new Promise((done) => setTimeout(() => done(true), 3000))
  ]);
let keepsNothing = false;
/** What BitLogin's own window is opened at, for what the panel was shown for. */
const windowFor = (mode, world) => {
  // A world's question: the window answers that world's signer, found beside this panel (window.ts, `viaPanel`).
  if ((mode === "ask" || mode === "switch") && world) return { url: new URL(`../#${mode === "switch" ? "panel-switch" : "panel"}=${encodeURIComponent(world)}`, location.href).href, own: false };
  // Anything else is the person's own: their account, files, wallet or purchases, at BitLogin's own address.
  const door = mode === "profile" ? "#profile" : mode === "files" ? "#files" : mode === "wallet" ? "#wallet" : mode === "library" ? "#purchases" : "";
  return { url: new URL(`../${door}`, location.href).href, own: true };
};
/**
 * Where nothing can be kept: one plain screen, and one press that opens BitLogin's own window. The client is told
 * only once the window is open, so that a client closing the panel on it never takes the button away first.
 */
const noStorage = (mode, world) => {
  endProof?.();
  for (const id of ["ask", "ask-app", "choose", "signin", "unlock", "confirm", "cards", "wallet", "ecash", "files", "shop", "library", "guests", "prove", "account", "ended"]) $(id).hidden = true;
  status("");
  $("no-storage-blocked").hidden = true;
  $("no-storage-refused").hidden = true;
  $("no-storage").hidden = false;
  // Where the browser can give BitLogin's frame its own storage (not Safari), that is asked first (SA-D3). Asking uses
  // up the press, and a window must open inside one: refused, the next press opens the window.
  $("no-storage-keep").hidden = true;
  $("no-storage-open").hidden = false;
  void storageAccessState().then((can) => {
    if (can !== "ask") return;
    $("no-storage-keep").hidden = false;
    $("no-storage-open").hidden = true;
    $("no-storage-keep").onclick = async () => {
      if (await askStorageAccess()) return void bringUpToDate(mode, world);
      $("no-storage-keep").hidden = true;
      $("no-storage-refused").hidden = false;
      $("no-storage-open").hidden = false;
    };
  });
  $("no-storage-open").onclick = () => {
    const { url, own } = windowFor(mode, world);
    const opened = window.open(url, "bitlogin", approvalWindowFeatures(navigator.userAgent));
    if (!opened) return void ($("no-storage-blocked").hidden = false);
    // At its own address, the window is the person's own page: it is opened by nobody.
    if (own) opened.opener = null;
    toClient({ t: "no-storage", opened: true });
  };
};

/** Open the panel for what it is shown for: the account, a file browser, a wallet, purchases, or a world's question. */
/** Opened by nobody: the one thing there is to do from here. */
const toAccount = () => {
  $("go-account").target = window.parent === window ? "" : "_blank";
  $("go-account").hidden = false;
};
const nothingAsks = () =>
  showEnd({ how: "failed", said: "We lost the site that opened this.", small: "Go back to it and press again there." }, { again: askAnew });
const route = async (mode, world) => {
  shownFor = { mode, world };
  if (inPanel && keepsNothing) return noStorage(mode, world);
  if (mode === "account") return showAccount();
  // From a press at the client: straight to "Secure this account" where this browser keeps a guest for its family;
  // otherwise the account page, with nothing to secure (docs/guest-accounts.md G6).
  if (mode === "secure") {
    wantedOwn = "";
    securingGuest = true;
    showAccount();
    who = await readWho();
    const family = inPanel && client ? familyOf(client) : "";
    const kept = !who && family && knownFamily(family) ? await (await theWorker()).guestStatus(family).catch(() => null) : null;
    const widget = $("account-slot").firstChild;
    if (!kept || !widget || typeof widget.secureGuest !== "function") {
      securingGuest = false;
      return void showGuest();
    }
    widget.secureGuest(family);
    return;
  }
  // Straight to the file browser, the wallet or purchases. All are the signed-in person's: with nobody signed in, the
  // account page comes first, and says why; with the lock on, its PIN is asked first.
  if (mode === "files" || mode === "wallet" || mode === "library") return openOwnPage(mode);
  status("Looking for the world that asked.");
  found = saysHowItStands(await findEmbeddedSigner({ inClient: true, world }));
  if (!found) nothingAsks();
  else await begin(mode === "switch");
};

/**
 * The panel kept by its client between openings (docs/sign-in-window.md §SW19.8). While hidden it listens only for
 * `show`: a question a world put is answered "no", every screen is put away, the wallet checks nothing, and after a
 * few minutes the worker that holds the session is let go, to start again at the next showing. Each time it is shown,
 * a press in the first moments is ignored, as Allow ignores one, so a press meant for the world can't land here.
 */
const HIDDEN_RELEASE_MS = 5 * 60_000;
let shownAt = 0;
let release = null;
const shown = () => {
  shownAt = performance.now();
  if (inPanel) showHeld(shownAt, document.documentElement);
  delete document.documentElement.dataset.panelHidden;
  clearTimeout(release);
  finished = false;
  found = null;
};
/** The account this panel's worker has taken up, so a showing again needn't take it up anew. */
let restoredFor = "";
const letWorkerGo = () => endWorker(worker);
/** Once the panel is put away: what was still on it has been read, or nobody is reading it. */
let putAwayNow = null;
const whenPutAway = () => new Promise((done) => (document.documentElement.dataset.panelHidden === "1" ? done() : (putAwayNow = done)));
// This page closed or left while a payment is under way: its site is told what is true, not left to take silence for "no".
addEventListener("pagehide", () => found && insteadOfNo.has(found) && putAside());
const hide = () => {
  clearBacklogReview();
  document.documentElement.dataset.panelHidden = "1";
  putAwayNow?.();
  putAwayNow = null;
  codeTurn++;
  // What was typed goes with its screen, and is said before a showing begins anew.
  typedIn.clear();
  lookTyped();
  // A hold taken at a showing ends with it: its end, still to come, says nothing.
  showing++;
  holdingSizes = false;
  putAside();
  finished = true;
  found = null;
  endProof?.();
  for (const id of SCREENS) $(id).hidden = true;
  endTurn++;
  status("");
  clearTimeout(release);
  release = setTimeout(letWorkerGo, HIDDEN_RELEASE_MS);
};
if (inPanel) {
  document.addEventListener(
    "click",
    (e) => {
      if (!pressCounts(shownAt)) {
        e.stopPropagation();
        e.preventDefault();
      }
    },
    true
  );
}

/**
 * Which build this page is, and whether it is still the one being served (2026-11-24). A shell keeps the panel's
 * frame between openings, and BitLogin may be released meanwhile: the wallet's, the files' and the purchases' code is
 * fetched only when it is opened, so a page from the release before would run code from the release after against its
 * own older page. The owner met it: signed in, and the wallet would not open until he reloaded.
 */
const BUILD = document.querySelector('meta[name="bitlogin-build"]')?.getAttribute("content") ?? "";
/** Whether a newer build is being served than this page's. Not known (offline, slow, an old host): taken as current. */
const outOfDate = async () => {
  if (!BUILD) return false;
  try {
    const answer = await Promise.race([
      fetch(new URL(inPanel ? "../../build.json" : "../build.json", location.href), { cache: "no-store" }),
      new Promise((done) => setTimeout(() => done(null), 1500))
    ]);
    if (!answer || !answer.ok) return false;
    const served = (await answer.json())?.build;
    return typeof served === "string" && served.length > 0 && served !== BUILD;
  } catch {
    return false;
  }
};
/**
 * What the panel was asked, kept across its own reload, so it comes back to it: the client's address, already heard
 * from and checked, and the mode. Only this page's own storage holds it, for a minute; messages still go only to that
 * address and are heard only from it, from the same frame's parent.
 */
const RESUME = "bitlogin:panel-resume";
const resumeAfterReload = () => {
  try {
    const kept = JSON.parse(sessionStorage.getItem(RESUME) ?? "null");
    sessionStorage.removeItem(RESUME);
    if (!kept || typeof kept.client !== "string" || !(Date.now() - kept.at < 60_000)) return null;
    // The mode and world are checked as a hello's are: what this page wrote for itself is held to the same rules.
    const asked = readPanelHello({ bitlogin: "bitlogin-panel", v: 1, t: "hello", mode: kept.mode, ...(typeof kept.world === "string" ? { world: kept.world } : {}) });
    if (!asked) return null;
    return { client: kept.client, mode: asked.mode, world: asked.world };
  } catch {
    return null;
  }
};
/** Reload this panel, to come back to `mode`. False where nothing can be kept across it: then the person is asked. */
const bringUpToDate = (mode, world) => {
  try {
    sessionStorage.setItem(RESUME, JSON.stringify({ client, mode, world, at: Date.now() }));
  } catch {
    return false;
  }
  location.reload();
  return true;
};
/** BitLogin was updated while this page was open: one press brings it up to date, and opens what was asked. */
const updated = (mode) => {
  status("BitLogin has been updated since this page was opened. Reload it to open this.");
  $("reload-updated").hidden = false;
  toClient({ t: "size", size: "tall" });
  $("reload-updated").onclick = () => {
    $("reload-updated").hidden = true;
    // At its own address the door asked for is kept in the address, and opens after the reload.
    syncOwnDoor(mode);
    if (!inPanel || !bringUpToDate(mode)) location.reload();
  };
};

const helloFromClient = () =>
  new Promise((resolve) => {
    const on = (e) => {
      if (e.source !== window.parent || window.parent === window) return;
      const hello = readPanelHello(e.data);
      if (!hello || !panelClientAllowed(e.origin, location.origin, hello.mode)) return;
      removeEventListener("message", on);
      clearTimeout(giveUp);
      resolve({ ...hello, client: e.origin });
    };
    addEventListener("message", on);
    const giveUp = setTimeout(() => {
      removeEventListener("message", on);
      resolve(null);
    }, 10_000);
  });

if (window.opener && !inPanel) {
  // Opened by a site, or by BitLogin's panel: a window of its own, with its way out in sight on every screen.
  document.body.classList.add("asked");
  $("close").hidden = false;
}
if (inPanel) {
  document.body.classList.add("panel");
  for (const element of document.querySelectorAll("[data-panel-only]")) element.hidden = false;
  $("close").hidden = false;
  $("panel-me").textContent = location.host;
  // Reloaded by itself to be up to date: what it was asked comes back, from the address already checked.
  const resumed = window.parent === window ? null : resumeAfterReload();
  const hello = window.parent === window ? null : resumed && panelClientAllowed(resumed.client, location.origin, resumed.mode) ? resumed : await helloFromClient();
  if (!hello) {
    for (const element of document.querySelectorAll(".panel-foot, .panel-close")) element.hidden = true;
    status(`This panel is shown inside ${PANEL_CLIENTS.map((origin) => new URL(origin).host).join(" or ")}, where a world asks to sign you in. There is nothing to do here on its own.`);
    toAccount();
  } else {
    client = hello.client;
    $("panel-client").textContent = `shown by ${new URL(client).host}`;
    // The first screen is drawn before `ready` is said, with its size just before it: the client shows the panel once,
    // at that size. Nothing is shown before then, so nothing is said about how tall it is.
    holdingSizes = true;
    shown();
    // The count starts anew at `ready`: faded until then, not full for a moment and faded again.
    showHeld(Infinity, document.documentElement);
    const until = performance.now() + READY_WAIT_MS;
    // BitLogin's own storage, where the browser gives this frame it, keeps what this page's own store can't.
    keepsNothing = !(await grantedStorageHandle().catch(() => null)) && !(await storageKept());
    await carryAtLoad().catch(() => {});
    const first = route(hello.mode, hello.world).catch(() => {});
    await Promise.race([first, new Promise((done) => setTimeout(done, READY_WAIT_MS))]);
    await heightStill(until);
    holdingSizes = false;
    toClient({ t: "size", size: lastSize });
    toClient({ t: "ready" });
    // `ready` went with no height (its first screen not yet drawn at the cap): its height is said as soon as there is
    // one, on a timer, not only when the resize watcher calls, which a page too slow or not drawn may not do for long.
    if (lastHeight === 0) {
      const since = performance.now();
      const look = setInterval(() => {
        if (lastHeight > 0 || performance.now() - since > 30_000) return clearInterval(look);
        if (contentHeight() > 10 && document.documentElement.clientWidth > 0) toClient({ t: "size", size: lastSize });
      }, 200);
    }
    // Shown from now, by the client: the first moments in which a press is ignored count from here.
    shownAt = performance.now();
    showHeld(shownAt, document.documentElement);
    // A client that keeps this panel between openings shows it again, in a mode, and hides it (§SW19.8). Only the
    // page that said hello, at its exact origin, is listened to.
    addEventListener("message", (e) => {
      if (e.source !== window.parent || e.origin !== client) return;
      const control = readPanelControl(e.data);
      if (!control) return;
      // A site that may show the panel only for a purchase is never shown another mode by asking again.
      if (control.t === "show" && !panelClientAllowed(client, location.origin, control.mode)) return;
      if (control.t === "hide") return void hide();
      shown();
      // `show` is heard, and said so at once: a client waits only a moment for a size before it takes the kept frame
      // for one that doesn't know `show` (BitPortal's shell: 1.5 s), and the check below may take as long on a slow
      // line (2026-11-24). Said with the height last said, not measured now: at a hide every screen was put away, and
      // what is left is the bar alone, which would have the panel drawn short and then grown.
      if (client) window.parent.postMessage(panelMessage({ t: "size", size: lastSize, ...(lastHeight > 0 ? { height: lastHeight } : {}) }), client);
      // Shown again after a release: brought up to date first, then what was asked. Nothing is in hand at a showing:
      // every screen was put away when it was hidden.
      // And what it was shown for is drawn before its size is said again, as at the first `ready`: a screen passing
      // through "loading" on its way is not said, so the panel isn't shrunk and grown again.
      holdingSizes = true;
      // The hold is this showing's: a later showing or a hide takes it over, and this one's end then says nothing.
      const mine = ++showing;
      void outOfDate().then(async (stale) => {
        if (mine !== showing) return;
        if (stale && !moneyOut.size && bringUpToDate(control.mode, control.world)) return;
        const until = performance.now() + READY_WAIT_MS;
        try {
          await Promise.race([route(control.mode, control.world), new Promise((done) => setTimeout(done, READY_WAIT_MS))]);
          await heightStill(until);
        } finally {
          if (mine === showing) {
            holdingSizes = false;
            toClient({ t: "size", size: lastSize });
          }
        }
      });
    });
    await first;
  }
} else if (atOwnAddress) {
  $("open-profile").onclick = () => void openFromButton("profile");
  withdrawMenu = pageActions(accountActions, () => closeEditor?.draft());
  answerHolds();
  document.title = `BitLogin — ${ACCOUNT_NAME}`;
  for (const element of document.querySelectorAll("[data-own-only]")) element.hidden = false;
  const doorAsked = () => (Object.hasOwn(DOORS, location.hash.slice(1)) ? DOORS[location.hash.slice(1)] : null);
  // A link to a door from a page already open here changes only the address: the door opens all the same.
  addEventListener("hashchange", () => {
    const door = doorAsked();
    if (door) void openFromButton(door);
    else if (!location.hash) showAccount();
  });
  const door = doorAsked();
  if (door) await openFromButton(door);
  else showAccount();
} else if (location.hash === "#bring" && window.opener) {
  await bringFrom();
} else if (location.hash === "#passkey" && window.opener) {
  // A passkey for BitLogin's other address, where its browser can't use this address's passkeys from there.
  document.title = "BitLogin — your passkey";
  status("");
  $("passkey").hidden = false;
  servePasskeyWindow({
    say: (text) => void ($("passkey-line").textContent = text),
    needPress: (go) => {
      const button = $("passkey-go");
      button.hidden = false;
      button.onclick = () => {
        button.hidden = true;
        go();
      };
    },
    close: () => window.close()
  });
} else if (!window.opener) {
  status("This window is opened by a site, when you ask it to sign in with BitLogin. There is nothing to do here on its own.");
  toAccount();
} else if (/^#panel(-switch)?=/u.test(location.hash) && openedByOwnPanel()) {
  // Opened by BitLogin's own panel, where its browser keeps nothing (D3): the world's signer is beside that panel,
  // in its client's page, and only the world the panel was shown for is answered.
  const world = decodeURIComponent(location.hash.slice(location.hash.indexOf("=") + 1));
  found = saysHowItStands(await findEmbeddedSigner({ viaPanel: true, world }));
  if (!found) nothingAsks();
  else await begin(location.hash.startsWith("#panel-switch="));
} else {
  found = saysHowItStands(await findEmbeddedSigner());
  if (!found) {
    nothingAsks();
  } else {
    await begin(location.hash === "#switch");
  }
}
