import { describe, expect, it } from "vitest";
import type { NostrEvent } from "@bitlogin/core/nostr";
import { NostrSigner } from "@bitlogin/core/account";
import { generatePrivateKey } from "@bitlogin/core/crypto";
import { InMemoryKeyValueStore } from "@bitlogin/core/storage";
import type { ReplicaHealthResult, ReplicaStatus } from "@bitlogin/core/account";
import { adviceFor, changeRelayChoices, cleanRelayUrl, goodCopies, loadRelayChoices, loadRelayNotes, noteLook, notWrittenTo, noteSent, ownRelays, relaysUsed, saveRelayNotes, whyNotStop, type RelayNotes } from "./relayChoices.js";
import { COPIES_ROUND, readCopiesMark, topUpCopies, type CopiesMark } from "./quietCopies.js";

const DAY = 86_400;
const NOW = Date.UTC(2026, 11, 22, 12) / 1000;
const look = (states: Record<string, [ReplicaStatus, ReplicaStatus]>): ReplicaHealthResult => {
  const relays = Object.entries(states).map(([relayUrl, [credential, recovery]]) => ({ relayUrl, credential, recovery }));
  const count = (key: "credential" | "recovery") => relays.filter((r) => r[key] === "current").length;
  return { relays, totalCount: relays.length, reachableCount: relays.length, credentialCurrentCount: count("credential"), recoveryCurrentCount: count("recovery"), checkedAt: NOW };
};
const sent = (relayUrl: string, credential: string | true, recovery: string | true = credential) => {
  const reply = (r: string | true) => ({ ok: r === true, message: r === true ? "" : r });
  return { credentialAcknowledgedCount: 0, recoveryAcknowledgedCount: 0, relaysTried: 1, relays: [{ relayUrl, credential: reply(credential), recovery: reply(recovery) }] };
};
/** One relay's worth of memory, holding a record as relays do. */
function standIn() {
  const held: NostrEvent[] = [];
  const state = { answers: true };
  return {
    held,
    state,
    relays: {
      relayUrls: ["wss://a"],
      queryQuorum: async () => ({ outcomes: state.answers ? [{ events: [...held] }] : [], respondedCount: state.answers ? 1 : 0 }),
      publishAll: async (event: NostrEvent) => (state.answers && held.push(event), [{ relayUrl: "wss://a", result: { ok: state.answers, message: "" } }])
    }
  };
}

describe("a person's choice of relays", () => {
  it("follows the account to another device, and one device's change keeps another's", async () => {
    const signer = new NostrSigner(generatePrivateKey());
    const { relays, held } = standIn();
    const [laptop, phone] = [new InMemoryKeyValueStore(), new InMemoryKeyValueStore()];
    await changeRelayChoices({ signer, store: laptop, relays, now: NOW }, { stop: ["wss://dead.example"] });
    expect(held[0]!.content).not.toContain("dead.example");
    await changeRelayChoices({ signer, store: phone, relays, now: NOW }, { add: ["mine.example/"] });
    const there = await loadRelayChoices({ signer, store: laptop, relays });
    expect(there).toMatchObject({ stopped: ["wss://dead.example"], added: ["wss://mine.example"], sure: true });
    expect(relaysUsed(["wss://a", "wss://dead.example"], there)).toEqual(["wss://a", "wss://mine.example"]);
    expect(notWrittenTo(there)).toContain("wss://dead.example");

    const back = await changeRelayChoices({ signer, store: laptop, relays, now: NOW }, { use: ["wss://dead.example"], stop: ["wss://mine.example"] });
    expect(back).toMatchObject({ stopped: [], added: [], left: ["wss://mine.example"] });
    // Remembered to end an old password there; added again, it is no longer one that was left.
    const other = await changeRelayChoices({ signer, store: phone, relays, now: NOW }, { stop: ["wss://a"] });
    expect(other).toMatchObject({ stopped: ["wss://a"], left: ["wss://mine.example"] });
    const again = await changeRelayChoices({ signer, store: phone, relays, now: NOW }, { add: ["wss://mine.example"] });
    expect(again).toMatchObject({ added: ["wss://mine.example"], left: [] });
    expect(ownRelays(["wss://a/", "wss://mine.example/"], again.added), "one that is shipped too is counted").toEqual([]);
    expect(ownRelays(["wss://a/"], ["wss://a", ...again.added])).toEqual(["wss://mine.example"]);
  });

  it("is not changed where no relay answers: what another device chose can't be read", async () => {
    const signer = new NostrSigner(generatePrivateKey());
    const { relays, state } = standIn();
    state.answers = false;
    const store = new InMemoryKeyValueStore();
    await expect(changeRelayChoices({ signer, store, relays }, { stop: ["wss://a"] })).rejects.toThrow("Nothing was changed");
    expect(await loadRelayChoices({ signer, store, relays })).toMatchObject({ stopped: [], at: 0, sure: false });
  });

  it("takes an address as people type it, and nothing that isn't a relay's", () => {
    expect(cleanRelayUrl(" Relay.Example/ ")).toBe("wss://relay.example");
    expect(cleanRelayUrl("wss://relay.example/inbox/")).toBe("wss://relay.example/inbox");
    for (const bad of ["", "http://a.example", "wss://me:pw@a.example", "wss://a.example?x=1", "two words", 5]) expect(cleanRelayUrl(bad)).toBe("");
    // A good address, less its encryption.
    const good = "wss://relay.example";
    expect(cleanRelayUrl(good)).toBe(good);
    expect(cleanRelayUrl(good.replace("wss:", "ws:"))).toBe("");
  });
});

describe("advice to stop using a relay", () => {
  const silent = ["unreachable", "unreachable"] as [ReplicaStatus, ReplicaStatus];
  const good = ["current", "current"] as [ReplicaStatus, ReplicaStatus];
  it("after three days without an answer, not three looks on one day; an answer begins it again", () => {
    let notes: RelayNotes = {};
    for (let i = 0; i < 5; i++) notes = noteLook(notes, look({ "wss://a": silent, "wss://b": good }), NOW + i);
    expect(adviceFor("wss://a", notes["wss://a"])).toBeNull();
    notes = noteLook(notes, look({ "wss://a": silent, "wss://b": good }), NOW + DAY);
    notes = noteLook(notes, look({ "wss://a": good, "wss://b": good }), NOW + 2 * DAY);
    for (const d of [3, 4]) notes = noteLook(notes, look({ "wss://a": silent, "wss://b": good }), NOW + d * DAY);
    expect(adviceFor("wss://a", notes["wss://a"])).toBeNull();
    notes = noteLook(notes, look({ "wss://a": silent, "wss://b": good }), NOW + 5 * DAY);
    expect(adviceFor("wss://a", notes["wss://a"])).toEqual({ why: "silent", days: 3, since: NOW + 2 * DAY });
  });
  it("says nothing of any relay where none answered: that is this device's connection", () => {
    expect(noteLook({}, look({ "wss://a": silent, "wss://b": silent }), NOW)).toEqual({});
  });
  it("where it said yes and lost it later, twice", () => {
    const lost = look({ "wss://a": ["current", "missing"] });
    let notes = noteLook(noteSent({}, sent("wss://a", true), NOW), lost, NOW + 60);
    expect(notes["wss://a"]!.lost, "a minute after is not later").toBe(0);
    notes = noteLook(notes, lost, NOW + DAY);
    notes = noteLook(notes, lost, NOW + 2 * DAY);
    expect(notes["wss://a"]!.lost, "once for each yes").toBe(1);
    notes = noteLook(noteSent(notes, sent("wss://a", true), NOW + 3 * DAY), lost, NOW + 4 * DAY);
    expect(adviceFor("wss://a", notes["wss://a"])).toEqual({ why: "loses" });
  });
  it("where it refuses by its rules; not for a fault, a hurry, our own holding back, or BitRelay's full room", () => {
    const said = (url: string, words: string) => adviceFor(url, noteSent({}, sent(url, words), NOW)[url]);
    expect(said("wss://a", "blocked: pubkey is not in our web of trust")).toMatchObject({ why: "refuses" });
    for (const words of ["rate-limited: slow down", "error: database", "held back: it holds another record at this address", "timeout: no OK received from relay"]) expect(said("wss://a", words)).toBeNull();
    expect(said("wss://relay.bitblocks.network", "auth-required: sign in as this record's key")).toBeNull();
  });
  it("at once for the two that never connected, until one answers", () => {
    expect(adviceFor("wss://relay.mostr.pub", undefined)).toEqual({ why: "silent", since: Date.UTC(2026, 10, 18, 12) / 1000 });
    expect(adviceFor("wss://relay.mostr.pub", { silent: [], lost: 0, answered: NOW })).toBeNull();
  });
  it("is kept sealed in this browser", async () => {
    const kept = { signer: new NostrSigner(generatePrivateKey()), store: new InMemoryKeyValueStore() };
    await saveRelayNotes(kept, { "wss://a": { silent: ["2026-12-22"], lost: 1 } });
    expect(await loadRelayNotes(kept)).toEqual({ "wss://a": { silent: ["2026-12-22"], lost: 1 } });
  });
  it("counts good copies without BitRelay's", () => {
    expect(goodCopies(look({ "wss://relay.bitblocks.network": good, "wss://a": good, "wss://b": ["current", "missing"], "wss://c": good }), ["wss://c"])).toBe(1);
  });
});

describe("a relay of one's own is one more copy: a new device doesn't look there", () => {
  const good = ["current", "current"] as [ReplicaStatus, ReplicaStatus];
  const own = ["wss://mine1", "wss://mine2", "wss://mine3", "wss://mine4"];
  const all = (urls: string[]) => look(Object.fromEntries(urls.map((url) => [url, good])));
  it("four of them good don't let every shipped one be stopped", () => {
    const shipped = ["wss://a", "wss://b", "wss://c", "wss://d", "wss://e"];
    expect(whyNotStop(all([...shipped, ...own]), shipped, own)).toContain("BitLogin's own relays");
    expect(whyNotStop(all([...shipped, ...own]), ["wss://a", "wss://b"], own)).not.toBe("");
    expect(whyNotStop(all([...shipped, ...own]), ["wss://a"], own)).toBe("");
  });
  it("one of them may always be stopped, but not together with a shipped one that is needed", () => {
    const few = all(["wss://a", "wss://b", ...own]);
    expect(whyNotStop(few, ["wss://mine1"], own)).toBe("");
    expect(whyNotStop(few, ["wss://mine1", "wss://a"], own)).not.toBe("");
  });
});

describe("copies topped up by themselves", () => {
  const BIT = "wss://bit";
  const good = ["current", "current"] as [ReplicaStatus, ReplicaStatus];
  function run(states: Record<string, [ReplicaStatus, ReplicaStatus]>, mark: Partial<CopiesMark> = {}, bitKeeps = true, choiceRead = true) {
    const asked: string[][] = [];
    const to: string[][] = [];
    const marks: CopiesMark[] = [];
    const go = topUpCopies({
      mark: { round: 0, at: 0, bitrelay: false, ...mark },
      save: async (m) => marks.push(m),
      relays: async () => (choiceRead ? Object.keys(states) : null),
      bitrelay: BIT,
      look: async (urls) => (asked.push(urls), look(Object.fromEntries(urls.map((url) => [url, to.length && url === BIT && bitKeeps ? good : states[url]!])))),
      send: async (urls) => (to.push(urls), sent(BIT, true)),
      still: () => true,
      now: () => NOW
    });
    return go.then((end) => ({ end, asked, to, mark: marks.at(-1) }));
  }
  const some = { [BIT]: ["missing", "missing"], "wss://a": good, "wss://b": ["current", "missing"] } as Record<string, [ReplicaStatus, ReplicaStatus]>;

  it("once in a round, to the relays that lack one, BitRelay's read back", async () => {
    expect(await run(some)).toMatchObject({ end: "done", to: [[BIT, "wss://b"]], mark: { round: COPIES_ROUND, at: NOW, bitrelay: true } });
    expect(await run(some, { round: COPIES_ROUND, at: NOW - DAY * 9, bitrelay: true })).toMatchObject({ end: "not-due", asked: [] });
  });
  it("BitRelay's yes without the copy is no copy: BitRelay alone, another day", async () => {
    const first = await run(some, {}, false);
    expect(first.mark).toMatchObject({ round: COPIES_ROUND, bitrelay: false });
    expect(await run(some, { ...first.mark, at: NOW - 3600 })).toMatchObject({ end: "not-due" });
    expect(await run(some, { ...first.mark, at: NOW - DAY })).toMatchObject({ end: "done", to: [[BIT]], mark: { bitrelay: true } });
  });
  it("never sends an old password's copy back: a newer record anywhere, or this one nowhere", async () => {
    expect(await run({ ...some, "wss://b": ["newer", "current"] })).toMatchObject({ end: "stale", to: [], mark: { round: COPIES_ROUND } });
    expect(await run({ [BIT]: ["missing", "missing"], "wss://a": ["missing", "current"] })).toMatchObject({ end: "unsure", to: [], mark: { round: 0 } });
    expect(await run({ [BIT]: ["unreachable", "unreachable"], "wss://a": good, "wss://c": ["unreachable", "unreachable"] })).toMatchObject({ end: "unsure", to: [] });
  });
  it("sends nothing where the person's choice of relays couldn't be read, and the round is still to do", async () => {
    expect(await run(some, {}, true, false)).toMatchObject({ end: "unsure", asked: [], to: [], mark: { round: 0 } });
  });
  it("an unreadable mark is none", () => {
    expect(readCopiesMark("{")).toEqual({ round: 0, at: 0, bitrelay: false });
  });
});
