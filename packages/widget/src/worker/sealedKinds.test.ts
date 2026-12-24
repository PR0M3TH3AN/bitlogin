import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NostrSigner } from "@bitlogin/core/account";
import { generatePrivateKey, getPublicKeyHex } from "@bitlogin/core/crypto";
import { sealHandoff } from "./handoff.js";

/** BitLogin's own worker, run here, holding an application's set as its hand-off carried it. */
async function workerFor(site: string, here = "https://bitlogin.network") {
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
  const sealed = sealHandoff(account, begun.recipientPublicKey, generatePrivateKey(), { site, permissions: { name: "An app", sign: [13, 1059], read: [1059] } }, { site });
  expect((await ask("handoffAccept", sealed)).result).toMatchObject({ app: { site } });
  const reader = generatePrivateKey();
  const opens = new NostrSigner(reader);
  return {
    ask,
    me: getPublicKeyHex(account),
    /** What the reader's side gets of it, or null where BitLogin refused. */
    encrypt: async (text: string, scheme: "nip44" | "nip04" = "nip44") => {
      const answer = await ask("appEncrypt", { peerPublicKey: getPublicKeyHex(reader), text, scheme });
      if (!answer.ok) return null;
      const made = (answer.result as { text: string }).text;
      return scheme === "nip04" ? opens.nip04Decrypt(getPublicKeyHex(account), made) : opens.nip44Decrypt(getPublicKeyHex(account), made);
    }
  };
}

const note = (kind: number) => JSON.stringify({ kind, created_at: 1, tags: [["verb", "list"]], content: "{}" });
const PORTAL = ["https://portal.bitblocks.network", "https://bitportal.network", "https://www.bitportal.network"];

describe("a note of a kind one application keeps to itself, sealed inside a message", () => {
  beforeEach(() => void vi.unstubAllGlobals());
  afterEach(() => void vi.unstubAllGlobals());

  it("is encrypted for BitPortal, at each of its addresses", async () => {
    for (const site of PORTAL) {
      const app = await workerFor(site);
      expect(await app.encrypt(note(24140)), site).toBe(note(24140));
    }
  });

  it("is refused for every other site, whatever it says of itself and however it is written", async () => {
    const written = [
      note(24140),
      ` \n${note(24140)}`,
      `\uFEFF${note(24140)}`,
      '{"kind":1,"\\u006bind":2.414e4}',
      JSON.stringify({ kind: 24140, tags: [["site", PORTAL[0]]], origin: PORTAL[0], content: "" })
    ];
    for (const site of ["https://chat.example.org", "https://forge.bitblocks.network", "https://bitunlock.network", "https://portal.bitblocks.network.example.org"]) {
      const app = await workerFor(site);
      for (const text of written) for (const scheme of ["nip44", "nip04"] as const) expect(await app.encrypt(text, scheme), `${site} ${scheme} ${text}`).toBeNull();
    }
  });

  it("leaves everything else an application seals as it was", async () => {
    const app = await workerFor("https://chat.example.org");
    for (const text of [note(14), "hello", "", "24140", "null", '{"kind":"24140"}', JSON.stringify({ kind: 1, content: note(24140) }), `\uFEFF\uFEFF${note(24140)}`]) {
      if (text) expect(await app.encrypt(text), text).not.toBeNull();
    }
  });

  it("can't be had by another way: a site's signer has no encryption but that one", async () => {
    const app = await workerFor("https://chat.example.org");
    for (const action of ["nip44Encrypt", "nip04Encrypt"]) {
      expect(await app.ask(action, { peerPublicKey: app.me, plaintext: note(24140) }), action).toMatchObject({ ok: false });
    }
    for (const action of ["worldSeal", "sessionsSeal"]) expect(await app.ask(action, { to: app.me, text: note(24140) }), action).toMatchObject({ ok: false });
  });

  it("works between two local copies, so it can be tried before it is live, and not from a local page to the real address", async () => {
    expect(await (await workerFor("https://localhost:5173", "https://localhost:4174")).encrypt(note(24140))).toBe(note(24140));
    expect(await (await workerFor("https://localhost:5173")).encrypt(note(24140))).toBeNull();
  });
});
