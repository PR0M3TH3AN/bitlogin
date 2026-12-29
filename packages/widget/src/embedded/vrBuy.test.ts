/**
 * Buying in VR, and the careful asks that are the wallet's (docs/vr-way.md): the world's signer frame runs the purchase
 * as BitLogin's page does, and nothing moves before the kit's press on a `confirm` the frame made. Run here against the
 * stand-in selling service and the stand-in mint, with real signatures and the frame's own fetch guard installed.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NostrSigner } from "@bitlogin/core/account";
import { generatePrivateKey } from "@bitlogin/core/crypto";
import { InMemoryKeyValueStore } from "@bitlogin/core/storage";
import { verifyNostrEvent, type NostrEvent, type NostrFilter, type RelayPublishOutcome } from "@bitlogin/core/nostr";
import { loadEcash, rollEcash, setEcashMints, type EcashRelays } from "../worker/ecashStore.js";
import { createEcashWallet, type EcashStore } from "../ecash/wallet.js";
import { startMockMint, type MockMint } from "../ecash/mockMint.js";
import { startMockUnlock, type MockUnlock } from "../pay/mockUnlock.js";
import { readReceipt, receiptGood, type UnlockService } from "../pay/listing.js";
import type { PaidPart, TriedPart } from "../pay/paidPart.js";
import type { HeardPurchase } from "../pay/closed.js";
import { SIGNER_ONLY_ACTIONS, VR_ACTIONS, VR_BUY_ACTIONS, VR_POST_ACTIONS, vrNarrow } from "../worker/handoff.js";
import type { HeadlessSigner } from "../headless.js";
import type { SignerReply } from "./policy.js";
import { CONFIRM_LIMITS, createVrFetchGuard } from "./vrWay.js";
import { ownerListTemplate, readOwnerList } from "./guests.js";
import { prepareAsked } from "./policy.js";
import { createServer } from "node:http";

const SITE = "https://w1.bitblocks.network";
const pressGuard = () => new Promise((done) => setTimeout(done, CONFIRM_LIMITS.guardMs + 60));

function storeFor(signer: NostrSigner) {
  const events = new Map<string, NostrEvent>();
  const relays = {
    relayUrls: ["wss://a.example", "wss://b.example"],
    async queryQuorum(filter: NostrFilter) {
      return { outcomes: [{ events: [...events.values()].filter((e) => (filter.kinds ?? []).includes(e.kind)) }], respondedCount: 2 };
    },
    async publishAll(event: NostrEvent) {
      if (event.kind === 5) for (const tag of event.tags) if (tag[0] === "e") events.delete(tag[1]!);
      events.set(event.id, event);
      return this.relayUrls.map((relayUrl) => ({ relayUrl, result: { ok: true, message: "" } })) as RelayPublishOutcome[];
    }
  } as EcashRelays;
  const deps = { signer, store: new InMemoryKeyValueStore(), relays, newKey: () => "cd".repeat(32) };
  const store: EcashStore = { load: () => loadEcash(deps), setMints: (mints) => setEcashMints(deps, mints), roll: (roll) => rollEcash(deps, roll) };
  return store;
}

describe("buying in VR, and the wallet's careful asks drawn there", () => {
  let mint: MockMint;
  let unlock: MockUnlock;
  let createVrHandler: typeof import("./vrSigner.js").createVrHandler;
  /** The fetch from before the frame's guard went on: the person's own earlier visit to BitLogin's page, to add sats. */
  const plain = globalThis.fetch;
  beforeAll(async () => {
    mint = await startMockMint();
    unlock = await startMockUnlock({ invoice: (sats) => mint.invoice(sats), paid: (invoice) => mint.paid.includes(invoice) });
    // The frame's guard reads the address BitLogin itself runs at: a local copy here, so the stand-ins may be reached.
    (globalThis as unknown as { location: { origin: string } }).location = { origin: "http://127.0.0.1:9" };
    ({ createVrHandler } = await import("./vrSigner.js"));
  });
  afterAll(async () => {
    await unlock.close();
    await mint.close();
  });

  /** A person with sats, and a world's frame where they chose BitLogin inside VR. */
  const frame = async (sats: number, o: { limitSats?: number; unread?: boolean; services?: UnlockService[]; site?: string; lists?: boolean; showsElsewhere?: boolean; holds?: boolean; payWaitMs?: number } = {}) => {
    const SITE = o.site ?? "https://w1.bitblocks.network";
    const signer = new NostrSigner(generatePrivateKey());
    const me = signer.getPublicKey();
    const store = storeFor(signer);
    if (sats > 0) {
      const guarded = globalThis.fetch;
      globalThis.fetch = plain;
      const wallet = createEcashWallet(store);
      await wallet.open();
      await wallet.addMint(mint.url);
      const funding = await wallet.fund(mint.url, sats);
      mint.payFunding(funding.quote);
      expect(await wallet.claim(funding)).toBe(true);
      globalThis.fetch = guarded;
    }
    const services = o.services ?? [{ endpoint: unlock.url, pubkey: unlock.pubkey }];
    const listed = new Map<string, NostrEvent>();
    const kept: { event: NostrEvent; title: string; via: string }[] = [];
    const orders: { listing: string; order: string; key: string; service: string; title: string; via: string; client: string; paid?: PaidPart[]; tried?: TriedPart[] }[] = [];
    const heard: HeardPurchase[] = [];
    const notices: number[] = [];
    const shownNotices: string[] = [];
    const said: Record<string, any>[] = [];
    const taken: NostrEvent[] = [];
    const h = {
      ecash: store,
      nip44Decrypt: async (from: string, sealed: string) => signer.nip44Decrypt(from, sealed),
      profileContent: async () => ({ content: JSON.stringify({ name: "Ada", about: "Here." }), answered: true }),
      // As the worker signs in a VR session: a careful kind that may be asked, prepared again for this site.
      signEvent: async (event: unknown) => {
        const asked = prepareAsked(event, SITE, Date.now() / 1000);
        if (!asked) throw new Error("refused");
        return signer.signEvent(asked);
      },
      // The worker's floors are its own (vrPost.test.ts); here they pass, and a deletion signs what it was given.
      vrProposeCheck: async () => undefined,
      vrDelete: async (ids: string[], reason: string, dry?: boolean) => ({ lines: ids.map((id) => `"a note ${id.slice(0, 4)}"`), ...(dry ? {} : { event: signer.signEvent({ kind: 5, created_at: Math.floor(Date.now() / 1000), tags: [...ids.map((id) => ["e", id]), ["k", "1"], ["nswp:world", SITE]], content: reason }) }) }),
      guests: {
        find: async () => ({ event: null, answered: true }),
        sign: async (subject: string, scope: "user-allow" | "user-deny", people: string[], replaces: { created_at: number } | null) => signer.signEvent(ownerListTemplate({ scope, subject, people, createdAt: Math.floor(Date.now() / 1000), ...(replaces ? { notBefore: replaces.created_at } : {}) })!)
      },
      vrNotice: async (paid: number) => (notices.push(paid), { sent: 1 }),
      vrNoticeShown: async (title: string) => (shownNotices.push(title), { sent: 1 }),
      pay: {
        auth: async ({ url, method, payload }: { url: string; method: string; payload?: string }) => {
          const event = signer.signEvent({ kind: 27235, created_at: Math.floor(Date.now() / 1000), content: "", tags: [["u", url], ["method", method], ["bitunlock:nonce", crypto.randomUUID()], ...(payload ? [["payload", payload]] : [])] });
          return `Nostr ${Buffer.from(JSON.stringify(event)).toString("base64")}`;
        },
        listing: async (coordinate: string) => ({ event: listed.get(coordinate) ?? null, answered: true }),
        profile: async () => ({ name: "A seller", address: "", answered: true }),
        receipts: async () => ({ receipts: [...kept], ...(heard.length ? { heard: [...heard] } : {}), offline: false, unsaved: false }),
        keep: async (more: typeof kept) => (kept.push(...more), { receipts: [...kept], offline: false, unsaved: false }),
        settings: async () => {
          if (o.unread) throw new Error("no answer");
          return { limitSats: o.limitSats ?? 1000, orders: [...orders] };
        },
        // As the account keeps them (paySettings.ts): a newer one for the same listing takes the older one's place.
        keepOrder: async (order: (typeof orders)[number]) => void orders.splice(0, orders.length, ...orders.filter((kept) => !(kept.listing === order.listing && kept.service === order.service)), order),
        notePaid: async (order: string, part: PaidPart) => {
          const held = orders.find((kept) => kept.order === order);
          if (held) held.paid = [...(held.paid ?? []), part];
        },
        noteTried: async (order: string, part: TriedPart) => {
          const held = orders.find((kept) => kept.order === order);
          if (!held) throw new Error("no such order");
          held.tried = [...(held.tried ?? []), part];
        },
        dropOrder: async (order: string) => void orders.splice(0, orders.length, ...orders.filter((kept) => kept.order !== order))
      }
    } as unknown as HeadlessSigner;
    const handler = createVrHandler({
      signer: () => h,
      site: () => SITE,
      say: (reply: SignerReply) => void said.push(reply as Record<string, any>),
      pubkey: () => me,
      services: () => services,
      ...(o.lists !== undefined ? { lists: () => o.lists! } : {}),
      ...(o.showsElsewhere !== undefined ? { showsElsewhere: () => o.showsElsewhere! } : {}),
      ...(o.holds !== undefined ? { holds: () => o.holds! } : {}),
      ...(o.payWaitMs !== undefined ? { payWaitMs: o.payWaitMs } : {}),
      tookReceipt: (event, listing) => {
        const receipt = readReceipt(event, services);
        if (!receipt || !receiptGood(receipt, { buyer: me, listing: listing || receipt.listing, now: Date.now() / 1000 })) return false;
        taken.push(event);
        return true;
      }
    });
    let n = 0;
    const ask = async (message: Record<string, unknown>) => {
      const id = `q${++n}`;
      await handler.handle({ ...message, id } as never);
      return said.find((reply) => reply.id === id) ?? { t: "no answer" };
    };
    const sell = (d: string, priceSats: number, title = "A hat") => {
      const made = unlock.listing({ d, priceSats, title });
      listed.set(made.coordinate, made.event);
      return made.coordinate;
    };
    const show = (made: { coordinate: string; event: NostrEvent }) => void listed.set(made.coordinate, made.event);
    return { ask, sell, show, heard, kept, orders, notices, shownNotices, taken, me, store, signer, handler };
  };

  it("buys only at the press on its own confirm: the price as BitLogin read it, the order written first, the receipt kept, the phone told", async () => {
    const f = await frame(3000);
    const listing = f.sell(`hat-${Date.now()}`, 600);
    const before = mint.paid.length;
    const put = await f.ask({ t: "buy", listing });
    expect(put).toMatchObject({ t: "confirm", what: "buy", title: "A hat", seller: "A seller", total: 600, sats: 600, service: new URL(unlock.url).host });
    expect(put.lines.reduce((sum: number, line: { sats: number }) => sum + line.sats, 0)).toBe(600);
    expect(put.lines.every((line: { paid: boolean }) => line.paid === false)).toBe(true);
    // Nothing moved, and nothing is written down, for being asked.
    expect(mint.paid.length).toBe(before);
    expect(f.orders).toEqual([]);
    // A press at once is not taken, and neither is one for a confirm the frame never made.
    expect(await f.ask({ t: "confirmed", confirm: put.confirm, yes: true })).toMatchObject({ t: "refused", words: "Nothing was done." });
    expect(await f.ask({ t: "confirmed", confirm: "ab".repeat(12), yes: true })).toMatchObject({ t: "refused", words: "Nothing was done." });
    expect(mint.paid.length).toBe(before);
    await pressGuard();
    const bought = await f.ask({ t: "confirmed", confirm: put.confirm, yes: true });
    expect(bought.t).toBe("bought");
    expect(verifyNostrEvent(bought.receipt)).toBe(true);
    expect(bought.receipt.pubkey).toBe(unlock.pubkey);
    expect(mint.paid.length).toBe(before + put.lines.length);
    // Kept with the account as bought through this world, the order let go, and the phone told what left the wallet.
    expect(f.kept.map((item) => [item.event.id, item.via])).toEqual([[bought.receipt.id, SITE]]);
    expect(f.orders).toEqual([]);
    expect(f.taken.map((event) => event.id)).toEqual([bought.receipt.id]);
    await new Promise((done) => setTimeout(done, 20));
    expect(f.notices).toHaveLength(1);
    expect(f.notices[0]).toBeGreaterThanOrEqual(600);
    // The press works once.
    expect(await f.ask({ t: "confirmed", confirm: put.confirm, yes: true })).toMatchObject({ t: "refused", words: "Nothing was done." });
    // Asked again: it is held, bought through this world, so it is handed over, and nothing is charged.
    const again = await f.ask({ t: "buy", listing });
    expect(again).toMatchObject({ t: "bought" });
    expect(again.receipt.id).toBe(bought.receipt.id);
    expect(mint.paid.length).toBe(before + put.lines.length);
  }, 60_000);

  it("keeps the order where the mint gave no clear answer to a payment", async () => {
    const f = await frame(3000);
    const listing = f.sell(`unclear-${Date.now()}`, 600);
    const put = await f.ask({ t: "buy", listing });
    await pressGuard();
    // The mint is asked to pay, and its answer is lost.
    const reached = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (/\/melt\/bolt11$/u.test(new URL(String(input instanceof Request ? input.url : input)).pathname)) throw new TypeError("network");
      return reached(input, init);
    }) as typeof fetch;
    const said = await f.ask({ t: "confirmed", confirm: put.confirm, yes: true }).finally(() => (globalThis.fetch = reached));
    expect(said.t).toBe("refused");
    expect(said.words).toContain("didn't say whether this was paid");
    expect(f.orders.map((order) => order.listing)).toEqual([listing]);
    // Asked again at once, the mint says "not paid": the request that was cut off may still reach it, so for a minute
    // that isn't taken as the end of it, and the service isn't asked to look (2026-12-22).
    const asked = unlock.requests.length;
    expect(await f.ask({ t: "buy", listing })).toMatchObject({ t: "refused", words: expect.stringContaining("couldn't say whether a payment of") });
    expect(unlock.requests.slice(asked).some((r) => r.endsWith("/refresh"))).toBe(false);
    f.orders[0]!.tried![0]!.at! -= 60;
    // Its invoices run out, and the service can't say yet whether they were paid: asked again, nothing is offered to be
    // paid (2026-12-21: BitUnlock may already have replaced an invoice when it answers so, and paying the new one could
    // charge twice), and the order is still the one kept. Let go here, the next ask would have made a second.
    const kept = f.orders[0]!.order;
    unlock.expire(kept);
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) =>
      /\/refresh$/u.test(new URL(String(input instanceof Request ? input.url : input)).pathname) ? new Response(JSON.stringify({ error: { code: "payment_adapter_unavailable" } }), { status: 503 }) : reached(input, init)) as typeof fetch;
    const paidBefore = mint.paid.length;
    const again = await f.ask({ t: "buy", listing }).finally(() => (globalThis.fetch = reached));
    expect(again).toMatchObject({ t: "refused", words: expect.stringContaining("couldn't be checked") });
    expect(mint.paid.length).toBe(paidBefore);
    expect(f.orders.map((order) => order.order)).toEqual([kept]);
  });

  it("asks the mint before the service: with a payment still on its way nothing is refreshed or offered, and once it lands only the rest is paid", async () => {
    const f = await frame(3000);
    const listing = f.sell(`on-its-way-${Date.now()}`, 600);
    const put = await f.ask({ t: "buy", listing });
    await pressGuard();
    mint.nextMelt = "cut";
    expect((await f.ask({ t: "confirmed", confirm: put.confirm, yes: true })).t).toBe("refused");
    const kept = f.orders[0]!;
    expect(kept.tried).toHaveLength(1);
    const before = unlock.orders.get(kept.order)!.legs.map((leg) => leg.paymentRequest);
    unlock.expire(kept.order);
    const asked = unlock.requests.length;
    const again = await f.ask({ t: "buy", listing });
    expect(again).toMatchObject({ t: "refused", words: expect.stringContaining("still sending a payment") });
    expect(unlock.requests.slice(asked).some((r) => r.endsWith("/refresh")), "not asked to look again").toBe(false);
    expect(unlock.orders.get(kept.order)!.legs.map((leg) => leg.paymentRequest), "no invoice was replaced").toEqual(before);
    // It lands. The mint says so, its proof is kept, and what is offered is the rest.
    mint.settlePending();
    const paidBefore = mint.paid.length;
    const later = await f.ask({ t: "buy", listing });
    expect(f.orders[0]!.paid).toMatchObject([{ hash: kept.tried![0]!.hash }]);
    // Its invoice was never replaced, so the service counts it, run out or not.
    expect(later.t).toBe("confirm");
    await pressGuard();
    expect((await f.ask({ t: "confirmed", confirm: later.confirm, yes: true })).t).toBe("bought");
    expect(mint.paid.length, "the rest, and nothing twice").toBe(paidBefore + 1);
    expect(new Set(mint.paid).size).toBe(mint.paid.length);
  }, 60_000);

  it("a no buys nothing, and with the switch off a world can't find out what was bought elsewhere: it is asked as if not held, and the press buys and shows nothing", async () => {
    // Off is no longer the default (2026-12-04), but stays a setting, so its path is held to what it was.
    const f = await frame(3000, { showsElsewhere: false });
    const listing = f.sell(`map-${Date.now()}`, 700, "A map");
    const before = mint.paid.length;
    const put = await f.ask({ t: "buy", listing });
    await pressGuard();
    expect(await f.ask({ t: "confirmed", confirm: put.confirm, yes: false })).toMatchObject({ t: "refused", words: "Nothing was done." });
    expect(mint.paid.length).toBe(before);
    expect(f.orders).toEqual([]);
    // Bought now, and then kept as bought somewhere else.
    const second = await f.ask({ t: "buy", listing });
    await pressGuard();
    expect((await f.ask({ t: "confirmed", confirm: second.confirm, yes: true })).t).toBe("bought");
    f.kept[0]!.via = "https://elsewhere.example";
    const paid = mint.paid.length;
    // In VR the world presses its own confirm. So what it is put is what it would be put for something not held, field
    // for field, with nothing of the receipt in it.
    const held = await f.ask({ t: "buy", listing });
    const other = await f.ask({ t: "buy", listing: f.sell(`other-${Date.now()}`, 700, "A map") });
    expect(held).toMatchObject({ t: "confirm", what: "buy", title: "A map", total: 700, sats: 700 });
    expect(Object.keys(held).sort()).toEqual(Object.keys(other).sort());
    expect(JSON.stringify(held)).not.toContain(f.kept[0]!.event.id);
    // The press: nothing is bought again, nothing is shown, and the words are those of anything not done in VR.
    await pressGuard();
    expect(await f.ask({ t: "confirmed", confirm: held.confirm, yes: true })).toMatchObject({ t: "refused", words: "Do this on BitLogin's own page." });
    expect(mint.paid.length).toBe(paid);
    expect(f.orders).toEqual([]);
    expect(f.taken).toHaveLength(1);
    expect(f.shownNotices).toEqual([]);
  }, 60_000);

  it("on, shows a receipt bought elsewhere as a screen does: handed over with no question, no notice and no count (2026-12-04)", async () => {
    const f = await frame(3000, { showsElsewhere: true, holds: true });
    const listing = f.sell(`lamp-${Date.now()}`, 700, "A lamp");
    const first = await f.ask({ t: "buy", listing });
    await pressGuard();
    expect((await f.ask({ t: "confirmed", confirm: first.confirm, yes: true })).t).toBe("bought");
    f.kept[0]!.via = "https://elsewhere.example";
    const paid = mint.paid.length;
    // Asked as often as the world likes: each time the receipt, at once, and nothing bought again.
    for (let i = 0; i < 7; i++) {
      const held = await f.ask({ t: "buy", listing });
      expect(held.t).toBe("bought");
      expect(held.receipt?.id).toBe(f.kept[0]!.event.id);
    }
    expect(mint.paid.length).toBe(paid);
    await new Promise((done) => setTimeout(done, 20));
    expect(f.shownNotices).toEqual([]);
  }, 60_000);

  it("on, but the person told BitLogin's page not to tell worlds (so this frame was handed nothing): asked as if not held", async () => {
    const f = await frame(3000, { showsElsewhere: true, holds: false });
    const listing = f.sell(`map-${Date.now()}`, 700, "A map");
    const first = await f.ask({ t: "buy", listing });
    await pressGuard();
    expect((await f.ask({ t: "confirmed", confirm: first.confirm, yes: true })).t).toBe("bought");
    f.kept[0]!.via = "https://elsewhere.example";
    const held = await f.ask({ t: "buy", listing });
    expect(held).toMatchObject({ t: "confirm", what: "buy", title: "A map" });
    expect(JSON.stringify(held)).not.toContain(f.kept[0]!.event.id);
    await pressGuard();
    expect(await f.ask({ t: "confirmed", confirm: held.confirm, yes: true })).toMatchObject({ t: "refused", words: "Do this on BitLogin's own page." });
  }, 60_000);

  it("refuses in words what it can't check or can't pay for, with nothing spent", async () => {
    const f = await frame(300);
    const before = mint.paid.length;
    expect(await f.ask({ t: "buy", listing: `30078:${"ab".repeat(32)}:nothing` })).toMatchObject({ t: "refused", words: "This world asked to sell something no relay knows of. Nothing was spent." });
    const dear = await f.ask({ t: "buy", listing: f.sell(`dear-${Date.now()}`, 900) });
    expect(dear.t).toBe("refused");
    expect(dear.words).toMatch(/^This needs up to [0-9,]+ sats, and you hold 300 sats\. Add sats, then ask again\.$/u);
    // No wallet at all.
    const none = await frame(0);
    expect(await none.ask({ t: "buy", listing: none.sell(`none-${Date.now()}`, 600) })).toMatchObject({ t: "refused", words: "You have no ecash wallet yet. Add a mint on BitLogin's own page first." });
    // No selling service BitLogin knows: nothing is asked of anyone.
    const requests = unlock.requests.length;
    const stranger = await frame(300, { services: [] });
    expect((await stranger.ask({ t: "buy", listing: stranger.sell(`s-${Date.now()}`, 600) })).t).toBe("refused");
    expect(unlock.requests.length).toBe(requests);
    expect(mint.paid.length).toBe(before);
  }, 60_000);

  it("says the same to a world where they have it already and where it isn't on sale", async () => {
    const f = await frame(3000);
    const before = mint.paid.length;
    const said: unknown[] = [];
    for (const why of ["already_owned", "product_inactive"]) {
      const listing = f.sell(`${why}-${Date.now()}`, 600);
      unlock.unquoted.set(listing, why);
      const { id: _, ...reply } = await f.ask({ t: "buy", listing });
      said.push(reply);
    }
    expect(said[0]).toMatchObject({ t: "refused", words: "This can't be bought here right now. Nothing was spent. Look under Purchases on BitLogin's own page." });
    expect(said[0]).toEqual(said[1]);
    expect(mint.paid.length).toBe(before);
  }, 60_000);

  it("never tells a world of a purchase that can't be opened any more, and sells it nothing new", async () => {
    const f = await frame(3000);
    const listing = f.sell(`shut-${Date.now()}`, 600);
    const confirm = await f.ask({ t: "buy", listing });
    await pressGuard();
    expect(await f.ask({ t: "confirmed", confirm: confirm.confirm, yes: true })).toMatchObject({ t: "bought" });
    const order = [...unlock.orders.values()].find((one) => one.productCoordinate === listing)!.orderId;
    unlock.closed.set(order, { by: "seller", at: 1_790_000_000 });
    const [paid, orders] = [mint.paid.length, unlock.orders.size];
    // Its receipt is held here and it was last heard to be closed; then nothing is held here, and the service says it.
    const shut = "This can't be bought here right now. Nothing was spent. Look under Purchases on BitLogin's own page.";
    f.taken.length = 0;
    f.heard.push({ order, listing, title: "", closed: { order, by: "seller", at: 1_790_000_000, reason: "", askUs: "" }, heard: 1_790_000_000 });
    expect(await f.ask({ t: "buy", listing })).toMatchObject({ t: "refused", words: shut });
    f.kept.length = 0;
    f.heard.length = 0;
    expect(await f.ask({ t: "buy", listing })).toMatchObject({ t: "refused", words: shut });
    expect(f.taken).toEqual([]);
    expect([mint.paid.length, unlock.orders.size]).toEqual([paid, orders]);
  }, 60_000);

  it("says after a payment only how much went and where to look: never who closed it, when or why, nor that they have it", async () => {
    const f = await frame(3000);
    const reason = "Sold twice by mistake";
    const words = "You paid 600 sats toward this, and it can't be finished. Don't pay again. Look under Purchases on BitLogin's own page.";
    const listing = f.sell(`shut-late-${Date.now()}`, 600);
    const put = await f.ask({ t: "buy", listing });
    await pressGuard();
    const reached = globalThis.fetch;
    const refusing = (error: object, at = /\/unlock$/u) =>
      (globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) =>
        at.test(new URL(String(input instanceof Request ? input.url : input)).pathname) ? new Response(JSON.stringify({ error }), { status: 409 }) : reached(input, init)) as typeof fetch);
    const closed = { by: "bitunlock", at: 1_790_000_000, reason };
    refusing({ code: "purchase_closed", closed });
    expect(await f.ask({ t: "confirmed", confirm: put.confirm, yes: true }).finally(() => (globalThis.fetch = reached))).toEqual({ t: "refused", id: expect.any(String), words });
    // The order stands: a world's question drops nothing with money in it.
    expect(f.orders).toHaveLength(1);
    // Asked again, the service refuses that order at once: the same words.
    refusing({ code: "purchase_closed", closed }, /\/refresh$/u);
    const paid = mint.paid.length;
    expect(await f.ask({ t: "buy", listing }).finally(() => (globalThis.fetch = reached))).toEqual({ t: "refused", id: expect.any(String), words });
    expect(mint.paid.length).toBe(paid);
    // Paid, and they had it from another order: that is theirs to know.
    for (const code of ["already_owned", "paid_twice"]) {
      const g = await frame(3000);
      const other = g.sell(`had-${code}-${Date.now()}`, 600);
      const asked = await g.ask({ t: "buy", listing: other });
      await pressGuard();
      refusing({ code }, /\/refresh$/u);
      const told = await g.ask({ t: "confirmed", confirm: asked.confirm, yes: true }).finally(() => (globalThis.fetch = reached));
      expect(told.words, code).toMatch(/^You paid \d+ sats? toward this, and it can't be finished\. Don't pay again\. Look under Purchases on BitLogin's own page\.$/u);
    }
  }, 60_000);

  it("says of a sale its seller stopped that the rest can be paid outside VR, and begins nothing new of it", async () => {
    const f = await frame(3000);
    const d = `stopped-${Date.now()}`;
    const made = unlock.listing({ d, priceSats: 600 });
    f.show({ ...made, event: unlock.listing({ d, priceSats: 600, seller: made.seller, status: "archived" }).event });
    const orders = unlock.orders.size;
    expect(await f.ask({ t: "buy", listing: made.coordinate })).toMatchObject({ t: "refused", words: "This can't be bought here right now. Nothing was spent. Look under Purchases on BitLogin's own page." });
    f.orders.push({ listing: made.coordinate, order: "order_a1b2c3d4e5f6", key: "k".repeat(32), service: unlock.url, title: "", via: SITE, client: "", paid: [{ hash: "ab".repeat(32), role: "service", to: "", sats: 6, proof: "" }] });
    expect(await f.ask({ t: "buy", listing: made.coordinate })).toMatchObject({ t: "refused", words: "You've paid part of this, and it still counts. Its seller has stopped selling it, and you can still finish. To pay the rest, step out of VR and buy it again: you pay only what's left." });
    expect(unlock.orders.size).toBe(orders);
    expect(f.orders).toHaveLength(1);
  }, 60_000);

  it("holds a world's `pay` to the person's limit, and pays under it only at the press", async () => {
    const f = await frame(3000);
    const before = mint.paid.length;
    expect(await f.ask({ t: "pay", invoice: mint.invoice(1001) })).toMatchObject({ t: "refused", words: "That is over the 1,000 sats a site may ask for at once. Do this on BitLogin's own page." });
    // The kit's own send screen is a world's too: the same limit.
    expect((await f.ask({ t: "walletSend", invoice: mint.invoice(1001) })).t).toBe("refused");
    const invoice = mint.invoice(400);
    const put = await f.ask({ t: "pay", invoice });
    expect(put).toMatchObject({ t: "confirm", what: "pay", sats: 400 });
    expect(mint.paid.length).toBe(before);
    await pressGuard();
    expect((await f.ask({ t: "confirmed", confirm: put.confirm, yes: true })).t).toBe("paid");
    expect(mint.paid).toContain(invoice);
    await new Promise((done) => setTimeout(done, 20));
    expect(f.notices).toHaveLength(1);
    // With no limit set, the larger one is put to the press.
    const free = await frame(3000, { limitSats: 0 });
    expect(await free.ask({ t: "pay", invoice: mint.invoice(1001) })).toMatchObject({ t: "confirm", what: "pay", sats: 1001 });
  }, 60_000);

  /** What a purchase over the limit is told in VR. */
  const over = (price: string, limit = "1,000", begun = false) =>
    `This costs ${price} sats. In VR a purchase can be up to ${limit} sats. ${begun ? "Anything you paid toward it stays counted: finish it under Purchases on BitLogin's own page" : "Buy it on BitLogin's own page"}, or raise your limit there.`;

  it("holds a purchase to the person's limit too: at it, one over, raised, and with none", async () => {
    const o = { limitSats: 1000 };
    const f = await frame(6000, o);
    const before = mint.paid.length;
    expect(await f.ask({ t: "buy", listing: f.sell(`at-${Date.now()}`, 1000) })).toMatchObject({ t: "confirm", what: "buy", total: 1000 });
    const listing = f.sell(`over-${Date.now()}`, 1001);
    const orders = unlock.orders.size;
    expect(await f.ask({ t: "buy", listing })).toMatchObject({ t: "refused", words: over("1,001") });
    // Said before the service was asked to make an order of it.
    expect(unlock.orders.size).toBe(orders);
    expect(f.orders).toEqual([]);
    // A limit raised on BitLogin's own page counts at the next ask, not a minute later.
    o.limitSats = 10_000;
    expect(await f.ask({ t: "buy", listing })).toMatchObject({ t: "confirm", what: "buy", total: 1001 });
    // And one lowered again.
    o.limitSats = 1000;
    expect(await f.ask({ t: "buy", listing })).toMatchObject({ t: "refused", words: over("1,001") });
    o.limitSats = 0;
    expect(await f.ask({ t: "buy", listing: f.sell(`free-${Date.now()}`, 2500) })).toMatchObject({ t: "confirm", what: "buy", total: 2500 });
    expect(mint.paid.length).toBe(before);
  }, 60_000);

  it("holds a purchase begun before to the limit by its whole price, and says that what was paid stays counted", async () => {
    const o = { limitSats: 0 };
    const f = await frame(6000, o);
    const d = `begun-${Date.now()}`;
    const listing = f.sell(d, 1010);
    const put = await f.ask({ t: "buy", listing });
    await pressGuard();
    // The service's part of 10 is on its way, and lands: what is left is at the limit, the whole price over it.
    mint.nextMelt = "cut";
    expect((await f.ask({ t: "confirmed", confirm: put.confirm, yes: true })).t).toBe("refused");
    mint.settlePending();
    expect(await f.ask({ t: "buy", listing })).toMatchObject({ t: "confirm", total: 1010, sats: 1000 });
    o.limitSats = 1000;
    const [kept, asked, paid] = [structuredClone(f.orders), unlock.requests.length, mint.paid.length];
    expect(await f.ask({ t: "buy", listing })).toMatchObject({ t: "refused", words: over("1,010", "1,000", true) });
    // Its order is still there to be finished, and nobody was asked to look at it.
    expect(f.orders).toEqual(kept);
    expect(unlock.requests.slice(asked).some((r) => /refresh|quote/u.test(r))).toBe(false);
    // Listed for less since: the order is still held by what it cost when it was begun.
    f.sell(d, 600);
    expect(await f.ask({ t: "buy", listing })).toMatchObject({ t: "refused", words: over("1,010", "1,000", true) });
    expect(f.orders).toEqual(kept);
    expect(mint.paid.length).toBe(paid);
  }, 60_000);

  it("hands over what is held at any price, and with the switch off answers for it as for something not held", async () => {
    const o = { limitSats: 0, showsElsewhere: false };
    const f = await frame(6000, o);
    const listing = f.sell(`held-${Date.now()}`, 1500);
    const put = await f.ask({ t: "buy", listing });
    await pressGuard();
    expect((await f.ask({ t: "confirmed", confirm: put.confirm, yes: true })).t).toBe("bought");
    o.limitSats = 1000;
    expect((await f.ask({ t: "buy", listing })).t).toBe("bought");
    // Bought elsewhere, and not shown: word for word what is said of one nobody holds.
    f.kept[0]!.via = "https://elsewhere.example";
    const { id: _held, ...held } = await f.ask({ t: "buy", listing });
    const { id: _other, ...other } = await f.ask({ t: "buy", listing: f.sell(`not-held-${Date.now()}`, 1500) });
    expect(held).toEqual({ t: "refused", words: over("1,500") });
    expect(other).toEqual(held);
  }, 60_000);

  it("holds to 1,000 sats where the limit can't be read, and sells nothing then", async () => {
    const f = await frame(3000, { limitSats: 0, unread: true });
    expect(await f.ask({ t: "buy", listing: f.sell(`unread-over-${Date.now()}`, 1001) })).toMatchObject({ t: "refused", words: over("1,001", "1,000", true) });
    const orders = unlock.orders.size;
    expect((await f.ask({ t: "buy", listing: f.sell(`unread-under-${Date.now()}`, 600) })).t).toBe("refused");
    expect(unlock.orders.size).toBe(orders);
  }, 60_000);

  it("says a payment nobody knows the end of isn't known, stops waiting in time, and tells the phone if it was paid after all", async () => {
    const UNKNOWN = "Your mint didn't say whether this was paid. Check your wallet in a few minutes before you pay it again.";
    const f = await frame(3000, { payWaitMs: 1500 });
    const reached = globalThis.fetch;
    /** The next question to the mint to pay goes through `how`; everything else is answered as ever. */
    const melting = (how: (go: () => Promise<Response>) => Promise<Response>) =>
      (globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const go = () => reached(input, init);
        return /\/melt\/bolt11$/u.test(new URL(String(input instanceof Request ? input.url : input)).pathname) ? how(go) : go();
      }) as typeof fetch);
    const press = async (message: Record<string, unknown>) => {
      const put = await f.ask(message);
      expect(put.t).toBe("confirm");
      await pressGuard();
      return f.ask({ t: "confirmed", confirm: put.confirm, yes: true });
    };
    try {
      // ---- The mint's answer comes after the wait: the invoice is paid, and the phone hears so.
      let answer = () => {};
      const held = () => new Promise<void>((done) => (answer = done));
      let gate = held();
      const late = async (go: () => Promise<Response>) => (await gate, go());
      melting(late);
      const invoice = mint.invoice(400);
      expect(await press({ t: "pay", invoice })).toMatchObject({ t: "refused", words: UNKNOWN });
      expect(mint.paid).not.toContain(invoice);
      expect(f.notices).toEqual([]);
      answer();
      await expect.poll(() => f.notices, { timeout: 20_000 }).toEqual([401]);
      expect(mint.paid).toContain(invoice);

      // ---- A purchase's part the same: its order is kept, and what was paid late is told by itself.
      gate = held();
      const listing = f.sell(`late-${Date.now()}`, 600);
      const said = await press({ t: "buy", listing });
      expect(said.t).toBe("refused");
      expect(said.words).toContain("didn't say whether this was paid");
      expect(f.orders.map((order) => order.listing)).toEqual([listing]);
      expect(f.notices).toHaveLength(1);
      answer();
      await expect.poll(() => f.notices.length, { timeout: 20_000 }).toBe(2);
      expect(f.notices[1]).toBeGreaterThan(0);

      // ---- Paid late, and the wallet's own copy can't be written: the phone hears of it all the same.
      const roll = f.store.roll;
      gate = held();
      melting(async (go) => {
        await gate;
        f.store.roll = async () => {
          throw new Error("no room");
        };
        return go();
      });
      expect(await press({ t: "pay", invoice: mint.invoice(30) })).toMatchObject({ t: "refused", words: UNKNOWN });
      expect(f.notices).toHaveLength(2);
      answer();
      await expect.poll(() => f.notices.slice(2), { timeout: 20_000 }).toEqual([30]);
      f.store.roll = roll;

      // ---- The line to the mint is lost: said the same way, never as the mint's own error.
      melting(async () => {
        throw new TypeError("network");
      });
      expect(await press({ t: "walletSend", invoice: mint.invoice(20) })).toMatchObject({ t: "refused", words: UNKNOWN });

      // ---- The first part is paid, and nobody knows of the second: never that it didn't go.
      gate = held();
      let parts = 0;
      melting(async (go) => (++parts === 2 ? late(go) : go()));
      const half = await press({ t: "buy", listing: f.sell(`half-${Date.now()}`, 600) });
      expect(half.t).toBe("refused");
      expect(half.words).toMatch(/^\d+ sats? of this was paid, and your mint didn't say whether the rest was\. Don't pay for it again now\./u);
      expect(f.orders).toHaveLength(2);
      const known = f.notices.length;
      answer();
      await expect.poll(() => f.notices.length, { timeout: 20_000 }).toBe(known + 1);
    } finally {
      globalThis.fetch = reached;
    }
  }, 60_000);

  it("a sign-out waits for the payment under way in this frame, and none begins meanwhile", async () => {
    const f = await frame(3000);
    const reached = globalThis.fetch;
    let answer = () => {};
    const gate = new Promise<void>((done) => (answer = done));
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (/\/melt\/bolt11$/u.test(new URL(String(input instanceof Request ? input.url : input)).pathname)) await gate;
      return reached(input, init);
    }) as typeof fetch;
    try {
      // Nothing being paid: at once.
      await f.handler.paymentsOver();
      const [first, second] = [await f.ask({ t: "pay", invoice: mint.invoice(400) }), await f.ask({ t: "pay", invoice: mint.invoice(50) })];
      await pressGuard();
      const paying = f.ask({ t: "confirmed", confirm: first.confirm, yes: true });
      await new Promise((done) => setTimeout(done, 100));
      let over = false;
      const out = f.handler.paymentsOver().then(() => (over = true));
      expect(await f.ask({ t: "confirmed", confirm: second.confirm, yes: true })).toMatchObject({ t: "refused", words: "You're signing out of BitLogin, so nothing was paid. Sign in again to pay." });
      expect(over).toBe(false);
      answer();
      expect((await paying).t).toBe("paid");
      await out;
      expect(f.notices).toEqual([401]);
    } finally {
      answer();
      globalThis.fetch = reached;
    }
  }, 30_000);

  it("puts a note the world proposes in BitLogin's own words, and signs it only at the press, exactly as put", async () => {
    const f = await frame(0);
    const event = prepareAsked({ kind: 0, content: JSON.stringify({ name: "Ada", about: "Here.", lud16: "thief@evil.example" }), tags: [] }, SITE, Date.now() / 1000)!;
    const put = await f.ask({ t: "propose", event });
    expect(put).toMatchObject({ t: "confirm", what: "sign", title: "Change your Nostr profile?" });
    // What would change, against the profile as it is now: the world's own words are nowhere in it.
    // The lightning address a world slipped in is not in what is put, nor in what is signed: it stays as it is (none).
    expect(JSON.stringify(put.words)).not.toContain("thief");
    expect(put.words[0]).toBe("Nothing would change: it says what your profile says now.");
    expect(await f.ask({ t: "confirmed", confirm: put.confirm, yes: true })).toMatchObject({ t: "refused", words: "Nothing was done." });
    await pressGuard();
    const signed = await f.ask({ t: "confirmed", confirm: put.confirm, yes: true });
    expect(signed.t).toBe("signed");
    expect(verifyNostrEvent(signed.event)).toBe(true);
    expect(signed.event).toMatchObject({ kind: 0, pubkey: f.me, tags: event.tags });
    expect(JSON.parse(signed.event.content)).toEqual({ name: "Ada", about: "Here." });
    // A no signs nothing.
    const again = await f.ask({ t: "propose", event });
    await pressGuard();
    expect(await f.ask({ t: "confirmed", confirm: again.confirm, yes: false })).toMatchObject({ t: "refused", words: "Nothing was done." });
  }, 30_000);

  it("puts a deletion as the notes the worker found, signs only those, and never takes an `a` target", async () => {
    const f = await frame(0);
    const ids = ["11".repeat(32), "22".repeat(32)];
    const event = prepareAsked({ kind: 5, content: "tidying up", tags: ids.map((id) => ["e", id]) }, SITE, Date.now() / 1000)!;
    const put = await f.ask({ t: "propose", event });
    expect(put).toMatchObject({ t: "confirm", what: "sign", title: "Ask relays to delete these 2 things?", words: ['"a note 1111"', '"a note 2222"'] });
    await pressGuard();
    const signed = await f.ask({ t: "confirmed", confirm: put.confirm, yes: true });
    expect(signed.t).toBe("signed");
    expect(signed.event.tags.filter((tag: string[]) => tag[0] === "e").map((tag: string[]) => tag[1])).toEqual(ids);
    // An `a` target covers every version of a record: refused whole, before anything is fetched.
    for (const tags of [[["a", `30078:${f.me}:bitlogin`]], [["e", ids[0]!], ["a", `7375:${f.me}:`]]]) {
      expect(await f.ask({ t: "propose", event: prepareAsked({ kind: 5, content: "", tags }, SITE, Date.now() / 1000)! })).toMatchObject({ t: "refused", words: "Do this on BitLogin's own page." });
    }
  }, 30_000);

  it("changes a world owner's list only for the account the world's own file says keeps it, at the press", async () => {
    const person = new NostrSigner(generatePrivateKey()).getPublicKey();
    let file: unknown = null;
    const asked: string[] = [];
    const server = createServer((req, res) => {
      asked.push(req.url ?? "");
      res.writeHead(file ? 200 : 404, { "content-type": "application/json", connection: "close" });
      res.end(JSON.stringify(file));
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", () => done()));
    const site = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    try {
      // With the lists' own switch off, nothing is asked of the world's address and nothing is changed.
      const off = await frame(0, { site, lists: false });
      expect((await off.ask({ t: "guests", world: `37300:${off.me}:home`, list: null, change: "allow", key: person, none: true })).t).toBe("refused");
      expect(asked).toEqual([]);
      const f = await frame(0, { site, lists: true });
      const world = `37300:${f.me}:home`;
      const change = { t: "guests", world, list: null, change: "allow", key: person, none: true };
      // The world's own file doesn't say it is that world: nothing is changed.
      expect(await f.ask(change)).toMatchObject({ t: "refused", words: "This site's own file doesn't say it is that world, so its list can't be changed from here. Nothing was changed." });
      // It names another account as its keeper: not this one's to change.
      file = { publishers: { [f.me]: { worlds: ["home"] } }, worlds: { home: { entry: { url: `${site}/` }, keepers: [person] } } };
      expect(await f.ask(change)).toMatchObject({ t: "refused", words: "This account doesn't keep that world's lists, by the world's own file. Nothing was changed." });
      file = { publishers: { [f.me]: { worlds: ["home"] } }, worlds: { home: { entry: { url: `${site}/` } } } };
      const put = await f.ask(change);
      expect(put).toMatchObject({ t: "confirm", what: "list", title: "Let A seller into home?", starting: true });
      expect(put.words[1]).toBe("Your guest list for home will name 1 person.");
      await pressGuard();
      const signed = await f.ask({ t: "confirmed", confirm: put.confirm, yes: true });
      expect(signed.t).toBe("signed");
      expect(readOwnerList(signed.event, { root: [f.me] })).toMatchObject({ ok: true, subject: world, scope: "user-allow", entries: [person] });
      // Only the world's own file was read from its address, and nothing else of it can be.
      expect([...new Set(asked)]).toEqual(["/.well-known/nswp.json"]);
      expect(await fetch(`${site}/anything-else`).then(() => "reached", (e) => String((e as Error).message))).toBe("That address isn't one of your mints or file servers.");
      // And it is only read: nothing is sent to it, whatever the frame's own code asked.
      expect(await fetch(`${site}/.well-known/nswp.json`, { method: "POST", body: "x" }).then(() => "reached", (e) => String((e as Error).message))).toBe("That address isn't one of your mints or file servers.");
    } finally {
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
    }
  }, 30_000);

  it("reaches a selling service only where it is one BitLogin knows, in a VR session", () => {
    const guard = createVrFetchGuard("https://bitlogin.network");
    const known = "https://api.bitunlock.network";
    guard.set({ vr: true, signedIn: true, mints: [], servers: [], services: [known] });
    expect(guard.allows(`${known}/v1/policy`)).toBe(true);
    for (const other of ["https://api.bitunlock.network.evil.example/v1/policy", "https://api.bitunlock.network:8443/", "http://api.bitunlock.network/", "https://bitunlock.network/"]) expect(guard.allows(other), other).toBe(false);
    guard.set({ vr: false, signedIn: true, mints: [], servers: [], services: [known] });
    expect(guard.allows(`${known}/v1/policy`)).toBe(false);
    guard.set({ vr: true, signedIn: false, mints: [], servers: [], services: [known] });
    expect(guard.allows(`${known}/v1/policy`)).toBe(false);
    // The world's own file, at the world's own address, and nothing else of it.
    guard.set({ vr: true, signedIn: true, mints: [], servers: [], site: "https://w1.bitblocks.network" });
    expect(guard.allows("https://w1.bitblocks.network/.well-known/nswp.json")).toBe(true);
    for (const other of ["https://w1.bitblocks.network/", "https://w1.bitblocks.network/.well-known/nswp.json?x=1", "https://w2.bitblocks.network/.well-known/nswp.json", "https://w1.bitblocks.network/.well-known/other.json"]) expect(guard.allows(other), other).toBe(false);
    guard.set({ vr: false, signedIn: true, mints: [], servers: [], site: "https://w1.bitblocks.network" });
    expect(guard.allows("https://w1.bitblocks.network/.well-known/nswp.json")).toBe(false);
  });

  it("opens to a VR session what buying takes, and two of those only narrowly: never the pay limit, nothing opened but a known service's", async () => {
    for (const action of [...VR_BUY_ACTIONS, ...VR_POST_ACTIONS]) {
      expect(VR_ACTIONS.has(action), action).toBe(true);
      expect(SIGNER_ONLY_ACTIONS.has(action), action).toBe(false);
    }
    const known = (key: string) => key === "aa".repeat(32);
    expect(vrNarrow("paySettingsSave", { addOrder: { order: "o" } }, known)).toBe(true);
    expect(vrNarrow("paySettingsSave", { removeOrder: "o" }, known)).toBe(true);
    expect(vrNarrow("paySettingsSave", { paidPart: { order: "o" } }, known)).toBe(true);
    expect(vrNarrow("paySettingsSave", { triedPart: { order: "o" } }, known)).toBe(true);
    expect(vrNarrow("paySettingsSave", { paidPart: { order: "o" }, limitSats: 0 }, known)).toBe(false);
    expect(vrNarrow("paySettingsSave", { paidPart: { order: "o" }, removeOrder: "o" }, known)).toBe(false);
    for (const bad of [{ limitSats: 0 }, { limitSats: 0, addOrder: { order: "o" } }, { addOrder: { order: "o" }, removeOrder: "o" }, {}, null]) expect(vrNarrow("paySettingsSave", bad, known), JSON.stringify(bad)).toBe(false);
    expect(vrNarrow("nip44Decrypt", { peerPublicKey: "aa".repeat(32), payload: "x" }, known)).toBe(true);
    expect(vrNarrow("nip44Decrypt", { peerPublicKey: "bb".repeat(32), payload: "x" }, known)).toBe(false);
    expect(vrNarrow("nip44Decrypt", {}, known)).toBe(false);
    expect(vrNarrow("ecashLoad", {}, known)).toBe(true);
    // The worker holds every signer-only session to it, before anything is done.
    const { readFileSync } = await import("node:fs");
    const worker = readFileSync(new URL("../worker/cryptoWorker.ts", import.meta.url), "utf8");
    // A careful kind is signed for a signer-only session only where VR way is on, and only one that may be asked.
    expect(worker).toContain("const asked = session.vr && session.site ? prepareAsked(p, session.site, Date.now() / 1000) : null;");
    // Then held to its floor, and never a deletion: that is vrDelete's alone, which fetches and checks what it names.
    const at = worker.indexOf("const asked = session.vr && session.site ? prepareAsked(p");
    expect(worker.slice(at, at + 700)).toContain('if (asked.kind === 5) throw new Error("refused");');
    expect(worker.slice(at, at + 700)).toContain("await vrFloor(asked);");
    expect(worker).toContain("const targets = ids.map((id) => found.find((event) => event.id === id && deletableInVr(event, { me, site: session.site!, family })) ?? null);");
    expect(worker).toContain("if (targets.some((event) => !event)) throw new Error(");
    expect(worker).toContain("if (session.signerOnly && !SIGNER_ONLY_ACTIONS.has(action) && !vrNarrow(action, payload, (key) => UNLOCK_SERVICES.some((service) => service.pubkey === key) || isLocalAddress(selfOrigin()))) {");
  });
});
