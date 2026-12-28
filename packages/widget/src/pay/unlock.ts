/**
 * Buying from a service that sells (BitUnlock), as the buyer (docs/paying.md).
 *
 * BitLogin's own page runs the whole purchase: a world asks for a listing by
 * name and never signs as the buyer, never sees the wallet, and learns only
 * the receipt. This is the part with no screen: the service's policy, the
 * quote, each payment, the unlock, and the receipt, each checked against what
 * was asked before the next step.
 *
 * It holds no key. Each request to the service carries a permission note
 * (NIP-98) that BitLogin's worker signs for that one address, method and
 * body, and for a known service only.
 */
import { verifyNostrEvent, type NostrEvent } from "@bitlogin/core/nostr";
import { invoiceSats } from "./lightning.js";
import { cleanCoordinate, readReceipt, receiptGood, type Listing, type Receipt, type UnlockService } from "./listing.js";
import { cleanClosed, closedWords, type ClosedPurchase, type HeardPurchase } from "./closed.js";
import { type PaidPart, samePart, type TriedPart } from "./paidPart.js";
import { cleanShareLabel, SHARE_PLACE, splitPrice } from "./shares.js";

/**
 * A purchase stopped after a part of it was paid. The money that went is with whoever it was paid to, there is no
 * receipt yet, and the same order is taken up again the next time it is asked for: what went is counted, not charged again.
 */
export class PartPaidError extends Error {
  constructor(
    public readonly paidSats: number,
    public readonly cause_: unknown
  ) {
    super("A part of this was paid, and the rest didn't go.");
    this.name = "PartPaidError";
  }
}

export interface Refusal {
  /** The purchase it is about can't be opened any more (`closed`). */
  closed?: ClosedPurchase;
  /** For `withdrawn`: the service stopped the sale itself, and not the seller. */
  byService?: true;
  /** For `withdrawn`: what the service says has arrived on this order, in sats. */
  arrived?: number;
  /** For `withdrawn`: the account that answers questions about it, by key. */
  askUs?: string;
}

/** What has arrived, as the service lists it: whole sums, each payment counted once. 0 where it lists none. */
function arrivedOf(paid: unknown): number {
  const seen = new Map<string, number>();
  for (const one of Array.isArray(paid) ? (paid.slice(0, 40) as ({ amountSats?: unknown; paymentHash?: unknown } | null)[]) : []) {
    if (typeof one?.paymentHash === "string" && HEX64.test(one.paymentHash) && typeof one.amountSats === "number" && Number.isSafeInteger(one.amountSats) && one.amountSats > 0) seen.set(one.paymentHash, one.amountSats);
  }
  return [...seen.values()].reduce((sum, sats) => sum + sats, 0);
}

export class PurchaseError extends Error {
  constructor(
    public readonly code: "service" | "plan" | "expired" | "not-settled" | "delivery" | "receipt" | "sold" | "withdrawn" | "unclear" | "uncounted" | "amount" | "closed",
    message: string,
    /** The service's own word for why it refused, where it gave one. Never shown: it picks the words that are. */
    public readonly serviceCode = "",
    /** For `uncounted`: the sats that went, or may have, toward a purchase the service hasn't counted them in. */
    public readonly sats = 0,
    /** For `amount`: the order money lies on, and nothing more is to be paid on now. */
    public readonly order = "",
    /** For `unclear` and `uncounted`: whether anything was paid at all isn't known either. */
    public readonly unsure = false,
    /** What else the service said beside its refusal. Every one of these may be missing. */
    public readonly about: Refusal = {}
  ) {
    super(message);
    this.name = "PurchaseError";
  }
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** What the worker does for a purchase: sign a permission note for one request, and open what was sealed to the buyer. */
export interface BuyerKeys {
  pubkey: string;
  /** A NIP-98 note for exactly this request, as the `Authorization` header's value. */
  auth(request: { url: string; method: "GET" | "POST"; payload?: string }): Promise<string>;
  /** Open what the service sealed to the buyer (NIP-44). */
  open(from: string, sealed: string): Promise<string>;
}

export interface PlanLeg {
  /** Who this part goes to: the seller, the service's own fee, or someone the seller shares the price with. */
  role: "seller" | "service" | "share" | "other";
  /** For a share: the key the service says it is for, and the seller's word for it. */
  to?: string;
  label?: string;
  sats: number;
  invoice: string;
  hash: string;
  status: "pending" | "settled" | "expired";
}
export interface Plan {
  order: string;
  totalSats: number;
  legs: PlanLeg[];
  /** Part paid, at another price than the listing asks today: what was agreed then stands. The rest is paid only where that is said first. */
  agreed?: true;
  /** Part paid, and its seller has stopped selling it: the rest may still be paid, and that is said first. */
  stopped?: true;
  /** Part paid, and it can't be made right now: the rest may be paid, and it opens once it can be made again. */
  paused?: true;
}

const HEX64 = /^[0-9a-f]{64}$/u;
const ORDER = /^order_[A-Za-z0-9_-]{12,80}$/u;
const sha256Hex = async (text: string): Promise<string> => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))), (b) => b.toString(16).padStart(2, "0")).join("");
const newKey = (): string => crypto.randomUUID().replaceAll("-", "");

/** What of these parts the service counts as paid already: with every part paid, there is nothing left to pay. */
const countedOf = (legs: unknown): "none" | "some" | "all" => {
  const paid = Array.isArray(legs) ? legs.filter((leg: { status?: unknown } | null) => leg?.status === "settled").length : 0;
  return paid === 0 ? "none" : paid === (legs as unknown[]).length ? "all" : "some";
};
/** A plan that isn't taken. "Nothing was spent" is said only where no part of it is paid. */
const notTaken = (legs: unknown, unpaid: string): PurchaseError =>
  new PurchaseError("plan", countedOf(legs) === "none" ? unpaid : "Whether you've already paid for this, or part of it, couldn't be checked. Nothing was paid just now, and anything you paid before still counts. Look under Purchases.");

/**
 * Read a payment plan the service gave. It is believed only as far as it
 * matches what was asked: this listing, this buyer, parts that add up to the
 * total, a total no more than the listed price, and for each part an invoice
 * that asks for exactly that part. One with a part paid may have cost more
 * than the listing asks today, or less: with a part still to pay, it says so (`agreed`).
 */
export function readPlan(input: unknown, want: { listing: string; buyer: string; priceSats: number; /** A test service's pretend payments are taken: only ever on a local copy of BitLogin. */ sandbox?: boolean }): Plan {
  const p = input as Record<string, unknown> | null;
  const bad = (): never => {
    throw notTaken(p?.legs, "The seller's service answered with a payment plan that doesn't match what was asked. Nothing was spent.");
  };
  if (!p || typeof p !== "object" || p.productCoordinate !== want.listing || p.buyerPubkey !== want.buyer || p.currency !== "SAT" || p.completionRule !== "all") return bad();
  if (typeof p.orderId !== "string" || !ORDER.test(p.orderId) || !Array.isArray(p.legs) || p.legs.length < 1 || p.legs.length > 16) return bad();
  const total = p.totalSats;
  if (typeof total !== "number" || !Number.isSafeInteger(total) || total < 1 || (total > want.priceSats && countedOf(p.legs) === "none")) return bad();
  const hashes = new Set<string>();
  const legs: PlanLeg[] = [];
  for (const raw of p.legs as Record<string, unknown>[]) {
    const sats = raw?.amountSats;
    const status = raw?.status;
    if (!raw || typeof sats !== "number" || !Number.isSafeInteger(sats) || sats < 1 || typeof raw.paymentHash !== "string" || !HEX64.test(raw.paymentHash) || hashes.has(raw.paymentHash)) return bad();
    if (status !== "pending" && status !== "settled" && status !== "expired") return bad();
    // Only Lightning is paid from here, and only an invoice for exactly this part. A settled part is paid already.
    // A test service's pretend request (`bitunlock-mock:`) is no invoice: it is taken only where `sandbox` says a
    // test service is being tried, and is refused outright anywhere else, before any wallet hears of it.
    const invoice = typeof raw.paymentRequest === "string" ? raw.paymentRequest.trim().toLowerCase() : "";
    const pretend = raw.rail === "sandbox" && raw.adapter === "mock" && /^bitunlock-mock:1:[0-9a-f]{64}$/u.test(invoice);
    if (status !== "settled" && !(want.sandbox ? pretend : raw.rail === "lightning" && invoiceSats(invoice) === sats)) return bad();
    hashes.add(raw.paymentHash);
    const shareTo = raw.role === "share" && typeof raw.recipientPubkey === "string" && HEX64.test(raw.recipientPubkey) ? raw.recipientPubkey : "";
    const shareLabel = shareTo ? cleanShareLabel(raw.label) : "";
    if (raw.role === "share" && (!shareTo || !shareLabel)) return bad();
    legs.push({ role: raw.role === "seller" ? "seller" : raw.role === "bitunlock" ? "service" : shareTo ? "share" : "other", sats, invoice, hash: raw.paymentHash, status, ...(shareTo ? { to: shareTo, label: shareLabel } : {}) });
  }
  if (legs.reduce((sum, leg) => sum + leg.sats, 0) !== total) return bad();
  const partPaid = countedOf(p.legs) === "some";
  return { order: p.orderId, totalSats: total, legs, ...(partPaid && total !== want.priceSats ? { agreed: true as const } : {}), ...(partPaid && p.salesPaused === true ? { paused: true as const } : {}), ...(partPaid && p.sellerStopped === true ? { stopped: true as const } : {}) };
}

/** A test service's session (BitUnlock's sandbox): its id goes with every call, and its token settles a pretend payment. */
export interface SandboxSession {
  sessionId: string;
  token: string;
}

/** The service's own fee, as its signed policy states it: parts in ten thousand of the price, between a least and a most. */
export interface FeePolicy {
  bps: number;
  min: number;
  max: number;
}

/**
 * Hold a payment plan to the listing its seller signed (docs/paying.md PY14).
 *
 * An ordinary listing has a part for its seller and at most one for the service, and nothing else. A listing whose
 * price is shared is divided here, by the rule (shares.ts, NSWP's), and the plan must be one of its right answers:
 * the division with the client paid or not (the service pays only a key registered with it to be paid, which BitLogin
 * can't know of the client), and with the place paid or not. The place is the world the buyer stood in, which the
 * service names, under the platform's terms; BitLogin knows it only as the key the plan says, so a key the plan pays
 * that the listing doesn't name is tried as the place, and the rule says whether it may be (never the buyer, the
 * seller or the author). Any other plan is refused: a part for an amount the listing didn't write, a share left out
 * or added, or one labelled for a key the listing didn't name. The service's own fee is the one part taken from the
 * plan, and it is held to the service's signed policy.
 */
export function holdToListing(plan: Plan, listing: Listing, o: { client?: string; buyer?: string; fee?: FeePolicy | null } = {}): void {
  // Paid in full, at what the listing said then: there is nothing left to hold to what it says now.
  if (countedOf(plan.legs) === "all") return;
  const bad = (): never => {
    throw notTaken(plan.legs, "The seller's service answered with a payment plan that isn't what the seller wrote. Nothing was spent.");
  };
  const sellers = plan.legs.filter((leg) => leg.role === "seller");
  const services = plan.legs.filter((leg) => leg.role === "service");
  const shareLegs = plan.legs.filter((leg) => leg.role === "share");
  if (sellers.length !== 1 || services.length > 1 || plan.legs.some((leg) => leg.role === "other")) return bad();
  if (!listing.shared) return shareLegs.length === 0 ? undefined : bad();
  if (!listing.shares) return bad();
  const charge = services[0]?.sats ?? 0;
  if (o.fee && charge !== Math.min(Math.max(Math.floor((listing.priceSats * o.fee.bps) / 10_000), o.fee.min), o.fee.max)) return bad();
  if (plan.totalSats !== listing.priceSats) return bad();
  const named = new Set(listing.shares.map((share) => share.to));
  const places = listing.shares.some((share) => share.to === SHARE_PLACE) ? [...new Set(shareLegs.map((leg) => leg.to ?? "").filter((to) => to && !named.has(to) && to !== o.client))] : [];
  const right = [o.client, undefined].flatMap((client) =>
    [...places, undefined].map((place) => splitPrice(listing.priceSats, listing.shares!, listing.seller, { ...(client ? { client } : {}), ...(place ? { place } : {}), ...(o.buyer ? { buyer: o.buyer } : {}), charge }))
  );
  const fits = right.some((split) => {
    if (!split.ok) return false;
    const others = split.parts.filter((part) => !part.seller);
    return split.parts.find((part) => part.seller)!.sats === sellers[0]!.sats && others.length === shareLegs.length && others.every((part) => shareLegs.some((leg) => leg.to === part.to && leg.sats === part.sats && leg.label === part.label));
  });
  if (!fits) return bad();
}

export interface UnlockClient {
  /**
   * Fetch the service's signed policy, and check it is the pinned key's. The relays it names are where listings
   * are. `sandbox`: it says it takes only pretend payments, so it is a test service and no real one.
   */
  policy(): Promise<{ relays: string[]; sandbox: boolean; fee: FeePolicy | null }>;
  /**
   * Ask for a quote. `key` names this attempt: asked again with the same one, the service gives the same order.
   * `client` is the key of the client that brought the buyer, for a listing that shares its price with one. It is
   * part of what the key names: the same key with another client is a conflict, so it is decided first and kept.
   */
  quote(listing: Listing, key?: string, client?: string): Promise<Plan>;
  /**
   * An unfinished order for this listing, where there is one: so a purchase begun before is taken up again, and
   * never a second order made beside it. `order` is one BitLogin kept the id of; without it the service is asked
   * for one with money in it, begun anywhere. A part whose invoice ran out unpaid comes back with a new one.
   * `known.open` are the parts whose payment nobody knows the end of (paidPart.ts `whatBecame`): with any, the order is
   * only read, never refreshed, and this throws unless the service had counted them all.
   * `known.paid` is what the wallet says was paid of it: its proofs go with the check, and a part that still isn't counted
   * throws, so that it is never offered to be paid again, under a new invoice or the same one.
   * `mine` is an order this same purchase was quoted a moment ago and paid nothing on: named by the service, it goes on.
   * Null only where the service says there is none, or none with anything paid: where it can't be asked, this throws,
   * and nothing is quoted. So it does (`amount`) where a payment came in for one with another amount than asked for.
   */
  resume(listing: Listing, order?: string, known?: { paid: readonly PaidPart[]; open: readonly { part: TriedPart; pending: boolean }[] }, mine?: string): Promise<Plan | null>;
  /**
   * The order this same purchase was quoted before, which the service didn't name: with new invoices where the old ran
   * out. Null where the service won't go on with it. Throws where it isn't known that nothing was paid on it.
   */
  goOn(listing: Listing, order: string): Promise<Plan | null>;
  /** On a test service only: settle one pretend payment, in place of a wallet paying it. */
  settle(hash: string): Promise<void>;
  /** Ask the service to look again at what was paid. Proofs of payment are offered where the wallet gave them. */
  refresh(listing: Listing, order: string, preimages?: string[]): Promise<Plan>;
  /** Once every part is settled: the receipt, and what the purchase delivers, where it delivers something. */
  unlock(listing: Pick<Listing, "coordinate">, order: string): Promise<{ receipt: Receipt; delivery: string }>;
  /**
   * Whether every part of an order is paid, read from the order alone: its listing may be withdrawn or gone. `paid`:
   * what the wallet says was paid, whose proofs are offered where that is all the service still counts as open. Null
   * where something isn't paid. `mode`: how the service says it is delivered, "" where it doesn't. Throws where it
   * can't be asked. It makes no quote, and gives back no invoice.
   */
  paidUp(coordinate: string, order: string, paid?: readonly PaidPart[]): Promise<{ sats: number; mode: string } | null>;
  /** Every receipt the service holds for this buyer, with what it says of each now. Throws where it can't be asked: never an empty list. */
  receipts(): Promise<{ receipt: Receipt; status: "active" | "expired" | "revoked" }[]>;
  /** The same, with what the service says of each purchase that can or can't be opened any more: also of one whose receipt it doesn't give. Asked about one `listing`, only of that; `closed` is then given where it can't be bought again either. */
  bought(listing?: string): Promise<{ rows: { receipt: Receipt; status: "active" | "expired" | "revoked" }[]; heard: HeardPurchase[]; closed: ClosedPurchase | null }>;
}

/** A name for one attempt to buy: random, and long enough that it is nobody else's. */
export const newOrderKey = (): string => newKey();
/** The states an order can still be finished from. */
const OPEN: readonly string[] = ["quoted", "partially_paid", "paid", "expired_pending_requote"];
/** The states an order is over in. Any state in neither list is one BitLogin doesn't know, and is never read as "none". */
const OVER: readonly string[] = ["fulfilled", "cancelled", "revoked"];
const ORDER_KEY = /^[A-Za-z0-9_-]{16,128}$/u;

/** Open a session at a test service. Asked of nothing but a test service, and only on a local copy of BitLogin. */
export async function openSandboxSession(service: UnlockService, fetcher: Fetch = (url, init) => fetch(url, init)): Promise<SandboxSession> {
  const response = await fetcher(`${service.endpoint}/sandbox/v1/sessions`, { method: "POST", credentials: "omit", referrerPolicy: "no-referrer", headers: { accept: "application/json", "content-type": "application/json" }, body: JSON.stringify({ ttlSeconds: 3600 }) });
  const made = (await response.json().catch(() => null)) as { sessionId?: unknown; token?: unknown } | null;
  if (!response.ok || typeof made?.sessionId !== "string" || typeof made.token !== "string" || made.sessionId.length > 200 || made.token.length > 400) throw new PurchaseError("service", "The test service gave no session.");
  return { sessionId: made.sessionId, token: made.token };
}

/** The service's words for an order there is nothing to go on with: not there, called off, or paused with nothing paid. */
const NOTHING_THERE = ["order_not_found", "order_not_refreshable", "sales_paused"];
/** Where the service, or the shop, is paused: the same words as BitUnlock's own checkout. */
const PAUSED = "This item can't be made right now, so it isn't on sale. Nothing was charged. Please try again later.";
const PAUSED_BEGUN = "This item can't be made right now, so it isn't on sale. If you already paid, it still counts: don't pay again. Please try again later.";
/** Its seller has stopped selling it, and there is no order of this buyer's to finish. */
export const NOT_SOLD = "This isn't for sale any more. Nothing was spent.";
const RESTING = "Buying is paused right now. Nothing was charged. Try again later.";
const RESTING_BEGUN = "Buying is paused right now. If you've already paid, it still counts: don't pay again.";

export function createUnlockClient(service: UnlockService, keys: BuyerKeys, options: { fetch?: Fetch; /** A test service's session. With it, pretend payments are taken, and nothing else changes. */ sandbox?: SandboxSession } = {}): UnlockClient {
  const session = options.sandbox ?? null;
  const fetcher = options.fetch ?? ((url, init) => fetch(url, init));
  const down = (): never => {
    throw new PurchaseError("service", "The seller's service didn't answer. Nothing was spent.");
  };
  const call = async (path: string, method: "GET" | "POST", input?: unknown, signed = true): Promise<unknown> => {
    const url = new URL(path, service.endpoint).toString();
    const body = input === undefined ? undefined : JSON.stringify(input);
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), 20_000);
    try {
      const authorization = signed ? await keys.auth({ url, method, ...(method === "POST" ? { payload: await sha256Hex(body ?? "") } : {}) }) : "";
      const response = await fetcher(url, { method, credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store", headers: { accept: "application/json", ...(authorization ? { authorization } : {}), ...(session && signed ? { "x-bitunlock-sandbox-session": session.sessionId } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) }, ...(body === undefined ? {} : { body }), signal: stop.signal });
      const text = await response.text();
      if (text.length > 1_000_000) return down();
      const value: unknown = text ? JSON.parse(text) : null;
      if (!response.ok) {
        const { code, orderId, closed: said, stoppedBy, paid, askUs } = (value as { error?: Record<string, unknown> } | null)?.error ?? {};
        // Whatever the refusal is called: a purchase that is closed is said to be, and nothing is offered to be paid.
        const closed = cleanClosed(said);
        if (closed) throw new PurchaseError("closed", closedWords(closed), typeof code === "string" ? code.slice(0, 80) : "", 0, closed.order, false, { closed });
        const arrived = arrivedOf(paid);
        const about: Refusal = { ...(stoppedBy === "bitunlock" ? { byService: true as const } : {}), ...(arrived ? { arrived } : {}), ...(typeof askUs === "string" && HEX64.test(askUs) ? { askUs } : {}) };
        throw new PurchaseError("service", "The seller's service refused that. Nothing more was spent.", typeof code === "string" ? code.slice(0, 80) : "", 0, typeof orderId === "string" && ORDER.test(orderId) ? orderId : "", false, about);
      }
      return value;
    } catch (err) {
      if (err instanceof PurchaseError) throw err;
      return down();
    } finally {
      clearTimeout(timer);
    }
  };
  const want = (listing: Listing) => ({ listing: listing.coordinate, buyer: keys.pubkey, priceSats: listing.priceSats, sandbox: !!session });
  /** Why the service refused, in its own word: it picks what the person is told. */
  const refusedAs = (err: unknown): string => (err instanceof PurchaseError ? err.serviceCode : "");
  const withdrawn = (err: unknown): never => {
    const about = err instanceof PurchaseError ? err.about : {};
    throw new PurchaseError("withdrawn", about.byService ? "BitUnlock stopped this sale, so this order can't be finished." : "This was withdrawn by its seller, and can't be finished.", "product_revoked", 0, "", false, about);
  };
  /** Paid, but not what was asked: the service won't count it, and won't call it unpaid. The same at every asking. */
  const differs = (order: string): never => {
    throw new PurchaseError("amount", `A payment for this came in, but not with the amount that was asked for, so BitUnlock can't finish the order. The shop has been told. Don't pay again.${order ? ` Your order number: ${order}` : ""}`, "payment_amount_differs", 0, order);
  };
  /** Part paid, and nobody can be asked for the rest just now: nothing new to pay, and what went still counts. */
  const noRest = (order: string): never => {
    throw new PurchaseError("amount", `You've paid part of this, and the rest can't be paid right now. What you paid still counts. Try again later. If it stays like this, give the shop your order number: ${order}`, "rest_unpayable", 0, order);
  };
  /** They have it from another order, and money came in on this one too. */
  const twice = (order: string): never => {
    throw new PurchaseError("amount", `You paid for this twice. It's yours, and it's listed under Purchases. The shop has been told. Don't pay again. To ask about the second payment, give the shop your order number: ${order}`, "paid_twice", 0, order);
  };
  /** They have it from another order, and nothing was paid on this one. */
  const owned = (): never => {
    throw new PurchaseError("sold", "You already have this, from another order. Nothing was paid on this one. Look under Purchases.", "already_owned");
  };
  /** The service asked to look at an order again, and its answer as it came. */
  const lookAgain = (order: string, proofs: string[] = []): Promise<unknown> =>
    call(`/v1/orders/${encodeURIComponent(order)}/refresh`, "POST", { idempotencyKey: newKey(), ...(proofs.length ? { preimages: proofs } : {}) }).catch((err) => {
      const why = refusedAs(err);
      if (err instanceof PurchaseError && err.code === "closed") throw err;
      return why === "payment_amount_differs" ? differs(order) : why === "rest_unpayable" ? noRest(order) : why === "paid_twice" ? twice(order) : why === "already_owned" ? owned() : why === "product_revoked" ? withdrawn(err) : Promise.reject(err);
    });
  /** What came back is this order's plan, and says of no part that it was paid. */
  const nothingPaid = (answer: unknown, order: string): boolean => {
    const plan = answer as { orderId?: unknown; legs?: unknown } | null;
    return plan?.orderId === order && Array.isArray(plan.legs) && plan.legs.length > 0 && !plan.legs.some((leg: { status?: unknown } | null) => leg?.status === "settled");
  };
  const mine = (event: unknown): Receipt | null => {
    const receipt = readReceipt(event, [service]);
    return receipt && receipt.buyer === keys.pubkey ? receipt : null;
  };
  // Not knowing is never "there is none": a new order made on a failed question could charge a paid part again.
  const unchecked = (err?: unknown): never => {
    if (err instanceof PurchaseError && (err.code === "withdrawn" || err.code === "plan" || err.code === "amount" || err.code === "closed" || err.serviceCode === "already_owned")) throw err;
    if (refusedAs(err) === "sales_paused") throw new PurchaseError("sold", PAUSED_BEGUN, "sales_paused");
    if (refusedAs(err) === "service_suspended") throw new PurchaseError("sold", RESTING_BEGUN, "service_suspended");
    throw new PurchaseError("service", "Whether you've already paid for this, or part of it, couldn't be checked. Nothing was paid just now, and anything you paid before still counts. Try again in a minute.");
  };
  const client: UnlockClient = {
    async policy() {
      const found = (await call("/.well-known/bitunlock.json", "GET", undefined, false)) as { event?: NostrEvent } | null;
      const event = found?.event;
      // The policy is the pinned key's own signed word, and what is read is what was signed.
      if (!event || event.pubkey !== service.pubkey || event.kind !== 30078 || !verifyNostrEvent(event)) return down();
      let doc: { endpoint?: unknown; servicePubkey?: unknown; status?: unknown; relays?: unknown; paymentAdapters?: unknown; feePolicy?: { feeBps?: unknown; minimumSats?: unknown; maximumSats?: unknown } };
      try {
        doc = JSON.parse(event.content) as typeof doc;
      } catch {
        return down();
      }
      if (doc.endpoint !== service.endpoint || doc.servicePubkey !== service.pubkey || doc.status !== "active") return down();
      const relays = Array.isArray(doc.relays) ? doc.relays.filter((r): r is string => typeof r === "string" && r.length <= 200 && /^wss?:\/\//u.test(r)).slice(0, 6) : [];
      const f = doc.feePolicy;
      const whole = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
      return { relays, sandbox: Array.isArray(doc.paymentAdapters) && doc.paymentAdapters.includes("mock"), fee: f && whole(f.feeBps) && whole(f.minimumSats) && whole(f.maximumSats) ? { bps: f.feeBps, min: f.minimumSats, max: f.maximumSats } : null };
    },
    async quote(listing, key, clientKey) {
      if (listing.stopped) throw new PurchaseError("sold", NOT_SOLD);
      try {
        return readPlan(await call("/v1/quotes", "POST", { productCoordinate: listing.coordinate, buyerPubkey: keys.pubkey, idempotencyKey: key && ORDER_KEY.test(key) ? key : newKey(), ...(clientKey && HEX64.test(clientKey) ? { clientPubkey: clientKey } : {}) }), want(listing));
      } catch (err) {
        if (err instanceof PurchaseError && err.code === "closed") throw err;
        // Money lies on an order begun before: no new one was made. The answer may name it.
        if (refusedAs(err) === "payment_amount_differs") return differs((err as PurchaseError).order);
        if (refusedAs(err) === "sales_paused") throw new PurchaseError("sold", PAUSED, "sales_paused");
        if (refusedAs(err) === "service_suspended") throw new PurchaseError("sold", RESTING, "service_suspended");
        if (/sold|inventory|reserved|revoked|inactive/u.test(refusedAs(err))) throw new PurchaseError("sold", "This isn't for sale just now. Nothing was spent.");
        // Someone the price is shared with can't be paid just now (they withdrew, or their part is too small to send).
        if (refusedAs(err) === "shares_unavailable") throw new PurchaseError("sold", "This can't be sold just now: someone its price is shared with can't be paid. Nothing was spent.");
        throw err;
      }
    },
    async settle(hash) {
      if (!session || !HEX64.test(hash)) throw new PurchaseError("plan", "That is not a pretend payment a test service takes.");
      const response = await fetcher(`${service.endpoint}/sandbox/v1/payments/${hash}/settle`, { method: "POST", credentials: "omit", referrerPolicy: "no-referrer", headers: { accept: "application/json", authorization: `Bearer ${session.token}`, "x-bitunlock-sandbox-session": session.sessionId } }).catch(() => null);
      if (!response?.ok) throw new PurchaseError("service", "The test service didn't settle that pretend payment.");
    },
    async resume(listing, kept, { paid, open } = { paid: [], open: [] }, mine) {
      if (kept && ORDER.test(kept)) {
        // One BitLogin kept the id of. Whatever state it is in short of finished, it is the order: asked about again,
        // so that what was paid is counted and a part whose invoice ran out is given a new one.
        const order = (await call(`/v1/orders/${encodeURIComponent(kept)}`, "GET").catch((err) => (refusedAs(err) === "order_not_found" ? null : unchecked(err)))) as Record<string, unknown> | null;
        if (!order) return null;
        if (order.orderId !== kept || typeof order.state !== "string") return unchecked();
        if (OVER.includes(order.state)) return null;
        if (!OPEN.includes(order.state)) return unchecked();
        if (open.length > 0) {
          const seen = readPlan(order.paymentPlan, want(listing));
          const waiting = open.filter(({ part }) => !seen.legs.some((leg) => leg.status === "settled" && samePart(leg, part)));
          if (waiting.length > 0) {
            const went = waiting.reduce((total, { part }) => total + part.sats, 0);
            const sum = went.toLocaleString("en-US");
            const why = waiting.some(({ pending }) => pending) ? `Your mint is still sending a payment of ${sum} sats for this` : `Your mint couldn't say whether a payment of ${sum} sats for this went through`;
            throw new PurchaseError("uncounted", `${why}. Don't pay for it again: nothing was paid just now, and the purchase is kept under Purchases. Try again in a few minutes.`, "", went, "", true);
          }
        }
        let plan: Plan;
        try {
          plan = await client.refresh(listing, kept, paid.map((part) => part.proof));
        } catch (err) {
          if (err instanceof PurchaseError && (err.code === "withdrawn" || err.code === "amount" || err.code === "closed" || err.serviceCode === "already_owned")) throw err;
          // The order's own copy only says what was counted before. A part it shows as unpaid may have been paid, and
          // its invoice may have been replaced even though the refresh failed: paying from here could charge twice.
          const last = readPlan(order.paymentPlan, want(listing));
          return last.legs.every((leg) => leg.status === "settled") ? last : unchecked(err);
        }
        const uncounted = plan.legs.filter((leg) => leg.status !== "settled" && paid.some((part) => samePart(leg, part))).reduce((sum, leg) => sum + leg.sats, 0);
        if (uncounted > 0) throw new PurchaseError("uncounted", `You've already paid ${uncounted.toLocaleString("en-US")} sats of this, and the seller's service hasn't counted it yet. Don't pay for it again: nothing was paid just now, and the purchase is kept under Purchases. Try again in a few minutes.`, "", uncounted);
        return plan;
      }
      // Begun somewhere else: BitUnlock's own checkout, another device, or here with its id lost. The service names
      // the one order the buyer can still finish, one with money in it first.
      const found = (await call(`/v1/access-entitlements?${new URLSearchParams({ productCoordinate: listing.coordinate })}`, "GET").catch(unchecked)) as { openOrder?: unknown } | null;
      if (!found || found.openOrder === undefined) return unchecked();
      if (found.openOrder === null) return null;
      const order = found.openOrder as Record<string, unknown>;
      if (typeof order.orderId !== "string" || !ORDER.test(order.orderId) || order.productCoordinate !== listing.coordinate || typeof order.state !== "string") return unchecked();
      // Named as one that can still be finished: a state that isn't known here is not knowing, and never "none".
      if (!OPEN.includes(order.state)) return unchecked();
      const parts = (order.paymentPlan as { legs?: unknown } | null)?.legs;
      const paidInto = order.state === "partially_paid" || order.state === "paid" || (Array.isArray(parts) && parts.some((leg: { status?: unknown } | null) => leg?.status === "settled"));
      if (!paidInto) {
        // Nothing seen paid yet: it is looked at again, since a part paid a moment ago may not have been counted. One
        // for another price is left alone after that, as anything else unpaid is.
        try {
          readPlan(order.paymentPlan, want(listing));
        } catch {
          // Refused as paused, it has nothing paid on it either (BitUnlock, 2026-12-26).
          let paused = false;
          const seen = await lookAgain(order.orderId).catch((err) => (refusedAs(err) === "sales_paused" ? void (paused = true) : unchecked(err)));
          return paused || nothingPaid(seen, order.orderId) ? null : unchecked();
        }
      }
      const plan = await client.refresh(listing, order.orderId).catch(unchecked);
      return paidInto || plan.order === mine || plan.legs.some((leg) => leg.status === "settled") ? plan : null;
    },
    async refresh(listing, order, preimages = []) {
      const proofs = preimages.filter((p) => HEX64.test(p));
      const plan = readPlan(await lookAgain(order, proofs), want(listing));
      if (plan.order !== order) throw new PurchaseError("plan", "The seller's service answered about a different order.");
      return plan;
    },
    async goOn(listing, order) {
      let answer: unknown;
      try {
        answer = await lookAgain(order);
      } catch (err) {
        // Only these say for sure that there is nothing to go on with. Any other, one not known here too, is not knowing.
        if (NOTHING_THERE.includes(refusedAs(err)) || (err instanceof PurchaseError && err.code === "withdrawn")) return null;
        return unchecked(err);
      }
      try {
        const plan = readPlan(answer, want(listing));
        if (plan.order === order) return plan;
      } catch {
        // Not today's: looked at below.
      }
      return nothingPaid(answer, order) ? null : unchecked();
    },
    async paidUp(coordinate, id, paid = []) {
      if (!ORDER.test(id)) return null;
      const order = (await call(`/v1/orders/${encodeURIComponent(id)}`, "GET")) as Record<string, unknown> | null;
      if (!order || order.orderId !== id || order.productCoordinate !== coordinate || order.buyerPubkey !== keys.pubkey || typeof order.state !== "string" || !OPEN.includes(order.state)) return null;
      // No price to hold it to: nothing is paid from here, whatever it says.
      const any = { listing: coordinate, buyer: keys.pubkey, priceSats: Number.MAX_SAFE_INTEGER, sandbox: !!session };
      let plan = readPlan(order.paymentPlan, any);
      if (plan.order !== id) return null;
      const left = plan.legs.filter((leg) => leg.status !== "settled");
      if (left.length > 0) {
        if (!left.every((leg) => paid.some((part) => samePart(leg, part)))) return null;
        plan = readPlan(await lookAgain(id, paid.map((part) => part.proof).filter((p) => HEX64.test(p))), any);
        if (plan.order !== id || plan.legs.some((leg) => leg.status !== "settled")) return null;
      }
      return { sats: plan.totalSats, mode: typeof order.deliveryMode === "string" ? order.deliveryMode.slice(0, 40) : "" };
    },
    async unlock(listing, order) {
      const f = (await call(`/v1/orders/${encodeURIComponent(order)}/unlock`, "POST", { idempotencyKey: newKey() })) as Record<string, unknown> | null;
      if (!f || f.orderId !== order || f.productCoordinate !== listing.coordinate || f.buyerPubkey !== keys.pubkey) throw new PurchaseError("delivery", "The seller's service answered about a different order.");
      // The receipt comes with the unlock; where it didn't, it is among the buyer's receipts.
      let receipt = mine(f.fulfillmentEvent);
      if (!receipt || receipt.order !== order) receipt = (await client.receipts().catch(() => [])).map((r) => r.receipt).find((r) => r.order === order) ?? null;
      if (!receipt || receipt.order !== order || !receiptGood(receipt, { buyer: keys.pubkey, listing: listing.coordinate, now: Date.now() / 1000 })) {
        throw new PurchaseError("receipt", "It was paid, but the seller's service gave no receipt. Ask again from the site: you won't be charged twice.");
      }
      let delivery = "";
      if (typeof f.buyerEnvelope === "string" && f.buyerEnvelope.length > 0 && f.buyerEnvelope.length <= 200_000) {
        try {
          const envelope = JSON.parse(await keys.open(service.pubkey, f.buyerEnvelope)) as Record<string, unknown>;
          if (envelope.orderId !== order || envelope.productCoordinate !== listing.coordinate || envelope.buyerPubkey !== keys.pubkey) throw new Error("another order's");
          delivery = typeof envelope.payload === "string" ? envelope.payload : JSON.stringify(envelope.payload ?? "");
        } catch {
          throw new PurchaseError("delivery", "It was paid and the receipt is yours, but what it delivers couldn't be opened. Ask again from the site: you won't be charged twice.");
        }
      }
      return { receipt, delivery: delivery.length <= 20_000 ? delivery : "" };
    },
    async receipts() {
      return (await client.bought()).rows;
    },
    async bought(listing) {
      const found = (await call(`/v1/access-entitlements${listing ? `?${new URLSearchParams({ productCoordinate: listing })}` : ""}`, "GET").catch(unchecked)) as { entitlements?: unknown; closed?: unknown } | null;
      if (!Array.isArray(found?.entitlements)) return unchecked();
      const out: { receipt: Receipt; status: "active" | "expired" | "revoked" }[] = [];
      const heard: HeardPurchase[] = [];
      const now = Math.floor(Date.now() / 1000);
      for (const row of (found.entitlements as Record<string, unknown>[]).slice(0, 500)) {
        const receipt = mine(row?.event);
        // Also of one whose receipt isn't given any more. A service that doesn't say either way has said nothing.
        const [order, listing] = [row?.orderId, cleanCoordinate(row?.productCoordinate)];
        const closed = cleanClosed(row?.closed);
        if (typeof order === "string" && ORDER.test(order) && listing && (closed || row.closed === null)) heard.push({ order, listing, title: "", closed: closed && { ...closed, order }, heard: now });
        if (receipt) out.push({ receipt, status: row.status === "revoked" ? "revoked" : row.status === "expired" ? "expired" : "active" });
      }
      return { rows: out, heard, closed: listing ? cleanClosed(found.closed) : null };
    }
  };
  return client;
}

/** Unlock an order whose every part is settled. */
export async function unlockPaid(client: Pick<UnlockClient, "unlock">, coordinate: string, order: string): Promise<{ receipt: Receipt; delivery: string }> {
  try {
    return await client.unlock({ coordinate }, order);
  } catch (err) {
    if (err instanceof PurchaseError && (err.code === "receipt" || err.code === "delivery" || err.code === "closed")) throw err;
    // Every part is settled and the service gave no receipt (it may be busy, or broken for this listing). Nothing
    // is owed and nothing is lost: the order stays, and is unlocked when it is next asked for.
    throw new PurchaseError("receipt", "It is paid in full, and the seller's service hasn't given your receipt yet. Nothing more is owed. Try again later: you won't be charged again.", err instanceof PurchaseError ? err.serviceCode : "");
  }
}

/** What the wallet says when the mint was never asked to pay, or says itself that it took nothing: nothing has gone. */
export const NEVER_ASKED: readonly string[] = ["no-wallet", "not-enough", "bad-input", "refused"];
/**
 * The wallet stopped without knowing whether the mint paid (no answer, or "not yet"). That is not "nothing was paid":
 * the payment may still arrive, so the order must be kept, or asking again would make a second one beside it.
 */
const notKnown = (err: unknown): boolean => (err as { name?: unknown } | null)?.name === "EcashError" && !NEVER_ASKED.includes(String((err as { code?: unknown }).code));

/**
 * How long the wallet is waited for on one part. A mint may hold a payment for a minute, and the site itself waits five:
 * past this it isn't known whether it was paid, and the person is told so instead of being left at "Paying".
 */
export const PAY_WAIT_MS = 90_000;
export const answersWithin = <T>(work: Promise<T>, ms: number): Promise<T> =>
  new Promise<T>((done, fail) => {
    const timer = setTimeout(() => fail(unclear()), ms);
    work.then(done, fail).finally(() => clearTimeout(timer));
  });
const unclear = () => new PurchaseError("unclear", "Your mint didn't say whether this was paid. Don't pay for it again now. The purchase is kept under Purchases as not finished: look there in a few minutes, and anything that was paid is counted.", "", 0, "", true);

/** The same where a part went before, and nobody knows of the next: never that it "didn't go". `paid`: "5 sats". */
export const restUnclear = (paid: string): string => `${paid} of this was paid, and your mint didn't say whether the rest was. Don't pay for it again now. The purchase is kept under Purchases as not finished: look there in a few minutes, and anything that was paid is counted.`;

/**
 * Where money went and the service then says for good that this order won't be finished: that it was paid, first, and
 * what to do next. Null for any other end, which may still change. `paidSats`: what the wallet knows it paid. Where the
 * service lists more as arrived, that is said.
 */
export function paidAndOver(err: unknown, paidSats: number, order: string, sats = (n: number): string => `${n.toLocaleString("en-US")} ${n === 1 ? "sat" : "sats"}`): string | null {
  if (!(err instanceof PurchaseError)) return null;
  const paid = sats(Math.max(paidSats, err.about.arrived ?? 0));
  if (err.code === "closed") return `You paid ${paid} toward this. ${err.message} Don't pay again. To ask about the ${paid}, give the shop your order number: ${order}`;
  if (err.code === "withdrawn" && err.about.byService) return `You paid ${paid} of this, and then BitUnlock stopped this sale, so it can't be finished. Don't pay again. To get them back, contact the seller, with your order number: ${order}`;
  // These begin with what was paid, and name the order.
  if (err.code === "amount") return err.message;
  if (err.code === "withdrawn") return `${paid} of this was paid, and then its seller withdrew it, so it can't be finished. What was paid can't be taken back from here: ask the seller. It stays under Purchases.`;
  if (err.serviceCode === "already_owned") return `You paid ${paid} for this, and you already have it from another order. What you have is listed under Purchases. Don't pay again. To ask about the ${paid}, give the shop your order number: ${order}`;
  return null;
}

/** How long the service is left alone once it has said that it was asked too often: what it asks for (`retry-after`). */
export const ASKED_TOO_OFTEN_MS = 60_000;

/**
 * After an "unclear" end, with every part that went known by now (`sent`, their hashes): the service is asked again,
 * some seconds apart, for as long as somebody is there to see it. Bought, or what of it is counted as paid where a part
 * was never sent, or why it is over for good (`paidAndOver`), or null where it still can't be said. Asked too often, it
 * is left alone for a minute, and `resting` hears that it waits. Nothing is paid here.
 */
export async function followPaid(input: { client: UnlockClient; listing: Listing; order: string; proofs: readonly string[]; sent: ReadonlySet<string>; still(): boolean; resting?(): void; wait?(ms: number): Promise<void>; tries?: number }): Promise<{ bought: { receipt: Receipt; delivery: string } } | { counted: number } | { over: unknown } | null> {
  const wait = input.wait ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  let pause = 5000;
  const refused = (err: unknown): null => {
    if (err instanceof PurchaseError && err.serviceCode === "rate_limited") pause = ASKED_TOO_OFTEN_MS;
    return null;
  };
  for (let attempt = 0; attempt < (input.tries ?? 24); attempt++) {
    if (attempt > 0) {
      if (pause === ASKED_TOO_OFTEN_MS && input.still()) input.resting?.();
      await wait(pause);
    }
    if (!input.still()) return null;
    pause = 5000;
    let over: unknown = null;
    const plan = await input.client.refresh(input.listing, input.order, [...input.proofs]).catch((err: unknown) => (paidAndOver(err, 0, "") === null ? refused(err) : ((over = err), null)));
    if (over) return { over };
    if (!plan) continue;
    const left = plan.legs.filter((leg) => leg.status !== "settled");
    // A part of ours that isn't counted yet: neither "bought" nor "part paid" is true to say.
    if (left.some((leg) => input.sent.has(leg.hash))) continue;
    if (left.length > 0) return { counted: plan.totalSats - left.reduce((sum, leg) => sum + leg.sats, 0) };
    if (!input.still()) return null;
    const bought = await unlockPaid(input.client, input.listing.coordinate, input.order).catch((err: unknown) => (paidAndOver(err, 0, "") === null ? refused(err) : ((over = err), null)));
    if (over) return { over };
    if (bought) return { bought };
  }
  return null;
}

/**
 * Pay what is left of a plan and unlock it. `pay` pays one invoice from the
 * person's wallet and gives the proof where there is one. Each part is paid
 * once: a part the service already counts as settled is passed over, and the
 * service is asked again after each payment before the next is made.
 */
export async function completePurchase(input: {
  client: UnlockClient;
  listing: Listing;
  plan: Plan;
  pay(leg: PlanLeg): Promise<{ preimage?: string | null }>;
  /** What was paid of this order before, whose proofs go with every check; and told of each part the wallet says is paid. */
  paid?: readonly PaidPart[];
  notePaid?(part: PaidPart): Promise<unknown>;
  /** Told as it goes: which part is being paid, then that it is being unlocked. */
  progress?(step: { paying: PlanLeg } | { unlocking: true }): void;
  wait?(ms: number): Promise<void>;
  /** How many times the service is asked whether a payment arrived, a second apart. */
  tries?: number;
  /** How long the wallet is waited for on one part, before it is said not to be known. */
  payWaitMs?: number;
  /**
   * The wallet answered after that wait was over, and this had already ended "unclear": whether the part was paid.
   * Not told where it still isn't known.
   */
  late?(paid: boolean): void;
}): Promise<{ receipt: Receipt; delivery: string }> {
  const { client, listing } = input;
  const wait = input.wait ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const coordinate = cleanCoordinate(listing.coordinate);
  let plan = input.plan;
  const proofs: string[] = (input.paid ?? []).map((part) => part.proof).filter(Boolean);
  let paidSats = 0;
  const sent = new Set<string>();
  /** Written down at once, with its proof: the page may be closed before the service has counted it. */
  const note = async (leg: PlanLeg, proof: unknown) => {
    await input.notePaid?.({ hash: leg.hash, role: leg.role, to: leg.to ?? "", sats: leg.sats, proof: typeof proof === "string" && HEX64.test(proof) ? proof : "" }).catch(() => {});
  };
  try {
    return await run();
  } catch (err) {
    // Paid in full with no receipt yet is not "a part was paid": it is said as what it is, and the order is kept.
    if (err instanceof PurchaseError && (err.code === "receipt" || err.code === "delivery")) throw err;
    // Every part went, and only the count of it is missing: nothing is left that didn't go.
    if (paidSats > 0 && paidAndOver(err, 0, "") === null && plan.legs.every((leg) => leg.status === "settled" || sent.has(leg.hash))) {
      throw new PurchaseError("unclear", "This was paid, but the seller's service hasn't counted it yet. Don't pay for it again now. The purchase is kept under Purchases as not finished: look there in a few minutes. What was paid is never charged twice.", "", paidSats);
    }
    if (paidSats > 0) throw new PartPaidError(paidSats, err);
    throw err;
  }

  async function run(): Promise<{ receipt: Receipt; delivery: string }> {
  // The service's own part first, then the shares smallest first (two of a size by key), and the seller's last: a
  // payment that stops half way then strands the least.
  const rank = (leg: PlanLeg) => (leg.role === "service" ? 0 : leg.role === "seller" ? 2 : 1);
  const order = [...plan.legs].sort((a, b) => rank(a) - rank(b) || a.sats - b.sats || ((a.to ?? "") < (b.to ?? "") ? -1 : 1));
  for (const first of order) {
    let leg = plan.legs.find((l) => l.hash === first.hash)!;
    if (leg.status === "settled") continue;
    if (leg.status === "expired") throw new PurchaseError("expired", "This offer ran out before it was paid. Ask again from the site for a new one.");
    // The same request, and still for the sum that was shown.
    if (leg.sats !== first.sats) throw new PurchaseError("plan", "The seller's service changed the payment plan after a part of it was paid. Nothing more was spent.");
    input.progress?.({ paying: leg });
    const paying = leg;
    // Noted whenever the wallet knows, even after the screen has stopped waiting. "unsaved" is paid too: only the
    // wallet's own copy couldn't be written.
    const work = input.pay(paying).then(
      async (done) => (await note(paying, done.preimage), done),
      async (err: unknown) => {
        if ((err as { code?: unknown } | null)?.code === "unsaved") await note(paying, "");
        throw err;
      }
    );
    let answered = false;
    const known = work.then(() => true, (err: unknown) => ((err as { code?: unknown } | null)?.code === "unsaved" ? true : notKnown(err) ? null : false));
    void known.then(() => (answered = true));
    const paid = await answersWithin(work, input.payWaitMs ?? PAY_WAIT_MS).catch((err: unknown) => {
      if (!answered && err instanceof PurchaseError && err.code === "unclear") void known.then((went) => went !== null && input.late?.(went));
      throw notKnown(err) ? unclear() : err;
    });
    paidSats += leg.sats;
    sent.add(leg.hash);
    if (typeof paid.preimage === "string" && HEX64.test(paid.preimage)) proofs.push(paid.preimage);
    let settled = false;
    for (let attempt = 0; attempt < (input.tries ?? 15) && !settled; attempt++) {
      if (attempt > 0) await wait(1000);
      plan = await client.refresh(listing, plan.order, proofs);
      const now = plan.legs.find((l) => l.hash === first.hash);
      if (!now) throw new PurchaseError("plan", "The seller's service changed the payment plan after a part of it was paid. Nothing more was spent.");
      leg = now;
      settled = leg.status === "settled";
    }
    if (!settled) throw new PurchaseError("not-settled", "The payment was sent, but the seller's service hasn't seen it arrive yet. Ask again from the site in a minute: you won't be charged twice.");
  }
  if (!coordinate || plan.legs.some((l) => l.status !== "settled")) throw new PurchaseError("not-settled", "Not every part of the payment arrived.");
  input.progress?.({ unlocking: true });
  return unlockPaid(client, listing.coordinate, plan.order);
  }
}
