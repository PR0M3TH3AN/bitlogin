// Signing in a headset from this phone (docs/pair-a-headset.md). The headset shows a code (and a QR of this page with
// the code in its fragment, which reaches no server). This page finds the headset's offer by the code, sends it a
// number to show, and asks the person to tap the same: only then is "Sign in this headset?" put, and the yes sends
// the headset what Allow sends a site, sealed to the headset's one-time key, by BitLogin's worker. This page never
// holds a key. Everything an offer says is written as text, never as markup.
import { followReviewDetails, showPermissions } from "./approval.js";
import { showHeld, TOO_SOON_MS } from "./press-guard.js";
import { AGENTS_WORDS, FOLDER_SERVER_LINE, FOLDER_WORDS, mayCommentToAgents, accountPageOk, inHeadsetBrowser, MAKE_CODE_MS, renderQrSvg, TookTooLong, within, qrNumberChoices, showQrNumber, describePermissions, familyDomain, familyOf, headsetPagesFor, knownAppName, knownAppsIn, knownFamily, nameOfAddress, normalizeCode, numberChoices, readPairLink, recordAllowed, SIGN_LIMITS, VR_CHOICES, VR_LIMIT_LINE, VR_LISTED, VR_WAY, VR_WITH_SET, vrAllowedFor } from "../vendor/bitlogin/bitlogin-window.js";
import { createHeadlessSigner } from "../vendor/bitlogin/bitlogin-headless.js";
import { readCachedSession } from "../vendor/bitlogin/bitlogin-session.js";

if (inHeadsetBrowser(navigator.userAgent)) document.documentElement.classList.add("headset");
const $ = (id) => document.getElementById(id);
followReviewDetails(document);
const STEPS = ["step-out", "step-holding", "step-code", "step-qr", "step-number", "step-type", "step-create", "step-secure", "step-ask"];
/** Every button in these is held for its first moments, and shows it (press-guard.js). */
const HELD_STEPS = new Set(["step-holding", "step-number", "step-type", "step-create", "step-ask"]);
/** The press guard, as on Allow: a button shown less than this long ago does nothing (a tap meant for what was there). */
let shownAt = 0;
const show = (step) => {
  for (const id of STEPS) $(id).hidden = id !== step;
  shownAt = performance.now();
  if (HELD_STEPS.has(step)) showHeld(shownAt, ...$(step).querySelectorAll("button.btn"));
};
const shownLongEnough = () => performance.now() - shownAt >= TOO_SOON_MS;
const say = (text) => {
  $("said").textContent = text;
  $("said").hidden = !text;
};
/** It is over, for good or not: only "Start again" is left. */
const end = (text) => {
  show(null);
  say(text);
  $("again").hidden = false;
};

/** Relays other than BitLogin's own list, where the page names them. The live page names none. */
const relayList = (value) => (value || "").split(",").map((url) => url.trim()).filter(Boolean);
const relays = {
  vaultRelays: relayList(document.documentElement.dataset.vaultRelays),
  discoveryRelays: relayList(document.documentElement.dataset.discoveryRelays),
  // Way 2's switch, for tests: the worker takes it only where BitLogin runs at a local address.
  ...(document.documentElement.dataset.deviceKeys === "on" ? { deviceKeys: true } : {}),
  // VR way's switch, for tests, the same way.
  ...(document.documentElement.dataset.vrWay === "on" ? { vrWay: true } : {})
};
/** VR way: offered where its switch is on, for a family or a site BitLogin knows. Chosen here, never in a world. */
const vrOn = VR_WAY || document.documentElement.dataset.vrWay === "on";
let vrChoice = null;

// The code from the address, and then out of it: it is not left in the history, or shown to a screen reader again.
// With it, the address of BitLogin's headset page it came from, where that is one this page takes codes from.
const link = readPairLink(location.hash, location.origin);
const fromLink = link.code;
if (location.hash) history.replaceState(null, "", location.pathname + location.search);
/**
 * The address the person is asked to check (2026-12-10): the one the headset page is really at. A scanned code names
 * it; for a typed one, each of BitLogin's headset pages this page takes codes from (bitlogin.network or
 * login.bitportal.network).
 */
const pageNames = (fromLink ? [link.page] : headsetPagesFor(location.origin)).map((page) => new URL(page).host);
if (pageNames.join() !== location.host) {
  const names = pageNames.join(" or ");
  $("holding-ask").textContent = `Is the code on a page whose address bar says ${names}, on a device you are holding?`;
  $("type-where").textContent = `It is on the ${names} page on your other device, beside the code. You get one try.`;
}

let worker = null;
let offer = null;
let number = 0;
let shownCode = "";
let lockOn = false;

/** The code to look for, once the person says it is on BitLogin's own page on a headset they hold. */
let asked = fromLink;
let me = await readCachedSession().catch(() => null);
// Asked for every code, typed or scanned (Way 1): the danger is the world in front of them, so typing is no check.
// Signed out, a code may still be a headset's guest asking for an account ("Create an account using Phone"), where
// that is offered: what the code is for is known only once its headset is found.
let startOnQr = false;
// Signed out, a person new to BitLogin (BitBrowser's first page sends them here, 2026-12-16) is told where to start.
$("code-out").hidden = !!me;
// QR first (2026-12-16, the owner: "This QR login method should be the only method users see by default. Not the pair
// code."): signed in, the page opens on the QR, and the typed code is under "Other ways to sign in". A code that came
// in the address goes straight to its question. Signed out, the typed code stays in front: an account is made from it,
// and it is the only way that works there.
if (!me && !vrOn) show("step-out");
else if (fromLink) show("step-holding");
else if (me) startOnQr = true;
else {
  show("step-code");
  $("code").focus();
}

$("holding-yes").addEventListener("click", () => {
  if (!shownLongEnough()) return;
  void find(asked);
});
$("holding-no").addEventListener("click", () => {
  if (!shownLongEnough()) return;
  end("Then don't sign it in. Someone may be trying to get into your account.");
});
$("step-code").addEventListener("submit", (e) => {
  e.preventDefault();
  const code = normalizeCode($("code").value);
  if (!code) return say("A code is eight letters and digits, like K7QF-3MPX.");
  asked = code;
  say("");
  show("step-holding");
});

/** Every path ends in words (2026-12-16): one that ended with none says so, rather than leave the card as it was. */
const wordsLeft = () => {
  if (!$("said").textContent) end("That didn't work, and nothing was signed in. Start again.");
};

/** The worker, the lock, and this phone's account taken up: false where it couldn't be, and it has ended. */
const ready = async () => {
  worker ??= await createHeadlessSigner(relays);
  const lock = await worker.lockStatus().catch(() => null);
  lockOn = lock?.on === true;
  const restored = !me || lock?.locked ? null : await worker.restore().catch(() => null);
  if (me && (!restored || restored.pubkey !== me.pubkey)) {
    end(lock?.locked ? "BitLogin is locked on this phone. Open your account page, unlock it, then come back to this page." : "Sign in to BitLogin on this phone first, then come back to this page.");
    return false;
  }
  return true;
};

const find = async (code) => {
  show(null);
  say("Looking for the device.");
  try {
    shownCode = code;
    if (!(await ready())) return wordsLeft();
    const offers = await worker.pairFind(code);
    if (offers.length === 0) return end("No device is showing that code. Check it, or ask for a new one.");
    if (offers.length > 1) return end("Two devices are showing that code. Start again on the other device.");
    offer = offers[0];
    // Only a code from BitLogin's own headset page, which names the world's signer: one a world drew is never answered.
    if (!offer.to && !offer.account) return end("That code wasn't made by BitLogin's own page, so it can't be used. In the world, press Sign In using Phone, and use the code on the bitlogin.network page it opens.");
    // The whole account goes only to one of BitLogin's own pages (docs/phone-shows-the-code.md W2): any other address
    // ends it here, before the number. The asker hears no number and no answer.
    if (offer.account && !accountPageOk(location.origin, offer.page)) {
      await worker.pairEnd(offer.id).catch(() => {});
      return end("That code asks for your whole account for a page that isn't BitLogin's own, so nothing was sent. Only use a code shown on bitlogin.network.");
    }
    if (offer.create) {
      // An account is never written over or joined to another: with one signed in here, this isn't done here.
      if (me) return end("This phone is signed in to BitLogin. Making the device's account here would sign this phone in to that new account, so it isn't done while you are signed in. Sign out on this phone first, or use a private window. If the account signed in here is the one you want on the device, press Sign In using Phone on the device instead. Nothing was changed.");
      number = await worker.pairFound(offer.id);
      say("");
      $("title").textContent = "Create an account for a device";
      show("step-type");
      $("typed").focus();
      return;
    }
    // Not signed in on this phone (2026-12-07): signed in here, on this page, and on with the same code. It used to end
    // here, with the code already gone from the address, to be found and typed again within its five minutes.
    if (!me) return signInHere();
    await showNumbers();
  } catch {
    end("That didn't work, and nothing was signed in. Start again on the other device.");
  }
};

/** BitLogin's own sign-in, in this page, for a phone not signed in: then the number, for the headset already found. */
const signInHere = async () => {
  await customElements.whenDefined("bitlogin-auth");
  const widget = document.createElement("bitlogin-auth");
  if (relays.vaultRelays.length) widget.setAttribute("vault-relays", relays.vaultRelays.join(","));
  if (relays.discoveryRelays.length) widget.setAttribute("discovery-relays", relays.discoveryRelays.join(","));
  widget.addEventListener("bitlogin-login", async () => {
    me = await readCachedSession().catch(() => null);
    const restored = await worker.restore().catch(() => null);
    widget.remove();
    if (!me || !restored || restored.pubkey !== me.pubkey) return end("You are signed in, but this page couldn't take it up. Start again on the other device.");
    try {
      await showNumbers();
    } catch {
      end("That didn't work, and nothing was signed in. Start again on the other device.");
    }
  });
  $("widget-slot").replaceChildren(widget);
  say("Sign in to BitLogin on this phone. The other device waits, with the same code.");
  show("step-secure");
};

// The phone shows the code (docs/phone-shows-the-code.md Q1, Q3, Q4): a QR of this phone's throwaway key and a secret,
// for BitLogin's own page on the headset to scan. The device that answers it is found as a typed code's is, and goes on
// the same way, with a four-digit number. Signed in only: an account is made from a typed code.
let qrRun = 0;
$("show-qr").addEventListener("click", () => {
  if (!me) return show("step-out");
  void showQr();
});
$("qr-type").addEventListener("click", () => {
  // The QR stops being watched here; typing a code begins a pairing anew in the worker, and the QR is answered no more.
  qrRun++;
  show("step-code");
  $("code").focus();
});
// Shown only while this page is in front (Q1): a phone left on a table shows nothing.
document.addEventListener("visibilitychange", () => {
  $("qr-box").hidden = document.hidden;
});
const showQr = async () => {
  const run = ++qrRun;
  show(null);
  say("Making a code.");
  try {
    // Start to finish within MAKE_CODE_MS, else said, with Start again (2026-12-16).
    const shown = await within(
      (async () => ((await ready()) ? worker.pairQrShow() : null))(),
      MAKE_CODE_MS
    );
    if (run !== qrRun) return;
    if (!shown) return wordsLeft();
    if (shown.unreachable) return end("This phone can't reach the relays the other device listens on, so it couldn't hear the code. Check the phone's connection, then start again.");
    const { text, expires } = shown;
    const svg = new DOMParser().parseFromString(renderQrSvg(text, "A code for your other device to scan"), "image/svg+xml").documentElement;
    $("qr-box").replaceChildren(document.importNode(svg, true));
    $("qr-box").dataset.qr = text;
    $("qr-box").hidden = document.hidden;
    shownCode = "";
    say("");
    show("step-qr");
    while (run === qrRun) {
      $("qr-left").textContent = `It works for ${Math.max(0, Math.ceil((expires * 1000 - Date.now()) / 60_000))} more minutes.`;
      const heard = await worker.pairQrPoll();
      if (run !== qrRun) return;
      if (heard.status === "expired") return end("The code ran out, and nothing was signed in. Start again to show a new one.");
      if (heard.status === "two") return end("Two devices answered this code, so neither was signed in. Someone else may have seen it. Start again to show a new one.");
      if (heard.status === "found") {
        offer = heard.offers[0];
        $("qr-box").replaceChildren();
        // The whole account goes only to one of BitLogin's own pages (W2), before the number, as for a typed code.
        if (offer.account && !accountPageOk(location.origin, offer.page)) {
          await worker.pairEnd(offer.id).catch(() => {});
          return end("That device asks for your whole account for a page that isn't BitLogin's own, so nothing was sent.");
        }
        return await showNumbers();
      }
      await new Promise((done) => setTimeout(done, 700));
    }
  } catch (err) {
    if (run !== qrRun) return;
    if (err instanceof TookTooLong) {
      return end("Making the code took too long, and nothing was signed in. Check the phone's connection, then start again.");
    }
    end("That didn't work, and nothing was signed in. Start again.");
  }
};

/** The headset is told a number, and the person is asked which number it shows. */
const showNumbers = async () => {
  void lookForAgents();
  number = await worker.pairFound(offer.id);
  say("");
  // From a QR, four digits (Q4), on the page that scanned it; from a typed code, two, beside the code.
  $("number-where").textContent = offer.qr ? `On BitLogin's page on the device (${offer.device}).` : "It shows it beside the code.";
  $("numbers").replaceChildren(
    ...(offer.qr ? qrNumberChoices(number) : numberChoices(number)).map((n) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn secondary pair-number";
      button.textContent = offer.qr ? showQrNumber(n) : String(n);
      button.addEventListener("click", () => {
        if (shownLongEnough()) void tapped(n);
      });
      return button;
    })
  );
  show("step-number");
};

const tapped = async (n) => {
  if (n !== number) {
    // A wrong tap ends it on both sides: the headset drops its one-time key and says so.
    show(null);
    await worker.pairEnd(offer.id).catch(() => {});
    return end("That isn't the number the device shows, so nothing was signed in. If you are holding the device, start again there.");
  }
  ask();
};

// "Create an account using Phone": the number is the headset's own, shown on its bitlogin.network page only, and typed
// here once. Right, and the headset's guest account comes to this phone's worker, sealed; no page reads it.
$("step-type").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!shownLongEnough()) return;
  const typed = Number($("typed").value.trim());
  if (!Number.isSafeInteger(typed) || typed < 10 || typed > 99) return say("The number is two digits, like 47.");
  show(null);
  say("Checking with the device.");
  try {
    await worker.pairPick(offer.id, typed);
  } catch {
    return end("That isn't the number the device shows, or the device didn't answer, so nothing was sent. If you are holding the device, start again there.");
  }
  say("");
  $("create-device").textContent = offer.device === "a device" ? "A device" : `A device (${offer.device})`;
  $("create-site").textContent = `at ${offer.site}`;
  show("step-create");
});
$("create-no").addEventListener("click", async () => {
  if (!shownLongEnough()) return;
  show(null);
  await worker.pairEnd(offer.id).catch(() => {});
  end("Nothing was made, and the device was told. Its guest account is as it was.");
});
$("create-yes").addEventListener("click", async () => {
  if (!shownLongEnough()) return;
  // The ordinary sign-up, on BitLogin's own page: a login name, a generated password, and the phrase shown and
  // checked. The worker makes it from the headset's guest, so the account keeps the key every world already knows.
  await customElements.whenDefined("bitlogin-auth");
  const widget = document.createElement("bitlogin-auth");
  if (relays.vaultRelays.length) widget.setAttribute("vault-relays", relays.vaultRelays.join(","));
  if (relays.discoveryRelays.length) widget.setAttribute("discovery-relays", relays.discoveryRelays.join(","));
  widget.addEventListener("bitlogin-login", async () => {
    me = await readCachedSession().catch(() => null);
    const restored = await worker.restore().catch(() => null);
    widget.remove();
    if (!me || !restored || restored.pubkey !== me.pubkey) return end("The account was made, but this page couldn't take it up. On the device, press Sign In using Phone, and use this phone.");
    // Then the headset is signed in as it, as any headset is: the site or its family, and how it uses BitLogin in VR.
    $("title").textContent = "Sign in the device";
    ask();
  });
  $("widget-slot").replaceChildren(widget);
  show("step-secure");
  widget.securePaired();
});

/** Whether a family's every site may be offered: the site's own, and one BitLogin knows, as the window offers it. */
let family = "";
const ask = async () => {
  agentsShown = folderShown = folderBitrelay = false;
  if (canOfferAgents()) {
    const asked = offer;
    show(null);
    say("One moment.");
    const look = lookForAgents();
    // Begun with the others, so the question waits for the slowest of them and not for one after another.
    const servers = offer.own === true ? within(worker.drive.servers(false, true), AGENTS_KNOWN_WAIT_MS).then(({ mine, sure }) => sure && mine.length === 0, () => false) : null;
    agentsShown = (await within(look, (await agentsLook?.known) ? AGENTS_KNOWN_WAIT_MS : AGENTS_WAIT_MS).catch(() => false)) === true;
    folderShown = offer.own === true && !!agentsLook && !(await within(agentsLook.folder(), AGENTS_WAIT_MS).catch(() => true));
    if (folderShown) folderBitrelay = (await servers) === true;
    if (offer !== asked) return;
    say("");
  }
  family = familyOf(offer.site);
  // Not with the lock on: then it is for the headset's visit only, and a family is never kept for a visit.
  const offerFamily = !!family && knownFamily(family) && !lockOn && !(offer.account && !offer.to);
  // The whole account, alone (BitLogin's own account page on another device) or beside a world's sign-in (one scan
  // does both, 2026-12-15): said before the press, with what it can do and how long it lasts (W3).
  const wholeOnly = !!offer.account && !offer.to;
  const what = offer.device === "a device" || offer.device === "a browser" ? "" : ` (${offer.device})`;
  $("ask-title").textContent = wholeOnly ? "Sign this device in to your whole BitLogin account?" : "Sign in this device?";
  $("ask-device").textContent = wholeOnly ? `A device${what}` : offer.device === "a device" ? "A device" : `A device (${offer.device})`;
  $("ask-site").textContent = wholeOnly ? `at ${new URL(offer.page).host}` : `at ${offer.site}`;
  $("ask-account").hidden = !offer.account;
  $("ask-account-what").textContent = wholeOnly
    ? "It can do everything you can do here: your wallet, files, and signing in to sites."
    : `BitLogin on this device (${new URL(offer.page ?? location.origin).host}) is signed in to your whole account too: your wallet, files, and signing in to sites.`;
  $("ask-only").textContent = "Only sign in a device you are holding.";
  $("ask-code").textContent = shownCode ? `Code ${shownCode}` : "";
  const known = nameOfAddress(offer.site);
  $("ask-lasts").textContent = [known ? `BitLogin knows this address: it is ${known}.` : "", lockOn ? "Your lock is on, so it stays signed in for this visit only." : ""].filter(Boolean).join(" ");
  // What the world's application asks for, where the offer carried it (2026-12-07): every item in words, before the one
  // Allow. Signing the headset in allows all of it, and nothing is left to allow in the headset.
  const app = offer.wants ?? null;
  $("ask-app").hidden = !app;
  if (app) {
    const words = describePermissions(app, offer.site);
    showPermissions($("ask-app"), words);
    $("ask-app-title").textContent = `What ${known || new URL(offer.site).host} can do without asking again`;
    // Its own name only where BitLogin has none for it, and said as its own word.
    $("ask-app-name").textContent = app.name && !known ? `It calls itself ${app.name}. Anyone can call themselves anything: go by the address.` : "";
    $("ask-app-name").hidden = !app.name || !!known;
    $("ask-app-local").hidden = !offer.local;
  }
  // Comments to their agents (embedded/agents.ts), for a world that can: in this one Allow, so nothing is left to ask
  // where no window can open.
  $("ask-agents").hidden = !agentsShown;
  $("ask-agents-line").textContent = AGENTS_WORDS.line;
  $("ask-agents-small").textContent = AGENTS_WORDS.small;
  // And a folder of its own in their files (embedded/ownFolder.ts), where the world asks for one.
  $("ask-folder").hidden = !folderShown;
  $("ask-folder-line").textContent = FOLDER_WORDS.line;
  $("ask-folder-small").textContent = FOLDER_WORDS.small;
  $("ask-folder-server").textContent = FOLDER_SERVER_LINE;
  $("ask-folder-server").hidden = !folderBitrelay;
  $("ask-family").hidden = !offerFamily;
  if (offerFamily) $("ask-family").textContent = `Stay signed in at every ${familyDomain(family)} site`;
  $("ask-site-only").textContent = offerFamily ? "Just this site" : "Sign in";
  // VR way: two presses of equal weight, no default. Sign-in waits until one is pressed.
  // Beside an application's set only where a family can be chosen: the set and VR way are two grants, at two names.
  const offerVr = vrOn && !!offer.to && (!app || offerFamily) && vrAllowedFor(offer.site, family && knownFamily(family) ? family : undefined);
  vrChoice = offerVr ? null : "out";
  $("ask-vr").hidden = !offerVr;
  if (offerVr) {
    $("vr-where").textContent = offerFamily ? `For every ${familyDomain(family)} world, on this device.` : `For ${known || new URL(offer.site).host}, on this device.`;
    $("vr-inside").textContent = VR_CHOICES.inside.label;
    $("vr-out").textContent = VR_CHOICES.out.label;
    // Short, so that the application's list and this are read: what a choice means is said once it is pressed, and nothing
    // is given before the sign-in button below.
    $("vr-line").textContent = "Press one to read what it means. You sign in with the button below.";
    for (const id of ["vr-inside", "vr-out"]) $(id).setAttribute("aria-pressed", "false");
  }
  $("vr-apps").hidden = true;
  $("vr-adds").hidden = $("vr-limits").hidden = true;
  $("ask-family").disabled = $("ask-site-only").disabled = offerVr;
  // Why they can't be pressed yet, beside them.
  $("ask-first").hidden = !offerVr;
  $("ask-first").textContent = "To sign in, first choose how to use BitLogin in VR, above.";
  show("step-ask");
};

/** The worker's own words where this phone's account was itself handed over (cryptoWorker.ts, pairAnswer). */
const NEEDS_PASSWORD = "Sign in to BitLogin on this phone with your password first.";
/** How long the device is given to be told that this phone gave up, before this page says so. */
const TELL_END_MS = 8_000;

/** Not beside the whole account alone, which signs in no world. */
const canOfferAgents = () => !!offer?.to && !lockOn && mayCommentToAgents(offer.site);
/** Whether the line was shown before the press: only then is it given with it. */
let agentsShown = false;
let folderShown = false;
/** Their list of file servers was read and is empty: the line says BitRelay goes on it with this Allow. */
let folderBitrelay = false;
/** The sign-in waits this long to learn whether the line means anything to them, then goes on without it. */
const AGENTS_WAIT_MS = 1000;
/** Longer where this phone knows from before that it does: on a slow connection the line would be missing without a word. */
const AGENTS_KNOWN_WAIT_MS = 3000;
/** Whether they have a computer for agents, or said something on this before: to anyone else the line means nothing. */
let agentsLook = null;
const lookForAgents = () => {
  if (!me || !canOfferAgents()) return Promise.resolve(false);
  if (agentsLook?.id !== offer.id || agentsLook.of !== me.pubkey) {
    const { id, site } = offer;
    const means = (list) => list.computers === true || list.sites.some((s) => s.site === site && s.at > 0);
    const [kept, read] = [worker.siteYesList(true), worker.siteYesList()];
    let last = null;
    void read.then((list) => (last = list), () => {});
    // Allowed already, by the newest word there is by now: then nothing is asked again.
    const folder = async () => (last ?? (await kept)).files.some((f) => f.site === site && f.on);
    agentsLook = { id, of: me.pubkey, known: kept.then(means, () => false), found: read.then(means, () => false), folder };
  }
  return agentsLook.found;
};

const answer = async (asFamily) => {
  if (!shownLongEnough()) return;
  show(null);
  say("Signing the device in.");
  // Made on this phone a moment ago: whatever becomes of the device's sign-in, the account is there, and is said to be.
  // The way on is then to sign in with it, never to make another.
  const made = offer.create === true;
  const MADE = "Your account is made, and you can use it: sign in with what you just saved. ";
  const MADE_NEXT = "To sign the device in, press Sign In using Phone in the world there, and use this phone.";
  try {
    const inVr = vrChoice === "inside";
    let sent;
    try {
      sent = await worker.pairAnswer(offer.id, number, asFamily ? family : undefined, inVr);
    } catch (err) {
      // Nothing went out. The device is told this phone has given up, so it stops waiting, and why is said here.
      await within(worker.pairEnd(offer.id, true), TELL_END_MS).catch(() => {});
      return end(
        err?.message === NEEDS_PASSWORD
          ? `${NEEDS_PASSWORD} Nothing was signed in.`
          : made
            ? `${MADE}This phone couldn't sign the device in with it. ${MADE_NEXT}${inVr ? ` If that fails too, choose "${VR_CHOICES.out.label}".` : ""}`
            : `This phone couldn't make the sign-in, so nothing was sent and nothing was signed in. Start again on the other device.${inVr ? ` If this comes back, choose "${VR_CHOICES.out.label}".` : ""}`
      );
    }
    const { device, deviceKey, account } = sent;
    // Kept with the account, beside the sign-in and never in its way: said at the end only where it didn't work.
    const agents = agentsShown ? worker.siteYesSet(offer.site, true, "agents", false, AGENTS_WORDS.version).catch(() => ({ unsure: true })) : Promise.resolve({ ok: true });
    // After it, never beside it: both are in the one record, and each writes it whole.
    const folder = folderShown ? agents.then(() => worker.siteYesSet(offer.site, true, "files", folderBitrelay)).catch(() => ({ unsure: true })) : Promise.resolve({ ok: true });
    const agentsNote = async () => {
      const [kept, folderKept] = await Promise.all([agents, folder].map((one) => within(one, 12_000).catch(() => ({ unsure: true }))));
      const files = folderKept.ok ? "" : folderKept.servers === "unread" ? " The folder in your files wasn't allowed, because your list of servers couldn't be read. Try again under Sites you allowed, or choose a place yourself under Files first." : folderKept.unsure ? " Whether the folder in your files was kept isn't sure: look under Sites you allowed." : " The folder in your files wasn't kept: allow it under Sites you allowed.";
      if (kept.ok) return files;
      return files + (kept.unsure ? " Whether sending comments to your agents was kept isn't sure: look under Sites you allowed." : " Sending comments to your agents wasn't kept: allow it under Sites you allowed.");
    };
    // The whole account alone: nothing to record under Sites you allowed, which lists sites' grants. The device says
    // whether it took it.
    if (offer.account && !offer.to) {
      say("Sent. Waiting for the device to say it's signed in.");
      const signedIn = await worker.pairOutcome().catch(() => null);
      return end(
        signedIn === true
          ? "Signed in on that device, as your whole account. To sign it out, sign out on it."
          : signedIn === false
            ? "The device got it, but couldn't use it. Show a new code on it, and scan the new one."
            : "Sent, but the device hasn't said it's signed in. If it isn't, show a new code on it."
      );
    }
    // Beside a world's sign-in: where this phone's account isn't a whole one (one handed over to it), the world is
    // signed in and the headset's own BitLogin is not, said plainly below.
    const notWhole = offer.account && account === false ? " BitLogin on the device itself wasn't signed in: sign in to BitLogin on this phone with your password, then do this again for that." : "";
    const at = Math.floor(Date.now() / 1000);
    const remembered = !lockOn;
    // A headset signed in with the account's key stays, as any remembered site (2026-12-04); one with its own key
    // (Way 2) is held to that key's grant.
    const known = asFamily ? knownFamily(family) : knownAppName(offer.site) !== null;
    const until = !remembered ? at + SIGN_LIMITS.visitSec : deviceKey ? at + (known ? SIGN_LIMITS.grantSec : SIGN_LIMITS.unknownGrantSec) : SIGN_LIMITS.openUntil;
    recordAllowed({ site: asFamily ? family : offer.site, ...(asFamily ? { members: [offer.site] } : {}), pubkey: me.pubkey, at, until, remembered, device, ...(deviceKey ? { deviceKey } : {}), ...(inVr ? { vr: true } : {}), ...(offer.device !== "a device" ? { deviceLabel: offer.device } : {}), ...(offer.wants && !deviceKey ? { wants: offer.wants } : {}) });
    if (!offer.to) {
      end(`Sent. The device signs in at ${offer.site} in a moment. You can sign it out from Sites you allowed.`);
      return;
    }
    // Way 1: the headset says whether the world took it (2026-12-07). "Sent." alone meant published, not received.
    say("Sent. Waiting for the device to say it's signed in.");
    const signedIn = await worker.pairOutcome().catch(() => null);
    end(
      signedIn === true
        ? `Signed in on the device at ${offer.site}. You can sign it out from Sites you allowed.${notWhole}${await agentsNote()}`
        : signedIn === false
          ? made
            ? `${MADE}The world on the device didn't take the sign-in. ${MADE_NEXT}`
            : `The device got it, but the world there didn't take it. Press Show a new code on the device, and scan the new one.`
          : `${made ? MADE : ""}Sent, but the device hasn't said it's signed in. If the world there isn't signed in, press Sign In using Phone in it again.`
    );
  } catch {
    // Past this the sign-in has gone out: never said as if it hadn't.
    end(`${made ? MADE : ""}The sign-in was sent, but this phone couldn't follow how it ended. Look at the other device: it says whether it is signed in.`);
  }
};
$("ask-family").addEventListener("click", () => void answer(true));
$("ask-site-only").addEventListener("click", () => void answer(false));
$("ask-no").addEventListener("click", async () => {
  if (!shownLongEnough()) return;
  show(null);
  // With an account just made here, the device is told that, not that its guest is as it was.
  await worker.pairEnd(offer.id, offer.create === true).catch(() => {});
  end(offer.create ? "Your account is made, and you can use it: sign in with what you just saved. The device wasn't signed in, and was told." : "Nothing was signed in, and the device was told.");
});

// VR way's two presses: either is a choice, and either can be pressed again before signing in.
for (const [id, choice] of [["vr-inside", "inside"], ["vr-out", "out"]]) {
  $(id).addEventListener("click", () => {
    if (!shownLongEnough()) return;
    vrChoice = choice;
    $("vr-inside").setAttribute("aria-pressed", String(choice === "inside"));
    $("vr-out").setAttribute("aria-pressed", String(choice === "out"));
    // One thing to a line, so that it is read: what it adds, then what holds it.
    $("vr-line").textContent = choice === "inside" ? "Inside VR is convenient, but a world you're in could show you anything. It could also:" : `Stepping out is ${VR_CHOICES.out.line.charAt(0).toLowerCase()}${VR_CHOICES.out.line.slice(1)}`;
    $("vr-adds").hidden = $("vr-limits").hidden = choice !== "inside";
    $("vr-adds").replaceChildren(...VR_LISTED.map((what) => Object.assign(document.createElement("li"), { textContent: what })));
    $("vr-limits").textContent = VR_LIMIT_LINE;
    // An application in these worlds that has, or is later given, its own permissions has both: named, before the press.
    const apps = choice === "inside" ? knownAppsIn(family && knownFamily(family) ? family : undefined) : [];
    // Where this very press gives the application here its own list too, that is said of it, and the others beside it.
    const here = choice === "inside" && offer.wants ? nameOfAddress(offer.site) || new URL(offer.site).host : "";
    const others = apps.filter((name) => name !== here);
    $("vr-apps").textContent = here ? VR_WITH_SET.phone(here, others) : others.length ? VR_WITH_SET.pairing(others) : "";
    $("vr-apps").hidden = !$("vr-apps").textContent;
    $("ask-family").disabled = false;
    // Inside VR is for a family, or a site BitLogin knows: for any other site alone it can't be. Nor beside an
    // application's set: one address keeps one grant.
    const familyOnly = choice === "inside" && (knownAppName(offer.site) === null || !!offer.wants);
    $("ask-site-only").disabled = familyOnly;
    $("ask-first").hidden = !familyOnly || $("ask-family").hidden;
    $("ask-first").textContent = familyOnly && family ? "“Just this site” isn't possible with BitLogin inside VR." : "";
  });
}

// Signed in, with no code in the address: the QR, at once (started here, once everything above is defined).
if (startOnQr) void showQr();
