// Way 1 of signing in a headset from your phone (docs/pair-a-headset.md): BitLogin's own page, top-level in the
// headset's 2D browser, opened by a world from a press. The code, its QR and the number the phone asks are shown here
// only, never in the world, which can't draw over this page's address bar. It finds the world's signer through its
// opener, as the sign-in window does: the site is that signer's (the browser's word), and the phone seals the hand-off
// to that signer's one-time key. This page passes it on, sealed: it never holds the key.
import { codeOnScreen, deviceLabel, findEmbeddedSigner, headsetPairUrl, isSignInAddress, MAKE_CODE_MS, phoneAddress, readQrText, renderQrSvg, SCAN_NUDGE_MS, SCAN_WAIT_MS, showQrNumber, tellBrowser, TookTooLong, VR_CHOICES, VR_WAY, within } from "../vendor/bitlogin/bitlogin-window.js";
import { createHeadlessSigner } from "../vendor/bitlogin/bitlogin-headless.js";

const $ = (id) => document.getElementById(id);
const say = (text) => {
  $("said").textContent = text;
  $("said").hidden = !text;
};
// BitBrowser is told by the title while a code to type or scan, or the number to tap, is on screen (browserTold.ts).
// Heard from the two places themselves, so no way of leaving them can be missed.
const codeShown = new MutationObserver(() => codeOnScreen(!$("step-code").hidden || !$("scan-number-line").hidden));
for (const id of ["step-code", "scan-number-line"]) codeShown.observe($(id), { attributes: true, attributeFilter: ["hidden"] });
/** Relays other than BitLogin's own list, where the page names them. The live page names none. */
const relayList = (value) => (value || "").split(",").map((url) => url.trim()).filter(Boolean);
const relays = {
  vaultRelays: relayList(document.documentElement.dataset.vaultRelays),
  discoveryRelays: relayList(document.documentElement.dataset.discoveryRelays),
  // VR way's switch, for tests: the worker takes it only where BitLogin runs at a local address.
  ...(document.documentElement.dataset.vrWay === "on" ? { vrWay: true } : {})
};
/** VR way and "Create an account using Phone": on, as the worker has them (`VR_WAY`). */
const vrOn = VR_WAY || document.documentElement.dataset.vrWay === "on";

// Where the phone goes (2026-12-10): bitlogin.network's /pair/, from login.bitportal.network, where the accounts people
// have are kept. A local copy may name its phone's address (data-pair-at).
const phoneAt = phoneAddress(location.origin, document.documentElement.dataset.pairAt);
// The address this page is really at, in its first line, where it isn't the phone's (login.bitportal.network).
if (phoneAt !== location.origin) {
  $("check").querySelector("strong").textContent = `Check that the address bar says ${location.host}.`;
  $("phone-at").textContent = `${new URL(phoneAt).host}/pair`;
  $("scan-phone-at").textContent = `${new URL(phoneAt).host}/pair`;
}

// The first line is the trust: said again whenever this page is looked at again, as a world may have moved it.
const recheck = () => {
  $("check").classList.remove("headset-check-again");
  void $("check").offsetWidth;
  $("check").classList.add("headset-check-again");
};
window.addEventListener("focus", recheck);
document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && recheck());

// "Create an account using Phone" (docs/pair-a-headset.md): the world's guest account is secured on the phone, and this
// headset is then signed in as that account. The number is this page's own, shown here only, and typed on the phone.
const creating = location.hash === "#create";
/**
 * Opened with no world behind it (2026-12-16): BitBrowser's first page, and its Settings' "BitLogin", open this page on
 * their own. There is no world to find, so the page doesn't look for one: the phone signs BitLogin in on this browser
 * as the whole account, as the account page's "Sign in with your phone" does.
 */
const alone = !creating && !window.opener;
if (location.hash) history.replaceState(null, "", location.pathname + location.search);
let handedOver = false;

// The phone shows the code, and this page reads it (docs/phone-shows-the-code.md Q2): only where the browser gives
// this page, top-level at one of BitLogin's sign-in addresses, its scan, and never for Create (a typed code only).
// Where it doesn't, the typed code, as before (Q7). The scan is taken from the browser's own call, after a press here,
// and never from a message: the world that opened this page can send those.
const scanHere = () => !creating && window.top === window && typeof window.nswp?.scanCode === "function" && isSignInAddress(location.origin);
/** Whether the person asked for the typed code instead of the scan. */
let typedInstead = false;
/** Whether the offer under way answers a QR: its number has four digits. */
let scanned = false;

let worker = null;
let found = null;
let polling = null;
/** The code being made, or the scan open: a newer one, or a stop, lets an older answer go unshown. */
let makeRun = 0;
const stop = () => {
  makeRun++;
  if (polling) clearTimeout(polling);
  polling = null;
  void worker?.headsetCancel().catch(() => {});
};
window.addEventListener("pagehide", stop);

/**
 * How long this page keeps looking for the world before it says it can't find it (2026-12-07). A headset may hold the
 * world back while this page is in front, so the world's signer can be slow to answer; one try of 6 s used to end it.
 */
const FIND_FOR_MS = 120_000;
/**
 * How long the grant is offered to a world that doesn't answer (8 s a try), looking for its signer again before each
 * try, before the page says so (2026-12-11). A refusal, or a world that reloaded, ends it at once: trying again can't
 * help there, and a person shouldn't wait a minute to be told.
 */
const PASS_FOR_MS = 64_000;
const FIND_AGAIN_MS = 1500;
let findingSince = 0;
let findAgain = null;
const lookNow = () => {
  if (!findAgain) return;
  clearTimeout(findAgain);
  findAgain = null;
  void begin();
};
window.addEventListener("focus", lookNow);
document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && lookNow());

/**
 * Back to the world once the phone has signed this headset in: by itself after BACK_AFTER_MS, or at once at the press
 * (2026-12-16, the orchestrator, on the owner's "decide when best for UX"). Only a page that closes itself gives the
 * world its way back into VR. On 2026-12-09 a page that only closed itself, with nothing said, read as a crash on a
 * Quest: so it says where it is going, and the button stays for anyone who wants to go now.
 */
const BACK_AFTER_MS = 3000;
const showBack = (told) => {
  $("lead").textContent = "Going back to where you were…";
  $("back").hidden = false;
  $("back-button").focus();
  let going = false;
  const go = () => {
    if (going) return;
    going = true;
    clearTimeout(soon);
    // The phone is told first, or 3 s more at most: going back doesn't wait on a slow relay.
    void Promise.race([told, new Promise((r) => setTimeout(r, 3000))]).then(() => {
      try {
        window.opener?.focus();
      } catch {
        /* the world's tab is brought forward by closing this one */
      }
      window.close();
      // A page this browser won't close: the person closes it, and the world is behind it.
      setTimeout(() => {
        $("lead").textContent = "Press the button to go back.";
        going = false;
        say("Close this page to go back.");
      }, 500);
    });
  };
  const soon = setTimeout(go, BACK_AFTER_MS);
  $("back-button").onclick = go;
};

const begin = async () => {
  $("again").hidden = true;
  $("back").hidden = true;
  $("step-code").hidden = true;
  $("step-scan").hidden = true;
  if (alone) return beginAlone();
  say("Finding the world you came from.");
  findingSince ||= Date.now();
  // Where the page has two signers (an application's client and a family site's beside it), the family site's: a
  // headset is signed in from a phone as a site of the family, never with an application's set.
  found ??= await findEmbeddedSigner({ prefer: "world" }).catch(() => null);
  if (!found) {
    if (Date.now() - findingSince < FIND_FOR_MS) {
      say("Finding the world you came from. If this stays, go back to the world for a moment, then come back to this page.");
      findAgain = setTimeout(lookNow, FIND_AGAIN_MS);
      return;
    }
    findingSince = 0;
    $("again-button").textContent = "Find the world again";
    $("again").hidden = false;
    return say("This page didn't find the world that opened it. Go back to the world, press \"Sign In using Phone\" there, or press Find the world again.");
  }
  $("again-button").textContent = "Show a new code";
  $("site").textContent = found.site;
  $("site-line").hidden = false;
  // Asked once more just before the offer (2026-12-11/14): the world's signer, its key now, and the application's set
  // said by any of the world's signers. A frame just made is waited for, a moment; a world with no set, not at all.
  // A world that never answers is asked no longer than making the code itself may take (2026-12-16).
  say("Making a code.");
  const set = await within(found.worldSet(), MAKE_CODE_MS).catch(() => null);
  if (creating) {
    $("lead").textContent = "Your phone makes your account from this world's guest. Then you go back to where you were, signed in.";
    document.title = "BitLogin — finish on your phone";
    $("site-what").textContent = "Securing your guest account at";
    $("number-words").textContent = "Type this number on your phone:";
    if (!found.guest) return say("There is no guest account here to secure. Go back to the world and press Sign In using Phone, or make an account at bitlogin.network on your phone first.");
  }
  handedOver = false;
  scanned = false;
  $("scan-number-line").hidden = true;
  if (scanHere() && !typedInstead) {
    $("step-scan").hidden = false;
    $("scan-button").disabled = false;
    say("");
    return;
  }
  say("Making a code.");
  const run = ++makeRun;
  try {
    // Start to finish within MAKE_CODE_MS, else said, with Show a new code (2026-12-16).
    const offer = await within(makeOffer(set), MAKE_CODE_MS);
    if (run !== makeRun) return;
    showOffer(offer);
    // VR way: the same two lines the phone asks about, read here while the code is up.
    if (vrOn && !creating) {
      $("vr-inside-line").textContent = `${VR_CHOICES.inside.label}: ${VR_CHOICES.inside.line}`;
      $("vr-out-line").textContent = `${VR_CHOICES.out.label}: ${VR_CHOICES.out.line}`;
      $("vr-lines").hidden = false;
    }
    $("step-code").hidden = false;
    say("");
    look();
  } catch (err) {
    if (run !== makeRun) return;
    void worker?.headsetCancel().catch(() => undefined);
    if (err instanceof TookTooLong) {
      say("Making a code took too long. Check this device is online, then show a new code.");
      $("again").hidden = false;
      return;
    }
    say(creating && !vrOn ? "Creating an account from your phone isn't offered yet. Nothing was changed." : "That didn't work. Check this device is online, then show a new code.");
    $("again").hidden = creating && !vrOn;
  }
};

/** The world's offer: this page's worker, and the code the phone types or scans. */
const makeOffer = async (set) => {
    worker ??= await createHeadlessSigner(relays);
    // What the world's application asks for, as its signer said (2026-12-07): carried in the offer, shown on the phone
    // and allowed there, so nothing is left to allow in the headset. Read again by the worker and by the phone.
    // The set is the application's, said by any of this world's signers (worldSet, above): the one a headset takes may
    // be the world signer beside it, with none of its own (2026-12-11).
    // One scan does both (the orchestrator, on the owner's word, 2026-12-15): the world's sign-in, and BitLogin on this
    // headset signed in to the whole account, sealed to this page's own worker's key (docs/phone-shows-the-code.md).
    // Never with Create: that secures a guest, and the account is made on the phone.
    const accountKey = creating ? undefined : await worker.beginHandoff();
    return worker.headsetBegin(found.site, deviceLabel(navigator.userAgent), found.recipient, creating, set ?? undefined, accountKey, undefined, found.own);
};

/** The code and its QR, on the page. */
const showOffer = (offer) => {
  const url = headsetPairUrl(location.origin, offer.code, document.documentElement.dataset.pairAt);
  const svg = new DOMParser().parseFromString(renderQrSvg(url, "A QR code for your phone"), "image/svg+xml").documentElement;
  $("qr").replaceChildren(document.importNode(svg, true));
  // What the QR says, kept beside it (it is the code, already shown here, and the phone's address).
  $("qr").dataset.url = url;
  $("code").textContent = offer.code;
  $("number-line").hidden = true;
  const minutes = Math.max(1, Math.round((offer.expires - Date.now() / 1000) / 60));
  $("lasts").textContent = `The code lasts ${minutes} minutes and works once.`;
};

/** BitLogin on this browser, signed in from the phone, with no world: one short line, then the scan (or the code). */
const beginAlone = async () => {
  document.title = "BitLogin — sign in with your phone";
  $("title").textContent = "Sign in with your phone";
  $("lead").textContent = `Open ${$("scan-phone-at").textContent} on your phone: it shows a code. Scan it here, and this browser is signed in to BitLogin.`;
  $("site-line").hidden = true;
  $("again-button").textContent = "Show a new code";
  handedOver = false;
  scanned = false;
  $("scan-number-line").hidden = true;
  if (scanHere() && !typedInstead) {
    $("scan-lines").hidden = true;
    $("step-scan").hidden = false;
    $("scan-button").disabled = false;
    say("");
    return;
  }
  say("Making a code.");
  const run = ++makeRun;
  try {
    const offer = await within(
      (async () => {
        worker ??= await createHeadlessSigner(relays);
        const accountKey = await worker.beginHandoff();
        return worker.headsetBegin(location.origin, deviceLabel(navigator.userAgent), undefined, false, undefined, accountKey);
      })(),
      MAKE_CODE_MS
    );
    if (run !== makeRun) return;
    showOffer(offer);
    $("step-code").hidden = false;
    say("");
    look();
  } catch (err) {
    if (run !== makeRun) return;
    void worker?.headsetCancel().catch(() => undefined);
    say(err instanceof TookTooLong ? "Making a code took too long. Check this device is online, then show a new code." : "That didn't work. Check this device is online, then show a new code.");
    $("again").hidden = false;
  }
};

/**
 * Whether this browser gives BitLogin's frame its storage in every world, with no prompt (BitBrowser 19f, 2026-12-16).
 * Said by the browser itself: a top-level page can't read it from the standard storage-access checks, which answer
 * only for the page that asks. A world then signs as the person with no press (docs/no-allow.md); elsewhere the browser
 * may first ask, once, through BitLogin's panel.
 */
const carriedToWorlds = () => window.nswp?.storageAccess === "granted-for-bitlogin";

/** The whole account from the phone, with no world: said plainly how it ended, and a way back. */
const finishAlone = async (account) => {
  $("step-code").hidden = true;
  $("scan-number-line").hidden = true;
  say("Signing in.");
  const whole = await worker.acceptAccount(account).catch(() => null);
  const ok = whole?.session === "kept" || whole?.session === "here" || whole?.session === "beside";
  const told = worker.headsetTell(ok).catch(() => undefined);
  if (!ok) {
    $("again").hidden = false;
    return say(
      whole?.session === "locked"
        ? "BitLogin in this browser is locked. Open it with its PIN, then press Show a new code and scan again."
        : "This browser couldn't use that sign-in, so nothing changed. Press Show a new code, and scan it with your phone again."
    );
  }
  $("title").textContent = "You're signed in";
  // BitBrowser's Settings line, before the page can close: who is signed in here now. Beside another, that one still is.
  if (whole.session !== "beside" && whole.everydayPublicKey) tellWho(whole.everydayPublicKey);
  say(
    whole.session === "beside"
      ? "Signed in. Your account is kept in this browser beside the one already signed in: switch to it from Accounts at bitlogin.network."
      : carriedToWorlds()
        ? "Signed in. Worlds that use BitLogin know you now."
        : "Signed in. Worlds that use BitLogin know you now. Your browser may ask you once to let BitLogin keep you signed in across them."
  );
  $("lead").textContent = "Press Done to go back.";
  $("back-button").textContent = "Done";
  $("back").hidden = false;
  $("back-button").focus();
  $("back-button").onclick = () => {
    void Promise.race([told, new Promise((r) => setTimeout(r, 3000))]).then(() => {
      window.close();
      // A page this browser won't close: back where the person came from, or, with nowhere to go back to, said.
      setTimeout(() => (history.length > 1 ? history.back() : say("Signed in. You can close this page.")), 300);
    });
  };
};

/** Where an account was just made and this device isn't signed in as it. */
const MADE_NEXT = "Go back to the world, press Sign In using Phone, and use the same phone.";

const look = async () => {
  let now;
  try {
    now = await worker.headsetPoll();
  } catch {
    now = { status: "ended" };
  }
  if (now.status === "found" && now.number !== undefined && scanned) {
    $("scan-number").textContent = showQrNumber(now.number);
    $("scan-number-line").hidden = false;
    say("");
  } else if (now.status === "found" && now.number !== undefined) {
    $("number").textContent = String(now.number);
    $("number-line").hidden = false;
  }
  if (now.status === "picked" && now.phone && !handedOver) {
    // The phone typed this page's number. The world's signer seals its guest's phrase to that phone, and this page
    // passes it on, sealed: it never reads it.
    handedOver = true;
    $("step-code").hidden = true;
    say("Sending your guest account to your phone.");
    const sealed = await found.sealGuest(now.phone).catch(() => null);
    const sent = sealed ? await worker.headsetSend(sealed).then(() => true, () => false) : false;
    if (!sent) {
      stop();
      say("The world didn't hand over its guest account, so nothing was sent. Close this page, and try again from the world.");
      return;
    }
    say("Finish on your phone: choose a login name, and save the password and the phrase it shows. Keep this page open until it says you are signed in.");
  }
  if (alone && now.status === "paired" && now.account) return finishAlone(now.account);
  if (now.status === "paired" && now.sealed) {
    $("step-code").hidden = true;
    $("scan-number-line").hidden = true;
    say("Signing in.");
    // To the world's own signer, by the hand-off, as Allow passes one. It checks the site and keeps the grant. A world
    // held back while this page is in front answers late: the page asks again, for about a minute, rather than drop
    // the grant (2026-12-07). Then the phone is told how it ended, so it says so rather than only "Sent.".
    let how = await found.tryPassOn(now.sealed).catch(() => "silent");
    const since = Date.now();
    while (how === "silent" && Date.now() - since < PASS_FOR_MS) {
      say("Waiting for the world to answer. If it is paused, go back to it for a moment; this page keeps trying.");
      // The world may have been held back, or its signer may hold another key now (made anew, or asked by another
      // BitLogin page since, such as a panel): it is looked for again first. The grant goes again only to the signer that
      // still holds the key it was sealed to; any other can't open it, and is sent nothing.
      const where = await found.findAgain().catch(() => "none");
      if (where === "new") how = "reloaded";
      else if (where === "same") how = await found.tryPassOn(now.sealed).catch(() => "silent");
    }
    const ok = how === "taken";
    const told = worker.headsetTell(ok).catch(() => undefined);
    if (!ok) {
      // Each way it can end says what to do, and one press starts again here: a new code for the phone, and the world's
      // signer looked for afresh, since the one found may be gone or have used its key.
      found = null;
      if (creating) {
        // Made already: a new code here would only make another. The way on is to sign in with the one there is.
        say(`Your account is made, but ${how === "refused" ? "the world couldn't use this sign-in" : how === "reloaded" ? "the world's BitLogin started over while you were signing in" : "the world didn't answer"}. ${MADE_NEXT}`);
        return;
      }
      $("again-button").textContent = "Show a new code";
      $("again").hidden = false;
      say(
        how === "refused"
          ? "The world couldn't use this sign-in, so nothing changed there. Press Show a new code, and scan it with your phone again."
          : how === "reloaded"
            ? "The world's BitLogin started over while you were signing in, so this sign-in can't reach it. Press Show a new code, and scan it with your phone again."
            : "The world didn't answer. It may be paused: go back to it for a moment, then come back here, press Show a new code, and scan it with your phone again."
      );
      return;
    }
    // BitLogin on this headset, as the whole account, where the phone sent it: its wallet and files here, and Allow in
    // BitLogin's window later, with nothing typed. Where it didn't (the phone's account was one handed to it), the
    // world is signed in all the same.
    const whole = now.account ? await worker.acceptAccount(now.account).catch(() => null) : null;
    if ((whole?.session === "kept" || whole?.session === "here") && whole.everydayPublicKey) tellWho(whole.everydayPublicKey);
    $("title").textContent = "You're signed in";
    // A grant this browser won't keep for the world (no storage for its frame): said plainly, so the next visit's
    // sign-in is no surprise (the orchestrator, 2026-12-11).
    const visitOnly = found.forVisit === true ? "Signed in for this visit. This browser won't keep it: you'll sign in again next time." : "";
    const wholeLine =
      whole?.session === "kept" || whole?.session === "here"
        ? "BitLogin on this device is signed in too."
        : whole?.session === "beside"
          ? "BitLogin on this device keeps your account beside the one already signed in here."
          : whole?.session === "locked"
            ? "BitLogin on this device is locked, so only the world was signed in."
            : "";
    say([creating ? "Signed in as your new account." : "", wholeLine, visitOnly].filter(Boolean).join(" "));
    showBack(told);
    return;
  }
  if (now.status === "ended" || now.status === "expired" || now.status === "paired") {
    $("step-code").hidden = true;
    $("scan-number-line").hidden = true;
    say(
      now.status === "expired"
        ? (creating ? (handedOver ? `This ran out of time. If your phone made the account: ${MADE_NEXT}` : "This ran out of time. Your guest account is as it was.") : "The code ran out. Nothing was signed in.")
        : now.failed
          ? creating
            ? `Your account is made, but your phone didn't sign it in here. ${MADE_NEXT}`
            : "Your phone couldn't finish it, so nothing was signed in here. Your phone says why. Press Show a new code to try again."
          : creating
            ? "The phone said no, or the number typed there wasn't this page's. Your guest account is as it was."
            : "The phone said no, so nothing was signed in."
    );
    // Made already: a new code here would only make another.
    $("again").hidden = creating && now.status === "ended" && now.failed === true;
    return;
  }
  polling = setTimeout(look, 700);
};

/**
 * BitBrowser's Settings line after a phone sign-in (browserTold.ts): the key at once, then its public name and picture
 * once relays answer, as the account page says them (BitBrowser, 2026-12-16), for the account just signed in. A page
 * closed first leaves the key alone, and the account page says the rest on its next visit.
 */
const tellWho = (publicKey) => {
  tellBrowser(publicKey);
  void (async () => {
    // Asked at once, while this page's worker is signed in as that account (the accept just made it so).
    const profile = await worker?.loadProfile().catch(() => null);
    if (!profile || !(profile.name || profile.picture)) return;
    tellBrowser(publicKey, { name: profile.name, picture: profile.picture });
  })();
};

$("scan-button").addEventListener("click", async () => {
  if ((!found && !alone) || !scanHere()) return;
  $("scan-button").disabled = true;
  const run = ++makeRun;
  say("Scanning. Hold your phone's code in view.");
  // The typed code in view while the scan is open, and offered first once nothing is read (SCAN_NUDGE_MS).
  $("scan-other-ways").open = true;
  const nudge = setTimeout(() => {
    if (run !== makeRun) return;
    $("scan-typed").className = "btn primary";
    say("Nothing read yet. Hold your phone's code in view, or press Show a code to type on your phone instead.");
  }, SCAN_NUDGE_MS);
  let text = null;
  let late = false;
  try {
    // A scan the browser never answers ends here, in words, with the press back (2026-12-16).
    text = await within(window.nswp.scanCode(), SCAN_WAIT_MS);
  } catch (err) {
    text = null;
    late = err instanceof TookTooLong;
  }
  clearTimeout(nudge);
  if (run !== makeRun) return;
  $("scan-button").disabled = false;
  // Nothing read: the typed code, in view beside the press (2026-12-16).
  if (late || typeof text !== "string" || !readQrText(text)) $("scan-other-ways").open = true;
  if (late) return say("The scan didn't answer. Press Scan your phone's code again, or show a code to type on your phone instead.");
  if (typeof text !== "string") return say("No code was read. Hold your phone's code in view, and press again.");
  if (!readQrText(text)) return say("That isn't a BitLogin code. On your phone, open bitlogin.network/pair: it shows the code to scan.");
  $("step-scan").hidden = true;
  say("Answering your phone.");
  try {
    // Answered within MAKE_CODE_MS, else said, with the scan back.
    await within(
      (async () => {
        worker ??= await createHeadlessSigner(relays);
        const accountKey = await worker.beginHandoff();
        if (alone) return worker.headsetBegin(location.origin, deviceLabel(navigator.userAgent), undefined, false, undefined, accountKey, text);
        // Settled just before the answer (184, 186): the world's signer's key now, and its application's set.
        const set = await within(found.worldSet(), MAKE_CODE_MS).catch(() => null);
        // One scan does both: the world's grant, and BitLogin on this headset as the whole account (W1).
        return worker.headsetBegin(found.site, deviceLabel(navigator.userAgent), found.recipient, false, set ?? undefined, accountKey, text, found.own);
      })(),
      MAKE_CODE_MS
    );
    if (run !== makeRun) return;
    scanned = true;
    say("Your phone shows a number in a moment.");
    look();
  } catch (err) {
    if (run !== makeRun) return;
    void worker?.headsetCancel().catch(() => undefined);
    $("step-scan").hidden = false;
    say(err instanceof TookTooLong ? "Answering your phone took too long. Check this device is online, then scan again." : "That didn't work. Check this device is online, then scan again.");
  }
});
$("scan-typed").addEventListener("click", () => {
  // A scan still open is let go: what it reads later, or its nudge, is not shown. Where the browser offers it
  // (BitBrowser 19l), its camera is closed too.
  if ($("scan-button").disabled && typeof window.nswp?.cancelScan === "function") {
    try {
      window.nswp.cancelScan();
    } catch {
      // The scan's own answer, or its timeout, still ends it.
    }
  }
  makeRun++;
  $("scan-button").disabled = false;
  typedInstead = true;
  $("step-scan").hidden = true;
  void begin();
});

$("again-button").addEventListener("click", () => {
  stop();
  void begin();
});
void begin();
