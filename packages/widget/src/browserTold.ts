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
