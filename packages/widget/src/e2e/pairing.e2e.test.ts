/**
 * Signing in a headset from your phone (docs/pair-a-headset.md), over stand-in relays that keep no ephemeral note,
 * as real ones don't: the headset's offer, found by the phone; the number to match; the hand-off, opened once by the
 * one-time key. Failing before it was built.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MockRelay } from "../../../core/src/test-support/mockRelay.js";
import { generatePrivateKey, getPublicKeyHex } from "@bitlogin/core/crypto";
import { NostrSigner } from "@bitlogin/core/account";
import { RelayPool, type NostrEvent } from "@bitlogin/core/nostr";
import { makePairSalt, PAIR_KIND, PAIR_TRIED_MOST, pairHint } from "../embedded/pair.js";
import { pairTag } from "../worker/pairing.js";
import { readPermissions } from "../embedded/permissions.js";
import { openAppHandoff, sealHandoff } from "../worker/handoff.js";
import { phonePairing, startHeadsetPairing } from "../worker/pairing.js";
import { readAccount, sealAccount } from "../worker/accountHandoff.js";
import { readQrText } from "../embedded/pairQr.js";

const SITE = "https://portal.bitblocks.network";
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const until = async (ok: () => boolean, ms = 8000) => {
  const end = Date.now() + ms;
  while (!ok() && Date.now() < end) await sleep(50);
  return ok();
};

describe("pairing a headset from a phone", () => {
  let relays: MockRelay[] = [];
  let urls: string[] = [];
  beforeEach(async () => {
    relays = await Promise.all([MockRelay.start(), MockRelay.start()]);
    // As real relays: an ephemeral note is passed on to whoever is listening, and kept by none.
    for (const r of relays) r.keepsEphemeral = false;
    urls = relays.map((r) => r.url);
  });
  afterEach(async () => {
    await Promise.all(relays.map((r) => r.close()));
  });

  it("finds the offer by its code, matches the number, and opens the hand-off once", async () => {
    const headset = await startHeadsetPairing({ relayUrls: urls, site: SITE, device: "Meta Quest Browser", republishMs: 300 });
    try {
      expect(headset.state().status).toBe("waiting");
      const phone = phonePairing({ relayUrls: urls });
      // Found only because the headset says it again while it waits: no relay kept the first.
      const offers = await phone.find(headset.code.toLowerCase().replace("-", " "), { waitMs: 2500, settleMs: 600 });
      expect(offers).toHaveLength(1);
      expect(offers[0]).toMatchObject({ site: SITE, device: "Meta Quest Browser" });
      // The number the headset shows is the one the phone sent.
      const number = await phone.found(offers[0]!);
      expect(await until(() => headset.state().status === "found")).toBe(true);
      expect(headset.state().number).toBe(number);
      // The hand-off, sealed to the headset's one-time key, with the device id.
      const everyday = generatePrivateKey();
      const device = "0123456789abcdef0123456789abcdef";
      await phone.answer(offers[0]!, sealHandoff(everyday, offers[0]!.key, generatePrivateKey(), undefined, { site: SITE, remember: true, device }));
      expect(await until(() => headset.state().status === "paired")).toBe(true);
      const opened = headset.state().opened!;
      expect(getPublicKeyHex(opened.key)).toBe(getPublicKeyHex(everyday));
      expect(opened).toMatchObject({ site: SITE, remember: true, device });
      // Once: a second answer opens nothing, the one-time key being gone.
      await phone.answer(offers[0]!, sealHandoff(generatePrivateKey(), offers[0]!.key, generatePrivateKey(), undefined, { site: SITE, remember: true }));
      await sleep(600);
      expect(getPublicKeyHex(headset.state().opened!.key)).toBe(getPublicKeyHex(everyday));
    } finally {
      headset.cancel();
    }
  }, 30_000);

  it("the whole account (2026-12-15): the offer names the page's key and address; the answer carries the account beside the world's grant, or alone, kept sealed for that page", async () => {
    const PAGE = "https://bitlogin.network";
    const event = (id: string): NostrEvent => ({ id, pubkey: "a".repeat(64), created_at: 1, kind: 30078, tags: [], content: "", sig: "b".repeat(128) });
    const whole = { everydayPrivateKey: generatePrivateKey(), accountId: "acct", recoveryPublicKey: "c".repeat(64), activeCredentialEvent: event("cred"), activeRecoveryEvent: event("rec") };
    const world = generatePrivateKey();
    const page = generatePrivateKey();
    // Beside a world's grant: one answer, two seals, each for its own key.
    const both = await startHeadsetPairing({ relayUrls: urls, site: SITE, device: "Meta Quest Browser", republishMs: 300, to: getPublicKeyHex(world), account: { key: getPublicKeyHex(page), page: PAGE } });
    // Alone, for BitLogin's own account page.
    const alone = await startHeadsetPairing({ relayUrls: urls, site: PAGE, device: "a browser", republishMs: 300, account: { key: getPublicKeyHex(page), page: PAGE } });
    try {
      for (const [headset, withGrant] of [[both, true], [alone, false]] as const) {
        const phone = phonePairing({ relayUrls: urls });
        const offers = await phone.find(headset.code, { waitMs: 2500, settleMs: 600 });
        expect(offers).toHaveLength(1);
        expect(offers[0]).toMatchObject({ account: getPublicKeyHex(page), page: PAGE });
        expect(!!offers[0]!.to).toBe(withGrant);
        await phone.found(offers[0]!);
        expect(await until(() => headset.state().status === "found")).toBe(true);
        const grant = withGrant ? sealHandoff(whole.everydayPrivateKey, offers[0]!.to!, generatePrivateKey(), undefined, { site: SITE, remember: true }) : null;
        await phone.answer(offers[0]!, grant, sealAccount(whole, offers[0]!.account!, offers[0]!.page!, 1));
        expect(await until(() => headset.state().status === "paired")).toBe(true);
        const state = headset.state();
        expect(!!state.sealed).toBe(withGrant);
        const got = readAccount(new NostrSigner(page.slice()).nip44Decrypt(state.account!.senderPublicKey, state.account!.payload), PAGE);
        expect(getPublicKeyHex(got.everydayPrivateKey)).toBe(getPublicKeyHex(whole.everydayPrivateKey));
        phone.stop();
      }
    } finally {
      both.cancel();
      alone.cancel();
    }
  }, 40_000);

  it("the whole account: an offer that doesn't ask for it keeps no account an answer carries", async () => {
    const world = generatePrivateKey();
    const headset = await startHeadsetPairing({ relayUrls: urls, site: SITE, device: "Meta Quest Browser", republishMs: 300, to: getPublicKeyHex(world) });
    try {
      const phone = phonePairing({ relayUrls: urls });
      const offers = await phone.find(headset.code, { waitMs: 2500, settleMs: 600 });
      expect(offers[0]!.account).toBeUndefined();
      await phone.found(offers[0]!);
      expect(await until(() => headset.state().status === "found")).toBe(true);
      const event = (id: string): NostrEvent => ({ id, pubkey: "a".repeat(64), created_at: 1, kind: 30078, tags: [], content: "", sig: "b".repeat(128) });
      const whole = { everydayPrivateKey: generatePrivateKey(), accountId: "acct", recoveryPublicKey: "c".repeat(64), activeCredentialEvent: event("cred"), activeRecoveryEvent: event("rec") };
      await phone.answer(offers[0]!, sealHandoff(whole.everydayPrivateKey, offers[0]!.to!, generatePrivateKey(), undefined, { site: SITE, remember: true }), sealAccount(whole, getPublicKeyHex(generatePrivateKey()), "https://bitlogin.network", 1));
      expect(await until(() => headset.state().status === "paired")).toBe(true);
      expect(headset.state().account).toBeUndefined();
      phone.stop();
    } finally {
      headset.cancel();
    }
  }, 30_000);

  it("hears the phone after its sockets drop, and the phone says each note again until it is heard (2026-12-07)", async () => {
    const headset = await startHeadsetPairing({ relayUrls: urls, site: SITE, device: "Meta Quest Browser", republishMs: 300 });
    const drop = () => {
      for (const r of relays) for (const socket of (r as unknown as { wss: { clients: Set<{ terminate(): void }> } }).wss.clients) socket.terminate();
    };
    try {
      const phone = phonePairing({ relayUrls: urls });
      const offers = await phone.find(headset.code, { waitMs: 2500, settleMs: 600 });
      expect(offers).toHaveLength(1);
      // A Wi-Fi blip, or the headset asleep while the person used their phone: every socket gone, and the phone's
      // note said while the headset had none. Before, the headset heard nothing more until its code ran out.
      drop();
      const number = await phone.found(offers[0]!);
      expect(await until(() => headset.state().status === "found", 10_000)).toBe(true);
      expect(headset.state().number).toBe(number);
      drop();
      await phone.answer(offers[0]!, sealHandoff(generatePrivateKey(), offers[0]!.key, generatePrivateKey(), undefined, { site: SITE, remember: true }));
      expect(await until(() => headset.state().status === "paired", 10_000)).toBe(true);
    } finally {
      headset.cancel();
    }
  }, 40_000);

  it("carries the world's application set to the phone, read again there, and only a set the site may hold (2026-12-07)", async () => {
    const to = getPublicKeyHex(generatePrivateKey());
    const wants = { name: "A world", sign: [1, 30078], appData: ["a-world/"], read: [30078] };
    const headset = await startHeadsetPairing({ relayUrls: urls, site: SITE, device: "Meta Quest Browser", republishMs: 300, to, wants: readPermissions(wants)! });
    try {
      const offers = await phonePairing({ relayUrls: urls }).find(headset.code, { waitMs: 2500, settleMs: 600 });
      expect(offers).toHaveLength(1);
      expect(offers[0]!.wants).toMatchObject({ name: "A world", sign: [1, 30078], appData: ["a-world/"], read: [30078] });
    } finally {
      headset.cancel();
    }
    // A set this site may not hold (a kind kept for another address) is no set at all on the phone: the offer is read
    // as a plain one, and nothing beyond a note is allowed from it.
    // (BitPortal's own address may hold its reserved kinds: an address BitLogin doesn't name may not.)
    const reserved = await startHeadsetPairing({ relayUrls: urls, site: "https://other.example.org", device: "Meta Quest Browser", republishMs: 300, to, wants: { ...readPermissions(wants)!, sign: [1, 27300] } });
    try {
      const offers = await phonePairing({ relayUrls: urls }).find(reserved.code, { waitMs: 2500, settleMs: 600 });
      expect(offers).toHaveLength(1);
      expect(offers[0]!.wants).toBeUndefined();
    } finally {
      reserved.cancel();
    }
  }, 40_000);

  it("on BitLogin's own page (Way 1): the offer names the world's signer, and the hand-off is kept sealed for it, unopened", async () => {
    // The world's signer's one-time hand-off key, as its "frame" gives it to the page.
    const signerKey = generatePrivateKey();
    const to = getPublicKeyHex(signerKey);
    const headset = await startHeadsetPairing({ relayUrls: urls, site: SITE, device: "Meta Quest Browser", republishMs: 300, to });
    try {
      const phone = phonePairing({ relayUrls: urls });
      const [offer] = await phone.find(headset.code, { waitMs: 2500, settleMs: 600 });
      expect(offer).toMatchObject({ site: SITE, to });
      await phone.found(offer!);
      expect(await until(() => headset.state().status === "found")).toBe(true);
      const everyday = generatePrivateKey();
      const device = "0123456789abcdef0123456789abcdef";
      // Sealed to the signer, not to the page's own key: the page can't open it, and doesn't try.
      await phone.answer(offer!, sealHandoff(everyday, to, generatePrivateKey(), undefined, { site: SITE, remember: true, device }));
      expect(await until(() => headset.state().status === "paired")).toBe(true);
      const state = headset.state();
      expect(state.opened).toBeUndefined();
      expect(() => openAppHandoff(state.sealed!, generatePrivateKey())).toThrow();
      // Only the signer's key opens it.
      expect(getPublicKeyHex(openAppHandoff(state.sealed!, signerKey).key)).toBe(getPublicKeyHex(everyday));
    } finally {
      headset.cancel();
    }
  }, 30_000);

  it("tells the phone, once paired, whether the world took it, and the phone says so (2026-12-07)", async () => {
    for (const took of [true, false]) {
      const to = getPublicKeyHex(generatePrivateKey());
      const headset = await startHeadsetPairing({ relayUrls: urls, site: SITE, device: "Meta Quest Browser", republishMs: 300, to });
      const phone = phonePairing({ relayUrls: urls });
      try {
        const [offer] = await phone.find(headset.code, { waitMs: 2500, settleMs: 600 });
        await phone.found(offer!);
        expect(await until(() => headset.state().status === "found")).toBe(true);
        await phone.answer(offer!, sealHandoff(generatePrivateKey(), to, generatePrivateKey(), undefined, { site: SITE, remember: true, device: "0123456789abcdef0123456789abcdef" }));
        expect(await until(() => headset.state().status === "paired")).toBe(true);
        const heard = phone.outcome(offer!, { waitMs: 8000 });
        await headset.tell(took);
        expect(await heard).toBe(took);
      } finally {
        phone.stop();
        headset.cancel();
      }
    }
  }, 40_000);

  it("leaves the phone with no word where the headset never tells it", async () => {
    const to = getPublicKeyHex(generatePrivateKey());
    const headset = await startHeadsetPairing({ relayUrls: urls, site: SITE, device: "Meta Quest Browser", republishMs: 300, to });
    const phone = phonePairing({ relayUrls: urls });
    try {
      const [offer] = await phone.find(headset.code, { waitMs: 2500, settleMs: 600 });
      await phone.found(offer!);
      expect(await until(() => headset.state().status === "found")).toBe(true);
      await phone.answer(offer!, sealHandoff(generatePrivateKey(), to, generatePrivateKey(), undefined, { site: SITE, remember: true, device: "0123456789abcdef0123456789abcdef" }));
      expect(await until(() => headset.state().status === "paired")).toBe(true);
      headset.cancel();
      expect(await phone.outcome(offer!, { waitMs: 1500 })).toBeNull();
    } finally {
      phone.stop();
      headset.cancel();
    }
  }, 30_000);

  it("ends on a wrong tap, on both sides, and takes nothing after", async () => {
    const headset = await startHeadsetPairing({ relayUrls: urls, site: SITE, device: "a browser", republishMs: 300 });
    try {
      const phone = phonePairing({ relayUrls: urls });
      const [offer] = await phone.find(headset.code, { waitMs: 2500, settleMs: 600 });
      await phone.found(offer!);
      expect(await until(() => headset.state().status === "found")).toBe(true);
      await phone.end(offer!);
      expect(await until(() => headset.state().status === "ended")).toBe(true);
      await phone.answer(offer!, sealHandoff(generatePrivateKey(), offer!.key, generatePrivateKey(), undefined, { site: SITE, remember: true }));
      await sleep(600);
      expect(headset.state()).toMatchObject({ status: "ended" });
      expect(headset.state().opened).toBeUndefined();
    } finally {
      headset.cancel();
    }
  }, 30_000);

  it("tells the headset where the phone couldn't finish, apart from a no (2026-12-22)", async () => {
    for (const failed of [true, false]) {
      const headset = await startHeadsetPairing({ relayUrls: urls, site: SITE, device: "a browser", republishMs: 300 });
      try {
        const phone = phonePairing({ relayUrls: urls });
        const [offer] = await phone.find(headset.code, { waitMs: 2500, settleMs: 600 });
        await phone.found(offer!);
        expect(await until(() => headset.state().status === "found")).toBe(true);
        await phone.end(offer!, failed);
        expect(await until(() => headset.state().status === "ended")).toBe(true);
        expect(headset.state().failed).toBe(failed ? true : undefined);
      } finally {
        headset.cancel();
      }
    }
  }, 30_000);

  it("hears only the phone that found it first", async () => {
    const headset = await startHeadsetPairing({ relayUrls: urls, site: SITE, device: "a browser", republishMs: 300 });
    try {
      const phone = phonePairing({ relayUrls: urls });
      const [offer] = await phone.find(headset.code, { waitMs: 2500, settleMs: 600 });
      const number = await phone.found(offer!);
      expect(await until(() => headset.state().status === "found")).toBe(true);
      // Another phone, someone else's, that knows the code too: its number, its end and its answer are not heard.
      const other = phonePairing({ relayUrls: urls });
      expect(await other.find(headset.code, { waitMs: 2500, settleMs: 600 })).toHaveLength(1);
      await other.found(offer!);
      await other.end(offer!);
      await other.answer(offer!, sealHandoff(generatePrivateKey(), offer!.key, generatePrivateKey(), undefined, { site: SITE, remember: true }));
      await sleep(800);
      expect(headset.state()).toMatchObject({ status: "found", number });
    } finally {
      headset.cancel();
    }
  }, 30_000);

  /** Someone listening on the relays, who sees every offer and knows no code: what they can send a headset. */
  const listener = () => {
    const signer = new NostrSigner(generatePrivateKey());
    const send = async (offer: { key: string; id: string }, content: string) => {
      const pool = new RelayPool([...urls]);
      try {
        await pool.publishAll(signer.signEvent({ kind: PAIR_KIND, created_at: Math.floor(Date.now() / 1000), tags: [["p", offer.key], ["e", offer.id], ["expiration", String(Math.floor(Date.now() / 1000) + 120)]], content }), 4000);
      } finally {
        pool.closeAll();
      }
    };
    return { signer, sealed: (offer: { key: string }, said: unknown) => signer.nip44Encrypt(offer.key, JSON.stringify(said)), send };
  };
  /** The offers on the relays just now, as anyone can read them. */
  const overheard = async (): Promise<{ key: string; id: string; content: string; tags: string[][] }> =>
    new Promise((done) => {
      const ws = new WebSocket(urls[0]!);
      ws.onopen = () => ws.send(JSON.stringify(["REQ", "q", { kinds: [PAIR_KIND] }]));
      ws.onmessage = (m) => {
        const msg = JSON.parse(String(m.data)) as [string, string, NostrEvent];
        if (msg[0] !== "EVENT" || !msg[2].tags.some((t) => t[0] === "nswp:pair")) return;
        ws.close();
        done({ key: msg[2].pubkey, id: msg[2].id, content: msg[2].content, tags: msg[2].tags });
      };
    });

  it("is not answered by someone who only overheard the offer: without the code their `found` is not heard, and their hand-off is not taken (2026-11-30)", async () => {
    const TO = getPublicKeyHex(generatePrivateKey());
    const headset = await startHeadsetPairing({ relayUrls: urls, site: SITE, device: "a browser", republishMs: 300, to: TO });
    try {
      const offer = await overheard();
      const them = listener();
      // First, before any phone: a number with no code, with a wrong code, and with what isn't one.
      await them.send(offer, them.sealed(offer, { found: 42 }));
      await them.send(offer, them.sealed(offer, { found: 42, code: "0000-0000" }));
      await them.send(offer, them.sealed(offer, { found: 42, code: 7 }));
      // And the hand-off they would sign the headset in with: an account of their own, sealed to the world's signer.
      await them.send(offer, JSON.stringify(sealHandoff(generatePrivateKey(), TO, generatePrivateKey(), undefined, { site: SITE, remember: true })));
      await sleep(900);
      // Nothing was heard, nothing is shown, and nothing ended.
      expect(headset.state()).toEqual({ status: "waiting" });
      // The person's own phone, coming second, still pairs: being first cost it nothing.
      const phone = phonePairing({ relayUrls: urls });
      const [found] = await phone.find(headset.code, { waitMs: 2500, settleMs: 600 });
      const number = await phone.found(found!);
      expect(await until(() => headset.state().status === "found")).toBe(true);
      expect(headset.state().number).toBe(number);
      // The listener's hand-off is still not taken, now that a phone is heard: it isn't that phone.
      await them.send(offer, JSON.stringify(sealHandoff(generatePrivateKey(), TO, generatePrivateKey(), undefined, { site: SITE, remember: true })));
      await sleep(600);
      expect(headset.state().status).toBe("found");
      const mine = sealHandoff(generatePrivateKey(), TO, generatePrivateKey(), undefined, { site: SITE, remember: true });
      await phone.answer(found!, mine);
      expect(await until(() => headset.state().status === "paired")).toBe(true);
      expect(headset.state().sealed).toEqual(mine);
    } finally {
      headset.cancel();
    }
  }, 30_000);

  it("names its code by a slow hash under a salt of its own, with an 8-bit hint: nothing fixed, and nothing a fast hash finds", async () => {
    const one = await startHeadsetPairing({ relayUrls: urls, site: SITE, device: "a browser", republishMs: 300, code: "K7QF-3MPX" });
    const first = await overheard();
    one.cancel();
    const two = await startHeadsetPairing({ relayUrls: urls, site: SITE, device: "a browser", republishMs: 300, code: "K7QF-3MPX" });
    try {
      let second = await overheard();
      while (second.key === first.key) second = await overheard();
      const read = (o: { content: string; tags: string[][] }) => ({ ...(JSON.parse(o.content) as { salt: string; hint: string }), tag: o.tags.find((t) => t[0] === "nswp:pair")![1]! });
      const a = read(first);
      const b = read(second);
      // The same code, twice: another salt, and so another tag.
      expect(a.salt).toMatch(/^[0-9a-f]{32}$/u);
      expect(a.salt).not.toBe(b.salt);
      expect(a.tag).not.toBe(b.tag);
      expect(a.tag).toBe(await pairTag("K7QF-3MPX", a.salt, first.key));
      // Bound to the key that signed the offer: under another key the same code and salt name something else.
      expect(a.tag).not.toBe(await pairTag("K7QF-3MPX", a.salt, second.key));
      expect(a.hint).toBe(pairHint("K7QF-3MPX", a.salt, first.key));
      // Slow on purpose: tens of milliseconds at the least for one guess, here.
      const began = performance.now();
      for (let i = 0; i < 3; i++) await pairTag("K7QF-3MPX", makePairSalt(), first.key);
      expect((performance.now() - began) / 3).toBeGreaterThan(10);
      expect(await pairTag("K7QF", a.salt, first.key)).toBe("");
      expect(await pairTag("K7QF-3MPX", a.salt, "nope")).toBe("");
    } finally {
      two.cancel();
    }
  }, 30_000);

  it("is still found where twenty made-up offers, newer than it, are said beside it: only those whose hint fits are tried", async () => {
    const headset = await startHeadsetPairing({ relayUrls: urls, site: SITE, device: "a browser", republishMs: 300 });
    const flood = new RelayPool([...urls]);
    try {
      // Twenty made-up offers, newer than the real one and said again and again. Their hints are wrong for this
      // code, as all but one in 256 of a stranger's would be: they are not among the twenty the phone tries, so they
      // can't crowd the real one out.
      const at = Math.floor(Date.now() / 1000) + 5;
      const fakes = Array.from({ length: PAIR_TRIED_MOST }, () => {
        const salt = makePairSalt();
        const faker = new NostrSigner(generatePrivateKey());
        const right = pairHint(headset.code, salt, faker.getPublicKey());
        return faker.signEvent({ kind: PAIR_KIND, created_at: at, tags: [["nswp:pair", "ff".repeat(32)], ["nswp:origin", "https://evil.example"], ["expiration", String(at + 200)]], content: JSON.stringify({ device: "a browser", salt, hint: right === "00" ? "01" : "00", to: "dd".repeat(32) }) });
      });
      const say = () => Promise.all(fakes.map((fake) => flood.publishAll(fake, 3000)));
      const flooding = setInterval(() => void say().catch(() => {}), 400);
      await say();
      try {
        const phone = phonePairing({ relayUrls: urls });
        const offers = await phone.find(headset.code, { waitMs: 6000, settleMs: 800 });
        expect(offers).toHaveLength(1);
        expect(offers[0]).toMatchObject({ site: SITE });
        const number = await phone.found(offers[0]!);
        expect(await until(() => headset.state().status === "found")).toBe(true);
        expect(headset.state().number).toBe(number);
      } finally {
        clearInterval(flooding);
      }
      expect(PAIR_TRIED_MOST).toBe(20);
    } finally {
      flood.closeAll();
      headset.cancel();
    }
  }, 40_000);

  it("is not taken in by its offer copied word for word under another key: the copy fits nothing, and is never sent the code", async () => {
    const TO = getPublicKeyHex(generatePrivateKey());
    const headset = await startHeadsetPairing({ relayUrls: urls, site: SITE, device: "a browser", republishMs: 300, to: TO });
    const copier = new NostrSigner(generatePrivateKey());
    const flood = new RelayPool([...urls]);
    // What a listener can do: the real offer's tags and content, salt, hint and tag and all, signed by a key of theirs.
    const real = await overheard();
    const copy = () => flood.publishAll(copier.signEvent({ kind: PAIR_KIND, created_at: Math.floor(Date.now() / 1000) + 5, tags: real.tags, content: real.content }), 3000);
    const copying = setInterval(() => void copy().catch(() => {}), 250);
    await copy();
    try {
      // Beside the real one: the phone finds one offer, the headset's own, and pairs with it. (Before, the copy fit
      // too, and "two devices show that code" spoiled the pairing.)
      const phone = phonePairing({ relayUrls: urls });
      const offers = await phone.find(headset.code, { waitMs: 4000, settleMs: 800 });
      expect(offers.map((offer) => offer.key)).toEqual([real.key]);
      const number = await phone.found(offers[0]!);
      expect(await until(() => headset.state().status === "found")).toBe(true);
      expect(headset.state().number).toBe(number);
      // The copy alone (the real note never reaching this phone): nothing is found, so the code is sent to nobody.
      headset.cancel();
      await sleep(400);
      const alone = phonePairing({ relayUrls: urls });
      expect(await alone.find(headset.code, { waitMs: 2000, settleMs: 500 })).toEqual([]);
      await expect(alone.found({ ...offers[0]!, key: copier.getPublicKey() })).rejects.toThrow("wasn't found by its code");
    } finally {
      clearInterval(copying);
      flood.closeAll();
      headset.cancel();
    }
  }, 40_000);

  it("never tells a headset the code unless that headset's offer was found to fit it", async () => {
    const headset = await startHeadsetPairing({ relayUrls: urls, site: SITE, device: "a browser", republishMs: 300 });
    try {
      const phone = phonePairing({ relayUrls: urls });
      const [offer] = await phone.find(headset.code, { waitMs: 2500, settleMs: 600 });
      // An offer that only asks, with a key of its own: the phone sends it nothing.
      await expect(phone.found({ ...offer!, key: getPublicKeyHex(generatePrivateKey()) })).rejects.toThrow("wasn't found by its code");
      // And a phone that found nothing sends the real one nothing either.
      await expect(phonePairing({ relayUrls: urls }).found(offer!)).rejects.toThrow("wasn't found by its code");
    } finally {
      headset.cancel();
    }
  }, 30_000);

  it("finds two offers where two devices show one code, so the phone refuses both", async () => {
    const one = await startHeadsetPairing({ relayUrls: urls, site: SITE, device: "a browser", republishMs: 300 });
    // Someone who saw the code publishes an offer of their own with it.
    const copy = await startHeadsetPairing({ relayUrls: urls, site: "https://evil.example", device: "a browser", republishMs: 300, code: one.code });
    try {
      const offers = await phonePairing({ relayUrls: urls }).find(one.code, { waitMs: 2500, settleMs: 600 });
      expect(offers.length).toBe(2);
    } finally {
      one.cancel();
      copy.cancel();
    }
  }, 30_000);

  it("is offered no more once its five minutes are up", async () => {
    const headset = await startHeadsetPairing({ relayUrls: urls, site: SITE, device: "a browser", republishMs: 300, ttlSec: 1 });
    try {
      expect(await until(() => headset.state().status === "expired", 4000)).toBe(true);
      expect(await phonePairing({ relayUrls: urls }).find(headset.code, { waitMs: 1500, settleMs: 300 })).toEqual([]);
    } finally {
      headset.cancel();
    }
  }, 30_000);
});

describe("the phone shows the code, a device reads it (docs/phone-shows-the-code.md Q1–Q5)", () => {
  let relays: MockRelay[] = [];
  let urls: string[] = [];
  beforeEach(async () => {
    relays = await Promise.all([MockRelay.start(), MockRelay.start()]);
    for (const r of relays) r.keepsEphemeral = false;
    urls = relays.map((r) => r.url);
  });
  afterEach(async () => {
    await Promise.all(relays.map((r) => r.close()));
  });
  const scanOf = (text: string) => {
    const read = readQrText(text);
    if (!read) throw new Error("not a QR");
    return { phoneKey: read.phoneKey, secret: read.secret };
  };
  const polled = async (phone: ReturnType<typeof phonePairing>, ms = 8000) => {
    const end = Date.now() + ms;
    for (;;) {
      const heard = phone.qrPoll();
      if (heard.status !== "waiting" || Date.now() > end) return heard;
      await sleep(100);
    }
  };

  it("signs a world in, and the whole account beside it: the same four digits on both screens", async () => {
    const phone = phonePairing({ relayUrls: urls });
    const { text } = await phone.qrShow("https://bitlogin.network");
    const R = getPublicKeyHex(generatePrivateKey());
    const pageKey = generatePrivateKey();
    const headset = await startHeadsetPairing({ relayUrls: urls, site: SITE, device: "Meta Quest Browser", republishMs: 300, to: R, account: { key: getPublicKeyHex(pageKey), page: "https://bitlogin.network" }, qr: scanOf(text) });
    try {
      expect(headset.code).toBe("");
      const heard = await polled(phone);
      expect(heard.status).toBe("found");
      const offer = heard.offers![0]!;
      expect(offer).toMatchObject({ qr: true, site: SITE, device: "Meta Quest Browser", to: R, account: getPublicKeyHex(pageKey), page: "https://bitlogin.network" });
      const number = await phone.found(offer);
      expect(number).toBeGreaterThanOrEqual(0);
      expect(number).toBeLessThan(10_000);
      expect(await until(() => headset.state().status === "found")).toBe(true);
      expect(headset.state().number).toBe(number);
      // The grant to the world's signer, and the account to the page, in one answer.
      const everyday = generatePrivateKey();
      const sealed = sealHandoff(everyday, R, generatePrivateKey(), undefined, { site: SITE, remember: true, device: "0123456789abcdef0123456789abcdef" });
      const account = sealAccount(
        { everydayPrivateKey: everyday, accountId: "acct", recoveryPublicKey: "d".repeat(64), activeCredentialEvent: { id: "x" } as unknown as NostrEvent, activeRecoveryEvent: { id: "y" } as unknown as NostrEvent, connectionVaultRoot: null, everydayKeyDerived: true },
        getPublicKeyHex(pageKey),
        "https://bitlogin.network",
        Date.now() / 1000
      );
      await phone.answer(offer, sealed, account);
      expect(await until(() => headset.state().status === "paired")).toBe(true);
      expect(headset.state().sealed).toEqual(sealed);
      expect(headset.state().account).toEqual(account);
      // And the phone hears how it ended.
      const said = phone.outcome(offer, { waitMs: 8000 });
      await headset.tell(true);
      expect(await said).toBe(true);
    } finally {
      headset.cancel();
      phone.stop();
    }
  }, 40_000);

  it("refuses both where two devices answer one QR", async () => {
    const phone = phonePairing({ relayUrls: urls });
    const { text } = await phone.qrShow("https://bitlogin.network");
    const mine = await startHeadsetPairing({ relayUrls: urls, site: SITE, device: "a browser", republishMs: 300, to: getPublicKeyHex(generatePrivateKey()), qr: scanOf(text) });
    // Someone who saw the QR over a shoulder answers it too.
    const theirs = await startHeadsetPairing({ relayUrls: urls, site: "https://evil.example", device: "a browser", republishMs: 300, to: getPublicKeyHex(generatePrivateKey()), qr: scanOf(text) });
    try {
      const heard = await polled(phone);
      expect(heard.status).toBe("two");
      expect(heard.offers!.length).toBe(2);
      // Both are told, and neither shows a number.
      for (const offer of heard.offers!) await phone.end(offer);
      expect(await until(() => mine.state().status === "ended" && theirs.state().status === "ended")).toBe(true);
      expect(mine.state().number).toBeUndefined();
    } finally {
      mine.cancel();
      theirs.cancel();
      phone.stop();
    }
  }, 40_000);

  it("hears no answer that lacks the QR's secret, nor one to a QR shown before", async () => {
    const phone = phonePairing({ relayUrls: urls });
    const first = await phone.qrShow("https://bitlogin.network");
    const read = scanOf(first.text);
    // A device that has the phone's key from a relay, but not the secret.
    const guess = await startHeadsetPairing({ relayUrls: urls, site: SITE, device: "a browser", republishMs: 300, to: getPublicKeyHex(generatePrivateKey()), qr: { phoneKey: read.phoneKey, secret: "A".repeat(22) } });
    try {
      expect((await polled(phone, 2500)).status).toBe("waiting");
      // A new QR: an answer to the first one is not heard.
      await phone.qrShow("https://bitlogin.network");
      const late = await startHeadsetPairing({ relayUrls: urls, site: SITE, device: "a browser", republishMs: 300, to: getPublicKeyHex(generatePrivateKey()), qr: read });
      try {
        expect((await polled(phone, 2500)).status).toBe("waiting");
      } finally {
        late.cancel();
      }
    } finally {
      guess.cancel();
      phone.stop();
    }
  }, 40_000);

  it("ends on both sides where the phone says the number was wrong, and sends nothing", async () => {
    const phone = phonePairing({ relayUrls: urls });
    const { text } = await phone.qrShow("https://bitlogin.network");
    const headset = await startHeadsetPairing({ relayUrls: urls, site: SITE, device: "a browser", republishMs: 300, to: getPublicKeyHex(generatePrivateKey()), qr: scanOf(text) });
    try {
      const heard = await polled(phone);
      const offer = heard.offers![0]!;
      await phone.found(offer);
      expect(await until(() => headset.state().status === "found")).toBe(true);
      await phone.end(offer);
      expect(await until(() => headset.state().status === "ended")).toBe(true);
      expect(headset.state().sealed).toBeUndefined();
    } finally {
      headset.cancel();
      phone.stop();
    }
  }, 40_000);

  it("is never a way to make an account: create stays on the typed code", async () => {
    const phone = phonePairing({ relayUrls: urls });
    const { text } = await phone.qrShow("https://bitlogin.network");
    await expect(startHeadsetPairing({ relayUrls: urls, site: SITE, device: "a browser", to: getPublicKeyHex(generatePrivateKey()), create: true, qr: scanOf(text) })).rejects.toThrow("typed code");
    phone.stop();
  });
});

