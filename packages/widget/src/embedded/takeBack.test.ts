import { describe, expect, it } from "vitest";
import { generatePrivateKey, getPublicKeyHex } from "@bitlogin/core/crypto";
import { signNostrEvent } from "@bitlogin/core/nostr";
import {
  stillAllowed,
  checkDue,
  readTakeBackRound,
  takeBackWatchFilter,
  takeBackRoundKey,
  checkLearned,
  cleanRelays,
  isPublicRelayHost,
  isTakenBack,
  mergeTakenBack,
  newestTakeBackEvent,
  NOTHING_TAKEN_BACK,
  readTakenBack,
  TAKE_BACK_D,
  TAKE_BACK_KIND,
  TAKE_BACK_LIMITS,
  takeBack,
  writeRelaysFrom,
  writeTakenBack,
  readSeenTakenBack,
  readWidgetCheck,
  SIGNED_IN_BEFORE_THIS,
  writeWidgetCheck,
  widgetCheckDue,
  widgetCheckOutcome,
  type TakenBack,
  readTypedAddress,
  mergeSignedInAt,
  newestOwnRecord,
  NOTHING_SIGNED_IN,
  readSignedInAt,
  signedInChanges,
  SIGNED_IN_D,
  SIGNED_IN_LIMIT,
  writeSignedInAt,
  type WidgetCheck
} from "./takeBack.js";
import { NEVER_KINDS, readSignerRequest, signClass } from "./policy.js";
import { prepareForApp, readPermissions } from "./permissions.js";
import { openAppHandoff, sealHandoff, SIGNER_ONLY_ACTIONS } from "../worker/handoff.js";

const key = generatePrivateKey();
const me = getPublicKeyHex(key);
const NOW = 1_800_000_000;
const DAY = 24 * 3600;
const A = "https://a.example";
const B = "https://b.example";

describe("the take-back record (docs/take-back.md)", () => {
  it("ends a grant made at or before the moment its site was taken back, and none made after", () => {
    const record = takeBack(NOTHING_TAKEN_BACK, { site: A }, NOW);
    expect(isTakenBack(record, A, NOW - 10)).toBe(true);
    expect(isTakenBack(record, A, NOW)).toBe(true);
    // Allowed again afterwards: the old entry does not touch it.
    expect(isTakenBack(record, A, NOW + 1)).toBe(false);
    // Another site, and a look-alike of this one, are not this one.
    expect(isTakenBack(record, B, NOW - 10)).toBe(false);
    expect(isTakenBack(record, "https://a.example.evil.example", NOW - 10)).toBe(false);
    expect(isTakenBack(NOTHING_TAKEN_BACK, A, 1)).toBe(false);
  });

  it("ends every grant made before 'sign out of every site'", () => {
    const record = takeBack(takeBack(NOTHING_TAKEN_BACK, { site: A }, NOW - 50), { all: true }, NOW);
    expect(record).toEqual({ allBefore: NOW, sites: [] });
    for (const site of [A, B, "https://never-listed.example"]) {
      expect(isTakenBack(record, site, NOW - 1)).toBe(true);
      expect(isTakenBack(record, site, NOW + 1)).toBe(false);
    }
  });

  it("never gives a site back when two records are joined", () => {
    const older = { allBefore: NOW - 500, sites: [{ site: A, before: NOW - 100 }, { site: B, before: NOW - 300 }] };
    const newer = { allBefore: NOW - 400, sites: [{ site: A, before: NOW - 200 }] };
    for (const merged of [mergeTakenBack(older, newer, NOW), mergeTakenBack(newer, older, NOW)]) {
      expect(merged.allBefore).toBe(NOW - 400);
      expect(merged.sites).toEqual([{ site: A, before: NOW - 100 }, { site: B, before: NOW - 300 }]);
    }
    // A writer who could not see the newest record still cannot undo it: what it publishes is the join.
    const stale = takeBack(mergeTakenBack(NOTHING_TAKEN_BACK, older, NOW), { site: "https://c.example" }, NOW);
    expect(isTakenBack(stale, A, NOW - 150)).toBe(true);
    expect(isTakenBack(stale, B, NOW - 350)).toBe(true);
  });

  it("drops only what can end nothing: covered by 'everything'; a site's entry never by age, as a grant has no end", () => {
    const old = NOW - TAKE_BACK_LIMITS.entrySec - 1;
    const merged = mergeTakenBack({ allBefore: NOW - 100, sites: [{ site: A, before: NOW - 200 }, { site: B, before: old }, { site: "https://c.example", before: NOW - 50 }] }, NOTHING_TAKEN_BACK, NOW);
    expect(merged.sites).toEqual([{ site: "https://c.example", before: NOW - 50 }]);
    // An old entry, above "everything before", is kept however old: the grant it ends may still be kept somewhere.
    const ancient = mergeTakenBack({ allBefore: 0, sites: [{ site: B, before: NOW - 400 * 24 * 3600 }] }, NOTHING_TAKEN_BACK, NOW);
    expect(ancient.sites).toEqual([{ site: B, before: NOW - 400 * 24 * 3600 }]);
    const many = { allBefore: 0, sites: Array.from({ length: 300 }, (_, i) => ({ site: `https://s${i}.example`, before: NOW - i })) };
    const kept = mergeTakenBack(many, NOTHING_TAKEN_BACK, NOW);
    expect(kept.sites).toHaveLength(TAKE_BACK_LIMITS.sites);
    // The newest are the ones kept.
    expect(kept.sites[0]).toEqual({ site: "https://s0.example", before: NOW });
  });

  it("fails closed when full: the oldest go, and 'everything before' rises to the newest of them (2026-12-04)", () => {
    const many = { allBefore: 0, sites: Array.from({ length: 300 }, (_, i) => ({ site: `https://s${i}.example`, before: NOW - i })) };
    const kept = mergeTakenBack(many, NOTHING_TAKEN_BACK, NOW);
    // s200 to s299 were pushed out; the newest of them was taken back at NOW - 200.
    expect(kept.allBefore).toBe(NOW - 200);
    expect(kept.sites.at(-1)).toEqual({ site: "https://s199.example", before: NOW - 199 });
    // A grant for a site whose entry was pushed out, made before then, still counts as taken back: never revived.
    expect(isTakenBack(kept, "https://s250.example", NOW - 300)).toBe(true);
    // So does any other grant made before the line, which needs its one press again.
    expect(isTakenBack(kept, "https://untouched.example", NOW - 201)).toBe(true);
    expect(isTakenBack(kept, "https://untouched.example", NOW - 200)).toBe(true);
    // One made after it is kept.
    expect(isTakenBack(kept, "https://untouched.example", NOW - 199)).toBe(false);
    // Under the cap, nothing moves.
    expect(mergeTakenBack({ allBefore: 0, sites: [{ site: A, before: NOW - 5 }] }, NOTHING_TAKEN_BACK, NOW).allBefore).toBe(0);
  });

  it("keeps one entry per site, the latest take-back of it", () => {
    const merged = mergeTakenBack({ allBefore: 0, sites: [{ site: A, before: NOW - 50 }, { site: A, before: NOW - 10 }] }, { allBefore: 0, sites: [{ site: A, before: NOW - 30 }] }, NOW);
    expect(merged.sites).toEqual([{ site: A, before: NOW - 10 }]);
  });

  it("holds a browser that writes from a stale copy to the line another one raised", () => {
    const many = { allBefore: 0, sites: Array.from({ length: 300 }, (_, i) => ({ site: `https://s${i}.example`, before: NOW - i })) };
    const fresh = mergeTakenBack(many, NOTHING_TAKEN_BACK, NOW);
    // The other browser saw only an old record with one entry, and takes a site back from it: the join keeps the line.
    const staleCopy = takeBack({ allBefore: 0, sites: [{ site: "https://s250.example", before: NOW - 250 }] }, { site: B }, NOW + 1);
    const joined = mergeTakenBack(fresh, staleCopy, NOW + 1);
    // Never lower than the line the fresh browser raised: here one higher, as B's new entry pushed s199 out too.
    expect(joined.allBefore).toBe(NOW - 199);
    expect(isTakenBack(joined, "https://s250.example", NOW - 300)).toBe(true);
    expect(isTakenBack(joined, B, NOW)).toBe(true);
  });

  it("reads back only what is a record, entry by entry", () => {
    const record = takeBack(takeBack(NOTHING_TAKEN_BACK, { site: A }, NOW - 5), { site: B }, NOW);
    expect(readTakenBack(JSON.parse(writeTakenBack(record)))).toEqual(record);
    expect(
      readTakenBack({
        v: 1,
        all_before: "soon",
        sites: [{ site: A, before: 10 }, { site: A, before: 30 }, { site: `${A}/path`, before: 99 }, { site: "javascript:alert(1)", before: 99 }, { site: B, before: -1 }, { site: B }, null, "junk"]
      })
    ).toEqual({ allBefore: 0, sites: [{ site: A, before: 30 }] });
    for (const bad of [null, "x", [], { v: 2, sites: [] }, { v: 1 }, { v: 1, sites: "none" }]) expect(readTakenBack(bad), JSON.stringify(bad)).toBeNull();
    expect(takeBack(NOTHING_TAKEN_BACK, { site: "not a site" }, NOW)).toEqual(NOTHING_TAKEN_BACK);
  });

  it("believes only the newest record their own key signed, and none dated far ahead", () => {
    const record = (created_at: number, by = key, d = TAKE_BACK_D, kind = TAKE_BACK_KIND) =>
      signNostrEvent({ kind, pubkey: getPublicKeyHex(by), created_at, tags: [["d", d]], content: "sealed" }, by);
    const stranger = generatePrivateKey();
    const events = [
      record(NOW - 300),
      record(NOW - 100),
      record(NOW - 50, stranger),
      { ...record(NOW - 10), created_at: NOW - 9 },
      record(NOW - 20, key, "bitlogin:something-else"),
      record(NOW - 20, key, TAKE_BACK_D, 30079),
      record(NOW + TAKE_BACK_LIMITS.skewSec + 60),
      "junk"
    ];
    expect(newestTakeBackEvent(events, me, NOW)?.created_at).toBe(NOW - 100);
    expect(newestTakeBackEvent([], me, NOW)).toBeNull();
    // A clock a few minutes ahead is still believed.
    expect(newestTakeBackEvent([record(NOW + 60)], me, NOW)?.created_at).toBe(NOW + 60);
  });

  it("is a kind no site can ever have signed, and a name no application can write under", () => {
    expect(NEVER_KINDS).toContain(TAKE_BACK_KIND);
    expect(signClass(TAKE_BACK_KIND)).toBe("never");
    // No application may be approved to save under BitLogin's names, and a set kept from before that could cover
    // them still can't: a newer, emptier record signed for an application would otherwise give back what was taken.
    expect(readPermissions({ name: "App", sign: [TAKE_BACK_KIND], appData: ["*"] })).toBeNull();
    const app = readPermissions({ name: "App", sign: [TAKE_BACK_KIND], appData: ["appnotes:"] })!;
    expect(prepareForApp(app, { kind: TAKE_BACK_KIND, content: "x", tags: [["d", "appnotes:1"]] }, A, NOW)).not.toBeNull();
    const keptFromBefore = { sign: [TAKE_BACK_KIND], appData: ["*"], proofs: [], read: [], peers: [] };
    expect(prepareForApp(keptFromBefore, { kind: TAKE_BACK_KIND, content: "x", tags: [["d", TAKE_BACK_D]] }, A, NOW)).toBeNull();
  });
});

describe("where a signer looks (NIP-65)", () => {
  const list = (tags: string[][], created_at = NOW, by = key) => signNostrEvent({ kind: 10002, pubkey: getPublicKeyHex(by), created_at, tags, content: "" }, by);

  it("takes their write relays from the newest list their own key signed", () => {
    const events = [
      list([["r", "wss://old.example"]], NOW - 100),
      list([["r", "wss://both.example"], ["r", "wss://write.example/", "write"], ["r", "wss://read.example", "read"], ["p", "wss://not-a-relay-tag.example"]], NOW),
      list([["r", "wss://forged.example"]], NOW + 50, generatePrivateKey()),
      { ...list([["r", "wss://tampered.example"]], NOW + 60), created_at: NOW + 61 }
    ];
    expect(writeRelaysFrom(events, me)).toEqual(["wss://both.example", "wss://write.example"]);
    expect(writeRelaysFrom([], me)).toEqual([]);
  });

  it("carries only addresses a signer may be handed, and no more than four", () => {
    expect(
      cleanRelays([
        "wss://one.example",
        "wss://one.example/",
        // Not over TLS: refused. (Written in two parts so that a scanner does not take it for a connection.)
        `${"ws"}://plain.example`,
        `${"ws"}://127.0.0.1:7777`,
        "https://not-a-relay.example",
        "wss://user:pw@creds.example",
        "wss://query.example/?x=1",
        "wss://frag.example/#x",
        `wss://${"a".repeat(250)}.example`,
        7,
        "wss://two.example/path",
        "wss://three.example",
        "wss://four.example",
        "wss://five.example"
      ])
    ).toEqual(["wss://one.example", "wss://two.example/path", "wss://three.example", "wss://four.example"]);
    expect(cleanRelays("wss://one.example")).toEqual([]);
    // A stranger's list of five hundred relays is four relays.
    expect(writeRelaysFrom([list(Array.from({ length: 500 }, (_, i) => ["r", `wss://r${i}.example`]))], me)).toHaveLength(TAKE_BACK_LIMITS.relays);
  });
});

describe("which addresses a signer will dial", () => {
  it("is never sent to this machine or a private network on a relay list's say", () => {
    for (const host of ["relay.example.com", "nos.lol", "a-b.relay.example.org", "relay.example.com."]) expect(isPublicRelayHost(host), host).toBe(true);
    for (const host of [
      "localhost",
      "relay",
      "127.0.0.1",
      "10.0.0.5",
      "192.168.1.1",
      "169.254.169.254",
      "0x7f.0.0.1",
      "2130706433",
      "1.2.3.4.",
      "[::1]",
      "::1",
      "fe80::1",
      "router.local",
      "nas.lan",
      "db.internal",
      "app.localhost",
      "printer.home",
      "x.corp",
      "hidden.onion",
      "bad_host.example.com",
      "-bad.example.com",
      ""
    ]) {
      expect(isPublicRelayHost(host), host).toBe(false);
    }
    // And so none of them is ever carried to a signer, whatever a relay list says.
    const sneaky = ["wss://127.0.0.1:4848", "wss://localhost", "wss://[::1]/", "wss://192.168.1.1", "wss://router.local", `${"ws"}://127.0.0.1:7777`, `${"ws"}://localhost:7777`, "wss://10.0.0.5/relay"];
    expect(cleanRelays(sneaky)).toEqual([]);
    expect(cleanRelays([...sneaky, "wss://real.example.com"])).toEqual(["wss://real.example.com"]);
  });

  it("has no way to be told an address by the site it is embedded in", () => {
    // What a site can say to the signer is this list, and none of it carries a relay. Anything more is not read.
    const base = { nswp: "nswp-signer", v: 1, id: "a1", relays: ["wss://evil.example.com"], vaultRelays: ["wss://evil.example.com"], relay: "wss://evil.example.com" };
    for (const t of ["state", "lock"]) expect(readSignerRequest({ ...base, t })).toEqual({ t, id: "a1" });
    expect(readSignerRequest({ ...base, t: "sign", event: { kind: 1 } })).toEqual({ t: "sign", id: "a1", event: { kind: 1 } });
    expect(readSignerRequest({ ...base, t: "pass", session: "a".repeat(64) })).toEqual({ t: "pass", id: "a1", session: "a".repeat(64) });
    for (const t of ["check", "signerCheck", "relays", "configure", "takeBack"]) expect(readSignerRequest({ ...base, t }), t).toBeNull();
    // A set of permissions has no place for one either.
    expect(JSON.stringify(readPermissions({ name: "App", sign: [1], relays: ["wss://evil.example.com"] }))).not.toContain("evil");
  });
});

describe("what counts as having checked", () => {
  const round = (over: Partial<Parameters<typeof checkLearned>[0]>) => checkLearned({ asked: 6, answered: 3, seenAt: 0, newestAt: null, readable: false, ...over });

  it("needs two relays to answer, or the only one asked", () => {
    expect(round({ answered: 0 })).toBe(false);
    expect(round({ answered: 1 })).toBe(false);
    expect(round({ answered: 2 })).toBe(true);
    expect(round({ asked: 1, answered: 1 })).toBe(true);
    expect(round({ asked: 0, answered: 0 })).toBe(false);
  });

  it("does not take 'no record' for an answer once one has been seen", () => {
    expect(round({ seenAt: 0, newestAt: null })).toBe(true);
    // A record that existed cannot have stopped existing: it is being held back, or was dropped.
    expect(round({ seenAt: NOW, newestAt: null })).toBe(false);
    expect(round({ seenAt: NOW, newestAt: NOW - 1, readable: true })).toBe(false);
    expect(round({ seenAt: NOW, newestAt: NOW, readable: true })).toBe(true);
    expect(round({ seenAt: NOW, newestAt: NOW + 5, readable: true })).toBe(true);
  });

  it("learns nothing from a record it cannot read", () => {
    expect(round({ newestAt: NOW, readable: false })).toBe(false);
    expect(round({ seenAt: NOW - 9, newestAt: NOW, readable: false })).toBe(false);
  });
});

describe("when a kept grant is checked", () => {
  it("is asked about on every page load, and locked after three days of silence", () => {
    // Never checked: due at once, and overdue only when the grant itself is three days old.
    expect(checkDue(NOW, NOW - 5, 0)).toBe("due");
    expect(checkDue(NOW, NOW - 3 * DAY + 1, 0)).toBe("due");
    expect(checkDue(NOW, NOW - 3 * DAY, 0)).toBe("overdue");
    // Checked: due again on the next load ten seconds on (every load, 2026-12-04), overdue at three days.
    expect(checkDue(NOW, NOW - 20 * DAY, NOW - 9)).toBe("fresh");
    expect(checkDue(NOW, NOW - 20 * DAY, NOW - 10)).toBe("due");
    expect(checkDue(NOW, NOW - 20 * DAY, NOW - DAY)).toBe("due");
    expect(checkDue(NOW, NOW - 20 * DAY, NOW - 3 * DAY)).toBe("overdue");
    expect({ every: TAKE_BACK_LIMITS.checkEverySec, stale: TAKE_BACK_LIMITS.staleSec }).toEqual({ every: 10, stale: 3 * DAY });
  });

  it("shares one relay round, for ten seconds from its start, between every frame keeping grants in one storage", () => {
    const me = "a".repeat(64);
    expect(takeBackRoundKey(me)).toBe(`bitlogin:take-back-round:v1:${me}`);
    const round = JSON.stringify({ at: NOW - 9, asked: 6, answered: 4, records: [{ kind: 1 }], lists: [] });
    expect(readTakeBackRound(round, NOW)).toMatchObject({ at: NOW - 9, asked: 6, answered: 4, records: [{ kind: 1 }] });
    // Ten seconds old: a load now asks afresh. Dated ahead, unreadable or not a round: as if none.
    expect(readTakeBackRound(JSON.stringify({ at: NOW - 10, asked: 6, answered: 4, records: [], lists: [] }), NOW)).toBeNull();
    expect(readTakeBackRound(JSON.stringify({ at: NOW + 60, asked: 6, answered: 4, records: [], lists: [] }), NOW)).toBeNull();
    expect(readTakeBackRound("{", NOW)).toBeNull();
    expect(readTakeBackRound(JSON.stringify({ at: NOW - 1 }), NOW)).toBeNull();
    expect(readTakeBackRound(undefined, NOW)).toBeNull();
    // Being asked by another frame: waited for, while fresh; a frame that died asking is forgotten after the window.
    expect(readTakeBackRound(JSON.stringify({ at: NOW - 2, pending: true }), NOW)).toMatchObject({ pending: true });
    expect(readTakeBackRound(JSON.stringify({ at: NOW - 10, pending: true }), NOW)).toBeNull();
  });

  it("asks a visible page's relays for new take-back records by this account only", () => {
    const me = "a".repeat(64);
    expect(takeBackWatchFilter(me, NOW + 0.9)).toEqual({ kinds: [30078], authors: [me], "#d": ["bitlogin:taken-back:v1"], since: NOW });
  });

  it("travels with the key: when it was allowed, and where they write, inside the seal", () => {
    const everyday = generatePrivateKey();
    const recipient = generatePrivateKey();
    const to = getPublicKeyHex(recipient);
    const opened = openAppHandoff(sealHandoff(everyday, to, generatePrivateKey(), undefined, { site: A, remember: true, at: NOW + 0.7, relays: ["wss://mine.example", "http://nope.example", "wss://127.0.0.1:1"] }), recipient);
    expect(opened.at).toBe(NOW);
    expect(opened.relays).toEqual(["wss://mine.example"]);
    const bare = openAppHandoff(sealHandoff(everyday, to, generatePrivateKey()), recipient);
    expect(bare.at).toBeNull();
    expect(bare.relays).toEqual([]);
  });

  it("is something a handed-over key may ask, and publishing a take-back is not", () => {
    expect(SIGNER_ONLY_ACTIONS.has("signerCheck")).toBe(true);
    expect(SIGNER_ONLY_ACTIONS.has("takeBack")).toBe(false);
  });
});

describe("the widget inside an application (TB11)", () => {
  const app = "https://app.example.com";
  it("keeps when the session signed in, and reads nothing else as that", () => {
    expect(readWidgetCheck(writeWidgetCheck({ at: 100, checkedAt: 200, seenAt: 50 }))).toEqual({ at: 100, checkedAt: 200, seenAt: 50 });
    expect(readWidgetCheck("not json")).toBeNull();
    expect(readWidgetCheck(JSON.stringify({ checkedAt: 5 }))).toBeNull();
    expect(readWidgetCheck({ at: -3 })).toBeNull();
  });
  it("ends a session from before sign-in times were kept by any entry naming its address, and keeps it where none does", () => {
    const named = takeBack({ allBefore: 0, sites: [] }, { site: app }, 1000);
    expect(isTakenBack(named, app, SIGNED_IN_BEFORE_THIS)).toBe(true);
    const other = takeBack({ allBefore: 0, sites: [] }, { site: "https://other.example.com" }, 1000);
    expect(isTakenBack(other, app, SIGNED_IN_BEFORE_THIS)).toBe(false);
    expect(isTakenBack({ allBefore: 0, sites: [] }, app, SIGNED_IN_BEFORE_THIS)).toBe(false);
    expect(isTakenBack(takeBack({ allBefore: 0, sites: [] }, { all: true }, 1000), app, SIGNED_IN_BEFORE_THIS)).toBe(true);
  });
  it("keeps a session signed in again after the take-back", () => {
    const named = takeBack({ allBefore: 0, sites: [] }, { site: app }, 1000);
    expect(isTakenBack(named, app, 1001)).toBe(false);
  });
  it("joins a newer record with an entry left out to what was seen, so the take-back stands (TB11.3)", () => {
    const seen = takeBack({ allBefore: 0, sites: [] }, { site: app }, 1000);
    const emptier = { allBefore: 0, sites: [{ site: "https://other.example.com", before: 1100 }] };
    expect(isTakenBack(emptier, app, 500)).toBe(false);
    const joined = mergeTakenBack(readSeenTakenBack(writeTakenBack(seen))!, emptier, 1200);
    expect(isTakenBack(joined, app, 500)).toBe(true);
    expect(readSeenTakenBack(42)).toBeNull();
    expect(readSeenTakenBack("{")).toBeNull();
  });
});

describe("the widget's three days (TB11.1)", () => {
  const app = "https://app.example.com";
  const DAY = 24 * 3600;
  const t0 = 1_800_000_000;
  type Round = { answered: number; record: TakenBack | null; newestAt: number | null; asked?: number };
  /** A session signed in at t0, checked hourly (and on each load) from `from` to `to`, as the worker does. */
  const live = (rounds: (now: number) => Round, to: number, start: WidgetCheck = { at: t0, checkedAt: t0, seenAt: 0 }, from = t0) => {
    let check = start;
    for (let now = from + 3600; now <= to; now += 3600) {
      const due = widgetCheckDue(now, check);
      if (due === "fresh") continue;
      const r = rounds(now);
      const outcome = widgetCheckOutcome({ site: app, check, due, round: { at: now, asked: r.asked ?? 3, answered: r.answered }, known: r.record, newestAt: r.newestAt, readable: r.record !== null });
      if (outcome.state !== "ok") return { state: outcome.state, at: now, check };
      if (outcome.check) check = outcome.check;
    }
    return { state: "ok" as const, at: to, check };
  };

  it("(a) relays reached and no record at all, as for nearly everyone: it lives past three days", () => {
    expect(live(() => ({ answered: 3, record: null, newestAt: null }), t0 + 5 * DAY).state).toBe("ok");
    // Two of three answering is enough to learn from.
    expect(live(() => ({ answered: 2, record: null, newestAt: null }), t0 + 5 * DAY).state).toBe("ok");
  });

  it("someone with one write relay of their own is asked on BitLogin's relays too, and lives past three days", () => {
    // Their relay and BitLogin's eight: nine asked. Theirs is down; two of BitLogin's answer.
    expect(live(() => ({ asked: 9, answered: 2, record: null, newestAt: null }), t0 + 5 * DAY).state).toBe("ok");
    // Where only one relay was asked at all, its answer is enough.
    expect(live(() => ({ asked: 1, answered: 1, record: null, newestAt: null }), t0 + 5 * DAY).state).toBe("ok");
    // One alive among everything asked is not believed alone (TB9): three days, then signed in again.
    expect(live(() => ({ asked: 9, answered: 1, record: null, newestAt: null }), t0 + 5 * DAY).state).toBe("stale");
  });

  it("(b) relays reached and a record that doesn't name this site: it lives", () => {
    const other = takeBack(NOTHING_TAKEN_BACK, { site: "https://other.example.com" }, t0 + 100);
    expect(live(() => ({ answered: 3, record: other, newestAt: t0 + 100 }), t0 + 5 * DAY).state).toBe("ok");
  });

  it("(c) no relay reached for three days: signed out, with the ask to sign in again, and not before", () => {
    const out = live(() => ({ answered: 0, record: null, newestAt: null }), t0 + 5 * DAY);
    expect(out.state).toBe("stale");
    expect(out.at).toBe(t0 + 3 * DAY);
    // One relay alone saying "nothing" is not a check either.
    expect(live(() => ({ answered: 1, record: null, newestAt: null }), t0 + 5 * DAY).state).toBe("stale");
    // Reached again on the last day, the clock starts over.
    const back = live((now) => ({ answered: now < t0 + 2.5 * DAY ? 0 : 3, record: null, newestAt: null }), t0 + 5 * DAY);
    expect(back.state).toBe("ok");
  });

  it("(d) a clock moved backwards doesn't end it, and still lets a take-back be found", () => {
    // Checked lately by the right clock; this clock is now thirty days behind it.
    const checked: WidgetCheck = { at: t0, checkedAt: t0 + 2 * DAY, seenAt: 0 };
    const behind = t0 + 2 * DAY - 30 * DAY;
    expect(widgetCheckDue(behind, checked)).toBe("due");
    expect(live(() => ({ answered: 0, record: null, newestAt: null }), behind + 2 * DAY, checked, behind).state).toBe("ok");
    expect(live(() => ({ answered: 3, record: null, newestAt: null }), behind + 5 * DAY, checked, behind).state).toBe("ok");
    // Taken back meanwhile, by the right clock: found, though this clock is behind.
    const taken = takeBack(NOTHING_TAKEN_BACK, { site: app }, t0 + 2 * DAY + 60);
    expect(live(() => ({ answered: 3, record: taken, newestAt: t0 + 2 * DAY + 60 }), behind + 2 * DAY, checked, behind).state).toBe("ended");
  });

  it("is taken back by a record naming it, at once", () => {
    const taken = takeBack(NOTHING_TAKEN_BACK, { site: app }, t0 + 7200);
    const out = live((now) => (now >= t0 + 7200 ? { answered: 3, record: taken, newestAt: t0 + 7200 } : { answered: 3, record: null, newestAt: null }), t0 + DAY);
    expect(out).toMatchObject({ state: "ended", at: t0 + 7200 });
  });
});

describe("an address typed to take back (TB11.2, D-T2)", () => {
  const site = (input: string) => {
    const read = readTypedAddress(input);
    return "site" in read ? read.site : null;
  };
  it("is cleaned to an origin, as the browser shows it or written out", () => {
    expect(site("app.example.com")).toBe("https://app.example.com");
    expect(site("  App.Example.com/some/page?x=1#y ")).toBe("https://app.example.com");
    expect(site("https://app.example.com:8443/")).toBe("https://app.example.com:8443");
    expect(site("http://localhost:3000/game")).toBe("http://localhost:3000");
    expect(site("localhost:3000/game")).toBe("http://localhost:3000");
    expect(site("127.0.0.1:5173")).toBe("http://127.0.0.1:5173");
    expect(site("localhost.example.com")).toBe("https://localhost.example.com");
    expect(site("*.example.com")).toBe("https://*.example.com");
  });
  it("is refused, in plain words, where it is not one", () => {
    for (const bad of ["", "   ", "not an address", "intranet", "javascript:alert(1)", "ftp://files.example.com", "file:///etc/passwd", "*.com", "x".repeat(301)]) {
      const read = readTypedAddress(bad);
      expect("refused" in read, bad).toBe(true);
      expect((read as { refused: string }).refused.length).toBeGreaterThan(10);
    }
  });
  it("is taken back like any listed site", () => {
    const record = takeBack(NOTHING_TAKEN_BACK, { site: site("app.example.com")! }, 1000);
    expect(isTakenBack(record, "https://app.example.com", 999)).toBe(true);
    expect(isTakenBack(record, "https://other.example.com", 999)).toBe(false);
  });
});

describe("the record of apps signed in to (TB11.2, D-T2)", () => {
  it("keeps exact origins with a time, each at its earliest", () => {
    const read = readSignedInAt({ v: 1, apps: [{ site: "https://a.example", at: 20 }, { site: "https://a.example", at: 10 }, { site: "https://a.example/path", at: 5 }, { site: "javascript:alert(1)", at: 5 }, { site: "https://b.example", at: 0 }, "x"] });
    expect(read).toEqual({ apps: [{ site: "https://a.example", at: 10 }] });
    expect(readSignedInAt({ v: 2, apps: [] })).toBeNull();
    expect(readSignedInAt(JSON.parse(writeSignedInAt({ apps: [{ site: "https://a.example", at: 10 }] })))).toEqual({ apps: [{ site: "https://a.example", at: 10 }] });
  });
  it("changes only for an app it doesn't name: returning writes nothing", () => {
    const record = { apps: [{ site: "https://a.example", at: 10 }] };
    expect(signedInChanges(record, "https://a.example")).toBe(false);
    expect(signedInChanges(record, "https://b.example")).toBe(true);
    expect(signedInChanges(NOTHING_SIGNED_IN, "not an address")).toBe(false);
  });
  it("joins two copies without losing an app, the most recent kept when full", () => {
    const joined = mergeSignedInAt({ apps: [{ site: "https://a.example", at: 30 }] }, { apps: [{ site: "https://a.example", at: 10 }, { site: "https://b.example", at: 20 }] });
    expect(joined.apps).toEqual([{ site: "https://b.example", at: 20 }, { site: "https://a.example", at: 10 }]);
    const many = { apps: Array.from({ length: SIGNED_IN_LIMIT + 5 }, (_, i) => ({ site: `https://app${i}.example`, at: 100 + i })) };
    const capped = mergeSignedInAt(many, NOTHING_SIGNED_IN);
    expect(capped.apps.length).toBe(SIGNED_IN_LIMIT);
    expect(capped.apps.some((a) => a.site === "https://app0.example")).toBe(false);
    expect(capped.apps.some((a) => a.site === `https://app${SIGNED_IN_LIMIT + 4}.example`)).toBe(true);
  });
  it("picks the newest validly signed record of its own kind, and not the take-back record", () => {
    const key = generatePrivateKey();
    const me = getPublicKeyHex(key);
    const make = (d: string, created_at: number) => signNostrEvent({ kind: TAKE_BACK_KIND, created_at, tags: [["d", d]], content: "sealed", pubkey: me }, key);
    const older = make(SIGNED_IN_D, 100);
    const newer = make(SIGNED_IN_D, 200);
    const other = make(TAKE_BACK_D, 300);
    const ahead = make(SIGNED_IN_D, 10_000);
    expect(newestOwnRecord([older, other, newer, ahead], me, SIGNED_IN_D, 1000)!.id).toBe(newer.id);
    expect(newestOwnRecord([{ ...newer, sig: "00".repeat(64) }], me, SIGNED_IN_D, 1000)).toBeNull();
  });
});

describe("what was allowed, before it is handed over again (2026-12-23)", () => {
  const SITE = "https://portal.bitblocks.network";
  const FAMILY = "https://*.bitblocks.network";
  const NONE = { allBefore: 0, sites: [] };
  const back = (site: string, before: number) => ({ allBefore: 0, sites: [{ site, before }] });
  const found = (more: object = {}) => ({ asked: 5, answered: 3, newestAt: null, record: null, seen: null, here: NONE, now: 1000, ...more }) as Parameters<typeof stillAllowed>[1];
  const what = { site: SITE, family: FAMILY, at: 500 };

  it("stands where relays answered and nothing since then takes it back", () => {
    expect(stillAllowed(what, found())).toBe(true);
    expect(stillAllowed(what, found({ newestAt: 900, record: back(SITE, 499) }))).toBe(true);
    expect(stillAllowed(what, found({ newestAt: 900, record: back("https://other.example", 900) }))).toBe(true);
  });

  it("is ended by a take-back of the site, its family or everything, wherever that is known from", () => {
    for (const record of [back(SITE, 500), back(FAMILY, 600), { allBefore: 700, sites: [] }]) {
      expect(stillAllowed(what, found({ newestAt: 900, record }))).toBe(false);
      expect(stillAllowed(what, found({ newestAt: 900, record: NONE, seen: record }))).toBe(false);
      expect(stillAllowed(what, found({ here: record }))).toBe(false);
    }
  });

  it("doesn't stand where nothing was learned", () => {
    expect(stillAllowed(what, found({ answered: 0 }))).toBe(false);
    expect(stillAllowed(what, found({ answered: 1 }))).toBe(false);
    // One can't be read, or one seen here before isn't found again.
    expect(stillAllowed(what, found({ newestAt: 900 }))).toBe(false);
    expect(stillAllowed(what, found({ seen: back("https://other.example", 1) }))).toBe(false);
  });
});
