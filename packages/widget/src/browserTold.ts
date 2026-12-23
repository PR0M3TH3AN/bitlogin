/**
 * Who is signed in, said to BitBrowser for its Settings › BitLogin line (2026-12-16; BitBrowser, chromium 0034). The
 * owner signed in on 19f, pressed Done, and Settings showed no one: the browser can't see BitLogin's state, so it read
 * as a failure.
 *
 * `nswp.signedIn` exists only in a top-level page at https://bitlogin.network (the browser's rule), and only from
 * chromium 0034: it is looked for, never assumed. What goes is the npub, a display name and the profile's picture
 * (the owner, 2026-12-16: his Nostr picture in the address bar), all public; never a key. The picture only as an https
 * address with no credentials in it (profile.ts `cleanPicture`); anything else is left out.
 * The browser keeps it for display only, and its "Forget answers" clears it.
 */
import { encodeNpub } from "@bitlogin/core/nostr";
import { isSignInAddress } from "./embedded/permissions.js";
import { cleanPicture } from "./embedded/profile.js";

type Who = { npub: string; name?: string; picture?: string };
type SignedIn = (who: Who | null) => Promise<unknown>;

/** The browser's name limit: longer is cut there too. */
const NAME_MOST = 64;

/** The browser's call, where this page has it: a top-level page at one of BitLogin's own addresses. */
function browserCall(): SignedIn | null {
  try {
    if (typeof window === "undefined" || window.top !== window || !isSignInAddress(location.origin)) return null;
    const nswp = (window as { nswp?: { signedIn?: unknown } }).nswp;
    return typeof nswp?.signedIn === "function" ? (nswp.signedIn as SignedIn).bind(nswp) : null;
  } catch {
    return null;
  }
}

/**
 * Tell the browser who is signed in here (a public key, as hex), or that no one is (null). Fire and forget: the line is
 * display only, so nothing waits on it and nothing fails with it.
 */
export function tellBrowser(publicKey: string | null, profile: { name?: string; picture?: string } = {}): void {
  const call = browserCall();
  if (!call) return;
  let who: Who | null = null;
  if (publicKey !== null) {
    if (!/^[0-9a-f]{64}$/u.test(publicKey)) return;
    const shown = (profile.name ?? "").trim().slice(0, NAME_MOST);
    const picture = cleanPicture(profile.picture);
    who = { npub: encodeNpub(publicKey), ...(shown ? { name: shown } : {}), ...(picture ? { picture } : {}) };
  }
  try {
    void Promise.resolve(call(who)).catch(() => undefined);
  } catch {
    /* a browser that throws is told nothing */
  }
}

/**
 * The page's title while a code or number for the person's phone is on screen, agreed word for word with BitBrowser
 * (2026-12-23). It opens its window to the room, through which a phone can be seen, by this title alone: it used to open
 * on every /connect/ page, the wallet's too. Nothing secret is in it, and another browser only shows it on the tab.
 */
export const CODE_TITLE = "Code for your phone \u00b7 BitLogin";
let titleBefore: string | null = null;

/** A code for the phone is on screen, or gone. Only a top-level page at BitLogin's own addresses: never a site's title. */
export function codeOnScreen(shown: boolean): void {
  try {
    if (window.top !== window || !isSignInAddress(location.origin)) return;
    if (shown) {
      if (document.title === CODE_TITLE) return;
      titleBefore = document.title;
      document.title = CODE_TITLE;
    } else if (titleBefore !== null) {
      // A title the page gave itself meanwhile stays.
      if (document.title === CODE_TITLE) document.title = titleBefore;
      titleBefore = null;
    }
  } catch {
    /* no page here */
  }
}
