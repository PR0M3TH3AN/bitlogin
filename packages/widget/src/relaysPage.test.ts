import { describe, expect, it } from "vitest";
import type { ReplicaStatus } from "@bitlogin/core/account";
import type { RelayAdvice, RelaysLook } from "./worker/protocol.js";
import { notKeptNow, relayGroups, relaysAnswer, sentWords, tidyUp } from "./relaysPage.js";
import { shortRelayList, trialWords } from "./worker/relayChoices.js";

const BIT = "wss://relay.bitblocks.network";
const G: [ReplicaStatus, ReplicaStatus] = ["current", "current"];
const X: [ReplicaStatus, ReplicaStatus] = ["unreachable", "unreachable"];
const look = (states: Record<string, [ReplicaStatus, ReplicaStatus]>, advice: Record<string, RelayAdvice> = {}): RelaysLook => {
  const relays = Object.entries(states).map(([relayUrl, [credential, recovery]]) => ({ relayUrl, credential, recovery, ...(credential === "unreachable" ? { error: "WebSocket error connecting to relay" } : {}) }));
  const count = (key: "credential" | "recovery") => relays.filter((r) => r[key] === "current").length;
  return { relays, totalCount: relays.length, reachableCount: 0, credentialCurrentCount: count("credential"), recoveryCurrentCount: count("recovery"), checkedAt: 0, advice, added: [], stopped: [] };
};
const many = (n: number, state = G) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`wss://r${i}.example`, state]));

const NO: [ReplicaStatus, ReplicaStatus] = ["missing", "missing"];

describe("the answer", () => {
  it("is safe with four, however many others are down", () => {
    expect(relaysAnswer(look({ [BIT]: G, ...many(8), "wss://down1": X, "wss://down2": X, "wss://down3": X }))).toEqual({ level: "safe", headline: "Your account is safe.", detail: "9 relays keep a copy." });
    expect(relaysAnswer(look(many(4))).level).toBe("safe");
  });
  it("goes by the copy fewest hold, and not by BitRelay's", () => {
    expect(relaysAnswer(look({ [BIT]: G, ...many(3) }))).toMatchObject({ level: "thin", headline: "Kept, but thinly.", detail: "4 relays keep a copy, BitRelay among them. 4 or more besides BitRelay is safe." });
    expect(relaysAnswer(look({ ...many(2), "wss://a": ["current", "missing"], "wss://b": ["current", "missing"] })).level).toBe("thin");
    expect(relaysAnswer(look({ [BIT]: G, ...many(1) }))).toMatchObject({ level: "danger", detail: "Only 2 relays keep a copy, BitRelay among them. Send it to more of them now." });
    expect(relaysAnswer(look({ ...many(1) })).detail).toBe("Only 1 relay keeps a copy. Send it to more of them now.");
  });
  it("counts a relay of one's own as one more copy, as a new device doesn't look there", () => {
    const own = ["wss://mine1", "wss://mine2", "wss://mine3", "wss://mine4"];
    const mine = Object.fromEntries(own.map((url) => [url, G]));
    const answer = (states: Record<string, [ReplicaStatus, ReplicaStatus]>) => relaysAnswer({ ...look(states), added: own });
    expect(answer({ ...many(4), ...mine })).toEqual({ level: "safe", headline: "Your account is safe.", detail: "8 relays keep a copy." });
    expect(answer({ ...many(3), ...mine })).toMatchObject({ level: "thin", detail: "7 relays keep a copy, 4 of your own among them. 4 or more besides your own is safe." });
    expect(answer({ [BIT]: G, ...many(2), "wss://mine1": G })).toMatchObject({ level: "thin", detail: "4 relays keep a copy, BitRelay and 1 of your own among them. 4 or more besides those is safe." });
    expect(answer({ ...many(1), ...mine })).toMatchObject({ level: "danger", detail: "Only 5 relays keep a copy, 4 of your own among them. Send it to more of them now." });
    // Nowhere but on their own: a new device can't find it.
    expect(answer({ ...many(4, NO), ...mine })).toMatchObject({ level: "gone", headline: "Your account needs sending again.", detail: "Only relays of your own have every copy, and a new device doesn't look there. Send it to the others now." });
    expect(answer({ "wss://a": NO, "wss://b": X, "wss://c": X, ...mine })).toMatchObject({ level: "unknown", headline: "Too few relays answered." });
  });
  it("says which way in is gone", () => {
    expect(relaysAnswer(look({ "wss://a": ["current", "missing"] }))).toMatchObject({ level: "gone", detail: expect.stringContaining("with your recovery phrase.") });
    expect(relaysAnswer(look({ "wss://a": ["missing", "current"] })).detail).toContain("with your password.");
    expect(relaysAnswer(look({ "wss://a": ["missing", "missing"] })).detail).toContain("your password or your recovery phrase");
  });
  it("claims nothing when none answered, and knows a password changed elsewhere", () => {
    expect(relaysAnswer(look({ "wss://a": X })).level).toBe("unknown");
    // Most didn't answer: that the few that did have nothing is not that the account is gone.
    expect(relaysAnswer(look({ "wss://a": ["missing", "missing"], "wss://b": X, "wss://c": X }))).toMatchObject({ level: "unknown", headline: "Too few relays answered." });
    expect(relaysAnswer(look({ "wss://a": ["newer", "current"], "wss://b": ["missing", "current"] })).level).toBe("stale");
  });
});

describe("the three groups", () => {
  const dead: RelayAdvice = { why: "silent", since: Date.UTC(2026, 10, 18, 12) / 1000 };
  const all = look({ "wss://good": G, [BIT]: G, "wss://half": ["current", "missing"], "wss://none": ["missing", "missing"], "wss://quiet": X, "wss://dead": X }, { "wss://dead": dead });
  it("puts each where its next step is, BitRelay first", () => {
    const groups = relayGroups(all);
    expect(groups.keeping.map((r) => r.name)).toEqual(["BitRelay", "good"]);
    expect(groups.missing.map((r) => r.says)).toEqual(["Has no recovery copy", "Has no copy"]);
    expect(groups.notWorking.map((r) => [r.says, r.advised])).toEqual([["Didn't answer just now.", false], ["Hasn't answered since 18 November. We suggest you stop using it.", true]]);
    expect(tidyUp(groups)).toEqual({ stop: ["wss://dead"], send: ["wss://half", "wss://none"], words: "Tidy up: stop using 1, send to 2" });
    expect(tidyUp({ ...groups, missing: [] })).toBeNull();
  });
  it("keeps the machine's words out of the line, and behind the row", () => {
    const [quiet] = relayGroups(all).notWorking;
    expect(quiet!.says).not.toMatch(/WebSocket|wss:/u);
    expect(quiet!.technical.join(" ")).toContain("WebSocket error");
  });
  it("never advises against one that keeps both now", () => {
    expect(relayGroups(look({ "wss://a": G }, { "wss://a": { why: "loses" } })).keeping[0]).toMatchObject({ advised: false, says: "Keeps both copies" });
  });
  it("says a relay won't in our words, with its own behind the row, cleaned and cut", () => {
    const refused = (message: string) => relayGroups(look({ "wss://a": NO }), [{ relayUrl: "wss://a", credential: { ok: false, message }, recovery: { ok: false, message } }]).missing[0]!;
    const row = refused("blocked: pubkey is not in our web of trust");
    expect(row.says).toBe("Won't take your account.");
    expect(row.technical).toContain("blocked: pubkey is not in our web of trust");
    expect(refused(`error: a\u0000b\n${"x".repeat(400)}`).technical.at(-1)!.length).toBeLessThan(170);
    expect(refused("timeout: no OK received from relay").says).toBe("Has no copy");
    // Known from an earlier visit: the same, with its words kept from then.
    const [before] = relayGroups(look({ "wss://a": NO }, { "wss://a": { why: "refuses", said: "blocked: not in our web of trust" } })).notWorking;
    expect(before).toMatchObject({ says: "Won't take your account. We suggest you stop using it.", advised: true });
    expect(before!.technical.at(-1)).toBe("blocked: not in our web of trust");
  });
  it("a copy taken and not kept is said, and the second time it is advised against", () => {
    const yes = [{ relayUrl: "wss://a", credential: { ok: true, message: "" }, recovery: { ok: true, message: "" } }];
    const lost = look({ "wss://a": NO });
    const once = notKeptNow(new Map(), yes, lost);
    expect(relayGroups(lost, yes, once).missing[0]).toMatchObject({ says: "Took it, but didn't keep it.", advised: false });
    const twice = notKeptNow(once, yes, lost);
    const groups = relayGroups(lost, null, twice);
    expect(groups.missing, "not offered for a third send").toEqual([]);
    expect(groups.notWorking[0]).toMatchObject({ says: "Took it twice, but didn't keep it. We suggest you stop using it.", advised: true });
    // Kept, silent, or refused: none of them is a copy taken and lost.
    expect(notKeptNow(new Map(), yes, look({ "wss://a": G })).size + notKeptNow(new Map(), yes, look({ "wss://a": X })).size).toBe(0);
    expect(notKeptNow(new Map(), [{ ...yes[0]!, credential: { ok: false, message: "no" }, recovery: { ok: false, message: "no" } }], lost).size).toBe(0);
    expect(relayGroups(look({ "wss://a": G }), null, twice).keeping).toHaveLength(1);
  });
  it("BitRelay's full day is no fault: apart from the rest, with nothing to press", () => {
    const no = { ok: false, message: "rate-limited: this network's writes are full for today" };
    const groups = relayGroups(look({ [BIT]: ["missing", "missing"], "wss://a": ["missing", "missing"] }), [{ relayUrl: BIT, credential: no, recovery: no }]);
    expect(groups.later.map((r) => r.url)).toEqual([BIT]);
    expect(groups.missing.map((r) => r.url)).toEqual(["wss://a"]);
    expect(relayGroups(look({ [BIT]: ["missing", "missing"] })).missing, "not yet asked: it can be sent").toHaveLength(1);
  });
  it("counts a re-send by what is there afterwards", () => {
    const after = look({ "wss://a": G, "wss://b": ["missing", "current"], "wss://c": G });
    expect(sentWords(["wss://a", "wss://b"], after)).toBe("Sent your account to 2. 1 of them keeps it now.");
    expect(sentWords(["wss://a", "wss://c"], after)).toBe("Sent. All 2 keep it now.");
    expect(sentWords(["wss://b"], after)).toBe("Sent, but b doesn't keep it.");
  });
});

describe("the short public list", () => {
  const shipped = [BIT, "wss://a", "wss://b", "wss://c", "wss://d", "wss://e"];
  const now = shipped.map((url) => ["r", url]);
  it("keeps every relay someone else put there, as it was, and a few good ones of ours", () => {
    const theirs = ["r", "wss://mine.example/", "write"];
    expect(shortRelayList([...now, theirs], ["wss://e", "wss://d", "wss://c", "wss://b", BIT], shipped)).toEqual([["r", BIT], ["r", "wss://b"], ["r", "wss://c"], ["r", "wss://d"], theirs]);
  });
  it("keeps how each of ours was marked", () => {
    const marked = now.map((t, i) => (i === 1 ? [...t, "read"] : i === 2 ? ["r", `${t[1]}/`, "write"] : t));
    expect(shortRelayList(marked, shipped, shipped)).toEqual([["r", BIT], ["r", "wss://a", "read"], ["r", "wss://b/", "write"], ["r", "wss://c"]]);
  });
  it("is not offered where it would change nothing, or nothing good is known", () => {
    expect(shortRelayList(now, ["wss://a"], shipped)).toBeNull();
    expect(shortRelayList(now.slice(0, 3), [BIT, "wss://a", "wss://b"], shipped)).toBeNull();
    expect(shortRelayList([], [BIT, "wss://a"], shipped)).toBeNull();
  });
});

it("a relay being added is told apart: no answer, a no, a yes without the record", () => {
  expect(trialWords(null, false)).toBe("That relay didn't answer. Nothing was changed.");
  expect(trialWords({ ok: false, message: "blocked:\nmembers only" }, false)).toContain("“blocked: members only”");
  expect(trialWords({ ok: true, message: "" }, false)).toBe("That relay takes records, but doesn't keep them. Nothing was changed.");
  expect(trialWords({ ok: true, message: "" }, true)).toBe("");
});
