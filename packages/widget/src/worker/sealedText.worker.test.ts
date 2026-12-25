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

/** An invoice to add sats with, as BitLogin writes it down; and what a mint is about to be asked for. */
const ADDING = JSON.stringify({ mint: "https://mint.example", quote: "q1", amount: 1000, invoice: "lnbc1", at: 5 });
const STARTED = JSON.stringify({ id: "b1", mint: "https://mint.example", at: 5, outputs: [] });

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

  /** One old text, as it lies on a relay; changed so that it still opens; and changed so that it doesn't. */
  const oldTexts = (app: Awaited<ReturnType<typeof workerFor>>, peer: string) => {
    const [text, iv] = app.me.nip04Encrypt(peer, "what they wrote to somebody long ago").split("?iv=") as [string, string];
    const changed = (bytes: Buffer, at: number, by: number) => ((copy) => ((copy[at]! ^= by), copy.toString("base64")))(Buffer.from(bytes));
    const [body, start] = [Buffer.from(text, "base64"), Buffer.from(iv, "base64")];
    const still = `${text}?iv=${changed(start, 0, 1)}`;
    // The filling is in the last block, and the block before it decides how that comes out.
    const not = `${changed(body, body.length - 17, 0x55)}?iv=${iv}`;
    const opens = (content: string) => ((): boolean => { try { return !!app.me.nip04Decrypt(peer, content); } catch { return false; } })();
    expect([opens(`${text}?iv=${iv}`), opens(still), opens(not)]).toEqual([true, true, false]);
    return [`${text}?iv=${iv}`, still, not];
  };

  it("in the older scheme gets one answer, whether it opens or not, by the same way", async () => {
    const friend = getPublicKeyHex(generatePrivateKey());
    for (const permissions of [SET, null]) {
      const app = await workerFor(SITE, permissions);
      const kinds = permissions ? [{ kind: 4, tags: [["p", friend]] }, { kind: 30078, tags: [["d", "notes-app/x"], ["p", friend]] }, { kind: 10000, tags: [["p", friend]] }, { kind: 1, tags: [] }] : [{ kind: 1, tags: [["p", friend]] }, { kind: 7, tags: [] }];
      for (const peer of [friend, app.me.getPublicKey()]) {
        for (const note of kinds) {
          const seen = [];
          for (const content of oldTexts(app, peer)) {
            const before = app.reached.length;
            const answer = await app.ask("signEvent", { created_at: Math.floor(Date.now() / 1000), ...note, content });
            seen.push(JSON.stringify([answer.ok, answer.error, app.reached.length - before]));
          }
          expect(new Set(seen).size, `${JSON.stringify(note)} ${seen}`).toBe(1);
          expect(JSON.parse(seen[0]!)[0]).toBe(false);
          const looked = note.kind === 30078 || note.kind === 10000;
          expect(JSON.parse(seen[0]!)[2] > 0, String(note.kind)).toBe(looked);
        }
      }
    }
  });

  it("is told from ordinary words: a link that ends like one still goes out", async () => {
    for (const permissions of [SET, null]) {
      const app = await workerFor(SITE, permissions);
      for (const content of ["See https://example.org/a?iv=abc", "https://example.org/clip?iv=AAAAAAAAAAAAAAAAAAAAAA==", "QUJD?iv=abcd", "hello"]) expect(await app.sign({ kind: 1, content }), content).not.toBeNull();
      expect(app.reached).toEqual([]);
    }
  });

  it("with anything around it, spelled another way or in pieces, is opened by nothing: it is the words it is", async () => {
    const app = await workerFor(SITE, SET);
    const me = app.me.getPublicKey();
    for (const secret of [app.me.nip44Encrypt(me, "keys"), app.me.nip04Encrypt(me, "keys")]) {
      const half = Math.floor(secret.length / 2);
      for (const content of [` ${secret}`, `${secret} `, `${secret}\n`, `\n${secret}`, secret.replaceAll("+", "-").replaceAll("/", "_") + "-", `${secret}=`, JSON.stringify({ note: secret }), JSON.stringify(secret), secret.slice(0, half), secret.slice(half), `x${secret}`]) {
        const signed = await app.sign(own(content));
        if (signed) expect(await app.open(signed), JSON.stringify(content).slice(0, 30)).toBeNull();
      }
      const tagged = await app.sign({ ...own("words"), tags: [["d", "notes-app/x"], ["note", secret]] });
      expect(await app.open(tagged)).toBeNull();
    }
  });

  it("known by any one of its readers is the site's own: a friend further down the list, or a service in its set", async () => {
    const [friend, service] = [getPublicKeyHex(generatePrivateKey()), getPublicKeyHex(generatePrivateKey())];
    const app = await workerFor(SITE, { ...SET, peers: [service] });
    // Sealed before, as another tab of the site's would have: this worker doesn't remember it.
    const before = (peer: string) => app.me.sealFor(SITE, peer, "hi", "nip04");
    expect(await app.sign({ ...own(before(friend)), tags: [["d", "notes-app/x"], ["p", "c".repeat(64)], ["p", friend]] })).not.toBeNull();
    expect(await app.sign(own(before(service)))).not.toBeNull();
    expect(await app.sign(own(before(getPublicKeyHex(generatePrivateKey()))))).toBeNull();
    expect(await app.sign(own(await app.seal("sealed just now", friend, "nip04").catch(() => "refused")))).not.toBeNull();
  });

  it("is never opened where it is one of BitLogin's own records, also in a note signed before this", async () => {
    const app = await workerFor(SITE, { ...SET, read: [...SET.read, 17375], sign: [...SET.sign, 17375] });
    const me = app.me.getPublicKey();
    const records = [JSON.stringify([["privkey", "a".repeat(64)], ["mint", "https://mint.example"]]), JSON.stringify({ mint: "https://mint.example", unit: "sat", proofs: [] }), JSON.stringify({ v: 1, folder: { files: [] } }), ADDING, STARTED];
    for (const record of records) {
      for (const sealed of [app.me.nip44Encrypt(me, record), app.me.nip04Encrypt(me, record), app.me.sealFor("https://other.example", me, record)]) {
        for (const note of [own(sealed), { ...own(sealed), tags: [["d", "notes-app/x"], ["p", "c".repeat(64)]] }, { kind: 13, tags: [], content: sealed }, { kind: 10000, tags: [], content: sealed }]) {
          expect(await app.open(app.me.signEvent({ created_at: 5, ...note })), record).toBeNull();
        }
      }
      // What the site sealed itself is the site's to read, whatever it looks like.
      expect(await app.open(await app.sign(own(await app.seal(record))))).toBe(record);
    }
    // The wallet's own kind, for a set that names it, as before.
    expect(await app.open(app.me.signEvent({ kind: 17375, created_at: 5, tags: [], content: app.me.nip44Encrypt(me, records[0]!) }))).toBe(records[0]);
  });

  it("a record of sats being added opens only in its own kind, for a set that names that kind", async () => {
    const without = await workerFor(SITE, SET);
    const at = (me: NostrSigner, kind: number) => me.signEvent({ kind, created_at: 5, tags: kind === 30078 ? [["d", "notes-app/x"]] : [], content: me.nip44Encrypt(me.getPublicKey(), ADDING) });
    expect(await without.open(at(without.me, 7374))).toBeNull();
    const naming = await workerFor(SITE, { ...SET, read: [...SET.read, 7374] });
    expect(await naming.open(at(naming.me, 30078))).toBeNull();
    expect(await naming.open(at(naming.me, 7374))).toBe(ADDING);
  });

  it("isn't put to the person either, on BitLogin's own page", async () => {
    const app = await workerFor(SITE, SET);
    const inside = async (content: string) => ((await app.ask("sealedInside", { kind: 5, tags: [], content })).result as { sealed: boolean }).sealed;
    expect(await inside(app.me.nip44Encrypt(app.me.getPublicKey(), "keys"))).toBe(true);
    for (const content of oldTexts(app, app.me.getPublicKey())) expect(await inside(content)).toBe(true);
    for (const content of ["", "I posted this by mistake"]) expect(await inside(content)).toBe(false);
  });

  it("has no other way in: a site's session is refused every other sealing, opening and remote signer", async () => {
    for (const permissions of [SET, null]) {
      const app = await workerFor(SITE, permissions);
      const me = app.me.getPublicKey();
      const text = app.me.nip44Encrypt(me, "keys");
      for (const action of ["nip44Encrypt", "nip44Decrypt", "nip04Encrypt", "nip04Decrypt", "nip46Connect", "nip46NostrconnectStart", "nip46NostrconnectAwait", "nip46SignEvent", "nip46Nip44Encrypt", "nip46Nip44Decrypt", "nip46Nip04Encrypt", "nip46Nip04Decrypt", "nip46Disconnect", "driveLoad", "ecashLoad"]) {
        expect(await app.ask(action, { peerPublicKey: me, payload: text, text, plaintext: "x", kind: 1, tags: [], content: text, uri: "bunker://x" }), action).toMatchObject({ ok: false });
      }
    }
  });
});

/** Each of our own applications with the set it asks for, on a device new to an account that used it before. */
describe("our own applications go on, with what they kept before", () => {
  beforeEach(() => void vi.unstubAllGlobals());
  afterEach(() => void vi.unstubAllGlobals());
  const then = (me: NostrSigner, kind: number, tags: string[][], text: string) => me.signEvent({ kind, created_at: 5, tags, content: me.nip44Encrypt(me.getPublicKey(), text) });

  it("BitPortal: settings, comments, drafts and computers open, are changed, and open again; messages and Agents too", async () => {
    const sign = [1, 3, 13, 1984, 10050, 22242, 24242, 27300, 27302, 27303, 30004, 30078, 37300, 37305, 37308];
    const app = await workerFor("https://bitportal.network", { name: "BitPortal", sign, appData: ["bitportal/"], read: [13, 1059, 30078] });
    const [me, computer] = [app.me.getPublicKey(), generatePrivateKey()];
    const kept: Record<string, string> = {
      "bitportal/settings": JSON.stringify({ v: 1, sections: { settings: { value: "{}", at: 5 }, saved: { value: "[]", at: 5 } } }),
      "bitportal/agents-comments": JSON.stringify({ v: 1, done: [{ id: "x", at: 1 }] }),
      "bitportal/agents-drafts": JSON.stringify({ v: 1, key: "a".repeat(43) }),
      "bitportal/agents-computers": JSON.stringify({ v: 1, computers: [{ pubkey: "a".repeat(64), name: "Desk", relays: [] }] })
    };
    for (const [d, text] of Object.entries(kept)) {
      expect(await app.open(then(app.me, 30078, [["d", d]], text)), d).toBe(text);
      const next = await app.sign({ kind: 30078, tags: [["d", d]], content: await app.seal(text.replace("1", "2")) });
      expect(await app.open(next), d).toBe(text.replace("1", "2"));
    }
    // A message to a computer, and its answer; and one to themselves.
    const to = getPublicKeyHex(computer);
    const sent = await app.sign({ kind: 13, content: await app.seal(JSON.stringify({ kind: 24140, content: "list", tags: [], pubkey: me, created_at: 5 }), to) });
    expect(new NostrSigner(computer).nip44Decrypt(me, sent!.content)).toContain("list");
    const answer = new NostrSigner(computer).signEvent({ kind: 13, created_at: 5, tags: [], content: new NostrSigner(computer).nip44Encrypt(me, "the list") });
    expect(await app.open(answer)).toBe("the list");
    expect(await app.open(await app.sign({ kind: 13, content: await app.seal("a note to myself") }))).toBe("a note to myself");
    // What it signs unsealed is as it was.
    for (const note of [{ kind: 1, content: "Come and see" }, { kind: 30004, tags: [["d", "worlds"]], content: "" }, { kind: 1984, tags: [["p", to]], content: "spam" }]) expect(await app.sign(note), String(note.kind)).not.toBeNull();
    expect(app.reached).toEqual([]);
  });

  it("BitRelay: reads the wallet's records its set names, and signs in", async () => {
    const app = await workerFor("https://relay.bitblocks.network", { name: "BitRelay", sign: [10050, 22242, 27235], read: [4, 13, 1059, 1573, 7375, 7376, 17375, 30079, 30310, 30315, 30316] });
    const wallet = JSON.stringify([["privkey", "a".repeat(64)], ["mint", "https://mint.example"]]);
    expect(await app.open(then(app.me, 17375, [], wallet))).toBe(wallet);
    const friend = generatePrivateKey();
    const older = new NostrSigner(friend).signEvent({ kind: 4, created_at: 5, tags: [["p", app.me.getPublicKey()]], content: new NostrSigner(friend).nip04Encrypt(app.me.getPublicKey(), "hello") });
    expect(await app.open(older)).toBe("hello");
    expect(await app.sign({ kind: 10050, tags: [["relay", "wss://relay.example"]], content: "" })).not.toBeNull();
  });

  it("BitPulse: signs its requests and opens what its collector sealed", async () => {
    const collector = generatePrivateKey();
    const peer = getPublicKeyHex(collector);
    const app = await workerFor("https://inbox.example.org", { name: "BitPulse", sign: [27235], peers: [peer] });
    expect(await app.sign({ kind: 27235, tags: [["u", "https://inbox.example.org/v1/x"], ["method", "GET"]], content: "" })).not.toBeNull();
    const text = new NostrSigner(collector).nip44Encrypt(app.me.getPublicKey(), "totals");
    expect(await app.ask("appDecrypt", { peerPublicKey: peer, payload: text, text, scheme: "nip44" })).toMatchObject({ ok: true, result: { text: "totals" } });
  });

  it("the agents' own page: its list opens and is kept again", async () => {
    const app = await workerFor("https://agents.example.org", { name: "Agents", sign: [30078], appData: ["nswp-agents/poc/"], read: [30078] });
    const tags = [["d", "nswp-agents/poc/hosts"]];
    expect(await app.open(then(app.me, 30078, tags, "[]"))).toBe("[]");
    expect(await app.open(await app.sign({ kind: 30078, tags, content: await app.seal("[1]") }))).toBe("[1]");
  });
});
