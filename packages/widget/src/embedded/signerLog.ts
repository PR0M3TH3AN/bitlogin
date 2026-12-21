/**
 * The signer frame's debug log (debug/bitlogin.ts): why a request was refused, for the person to read on BitLogin's
 * own page (/sites/). It stays in this browser. Nothing sends it, and the site that asked still hears only "refused".
 * It holds fixed words and whole numbers: no site, account, event kind or amount, and everything to do with money is
 * one word.
 */
import { DebugLog, readKept, describe, type Device } from "../debug/log.js";
import { bitlogin } from "../debug/bitlogin.js";
import { grantedStorageHandle } from "../storageAccess.js";
import type { SignerReply } from "./policy.js";

type Events = (typeof bitlogin)["events"];
type AskGroup = Events["ask"]["ask"][number];
export type RefusedWhy = Events["ask"]["why"][number];
export type AllowResult = Events["allow"]["result"][number];
export type EndedWhy = Events["ended"]["why"][number];
type Found = Events["found"]["who"][number];
/** How a question ended with no answer: its time ran out, another took its place, or the account went. */
export type Dropped = "time" | "replaced" | "gone";

const GROUPS: Readonly<Record<string, AskGroup>> = {
  state: "state", want: "want", wantMore: "want", wantFamily: "want", allow: "allow", sign: "sign",
  encrypt: "encrypt", decrypt: "decrypt", read: "read", pass: "pass", pair: "pair", pairCancel: "pair",
  propose: "change", look: "change", item: "change", follow: "change", guests: "change",
  "file-save": "file", "file-save-batch": "file", "file-pick": "file", drive: "file", driveHashes: "file", filesList: "file", fileOpen: "file", fileSave: "file",
  save: "world", find: "world", open: "world", score: "world", achieve: "world", bagAdd: "world",
  seal: "messages", unwrap: "messages", reach: "messages", messagesAuth: "messages",
  sessionsAuth: "sessions", sessionsSeal: "sessions", sessionsOpen: "sessions", backlog: "agents",
  wallet: "money", pay: "money", tip: "money", buy: "money", have: "money",
  walletState: "money", walletReceive: "money", walletClaim: "money", walletSend: "money", walletToken: "money", walletTake: "money"
};
export const askGroup = (t: string): AskGroup => (Object.hasOwn(GROUPS, t) ? GROUPS[t]! : "other");

/** Which way the worker failed, by the client's own words for it (workerClient.ts). The words are never kept. */
export function workerWhy(err: unknown): RefusedWhy {
  const words = err instanceof Error ? err.message : "";
  if (/^BitLogin's \w+ call timed out\.$/.test(words)) return "worker-timed-out";
  if (/^The BitLogin crypto worker (stopped|sent|was)/.test(words)) return "worker-stopped";
  return "worker-refused";
}

/** Only what can be told for certain: another headset is left as not known. */
export function deviceOf(agent: string): Device | null {
  if (/Quest 3S/i.test(agent)) return "quest-3s";
  if (/Quest|OculusBrowser|\bVR\b/i.test(agent)) return null;
  return /Mobi|Android|iPhone|iPad/i.test(agent) ? "phone" : "desktop";
}

/** Requests followed at once. A page that never lets one end can't grow this. */
const FOLLOWED = 64;
/** Kept at most this often: a page that asks in a loop can't make this browser write in one. */
const KEEP_EVERY_MS = 1000;

export type SignerLog = ReturnType<typeof createSignerLog>;

/** This browser's storage for this page, or none where it gives none (reading the name alone can throw). */
function ownStore(): Storage | undefined {
  try {
    return localStorage;
  } catch {
    return undefined;
  }
}

/**
 * Where the log is kept: BitLogin's own storage where the browser gave this frame a handle to it, since that is what
 * the Sites page reads; otherwise the frame's own, as before.
 */
async function bestStore(): Promise<Pick<Storage, "setItem"> | undefined> {
  try {
    return (await grantedStorageHandle())?.localStorage ?? ownStore();
  } catch {
    return ownStore();
  }
}

/** The signer frame's log, kept where the Sites page can read it. */
export function startSignerLog(): SignerLog {
  let store: Pick<Storage, "setItem"> | undefined;
  const ready = bestStore().then((found) => void (store = found));
  // Written at once where the storage is known already: a closing page may not wait for a promise.
  const log = createSignerLog({ setItem: (key, value) => (store ? store.setItem(key, value) : void ready.then(() => store?.setItem(key, value)).catch(() => {})) }, navigator.userAgent);
  window.addEventListener("pagehide", () => log.closing());
  return log;
}

export function createSignerLog(store: Pick<Storage, "setItem">, agent: string, clock: () => number = () => performance.now()) {
  const log = new DebugLog(bitlogin, { device: deviceOf(agent) }, clock);
  const open = new Map<string, { ask: AskGroup; at: number; since: number; why?: RefusedWhy; put?: boolean; shown?: boolean }>();
  let asked = 0;
  let keeping: ReturnType<typeof setTimeout> | null = null;
  let again = false;
  const keep = () => {
    if (keeping) return;
    log.keep(store);
    keeping = setTimeout(() => {
      keeping = null;
      if (again) keep();
      again = false;
    }, KEEP_EVERY_MS);
  };
  const keepSoon = () => (keeping ? void (again = true) : keep());
  const ms = (from: number) => clock() - from;

  return {
    worker(state: "ready" | "stopped", from: number) {
      log.add("worker", { state, ms: ms(from) });
      if (state === "stopped") keepSoon();
    },
    found(who: Found, from: number) {
      log.add("found", { who, ms: ms(from) });
    },
    allow(by: "window" | "vr" | "phone", result: AllowResult, from: number) {
      if (result === "ok" || result === "this-visit") asked = 0;
      log.add("allow", { by, result, ms: ms(from) });
      if (result !== "ok" && result !== "this-visit") keepSoon();
    },
    ended(why: EndedWhy) {
      log.add("ended", { why });
      keepSoon();
    },
    /** A request came in. "state" is asked over and over, and says nothing here: `found` does. */
    began(id: string, t: string) {
      if (t === "state") return;
      if (open.size >= FOLLOWED) open.delete(open.keys().next().value!);
      open.set(id, { ask: askGroup(t), at: clock(), since: asked++ });
    },
    /** Why the reply about to go out says no. */
    why(id: string, why: RefusedWhy) {
      const one = open.get(id);
      if (one) one.why = why;
    },
    /** BitLogin's page came to collect the question. */
    shown(id: string) {
      const one = open.get(id);
      if (!one?.put || one.shown) return;
      one.shown = true;
      log.add("question", { ask: one.ask, state: "shown", ms: ms(one.at), since: one.since });
    },
    /** The person's yes or no, before what became of it. */
    pressed(id: string, yes: boolean) {
      const one = open.get(id);
      if (!one) return;
      log.add("question", { ask: one.ask, state: yes ? "yes" : "no", ms: ms(one.at), since: one.since });
      if (!yes) open.delete(id);
      else one.put = false; // What follows is told as any answer is.
    },
    /** The question ended with nobody answering it. */
    dropped(id: string, how: Dropped) {
      const one = open.get(id);
      if (!one) return;
      open.delete(id);
      const rest = { ask: one.ask, ms: ms(one.at), since: one.since };
      if (how === "gone") log.add("ask", { ...rest, result: "refused", why: "account-changed" });
      else log.add("question", { ...rest, state: how === "replaced" ? "replaced" : one.shown ? "timed-out" : "never-shown" });
      keepSoon();
    },
    /** A reply on its way to the site. */
    said(reply: SignerReply) {
      const id = "id" in reply ? reply.id : undefined;
      const one = id === undefined ? undefined : open.get(id);
      if (!one || reply.t === "files-saving" || reply.t === "pairing") return;
      const rest = { ask: one.ask, ms: ms(one.at), since: one.since };
      if (reply.t === "asking") {
        one.put = true;
        log.add("ask", { ...rest, result: "put-to-person" });
        return log.add("question", { ...rest, state: "asked" });
      }
      open.delete(id!);
      if (reply.t === "confirm") return log.add("ask", { ...rest, result: "put-to-person" });
      const no = reply.t === "refused" || reply.t === "drive-error" || reply.t === "pairing-expired";
      log.add("ask", { ...rest, result: no ? "refused" : "answered", ...(no ? { why: one.why ?? (reply.t === "drive-error" && reply.code === "too-fast" ? "too-often" : "other") } : {}) });
      if (no) keepSoon();
    },
    /** The frame is closing: what came since the last write is kept now, since the wait would never end. */
    closing() {
      if (!again) return;
      again = false;
      log.keep(store);
    },
    text: () => log.text()
  };
}

/** What the last signer frame that refused something kept, in plain lines, or null. A day at most (debug/log.ts). */
export function loadSignerLog(store: Pick<Storage, "getItem"> = localStorage): { at: number; text: string } | null {
  const kept = readKept(bitlogin, store);
  return kept ? { at: kept.at, text: describe(kept.report, bitlogin, "before it was kept") } : null;
}

export function forgetSignerLog(store: Pick<Storage, "removeItem"> = localStorage): void {
  try {
    store.removeItem("bitpulse.debug." + bitlogin.app);
  } catch {
    /* no storage here */
  }
}
