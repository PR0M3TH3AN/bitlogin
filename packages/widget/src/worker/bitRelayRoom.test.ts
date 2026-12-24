/** What BitRelay lacks of the person's own records, and bringing it (bitRelayRoom.ts). Signing in: src/e2e. */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generatePrivateKey, getPublicKeyHex } from "@bitlogin/core/crypto";
import { signNostrEvent, type NostrEvent } from "@bitlogin/core/nostr";
import { BitRelayRoom, GATHER_MS, QUIET_MS, lackingAt, lessDeleted, roomToSpare, type BitRelayRoomDeps } from "./bitRelayRoom.js";

const T = 1_790_000_000;
const make = (key: Uint8Array, kind: number, tags: string[][], at = T, content = "sealed"): NostrEvent => signNostrEvent({ pubkey: getPublicKeyHex(key), kind, created_at: at, tags, content }, key);
const settings = (key: Uint8Array, at = T, d = "bitlogin-pay-settings"): NostrEvent => make(key, 30078, [["d", d]], at);
const ROOMY = { account: { enrolled: true }, live: { bytes: 2_000_000, limitBytes: 10_000_000 }, daily: { events: 200, limit: 1000 } };

describe("what BitRelay lacks", () => {
  const key = generatePrivateKey();
  const me = getPublicKeyHex(key);
  const heard = (relayUrl: string, events: NostrEvent[], responded = true) => ({ relayUrl, events, responded });
  const lacking = (there: NostrEvent[] | null, elsewhere: NostrEvent[], limit?: number) =>
    lackingAt("wss://bit", { authors: [me], ...(limit ? { limit } : {}) }, [heard("wss://bit", there ?? [], there !== null), heard("wss://a", elsewhere)], me, T + 10).map((e) => e.id);

  it("is the newest of each of BitLogin's own records that it has no copy of, or an older one", () => {
    const [old, fresh] = [settings(key, T - 5), settings(key, T)];
    const token = make(key, 7375, []);
    expect(lacking([], [old, fresh])).toEqual([fresh.id]);
    expect(lacking([old], [fresh, token])).toEqual([fresh.id, token.id]);
    expect(lacking([fresh], [old])).toEqual([]);
    expect(lacking([fresh, token], [fresh, token])).toEqual([]);
  });

  it("is nothing where it didn't answer, for what isn't BitLogin's, isn't the person's, or has run out", () => {
    const fresh = settings(key);
    expect(lacking(null, [fresh])).toEqual([]);
    expect(lacking([], [settings(key, T, "bitportal/world"), make(key, 1, []), settings(generatePrivateKey())])).toEqual([]);
    expect(lacking([], [make(key, 30078, [["d", "bitlogin-relays"], ["expiration", String(T)]])])).toEqual([]);
  });

  it("isn't an older one it may only not have named, having given as many as were asked for", () => {
    const [a, b, c] = [make(key, 7376, [], T - 9), make(key, 7376, [], T - 5), make(key, 7376, [], T)];
    expect(lacking([b], [a, c], 1)).toEqual([c.id]);
    expect(lacking([b], [a, c], 5)).toEqual([a.id, c.id]);
  });

  it("is the person's deletion, where they deleted it since; a record made after it stays", () => {
    const [token, folder] = [make(key, 7375, []), settings(key, T, "bitlogin-drive:one")];
    const place = `30078:${me}:bitlogin-drive:one`;
    const both = make(key, 5, [["e", token.id], ["a", place]], T + 1);
    expect(lessDeleted([token, folder], [both], me).map((e) => e.id)).toEqual([both.id]);
    expect(lessDeleted([folder], [make(key, 5, [["a", place]], T - 1)], me)).toEqual([folder]);
    const others = generatePrivateKey();
    expect(lessDeleted([token], [make(others, 5, [["e", token.id]])], me)).toEqual([token]);
  });

  it("goes only into a claimed or paid room with space to spare", () => {
    expect(roomToSpare(ROOMY)).toBe(true);
    expect(roomToSpare({ ...ROOMY, account: { enrolled: false }, paid: { plan: "plus" } })).toBe(true);
    for (const no of [null, "x", {}, { ...ROOMY, account: { enrolled: false } }, { ...ROOMY, live: { bytes: 9_500_000, limitBytes: 10_000_000 } }, { ...ROOMY, daily: { events: 800, limit: 1000 } }, { ...ROOMY, live: undefined }])
      expect(roomToSpare(no)).toBe(false);
  });
});

describe("bringing it", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const key = generatePrivateKey();
  const me = getPublicKeyHex(key);
  const FILTER = { kinds: [30078], authors: [me] };
  const setUp = (over: Partial<BitRelayRoomDeps> = {}) => {
    const sent: string[] = [];
    const deletions: { events: NostrEvent[]; from: string } = { events: [], from: "wss://a" };
    const deps: BitRelayRoomDeps = {
      url: "wss://bit",
      person: () => me,
      key: () => key,
      used: async () => true,
      relays: () => ({ queryQuorum: async () => ({ outcomes: [{ relayUrl: deletions.from, events: deletions.events, responded: true }] }) }),
      send: async (e) => (sent.push(e.id), { ok: true, message: "" }),
      usage: async () => ROOMY,
      ...over
    };
    const room = new BitRelayRoom(deps);
    // As the paying screens ask: each relay by itself.
    const read = async (elsewhere: NostrEvent[], there: NostrEvent[] = []) => {
      room.heard(FILTER, [{ relayUrl: "wss://bit", events: there, responded: true }]);
      room.heard(FILTER, [{ relayUrl: "wss://a", events: elsewhere, responded: true }]);
      await vi.advanceTimersByTimeAsync(GATHER_MS + 100);
    };
    return { room, sent, deletions, read };
  };

  it("sends the record on as it was signed, by itself, and once in a session", async () => {
    const { sent, read } = setUp();
    const record = settings(key);
    await read([record]);
    await read([record]);
    expect(sent).toEqual([record.id]);
  });

  it("sends nothing without room to spare, where BitRelay isn't used, or where no other relay says what was deleted", async () => {
    const full = setUp({ usage: async () => ({ ...ROOMY, account: { enrolled: false } }) });
    await full.read([settings(key)]);
    const unused = setUp({ used: async () => false });
    await unused.read([settings(key)]);
    const unsure = setUp();
    unsure.deletions.from = "wss://bit";
    await unsure.read([settings(key)]);
    expect([full.sent, unused.sent, unsure.sent]).toEqual([[], [], []]);
  });

  it("stops at a no, stays quiet, and tries again later; asked to slow down, it waits and goes on", async () => {
    const says = ["rate-limited: slow down", "", "restricted: full"];
    const sent: string[] = [];
    const { read } = setUp({ send: async (e) => (sent.push(e.id), ((m) => ({ ok: m === "", message: m }))(says.shift() ?? "")) });
    const records = [1, 2, 3].map((n) => settings(key, T, `bitlogin-receipt:${n}`));
    const ids = records.map((e) => e.id);
    await read(records);
    await vi.advanceTimersByTimeAsync(2000);
    expect(sent).toEqual([ids[0], ids[0], ids[1]]);
    await read(records);
    expect(sent).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(QUIET_MS);
    await read(records);
    expect(sent.slice(3)).toEqual(ids);
  });

  it("ends with the session", async () => {
    const { room, sent, read } = setUp();
    room.heard(FILTER, [{ relayUrl: "wss://bit", events: [], responded: true }, { relayUrl: "wss://a", events: [settings(key)], responded: true }]);
    room.clear();
    await vi.advanceTimersByTimeAsync(GATHER_MS * 2);
    expect(sent).toEqual([]);
    await read([settings(key)]);
    expect(sent).toHaveLength(1);
  });
});

it("the worker names a person only where the session is theirs: no guest, no headset's own key", () => {
  const worker = readFileSync(new URL("./cryptoWorker.ts", import.meta.url), "utf8");
  expect(worker).toContain("person: () => (session.signer && !session.guest && !session.deviceGrant ? session.signer.getPublicKey() : null)");
});
