import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { MockRelay } from "../../../core/src/test-support/mockRelay.js";
import { bytesToHex, generatePrivateKey } from "@bitlogin/core/crypto";

/**
 * A new account's 12 words, kept with the sign-in until the person says they have them: BitLogin's own worker, whole,
 * its page closed and opened again as a second worker over the same store. Stand-in relays and throwaway accounts.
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
const signUp = (page: { did: (action: string, payload?: unknown) => Promise<any> }, also = {}) =>
  page.did("register", { loginName: `words-${crypto.randomUUID().slice(0, 8)}`, password: PASSWORD, ...also });
/** Everything this browser keeps, each record opened with its own device key: what somebody holding the browser could read. */
const opened = async (on: Awaited<ReturnType<typeof browser>>) => {
  const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  let sealed = 0;
  const texts: string[] = [];
  for (const value of on.box.values()) {
    texts.push(value);
    let record: { iv?: string; ciphertext?: string } | null = null;
    try {
      record = JSON.parse(value);
    } catch {
      /* not a record */
    }
    if (typeof record?.iv !== "string" || typeof record.ciphertext !== "string") continue;
    texts.push(new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes(record.iv) }, on.device, bytes(record.ciphertext))));
    sealed++;
  }
  return { sealed, all: texts.join("\n") };
};
/** Whether this browser's open record says the step is still to be done. */
const saidOpenly = (on: { box: Map<string, string> }) => JSON.parse(on.box.get("bitlogin:session-public:v1") ?? "{}").wordsUnsaved ?? false;

describe("a new account's 12 words, until the person says they have them", () => {
  it("are there again when the page is closed before that, sealed, and gone once it is said", async () => {
    const here = await browser();
    const made = await signUp(await open(here));
    expect(saidOpenly(here)).toBe(true);
    // Sealed as the sign-in is: in nothing this browser keeps can one word of them be read beside another.
    const words = made.recoveryPhrase.split(" ");
    for (const [key, value] of here.box) expect(value, key).not.toContain(`${words[0]} ${words[1]}`);

    // Opened with the browser's own key they are there, in both places the sign-in is kept: so the look below can see them.
    const before = await opened(here);
    expect(before.sealed).toBe(2);
    expect(before.all.split(made.recoveryPhrase)).toHaveLength(3);

    const again = await open(here);
    expect(await again.did("restoreSession")).toMatchObject({ restored: true, everydayPublicKey: made.everydayPublicKey, wordsUnsaved: true });
    expect(await again.did("wordsWaiting")).toEqual({ words: { phrase: made.recoveryPhrase, loginName: expect.any(String) } });
    await again.did("wordsSaved");
    // Gone at once from everything kept here, opened: the phrase, any two of its words together, and the field itself.
    const after = await opened(here);
    expect(after.sealed).toBe(2);
    for (let i = 0; i < 11; i++) expect(after.all).not.toContain(`${words[i]} ${words[i + 1]}`);
    expect(after.all).not.toContain("unsavedWords");
    expect(await again.did("wordsWaiting")).toEqual({ words: null });
    expect(saidOpenly(here)).toBe(false);

    const later = await open(here);
    expect(await later.did("restoreSession")).not.toHaveProperty("wordsUnsaved");
    expect(await later.did("wordsWaiting")).toEqual({ words: null });
  }, 90_000);

  it("say what the step needs of them: a passkey's account, and a key that was brought in", async () => {
    const passkey = await browser();
    const one = await signUp(await open(passkey), { passkey: true });
    const its = await open(passkey);
    await its.did("restoreSession");
    expect((await its.did("wordsWaiting")).words).toEqual({ phrase: one.recoveryPhrase, passkey: true });

    const brought = await browser();
    const two = await signUp(await open(brought), { importKey: bytesToHex(generatePrivateKey()) });
    const theirs = await open(brought);
    await theirs.did("restoreSession");
    expect((await theirs.did("wordsWaiting")).words).toMatchObject({ phrase: two.recoveryPhrase, imported: true });
  }, 90_000);

  it("stay with their own account through a lock turned on and off, and a second account signed in", async () => {
    const here = await browser();
    const page = await open(here);
    const first = await signUp(page);
    await page.did("lockEnable", { pin: "493817" });
    expect((await page.did("wordsWaiting")).words).toMatchObject({ phrase: first.recoveryPhrase });

    const locked = await open(here);
    expect(await locked.did("restoreSession")).toEqual({ restored: false, locked: true, wordsUnsaved: true });
    expect(await locked.ask("wordsWaiting")).toMatchObject({ ok: false });
    expect(await locked.did("lockOpen", { pin: "493817" })).toMatchObject({ ok: true });
    expect((await locked.did("wordsWaiting")).words).toMatchObject({ phrase: first.recoveryPhrase });
    await locked.did("lockDisable", { pin: "493817" });
    expect((await locked.did("wordsWaiting")).words).toMatchObject({ phrase: first.recoveryPhrase });

    await locked.did("accountsAdd");
    const second = await signUp(locked);
    await locked.did("wordsSaved");
    expect(saidOpenly(here)).toBe(false);
    // The first can't be taken off this device by a press on its row, its words unseen.
    expect(await locked.ask("accountsRemove", { pubkey: first.everydayPublicKey })).toMatchObject({ ok: false });
    await locked.did("accountsSwitch", { pubkey: first.everydayPublicKey });
    expect((await locked.did("wordsWaiting")).words).toMatchObject({ phrase: first.recoveryPhrase });
    expect(saidOpenly(here)).toBe(true);
    await locked.did("wordsSaved");
    await locked.did("accountsSwitch", { pubkey: second.everydayPublicKey });
    await locked.did("accountsRemove", { pubkey: first.everydayPublicKey });
  }, 120_000);

  it("are said to be waiting also where the page's first look comes right behind the sign-in", async () => {
    const here = await browser();
    const page = await open(here);
    const loginName = `words-${crypto.randomUUID().slice(0, 8)}`;
    await page.did("register", { loginName, password: PASSWORD });
    const [, look] = await Promise.all([page.did("login", { loginName, password: PASSWORD }), page.did("restoreSession")]);
    expect(look).toMatchObject({ restored: true, wordsUnsaved: true });
    expect(saidOpenly(here)).toBe(true);
    await page.did("wordsSaved");
    expect(await page.did("restoreSession")).not.toHaveProperty("wordsUnsaved");
  }, 90_000);

  it("are still there after signing in again with the password, and leave this browser with a sign-out", async () => {
    const here = await browser();
    const page = await open(here);
    const loginName = `words-${crypto.randomUUID().slice(0, 8)}`;
    const made = await page.did("register", { loginName, password: PASSWORD });
    await page.did("login", { loginName, password: PASSWORD });
    expect((await page.did("wordsWaiting")).words).toMatchObject({ phrase: made.recoveryPhrase });
    expect((await opened(here)).all).toContain(made.recoveryPhrase);
    await page.did("logout");
    expect(saidOpenly(here)).toBe(false);
    // Nothing of them, nor of the sign-in they were kept in, in anything left here.
    const left = await opened(here);
    expect(left.sealed).toBe(0);
    const words = made.recoveryPhrase.split(" ");
    for (let i = 0; i < 11; i++) expect(left.all).not.toContain(`${words[i]} ${words[i + 1]}`);
    expect(left.all).not.toMatch(/unsavedWords|everydayPrivateKeyHex/u);
    await page.did("login", { loginName, password: PASSWORD });
    expect((await page.did("wordsWaiting")).words).toBeNull();
  }, 90_000);
});
