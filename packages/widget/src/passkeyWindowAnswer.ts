/**
 * BitLogin's passkey window, at bitlogin.network/connect/#passkey (docs/one-site-login.md, "Firefox: the passkey
 * window"): the other half of passkeyWindowAsk.ts.
 *
 * - It answers only the window that opened it (never a parent: the page is never framed, `frame-ancestors 'none'`),
 *   and only where that opener's address, as the browser stamps it, is BitLogin's other address exactly
 *   (`mayMoveTo`, as the move is gated). It says "ready" to that address only, so any other page that opens it hears
 *   nothing at all, and an ask from it gets no answer and no prompt.
 * - It is asked for one of four, by name. It builds the options itself, from BitLogin's own code: the asker names no
 *   salt, no rpId and no challenge, so it can ask for no secret but the account's and the lock's PRF output.
 * - It says who asked, and for what, before the prompt. The prompt starts at once; a button is shown only where the
 *   browser refuses a prompt without a press.
 * - One prompt, then it closes. Where the opener has gone meanwhile, nothing is posted.
 */
import { mayMoveTo, MOVE_FROM, MOVE_TO } from "./worker/move.js";
import { isLocalAddress } from "./embedded/permissions.js";
import { accountPasskeyPrf } from "./passkey.js";
import { lockDeviceMake, lockDevicePrf } from "./lockDevice.js";
import { bytesToBase64url } from "@bitlogin/core/crypto";
import { CREDENTIAL_ID_TEXT, PASSKEY_ASKS, PASSKEY_KIND, type PasskeyAnswer, type PasskeyAsk } from "./passkeyWindowAsk.js";

/** An ask as it may be taken: one of the four by name, and for `lock-open` the lock passkey's id. Null for anything else. */
export function readPasskeyAsk(data: unknown): { ask: PasskeyAsk; id?: string } | null {
  if (!data || typeof data !== "object") return null;
  const d = data as { ask?: unknown; id?: unknown };
  if (typeof d.ask !== "string" || !(PASSKEY_ASKS as readonly string[]).includes(d.ask)) return null;
  const ask = d.ask as PasskeyAsk;
  if (ask === "lock-open") return typeof d.id === "string" && CREDENTIAL_ID_TEXT.test(d.id) ? { ask, id: d.id } : null;
  return { ask };
}

/** Who asked, in words: BitPortal by its name and address; anywhere else (a local copy), its address. */
export function askerName(origin: string): string {
  if (origin === MOVE_TO) return "BitPortal (login.bitportal.network)";
  try {
    return new URL(origin).host;
  } catch {
    return "A page";
  }
}

/** The one line the window says before the prompt. */
export function passkeyAskLine(origin: string, ask: PasskeyAsk): string {
  const what: Record<PasskeyAsk, string> = {
    "sign-in": "to sign you in",
    "sign-up": "to make your BitLogin account with a new passkey",
    "lock-open": "to open your BitLogin lock",
    "lock-add": "to add this device's unlock to your BitLogin lock"
  };
  return `${askerName(origin)} is asking to use your BitLogin passkey ${what[ask]}.`;
}

/** The prompt for one ask, run here with BitLogin's own options. Null where the passkey gives no PRF output. Throws as the browser does. */
export async function runPasskeyAsk(ask: PasskeyAsk, id?: string): Promise<PasskeyAnswer | null> {
  if (ask === "sign-in" || ask === "sign-up") {
    const prf = await accountPasskeyPrf(ask === "sign-in" ? "get" : "create");
    if (!prf) return null;
    try {
      return { prf: bytesToBase64url(prf) };
    } finally {
      prf.fill(0);
    }
  }
  if (ask === "lock-open") {
    const prf = id ? await lockDevicePrf(id) : null;
    return prf ? { prf } : null;
  }
  const made = await lockDeviceMake();
  return made ? { prf: made.prfOutput, credentialId: made.credentialId } : null;
}

/** How long a refusal may take and still be the browser's, not the person's: no one cancels a prompt this fast. */
const REFUSED_AT_ONCE_MS = 400;

export interface PasskeyWindowView {
  /** Show a line of words. */
  say(text: string): void;
  /** Show the one button, and run `go` at its press. */
  needPress(go: () => void): void;
  /** Close the window. */
  close(): void;
}

/**
 * The one address a window at `own` answers: login.bitportal.network at bitlogin.network; at a local copy (the tests),
 * the other local address its page names (`data-passkey-asker`); nowhere else, "".
 */
export function passkeyAskerFor(own: string, named?: string): string {
  if (own === MOVE_FROM) return MOVE_TO;
  if (named && isLocalAddress(own) && isLocalAddress(named)) {
    try {
      const at = new URL(named).origin;
      return at !== own && mayMoveTo(own, at) ? at : "";
    } catch {
      return "";
    }
  }
  return "";
}

/** Serve the window: wait for its opener's one ask, and answer it. `w` is the window (for the tests). */
export function servePasskeyWindow(view: PasskeyWindowView, w: Window = window, run: typeof runPasskeyAsk = runPasskeyAsk): void {
  const opener = w.opener as Window | null;
  // Opened by a page, at the top: never a frame, and never anything but an opener's ask.
  if (!opener || w.parent !== w) {
    view.say("This window is opened by BitLogin at BitPortal, when you use your passkey there. There is nothing to do here on its own.");
    return;
  }
  const own = w.location.origin;
  const asker = passkeyAskerFor(own, w.document?.documentElement?.dataset?.passkeyAsker);
  if (!asker) {
    view.say("BitLogin's passkey window answers only BitLogin's own pages.");
    return;
  }
  let taken = false;
  /** Posted only to the opener that asked, only while it is there, and only to the address it asked from. */
  const post = (message: Record<string, unknown>, to: string): boolean => {
    if (w.opener !== opener || opener.closed) return false;
    opener.postMessage({ bitlogin: PASSKEY_KIND, ...message }, to);
    return true;
  };
  // Said until asked; the opener gone before it asked: nothing to do, and the window closes.
  const ready = setInterval(() => {
    if (!post({ t: "ready" }, asker)) {
      clearInterval(ready);
      view.close();
    }
  }, 300);
  const finish = () => {
    clearInterval(ready);
    setTimeout(() => view.close(), 600);
  };
  w.addEventListener("message", (e: MessageEvent) => {
    if (taken || e.source !== opener || !e.data || typeof e.data !== "object" || (e.data as { bitlogin?: unknown }).bitlogin !== PASSKEY_KIND || (e.data as { t?: unknown }).t !== "ask") return;
    // Any other address: no answer at all, and no prompt. It was never told the window is there.
    if (e.origin !== asker || !mayMoveTo(own, e.origin)) return;
    taken = true;
    clearInterval(ready);
    const to = e.origin;
    const asked = readPasskeyAsk(e.data);
    if (!asked) {
      post({ t: "failed", why: "That isn't something BitLogin's passkey window does." }, to);
      return finish();
    }
    view.say(passkeyAskLine(to, asked.ask));
    let pressOffered = false;
    const attempt = async () => {
      const started = Date.now();
      try {
        const answer = await run(asked.ask, asked.id);
        // The opener gone meanwhile: nothing is posted.
        if (answer) post({ t: "done", ...answer }, to);
        else post({ t: "failed", why: "This passkey or browser doesn't give what BitLogin needs. Use your password or PIN." }, to);
        view.say(answer ? "Done. This window closes." : "This passkey can't be used for that.");
        finish();
      } catch (err) {
        const name = err instanceof Error ? err.name : "";
        // Refused before anyone could have answered: the browser wants a press first. Offered once.
        if (name === "NotAllowedError" && !pressOffered && Date.now() - started < REFUSED_AT_ONCE_MS) {
          pressOffered = true;
          view.needPress(() => void attempt());
          return;
        }
        post({ t: "failed", name, why: name === "NotAllowedError" ? "The passkey prompt was cancelled or timed out." : err instanceof Error ? err.message : "The passkey didn't work." }, to);
        view.say("Nothing was used. This window closes.");
        finish();
      }
    };
    void attempt();
  });
  post({ t: "ready" }, asker);
}
