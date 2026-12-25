import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { MockRelay } from "../../../core/src/test-support/mockRelay.js";

/**
 * A page's first look for a kept session, answered only after a sign-in that was quicker: BitLogin's own worker, whole,
 * over a store in memory. Stand-in relays and throwaway accounts, no browser.
 */
const ORIGIN = "http://127.0.0.1:4173";
const PASSWORD = "a long stand-in password for this test 8";
let relays: MockRelay[] = [];
let lacking: MockRelay;
beforeAll(async () => {
  relays = await Promise.all([MockRelay.start(), MockRelay.start(), MockRelay.start()]);
  lacking = await MockRelay.start();
});
afterAll(async () => void (await Promise.all([...relays, lacking].map((r) => r.close()))));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Answer = { ok: boolean; result?: any; error?: string };
/** What one browser keeps: it outlives the pages opened on it. */
const browser = async () => ({ box: new Map<string, string>(), device: await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]) });
async function open(on: Awaited<ReturnType<typeof browser>>, urls: string[]) {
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
  const did = (action: string, payload: unknown = {}) =>
    new Promise<any>((done, fail) => {
      const id = `t${n++}`;
      waiting.set(id, (answer) => (answer.ok ? done(answer.result) : fail(new Error(`${action}: ${answer.error}`))));
      hear!({ data: { id, action, payload } });
    });
  await did("configure", { vaultRelayUrls: urls, discoveryRelayUrls: urls });
  return did;
}

/** An account whose name its relays know, made in a browser of its own. */
async function account(name: string) {
  const urls = relays.map((r) => r.url);
  const loginName = `first-look-${crypto.randomUUID().slice(0, 8)}`;
  const did = await open(await browser(), urls);
  const made = await did("register", { loginName, password: PASSWORD });
  const signed = await did("signEvent", { kind: 0, created_at: Math.floor(Date.now() / 1000), tags: [], content: JSON.stringify({ name }) });
  const { RelayPool } = await import("@bitlogin/core/nostr");
  const pool = new RelayPool(urls);
  await pool.publishAll(signed.event ?? signed);
  pool.closeAll();
  return { loginName, publicKey: made.everydayPublicKey as string };
}

describe("a first look for a kept session, behind a quicker sign-in", () => {
  it("leaves the sign-in's own questions alone: the name is found, and a relay without the copies is given them", async () => {
    const who = await account("Ada");
    const here = await browser();
    const did = await open(here, [...relays, lacking].map((r) => r.url));
    // As the page does where the button is pressed first: the look waits behind the sign-in, and the profile is asked for
    // as soon as that has answered.
    const signIn = did("login", { loginName: who.loginName, password: PASSWORD }).then(() => did("loadProfile"));
    const look = did("restoreSession");
    expect(await look).toMatchObject({ restored: true, everydayPublicKey: who.publicKey });
    expect((await signIn).profile?.name).toBe("Ada");
    await expect.poll(() => lacking.storedEvents().length, { timeout: 8000 }).toBe(2);
    expect(await did("getSessionStatus")).toMatchObject({ unlocked: true, everydayPublicKey: who.publicKey, signerOnly: false });
  }, 60_000);

  it("still takes up another account that was signed in to meanwhile in the same browser", async () => {
    const [first, second] = [await account("Ada"), await account("Ben")];
    const urls = relays.map((r) => r.url);
    const here = await browser();
    await (await open(here, urls))("login", { loginName: first.loginName, password: PASSWORD });
    const kept = new Map(here.box);
    here.box.clear();
    const did = await open(here, urls);
    await did("login", { loginName: second.loginName, password: PASSWORD });
    // What another tab wrote since.
    for (const [key, value] of kept) here.box.set(key, value);
    expect(await did("restoreSession")).toMatchObject({ restored: true, everydayPublicKey: first.publicKey });
    expect((await did("loadProfile")).profile?.name).toBe("Ada");
  }, 60_000);

  it("still takes up the same account where its password was changed meanwhile in the same browser", async () => {
    const who = await account("Ada");
    const urls = relays.map((r) => r.url);
    const here = await browser();
    let did = await open(here, urls);
    await did("login", { loginName: who.loginName, password: PASSWORD });
    const before = new Map(here.box);
    await did("changePassword", { loginName: who.loginName, oldPassword: PASSWORD, newPassword: `${PASSWORD} changed` });
    const after = new Map(here.box);
    // A page open since before the change, and then what the other tab wrote.
    here.box.clear();
    for (const [key, value] of before) here.box.set(key, value);
    did = await open(here, urls);
    expect(await did("restoreSession")).toMatchObject({ restored: true });
    // It holds the login record from before, which no relay has any more.
    expect((await did("checkReplicaHealth")).credentialCurrentCount).toBe(0);
    for (const [key, value] of after) here.box.set(key, value);
    expect(await did("restoreSession")).toMatchObject({ restored: true, everydayPublicKey: who.publicKey });
    expect((await did("checkReplicaHealth")).credentialCurrentCount).toBe(3);
  }, 90_000);

  it("still says locked where the lock is on and shut, with nobody in hand", async () => {
    const who = await account("Ada");
    const did = await open(await browser(), relays.map((r) => r.url));
    await did("login", { loginName: who.loginName, password: PASSWORD });
    await did("lockEnable", { pin: "482915" });
    expect(await did("restoreSession")).toMatchObject({ restored: true, everydayPublicKey: who.publicKey });
    await did("lockNow");
    expect(await did("restoreSession")).toEqual({ restored: false, locked: true });
    expect(await did("getSessionStatus")).toMatchObject({ unlocked: false });
  }, 60_000);
});
