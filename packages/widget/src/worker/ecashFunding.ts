/**
 * An invoice made to add sats, written down before it is shown (2026-12-21).
 *
 * A mint knows an invoice by an id of its own, and only that id asks for the sats once it is paid. People pay from
 * another app and come back later, so the id is sealed here first, and asked about at every opening until the mint has
 * settled it: the sats taken, or run out unpaid.
 *
 * In this browser only, under the account's own key and sealed to it, as what a payment is about to make is
 * (ecashBegun.ts).
 */
import type { NostrSigner } from "@bitlogin/core/account";
import type { KeyValueStore } from "@bitlogin/core/storage";
import { cleanMint } from "../ecash/nip60.js";
import { sameAccount } from "./ecashStore.js";
import { workerLock } from "./ecashLanes.js";

export interface EcashFunding {
  mint: string;
  /** The mint's own id for the invoice. */
  quote: string;
  amount: number;
  invoice: string;
  /** Seconds since 1970. */
  at: number;
  expiresAt?: number;
  /** Since when its mint hasn't answered about it. Not set once it has. */
  silent?: number;
  /** Whose it is, by public key: said by the worker with each one read, never written down. */
  of?: string;
}
export interface FundingChange {
  /** Whose wallet it is for: refused where another account is signed in by now. */
  of?: string;
  add?: EcashFunding;
  /** Settled, by the mint's id: let go. Nothing else ever lets one go. */
  done?: string[];
  /** Asked about, and whether the mint answered. */
  asked?: { quote: string; answered: boolean }[];
}

const KEY = "bitlogin:ecash-funding:v1:";
/** Far beyond what anybody leaves open: more are refused, and none is dropped for another. */
export const FUNDING_MOST = 200;

interface Kept {
  sealed: string;
  silent?: number;
}

function clean(input: unknown): EcashFunding | null {
  const f = input as Partial<Record<keyof EcashFunding, unknown>> | null;
  if (!f || typeof f !== "object") return null;
  const mint = cleanMint(f.mint);
  if (!mint || typeof f.quote !== "string" || !f.quote || f.quote.length > 200) return null;
  if (typeof f.amount !== "number" || !Number.isSafeInteger(f.amount) || f.amount <= 0) return null;
  if (typeof f.invoice !== "string" || f.invoice.length > 4000 || typeof f.at !== "number" || !Number.isFinite(f.at)) return null;
  const expiresAt = typeof f.expiresAt === "number" && Number.isFinite(f.expiresAt) && f.expiresAt > 0 ? f.expiresAt : undefined;
  return { mint, quote: f.quote, amount: f.amount, invoice: f.invoice, at: f.at, ...(expiresAt ? { expiresAt } : {}) };
}

/** Change what is held, and say what is held after it. Throws where a new one can't be written: then it isn't shown. */
export async function ecashFunding(deps: { signer: NostrSigner; store: KeyValueStore; now?: number }, change: unknown): Promise<EcashFunding[]> {
  const { signer, store } = deps;
  const me = signer.getPublicKey();
  const c = (change ?? {}) as { of?: unknown; add?: unknown; done?: unknown; asked?: unknown };
  sameAccount(signer, c.of);
  const run = async (): Promise<EcashFunding[]> => {
    const raw = await store.get(KEY + me);
    let kept: Kept[] = [];
    try {
      const read: unknown = raw ? JSON.parse(raw) : [];
      if (Array.isArray(read)) kept = (read as Kept[]).filter((one) => typeof one?.sealed === "string");
    } catch {
      kept = [];
    }
    let held = kept.map((one) => {
      let open: EcashFunding | null = null;
      try {
        open = clean(JSON.parse(signer.nip44Decrypt(me, one.sealed)));
      } catch {
        // Not readable now: left as it is.
      }
      return { one, open };
    });
    const done = new Set(Array.isArray(c.done) ? c.done : []);
    held = held.filter(({ open }) => !open || !done.has(open.quote));
    for (const ask of Array.isArray(c.asked) ? (c.asked as { quote?: unknown; answered?: unknown }[]) : []) {
      const found = held.find(({ open }) => open && open.quote === ask?.quote);
      if (!found) continue;
      if (ask.answered === true) delete found.one.silent;
      else found.one.silent ??= deps.now ?? Date.now() / 1000;
    }
    if (c.add !== undefined) {
      const open = clean(c.add);
      if (!open) throw new Error("That is not an invoice this wallet can write down.");
      if (held.length >= FUNDING_MOST) throw new Error("Too many invoices are still open.");
      held.push({ one: { sealed: signer.nip44Encrypt(me, JSON.stringify(open)) }, open });
    }
    if (c.add !== undefined || done.size || c.asked !== undefined) await store.set(KEY + me, JSON.stringify(held.map(({ one }) => one)));
    return held.flatMap(({ one, open }) => (open ? [{ ...open, ...(typeof one.silent === "number" ? { silent: one.silent } : {}), of: me }] : []));
  };
  const lock = workerLock();
  return lock ? lock(`bitlogin:ecash-funding:${me}`, run) : run();
}
