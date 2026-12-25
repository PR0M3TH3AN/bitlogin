/**
 * The person's own settings for paying (docs/paying.md): the most a site may
 * ask for at once with no receipt. Kept in this browser first, then on the
 * account's relays as one sealed record, so that it follows them to another
 * device. The newer of the two wins. With no relay answering, the browser's
 * copy stands, and a browser that has neither starts at the default.
 *
 * Runs in the crypto worker, with a full session.
 */
import type { NostrSigner } from "@bitlogin/core/account";
import { countAcknowledgements, verifyNostrEvent, type NostrEvent, type NostrFilter, type RelayPublishOutcome } from "@bitlogin/core/nostr";
import type { KeyValueStore } from "@bitlogin/core/storage";
import { cleanPayLimit, PAY_LIMIT, raisesPayLimit } from "../pay/lightning.js";
import { cleanCoordinate } from "../pay/listing.js";
import { cleanPaidPart, cleanPaidParts, cleanTriedPart, cleanTriedParts, type PaidPart, type TriedPart } from "../pay/paidPart.js";
import { cleanOrigin } from "../embedded/policy.js";

/**
 * A purchase begun and not finished (docs/paying.md PY11): kept before the first payment is made, so that an
 * order money has gone into is never lost, and never has a second order made beside it.
 */
export interface OpenOrder {
  listing: string;
  /** The selling service's own id for the order, and the key the quote was asked with. */
  order: string;
  key: string;
  /** The service it is at, by address. */
  service: string;
  /** What the listing was called, and the site that asked, where one did. */
  title: string;
  via: string;
  /** The client the quote was asked with, by key, for a listing that shares its price with one. It is part of what `key` names. */
  client: string;
  /** The parts the wallet says were paid, with their proofs: sent with every check, and never paid again. */
  paid?: PaidPart[];
  /** The parts a mint was about to be asked to pay, each written down before it was asked. */
  tried?: TriedPart[];
  at: number;
}
/** The most unfinished purchases kept. Past it, `fewEnough` says which goes. */
export const OPEN_ORDERS_MOST = 20;
const hasMoney = (order: OpenOrder): boolean => (order.paid?.length ?? 0) > 0 || (order.tried?.length ?? 0) > 0;
/**
 * No more than are kept. The oldest with nothing paid and nothing tried goes first; one with money in it only where all
 * of them have. `adding`: the one being kept now, about to be paid, which never goes for the others.
 */
function fewEnough(orders: OpenOrder[], adding?: OpenOrder): OpenOrder[] {
  const extra = orders.length - OPEN_ORDERS_MOST;
  if (extra <= 0) return orders;
  const first = orders.filter((o) => o !== adding).sort((a, b) => Number(hasMoney(a)) - Number(hasMoney(b)) || a.at - b.at);
  const going = new Set(first.slice(0, extra));
  return orders.filter((o) => !going.has(o));
}

function cleanOrder(input: unknown): OpenOrder | null {
  const o = input as Partial<Record<keyof OpenOrder, unknown>> | null;
  if (!o || typeof o !== "object") return null;
  const listing = cleanCoordinate(o.listing);
  if (!listing || typeof o.order !== "string" || !/^order_[A-Za-z0-9_-]{12,80}$/u.test(o.order) || typeof o.key !== "string" || !/^[A-Za-z0-9_-]{16,128}$/u.test(o.key)) return null;
  const service = cleanOrigin(o.service);
  if (!service) return null;
  const paid = cleanPaidParts(o.paid);
  const tried = cleanTriedParts(o.tried);
  return { listing, order: o.order, key: o.key, service, title: typeof o.title === "string" ? o.title.slice(0, 80) : "", via: cleanOrigin(o.via) || "", client: typeof o.client === "string" && /^[0-9a-f]{64}$/u.test(o.client) ? o.client : "", at: typeof o.at === "number" && Number.isFinite(o.at) ? o.at : 0, ...(paid.length ? { paid } : {}), ...(tried.length ? { tried } : {}) };
}
const cleanOrders = (input: unknown): OpenOrder[] => (Array.isArray(input) ? fewEnough(input.map(cleanOrder).filter((o): o is OpenOrder => !!o)) : []);

export interface PaySettingsRelays {
  queryQuorum(filter: NostrFilter, timeoutMs?: number): Promise<{ outcomes: { events: NostrEvent[] }[]; respondedCount: number }>;
  publishAll(event: NostrEvent, timeoutMs?: number): Promise<RelayPublishOutcome[]>;
  relayUrls: string[];
}

export const PAY_SETTINGS_KIND = 30078;
export const PAY_SETTINGS_D = "bitlogin-pay-settings";

export interface PaySettings {
  /** The most one payment with no receipt may be, in sats. 0: no limit. */
  limitSats: number;
  /** Purchases begun and not finished. */
  orders: OpenOrder[];
  /** Not on any relay yet: it is sent again the next time it is read. */
  unsaved: boolean;
}

interface Kept {
  limitSats: number;
  orders: OpenOrder[];
  at: number;
  saved: boolean;
}

const LOCAL = "bitlogin:pay-settings:v1:";
type Deps = { signer: NostrSigner; store: KeyValueStore; relays: PaySettingsRelays; now?: number };

async function readLocal({ signer, store }: Pick<Deps, "signer" | "store">): Promise<Kept | null> {
  const me = signer.getPublicKey();
  try {
    const sealed = await store.get(LOCAL + me);
    const kept = sealed ? (JSON.parse(signer.nip44Decrypt(me, sealed)) as { limitSats?: unknown; orders?: unknown; at?: unknown; saved?: unknown }) : null;
    return kept && typeof kept.at === "number" ? { limitSats: cleanPayLimit(kept.limitSats), orders: cleanOrders(kept.orders), at: kept.at, saved: kept.saved === true } : null;
  } catch {
    return null;
  }
}
const writeLocal = ({ signer, store }: Deps, kept: Kept): Promise<void> => store.set(LOCAL + signer.getPublicKey(), signer.nip44Encrypt(signer.getPublicKey(), JSON.stringify(kept)));

async function send(deps: Deps, kept: Kept): Promise<boolean> {
  const { signer, relays } = deps;
  const me = signer.getPublicKey();
  const record = signer.signEvent({ kind: PAY_SETTINGS_KIND, created_at: Math.floor(kept.at), tags: [["d", PAY_SETTINGS_D]], content: signer.nip44Encrypt(me, JSON.stringify({ v: 1, limitSats: kept.limitSats, orders: kept.orders, at: kept.at })) });
  return countAcknowledgements(await relays.publishAll(record, 5000).catch(() => [])) >= Math.min(2, relays.relayUrls.length);
}

/**
 * The newer settings, with every part this browser noted as paid, or as asked of a mint, that they don't have. An order
 * they no longer name is kept only where a part of it was: money may be in it, and a finished one is let go when it is
 * next looked at. Null where there is nothing to add.
 */
function withMoneyNotes(newer: Kept, unsent: Kept): Kept | null {
  let added = false;
  const orders = newer.orders.map((order) => {
    const mine = unsent.orders.find((o) => o.order === order.order);
    if (!mine) return order;
    const paid = cleanPaidParts([...(mine.paid ?? []), ...(order.paid ?? [])]);
    const tried = cleanTriedParts([...(mine.tried ?? []), ...(order.tried ?? [])]);
    if (paid.length === (order.paid ?? []).length && tried.length === (order.tried ?? []).length) return order;
    added = true;
    return { ...order, ...(paid.length ? { paid } : {}), ...(tried.length ? { tried } : {}) };
  });
  const lost = unsent.orders.filter((o) => hasMoney(o) && !newer.orders.some((n) => n.order === o.order));
  if (!added && lost.length === 0) return null;
  return { ...newer, orders: fewEnough([...lost, ...orders]) };
}

/**
 * What this browser holds for this account where none of it is unsent; null where some is, or may be: an entry that
 * can't be read, or doesn't say it was sent, isn't taken for nothing. Asks no relay, and looks at no other account's.
 */
export async function nothingUnsent(deps: Pick<Deps, "signer" | "store">): Promise<PaySettings | null> {
  const entry = await deps.store.get(LOCAL + deps.signer.getPublicKey()).catch(() => "unread");
  const local = entry ? await readLocal(deps) : null;
  return entry && !local?.saved ? null : { limitSats: local?.limitSats ?? PAY_LIMIT.default, orders: local?.orders ?? [], unsaved: false };
}

/**
 * At a sign-in: what this browser kept for this account and never got to its relays is sent now (a sign-out during a
 * payment, or with no connection). Each account's copy is under its own key and sealed to it, so no other account's is
 * ever read or sent. With nothing unsent, no relay is asked anything.
 */
export async function sendUnsent(deps: Deps): Promise<PaySettings> {
  return (await nothingUnsent(deps)) ?? loadPaySettings(deps);
}

/** Read the settings: the newer of what this browser holds and what relays hold. Never slower than a few seconds. */
export async function loadPaySettings(deps: Deps): Promise<PaySettings> {
  const { signer, relays } = deps;
  const me = signer.getPublicKey();
  let local = await readLocal(deps);
  const found = await relays.queryQuorum({ kinds: [PAY_SETTINGS_KIND], authors: [me], "#d": [PAY_SETTINGS_D], limit: 2 }, 3000).catch(() => null);
  if (found && found.respondedCount > 0) {
    const newest = found.outcomes
      .flatMap((o) => o.events)
      .filter((event) => event.kind === PAY_SETTINGS_KIND && event.pubkey === me && event.tags.some((tag) => tag[0] === "d" && tag[1] === PAY_SETTINGS_D) && verifyNostrEvent(event))
      .sort((a, b) => b.created_at - a.created_at)[0];
    let theirs: Kept | null = null;
    try {
      const body = newest ? (JSON.parse(signer.nip44Decrypt(me, newest.content)) as { limitSats?: unknown; orders?: unknown; at?: unknown }) : null;
      if (body) theirs = { limitSats: cleanPayLimit(body.limitSats), orders: cleanOrders(body.orders), at: typeof body.at === "number" ? body.at : newest!.created_at, saved: true };
    } catch {
      theirs = null;
    }
    if (theirs && (!local || theirs.at > local.at)) {
      // Theirs is newer, and this browser holds what was never sent: what was paid, or may have been, is added to it.
      const unsent = local && !local.saved ? withMoneyNotes(theirs, local) : null;
      local = unsent ? { ...unsent, at: Math.max(deps.now ?? Date.now() / 1000, theirs.at + 1), saved: false } : theirs;
      if (unsent) local.saved = await send(deps, local);
      await writeLocal(deps, local);
    } else if (local && (!local.saved || !theirs)) {
      // This browser's is the newer, or no relay has one: it is sent again.
      local.saved = await send(deps, local);
      await writeLocal(deps, local);
    }
  }
  return { limitSats: local?.limitSats ?? PAY_LIMIT.default, orders: local?.orders ?? [], unsaved: !!local && !local.saved };
}

/** Whether this change lets a site ask for more at once than this browser knows the account to allow. */
export async function raisesLimit(deps: Pick<Deps, "signer" | "store">, input: unknown): Promise<boolean> {
  const to = (input as { limitSats?: unknown } | null)?.limitSats;
  if (typeof to !== "number") return false;
  return raisesPayLimit((await readLocal(deps))?.limitSats ?? PAY_LIMIT.default, to);
}

/**
 * Keep a change: a new limit, an unfinished purchase to remember, or one to let go. In this browser first, then on
 * relays. The browser's copy is written before this returns: a purchase is not paid for until its order is kept.
 */
export async function savePaySettings(deps: Deps, input: unknown): Promise<PaySettings> {
  const change = (input ?? {}) as { limitSats?: unknown; addOrder?: unknown; removeOrder?: unknown; paidPart?: unknown; triedPart?: unknown };
  const was = await readLocal(deps);
  const kept: Kept = { limitSats: was?.limitSats ?? PAY_LIMIT.default, orders: was?.orders ?? [], at: deps.now ?? Date.now() / 1000, saved: false };
  if (change.limitSats !== undefined) {
    if (cleanPayLimit(change.limitSats) !== change.limitSats) throw new Error("That is not a limit this wallet keeps.");
    kept.limitSats = change.limitSats as number;
  } else if (change.addOrder !== undefined) {
    const order = cleanOrder({ ...(change.addOrder as object), at: kept.at });
    if (!order) throw new Error("That is not an order this wallet can keep.");
    // The same order kept again keeps what was paid of it, and what was tried.
    const had = kept.orders.find((o) => o.order === order.order);
    const paid = cleanPaidParts([...(had?.paid ?? []), ...(order.paid ?? [])]);
    if (paid.length) order.paid = paid;
    const tried = cleanTriedParts([...(had?.tried ?? []), ...(order.tried ?? [])]);
    if (tried.length) order.tried = tried;
    // One open order for a listing at a service: a newer one takes the older one's place.
    kept.orders = fewEnough([...kept.orders.filter((o) => !(o.listing === order.listing && o.service === order.service)), order], order);
  } else if (typeof change.removeOrder === "string") {
    kept.orders = kept.orders.filter((o) => o.order !== change.removeOrder);
  } else if (change.paidPart !== undefined) {
    const { order, part } = (change.paidPart ?? {}) as { order?: unknown; part?: unknown };
    const paid = cleanPaidPart(part);
    if (!paid) throw new Error("That is not a payment this wallet can keep.");
    const held = kept.orders.find((o) => o.order === order);
    // An order let go meanwhile is finished: a payment that is heard of late doesn't bring it back.
    if (held) {
      held.paid = cleanPaidParts([...(held.paid ?? []), paid]);
      // In this browser only, for now: the purchase is still going, and isn't held up by a slow relay. The next change
      // sends it, which is a moment away, or else the next time the settings are read.
      await writeLocal(deps, kept);
    }
    return { limitSats: kept.limitSats, orders: kept.orders, unsaved: held ? true : !(was?.saved ?? true) };
  } else if (change.triedPart !== undefined) {
    const { order, part } = (change.triedPart ?? {}) as { order?: unknown; part?: unknown };
    const tried = cleanTriedPart(part);
    const held = kept.orders.find((o) => o.order === order);
    // Refused, the part isn't paid: a payment that can't be asked about later isn't begun.
    if (!tried || !held) throw new Error("That is not a payment this wallet can keep.");
    held.tried = cleanTriedParts([...(held.tried ?? []), tried]);
    await writeLocal(deps, kept);
    return { limitSats: kept.limitSats, orders: kept.orders, unsaved: true };
  } else throw new Error("That is not a change this wallet keeps.");
  await writeLocal(deps, kept);
  kept.saved = await send(deps, kept).catch(() => false);
  if (kept.saved) await writeLocal(deps, kept);
  return { limitSats: kept.limitSats, orders: kept.orders, unsaved: !kept.saved };
}
