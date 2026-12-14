import { describe, expect, it } from "vitest";
import { worldSetNow } from "./worldSet.js";
import { readPermissions } from "./permissions.js";

const WORLD = "https://w1.bitblocks.network";
const SET = readPermissions({ sign: [1, 7] })!;

describe("the set a headset's offer carries (docs/pair-a-headset.md P1, 2026-12-11)", () => {
  it("is the application's, said by any of the world's signers: the world signer beside it says none", () => {
    const worldSigner = { world: WORLD, family: true as const, guest: true as const };
    const client = { world: WORLD, wants: SET };
    expect(worldSetNow(WORLD, [worldSigner, client])).toEqual({ t: "set", set: SET });
    expect(worldSetNow(WORLD, [client, worldSigner])).toEqual({ t: "set", set: SET });
    // Another site's signer is not this world's.
    expect(worldSetNow(WORLD, [worldSigner, { world: "https://other.example", wants: SET }])).toEqual({ t: "none" });
  });

  it("waits for nothing where the page's only signer is the kit's world signer, which has said what it is", () => {
    expect(worldSetNow(WORLD, [{ world: WORLD, family: true }])).toEqual({ t: "none" });
    expect(worldSetNow(WORLD, [{ world: WORLD, guest: true, family: true }])).toEqual({ t: "none" });
    expect(worldSetNow(WORLD, [{ world: WORLD, more: ["follows"] }])).toEqual({ t: "none" });
    expect(worldSetNow(WORLD, [{ world: WORLD, has: ["items"] }])).toEqual({ t: "none" });
    expect(worldSetNow(WORLD, [{ world: WORLD, turnedDown: true }])).toEqual({ t: "none" });
  });

  it("waits only while a signer has said nothing yet (a frame made anew), and stops at the first set said", () => {
    const anew = { world: WORLD };
    expect(worldSetNow(WORLD, [{ world: WORLD, family: true }, anew])).toEqual({ t: "wait" });
    expect(worldSetNow(WORLD, [anew])).toEqual({ t: "wait" });
    // A client that has taken up the site's guest, but whose world hasn't spoken to it yet, has still said nothing.
    expect(worldSetNow(WORLD, [{ world: WORLD, family: true, guest: true }, { world: WORLD, guest: true }])).toEqual({ t: "wait" });
    // Then it says its set: that is the answer at once.
    expect(worldSetNow(WORLD, [{ world: WORLD, family: true }, { world: WORLD, wants: SET }])).toEqual({ t: "set", set: SET });
    // Or it says it is a site with none: nothing more is waited for.
    expect(worldSetNow(WORLD, [{ world: WORLD, family: true }, { world: WORLD, more: ["messages"] }])).toEqual({ t: "none" });
  });

  it("waits while a frame of the page hasn't answered at all, as a signer just made may not have (2026-12-14)", () => {
    expect(worldSetNow(WORLD, [{ world: WORLD, family: true }], 1)).toEqual({ t: "wait" });
    // Every frame answered, and none has a set: nothing is coming.
    expect(worldSetNow(WORLD, [{ world: WORLD, family: true }], 0)).toEqual({ t: "none" });
    // A set said is the answer, whatever hasn't answered yet.
    expect(worldSetNow(WORLD, [{ world: WORLD, family: true }, { world: WORLD, wants: SET }], 2)).toEqual({ t: "set", set: SET });
  });

  it("carries no set this site may not hold", () => {
    // A kind BitLogin keeps for one named address, asked for by a world elsewhere.
    const reserved = readPermissions({ sign: [27300] })!;
    expect(reserved).toBeTruthy();
    expect(worldSetNow(WORLD, [{ world: WORLD, wants: reserved }])).toEqual({ t: "none" });
  });
});
