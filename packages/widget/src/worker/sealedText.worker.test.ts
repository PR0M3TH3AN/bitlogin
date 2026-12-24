import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NostrSigner } from "@bitlogin/core/account";
import { generatePrivateKey, getPublicKeyHex } from "@bitlogin/core/crypto";
import type { NostrEvent } from "@bitlogin/core/nostr";
import { sealHandoff } from "./handoff.js";

/** BitLogin's own worker, run here, holding an application's set as its hand-off carried it. */
async function workerFor(site: string, permissions: object | null, here = "https://bitlogin.network") {
  vi.resetModules();
  const waiting = new Map<string, (answer: { ok: boolean; result?: unknown; error?: string }) => void>();
  let hear: ((e: unknown) => void) | null = null;
  const location = { origin: here, hostname: new URL(here).hostname, protocol: new URL(here).protocol, href: here + "/" };
  vi.stubGlobal("location", location);
  vi.stubGlobal("self", {
    location,
    addEventListener: (what: string, on: (e: unknown) => void) => void (what === "message" && (hear = on)),
    postMessage: (m: { id?: string }) => {
      if (m.id) waiting.get(m.id)?.(m as never);
    }
  });
  // No relay is reached from here: every connection fails at once, and is written down.
  const reached: string[] = [];
  vi.stubGlobal("WebSocket", class {
    constructor(url: string) {
      reached.push(url);
      throw new Error("no network in this test");
    }
  });
  await import("./cryptoWorker.js");
  let n = 0;
  const ask = (action: string, payload?: unknown) =>
    new Promise<{ ok: boolean; result?: unknown; error?: string }>((answer) => {
      const id = `t${n++}`;
      waiting.set(id, answer);
      hear!({ data: { id, action, payload } });
    });
  const account = generatePrivateKey();
  const begun = (await ask("handoffBegin")).result as { recipientPublicKey: string };
  const sealed = sealHandoff(account, begun.recipientPublicKey, generatePrivateKey(), (permissions ? { site, permissions } : undefined) as never, { site });
  expect((await ask("handoffAccept", sealed)).ok).toBe(true);
  const me = new NostrSigner(account);
  const sign = async (note: { kind: number; tags?: string[][]; content: string }) => {
    const answer = await ask("signEvent", { created_at: Math.floor(Date.now() / 1000), tags: [], ...note });
    return answer.ok ? (answer.result as NostrEvent) : null;
  };
  const seal = async (text: string, peer = me.getPublicKey(), scheme = "nip44") => ((await ask("appEncrypt", { peerPublicKey: peer, text, scheme })).result as { text: string }).text;
  const open = async (event: unknown) => ((await ask("appDecryptEvent", { event })).result as { text: string } | undefined)?.text ?? null;
  return { ask, me, sign, seal, open, reached };
}

const SITE = "https://notes.example.org";
const SET = { name: "Notes", sign: [1, 4, 13, 10000, 30000, 30078], read: [4, 13, 10000, 30000, 30078], appData: ["notes-app/"] };
const own = (content: string) => ({ kind: 30078, tags: [["d", "notes-app/x"]], content });

describe("a sealed text in a note a site has signed", () => {
  beforeEach(() => void vi.unstubAllGlobals());
  afterEach(() => void vi.unstubAllGlobals());

  it("is signed where BitLogin sealed it for that site, and opens again", async () => {
    const app = await workerFor(SITE, SET);
    for (const scheme of ["nip44", "nip04"]) {
      const kept = await app.sign(own(await app.seal("mine", undefined, scheme)));
      expect(kept, scheme).not.toBeNull();
      expect(await app.open(kept)).toBe("mine");
    }
    const friend = getPublicKeyHex(generatePrivateKey());
    expect(await app.sign({ kind: 4, tags: [["p", friend]], content: await app.seal("hi", friend, "nip04") })).not.toBeNull();
    expect(await app.sign({ kind: 13, content: await app.seal("hi", friend) })).not.toBeNull();
    expect(await app.sign(own("not sealed at all"))).not.toBeNull();
  });

  it("is refused where it came from anywhere else, in every kind the site may sign", async () => {
    const app = await workerFor(SITE, SET);
    const me = app.me.getPublicKey();
    const friend = getPublicKeyHex(generatePrivateKey());
    for (const secret of [app.me.nip44Encrypt(me, "keys"), app.me.nip04Encrypt(me, "keys"), app.me.sealFor("https://other.example", me, "keys")]) {
      for (const note of [own(secret), { kind: 1, content: secret }, { kind: 4, tags: [["p", me]], content: secret }, { kind: 13, content: secret }, { kind: 10000, content: secret }, { kind: 30000, tags: [["d", "x"]], content: secret }]) {
        // Kind 4 is always read as the older scheme: a text of the newer one doesn't open there, and gives nothing.
        const signed = await app.sign(note);
        if (note.kind === 4 && !secret.includes("?iv=")) expect(await app.open(signed)).toBeNull();
        else expect(signed, String(note.kind)).toBeNull();
      }
    }
    // Nor one from their talk with somebody else, by naming that person.
    expect(await app.sign({ ...own(app.me.nip44Encrypt(friend, "between us")), tags: [["d", "notes-app/x"], ["p", friend]] })).toBeNull();
  });

  it("stays in the record that held it, and goes into no other", async () => {
    const app = await workerFor(SITE, SET);
    const me = app.me.getPublicKey();
    const content = app.me.nip44Encrypt(me, "muted in private");
    const list = app.me.signEvent({ kind: 10000, created_at: 5, tags: [["p", "a".repeat(64)]], content });
    // Not known here, and no relay to ask: refused.
    expect(await app.sign({ kind: 10000, content })).toBeNull();
    expect(app.reached.length).toBeGreaterThan(0);
    expect(await app.open(list)).toBe("muted in private");
    expect(await app.sign({ kind: 10000, tags: [["p", "b".repeat(64)]], content })).not.toBeNull();
    expect(await app.sign(own(content))).toBeNull();
    expect(await app.sign({ kind: 30000, tags: [["d", "x"]], content })).toBeNull();
  });

  it("nor may either of the two records others go by be signed or opened for a site", async () => {
    const app = await workerFor(SITE, SET);
    const me = app.me.getPublicKey();
    for (const d of ["bitportal/agents-computers", "bitlogin-site-yes"]) {
      const content = app.me.nip44Encrypt(me, "theirs");
      expect(await app.sign({ kind: 30078, tags: [["d", d]], content: await app.seal("mine") }), d).toBeNull();
      expect(await app.sign({ kind: 30078, tags: [["d", d]], content: "plain" }), d).toBeNull();
      expect(await app.open(app.me.signEvent({ kind: 30078, created_at: 5, tags: [["d", d]], content })), d).toBeNull();
      expect(await app.sign(own(content)), d).toBeNull();
    }
  });

  it("isn't opened by naming the person as a service", async () => {
    const service = getPublicKeyHex(generatePrivateKey());
    const app = await workerFor(SITE, { ...SET, peers: [service] });
    expect(await app.ask("appDecrypt", { peerPublicKey: service, text: app.me.nip44Encrypt(service, "hi") })).toMatchObject({ ok: true });
    expect(await app.ask("appDecrypt", { peerPublicKey: app.me.getPublicKey(), text: app.me.nip44Encrypt(app.me.getPublicKey(), "keys") })).toMatchObject({ ok: false });
  });

  it("isn't put in a note by a site that declared nothing", async () => {
    const world = await workerFor(SITE, null);
    expect(await world.sign({ kind: 1, content: "hello" })).not.toBeNull();
    expect(await world.sign({ kind: 1, content: world.me.nip44Encrypt(world.me.getPublicKey(), "keys") })).toBeNull();
  });
});
