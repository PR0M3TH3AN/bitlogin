import { describe, expect, it } from "vitest";
import { forgetRefusals, loadRefusals, noteRefusal, REFUSALS_FOR_MS, REFUSALS_KEPT } from "./refusals.js";

const store = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};

describe("refusals kept for the person (errors with context)", () => {
  it("keeps the newest first, one per site and reason, and only a day of them", () => {
    const s = store();
    noteRefusal({ site: "https://a.example", why: "Locked.", fix: "unlock" }, s, 1000);
    noteRefusal({ site: "https://b.example", why: "Over.", fix: "wait", until: 9000 }, s, 2000);
    noteRefusal({ site: "https://a.example", why: "Locked.", fix: "unlock" }, s, 3000);
    expect(loadRefusals(s, 3000)).toEqual([
      { site: "https://a.example", why: "Locked.", fix: "unlock", at: 3000 },
      { site: "https://b.example", why: "Over.", fix: "wait", until: 9000, at: 2000 },
    ]);
    expect(loadRefusals(s, 2000 + REFUSALS_FOR_MS)).toEqual([{ site: "https://a.example", why: "Locked.", fix: "unlock", at: 3000 }]);
    forgetRefusals(s);
    expect(loadRefusals(s, 3000)).toEqual([]);
  });
  it("keeps at most a bounded number, and reads nothing it didn't write", () => {
    const s = store();
    for (let i = 0; i < REFUSALS_KEPT + 5; i++) noteRefusal({ site: `https://s${i}.example`, why: "Locked.", fix: "unlock" }, s, 1000 + i);
    expect(loadRefusals(s, 2000)).toHaveLength(REFUSALS_KEPT);
    s.setItem("bitlogin:refused", JSON.stringify([{ site: "x", why: "y", fix: "run-this", at: 1 }, "junk"]));
    expect(loadRefusals(s, 2)).toEqual([]);
    s.setItem("bitlogin:refused", "{");
    expect(loadRefusals(s, 2)).toEqual([]);
  });
  it("never throws where nothing can be kept", () => {
    const broken = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); }, removeItem: () => { throw new Error("denied"); } };
    expect(() => noteRefusal({ site: "https://a.example", why: "Locked.", fix: "unlock" }, broken)).not.toThrow();
    expect(loadRefusals(broken)).toEqual([]);
    expect(() => forgetRefusals(broken)).not.toThrow();
  });
});
