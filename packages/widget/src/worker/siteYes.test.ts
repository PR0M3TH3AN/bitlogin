import { describe, expect, it } from "vitest";
import { generatePrivateKey } from "@bitlogin/core/crypto";
import { NostrSigner } from "@bitlogin/core/account";
import { mergeSiteYeses, openSiteYeses, readSiteYeses, siteAllowed, siteYesRecord } from "./siteYes.js";

const FORGE = "https://forge.bitblocks.network";
const key = () => new NostrSigner(generatePrivateKey());

describe("a yes kept with the account", () => {
  it("is read back by the same account and nobody else", () => {
    const me = key();
    const record = siteYesRecord(me, { [FORGE]: { on: true, at: 100 } }, 100);
    expect(record.content).not.toContain("forge");
    expect(openSiteYeses(me, [record], 200)).toEqual({ yeses: { [FORGE]: { on: true, at: 100 } }, at: 100, rest: {} });
    expect(openSiteYeses(key(), [record], 200)).toBe("none");
  });
  it("one that can't be opened is unread, never a no and never a yes", () => {
    const me = key();
    expect(openSiteYeses(me, [me.signEvent({ kind: 30078, created_at: 5, tags: [["d", "bitlogin-site-yes"]], content: "?" })], 200)).toBe("unread");
    expect(readSiteYeses({ v: 2, agents: {} })).toBeNull();
  });
  it("what a later BitLogin keeps beside it is read past, and written back as it was", () => {
    const me = key();
    const files = { [FORGE]: { on: true, at: 7 } };
    const theirs = me.signEvent({ kind: 30078, created_at: 5, tags: [["d", "bitlogin-site-yes"]], content: me.nip44Encrypt(me.getPublicKey(), JSON.stringify({ v: 1, files })) });
    const read = openSiteYeses(me, [theirs], 200);
    if (typeof read === "string") throw new Error(read);
    expect(read).toEqual({ yeses: {}, at: 5, rest: { files } });
    const written = siteYesRecord(me, { [FORGE]: { on: false, at: 9 } }, 9, read.rest);
    expect(openSiteYeses(me, [theirs, written], 200)).toEqual({ yeses: { [FORGE]: { on: false, at: 9 } }, at: 9, rest: { files } });
  });
  it("the newest word on a site stands, and a no wins at the same second", () => {
    const yes = { [FORGE]: { on: true, at: 10 } };
    const no = { [FORGE]: { on: false, at: 10 } };
    expect(mergeSiteYeses(yes, no)).toEqual(no);
    expect(mergeSiteYeses(no, yes)).toEqual(no);
    expect(mergeSiteYeses(no, { [FORGE]: { on: true, at: 11 } })[FORGE]!.on).toBe(true);
  });
  it("holds for the exact address alone, only one BitLogin knows for this, and not past a take-back", () => {
    const at = { on: true, at: 100 };
    expect(siteAllowed({ [FORGE]: at }, FORGE)).toBe(true);
    expect(siteAllowed({ [FORGE]: at }, FORGE, 100)).toBe(false);
    expect(siteAllowed({ [FORGE]: at }, "https://portal.bitblocks.network")).toBe(false);
    expect(siteAllowed({ "https://evil.example": at }, "https://evil.example")).toBe(false);
    expect(siteAllowed({}, FORGE)).toBe(false);
  });
});
