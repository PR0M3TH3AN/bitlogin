import { describe, expect, it } from "vitest";
import { generatePrivateKey, getPublicKeyHex } from "@bitlogin/core/crypto";
import { addAllowed, ALLOWED_KEY, ALLOWED_LIMITS, describeAllowed, loadAllowed, readAllowed, recordAllowed, removeAllowed, standingFor, type AllowedSite } from "./allowed.js";
import { SIGN_LIMITS } from "./policy.js";
import { openAppHandoff, sealHandoff } from "../worker/handoff.js";

const pubkey = "a".repeat(64);
const entry = (site: string, at: number, more: Partial<AllowedSite> = {}): AllowedSite => ({ site, pubkey, at, until: at + 3600, remembered: false, ...more });

describe("the sign-in address's record of sites allowed (§SW18)", () => {
  it("reads back only what is an entry, newest first", () => {
    const raw = JSON.stringify([
      entry("https://a.example", 100),
      entry("https://b.example", 300, { remembered: true, wants: { name: "B", sign: [1] } as never }),
      { ...entry("https://c.example/path", 200) },
      { ...entry("javascript:alert(1)", 200) },
      { ...entry("https://d.example", 200), pubkey: "nope" },
      { ...entry("https://e.example", 200), until: 100 },
      { ...entry("https://f.example", 200), wants: { sign: ["x"] } },
      "junk",
      null
    ]);
    const list = readAllowed(raw, 400);
    // A set that no longer reads as one is not dropped without a word: the site is listed, as ended by BitLogin.
    expect(list.map((e) => e.site)).toEqual(["https://b.example", "https://f.example", "https://a.example"]);
    expect(list[0]).toMatchObject({ remembered: true, wants: { name: "B", sign: [1] } });
    expect(list[1]).toMatchObject({ refused: true });
    expect(list[1]!.wants).toBeUndefined();
    expect(readAllowed("not json", 0)).toEqual([]);
    expect(readAllowed(JSON.stringify({ site: "https://a.example" }), 0)).toEqual([]);
    expect(readAllowed(null, 0)).toEqual([]);
  });

  it("lists a site allowed any name, or one of BitLogin's, as ended by BitLogin, with the names it had", () => {
    const raw = JSON.stringify([
      entry("https://any.example", 300, { remembered: true, wants: { sign: [30078], appData: ["*"], read: [30078] } as never }),
      entry("https://drive.example", 300, { remembered: true, wants: { sign: [30078], appData: ["bitlogin-drive:"] } as never }),
      entry("https://ok.example", 300, { remembered: true, wants: { sign: [30078], appData: ["okapp:notes:"] } as never })
    ]);
    const [any, drive, ok] = readAllowed(raw, 400);
    expect(any).toMatchObject({ site: "https://any.example", refused: true, hadNames: ["*"] });
    expect(drive).toMatchObject({ site: "https://drive.example", refused: true, hadNames: ["bitlogin-drive:"] });
    expect(describeAllowed(any!, 400)).toMatchObject({ ended: true });
    expect(describeAllowed(any!, 400).lasts).toContain("Ended by BitLogin");
    expect(ok!.refused).toBeUndefined();
    expect(describeAllowed(ok!, 400).ended).toBe(false);
  });

  it("drops an entry thirty days after it ended, and keeps no more than its limit", () => {
    const raw = JSON.stringify([entry("https://a.example", 100)]);
    expect(readAllowed(raw, 3700 + ALLOWED_LIMITS.keepEndedSec - 1)).toHaveLength(1);
    expect(readAllowed(raw, 3700 + ALLOWED_LIMITS.keepEndedSec)).toHaveLength(0);
    const many = Array.from({ length: ALLOWED_LIMITS.entries + 50 }, (_, i) => entry(`https://s${i}.example`, i + 1));
    expect(readAllowed(JSON.stringify(many), 10)).toHaveLength(ALLOWED_LIMITS.entries);
  });

  it("replaces a site allowed again as the same account, and keeps another account's apart", () => {
    let list = addAllowed([], entry("https://a.example", 100));
    list = addAllowed(list, entry("https://a.example", 200, { remembered: true }));
    list = addAllowed(list, { ...entry("https://a.example", 300), pubkey: "b".repeat(64) });
    expect(list.map((e) => [e.pubkey[0], e.at, e.remembered])).toEqual([["b", 300, false], ["a", 200, true]]);
    expect(addAllowed(list, { ...entry("ftp://a.example", 1) })).toHaveLength(2);
    expect(removeAllowed(list, "https://a.example", pubkey).map((e) => e.pubkey[0])).toEqual(["b"]);
  });

  it("says what an entry is", () => {
    expect(describeAllowed(entry("https://bitvid.network", 100, { remembered: true }), 200)).toMatchObject({ known: "Bitvid", ended: false });
    expect(describeAllowed(entry("https://pulse.bitblocks.network", 100, { remembered: true }), 200).known).toBe("BitPulse");
    expect(describeAllowed(entry("https://a.example", 100), 200).lasts).toContain("one visit");
    expect(describeAllowed(entry("https://a.example", 100), 9999)).toMatchObject({ known: null, ended: true, lasts: "Ended." });
  });

  it("says a remembered site has no end, and gives no date it ends by (2026-12-04)", () => {
    const open: AllowedSite = { site: "https://a.example", pubkey: "a".repeat(64), at: 100, until: SIGN_LIMITS.openUntil, remembered: true };
    expect(describeAllowed(open, 10 ** 9)).toMatchObject({ ended: false, ends: null });
    expect(describeAllowed(open, 10 ** 9).lasts).toContain("until you take it back here");
    // One that keeps an end (private messages, a headset's own key, one visit) still says it.
    const dated: AllowedSite = { ...open, until: 100 + 7 * 24 * 3600 };
    expect(describeAllowed(dated, 200).ends).toBe(100 + 7 * 24 * 3600);
  });

  it("is kept in the storage it is given, and never fails for want of one", () => {
    const kept = new Map<string, string>();
    const storage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) };
    expect(recordAllowed(entry("https://a.example", 100), storage)).toBe(true);
    expect(recordAllowed(entry("https://b.example", 200), storage)).toBe(true);
    expect(JSON.parse(kept.get(ALLOWED_KEY)!)).toHaveLength(2);
    expect(loadAllowed(300, storage).map((e) => e.site)).toEqual(["https://b.example", "https://a.example"]);
    expect(recordAllowed(entry("https://a.example", 100), null)).toBe(false);
    const broken = { getItem: () => { throw new Error("no storage"); }, setItem: () => { throw new Error("no storage"); } };
    expect(loadAllowed(1, broken)).toEqual([]);
    expect(recordAllowed(entry("https://a.example", 100), broken)).toBe(false);
  });
});

describe("remembering a site (§SW11): decided in the worker that seals the hand-off", () => {
  const everyday = generatePrivateKey();
  const recipient = generatePrivateKey();
  const to = getPublicKeyHex(recipient);
  const open = (also: { site?: unknown; remember?: unknown }) => openAppHandoff(sealHandoff(everyday, to, generatePrivateKey(), undefined, also), recipient).remember;

  it("remembers a site only where the tick was left on, known to BitLogin or not", () => {
    expect(open({ site: "https://world.example", remember: true })).toBe(true);
    expect(open({ site: "https://bitvid.network", remember: true })).toBe(true);
    expect(open({ site: "https://world.example" })).toBe(false);
    expect(open({ site: "https://bitvid.network" })).toBe(false);
    expect(open({ site: "https://bitvid.network", remember: false })).toBe(false);
    // Only a real tick counts, and a hand-off that names no site is never remembered.
    expect(open({ site: "https://world.example", remember: "yes" })).toBe(false);
    expect(open({ remember: true })).toBe(false);
  });

  it("remembers nothing while the lock is on, whatever is ticked", () => {
    const locked = (site: string) => openAppHandoff(sealHandoff(everyday, to, generatePrivateKey(), undefined, { site, remember: true, visitOnly: true }), recipient).remember;
    expect(locked("https://world.example")).toBe(false);
    expect(locked("https://bitvid.network")).toBe(false);
  });

  it("holds a world to three notes a minute and twenty an hour, ten passes and 120, and a visit to twelve hours", () => {
    const { burst, hourly, passBurst, passHourly, visitSec, openUntil, messagesSec, grantSec, unknownGrantSec } = SIGN_LIMITS;
    expect({ burst, hourly, passBurst, passHourly, visitSec, openUntil, messagesSec, grantSec, unknownGrantSec }).toEqual({ burst: 3, hourly: 20, passBurst: 10, passHourly: 120, visitSec: 12 * 3600, openUntil: 253402300799, messagesSec: 7 * 24 * 3600, grantSec: 30 * 24 * 3600, unknownGrantSec: 7 * 24 * 3600 });
  });
});

describe("what a site is handed again with one press, where its browser didn't keep it (2026-12-23)", () => {
  const SITE = "https://portal.bitblocks.network";
  const FAMILY = "https://*.bitblocks.network";
  const set = { name: "Portal", sign: [1, 7, 30078], read: [30078], appData: ["portal:notes:"], proofs: [], peers: [] };
  const kept = (site: string, at: number, more: Partial<AllowedSite> = {}): AllowedSite => ({ site, pubkey, at, until: SIGN_LIMITS.openUntil, remembered: true, ...more });
  const ask = (more: object = {}) => ({ site: SITE, pubkey, wants: set, family: FAMILY, familyAsked: true, ...more }) as Parameters<typeof standingFor>[1];

  it("is what was allowed: the application's own set, and its family where that was allowed and is asked for", () => {
    expect(standingFor([kept(SITE, 500, { wants: set })], ask())).toEqual({ at: 500, family: false });
    // The earliest of the two dates, so that a take-back since then ends it.
    expect(standingFor([kept(SITE, 500, { wants: set }), kept(FAMILY, 300)], ask())).toEqual({ at: 300, family: true });
    expect(standingFor([kept(SITE, 500, { wants: set }), kept(FAMILY, 300)], ask({ familyAsked: false }))).toEqual({ at: 500, family: false });
    expect(standingFor([kept(FAMILY, 300)], ask({ wants: null }))).toEqual({ at: 300, family: true });
    expect(standingFor([kept(SITE, 500)], ask({ wants: null }))).toEqual({ at: 500, family: false });
    // Less than was allowed is within it.
    expect(standingFor([kept(SITE, 500, { wants: set })], ask({ wants: { ...set, sign: [1] } }))).toEqual({ at: 500, family: false });
  });

  it("is nothing where the person would be given away for more, elsewhere, or as somebody else", () => {
    const list = [kept(SITE, 500, { wants: set }), kept(FAMILY, 300)];
    for (const more of [{ sign: [1, 7, 30078, 3] }, { read: [30078, 4] }, { appData: ["portal:notes:", "portal:other:"] }, { proofs: ["https://a.example"] }, { peers: ["b".repeat(64)] }])
      expect(standingFor(list, ask({ wants: { ...set, ...more } })), JSON.stringify(more)).toBeNull();
    expect(standingFor(list, ask({ pubkey: "b".repeat(64) }))).toBeNull();
    // Another address of the family has what the family has, and never this one's set.
    expect(standingFor(list, ask({ site: "https://pulse.bitblocks.network" }))).toBeNull();
    expect(standingFor([kept(FAMILY, 300)], ask())).toBeNull();
    // An application's entry is not a yes to being signed in as a plain site.
    expect(standingFor([kept(SITE, 500, { wants: set })], ask({ wants: null }))).toBeNull();
  });

  it("is nothing for an address that only looks alike", () => {
    const list = [kept(SITE, 500, { wants: set }), kept(FAMILY, 300)];
    for (const site of ["http://portal.bitblocks.network", "https://portal.bitblocks.network:8443", "https://portal.bitblocks.network.example", "https://portal-bitblocks.network", "https://porta1.bitblocks.network", "https://www.portal.bitblocks.network"]) {
      expect(standingFor(list, ask({ site })), site).toBeNull();
      // As a plain site, only a real address of the family has the family's.
      if (!site.endsWith(".bitblocks.network") || !site.startsWith("https:")) expect(standingFor(list, ask({ site, wants: null })), site).toBeNull();
    }
  });

  it("is nothing where two accounts were allowed there: the person says which", () => {
    const other = "b".repeat(64);
    expect(standingFor([kept(SITE, 500, { wants: set }), kept(SITE, 600, { wants: set, pubkey: other })], ask())).toBeNull();
    expect(standingFor([kept(SITE, 500, { wants: set }), kept(FAMILY, 600, { pubkey: other })], ask())).toBeNull();
    // Another account elsewhere, or for a visit long over, is no question here.
    expect(standingFor([kept(SITE, 500, { wants: set }), kept("https://other.example", 600, { pubkey: other }), kept(SITE, 100, { pubkey: other, remembered: false, until: 200 })], ask())).toEqual({ at: 500, family: false });
  });

  it("is nothing for a visit, an entry with an end, one BitLogin ended, or a paired headset's", () => {
    for (const more of [{ remembered: false }, { until: 10_000 }, { refused: true as const }, { device: "c".repeat(32) }])
      expect(standingFor([kept(SITE, 500, { wants: set, ...more })], ask()), JSON.stringify(more)).toBeNull();
    expect(standingFor([], ask())).toBeNull();
  });

  it("hands it over with the date it was allowed on", () => {
    const [key, frame, once] = [generatePrivateKey(), generatePrivateKey(), generatePrivateKey()];
    const sealed = sealHandoff(key, getPublicKeyHex(frame), once, { site: SITE, permissions: set }, { site: SITE, remember: true, at: 500 });
    expect(openAppHandoff(sealed, frame).at).toBe(500);
  });
});
