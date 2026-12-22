/**
 * Signing out during a payment (2026-12-21, the owner through the orchestrator): BitLogin finishes the payment, then
 * signs out. "Finishing your payment, then signing you out."
 *
 * A payment and a sign-out may be in different tabs, windows and frames of BitLogin, so what they share is a lock of
 * the browser's own, on the storage they share. Each page paying holds it beside the others (`shared`). A sign-out
 * takes it alone (`exclusive`): with no payment under way it has it at once; else it waits its turn, and while it waits
 * no new payment begins. A page that closes or crashes lets go of its hold by itself, so nothing waits for a page that
 * is gone.
 *
 * Browser data cleared, and a site taken back on another device, never come here: neither waits for anything.
 */
import { grantedStorageHandle } from "./storageAccess.js";

const GATE = "bitlogin:payment:v1";
/** The longest a sign-out waits for a payment, from its press. A mint that hasn't answered by then may never. */
export const SIGN_OUT_WAIT_MS = 90_000;
/** And then, for what a payment left to be finished to reach the account's relays. */
export const SIGN_OUT_SAVE_MS = 10_000;

/** The locks of the storage this page's worker is on: BitLogin's own, where the browser gave it to this frame. */
async function gateLocks(): Promise<LockManager | null> {
  const handle = await grantedStorageHandle().catch(() => null);
  return handle?.locks ?? (typeof navigator === "undefined" ? null : (navigator.locks ?? null));
}

/**
 * A payment is about to begin. Answers with the way to say it is over, or null where a sign-out is waiting or under
 * way: then nothing is paid. A browser without these locks pays as it did before them.
 */
export async function paymentBegins(): Promise<(() => void) | null> {
  const locks = await gateLocks();
  if (!locks) return () => {};
  return new Promise((answer) => {
    locks
      .request(GATE, { mode: "shared", ifAvailable: true }, (lock) => {
        if (!lock) return void answer(null);
        return new Promise<void>((over) => answer(() => over()));
      })
      .catch(() => answer(() => {}));
  });
}

/**
 * Whether a sign-out, or a switch of account, is waiting for payments to end. Asked by a page that still has its hold
 * from a payment just over: a new one begun under it would be cut through when the sign-out has waited long enough.
 */
export async function leavingWaits(): Promise<boolean> {
  const locks = await gateLocks();
  const now = await locks?.query?.().catch(() => null);
  return !!now?.pending?.some((lock) => lock.name === GATE && lock.mode === "exclusive");
}

/** Whether BitLogin is paying now, in any of its pages on this storage. Not known is "no": nothing waits on a guess. */
export async function paymentGoing(): Promise<boolean> {
  const locks = await gateLocks();
  const now = await locks?.query?.().catch(() => null);
  return !!now?.held?.some((lock) => lock.name === GATE && lock.mode === "shared");
}

/**
 * Sign out once no payment is under way: at once where there is none. Else `waiting` is told, so the person reads why;
 * and when the payments are over, or `waitMs` has passed, `save` sends what is left to finish to the account's relays.
 */
export async function afterPayments<T>(
  signOut: () => Promise<T>,
  options: { waiting?: () => void; save?: () => Promise<unknown>; waitMs?: number; saveMs?: number } = {}
): Promise<T> {
  const locks = await gateLocks();
  if (!locks) return signOut();
  /** Whether signing out was begun: from then on its own failure is the answer, and it is never begun twice. */
  let begun = false;
  const go = () => {
    begun = true;
    return signOut();
  };
  try {
    const now = await locks.request(GATE, { mode: "exclusive", ifAvailable: true }, async (lock) => (lock ? { done: await go() } : null));
    if (now) return now.done;
  } catch (err) {
    if (begun) throw err;
    return go();
  }
  options.waiting?.();
  const save = async () => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<void>((done) => (timer = setTimeout(done, options.saveMs ?? SIGN_OUT_SAVE_MS)));
    // What couldn't be sent stays sealed in this browser, and is sent at the next sign-in here.
    await Promise.race([Promise.resolve(options.save?.()).catch(() => undefined), late]);
    clearTimeout(timer);
  };
  const enough = new AbortController();
  const timer = setTimeout(() => enough.abort(), options.waitMs ?? SIGN_OUT_WAIT_MS);
  try {
    return await locks.request(GATE, { mode: "exclusive", signal: enough.signal }, async () => {
      clearTimeout(timer);
      await save();
      return go();
    });
  } catch (err) {
    if (begun) throw err;
    await save();
    return go();
  } finally {
    clearTimeout(timer);
  }
}
