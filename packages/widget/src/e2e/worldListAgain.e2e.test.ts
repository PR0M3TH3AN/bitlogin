import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { MockRelay } from "../../../core/src/test-support/mockRelay.js";
import { NostrSigner } from "@bitlogin/core/account";
import { bytesToHex, generatePrivateKey, getPublicKeyHex } from "@bitlogin/core/crypto";
import { RelayPool } from "@bitlogin/core/nostr";
import { ownerListTemplate, readOwnerList } from "../embedded/guests.js";

/**
 * A world owner's guest or block list, changed on another device while the question stood open here (docs/guest-lists.md):
 * it is looked at again before it is signed. BitLogin's own worker, whole, on stand-in relays with throwaway accounts.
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


const CHANGED = "This list was just changed on another device, so nothing was saved. Open it again to see the change.";
const person = () => getPublicKeyHex(generatePrivateKey());
/** Signed in here, with the same account on another device that signs a list and sends it. */
const keeper = async () => {
  const page = await open(await browser());
  const key = generatePrivateKey();
  await page.did("register", { loginName: `keeper-${crypto.randomUUID().slice(0, 8)}`, password: PASSWORD, importKey: bytesToHex(key) });
  const other = new NostrSigner(key.slice());
  const subject = `37300:${other.getPublicKey()}:home`;
  const elsewhere = async (people: string[], createdAt: number, scope: "user-allow" | "user-deny" = "user-deny") => {
    const event = other.signEvent(ownerListTemplate({ scope, subject, people, createdAt })!);
    const pool = new RelayPool(relays.map((r) => r.url));
    await pool.publishAll(event, 5000);
    pool.closeAll();
    return event;
  };
  return { page, subject, elsewhere };
};
const now = () => Math.floor(Date.now() / 1000);

describe("signing a world's list", () => {
  it("keeps somebody blocked on another device blocked: nothing is signed over a newer list", async () => {
    const { page, subject, elsewhere } = await keeper();
    const [ann, bo, cy] = [person(), person(), person()];
    const first = await elsewhere([ann], now() - 60);
    expect((await page.did("guestListFind", { subject, scope: "user-deny" })).event.id).toBe(first.id);
    // While the question stands open here, Cy is blocked on the phone.
    await elsewhere([ann, cy], now() - 5);
    const answer = await page.ask("guestListSign", { subject, scope: "user-deny", people: [ann, bo], replaces: { id: first.id, created_at: first.created_at } });
    expect(answer).toMatchObject({ ok: false, error: CHANGED });
  }, 60_000);

  it("nor where a first list was started elsewhere meanwhile", async () => {
    const { page, subject, elsewhere } = await keeper();
    expect((await page.did("guestListFind", { subject, scope: "user-allow" })).event).toBeNull();
    await elsewhere([person()], now() - 5, "user-allow");
    expect(await page.ask("guestListSign", { subject, scope: "user-allow", people: [person()], replaces: null })).toMatchObject({ ok: false, error: CHANGED });
  }, 60_000);

  it("signs the change where the list is as it was, also where a world held a newer one than the relays", async () => {
    const { page, subject, elsewhere } = await keeper();
    const [ann, bo] = [person(), person()];
    const first = await elsewhere([ann], now() - 60);
    const signed = (await page.did("guestListSign", { subject, scope: "user-deny", people: [ann, bo], replaces: { id: first.id, created_at: first.created_at } })).event;
    expect(readOwnerList(signed, { root: [signed.pubkey] })).toMatchObject({ ok: true, entries: [ann, bo].sort() });
    // The relays still have the first one only; the world handed over the second.
    const next = (await page.did("guestListSign", { subject, scope: "user-deny", people: [bo], replaces: { id: signed.id, created_at: signed.created_at } })).event;
    expect(next.created_at).toBeGreaterThan(signed.created_at);
  }, 60_000);

  it("signs nothing that doesn't say which list it is built on", async () => {
    const { page, subject } = await keeper();
    expect((await page.ask("guestListSign", { subject, scope: "user-deny", people: [person()] })).ok).toBe(false);
  }, 60_000);
});
