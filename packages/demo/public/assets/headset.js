// Way 1 of signing in a headset from your phone (docs/pair-a-headset.md): BitLogin's own page, top-level in the
// headset's 2D browser, opened by a world from a press. The code, its QR and the number the phone asks are shown here
// only, never in the world, which can't draw over this page's address bar. It finds the world's signer through its
// opener, as the sign-in window does: the site is that signer's (the browser's word), and the phone seals the hand-off
// to that signer's one-time key. This page passes it on, sealed: it never holds the key.
import { deviceLabel, findEmbeddedSigner, pairUrl, renderQrSvg, VR_CHOICES, VR_WAY } from "../vendor/bitlogin/bitlogin-window.js";
import { createHeadlessSigner } from "../vendor/bitlogin/bitlogin-headless.js";

const $ = (id) => document.getElementById(id);
const say = (text) => {
  $("said").textContent = text;
  $("said").hidden = !text;
};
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
if (location.hash) history.replaceState(null, "", location.pathname + location.search);
let handedOver = false;

let worker = null;
let found = null;
let polling = null;
const stop = () => {
  if (polling) clearTimeout(polling);
  polling = null;
  void worker?.headsetCancel().catch(() => {});
};
window.addEventListener("pagehide", stop);

const begin = async () => {
  $("again").hidden = true;
  $("step-code").hidden = true;
  say("Finding the world you came from.");
  // Where the page has two signers (an application's client and a family site's beside it), the family site's: a
  // headset is signed in from a phone as a site of the family, never with an application's set.
  found ??= await findEmbeddedSigner({ prefer: "world" }).catch(() => null);
  if (!found) return say("This page finds the world that opened it. Open it from the world's \"Sign In using Phone\".");
  $("site").textContent = found.site;
  $("site-line").hidden = false;
  if (creating) {
    $("title").textContent = "Create an account from your phone";
    document.title = "BitLogin — create an account from your phone";
    $("site-what").textContent = "Securing your guest account at";
    $("number-words").textContent = "Type this number on your phone:";
    if (!found.guest) return say("There is no guest account here to secure. Go back to the world and press Sign In using Phone, or make an account at bitlogin.network on your phone first.");
  }
  handedOver = false;
  try {
    worker ??= await createHeadlessSigner(relays);
    const offer = await worker.headsetBegin(found.site, deviceLabel(navigator.userAgent), found.recipient, creating);
    const url = pairUrl(location.origin, offer.code);
    const svg = new DOMParser().parseFromString(renderQrSvg(url, "A QR code for your phone"), "image/svg+xml").documentElement;
    $("qr").replaceChildren(document.importNode(svg, true));
    $("code").textContent = offer.code;
    $("number-line").hidden = true;
    const minutes = Math.max(1, Math.round((offer.expires - Date.now() / 1000) / 60));
    $("lasts").textContent = `The code lasts ${minutes} minutes and works once.`;
    // VR way: the same two lines the phone asks about, read here while the code is up.
    if (vrOn && !creating) {
      $("vr-inside-line").textContent = `${VR_CHOICES.inside.label}: ${VR_CHOICES.inside.line}`;
      $("vr-out-line").textContent = `${VR_CHOICES.out.label}: ${VR_CHOICES.out.line}`;
      $("vr-lines").hidden = false;
    }
    $("step-code").hidden = false;
    say("");
    look();
  } catch {
    say(creating && !vrOn ? "Creating an account from your phone isn't offered yet. Nothing was changed." : "That didn't work. Check this headset is online, then show a new code.");
    $("again").hidden = creating && !vrOn;
  }
};

const look = async () => {
  let now;
  try {
    now = await worker.headsetPoll();
  } catch {
    now = { status: "ended" };
  }
  if (now.status === "found" && now.number !== undefined) {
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
  if (now.status === "paired" && now.sealed) {
    $("step-code").hidden = true;
    say("Signing in.");
    // To the world's own signer, by the hand-off, as Allow passes one. It checks the site and keeps the grant.
    const ok = await found.passOn(now.sealed).catch(() => false);
    if (!ok) {
      say("The world didn't take it. Close this page, and sign in again from the world.");
      return;
    }
    say(creating ? "Signed in as your new account. Go back to the world." : "Signed in. Go back to the world.");
    setTimeout(() => window.close(), 2000);
    return;
  }
  if (now.status === "ended" || now.status === "expired" || now.status === "paired") {
    $("step-code").hidden = true;
    say(now.status === "expired" ? (creating ? "This ran out of time. Your guest account is as it was." : "The code ran out. Nothing was signed in.") : creating ? "The phone said no, or the number typed there wasn't this page's. Your guest account is as it was." : "The phone said no, so nothing was signed in.");
    $("again").hidden = false;
    return;
  }
  polling = setTimeout(look, 700);
};

$("again-button").addEventListener("click", () => {
  stop();
  void begin();
});
void begin();
