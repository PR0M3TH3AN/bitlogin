import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { MockRelay } from "../../../core/src/test-support/mockRelay.js";

/**
 * A limit on what is paid without a question is raised only after the person's own password or passkey (docs/paying.md):
 * BitLogin's own worker, whole, over a store in memory. Stand-in relays and throwaway accounts.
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

const ALL = 0;
const names = () => `limit-${crypto.randomUUID().slice(0, 8)}`;
const account = async (on: Awaited<ReturnType<typeof browser>>) => {
  const page = await open(on);
  const loginName = names();
  await page.did("register", { loginName, password: PASSWORD });
  await page.did("wordsSaved");
  return { page, loginName };
};
const refused = async (page: Awaited<ReturnType<typeof open>>, action: string, payload: unknown) => {
  const answer = (await page.ask(action, payload)) as { ok: boolean; errorName?: string };
  expect(answer).toMatchObject({ ok: false, errorName: "ProofNeededError" });
};

describe("raising a limit", () => {
  it("asks who it is, for a site's payments; lowering asks nothing", async () => {
    const { page, loginName } = await account(await browser());
    await refused(page, "paySettingsSave", { limitSats: 10_000 });
    await refused(page, "paySettingsSave", { limitSats: ALL });
    expect(await page.did("paySettingsLoad")).toMatchObject({ limitSats: 1000 });

    // A wrong password proves nothing.
    expect((await page.ask("proveSelf", { loginName, password: "not the password at all 12" })).ok).toBe(false);
    await refused(page, "paySettingsSave", { limitSats: 10_000 });

    await page.did("proveSelf", { loginName, password: PASSWORD });
    expect(await page.did("paySettingsSave", { limitSats: ALL })).toMatchObject({ limitSats: ALL });
    expect(await page.did("getSessionStatus")).toMatchObject({ unlocked: true });
  }, 90_000);

  it("is asked again when the page is opened anew, and going down from no limit isn't raising", async () => {
    const here = await browser();
    const { page, loginName } = await account(here);
    await page.did("proveSelf", { loginName, password: PASSWORD });
    await page.did("paySettingsSave", { limitSats: 100_000 });

    const again = await open(here);
    await again.did("restoreSession");
    await refused(again, "paySettingsSave", { limitSats: ALL });
    expect(await again.did("paySettingsSave", { limitSats: 10_000 })).toMatchObject({ limitSats: 10_000 });
    await refused(again, "paySettingsSave", { limitSats: 100_000 });
    // An order kept for a purchase is no limit, and is never held up by this.
    expect((await again.ask("paySettingsSave", { removeOrder: "none" })).ok).toBe(true);
  }, 90_000);

  it("holds for five minutes, and not for somebody else's password", async () => {
    const other = await account(await browser());
    const { page, loginName } = await account(await browser());
    expect(await page.ask("proveSelf", { loginName: other.loginName, password: PASSWORD })).toMatchObject({ ok: false });
    await refused(page, "paySettingsSave", { limitSats: 10_000 });
    await page.did("proveSelf", { loginName, password: PASSWORD });
    const now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now + 5 * 60_000 + 2000);
    await refused(page, "paySettingsSave", { limitSats: 10_000 });
  }, 90_000);

  it("covers what file servers may charge without a question", async () => {
    const { page, loginName } = await account(await browser());
    await refused(page, "driveSave", { settings: { autoPaySats: 50 } });
    await page.did("proveSelf", { loginName, password: PASSWORD });
    expect(await page.did("driveSave", { settings: { autoPaySats: 50 } })).toMatchObject({ settings: { autoPaySats: 50 } });
    expect(await page.did("driveSave", { settings: { autoPaySats: 20 } })).toMatchObject({ settings: { autoPaySats: 20 } });
  }, 90_000);
});
