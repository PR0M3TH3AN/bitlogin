/**
 * A passkey at login.bitportal.network, through BitLogin's own window, where the browser can't use bitlogin.network's
 * passkeys from another address (docs/one-site-login.md, "Firefox: the passkey window"; decision 3).
 *
 * A passkey is used by BitLogin only for its PRF output, under a salt of BitLogin's own. So the window at
 * bitlogin.network runs just the prompt and hands that back (passkeyWindowAnswer.ts). The page names only which of
 * four it wants; the window builds the options itself, so no page can ask it for any other secret.
 *
 * This half runs in the page that asks. It opens the window inside the press, before anything is awaited, as a
 * browser opens a window only there.
 */
import { MOVE_FROM, MOVE_TO } from "./worker/move.js";
import { isLocalAddress } from "./embedded/permissions.js";

export const PASSKEY_KIND = "bitlogin-passkey";
export const PASSKEY_ASKS = ["sign-in", "sign-up", "lock-open", "lock-add"] as const;
export type PasskeyAsk = (typeof PASSKEY_ASKS)[number];
export interface PasskeyAnswer {
  /** The PRF output, base64url: 32 bytes. */
  prf: string;
  /** For `lock-add`: the new lock passkey's id, base64url. */
  credentialId?: string;
}

/** A PRF output as it may come back: exactly 32 bytes, base64url. */
export const PRF_TEXT = /^[A-Za-z0-9_-]{43}$/u;
/** A credential id as it may come back or be asked with: base64url, of a sane length. */
export const CREDENTIAL_ID_TEXT = /^[A-Za-z0-9_-]{16,1400}$/u;

/**
 * Where a page at `here` asks for a passkey: bitlogin.network for login.bitportal.network; for a local copy, the other
 * local address its page names (`data-passkey-window`, for the tests); nowhere else.
 */
export function passkeyWindowAt(here: string, named?: string): string {
  if (here === MOVE_TO) return MOVE_FROM;
  if (named && isLocalAddress(here) && isLocalAddress(named) && named !== here) {
    try {
      return new URL(named).origin;
    } catch {
      return "";
    }
  }
  return "";
}

/** Whether the browser said it can use another address's passkeys (WebAuthn's `relatedOrigins` capability). */
export function relatedOriginsSaid(capabilities: unknown): boolean {
  return !!capabilities && typeof capabilities === "object" && (capabilities as { relatedOrigins?: unknown }).relatedOrigins === true;
}

const pageOrigin = (): string => (typeof location === "undefined" ? "" : location.origin);
const namedWindow = (): string | undefined => (typeof document === "undefined" ? undefined : document.documentElement?.dataset?.passkeyWindow || undefined);

/** Where this page's passkeys go through a window, or "" where they never do. */
export const passkeyWindowAddress = (): string => passkeyWindowAt(pageOrigin(), namedWindow());

/** What the browser said, once asked: null until it has. */
let related: boolean | null = null;
async function learnRelatedOrigins(): Promise<void> {
  try {
    const ask = (globalThis as { PublicKeyCredential?: { getClientCapabilities?: () => Promise<unknown> } }).PublicKeyCredential?.getClientCapabilities;
    // No way to ask: the window (the orchestrator, 2026-12-09: a window that works over a prompt that fails).
    related = typeof ask === "function" ? relatedOriginsSaid(await ask.call((globalThis as { PublicKeyCredential?: unknown }).PublicKeyCredential)) : false;
  } catch {
    related = false;
  }
}
// Asked as the page loads, so the answer is there at the press: the window must open inside it.
if (passkeyWindowAddress() && !namedWindow()) void learnRelatedOrigins();

/**
 * Whether a passkey here goes through the window: at login.bitportal.network unless the browser said it can use
 * bitlogin.network's passkeys from here (not yet said: the window), and a local copy told to. Never at
 * bitlogin.network itself.
 */
export function usePasskeyWindow(): boolean {
  if (!passkeyWindowAddress()) return false;
  if (namedWindow()) return true;
  return related !== true;
}

/** The answer a window gave, as it may be taken: null for anything else. */
export function readPasskeyAnswer(data: unknown): PasskeyAnswer | null {
  if (!data || typeof data !== "object") return null;
  const d = data as { prf?: unknown; credentialId?: unknown };
  if (typeof d.prf !== "string" || !PRF_TEXT.test(d.prf)) return null;
  if (d.credentialId !== undefined && (typeof d.credentialId !== "string" || !CREDENTIAL_ID_TEXT.test(d.credentialId))) return null;
  return { prf: d.prf, ...(typeof d.credentialId === "string" ? { credentialId: d.credentialId } : {}) };
}

/**
 * Ask BitLogin's window for one passkey use. Call it inside the press, before anything is awaited: it opens the window
 * at once. Resolves the answer, or null where the window was closed first; rejects where the passkey didn't work, an
 * Error named "NotAllowedError" where the person cancelled.
 */
export function askPasskeyWindow(ask: PasskeyAsk, credentialId?: string): Promise<PasskeyAnswer | null> {
  const at = passkeyWindowAddress();
  if (credentialId !== undefined && !CREDENTIAL_ID_TEXT.test(credentialId)) return Promise.reject(new Error("That isn't a passkey this lock knows."));
  const win = at ? window.open(`${at}/connect/#passkey`, "bitlogin-passkey", "popup,width=460,height=560") : null;
  if (!win) return Promise.reject(new Error("BitLogin's passkey window didn't open. Allow pop-ups for this page, or use your password or PIN."));
  return new Promise((resolve, reject) => {
    let asked = false;
    const end = () => {
      removeEventListener("message", heard);
      clearInterval(watch);
    };
    const heard = (e: MessageEvent) => {
      // Only the window opened here, from BitLogin's own address.
      if (e.source !== win || e.origin !== at || !e.data || typeof e.data !== "object" || (e.data as { bitlogin?: unknown }).bitlogin !== PASSKEY_KIND) return;
      const d = e.data as { t?: unknown; why?: unknown; name?: unknown };
      if (d.t === "ready") {
        if (asked) return;
        asked = true;
        win.postMessage({ bitlogin: PASSKEY_KIND, t: "ask", ask, ...(credentialId ? { id: credentialId } : {}) }, at);
        return;
      }
      if (d.t === "done") {
        const answer = readPasskeyAnswer(e.data);
        end();
        if (answer) resolve(answer);
        else reject(new Error("BitLogin's window answered with something that isn't a passkey's."));
        return;
      }
      if (d.t === "failed" || d.t === "refused") {
        end();
        const err = new Error(typeof d.why === "string" && d.why ? d.why.slice(0, 200) : "The passkey didn't work.");
        if (d.name === "NotAllowedError") err.name = "NotAllowedError";
        reject(err);
      }
    };
    // Closed before it answered: nothing came, and nothing is done.
    const watch = setInterval(() => {
      if (!win.closed) return;
      end();
      resolve(null);
    }, 300);
    addEventListener("message", heard);
  });
}
