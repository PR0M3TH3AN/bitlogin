/** BitRelay's copy, the resting relays, and the room for login records (2026-12-22). Stand-in relays only. */
import { afterEach, describe, expect, it } from "vitest";
import { BUILTIN_VAULT_RELAYS, RESTING_VAULT_RELAYS, UNCOUNTED_VAULT_RELAYS, relaysWrittenTo } from "../nostr/bootstrap.js";
import { RelayPool } from "../nostr/pool.js";
import { signNostrEvent } from "../nostr/event.js";
import { generatePrivateKey, getPublicKeyHex } from "../crypto/secp256k1.js";
import { MockRelay } from "../test-support/mockRelay.js";
import { checkAddressFree } from "./freeAddress.js";
import { readAccountCarefully, type CapsuleReadResult, type RelayAnswer } from "./capsuleReader.js";
import { publishAndVerify } from "./publish.js";

const relays: MockRelay[] = [];
const start = async (options: Partial<Pick<MockRelay, "asksSignIn" | "refusesSignedIn">> = {}) => {
  const relay = Object.assign(await MockRelay.start(), options);
  relays.push(relay);
  return relay;
};
afterEach(async () => {
  await Promise.all(relays.splice(0).map((relay) => relay.close()));
});
const record = (key: Uint8Array) =>
  signNostrEvent({ pubkey: getPublicKeyHex(key), kind: 30078, created_at: 1_790_000_000, tags: [["d", "a-test"]], content: "sealed" }, key);
const answer = (states: Record<string, RelayAnswer>, held = false): CapsuleReadResult<string> => ({
  quorumMet: true,
  respondedCount: Object.values(states).filter((s) => s === "answered").length,
  totalCount: Object.keys(states).length,
  candidates: held ? [{ event: record(generatePrivateKey()), payload: "an account" }] : [],
  best: held ? { event: record(generatePrivateKey()), payload: "an account" } : null,
  relayDisagreement: false,
  relays: Object.entries(states).map(([relayUrl, state]) => ({ relayUrl, state, held: held ? 1 : 0 }))
});

describe("BitRelay in the shipped list", () => {
  it("is first, is one more copy, and the two that never connect are kept but not written to", () => {
    expect(BUILTIN_VAULT_RELAYS[0]).toBe("wss://relay.bitblocks.network");
    expect(UNCOUNTED_VAULT_RELAYS).toEqual(["wss://relay.bitblocks.network"]);
    for (const url of RESTING_VAULT_RELAYS) expect(BUILTIN_VAULT_RELAYS).toContain(url);
    expect(relaysWrittenTo(BUILTIN_VAULT_RELAYS)).toHaveLength(12);
    expect(relaysWrittenTo(RESTING_VAULT_RELAYS), "never nowhere").toEqual([...RESTING_VAULT_RELAYS]);
  });

  it("is sent a new record, and doesn't make up one of the two copies needed", async () => {
    const [bitrelay, a, b] = [await start(), await start(), await start()];
    const event = record(generatePrivateKey());
    const send = async (urls: string[]) => {
      const pool = new RelayPool(urls);
      try {
        return await publishAndVerify(pool, event, { dTag: "a-test", uncounted: [bitrelay.url] });
      } finally {
        pool.closeAll();
      }
    };
    expect(await send([bitrelay.url, a.url])).toEqual({ acknowledgedCount: 1, readbackVerifiedCount: 1, success: false });
    expect(await send([bitrelay.url, a.url, b.url])).toEqual({ acknowledgedCount: 2, readbackVerifiedCount: 2, success: true });
    expect(bitrelay.storedEvents()).toHaveLength(1);
  });

  it("saying it holds nothing doesn't make a name free; holding a record makes it taken", async () => {
    const read = (states: Record<string, RelayAnswer>, held = false) => async () => answer(states, held);
    const urls = ["wss://bit", "wss://a", "wss://b", "wss://c"];
    const uncounted = ["wss://bit"];
    expect(await checkAddressFree({ urls, uncounted, read: read({ "wss://bit": "answered", "wss://a": "answered", "wss://b": "not-asked", "wss://c": "not-asked" }) })).toEqual({ state: "unchecked", why: "too-few", answered: 1, of: 3 });
    expect(await checkAddressFree({ urls, uncounted, read: read({ "wss://bit": "not-asked", "wss://a": "answered", "wss://b": "answered", "wss://c": "not-asked" }) })).toEqual({ state: "free", writeUrls: ["wss://a", "wss://b"] });
    // Connected and silent: nothing hangs on it, and nothing is written over what it may hold. A counted one still stops it.
    expect(await checkAddressFree({ urls, uncounted, read: read({ "wss://bit": "slow", "wss://a": "answered", "wss://b": "answered", "wss://c": "answered" }) })).toEqual({ state: "free", writeUrls: ["wss://a", "wss://b", "wss://c"] });
    expect(await checkAddressFree({ urls, uncounted, read: read({ "wss://bit": "slow", "wss://a": "slow", "wss://b": "answered", "wss://c": "answered" }) })).toMatchObject({ state: "unchecked", why: "slow" });
    expect(await checkAddressFree({ urls: ["wss://bit"], uncounted, read: read({ "wss://bit": "answered" }) })).toMatchObject({ state: "unchecked" });
    expect(await checkAddressFree({ urls, uncounted, read: read({ "wss://bit": "answered" }, true) })).toMatchObject({ state: "taken" });
  });
});

describe("resting relays, where an account is looked for", () => {
  const resting = ["wss://old"];
  it("are not asked where the account is found, and are asked last where it isn't", async () => {
    const asked: string[][] = [];
    const found = await readAccountCarefully(async (urls) => (asked.push(urls), answer({ "wss://a": "answered" }, true)), ["wss://old", "wss://a"], 100, 100, resting);
    expect(found.best?.payload).toBe("an account");
    expect(asked).toEqual([["wss://a"]]);

    asked.length = 0;
    const old = await readAccountCarefully(async (urls) => (asked.push(urls), urls.includes("wss://old") ? answer({ "wss://old": "answered" }, true) : answer({ "wss://a": "answered" })), ["wss://old", "wss://a"], 100, 100, resting);
    expect(old.best?.payload, "an account that lives on one alone").toBe("an account");
    expect(asked).toEqual([["wss://a"], ["wss://old"]]);
  });

  it("not reached: never 'no account'", async () => {
    const read = async (urls: string[]) => answer(Object.fromEntries(urls.map((url) => [url, url === "wss://old" ? "not-asked" : "answered"])) as Record<string, RelayAnswer>);
    await expect(readAccountCarefully(read, ["wss://old", "wss://a"], 100, 100, resting)).rejects.toMatchObject({ name: "RelaysSlowError" });
  });
});

describe("a relay that keeps room for login records behind a sign-in", () => {
  const ASKS = "auth-required: sign in as this record's key to use the room BitRelay keeps for login records";
  const send = async (url: string, key: Uint8Array, authPrivateKey?: Uint8Array) => {
    const pool = new RelayPool([url], authPrivateKey ? { authPrivateKey } : {});
    try {
      return (await pool.publishAll(record(key), 2000))[0]!.result;
    } finally {
      pool.closeAll();
    }
  };

  it("is signed in to as the record's own key, and sent the record once more", async () => {
    const relay = await start({ asksSignIn: ASKS });
    const key = generatePrivateKey();
    expect(await send(relay.url, key, key)).toMatchObject({ ok: true });
    expect(relay.sentTimes).toBe(2);
    expect(relay.signedInAs).toEqual([getPublicKeyHex(key)]);
    expect(relay.storedEvents()).toHaveLength(1);
  });

  it("that refuses both has given its answer: not a third time", async () => {
    const relay = await start({ asksSignIn: ASKS, refusesSignedIn: true });
    const key = generatePrivateKey();
    expect(await send(relay.url, key, key)).toEqual({ ok: false, message: ASKS });
    expect(relay.sentTimes).toBe(2);
  });

  it("is never signed in to for this as another key, or without one", async () => {
    const relay = await start({ asksSignIn: ASKS });
    const key = generatePrivateKey();
    expect(await send(relay.url, key)).toMatchObject({ ok: false });
    expect(relay.signedInAs).toEqual([]);
    expect(await send(relay.url, key, generatePrivateKey())).toMatchObject({ ok: false });
    expect(relay.sentTimes, "each once").toBe(2);
  });
});
