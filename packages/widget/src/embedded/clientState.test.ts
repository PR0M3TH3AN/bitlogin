import { describe, expect, it } from "vitest";
import { heldForLess, howLong } from "./clientState.js";

describe("what the client says of a sign-in", () => {
  it("remembered: whether a reload finds them signed in, and nothing where that isn't known", () => {
    expect(howLong({ remembered: true })).toEqual({ remembered: true });
    expect(howLong({ remembered: false })).toEqual({ remembered: false });
    // Signed in with no Allow: nothing is kept for the site, and the next page knows them all the same.
    expect(howLong({ remembered: false, stays: true })).toEqual({ remembered: true });
    expect(howLong({ remembered: false, stays: false })).toEqual({});
    expect(howLong({})).toEqual({});
  });

  it("needsMore: only of someone who allowed less, never of a guest", () => {
    expect(heldForLess(true, false, {})).toEqual({ needsMore: true });
    expect(heldForLess(true, false, { guest: true })).toEqual({});
    expect(heldForLess(true, true, {})).toEqual({});
    expect(heldForLess(false, false, {})).toEqual({});
  });
});
