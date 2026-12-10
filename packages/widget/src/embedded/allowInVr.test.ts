import { afterEach, describe, expect, it, vi } from "vitest";
import { ALLOW_IN_VR_FAMILIES, allowsInVr, KNOWN_FAMILIES } from "./family.js";
import { MONEY_KINDS, touchesMoney } from "./permissions.js";
import { PROTOCOL_VERSION, readSignerRequest, SIGNER_PROTOCOL } from "./policy.js";
import { CONFIRM_LIMITS, createConfirmGate } from "./vrWay.js";
import { VR_OFF_LINE, VR_TAKE_BACK_LINE, vrNoticeText } from "./vrNotice.js";

/** Allow in VR (docs/vr-way.md): the words, the families it is for, its card's gate and the phone's note. */
const request = (fields: Record<string, unknown>) => readSignerRequest({ nswp: SIGNER_PROTOCOL, v: PROTOCOL_VERSION, id: "al7", ...fields });

describe("the families whose worlds may be told allowInVr", () => {
  it("are the owner's two, and no other", () => {
    expect(ALLOW_IN_VR_FAMILIES).toEqual(["bitblocks.network", "bitportal.network"]);
    expect(allowsInVr("https://*.bitblocks.network")).toBe(true);
    expect(allowsInVr("https://*.bitportal.network")).toBe(true);
  });

  it("never a stranger's family, an exact site, or anything that isn't a family", () => {
    for (const no of ["https://*.example.com", "https://portal.bitblocks.network", "https://*.bitblocks.network.example.com", "*.bitblocks.network", "", null, undefined, 7]) expect(allowsInVr(no)).toBe(false);
  });

  it("is its own list: knowing a family for one Allow is not leave for its page to answer the Allow", () => {
    for (const family of ALLOW_IN_VR_FAMILIES) expect(KNOWN_FAMILIES).toContain(family);
  });
});

describe("the words", () => {
  it("reads allow, and a press with its answer and the account's number only", () => {
    expect(request({ t: "allow" })).toEqual({ t: "allow", id: "al7" });
    expect(request({ t: "confirmed", confirm: "ab".repeat(12), yes: true, answer: "allow", account: 1 })).toEqual({ t: "confirmed", id: "al7", confirm: "ab".repeat(12), yes: true, answer: "allow", account: 1 });
    expect(request({ t: "confirmed", confirm: "ab".repeat(12), yes: false, answer: "no" })).toEqual({ t: "confirmed", id: "al7", confirm: "ab".repeat(12), yes: false, answer: "no" });
  });

  it("drops an answer or an account that isn't one offered: text, a fraction, out of range", () => {
    for (const [answer, account] of [["yes please", "1"], ["ALLOW", 1.5], [{ t: "allow" }, 0], [undefined, 100], [undefined, -1]]) {
      const read = request({ t: "confirmed", confirm: "ab".repeat(12), yes: true, answer, account });
      expect(read).toEqual({ t: "confirmed", id: "al7", confirm: "ab".repeat(12), yes: true });
    }
  });
});

describe("the card's gate", () => {
  afterEach(() => vi.useRealTimers());

  it("knows its own open cards, forgets one taken down, and still answers once, after the guard", () => {
    const gate = createConfirmGate<string>();
    const a = gate.issue("a", 0);
    const b = gate.issue("b", 0);
    expect([gate.has(a), gate.has(b), gate.has("cd".repeat(12)), gate.has(7)]).toEqual([true, true, false, false]);
    gate.forget(a);
    expect(gate.has(a)).toBe(false);
    expect(gate.answer(a, true, CONFIRM_LIMITS.guardMs)).toBeNull();
    // Too soon: not taken, and still open.
    expect(gate.answer(b, true, CONFIRM_LIMITS.guardMs - 1)).toBeNull();
    expect(gate.has(b)).toBe(true);
    expect(gate.answer(b, true, CONFIRM_LIMITS.guardMs)).toBe("b");
    expect(gate.has(b)).toBe(false);
    expect(gate.answer(b, true, CONFIRM_LIMITS.guardMs)).toBeNull();
  });
});

describe("the phone's note", () => {
  it("says what was allowed, where and as whom, in the window's words, with the take-back and the off line", () => {
    const text = vrNoticeText({ allowed: ["follows", "messages"], as: "Ada" }, "https://w3.bitblocks.network");
    expect(text).toBe(`You allowed w3.bitblocks.network in VR, as Ada, to change who you follow and send and read your private messages. ${VR_TAKE_BACK_LINE} ${VR_OFF_LINE}`);
  });

  it("names nobody where there is no name, and drops anything it has no words for", () => {
    expect(vrNoticeText({ allowed: ["items", "wallet"], as: " " }, "https://w3.bitblocks.network")).toBe(`You allowed w3.bitblocks.network in VR to put things it offers in your bag. ${VR_TAKE_BACK_LINE} ${VR_OFF_LINE}`);
  });
});

describe("an application's set on the card", () => {
  const set = (sign: number[], read: number[] = []) => ({ sign, appData: [], proofs: [], read, peers: [] });

  it("is never one that touches money, signed or read", () => {
    for (const kind of [1573, 7375, 7376, 9321, 9734, 9735, 10019, 17375, 23194, 37375]) {
      expect(MONEY_KINDS, String(kind)).toContain(kind);
      expect(touchesMoney(set([1, kind])), String(kind)).toBe(true);
    }
    expect(touchesMoney(set([1], [7375]))).toBe(true);
    expect(touchesMoney(set([1, 7, 30078], [4]))).toBe(false);
  });

  it("tells the phone which application, where and as whom", () => {
    expect(vrNoticeText({ app: "BitPortal", as: "Ada" }, "https://portal.bitblocks.network")).toBe(`You allowed BitPortal at portal.bitblocks.network in VR, as Ada, to act as you, as it asked. ${VR_TAKE_BACK_LINE} ${VR_OFF_LINE}`);
    expect(vrNoticeText({ app: "", as: "" }, "https://w9.bitblocks.network")).toBe(`You allowed w9.bitblocks.network in VR to act as you, as it asked. ${VR_TAKE_BACK_LINE} ${VR_OFF_LINE}`);
  });
});
