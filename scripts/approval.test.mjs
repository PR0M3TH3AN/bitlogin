import { describe, expect, it } from "vitest";
import { permissionSummary } from "../packages/demo/public/assets/approval.js";

describe("approval summaries", () => {
  it("keeps unknown kinds, proof targets and the scope of each data grant", () => {
    const words = [
      "prove who you are to example.test, api.example.test",
      "sign kinds BitLogin has no words for: 12345",
      "save its own data (first/)",
      "read its own saved data (other/)"
    ];
    expect(permissionSummary(words)).toBe(
      "Prove who you are to example.test, api.example.test. Sign kinds BitLogin has no words for: 12345. " +
      "Save its own data (first/). Read its own saved data (other/)."
    );
    expect(permissionSummary(["read its own saved data (mine/)", "save its own data (mine/)"])).toBe("Read and save its own data (mine/).");
  });

  it("combines only the permissions actually requested, without changing the full list", () => {
    const read = "read your private messages";
    const change = "change where private messages reach you";
    const lines = Object.freeze([change, "sign in to relays as you", read]);
    expect(permissionSummary(lines)).toBe("Read and reroute your private messages. Sign in to relays as you.");
    expect(permissionSummary([read])).toBe("Read your private messages.");
    expect(permissionSummary([change])).toBe("Change where private messages reach you.");
    expect(permissionSummary(["send private messages"])).toBe("Send private messages.");
    expect(permissionSummary([])).toBe("");
  });
});
