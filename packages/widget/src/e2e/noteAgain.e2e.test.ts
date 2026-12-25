import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { MockRelay } from "../../../core/src/test-support/mockRelay.js";
import { NostrSigner } from "@bitlogin/core/account";
import { bytesToHex, generatePrivateKey, getPublicKeyHex } from "@bitlogin/core/crypto";
import { buildLookNote } from "../embedded/look.js";

/**
 * A look or an item that no relay has confirmed, sent again from BitLogin's window (docs/sign-in-window.md §SW22): the
 * very same signed note, never a second one. BitLogin's own worker, whole, on stand-in relays with throwaway accounts.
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


const now = () => Math.floor(Date.now() / 1000);
const refuse = (me: string, on: boolean) => relays.forEach((r) => void (on ? r.refusePublishFrom.add(me) : r.refusePublishFrom.delete(me)));
const held = (kind: number, me: string) => relays.map((r) => r.storedEvents().filter((e) => e.kind === kind && e.pubkey === me).map((e) => e.id));
const person = async () => {
  const page = await open(await browser());
  const key = generatePrivateKey();
  await page.did("register", { loginName: `again-${crypto.randomUUID().slice(0, 8)}`, password: PASSWORD, importKey: bytesToHex(key) });
  return { page, me: getPublicKeyHex(key), signer: new NostrSigner(key.slice()) };
};
const item = (created_at: number) => ({ kind: 37303, tags: [["d", "tin-blade"], ["title", "Tin blade"]], content: "", created_at });

describe("a note sent again", () => {
  it.each([
    ["lookSave", () => buildLookNote({ color: "#336699" }, undefined, now())],
    ["itemSave", () => item(now())]
  ] as const)("%s: comes back signed when no relay took it, and goes out as that one note", async (action, note) => {
    const { page, me } = await person();
    refuse(me, true);
    const first = await page.did(action, { event: note() });
    expect(first.accepted).toBe(0);
    expect(held(first.event.kind, me).flat()).toEqual([]);
    refuse(me, false);
    const second = await page.did(action, { event: first.event });
    expect(second.accepted).toBeGreaterThan(0);
    expect(second.event).toEqual(first.event);
    // And once more, for a press too many: still one.
    await page.did(action, { event: first.event });
    expect(held(first.event.kind, me)).toEqual(relays.map(() => [first.event.id]));
  }, 120_000);

  it("takes a note signed long before, and refuses one that isn't theirs, was changed, or is dated far off unsigned", async () => {
    const { page, me, signer } = await person();
    const old = signer.signEvent(item(now() - 3600));
    expect((await page.did("itemSave", { event: old })).event.id).toBe(old.id);
    const stranger = new NostrSigner(generatePrivateKey());
    const { sig: _, ...unsigned } = old;
    for (const event of [stranger.signEvent(item(now())), { ...old, tags: [["d", "tin-blade"], ["title", "Gold blade"]] }, { ...old, sig: "0".repeat(128) }, unsigned]) expect((await page.ask("itemSave", { event })).ok).toBe(false);
    expect(new Set(held(37303, me).flat())).toEqual(new Set([old.id]));
  }, 120_000);
});
