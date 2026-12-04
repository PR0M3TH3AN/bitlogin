/**
 * The floors under what a world may have signed as the person in VR (embedded/vrPost.ts; the owner's "Allow them in
 * VR", with the floors agreed 2026-11-30). In VR the world draws the question and presses the answer, so these are
 * what "within your limits" means for a profile, a relay list and a deletion.
 */
import { describe, expect, it } from "vitest";
import { NostrSigner } from "@bitlogin/core/account";
import { generatePrivateKey } from "@bitlogin/core/crypto";
import { deletableInVr, deletionTargets, deletionTemplate, firstLine, keepMoneyFields, profileKeepsMoney, relayListKeeps, VR_DELETE_MOST, VR_RELAYS } from "./vrPost.js";
import { SITE_TAG } from "./policy.js";
import { vrNoticeText } from "./vrNotice.js";
import { VR_LISTS, VR_SHOWN_ELSEWHERE_A_DAY, VR_SHOWS_BOUGHT_ELSEWHERE } from "./vrWay.js";

const SITE = "https://w1.bitblocks.network";
const FAMILY = "https://*.bitblocks.network";

describe("a profile changed in VR", () => {
  it("keeps where money and the verified name point exactly as they are, added, changed or removed", () => {
    const now = JSON.stringify({ name: "Ada", lud16: "ada@wallet.example", nip05: "ada@example.com" });
    const kept = keepMoneyFields(JSON.stringify({ name: "Ada L.", about: "Hi", lud16: "thief@evil.example", lud06: "lnurl1thief" }), now)!;
    expect(JSON.parse(kept)).toEqual({ name: "Ada L.", about: "Hi", lud16: "ada@wallet.example", nip05: "ada@example.com" });
    expect(profileKeepsMoney(kept, now)).toBe(true);
    for (const changed of [{ name: "Ada", lud16: "thief@evil.example", nip05: "ada@example.com" }, { name: "Ada", nip05: "ada@example.com" }, { name: "Ada", lud16: "ada@wallet.example", nip05: "ada@example.com", lud06: "lnurl1x" }, { name: "Ada", lud16: "ada@wallet.example" }]) {
      expect(profileKeepsMoney(JSON.stringify(changed), now), JSON.stringify(changed)).toBe(false);
    }
    // With none set now, none can be set from VR.
    expect(JSON.parse(keepMoneyFields(JSON.stringify({ name: "A", lud16: "thief@evil.example" }), "{}")!)).toEqual({ name: "A" });
    // What doesn't read as a profile is nothing to sign.
    expect(keepMoneyFields("not json", now)).toBeNull();
    expect(keepMoneyFields("[]", now)).toBeNull();
    expect(profileKeepsMoney("{}", "not json")).toBe(false);
  });
});

describe("a relay list changed in VR", () => {
  const now = [["r", "wss://one.example"], ["r", "wss://two.example/", "read"], ["r", "wss://three.example", "write"]];
  it("may add relays, and keeps every relay the present list has, for what it was for", () => {
    expect(relayListKeeps([...now, ["r", "wss://new.example"]], now)).toBe(true);
    // Written a little differently, it is the same relay.
    expect(relayListKeeps([["r", "wss://ONE.example/"], ["r", "wss://two.example", "read"], ["r", "wss://three.example", "write"]], now)).toBe(true);
    // What a relay is for is not changed from here, wider or narrower.
    expect(relayListKeeps([now[0]!, ["r", "wss://two.example"], now[2]!], now)).toBe(false);
    // One left out, or all of them replaced.
    expect(relayListKeeps(now.slice(1), now)).toBe(false);
    expect(relayListKeeps([["r", "wss://attacker.example"]], now)).toBe(false);
    expect(relayListKeeps([], now)).toBe(false);
    // One made read-only, or its use swapped: that takes away what it was for.
    expect(relayListKeeps([["r", "wss://one.example", "read"], now[1]!, now[2]!], now)).toBe(false);
    expect(relayListKeeps([now[0]!, ["r", "wss://two.example", "write"], now[2]!], now)).toBe(false);
    // With no list now, a short one may be started.
    expect(relayListKeeps([["r", "wss://new.example"]], [])).toBe(true);
  });

  it("keeps the present relays first and in their order, so a world can't put its own in front or bury them", () => {
    const add = (n: number, from = 0) => Array.from({ length: n }, (_, i) => ["r", `wss://added${from + i}.example`]);
    // New ones in front, or between, or the present ones in another order: the first asked would not be the person's.
    expect(relayListKeeps([...add(1), ...now], now)).toBe(false);
    expect(relayListKeeps([now[0]!, ...add(1), now[1]!, now[2]!], now)).toBe(false);
    expect(relayListKeeps([now[1]!, now[0]!, now[2]!], now)).toBe(false);
    // At most four added in one change.
    expect(relayListKeeps([...now, ...add(VR_RELAYS.added)], now)).toBe(true);
    expect(relayListKeeps([...now, ...add(VR_RELAYS.added + 1)], now)).toBe(false);
    // Never past the 24 anything reads, and none added to a list that long.
    const long = add(22, 100);
    expect(relayListKeeps([...long, ...add(2)], long)).toBe(true);
    expect(relayListKeeps([...long, ...add(3)], long)).toBe(false);
    const full = add(VR_RELAYS.listed, 100);
    expect(relayListKeeps([...full, ...add(1)], full)).toBe(false);
    expect(relayListKeeps(full, full)).toBe(true);
    // One the list already has is not added again, under any use, and what isn't a relay's address is not added.
    expect(relayListKeeps([...now, ["r", "wss://one.example", "read"]], now)).toBe(false);
    expect(relayListKeeps([...now, now[0]!], now)).toBe(false);
    expect(relayListKeeps([...now, ["r", "https://not-a-relay.example"]], now)).toBe(false);
  });
});

describe("a deletion in VR", () => {
  const me = new NostrSigner(generatePrivateKey());
  const note = (o: { kind?: number; tags?: string[][]; content?: string; by?: NostrSigner } = {}) => (o.by ?? me).signEvent({ kind: o.kind ?? 1, created_at: 1_800_000_000, tags: o.tags ?? [[SITE_TAG, SITE]], content: o.content ?? "Hello from a world" });
  const who = { me: me.getPublicKey(), site: SITE, family: FAMILY };

  it("names only `e` targets, never an `a`, and not too many", () => {
    const id = "ab".repeat(32);
    expect(deletionTargets([["e", id], [SITE_TAG, SITE]])).toEqual([id]);
    expect(deletionTargets([["e", id], ["e", id], ["k", "1"]])).toEqual([id]);
    for (const bad of [[["a", `30078:${id}:bitlogin`]], [["e", id], ["a", `7375:${id}:`]], [["e", "short"]], [["p", id]], [], Array.from({ length: VR_DELETE_MOST + 1 }, (_, i) => ["e", i.toString(16).padStart(64, "0")])]) {
      expect(deletionTargets(bad as string[][]), JSON.stringify(bad).slice(0, 60)).toBeNull();
    }
  });

  it("takes only this person's own note, of a kind a world may post, posted through this world or its family", () => {
    expect(deletableInVr(note(), who)).toBe(true);
    expect(deletableInVr(note({ kind: 7, content: "+" }), who)).toBe(true);
    expect(deletableInVr(note({ tags: [[SITE_TAG, "https://w2.bitblocks.network"]] }), who)).toBe(true);
    // Posted elsewhere, or with no mark at all: BitLogin's own page's to delete.
    expect(deletableInVr(note({ tags: [[SITE_TAG, "https://elsewhere.example"]] }), who)).toBe(false);
    expect(deletableInVr(note({ tags: [] }), who)).toBe(false);
    expect(deletableInVr(note({ tags: [[SITE_TAG, "https://w2.bitblocks.network"]] }), { ...who, family: null })).toBe(false);
    // Another's note, and one whose signature doesn't hold.
    expect(deletableInVr(note({ by: new NostrSigner(generatePrivateKey()) }), who)).toBe(false);
    expect(deletableInVr({ ...note(), content: "changed" }, who)).toBe(false);
    // Never the wallet's records, the account's or Vault's, a profile, a relay list, or a list of BitLogin's: none is a
    // kind a world may post, whatever mark it carries.
    for (const kind of [0, 3, 5, 7374, 7375, 7376, 10002, 10019, 10050, 17375, 30078, 37312, 27305, 1059]) expect(deletableInVr(note({ kind }), who), String(kind)).toBe(false);
  });

  it("is built from what was checked: the ids, their kinds, this site's mark, and a reason in one line", () => {
    const a = note();
    const b = note({ kind: 7, content: "+" });
    const made = deletionTemplate([a, b], "  tidying\n\nup  ", SITE, 1_800_000_100.7);
    expect(made).toEqual({ kind: 5, created_at: 1_800_000_100, tags: [["e", a.id], ["e", b.id], ["k", "1"], ["k", "7"], [SITE_TAG, SITE]], content: "tidying up" });
    expect(deletionTemplate([a], { not: "words" }, SITE, 1).content).toBe("");
    expect(firstLine(a)).toBe('"Hello from a world"');
    expect(firstLine(b)).toBe("A reaction: +");
    expect(firstLine(note({ content: "x".repeat(200) }))).toHaveLength(83);
  });
});

describe("the notice on the phone for each, and the lists' own switch", () => {
  it("says what was changed and where, with the off line", () => {
    expect(vrNoticeText({ changed: "profile" }, SITE)).toBe("Your profile was changed in w1.bitblocks.network. To turn off BitLogin inside VR: https://bitlogin.network/sites/#vr-off");
    expect(vrNoticeText({ changed: "relays" }, SITE)).toMatch(/^Your relay list was changed in w1\.bitblocks\.network\. /u);
    expect(vrNoticeText({ deleted: 3 }, SITE)).toMatch(/^3 things you published were deleted in w1\.bitblocks\.network\. /u);
    expect(vrNoticeText({ deleted: 1 }, SITE)).toMatch(/^1 thing you published was deleted in /u);
  });
  it("says of a receipt shown, where that is on at all, which world saw what", () => {
    expect(vrNoticeText({ shown: "A  lamp" }, SITE)).toBe("w1.bitblocks.network was shown your receipt for A lamp, which you bought elsewhere. To turn off BitLogin inside VR: https://bitlogin.network/sites/#vr-off");
    // On since 2026-12-04 (the owner: what you bought goes with you, shown in VR as on a screen).
    expect(VR_SHOWS_BOUGHT_ELSEWHERE).toBe(true);
    expect(VR_SHOWN_ELSEWHERE_A_DAY).toBe(5);
  });
  it("draws a world owner's lists in VR, on the owner's yes to the one address they need", () => {
    expect(VR_LISTS).toBe(true);
  });
});
