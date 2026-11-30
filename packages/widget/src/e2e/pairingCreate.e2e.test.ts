/**
 * "Create an account using Phone" (docs/pair-a-headset.md): a headset's guest is secured as an account made on a
 * phone. The secret goes the other way from a sign-in, headset to phone, so the number is the headset's own: shown on
 * BitLogin's page there, never sent, and typed on the phone once. Stand-in relays only.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NostrSigner } from "@bitlogin/core/account";
import { generatePrivateKey, getPublicKeyHex } from "@bitlogin/core/crypto";
import { InMemoryKeyValueStore } from "@bitlogin/core/storage";
import { MockRelay } from "../../../core/src/test-support/mockRelay.js";
import { phonePairing, startHeadsetPairing, type HeadsetPairing } from "../worker/pairing.js";
import { forgetPairedPhrase, keepPairedPhrase, loadPairedPhrase } from "../worker/guestRecord.js";
import { readOffer } from "../embedded/pair.js";

const SITE = "https://w1.bitblocks.network";
const TO = getPublicKeyHex(generatePrivateKey());
const until = async (ok: () => boolean, ms = 8000) => {
  const end = Date.now() + ms;
  while (!ok() && Date.now() < end) await new Promise((done) => setTimeout(done, 40));
  return ok();
};
/** What the world's signer does for BitLogin's headset page: the guest's phrase, sealed to the phone's key. */
const sealTo = (phone: string, phrase: string) => {
  const sealer = new NostrSigner(generatePrivateKey());
  return JSON.stringify({ phrase: { senderPublicKey: sealer.getPublicKey(), payload: sealer.nip44Encrypt(phone, JSON.stringify({ phrase })) } });
};

describe("securing a headset's guest from a phone: the pairing", () => {
  let relays: MockRelay[] = [];
  let urls: string[] = [];
  let headset: HeadsetPairing | null = null;
  beforeEach(async () => {
    relays = await Promise.all([MockRelay.start(), MockRelay.start()]);
    urls = relays.map((relay) => relay.url);
  });
  afterEach(async () => {
    headset?.cancel();
    headset = null;
    await Promise.all(relays.map((relay) => relay.close()));
  });
  const begin = async () => {
    headset = await startHeadsetPairing({ relayUrls: urls, site: SITE, device: "Meta Quest Browser", to: TO, create: true, republishMs: 250 });
    const phone = phonePairing({ relayUrls: urls });
    const offers = await phone.find(headset.code, { waitMs: 5000, settleMs: 400 });
    expect(offers).toHaveLength(1);
    expect(offers[0]).toMatchObject({ site: SITE, to: TO, create: true });
    return { headset, phone, offer: offers[0]! };
  };

  it("says it asks for an account only in an offer from BitLogin's own page, which names the world's signer", () => {
    const base = { id: "a".repeat(64), kind: 27304, pubkey: "b".repeat(64), tags: [["nswp:pair", "c".repeat(64)], ["nswp:origin", SITE], ["expiration", String(Math.floor(Date.now() / 1000) + 200)]] };
    expect(readOffer({ ...base, content: JSON.stringify({ device: "x", salt: "ab".repeat(16), hint: "7f", to: TO, create: true }) }, Date.now() / 1000)?.create).toBe(true);
    expect(readOffer({ ...base, content: JSON.stringify({ device: "x", salt: "ab".repeat(16), hint: "7f", create: true }) }, Date.now() / 1000)?.create).toBeUndefined();
    expect(readOffer({ ...base, content: JSON.stringify({ device: "x", salt: "ab".repeat(16), hint: "7f", to: TO, create: "yes" }) }, Date.now() / 1000)?.create).toBeUndefined();
  });

  it("hands the guest's phrase only to the phone that typed the headset's own number, and hears its answer only then", async () => {
    const { headset: h, phone, offer } = await begin();
    const sent = await phone.found(offer);
    expect(await until(() => h.state().status === "found")).toBe(true);
    const number = h.state().number!;
    // The number is the headset's own. Nothing can be sent to a phone yet, and an answer now is not heard.
    expect(h.state().phone).toBeUndefined();
    await expect(h.send(sealTo(TO, "nothing"))).rejects.toThrow();
    await phone.answer(offer, { senderPublicKey: TO, payload: "x" });
    await new Promise((done) => setTimeout(done, 500));
    expect(h.state().status).toBe("found");
    void sent;
    // The right number, typed on the phone: the phrase comes, sealed to that phone's throwaway key.
    const picking = phone.pick(offer, number, { waitMs: 8000 });
    expect(await until(() => h.state().status === "picked")).toBe(true);
    const phrase = "legal winner thank year wave sausage worth useful legal winner thank yellow";
    await h.send(sealTo(h.state().phone!, phrase));
    expect(await picking).toBe(phrase);
    // And then the hand-off back is heard, kept sealed for the world's signer.
    await phone.answer(offer, { senderPublicKey: TO, payload: "sealed-handoff" });
    expect(await until(() => h.state().status === "paired")).toBe(true);
    expect(h.state().sealed).toEqual({ senderPublicKey: TO, payload: "sealed-handoff" });
  }, 30_000);

  it("ends at one wrong number, with nothing sent", async () => {
    const { headset: h, phone, offer } = await begin();
    await phone.found(offer);
    expect(await until(() => h.state().status === "found")).toBe(true);
    const wrong = h.state().number === 55 ? 56 : 55;
    expect(await phone.pick(offer, wrong, { waitMs: 1500 })).toBeNull();
    expect(h.state().status).toBe("ended");
    await expect(h.send(sealTo(TO, "nothing"))).rejects.toThrow();
  }, 30_000);

  it("listens to the first phone only: another that knows the number gets nothing", async () => {
    const { headset: h, phone, offer } = await begin();
    await phone.found(offer);
    expect(await until(() => h.state().status === "found")).toBe(true);
    const other = phonePairing({ relayUrls: urls });
    expect(await other.pick(offer, h.state().number!, { waitMs: 1500 })).toBeNull();
    expect(h.state().status).toBe("found");
  }, 30_000);
});

describe("the guest's phrase, kept on the phone for the sign-up", () => {
  const store = () => {
    const kv = new InMemoryKeyValueStore() as InMemoryKeyValueStore & { getOrCreateDeviceKey(key: string): Promise<CryptoKey> };
    const keys = new Map<string, CryptoKey>();
    kv.getOrCreateDeviceKey = async (name) => {
      if (!keys.has(name)) keys.set(name, await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]));
      return keys.get(name)!;
    };
    return kv;
  };
  const phrase = "legal winner thank year wave sausage worth useful legal winner thank yellow";

  it("is kept sealed, read back for twenty minutes, and forgotten", async () => {
    const kv = store();
    const now = 1_800_000_000;
    const pubkey = await keepPairedPhrase(kv, phrase, now);
    expect(pubkey).toMatch(/^[0-9a-f]{64}$/u);
    // Nothing of it is readable where it is kept.
    const raw = JSON.stringify([...(kv as unknown as { map?: Map<string, string> }).map?.values() ?? []]) + (await kv.get("bitlogin:paired-guest:v1"));
    expect(raw).not.toContain("winner");
    expect(await loadPairedPhrase(kv, now + 1199)).toBe(phrase);
    expect(await loadPairedPhrase(kv, now + 1201)).toBeNull();
    // Run out, it is gone, not only unread.
    expect(await kv.get("bitlogin:paired-guest:v1")).toBeFalsy();
    await keepPairedPhrase(kv, phrase, now);
    await forgetPairedPhrase(kv);
    expect(await loadPairedPhrase(kv, now)).toBeNull();
  });
});
