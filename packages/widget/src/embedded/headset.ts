/**
 * Whether this page is in a headset's browser (2026-12-10): BitBrowser, Wolvic, which it is built on, the Quest's own
 * browser, or Pico's. There BitLogin's window is read from about a metre away, by a laser pointer, and typed into on
 * the headset's keyboard (docs/sign-in-window.md SW21). By the browser's own word for itself, which only changes how
 * the page is laid out and which sign-in it opens at, never what anything may do.
 */
export function inHeadsetBrowser(userAgent: string): boolean {
  return /\b(?:BitBrowser|Wolvic|OculusBrowser|PicoBrowser)\//u.test(userAgent) || /\bQuest\b/u.test(userAgent);
}

/** A headset can fit the account and review side by side. Hosts may still constrain the window. */
export function approvalWindowFeatures(userAgent: string): string {
  return inHeadsetBrowser(userAgent) ? "popup,width=1140,height=760" : "popup,width=480,height=760";
}
