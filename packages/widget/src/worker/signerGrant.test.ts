import { describe, expect, it } from "vitest";
import type { KeyValueStore } from "@bitlogin/core/storage";
import { deleteSignerGrant, GRANT_LIMITS, GRANTS_OPEN_SINCE_KEY, grantsOpenSince, grantSite, loadSignerGrant, saveSignerGrant } from "./signerGrant.js";

class TestStore implements KeyValueStore {
  values = new Map<string, string>();
  keys = new Map<string, CryptoKey>();
  async get(key: string): Promise<string | undefined> { return this.values.get(key); }
  async set(key: string, value: string): Promise<void> { this.values.set(key, value); }
  async delete(key: string): Promise<void> { this.values.delete(key); }
  async getOrCreateDeviceKey(key: string): Promise<CryptoKey> {
    let value = this.keys.get(key);
    if (!value) {
      value = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
      this.keys.set(key, value);
    }
    return value;
  }
}

const SITE = "https://app.example";
const NOW = 1_794_000_000;
const key = new Uint8Array(32).fill(7);
const grant = (over: Partial<Parameters<typeof saveSignerGrant>[1]> = {}) => ({ site: SITE, everydayPrivateKey: key, until: NOW + 3600, name: "Alice", signed: [1, 2, 3], ...over });

describe("what the embedded signer remembers for a site", () => {
  it("comes back as it was kept, and is never in the store in the clear", async () => {
    const store = new TestStore();
    expect(await saveSignerGrant(store, grant(), NOW)).toBe(true);
    const raw = [...store.values.values()].join("");
    expect(raw).not.toContain("07070707");
    expect(raw).not.toContain("Alice");
    // Under a name of its own: never where a full session is kept.
    expect([...store.values.keys()]).toEqual([`bitlogin:signer-grant:v1:${SITE}`]);
    expect([...store.keys.keys()]).toEqual(["bitlogin:signer-grant-device-key:v1"]);
    const back = await loadSignerGrant(store, SITE, NOW + 60);
    // Kept with a date, read in date: no end from then on (2026-12-04).
    expect(back).toMatchObject({ site: SITE, until: GRANT_LIMITS.openUntil, name: "Alice", signed: [1, 2, 3] });
    expect([...back!.everydayPrivateKey]).toEqual([...key]);
  });

  it("is for one site: another site, or another address of the same site, finds nothing", async () => {
    const store = new TestStore();
    await saveSignerGrant(store, grant(), NOW);
    expect(await loadSignerGrant(store, "https://other.example", NOW)).toBeNull();
    expect(await loadSignerGrant(store, "https://sub.app.example", NOW)).toBeNull();
    expect(await loadSignerGrant(store, "http://app.example", NOW)).toBeNull();
    // A record moved under another site's name is still for the site named inside it.
    store.values.set("bitlogin:signer-grant:v1:https://other.example", store.values.get(`bitlogin:signer-grant:v1:${SITE}`)!);
    expect(await loadSignerGrant(store, "https://other.example", NOW)).toBeNull();
  });

  it("stops at its date, and is removed then, where it keeps one (a site let read private messages)", async () => {
    const store = new TestStore();
    await saveSignerGrant(store, grant({ more: ["messages"] }), NOW);
    expect(await loadSignerGrant(store, SITE, NOW + 3599)).not.toBeNull();
    expect(await loadSignerGrant(store, SITE, NOW + 3600)).toBeNull();
    expect([...store.values.keys()].filter((k) => k.startsWith("bitlogin:signer-grant:v1:"))).toEqual([]);
  });

  it("has no end once remembered, known site or not, until it is taken back (2026-12-04, the owner)", async () => {
    const store = new TestStore();
    await saveSignerGrant(store, grant({ until: GRANT_LIMITS.openUntil }), NOW);
    expect((await loadSignerGrant(store, SITE, NOW))!.until).toBe(GRANT_LIMITS.openUntil);
    // Years on, still there: only a take-back or a sign-out ends it.
    expect(await loadSignerGrant(store, SITE, NOW + 10 * 365 * 24 * 3600)).not.toBeNull();
    const known = "https://bitvid.network";
    await saveSignerGrant(store, grant({ site: known, until: GRANT_LIMITS.openUntil }), NOW);
    expect((await loadSignerGrant(store, known, NOW + 400 * 24 * 3600))!.until).toBe(GRANT_LIMITS.openUntil);
    // Never past the far date, whatever is asked; a date beyond it in storage is not believed.
    await saveSignerGrant(store, grant({ until: GRANT_LIMITS.openUntil + 1 }), NOW);
    expect((await loadSignerGrant(store, SITE, NOW))!.until).toBe(GRANT_LIMITS.openUntil);
  });

  it("asks again after seven days where the site may read private messages (the owner, 2026-11-20)", async () => {
    const store = new TestStore();
    await saveSignerGrant(store, grant({ until: GRANT_LIMITS.openUntil, more: ["messages"] }), NOW);
    expect((await loadSignerGrant(store, SITE, NOW))!.until).toBe(NOW + GRANT_LIMITS.messagesSec);
    expect(await loadSignerGrant(store, SITE, NOW + GRANT_LIMITS.messagesSec)).toBeNull();
    expect(GRANT_LIMITS.messagesSec).toBe(7 * 24 * 3600);
  });

  it("judges a grant kept before 2026-12-04 once, by when this version first ran here: alive then, no end; past, ended", async () => {
    const store = new TestStore();
    const T = NOW + 6 * 24 * 3600;
    // Kept by the earlier version with an end, before this one ran here.
    await saveSignerGrant(store, grant({ until: NOW + 7 * 24 * 3600 }), NOW);
    await saveSignerGrant(store, grant({ site: "https://at-the-second.example", until: T }), NOW);
    await saveSignerGrant(store, grant({ site: "https://already-past.example", until: T - 1 }), NOW);
    // saveSignerGrant writes no marker; the first read by this version does, as now.
    expect(store.values.has(GRANTS_OPEN_SINCE_KEY)).toBe(false);
    expect(await grantsOpenSince(store, T)).toBe(T);
    expect(store.values.get(GRANTS_OPEN_SINCE_KEY)).toBe(String(T));
    // Alive at T: no end from then on, however late it is next read, and written so.
    expect((await loadSignerGrant(store, SITE, NOW + 60 * 24 * 3600))!.until).toBe(GRANT_LIMITS.openUntil);
    // Ending exactly at T, or before: ended, and removed when read. Never brought back.
    expect(await loadSignerGrant(store, "https://at-the-second.example", T + 3600)).toBeNull();
    expect(await loadSignerGrant(store, "https://already-past.example", T + 3600)).toBeNull();
    expect([...store.values.keys()].filter((k) => k.includes("at-the-second") || k.includes("already-past"))).toEqual([]);
    // The line is not moved by later reads.
    expect(await grantsOpenSince(store, T + 90 * 24 * 3600)).toBe(T);
  });

  it("writes the line again as now where it can't be read, so a lost marker brings nothing back", async () => {
    const store = new TestStore();
    store.values.set(GRANTS_OPEN_SINCE_KEY, "not a time");
    expect(await grantsOpenSince(store, NOW)).toBe(NOW);
    store.values.set(GRANTS_OPEN_SINCE_KEY, String(NOW + 10 * 24 * 3600));
    expect(await grantsOpenSince(store, NOW)).toBe(NOW);
  });

  it("keeps the count of room passes apart, across a page load", async () => {
    const store = new TestStore();
    await saveSignerGrant(store, grant({ signedPass: [5, 6, NaN as never] }), NOW);
    expect((await loadSignerGrant(store, SITE, NOW))!.signedPass).toEqual([5, 6]);
    await saveSignerGrant(store, grant({ signedPass: Array.from({ length: 40 }, (_, i) => i) }), NOW);
    expect((await loadSignerGrant(store, SITE, NOW))!.signedPass).toHaveLength(GRANT_LIMITS.passKept);
    await saveSignerGrant(store, grant(), NOW);
    expect((await loadSignerGrant(store, SITE, NOW))!.signedPass).toBeUndefined();
  });

  it("keeps nothing that isn't a grant, or where it couldn't be kept encrypted", async () => {
    const store = new TestStore();
    expect(await saveSignerGrant(store, grant({ site: "https://app.example/path" }), NOW)).toBe(false);
    expect(await saveSignerGrant(store, grant({ site: "javascript:alert(1)" }), NOW)).toBe(false);
    expect(await saveSignerGrant(store, grant({ everydayPrivateKey: new Uint8Array(5) }), NOW)).toBe(false);
    expect(await saveSignerGrant(store, grant({ until: NOW - 1 }), NOW)).toBe(false);
    const plain: KeyValueStore = { get: async () => undefined, set: async () => {}, delete: async () => {} };
    expect(await saveSignerGrant(plain, grant(), NOW)).toBe(false);
    expect([...store.values.keys()].filter((k) => k.startsWith("bitlogin:signer-grant:v1:"))).toEqual([]);
  });

  it("reads anything unreadable as nothing kept", async () => {
    const store = new TestStore();
    store.values.set(`bitlogin:signer-grant:v1:${SITE}`, "{not json");
    expect(await loadSignerGrant(store, SITE, NOW)).toBeNull();
    store.values.set(`bitlogin:signer-grant:v1:${SITE}`, JSON.stringify({ v: 1, iv: "AAAA", ciphertext: "AAAA" }));
    expect(await loadSignerGrant(store, SITE, NOW)).toBeNull();
  });

  it("is forgotten when asked, and only that site's", async () => {
    const store = new TestStore();
    await saveSignerGrant(store, grant(), NOW);
    await saveSignerGrant(store, grant({ site: "https://other.example" }), NOW);
    await deleteSignerGrant(store, SITE);
    expect(await loadSignerGrant(store, SITE, NOW)).toBeNull();
    expect(await loadSignerGrant(store, "https://other.example", NOW)).not.toBeNull();
  });

  it("counts the last signatures, and no more than it needs", async () => {
    const store = new TestStore();
    await saveSignerGrant(store, grant({ signed: Array.from({ length: 200 }, (_, i) => i) }), NOW);
    const back = await loadSignerGrant(store, SITE, NOW);
    expect(back!.signed).toHaveLength(GRANT_LIMITS.signedKept);
    expect(back!.signed.at(-1)).toBe(199);
  });

  it("a site is exactly an origin", () => {
    expect(grantSite(SITE)).toBe(SITE);
    for (const not of ["https://app.example/", "https://app.example/x", "javascript:alert(1)", "", 7, null, "app.example"]) expect(grantSite(not)).toBe("");
  });

  it("keeps what an application was approved for with the grant, and its sensitive count apart", async () => {
    const store = new TestStore();
    const permissions = { name: "Example", sign: [0, 1, 27235], appData: [], proofs: ["https://api.example"], read: [], peers: [] };
    expect(await saveSignerGrant(store, grant({ permissions, signed: [1, 2, 3], signedSensitive: [4] }), NOW)).toBe(true);
    const kept = await loadSignerGrant(store, SITE, NOW);
    expect(kept?.permissions).toEqual(permissions);
    expect(kept?.signed).toEqual([1, 2, 3]);
    expect(kept?.signedSensitive).toEqual([4]);
    // Not in the store in the clear either.
    expect([...store.values.values()].join("")).not.toContain("api.example");
    // A site that declared nothing has no set, and is counted as before.
    await saveSignerGrant(store, grant(), NOW);
    const plain = await loadSignerGrant(store, SITE, NOW);
    expect(plain?.permissions).toBeUndefined();
    expect(plain?.signedSensitive).toBeUndefined();
  });

  it("ends a grant whose permission set no longer reads as one, instead of restoring part of it", async () => {
    const store = new TestStore();
    // Written as a rule-abiding set would be, then the rule tightens: here, a kind that is now never signed.
    const permissions = { sign: [1, 27302], appData: [], proofs: [], read: [], peers: [] };
    expect(await saveSignerGrant(store, grant({ permissions }), NOW)).toBe(true);
    expect(await loadSignerGrant(store, SITE, NOW)).toBeNull();
    // And it is gone, so the user is asked again and sees what is asked.
    expect([...store.values.keys()].filter((k) => k.startsWith("bitlogin:signer-grant:v1:"))).toEqual([]);
  });

  it("ends a grant kept with a name no site may now hold, at once: any name, or one of BitLogin's", async () => {
    for (const appData of [["*"], ["bitlogin-drive:"], ["nswp:"], ["b"]]) {
      const store = new TestStore();
      const permissions = { sign: [30078], appData, proofs: [], read: [30078], peers: [] };
      expect(await saveSignerGrant(store, grant({ permissions }), NOW)).toBe(true);
      expect(await loadSignerGrant(store, SITE, NOW), appData[0]).toBeNull();
      expect([...store.values.keys()].filter((k) => k.startsWith("bitlogin:signer-grant:v1:"))).toEqual([]);
    }
    // The playground's own name is kept as it was.
    const store = new TestStore();
    const permissions = { sign: [30078], appData: ["nswp-agents/poc/"], proofs: [], read: [30078], peers: [] };
    await saveSignerGrant(store, grant({ permissions }), NOW);
    expect((await loadSignerGrant(store, SITE, NOW))?.permissions).toEqual(permissions);
  });
});

describe("which grant a signer frame takes up at an application's address (the rule per frame, 2026-11-30)", () => {
  const set = { site: "https://portal.bitblocks.network", permissions: { sign: [1, 27300], read: [] } };
  const plain = { site: "https://w1.bitblocks.network", more: ["follows"] };
  const device = { site: "https://w1.bitblocks.network", deviceGrant: { kind: 27305 } };

  it("gives an application's set only to a frame whose page declared a set", async () => {
    const { ownGrantFor } = await import("./signerGrant.js");
    // The application's own client declares its set: it is the application.
    expect(ownGrantFor(set, true)).toBe(set);
    // Any other frame at that address, the kit's world signer or a page that declares nothing: the set is passed
    // over, and what it then takes up is the family's grant or nothing, exactly as a site of the family.
    expect(ownGrantFor(set, false)).toBeNull();
    // A grant with no set is the site's own either way: a world's, with or without more; a headset's own key.
    for (const grant of [plain, device, { site: "https://w1.bitblocks.network" }] as { site: string; permissions?: unknown }[]) {
      expect(ownGrantFor(grant, false)).toBe(grant);
      expect(ownGrantFor(grant, true)).toBe(grant);
    }
    // Nothing kept is nothing, whatever the page declared: the family's is looked for next, or its guest.
    expect(ownGrantFor(null, true)).toBeNull();
    expect(ownGrantFor(null, false)).toBeNull();
  });

  it("is held by the worker where it restores, keeps and forgets, and by the frame where it declares", async () => {
    const { readFileSync } = await import("node:fs");
    const worker = readFileSync(new URL("./cryptoWorker.ts", import.meta.url), "utf8");
    const restore = worker.slice(worker.indexOf('case "signerRestore"'), worker.indexOf('case "signerCount"'));
    // Restore: the own grant goes through the rule, and only where none is taken is the family's, or a guest, looked for.
    expect(restore).toContain("const ownGrant = ownGrantFor(await loadSignerGrant(store, p.site, Date.now() / 1000), p.asApplication === true);");
    expect(restore).toContain("const family = !ownGrant && p.family !== undefined");
    // What is restored as a family's never carries a set: the session's set comes from the grant taken, and a family's has none.
    expect(restore).toContain("session.app = grant.permissions ? { site: grant.site, permissions: grant.permissions } : null;");
    const keep = worker.slice(worker.indexOf('case "signerKeep"'), worker.indexOf('case "signerRestore"'));
    // Keep: a family site's sign-in never deletes an application's own set at that address, and an application
    // allowed with its family leaves a family grant of the same account as it stands (its VR way, its device).
    expect(keep).toContain("if (session.family && !(await loadSignerGrant(store, p.site, now))?.permissions) await deleteSignerGrant(store, p.site);");
    expect(keep).toContain("if (standing && getPublicKeyHex(standing.everydayPrivateKey) === getPublicKeyHex(everydayPrivateKey)) continue;");
    // VR way is written only from a session that has it, and an application's session never does (handoff.ts).
    expect(keep).toContain("...(session.vr ? { vr: true } : {}),");
    // A set allowed on the phone beside VR way is written as the application's own grant, with no VR way in it, and the
    // phone never seals both into one session.
    const besideKept = keep.slice(keep.indexOf("const beside = session.beside;"));
    expect(besideKept).toContain("permissions: beside,");
    // And it is reached: nothing answers "kept" before it (2026-12-23).
    expect(keep.slice(0, keep.indexOf("const beside = session.beside;"))).not.toContain("return { kept };");
    expect(besideKept).toContain("memberOf: session.family,");
    expect(besideKept).not.toContain("vr: true");
    expect(worker).toContain("const app = offer.wants && offer.to && !own && !vr ? {");
    const forget = worker.slice(worker.indexOf('case "signerForget"'), worker.indexOf('case "signerHold"'));
    // Forget: signing out at the address ends its own grant and the family's of the same account, so both frames.
    expect(forget).toContain("const family = session.family ?? session.memberOf ?? (same ? named! : null);");
    const signer = readFileSync(new URL("../embedded/signer.ts", import.meta.url), "utf8");
    // The frame: VR asks are never answered where it is an application, whatever is kept.
    expect(signer).toContain("if (!vr || app) return say({ t: \"refused\", id: ask.id, words: VR_REFUSED });");
    expect(signer).toContain("if (vr && !app && isVrDrawn(ask)");
  });
});
