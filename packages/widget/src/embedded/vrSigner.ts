/**
 * VR way in the signer frame (embedded/vrWay.ts): the wallet's and the files' asks a world's kit makes where the person
 * chose BitLogin inside VR at the pairing. Answered from BitLogin's own wallet and files code, in this frame, with this
 * site's grant: the kit draws what comes back. Money and files move only after a `confirm` this frame makes and the
 * kit's press answers (`confirmed`), once, after the press guard and within a minute. Amounts are BitLogin's own
 * reading, never the world's words. What it doesn't do is refused in words.
 */
import { verifyNostrEvent, type NostrEvent } from "@bitlogin/core/nostr";
import type { HeadlessSigner } from "../headless.js";
import type { PayQuote } from "../ecash/wallet.js";
import type { Listing, UnlockService } from "../pay/listing.js";
import { begunOf, type PaidPart, triedPart, whatBecame } from "../pay/paidPart.js";
import type { Plan, UnlockClient } from "../pay/unlock.js";
import { overPayLimit, PAY_LIMIT } from "../pay/lightning.js";
import { isLocalAddress } from "./permissions.js";
import type { SignerReply, UnsignedForSite } from "./policy.js";
import { describeAsked } from "./careful.js";
import { deletionTargets, keepMoneyFields, VR_OWN_PAGE } from "./vrPost.js";
import { VR_LISTS, VR_SHOWS_BOUGHT_ELSEWHERE } from "./vrWay.js";
import { applyChange, isListAsked, keepersOf, readOwnerList, scopeOf, type GuestChange, type ListScope } from "./guests.js";
import { carryFileAsk, type FileAnswer } from "../drive/fileDoor.js";
import { createConfirmGate, createVrFetchGuard, refuseOtherWays } from "./vrWay.js";
import { paymentBegins, SIGN_OUT_SAVE_MS, SIGN_OUT_WAIT_MS } from "../paymentGate.js";

/** What a VR ask is refused with where it can't be done here: the plain words a world can show. */
export const VR_REFUSED = "Do this on BitLogin's own page.";

type Ask =
  | { t: "walletState"; id: string }
  | { t: "walletReceive"; id: string; sats: number; mint?: string }
  | { t: "walletClaim"; id: string; quote: string }
  | { t: "walletSend"; id: string; invoice: string }
  | { t: "walletToken"; id: string; sats: number }
  | { t: "walletTake"; id: string; token: string }
  | { t: "filesList"; id: string }
  | { t: "fileOpen"; id: string; file: string }
  | { t: "fileSave"; id: string; name: string; type: string; bytes: Uint8Array; private: boolean }
  | { t: "confirmed"; id: string; confirm: string; yes: boolean; file?: string }
  // The careful asks a world makes of any signer, drawn here in place of BitLogin's page where VR way is on.
  | { t: "buy"; id: string; listing: string }
  | { t: "pay"; id: string; invoice: string }
  | { t: "file-save"; id: string; name: string; type: string; bytes: Uint8Array; private: boolean }
  | { t: "file-pick"; id: string }
  // And the two the owner let be drawn here: a note the world proposes, as the signer prepared it, and a world
  // owner's change to a guest or block list.
  | { t: "propose"; id: string; event: UnsignedForSite }
  | { t: "guests"; id: string; world: string; list: unknown; change: GuestChange; key: string; none: boolean };
export const VR_ASKS: ReadonlySet<string> = new Set(["walletState", "walletReceive", "walletClaim", "walletSend", "walletToken", "walletTake", "filesList", "fileOpen", "fileSave", "confirmed"]);
export type VrAsk = Ask;
export const isVrAsk = (ask: { t: string }): ask is Exclude<Ask, { t: "buy" | "pay" | "file-save" | "file-pick" | "propose" | "guests" }> => VR_ASKS.has(ask.t);
/**
 * The careful asks drawn in VR where VR way is on, each through a `confirm`: the wallet's and the files', a note the
 * world proposes and a world owner's lists (the owner's "Yes to both", 2026-11-30). With VR way off they are put on
 * BitLogin's own page, as ever. A tip and a wallet connection are never drawn here: they stay on BitLogin's page.
 */
export const VR_DRAWN: ReadonlySet<string> = new Set(["buy", "pay", "file-save", "file-pick", "propose", "guests"]);
export const isVrDrawn = (ask: { t: string }): boolean => VR_DRAWN.has(ask.t);
const sats = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "sat" : "sats"}`;
const host = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

type Confirming =
  | { what: "pay"; id: string; quoted: PayQuote; sats: number; fee: number }
  | { what: "take"; id: string; token: string; sats: number; mint: string }
  | { what: "save"; id: string; name: string; type: string; bytes: Uint8Array; private: boolean }
  | { what: "buy"; id: string; listing: Listing; plan: Plan; client: UnlockClient; key: string; quotes: Map<string, PayQuote>; paid?: PaidPart[]; /** Held already, bought elsewhere: the press buys nothing and shows nothing. */ held?: true; /** The order was kept from an earlier try. */ begun?: true }
  | { what: "pick"; id: string; files: string[] }
  | { what: "sign"; id: string; event: UnsignedForSite }
  | { what: "delete"; id: string; ids: string[]; reason: string }
  | { what: "list"; id: string; world: string; scope: ListScope; after: string[]; replaces: { id: string; created_at: number } | null; ask: { world: string; change: GuestChange; key: string; list: unknown | null } };

/** In VR, for what its seller has stopped selling and this person has paid a part of. */
const STOPPED = "You've paid part of this, and it still counts. Its seller has stopped selling it, and you can still finish. To pay the rest, step out of VR and buy it again: you pay only what's left.";
/** In VR, once money went into an order that is over for good. Who closed it, when and why, or that they have it from another order, is never said to a world. */
const paidNotFinished = (paid: string): string => `You paid ${paid} toward this, and it can't be finished. Don't pay again. Look under Purchases on BitLogin's own page.`;
/** In VR, for whatever isn't sold to this person now: also where they have it already, which a world is never told. */
const NOT_HERE = "This can't be bought here right now. Nothing was spent. Look under Purchases on BitLogin's own page.";

/**
 * The world's own description file (`/.well-known/nswp.json`), read whether VR way is on or not: `site` is the frame's
 * own word for the world it is in. Null where it can't be read.
 */
export function readWorldFile(site: string): Promise<unknown> {
  const inner = plainFetch ?? (typeof globalThis.fetch === "function" ? globalThis.fetch.bind(globalThis) : null);
  return inner ? guard.readWorldFile(inner, site) : Promise.resolve(null);
}

/** One request to a file server, as BitLogin's worker wrote it, for a site's own folder (drive/fileDoor.ts). */
export function carryFile(ask: unknown): Promise<FileAnswer | null> {
  return plainFetch ? carryFileAsk(ask, plainFetch, isLocalAddress(location.origin)) : Promise.resolve(null);
}

/** The fetch guard, installed once over this frame's own `fetch`: every https request goes through it, VR way or not. */
const guard = createVrFetchGuard(typeof location === "undefined" ? "" : location.origin);
let installed = false;
/** The frame's `fetch` as it was before the guard: kept for the world's file and for carried files (above), and for nothing else. */
let plainFetch: typeof fetch | null = null;
export function installVrGuard(): void {
  if (installed || typeof globalThis.fetch !== "function") return;
  installed = true;
  plainFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = guard.wrap(globalThis.fetch.bind(globalThis));
  // Every other way under connect-src, refused outright: this frame's own code uses none of them.
  refuseOtherWays(globalThis as unknown as Record<string, unknown>);
}

export function createVrHandler(deps: {
  signer: () => HeadlessSigner | null;
  site: () => string;
  say: (reply: SignerReply) => void;
  /** The account signed in here, and the selling services BitLogin knows. */
  pubkey?: () => string | null;
  services?: () => readonly UnlockService[];
  /** A receipt this purchase ended in, checked by the signer as one from BitLogin's page is, and kept if it is good. */
  tookReceipt?: (receipt: NostrEvent, listing: string) => boolean;
  /** Whether a world owner's lists are drawn here. `VR_LISTS`, unless a test says otherwise. */
  lists?: () => boolean;
  /** Whether a receipt for something bought elsewhere may be shown here. `VR_SHOWS_BOUGHT_ELSEWHERE`, unless a test says otherwise. */
  showsElsewhere?: () => boolean;
  /**
   * Whether this frame already holds a good receipt for the listing, as BitLogin's page handed it (it hands none
   * where the person turned "Tell worlds what I own" off). In VR the frame can't read that switch itself.
   */
  holds?: (listing: string) => boolean;
  /** How long the wallet is waited for on one payment. `PAY_WAIT_MS`, unless a test says otherwise. */
  payWaitMs?: number;
}) {
  installVrGuard();
  type Wallet = ReturnType<typeof import("../ecash/wallet.js").createEcashWallet>;
  type Files = ReturnType<typeof import("../drive/files.js").createFiles>;
  let wallet: Wallet | null = null;
  let files: Files | null = null;
  let servers: string[] = [];
  const fundings = new Map<string, Awaited<ReturnType<Wallet["fund"]>>>();
  const gate = createConfirmGate<Confirming>();
  const refuse = (id: string, words = VR_REFUSED) => deps.say({ t: "refused", id, words });
  /** The selling services BitLogin itself knows, by address: never one a world or a listing named. */
  const sellers = () => (deps.services?.() ?? []).map((service) => service.endpoint);
  /** The guard is told the person's own mints and servers, as BitLogin read them, and nothing a world said. */
  const listsOn = () => deps.lists?.() ?? VR_LISTS;
  /** The world's own file is reached only where its lists are drawn here at all. */
  const ownSite = () => (listsOn() ? { site: deps.site() } : {});
  const reach = (on: boolean) => guard.set(on ? { vr: true, signedIn: !!deps.signer(), mints: wallet?.state().mints ?? [], servers, services: sellers(), ...ownSite() } : null);
  /** The most a site may ask for at once with no receipt, kept with the account: read at most once a minute. */
  let limit: { sats: number; at: number } | null = null;
  const payLimit = async (h: HeadlessSigner): Promise<number> => {
    if (limit && Date.now() - limit.at < 60_000) return limit.sats;
    limit = { sats: await h.pay.settings().then((s) => s.limitSats).catch(() => PAY_LIMIT.default), at: Date.now() };
    return limit.sats;
  };
  /**
   * The payments under way in this frame, and when each stops being waited for: a sign-out waits for them, here and in
   * every other of BitLogin's pages (paymentGate.ts), and lets no new one begin.
   */
  /** What the phone is being told: signing out lets the worker go, which would lose it. */
  const telling = new Set<Promise<void>>();
  const underWay = new Map<object, { over: Promise<void>; until: number }>();
  let signingOut = 0;
  const SIGNING_OUT = "You're signing out of BitLogin, so nothing was paid. Sign in again to pay.";
  /** Run a payment as one: `seen` is given each of the wallet's own, which may outlast the answer the world is given. */
  const asPayment = async (id: string, run: (seen: <T>(work: Promise<T>) => Promise<T>) => Promise<void>): Promise<void> => {
    const end = signingOut ? null : await paymentBegins();
    if (!end || signingOut) return end?.(), refuse(id, SIGNING_OUT);
    const works: Promise<unknown>[] = [];
    const what = {};
    const answered = run((work) => (works.push(work), work));
    const over = answered.catch(() => undefined).then(() => Promise.allSettled(works)).then(() => Promise.allSettled([...telling])).then(() => {
      underWay.delete(what);
      end();
    });
    underWay.set(what, { over, until: Date.now() + SIGN_OUT_WAIT_MS + SIGN_OUT_SAVE_MS });
    return answered;
  };
  /** Sats a paid invoice bought, being added: a sign-out waits for it too, and it is never refused, as it is paid. */
  const adding = async (): Promise<() => void> => {
    const end = signingOut ? null : await paymentBegins();
    const what = {};
    let added = () => {};
    underWay.set(what, { over: new Promise<void>((done) => (added = done)), until: Date.now() + SIGN_OUT_WAIT_MS + SIGN_OUT_SAVE_MS });
    return () => {
      underWay.delete(what);
      added();
      end?.();
    };
  };
  /** The phone is told what left the wallet, after the world: it never slows the answer, and blocks nothing. */
  const tellPhone = (h: HeadlessSigner, spent: number) => {
    if (spent <= 0) return;
    const told: Promise<void> = new Promise<void>((done) => setTimeout(done, 0)).then(async () => void (await h.vrNotice(spent))).catch(() => {}).finally(() => telling.delete(told));
    telling.add(told);
  };

  const openWallet = async (h: HeadlessSigner): Promise<Wallet> => {
    const { createEcashWallet } = await import("../ecash/wallet.js");
    // The mints come from the wallet's own record, read again each time (one added on BitLogin's page since is
    // seen), and before any mint is asked.
    const state = await h.ecash.load();
    guard.set({ vr: true, signedIn: true, mints: state.mints, servers, services: sellers(), ...ownSite() });
    const w = wallet ?? createEcashWallet(h.ecash);
    await w.open({ check: false });
    wallet = w;
    return w;
  };
  const openFiles = async (h: HeadlessSigner): Promise<Files> => {
    if (files) return files;
    const { createFiles } = await import("../drive/files.js");
    servers = await h.drive.servers().then((s) => (Array.isArray(s) ? s : ((s as { mine?: string[] })?.mine ?? []))).catch(() => []);
    reach(true);
    // No storage is paid for from VR: a server that charges asks on BitLogin's page.
    const f = createFiles(h.drive, { confirmPay: async () => false });
    await f.open();
    files = f;
    return f;
  };
  const walletState = (w: Wallet) => {
    const s = w.state();
    return { t: "wallet-state" as const, balance: w.balance(), mints: s.mints.map((mint) => ({ mint, sats: s.tokens.filter((t) => t.mint === mint).reduce((n, t) => n + t.proofs.reduce((m, p) => m + p.amount, 0), 0) })) };
  };

  /** An invoice the wallet is asked to pay, by the kit's own screen or by the world: put as a `confirm`. */
  const askPay = async (h: HeadlessSigner, id: string, invoice: string) => {
    const w = await openWallet(h);
    const quoted = await w.quote(invoice);
    // "Within your limits": more than a site may ask for at once is BitLogin's own page's to pay.
    const most = await payLimit(h);
    if (overPayLimit(quoted.amount, most)) return refuse(id, `That is over the ${sats(most)} a site may ask for at once. Do this on BitLogin's own page.`);
    // With what the mint takes for itself: it leaves the wallet too.
    const fee = quoted.feeReserve + (await w.mintFees(quoted.mint, [quoted.amount]).catch(() => 0));
    const c = { what: "pay" as const, id, quoted, sats: quoted.amount, fee };
    return deps.say({ t: "confirm", id, confirm: gate.issue(c), what: "pay", sats: quoted.amount, fee } as SignerReply);
  };
  const askSave = async (h: HeadlessSigner, ask: { id: string; name: string; type: string; bytes: Uint8Array; private: boolean }) => {
    await openFiles(h);
    const c = { what: "save" as const, id: ask.id, name: ask.name, type: ask.type, bytes: ask.bytes, private: ask.private };
    return deps.say({ t: "confirm", id: ask.id, confirm: gate.issue(c), what: "save", name: ask.name, size: ask.bytes.length, private: ask.private } as SignerReply);
  };
  const listFiles = async (h: HeadlessSigner) => {
    const state = await (await openFiles(h)).open();
    return state.folders.flatMap((folder) => (folder.files ?? []).map((file) => ({ id: file.id, name: file.name, size: file.size, type: file.type, private: !!file.key, folder: folder.name })));
  };

  /**
   * A world asked to buy a listing (docs/paying.md), as BitLogin's page runs it and with its checks, in this frame:
   * the listing fetched and read, a receipt already held never charged for again, the plan held to what the seller
   * wrote, and each part quoted by the mint before a word is shown. What is shown is BitLogin's own reading.
   */
  const askBuy = async (h: HeadlessSigner, id: string, coordinate: string) => {
    const me = deps.pubkey?.() ?? null;
    const services = deps.services?.() ?? [];
    if (!me || services.length === 0) return refuse(id);
    const [{ bestReceipt, readListing, readReceipt, receiptGood, underFloor, LEAST_PRICE_SATS }, { createUnlockClient, holdToListing, newOrderKey }, { receiptClosed }] = await Promise.all([import("../pay/listing.js"), import("../pay/unlock.js"), import("../pay/closed.js")]);
    reach(true);
    const site = deps.site();
    const keys = { pubkey: me, auth: (req: { url: string; method: "GET" | "POST"; payload?: string }) => h.pay.auth(req), open: (from: string, sealed: string) => h.nip44Decrypt(from, sealed) };
    const clients = services.map((service) => ({ service, client: createUnlockClient(service, keys) }));
    const policiesSoon = Promise.all(clients.map(({ client }) => client.policy().catch(() => null)));
    const now = () => Date.now() / 1000;
    /**
     * Held already. Bought through this world: handed over, as `have` would. Bought elsewhere: handed over the same
     * way, as on a screen, with no question, no notice and no count (2026-12-04, the owner: nothing a flat screen does
     * is capped in VR), where this frame already holds that receipt from BitLogin's page, which is how the person's
     * "Tell worlds what I own" reaches VR. Otherwise, or with the switch `VR_SHOWS_BOUGHT_ELSEWHERE` off, the world is
     * told nothing of it: the ask goes on exactly as for something not held (false: carry on), and the press at its
     * end buys nothing.
     */
    let heldElsewhere = false;
    const have = (receipt: NostrEvent, via: string, _title: string): boolean => {
      if (via === site && deps.tookReceipt?.(receipt, coordinate)) {
        deps.say({ t: "bought", id, receipt } as SignerReply);
        return true;
      }
      if ((deps.showsElsewhere?.() ?? VR_SHOWS_BOUGHT_ELSEWHERE) && deps.holds?.(coordinate) && deps.tookReceipt?.(receipt, coordinate)) {
        deps.say({ t: "bought", id, receipt } as SignerReply);
        return true;
      }
      heldElsewhere = true;
      return false;
    };
    const all = await h.pay.receipts();
    const mine = all.receipts.map((item) => ({ receipt: readReceipt(item.event, services), via: item.via, title: item.title })).filter((item) => item.receipt?.buyer === me);
    const held = bestReceipt(mine.filter((item) => item.receipt!.listing === coordinate && !receiptClosed(all.heard, item.receipt!)).map((item) => item.receipt!), { buyer: me, listing: coordinate, now: now() });
    // One last heard to be closed isn't handed over: the service is asked below, and what it says now stands.
    if (held) {
      const item = mine.find((entry) => entry.receipt!.event.id === held.event.id);
      if (have(held.event, item?.via ?? "", item?.title ?? "")) return;
    }

    const policies = await policiesSoon;
    const testRelays = typeof document !== "undefined" && isLocalAddress(location.origin) ? (document.documentElement.dataset.listingRelays ?? "").split(",").map((url) => url.trim()).filter(Boolean).slice(0, 3) : [];
    const found = await h.pay.listing(coordinate, [...testRelays, ...policies.flatMap((policy) => policy?.relays ?? [])]);
    const listing = readListing(found.event, coordinate, services);
    if (!listing && readListing(found.event, coordinate, services, true)) {
      // Its seller has stopped selling it. Where a part was paid the rest may still be: on BitLogin's own page.
      const begun = (await h.pay.settings().catch(() => null))?.orders.find((order) => order.listing === coordinate && order.paid?.length);
      return refuse(id, begun ? STOPPED : NOT_HERE);
    }
    if (!listing) return refuse(id, found.event ? "This world asked to sell something BitLogin can't check: its listing isn't signed by its seller, or names a service BitLogin doesn't buy from. Nothing was spent." : found.answered ? "This world asked to sell something no relay knows of. Nothing was spent." : "No relay answered just now, so this couldn't be looked up. Nothing was spent.");
    // Its price is divided between several people, one of them the world: who that is, is read from the world's own
    // address, which this frame doesn't reach.
    if (listing.shared) return refuse(id, "This is sold with its price shared between several people. Do this on BitLogin's own page.");
    if (underFloor(listing)) return refuse(id, `This is listed at ${sats(listing.priceSats)}, under the ${sats(LEAST_PRICE_SATS)} that is the least anything in a world is sold for. Nothing was spent.`);
    const at = clients.findIndex(({ service }) => service.pubkey === listing.service.pubkey);
    const policy = policies[at];
    if (!policy) return refuse(id, `${host(listing.service.endpoint)}, which sells this, didn't answer. Nothing was spent.`);
    // A test service's pretend sats are tried on BitLogin's own page, on a test copy, and never here.
    if (policy.sandbox) return refuse(id, "This names a test service, which is tried only on BitLogin's own page. Nothing was spent.");
    const client = clients[at]!.client;

    // The service's own record of this account's receipts: one bought on another device is found here, and kept.
    // Where it can't be asked, that is said and nothing is sold: something already bought isn't charged for again.
    const { rows: theirs, heard, closed } = await client.bought(coordinate);
    const news = heard.filter((one) => one.closed || all.heard?.some((had) => had.order === one.order && had.closed));
    if (news.length) void h.pay.keep([], news).catch(() => null);
    // They had it, and it can't be opened any more: the world is told what it is told of anything not sold to them now.
    if (closed) return refuse(id, NOT_HERE);
    const already = theirs.find((row) => row.status === "active" && receiptGood(row.receipt, { buyer: me, listing: listing.coordinate, now: now() }));
    if (already) {
      await h.pay.keep([{ event: already.receipt.event, title: listing.title, via: "" }]).catch(() => null);
      if (have(already.receipt.event, "", listing.title)) return;
    }

    const w = await openWallet(h);
    // A purchase begun before is taken up again, by the order BitLogin kept the id of: never a second order beside
    // one that is open, and never a second charge for a part that was paid.
    // Unread, nothing is sold: what was begun, or paid of it, could be paid for twice.
    const settings = await h.pay.settings().catch((err: unknown) => ({ limitSats: PAY_LIMIT.default, orders: null, err }));
    limit = { sats: settings.limitSats, at: Date.now() };
    /**
     * In VR a purchase is held to the limit a payment has, by its whole price: what was paid of it already doesn't
     * bring it under. Read anew for each, so that a limit just raised counts at once; unread, the default holds.
     */
    const tooDear = (price: number, begun: boolean): boolean => {
      if (!overPayLimit(price, settings.limitSats)) return false;
      refuse(id, `This costs ${sats(price)}. In VR a purchase can be up to ${sats(settings.limitSats)}. ${begun ? "Anything you paid toward it stays counted: finish it under Purchases on BitLogin's own page" : "Buy it on BitLogin's own page"}, or raise your limit there.`);
      return true;
    };
    // By the listing's price first, before the service is asked to make an order or to look at one.
    const begunHere = settings.orders?.some((o) => o.listing === listing.coordinate && o.service === listing.service.endpoint) ?? true;
    if (tooDear(listing.priceSats, begunHere)) return;
    if (!settings.orders) throw settings.err;
    let open = begunOf(settings.orders, listing.coordinate, listing.service.endpoint);
    let plan: Plan | null = null;
    let known: Awaited<ReturnType<typeof whatBecame>> = { paid: [], open: [] };
    try {
      if (open) {
        const at = open;
        known = await whatBecame(at, { ask: (mint, quote) => w.ended(mint, quote), notePaid: (part) => h.pay.notePaid(at.order, part) });
        plan = await client.resume(listing, at.order, known);
      }
      if (open && !plan) {
        await h.pay.dropOrder(open.order).catch(() => null);
        open = null;
      }
      // One begun elsewhere, with money in it, is finished here and never paid for twice.
      plan ??= await client.resume(listing);
    } catch (err) {
      // That they have it is never said to a world.
      const why = (err as { serviceCode?: string })?.serviceCode;
      if (why === "already_owned") return refuse(id, NOT_HERE);
      if ((err as { code?: string })?.code === "closed") {
        const went = Math.max(...[known.paid, open?.paid ?? []].map((parts) => parts.reduce((sum, part) => sum + part.sats, 0)));
        return refuse(id, went > 0 ? paidNotFinished(sats(went)) : NOT_HERE);
      }
      if (why === "paid_twice") return refuse(id, "This can't be finished here. Don't pay again. Look under Purchases on BitLogin's own page.");
      if ((err as { code?: string })?.code === "amount") return refuse(id, (err as Error).message);
      if ((err as { code?: string })?.code !== "withdrawn") throw err;
      if (open) await h.pay.dropOrder(open.order).catch(() => null);
      return refuse(id, `${open?.title || listing.title} was withdrawn by its seller, and can't be finished. Anything you paid toward it went to the seller or to ${host(listing.service.endpoint)}, and can't be taken back from here: ask the seller.`);
    }
    const key = open?.key ?? newOrderKey();
    try {
      plan ??= await client.quote(listing, key, "");
    } catch (err) {
      // The real service won't quote something kept for good to a buyer who already holds it (`already_owned`). Said
      // to the world as anything not on sale is said, never as "you have this".
      if ((err as { code?: string })?.code === "amount") return refuse(id, (err as Error).message);
      // The same words where it really isn't on sale: by other words a world could tell who has it.
      const why = (err as { serviceCode?: string })?.serviceCode;
      if (heldElsewhere || (err as { code?: string })?.code === "closed" || why === "already_owned" || ((err as { code?: string })?.code === "sold" && !why)) return refuse(id, NOT_HERE);
      throw err;
    }
    // And by the order's own: one begun when it cost more.
    if (tooDear(plan.totalSats, !!open || plan.legs.some((leg) => leg.status === "settled"))) return;
    // What has to be said before the rest is paid is said on BitLogin's own page: the world draws the question here.
    if (plan.paused) return refuse(id, "You've paid part of this, and it still counts. It can't be made right now. Look under Purchases later.");
    if (plan.stopped) return refuse(id, STOPPED);
    if (plan.agreed) return refuse(id, "You've paid part of this, and it still counts. To pay the rest, step out of VR and buy it again: you pay only what's left.");
    holdToListing(plan, listing, { client: "", ...(me ? { buyer: me } : {}), fee: policy.fee });

    // What each unpaid part costs to send, from the mint: before anything is spent, and before anything is shown.
    if (w.state().mints.length === 0) return refuse(id, "You have no ecash wallet yet. Add a mint on BitLogin's own page first.");
    const due = plan.legs.filter((leg) => leg.status !== "settled");
    const quotes = new Map<string, PayQuote>();
    let fees = 0;
    for (const leg of due) {
      // Every part from one mint: the one the first is quoted at.
      const quoted = await w.quote(leg.invoice, [...quotes.values()][0]?.mint);
      if (quoted.amount !== leg.sats) return refuse(id, "The seller's service answered with a payment plan that doesn't match what was asked. Nothing was spent.");
      quotes.set(leg.hash, quoted);
      fees += quoted.feeReserve;
    }
    const owed = due.reduce((sum, leg) => sum + leg.sats, 0);
    const mint = [...quotes.values()][0]?.mint;
    // What the mint takes for itself, and what that mint holds free: sats at another one can't be used for it.
    if (mint) fees += await w.mintFees(mint, due.map((leg) => leg.sats));
    const free = mint ? w.free(mint) : 0;
    if (owed > 0 && free < owed + fees) return refuse(id, `This needs up to ${sats(owed + fees)}, and you hold ${sats(free)}${w.balance() > free ? ` that ${host(mint!)} can use for it` : ""}. Add sats, then ask again.`);
    const seller = await h.pay.profile(listing.seller).catch(() => ({ name: "" }));
    const c = { what: "buy" as const, id, listing, plan, client, key, quotes, ...(heldElsewhere ? { held: true as const } : {}), ...(open ? { begun: true as const, paid: known.paid } : {}) };
    return deps.say({
      t: "confirm",
      id,
      confirm: gate.issue(c),
      what: "buy",
      title: listing.title,
      seller: seller.name,
      sellerKey: listing.seller,
      // What is still to pay, the whole price, and the most the mint may keep for routing.
      sats: owed,
      total: plan.totalSats,
      fee: fees,
      service: host(listing.service.endpoint),
      mint: host(mint ?? ""),
      lasts: listing.termSeconds ?? 0,
      lines: plan.legs.map((leg) => ({ role: leg.role, sats: leg.sats, paid: leg.status === "settled", ...(leg.label ? { label: leg.label } : {}) }))
    } as SignerReply);
  };
  /** Paid, and only the wallet's own copy couldn't be written (ecash/wallet.ts). */
  const unsaved = (err: unknown) => (err as { code?: unknown } | null)?.code === "unsaved";
  /**
   * The press on an invoice. Where the mint doesn't say whether it was paid, in time or at all, that is what is said:
   * never the mint's own error, which reads as "nothing went". The payment itself goes on, and the phone is told if it
   * was paid after all. Answered `refused` with words, the one answer today's kit shows the person words from.
   */
  const finishPay = (h: HeadlessSigner, id: string, quoted: PayQuote) => asPayment(id, async (seen) => {
    const { answersWithin, NEVER_ASKED, PAY_WAIT_MS } = await import("../pay/unlock.js");
    const w = await openWallet(h);
    const work = seen(w.pay(quoted));
    try {
      const paid = await answersWithin(work, deps.payWaitMs ?? PAY_WAIT_MS);
      // What left the wallet, fee and all, as the wallet's own history says it.
      tellPhone(h, paid.paid + paid.fee);
      return deps.say({ t: "paid", id, ...(paid.preimage ? { preimage: paid.preimage } : {}) } as SignerReply);
    } catch (err) {
      const code = String((err as { code?: unknown } | null)?.code ?? "");
      if (NEVER_ASKED.includes(code)) throw err;
      // Paid, and only the wallet's own copy couldn't be written: the world hears that it was paid.
      if (unsaved(err)) {
        tellPhone(h, quoted.amount);
        return deps.say({ t: "paid", id } as SignerReply);
      }
      work.then((paid) => tellPhone(h, paid.paid + paid.fee), (after) => unsaved(after) && tellPhone(h, quoted.amount));
      return refuse(id, "Your mint didn't say whether this was paid. Check your wallet in a few minutes before you pay it again.");
    }
  });
  /** The press on a purchase: the order written down first, each part paid, the receipt kept, then the world told. */
  const finishBuy = async (h: HeadlessSigner, id: string, c: Extract<Confirming, { what: "buy" }>) => {
    // Held already, bought elsewhere: nothing is bought again, and the world is shown nothing of it.
    if (c.held) return refuse(id);
    return asPayment(id, (seen) => buyIt(h, id, c, seen));
  };
  const buyIt = async (h: HeadlessSigner, id: string, c: Extract<Confirming, { what: "buy" }>, seen: <T>(work: Promise<T>) => Promise<T>) => {
    const { completePurchase, paidAndOver, restUnclear } = await import("../pay/unlock.js");
    const { listing, plan, client } = c;
    const site = deps.site();
    const w = await openWallet(h);
    try {
      await h.pay.keepOrder({ listing: listing.coordinate, order: plan.order, key: c.key, service: listing.service.endpoint, title: listing.title, via: site, client: "" });
    } catch {
      return refuse(id, "This purchase couldn't be written down first, so nothing was paid. Ask again.");
    }
    let spent = 0;
    /** Whether the purchase has ended, one way or another: a payment that arrives later is told to the phone by itself. */
    let over = false;
    try {
      const bought = await completePurchase({
        ...(deps.payWaitMs ? { payWaitMs: deps.payWaitMs } : {}),
        client,
        listing,
        plan,
        paid: c.paid ?? [],
        notePaid: (part) => h.pay.notePaid(plan.order, part),
        pay: async (leg) => {
          const quoted = c.quotes.get(leg.hash) ?? (await w.quote(leg.invoice));
          if (quoted.amount !== leg.sats) throw new Error("A part of the payment plan changed. Nothing more was spent.");
          await h.pay.noteTried(plan.order, triedPart(leg, quoted)).catch(() => {
            throw new Error("This payment couldn't be written down first, so it wasn't made.");
          });
          const paid = await seen(w.pay(quoted as never)).catch((err: unknown) => {
            if (unsaved(err)) tellPhone(h, leg.sats);
            throw err;
          });
          if (over) tellPhone(h, paid.paid + paid.fee);
          else spent += paid.paid + paid.fee;
          return paid;
        }
      });
      // Kept before the world hears of it: in this browser first, then on the account's relays.
      await h.pay.keep([{ event: bought.receipt.event, title: listing.title, via: site }]).catch(() => null);
      await h.pay.dropOrder(plan.order).catch(() => null);
      tellPhone(h, spent);
      if (!deps.tookReceipt?.(bought.receipt.event, listing.coordinate)) return refuse(id, "It is paid, and its receipt is kept with your account. Ask again from the world.");
      return deps.say({ t: "bought", id, receipt: bought.receipt.event, ...(bought.delivery ? { delivery: bought.delivery } : {}) } as SignerReply);
    } catch (err) {
      over = true;
      tellPhone(h, spent);
      // What was noted as paid goes to the account's relays now, for another device.
      void h.pay.settings().catch(() => null);
      const e = err as { name?: string; code?: string; message?: string; paidSats?: number; cause_?: { code?: string; message?: string } };
      // Stopped after money went: said plainly, with how much, that there is no receipt yet, and how it is finished.
      const before = plan.legs.reduce((sum, leg) => sum + (leg.status === "settled" ? leg.sats : 0), 0);
      const allPaid = before + (e?.name === "PartPaidError" ? (e.paidSats ?? 0) : 0);
      const cause = (e?.name === "PartPaidError" ? e.cause_ : err) as { code?: string; serviceCode?: string } | undefined;
      if (allPaid > 0 && (cause?.code === "closed" || cause?.serviceCode === "already_owned" || cause?.serviceCode === "paid_twice")) return refuse(id, paidNotFinished(sats(allPaid)));
      const ended = e?.name === "PartPaidError" ? paidAndOver(e.cause_, allPaid, plan.order, sats) : null;
      if (ended) return refuse(id, ended.replace("under Purchases", "under Purchases on BitLogin's own page"));
      if (e?.name === "PartPaidError" && e.cause_?.code === "unclear") return refuse(id, restUnclear(sats(e.paidSats ?? 0)));
      if (e?.name === "PartPaidError") return refuse(id, `${sats(e.paidSats ?? 0)} of this was paid, and the rest didn't go. You have no receipt yet, and what was paid can't be taken back from here. It is kept under Purchases on BitLogin's own page as not finished: finish it there, or ask again. What was paid is counted, and never charged twice.`);
      if (e?.code === "receipt" || e?.code === "delivery") return refuse(id, `${e.message} It is kept under Purchases on BitLogin's own page as not finished.`);
      // Not known to be paid, and not known not to be: the order is kept (unlock.ts, "unclear").
      if (e?.code === "unclear") return refuse(id, String(e.message).slice(0, 300));
      // Nothing went, now or before: the order need not be remembered. One that money ever went into is kept, and so
      // is one kept from an earlier try: what became of that payment may still not be known.
      if (!c.begun && plan.legs.every((leg) => leg.status !== "settled")) await h.pay.dropOrder(plan.order).catch(() => null);
      if (cause?.code === "closed") return refuse(id, NOT_HERE);
      return refuse(id, String(e?.message || "That didn't work, and nothing was paid.").slice(0, 300));
    }
  };

  /**
   * A note the world proposes (a profile, a deletion, a relay list), as the signer prepared it: put in BitLogin's own
   * words (careful.ts), never the world's. A profile is shown as what would change against the one relays hold now.
   */
  const askSign = async (h: HeadlessSigner, id: string, proposed: UnsignedForSite) => {
    let event = proposed;
    // In VR the world draws the question and presses the answer, so each kind is held to a floor a world can't talk
    // past (vrPost.ts), by the worker, before a word is shown and again where it is signed.
    if (event.kind === 5) {
      // A deletion: only notes posted through this world, which the worker itself fetches and reads. Never an `a`.
      const ids = deletionTargets(event.tags);
      if (!ids) return refuse(id, VR_OWN_PAGE);
      const found = await h.vrDelete(ids, event.content, true);
      const words = describeAsked(event);
      return deps.say({ t: "confirm", id, confirm: gate.issue({ what: "delete", id, ids, reason: event.content }), what: "sign", title: words.title, warning: words.warning, words: found.lines } as SignerReply);
    }
    let current: string | null | undefined;
    if (event.kind === 0) {
      // A profile: shown as what would change, and where money and the verified name point are kept as they are.
      const read = await Promise.race([h.profileContent(), new Promise<null>((done) => setTimeout(() => done(null), 5000))]).catch(() => null);
      if (!read?.answered) return refuse(id, `Your profile as it is now couldn't be read, so it can't be changed from here. Try again, or ${VR_OWN_PAGE[0]!.toLowerCase()}${VR_OWN_PAGE.slice(1)}`);
      current = read.content ?? "{}";
      const kept = keepMoneyFields(event.content, current);
      if (kept === null) return refuse(id, VR_OWN_PAGE);
      event = { ...event, content: kept };
    }
    await h.vrProposeCheck(event);
    const words = describeAsked(event, current);
    return deps.say({ t: "confirm", id, confirm: gate.issue({ what: "sign", id, event }), what: "sign", title: words.title, warning: words.warning, words: words.lines } as SignerReply);
  };
  /**
   * A world's owner asked to change one person on its guest list or block list, as BitLogin's page checks it: that
   * this account keeps the world, by the world's own file at its own address, and that the list handed over is the
   * newest relays hold. The new list is built and signed by BitLogin, never by the world.
   */
  const askList = async (h: HeadlessSigner, ask: Extract<Ask, { t: "guests" }>) => {
    const me = deps.pubkey?.() ?? null;
    const site = deps.site();
    const stop = (words: string) => refuse(ask.id, words);
    if (!me || !listsOn()) return refuse(ask.id);
    reach(true);
    const { world, change, key } = ask;
    const list = ask.list ?? null;
    const scope = scopeOf(change);
    let manifest: unknown = null;
    try {
      const response = await fetch(`${site}/.well-known/nswp.json`, { credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" });
      manifest = response.ok ? await response.json() : null;
    } catch {
      manifest = null;
    }
    const keeps = keepersOf(manifest, site, world);
    if (!keeps) return stop("This site's own file doesn't say it is that world, so its list can't be changed from here. Nothing was changed.");
    if (!keeps.keepers.includes(me)) return stop("This account doesn't keep that world's lists, by the world's own file. Nothing was changed.");
    if (key === me) return stop("You keep this world: you can't be put on or taken off its lists. Nothing was changed.");
    const handed = list ? readOwnerList(list, { root: [me] }) : null;
    if (list && (!handed?.ok || handed.subject !== world || handed.scope !== scope)) return stop("The list this world handed over isn't your list for it. Nothing was changed.");
    const [newest, person] = await Promise.all([h.guests.find(world, scope).catch(() => ({ event: null, answered: false })), h.pay.profile(key).catch(() => ({ name: "" }))]);
    const given = list as { id?: string; created_at?: number } | null;
    if (newest.event && (!given || newest.event.id !== given.id) && (!given || newest.event.created_at >= (given.created_at ?? 0))) return stop("There is a newer list for this world than the one it handed over. Ask again from the world. Nothing was changed.");
    const after = applyChange(handed?.ok ? handed.entries : [], change, key);
    if (!after) return stop("That changes nothing: they are already as asked. Nothing was changed.");
    const name = person.name || "an account with no name";
    const place = keeps.d;
    const kind = scope === "user-allow" ? "guest" : "block";
    const starting = !list;
    const words = [
      `${name} (${key.slice(0, 8)}…${key.slice(-4)})`,
      `Your ${kind} list for ${place} will name ${after.length} ${after.length === 1 ? "person" : "people"}.`,
      // No list was handed over: starting one is said, so a relay that was down can't wipe a list unseen.
      ...(starting ? [`No ${kind} list for ${place} was found${newest.answered ? "" : ", and no relay answered"}. This starts a new one, naming only ${name}.`] : [])
    ];
    const c = { what: "list" as const, id: ask.id, world, scope, after, replaces: given ? { id: String(given.id), created_at: Number(given.created_at) } : null, ask: { world, change, key, list } };
    return deps.say({
      t: "confirm",
      id: ask.id,
      confirm: gate.issue(c),
      what: "list",
      title: { allow: `Let ${name} into ${place}?`, unallow: `Take ${name} off the list for ${place}?`, block: `Block ${name} from ${place}?`, unblock: `Unblock ${name} in ${place}?` }[change],
      words,
      ...(starting ? { starting: true } : {})
    } as SignerReply);
  };

  return {
    /** Once this frame's payments are over, or have been waited for long enough. None begins meanwhile. */
    async paymentsOver(): Promise<void> {
      if (underWay.size === 0) return;
      signingOut++;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const all = [...underWay.values()];
        const late = new Promise<void>((done) => (timer = setTimeout(done, Math.max(0, Math.max(...all.map((one) => one.until)) - Date.now()))));
        await Promise.race([Promise.all(all.map((one) => one.over)), late]);
      } finally {
        clearTimeout(timer);
        signingOut--;
      }
    },
    /** Forget what this frame held for VR way: the person turned it off, or the grant went. */
    reset() {
      wallet = null;
      files = null;
      fundings.clear();
      limit = null;
      reach(false);
    },
    async handle(ask: Ask): Promise<void> {
      const h = deps.signer();
      if (!h) return refuse(ask.id);
      try {
        if (ask.t === "walletState") return deps.say({ ...walletState(await openWallet(h)), id: ask.id } as SignerReply);
        if (ask.t === "walletReceive") {
          const w = await openWallet(h);
          const mint = ask.mint ?? w.state().mints[0];
          if (!mint || !w.state().mints.includes(mint)) return refuse(ask.id, "Add a mint on BitLogin's own page first.");
          const funding = await w.fund(mint, ask.sats);
          fundings.set(funding.quote, funding);
          return deps.say({ t: "invoice", id: ask.id, invoice: funding.invoice, quote: funding.quote, sats: funding.amount } as SignerReply);
        }
        if (ask.t === "walletClaim") {
          const w = await openWallet(h);
          const funding = fundings.get(ask.quote);
          if (!funding) return refuse(ask.id);
          const claimed = await w.claim(funding, undefined, adding);
          if (claimed) fundings.delete(ask.quote);
          return deps.say({ ...walletState(w), id: ask.id, claimed } as SignerReply);
        }
        if (ask.t === "walletSend" || ask.t === "pay") return await askPay(h, ask.id, ask.invoice);
        if (ask.t === "buy") return await askBuy(h, ask.id, ask.listing);
        if (ask.t === "propose") return await askSign(h, ask.id, ask.event);
        if (ask.t === "guests") return await askList(h, ask);
        if (ask.t === "walletToken") return refuse(ask.id);
        if (ask.t === "walletTake") {
          const w = await openWallet(h);
          const { getTokenMetadata } = await import("@cashu/cashu-ts");
          const meta = getTokenMetadata(ask.token) as unknown as { mint: string; amount: number; unit?: string };
          if (!w.state().mints.includes(meta.mint)) return refuse(ask.id, "That token is from a mint you haven't added. Add it on BitLogin's own page first.");
          const c = { what: "take" as const, id: ask.id, token: ask.token, sats: Number(meta.amount), mint: meta.mint };
          return deps.say({ t: "confirm", id: ask.id, confirm: gate.issue(c), what: "take", sats: c.sats, mint: c.mint } as SignerReply);
        }
        if (ask.t === "filesList") return deps.say({ t: "files", id: ask.id, files: await listFiles(h) } as SignerReply);
        if (ask.t === "file-pick") {
          // The one file a world asks the person for: the list is put as a `confirm`, and only the one pressed is given.
          const list = await listFiles(h);
          return deps.say({ t: "confirm", id: ask.id, confirm: gate.issue({ what: "pick", id: ask.id, files: list.map((file) => file.id) }), what: "pick", files: list } as SignerReply);
        }
        if (ask.t === "fileOpen") {
          const f = await openFiles(h);
          const got = await f.get(ask.file);
          return deps.say({ t: "file", id: ask.id, name: got.name, type: got.type, bytes: got.bytes } as SignerReply);
        }
        if (ask.t === "fileSave" || ask.t === "file-save") return await askSave(h, ask);
        // `confirmed`: the kit's press, for a confirm this frame made. What it did is the answer to this press.
        const c = gate.answer(ask.confirm, ask.yes);
        if (!c) return refuse(ask.id, "Nothing was done.");
        if (c.what === "pay") {
          return await finishPay(h, ask.id, c.quoted);
        }
        if (c.what === "buy") return await finishBuy(h, ask.id, c);
        if (c.what === "delete") {
          // Fetched and checked again by the worker, which builds what is signed: the notes it found, and no others.
          const me = deps.pubkey?.() ?? null;
          const done = await h.vrDelete(c.ids, c.reason);
          const signed = done.event;
          const named = signed ? signed.tags.filter((tag) => tag[0] === "e").map((tag) => tag[1]) : [];
          if (!signed || !verifyNostrEvent(signed) || signed.pubkey !== me || signed.kind !== 5 || JSON.stringify(named) !== JSON.stringify(c.ids) || signed.tags.some((tag) => tag[0] === "a")) return refuse(ask.id, "Nothing was done.");
          return deps.say({ t: "signed", id: ask.id, event: signed } as SignerReply);
        }
        if (c.what === "sign") {
          // Signed by this frame's session, exactly as it was put: the worker prepares it again, for this site alone.
          const me = deps.pubkey?.() ?? null;
          const signed = await h.signEvent({ kind: c.event.kind, content: c.event.content, tags: c.event.tags, created_at: Math.floor(Date.now() / 1000) });
          const same = verifyNostrEvent(signed) && signed.pubkey === me && signed.kind === c.event.kind && signed.content === c.event.content && JSON.stringify(signed.tags) === JSON.stringify(c.event.tags) && Math.abs(signed.created_at - Date.now() / 1000) < 600;
          if (!same) return refuse(ask.id, "Nothing was done.");
          return deps.say({ t: "signed", id: ask.id, event: signed } as SignerReply);
        }
        if (c.what === "list") {
          const me = deps.pubkey?.() ?? null;
          const signed = await h.guests.sign(c.world, c.scope, c.after, c.replaces);
          // Passed on only if it is exactly the list the world handed over, with the one change, signed by this account.
          if (!me || !isListAsked(signed, { pubkey: me, ...c.ask, now: Date.now() / 1000 })) return refuse(ask.id, "Nothing was done.");
          return deps.say({ t: "signed", id: ask.id, event: signed } as SignerReply);
        }
        if (c.what === "pick") {
          if (!ask.file || !c.files.includes(ask.file)) return refuse(ask.id, "Nothing was done.");
          const got = await (await openFiles(h)).get(ask.file);
          return deps.say({ t: "file", id: ask.id, name: got.name, type: got.type, bytes: got.bytes } as SignerReply);
        }
        if (c.what === "take") {
          const w = await openWallet(h);
          await w.receive(c.token);
          return deps.say({ ...walletState(w), id: ask.id } as SignerReply);
        }
        const f = await openFiles(h);
        const folder = await f.worldFolder(deps.site());
        const saved = await f.put(folder.id, { name: c.name, type: c.type, bytes: c.bytes }, { private: c.private });
        return deps.say({ t: "file-saved", id: ask.id, name: saved.name, size: saved.size, private: !!saved.key } as SignerReply);
      } catch (err) {
        // Who closed a purchase, when and why is not for a world, wherever it was heard.
        if ((err as { code?: string })?.code === "closed") return refuse(ask.id, NOT_HERE);
        return refuse(ask.id, String((err as Error)?.message || VR_REFUSED).slice(0, 200));
      }
    }
  };
}
