import { describe, expect, it } from "vitest";
import { asksOf, BEGIN_WITHIN_MS, firstOf, heldUpWords, holdsUp, mayBegin, putAwayOn, payBy, unclear, waitsOn, type Standing } from "./openAsk.js";
import { handoffMessage, PROTOCOL_VERSION, readHandoffMessage, readSignerRequest, SIGNER_PROTOCOL } from "./policy.js";

const signerRequest = (m: object) => ({ nswp: SIGNER_PROTOCOL, v: PROTOCOL_VERSION, ...m });
const open = { closed: false };
const asked = (more: Partial<Standing> = {}): Standing => ({ what: "tip", at: 0, shownIn: open, ...more });

describe("one question of a page at a time", () => {
  it("a payment or a note in an open window holds up the next; nothing else does", () => {
    for (const what of ["pay", "tip", "buy", "sign", "post"] as const) expect(holdsUp(asked({ what })), what).toBe(true);
    for (const what of ["wallet", "follow", "look", "item", "save", "pick", "guests"] as Standing["what"][]) expect(holdsUp(asked({ what })), what).toBe(false);
    expect(holdsUp(null)).toBe(false);
  });
  it("one nobody was shown, or whose window was closed, holds nothing up", () => {
    expect(holdsUp(asked({ shownIn: null }))).toBe(false);
    expect(holdsUp(asked({ shownIn: { closed: true } }))).toBe(false);
    expect(holdsUp(asked({ shownIn: { closed: true }, begun: true }))).toBe(false);
  });
  it("a payment begins only from the window it was shown in, and while the page still waits", () => {
    expect(mayBegin(asked(), open, BEGIN_WITHIN_MS)).toBe(true);
    expect(mayBegin(asked(), open, BEGIN_WITHIN_MS + 1)).toBe(false);
    expect(mayBegin(asked(), { closed: false }, 0)).toBe(false);
    expect(mayBegin(null, open, 0)).toBe(false);
  });
  it("its window is told until when a payment may begin, and only for a payment", () => {
    for (const what of ["pay", "tip", "buy"] as const) {
      const q = asked({ what, at: 5000 });
      expect(payBy(q)).toBe(5000 + BEGIN_WITHIN_MS);
      expect([mayBegin(q, open, payBy(q)!), mayBegin(q, open, payBy(q)! + 1)]).toEqual([true, false]);
    }
    expect([payBy(asked({ what: "sign" })), payBy(null)]).toEqual([null, null]);
  });
  it("the frame's word of it is a whole number beside its question, or it isn't there", () => {
    const frame = (more: object) => readHandoffMessage(handoffMessage({ t: "frame", nonce: "a".repeat(32), world: "https://world.example", recipient: "b".repeat(64), begins: true, ...more } as never)) as { ask?: unknown; payBy?: number } | null;
    const ask = { what: "tip", sats: 5 };
    const pubkey = "c".repeat(64);
    expect(frame({ ask, pubkey, payBy: 7000 })).toMatchObject({ ask, payBy: 7000 });
    for (const payBy of ["7000", 1.5, -1, Infinity, undefined]) expect(frame({ ask, pubkey, payBy })).not.toHaveProperty("payBy");
    expect(frame({ payBy: 7000 })).not.toHaveProperty("payBy");
  });
  it("once pressed it is waited for, as long as its window is there", () => {
    expect(waitsOn(asked())).toBe(false);
    expect(waitsOn(asked({ begun: true }))).toBe(true);
    expect(waitsOn(asked({ begun: true, shownIn: { closed: true } }))).toBe(false);
  });
  it("put away, it holds the next one up only while money is on its way, and says that", () => {
    expect(heldUpWords("shown")).toBe("Finish what's open in BitLogin first.");
    expect(heldUpWords("paying")).toBe("A payment is still on its way. Try again in a moment.");
    expect(heldUpWords("gone")).toBeNull();
    expect(heldUpWords(null)).toBeNull();
  });
  it("pressed, one that is slow to answer is asked again before it counts as gone; before the press it is asked once", async () => {
    const answers = (after: number) => {
      let asked = 0;
      return { ask: async () => (++asked > after ? ("paying" as const) : null), asked: () => asked };
    };
    expect(asksOf(null)).toBe(1);
    expect(asksOf(asked())).toBe(1);
    const slow = answers(3);
    expect(await firstOf(() => asksOf(asked({ begun: true })), slow.ask)).toBe("paying");
    const gone = answers(Infinity);
    expect(await firstOf(() => asksOf(asked({ begun: true })), gone.ask)).toBeNull();
    expect(gone.asked()).toBe(4);
    const quick = answers(0);
    await firstOf(() => 4, quick.ask);
    expect(quick.asked()).toBe(1);
  });
  it("pressed while the first try gets no answer, it is asked four times all the same", async () => {
    const q = asked();
    let tries = 0;
    const silent = async () => {
      if (++tries === 1) q.begun = true;
      return null;
    };
    expect(await firstOf(() => asksOf(q), silent)).toBeNull();
    expect(tries).toBe(4);
  });
  it("is asked and answered between BitLogin's window and its signer, for one site", () => {
    const begin = { t: "begin" as const, nonce: "abc123", world: "https://w.example" };
    expect(readHandoffMessage(handoffMessage(begin))).toEqual(begin);
    expect(readHandoffMessage({ ...handoffMessage(begin), world: "not a site" })).toBeNull();
    const begun = { t: "begun" as const, nonce: "abc123", ok: false };
    expect(readHandoffMessage(handoffMessage(begun))).toEqual(begun);
    expect(readHandoffMessage({ ...handoffMessage(begun), ok: "yes" })).toBeNull();
    expect(readHandoffMessage(handoffMessage({ t: "there", nonce: "abc123" }))).toEqual({ t: "there", nonce: "abc123" });
    expect(readHandoffMessage(handoffMessage({ t: "there", nonce: "abc123", how: "gone" }))).toEqual({ t: "there", nonce: "abc123", how: "gone" });
    expect(readSignerRequest(signerRequest({ t: "standing", id: "a1" }))).toEqual({ t: "standing", id: "a1" });
  });
  it("put away by the page's own \"not now\": as the window says, and never a no it can't be sure of", () => {
    // Nothing of this page's stands.
    expect(putAwayOn(null, null)).toEqual({ how: "none", drop: null });
    // Pay was just pressed there, whether or not its signer has heard so yet: it stays.
    expect(putAwayOn(asked(), "paying")).toEqual({ how: "paying", drop: null });
    for (const how of ["shown", "gone", null] as const) expect(putAwayOn(asked({ begun: true }), how)).toEqual({ how: "paying", drop: null });
    // Never shown, or closed already: nothing can have been pressed.
    expect(putAwayOn(asked({ shownIn: null }), null)).toEqual({ how: "closed", drop: "no" });
    expect(putAwayOn(asked({ ownWindow: true, seenOpen: true, shownIn: { closed: true } }), null)).toEqual({ how: "closed", drop: "no" });
    // One that never read as open says nothing of the person.
    expect(putAwayOn(asked({ ownWindow: true, shownIn: { closed: true } }), null)).toEqual({ how: "closed", drop: "unclear" });
    // Shown, and no word from it: over, and not told as a no.
    expect(putAwayOn(asked({ shownIn: { closed: false } }), null)).toEqual({ how: "closed", drop: "unclear" });
    // However late that window wakes, nothing is paid for a question that is over.
    expect(mayBegin(null, {}, Date.now())).toBe(false);
  });
  it("is asked by the page, passed on to the window, and answered, in these words only", () => {
    expect(readSignerRequest(signerRequest({ t: "notNow", id: "a1" }))).toEqual({ t: "notNow", id: "a1" });
    expect(readHandoffMessage(handoffMessage({ t: "there", nonce: "abc123", away: true }))).toEqual({ t: "there", nonce: "abc123", away: true });
    expect(readHandoffMessage({ ...handoffMessage({ t: "there", nonce: "abc123" }), away: "yes" })).toEqual({ t: "there", nonce: "abc123" });
  });
  it("a no is told apart from an answer that isn't known, and is never said beside a payment", () => {
    const no = { t: "answer" as const, nonce: "abc123", world: "https://w.example", declined: true as const };
    expect(readHandoffMessage(handoffMessage(no))).toEqual(no);
    expect(readHandoffMessage({ ...handoffMessage(no), tipped: { sats: 5 } })).toBeNull();
    expect(unclear("tip").words).toContain("Check your wallet");
    expect(unclear("post")).toEqual({ why: "unclear" });
  });
});
