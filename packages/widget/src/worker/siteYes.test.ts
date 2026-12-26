import { describe, expect, it } from "vitest";
import { generatePrivateKey } from "@bitlogin/core/crypto";
import { NostrSigner } from "@bitlogin/core/account";
import { AGENTS_WORDS } from "../embedded/agents.js";
import { mergeSiteYeses, NO_YESES, openSiteYeses, readSiteYeses, lineRead, siteAllowed, siteYesRecord, type Yeses } from "./siteYes.js";

const FORGE = "https://forge.bitblocks.network";
const key = () => new NostrSigner(generatePrivateKey());

/** What was said of comments to agents, with nothing said of files, and the other way round. */
const agents = (agents: Yeses["agents"]): Yeses => ({ agents, files: {} });
const files = (files: Yeses["files"]): Yeses => ({ agents: {}, files });

// Since a folder of its own in the person's files is a yes of its own, the record holds two lists (docs/own-files.md).
describe("a yes kept with the account", () => {
  it("is read back by the same account and nobody else", () => {
    const me = key();
    const yeses = { agents: { [FORGE]: { on: true, at: 100 } }, files: { [FORGE]: { on: false, at: 90 } } };
    const record = siteYesRecord(me, yeses, 100);
    expect(record.content).not.toContain("forge");
    expect(openSiteYeses(me, [record], 200)).toEqual({ yeses, at: 100, rest: {} });
    expect(openSiteYeses(key(), [record], 200)).toBe("none");
  });
  it("one that can't be opened is unread, never a no and never a yes", () => {
    const me = key();
    expect(openSiteYeses(me, [me.signEvent({ kind: 30078, created_at: 5, tags: [["d", "bitlogin-site-yes"]], content: "?" })], 200)).toBe("unread");
    expect(readSiteYeses({ v: 2, agents: {} })).toBeNull();
    expect(readSiteYeses({ v: 1, agents: {}, files: [] })).toBeNull();
  });
  it("what a later BitLogin keeps beside it is read past, and written back as it was", () => {
    const me = key();
    const later = { [FORGE]: { on: true, at: 7 } };
    const theirs = me.signEvent({ kind: 30078, created_at: 5, tags: [["d", "bitlogin-site-yes"]], content: me.nip44Encrypt(me.getPublicKey(), JSON.stringify({ v: 1, later })) });
    const read = openSiteYeses(me, [theirs], 200);
    if (typeof read === "string") throw new Error(read);
    expect(read).toEqual({ yeses: { agents: {}, files: {} }, at: 5, rest: { later } });
    const written = siteYesRecord(me, agents({ [FORGE]: { on: false, at: 9 } }), 9, read.rest);
    expect(openSiteYeses(me, [theirs, written], 200)).toEqual({ yeses: agents({ [FORGE]: { on: false, at: 9 } }), at: 9, rest: { later } });
  });
  it("the newest word on a site stands, and a no wins at the same second, for each list by itself", () => {
    for (const list of [agents, files]) {
      const yes = list({ [FORGE]: { on: true, at: 10 } });
      const no = list({ [FORGE]: { on: false, at: 10 } });
      expect(mergeSiteYeses(yes, no)).toEqual(no);
      expect(mergeSiteYeses(no, yes)).toEqual(no);
      expect(mergeSiteYeses(no, list({ [FORGE]: { on: true, at: 11 } }))).toEqual(list({ [FORGE]: { on: true, at: 11 } }));
    }
    expect(mergeSiteYeses(agents({ [FORGE]: { on: true, at: 10 } }), files({ [FORGE]: { on: false, at: 99 } }))).toEqual({ agents: { [FORGE]: { on: true, at: 10 } }, files: { [FORGE]: { on: false, at: 99 } } });
  });
  it("to an earlier line it counts for what that one named alone, and the number of the line read is never lost to a copy without it", () => {
    const old = agents({ [FORGE]: { on: true, at: 100 } });
    const read = agents({ [FORGE]: { on: true, at: 100, words: AGENTS_WORDS.version } });
    const may = (yeses: Yeses) => [1, AGENTS_WORDS.version].map((words) => siteAllowed(yeses, "agents", FORGE, 0, words));
    expect([may(old), may(read)]).toEqual([[true, false], [true, true]]);
    for (const [a, b] of [[old, read], [read, old]] as const) expect(mergeSiteYeses(a, b)).toEqual(read);
    const no = agents({ [FORGE]: { on: false, at: 100 } });
    for (const [a, b] of [[no, read], [read, no]] as const) expect(mergeSiteYeses(a, b)).toEqual(no);
    const me = key();
    expect(openSiteYeses(me, [siteYesRecord(me, read, 100)], 200)).toMatchObject({ yeses: read });
    for (const words of ["2", 1.5, -3, null]) expect(readSiteYeses({ v: 1, agents: { [FORGE]: { on: true, at: 100, words } } })).toEqual(old);
    expect(may(agents({ [FORGE]: { on: false, at: 100, words: AGENTS_WORDS.version } }))).toEqual([false, false]);
    expect([lineRead("agents", AGENTS_WORDS.version), lineRead("agents", undefined), lineRead("agents", 99), lineRead("files", 2)]).toEqual([{ words: AGENTS_WORDS.version }, {}, {}, {}]);
  });
  it("holds for the exact address alone, only one BitLogin knows for this, and not past a take-back", () => {
    const at = { on: true, at: 100 };
    for (const [what, list] of [["agents", agents], ["files", files]] as const) {
      expect(siteAllowed(list({ [FORGE]: at }), what, FORGE)).toBe(true);
      expect(siteAllowed(list({ [FORGE]: at }), what, FORGE, 100)).toBe(false);
      expect(siteAllowed(list({ [FORGE]: at }), what, "https://portal.bitblocks.network")).toBe(false);
      expect(siteAllowed(list({ "https://evil.example": at }), what, "https://evil.example")).toBe(false);
      expect(siteAllowed(NO_YESES, what, FORGE)).toBe(false);
    }
  });
  it("one yes never stands for the other", () => {
    const at = { on: true, at: 100 };
    expect(siteAllowed(agents({ [FORGE]: at }), "files", FORGE)).toBe(false);
    expect(siteAllowed(files({ [FORGE]: at }), "agents", FORGE)).toBe(false);
  });
});
