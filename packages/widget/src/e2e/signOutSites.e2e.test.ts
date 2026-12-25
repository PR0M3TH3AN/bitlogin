import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { MockRelay } from "../../../core/src/test-support/mockRelay.js";
import { RelayPool, type NostrEvent } from "@bitlogin/core/nostr";
import { NostrSigner } from "@bitlogin/core/account";
import { bytesToHex, generatePrivateKey } from "@bitlogin/core/crypto";
import { SIGN_LIMITS } from "../embedded/policy.js";
import { NOTHING_TAKEN_BACK, readTakenBack, TAKE_BACK_D, TAKE_BACK_KIND, takeBack, writeTakenBack } from "../embedded/takeBack.js";
import { SIGNER_CHANNEL } from "../publicSession.js";
import { grantSitesKept, saveSignerGrant } from "../worker/signerGrant.js";

/**
 * Signing out of BitLogin, and the sites signed in here as the same account (docs/take-back.md TB12): BitLogin's own
 * worker, whole, over a store in memory. Stand-in relays and throwaway accounts.
 */
const ORIGIN = "http://127.0.0.1:4173";
const PASSWORD = "a long stand-in password for this test 7";
let relays: MockRelay[] = [];
beforeAll(async () => void (relays = await Promise.all([MockRelay.start(), MockRelay.start(), MockRelay.start()])));
afterAll(async () => void (await Promise.all(relays.map((r) => r.close()))));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Answer = { ok: boolean; result?: any; error?: string };
/** What one browser keeps: it outlives the pages opened on it. */
const browser = async () => ({ box: new Map<string, string>(), device: await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]) });
async function open(on: Awaited<ReturnType<typeof browser>>) {
  vi.resetModules();
  vi.restoreAllMocks();
  const { IndexedDbKeyValueStore: Store } = await import("../storage/indexedDbStore.js");
  vi.spyOn(Store.prototype, "get").mockImplementation(async (key) => on.box.get(key));
  vi.spyOn(Store.prototype, "set").mockImplementation(async (key, value) => void on.box.set(key, value));
  vi.spyOn(Store.prototype, "delete").mockImplementation(async (key) => void on.box.delete(key));
  vi.spyOn(Store.prototype, "keys").mockImplementation(async (prefix) => [...on.box.keys()].filter((key) => key.startsWith(prefix)));
  vi.spyOn(Store.prototype, "getOrCreateDeviceKey").mockImplementation(async () => on.device);
  const waiting = new Map<string, (answer: Answer) => void>();
  let hear: ((e: unknown) => void) | null = null;
  const location = { origin: ORIGIN, hostname: "127.0.0.1", protocol: "http:", href: `${ORIGIN}/` };
  vi.stubGlobal("location", location);
  vi.stubGlobal("self", {
    location,
    addEventListener: (what: string, listener: (e: unknown) => void) => void (what === "message" && (hear = listener)),
    postMessage: (m: Answer & { id?: string }) => void (m.id && waiting.get(m.id)?.(m))
  });
  await import("../worker/cryptoWorker.js");
  let n = 0;
  const ask = (action: string, payload: unknown = {}) =>
    new Promise<Answer>((answer) => {
      const id = `t${n++}`;
      waiting.set(id, answer);
      hear!({ data: { id, action, payload } });
    });
  const urls = relays.map((r) => r.url);
  await ask("configure", { vaultRelayUrls: urls, discoveryRelayUrls: urls });
  const did = async (action: string, payload?: unknown) => {
    const answer = await ask(action, payload);
    expect(answer.error ?? "", action).toBe("");
    return answer.result;
  };
  return { ask, did };
}

type Browser = Awaited<ReturnType<typeof browser>>;
type Page = Awaited<ReturnType<typeof open>>;
const storeOf = (on: Browser) => ({
  get: async (key: string) => on.box.get(key),
  set: async (key: string, value: string) => void on.box.set(key, value),
  delete: async (key: string) => void on.box.delete(key),
  keys: async (prefix: string) => [...on.box.keys()].filter((key) => key.startsWith(prefix)),
  getOrCreateDeviceKey: async () => on.device
});
/** A site signed in here as this account, kept as its own frame keeps it. */
const allow = async (on: Browser, site: string, key: Uint8Array) => {
  const now = Math.floor(Date.now() / 1000);
  expect(await saveSignerGrant(storeOf(on), { site, everydayPrivateKey: key.slice(), until: SIGN_LIMITS.openUntil, signed: [], at: now }, now)).toBe(true);
};
const sites = async (on: Browser) => (await grantSitesKept(storeOf(on))).sort();
const signIn = (page: Page, key: Uint8Array) => page.did("register", { loginName: `out-${crypto.randomUUID().slice(0, 8)}`, password: PASSWORD, importKey: bytesToHex(key) });
/** What the account's note on the relays says, opened by the account. */
const note = (key: Uint8Array) => {
  const signer = new NostrSigner(key.slice());
  const me = signer.getPublicKey();
  const kept = relays.flatMap((r) => [...(r as unknown as { events: Map<string, NostrEvent> }).events.values()]);
  const newest = kept.filter((e) => e.kind === TAKE_BACK_KIND && e.pubkey === me && e.tags.some((t) => t[0] === "d" && t[1] === TAKE_BACK_D)).sort((a, b) => b.created_at - a.created_at)[0];
  return newest ? readTakenBack(JSON.parse(signer.nip44Decrypt(me, newest.content))) : null;
};
const WORLD = "https://world.example";
const SHOP = "https://shop.example";
const FORGE = "https://forge.bitblocks.network";

describe("signing out of BitLogin", () => {
  it("ends the account's sites kept on the same storage, before any world hears of it, and nobody else's", async () => {
    const here = await browser();
    const page = await open(here);
    const [ada, ben] = [generatePrivateKey(), generatePrivateKey()];
    await signIn(page, ada);
    await allow(here, WORLD, ada);
    await allow(here, "https://*.bitblocks.network", ada);
    await allow(here, SHOP, ben);
    const channel = new BroadcastChannel(SIGNER_CHANNEL);
    const heard = new Promise<string[]>((done) => (channel.onmessage = () => void sites(here).then(done)));
    await page.did("logout");
    expect(await sites(here)).toEqual([SHOP]);
    expect(await heard).toEqual([SHOP]);
    channel.close();
  }, 60_000);

  it("names only the sites it can't reach, and nothing changes by asking", async () => {
    const here = await browser();
    const page = await open(here);
    const ada = generatePrivateKey();
    await signIn(page, ada);
    await allow(here, WORLD, ada);
    expect(await page.did("signOutAsk", { sites: [WORLD, FORGE, "not a site"] })).toEqual({ left: [FORGE] });
    expect(await page.did("signOutAsk", { sites: [WORLD] })).toEqual({ left: [] });
    expect(await sites(here)).toEqual([WORLD]);
    expect(await page.did("getSessionStatus")).toMatchObject({ unlocked: true });
    expect(note(ada)).toBeNull();
  }, 60_000);

  it("is over before the relays are, and the note keeps what another device wrote in it", async () => {
    const ada = generatePrivateKey();
    const elsewhere = await open(await browser());
    await signIn(elsewhere, ada);
    expect(await elsewhere.did("takeBack", { site: SHOP })).toMatchObject({ ok: true });

    const page = await open(await browser());
    await signIn(page, ada);
    for (const relay of relays) relay.eoseDelayMs = 700;
    try {
      expect(await page.did("signOutAsk", { sites: [FORGE, WORLD] })).toEqual({ left: [FORGE, WORLD] });
      let sent = false;
      await page.did("logout", { tell: [FORGE, WORLD] });
      const told = page.did("signOutTold").then((r) => ((sent = true), r));
      expect(await page.did("getSessionStatus")).toMatchObject({ unlocked: false });
      expect((await page.ask("signEvent", { kind: 1, content: "x", tags: [], created_at: 1 })).ok).toBe(false);
      expect(sent).toBe(false);
      expect(await told).toMatchObject({ ok: true });
    } finally {
      for (const relay of relays) relay.eoseDelayMs = 0;
    }
    expect(note(ada)!.sites.map((s) => s.site).sort()).toEqual([FORGE, SHOP, WORLD]);
  }, 60_000);

  it("keeps what another device wrote in the note while the question stood open", async () => {
    const ada = generatePrivateKey();
    const page = await open(await browser());
    await signIn(page, ada);
    await page.did("signOutAsk", { sites: [FORGE] });
    // The reading for the question is over, and found nothing taken back.
    await new Promise((done) => setTimeout(done, 1500));

    // Signed on their phone meanwhile.
    const phone = new NostrSigner(ada.slice());
    const at = Math.floor(Date.now() / 1000);
    const content = phone.nip44Encrypt(phone.getPublicKey(), writeTakenBack(takeBack(NOTHING_TAKEN_BACK, { site: SHOP }, at)));
    const pool = new RelayPool(relays.map((r) => r.url));
    await pool.publishAll(phone.signEvent({ kind: TAKE_BACK_KIND, created_at: at, tags: [["d", TAKE_BACK_D]], content }), 5000);
    pool.closeAll();
    expect(note(ada)!.sites.map((s) => s.site)).toEqual([SHOP]);

    // The yes comes half a minute after the question.
    const now = Date.now;
    vi.spyOn(Date, "now").mockImplementation(() => now() + 30_000);
    await page.did("logout", { tell: [FORGE] });
    expect(await page.did("signOutTold")).toMatchObject({ ok: true });
    expect(note(ada)!.sites.map((s) => s.site).sort()).toEqual([FORGE, SHOP]);
  }, 60_000);

  it("says so where the relays didn't take the note, and is signed out here all the same", async () => {
    const page = await open(await browser());
    const ada = generatePrivateKey();
    const me = (await signIn(page, ada)).everydayPublicKey;
    await page.did("signOutAsk", { sites: [FORGE] });
    for (const relay of relays) relay.refusePublishFrom.add(me);
    await page.did("logout", { tell: [FORGE] });
    expect(await page.did("signOutTold")).toMatchObject({ ok: false, accepted: 0 });
    expect(await page.did("getSessionStatus")).toMatchObject({ unlocked: false });
    expect(note(ada)).toBeNull();
  }, 60_000);

  it("from the lock, where the account can't be read, ends the sites of everybody kept here", async () => {
    const here = await browser();
    const page = await open(here);
    const ada = generatePrivateKey();
    await signIn(page, ada);
    await allow(here, WORLD, ada);
    await allow(here, SHOP, generatePrivateKey());
    await page.did("lockEnable", { pin: "493817" });
    const locked = await open(here);
    expect(await locked.did("restoreSession")).toMatchObject({ locked: true });
    await locked.did("logout");
    expect(await sites(here)).toEqual([SHOP]);
  }, 60_000);

  it("taking a kept account off this device ends its sites too, and not the other's", async () => {
    const here = await browser();
    const page = await open(here);
    const [ada, ben] = [generatePrivateKey(), generatePrivateKey()];
    const one = await signIn(page, ada);
    await page.did("wordsSaved");
    await page.did("accountsAdd");
    await signIn(page, ben);
    await allow(here, WORLD, ada);
    await allow(here, SHOP, ben);
    await page.did("accountsRemove", { pubkey: one.everydayPublicKey });
    expect(await sites(here)).toEqual([SHOP]);
  }, 60_000);
});
