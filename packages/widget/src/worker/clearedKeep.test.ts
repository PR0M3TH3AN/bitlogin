/** What still passes after a sign-out by clearing: the keep of a roll, alone (2026-12-03, the owner: "Yes, save them first"). */
import { describe, expect, it } from "vitest";
import { CLEARED_KEEP_REFUSED, forCleared, keptPart, keptSats, mayKeep, notKeptWords } from "./clearedKeep.js";

const proof = (amount: number) => ({ id: "00ad268c4d1f5826", amount, secret: `s${amount}`, C: `02${"c".repeat(64)}` });
const keep = [{ mint: "https://mint.example", proofs: [proof(16), proof(4)] }];

describe("keptPart", () => {
  it("passes the keep alone: nothing on relays is deleted, no history is written", () => {
    const only = keptPart({ keep, destroy: ["a-record-on-relays"], history: { direction: "out", amount: 7 } });
    expect(only).toEqual({ keep, destroy: [] });
    expect("history" in only).toBe(false);
  });

  it("refuses a roll with nothing to keep: a deletion, a line of history, or nothing", () => {
    expect(() => keptPart({ keep: [], destroy: ["a-record-on-relays"] })).toThrow(CLEARED_KEEP_REFUSED);
    expect(() => keptPart({ keep: [], destroy: [], history: { direction: "in", amount: 5 } })).toThrow(CLEARED_KEEP_REFUSED);
    expect(() => keptPart({ keep: [{ mint: "https://mint.example", proofs: [] }], destroy: [] })).toThrow(CLEARED_KEEP_REFUSED);
    expect(() => keptPart(null)).toThrow(CLEARED_KEEP_REFUSED);
    expect(() => keptPart({ destroy: [] })).toThrow(CLEARED_KEEP_REFUSED);
  });

  it("says the amount where no relay took it, and never that it was saved", () => {
    expect(keptSats(keep)).toBe(20);
    const words = notKeptWords(20);
    expect(words).toContain("20 sats");
    expect(words).toContain("Restore from the mints");
    expect(words).not.toMatch(/saved/iu);
    expect(notKeptWords(1)).toContain("1 sat ");
  });
});

describe("whose sats are kept after a sign-out by clearing", () => {
  const [mine, other] = ["a".repeat(64), "b".repeat(64)];
  it("the account's own, also where another has signed in since", () => {
    expect(forCleared(mine, null, mine)).toBe(true);
    expect(forCleared(mine, null, undefined)).toBe(true);
    expect(forCleared(mine, other, mine)).toBe(true);
  });
  it("another account's never go to it, nor its own to another", () => {
    expect(() => forCleared(mine, null, other)).toThrow("Another account is signed in now");
    // The ordinary way, which names its account too and refuses a wrong one (ecashStore.ts, sameAccount).
    expect(forCleared(mine, other, other)).toBe(false);
    expect(forCleared(mine, other, undefined)).toBe(false);
    expect(forCleared(mine, mine, mine)).toBe(false);
  });
  it("a claim is answered for the account it is for", () => {
    // In hand; let go by clearing, within its time, with nobody and with another signed in; and neither.
    expect(mayKeep(mine, null, mine)).toBe("here");
    expect(mayKeep(null, mine, mine)).toBe("cleared");
    expect(mayKeep(other, mine, mine)).toBe("cleared");
    expect(mayKeep(other, null, mine)).toBe("other");
    expect(mayKeep(other, mine, "c".repeat(64))).toBe("other");
    expect(mayKeep(null, null, mine)).toBe("no");
    expect(mayKeep(mine, null, undefined)).toBe("here");
  });
});
