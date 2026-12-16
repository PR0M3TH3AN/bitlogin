import { isLocalAddress } from "./embedded/permissions.js";

/**
 * BitLogin's own pages, at a local address while it is being built (at its published addresses the worker knows them
 * itself): their widget is not checked against the take-back record, which is pressed there, and they are not put in
 * the person's record of apps signed in to (docs/take-back.md TB11). The demo page too: served at BitLogin's own
 * address, as at its published addresses, where the worker already leaves its widget unchecked. Checked, "sign out
 * of every site" pressed on /sites/ signed BitLogin itself out under it (2026-12-09, one run in five of a test that
 * turns the lock on next).
 */
const OWN_PAGES = ["/connect/", "/sites/", "/pair/", "/signer/", "/headset/", "/device/", "/speed/", "/demo.html"];
export function isOwnBitLoginPage(): boolean {
  try {
    return isLocalAddress(location.origin) && OWN_PAGES.some((path) => location.pathname.startsWith(path));
  } catch {
    return false;
  }
}
