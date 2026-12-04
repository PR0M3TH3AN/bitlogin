/** A look signed once (docs/look-signed-once.md): what a world may pass, the note BitLogin builds, and the words. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildLookNote, isLookNote, isOneEmoji, LOOK_LISTS, LOOK_PARTS, lookLines, partAllowed, readLookAsk, readLookModel, readLookNote, type LookPart } from "./look.js";

// NSWP's vectors/looks.json at NSWP main 04788a12, copied whole on 2026-12-04.
const vectors = JSON.parse(readFileSync(new URL("./looks.vectors.json", import.meta.url), "utf8")) as {
  generated: { look: Record<string, string> }[];
  avatarEvents: { event: { kind: number; created_at: number; tags: string[][] } }[];
  models: { name: string; note: { tags: string[][] }; expect: unknown }[];
  heightLimits: { least: number; most: number };
  eyes: string[];
  chests: string[];
};

describe("the parts a world may pass, pinned against NSWP's vectors", () => {
  it("knows every value NSWP's looks use, and the eye's and chest's lists exactly", () => {
    expect(LOOK_LISTS.eye).toEqual(vectors.eyes);
    expect(LOOK_LISTS.chest).toEqual(vectors.chests);
    for (const { look } of vectors.generated) for (const part of LOOK_PARTS) expect(partAllowed(part, look[part]), `${part}=${look[part]}`).toBe(true);
    for (const { event } of vectors.avatarEvents) for (const tag of event.tags.filter((t) => t[0] === "simple")) expect(partAllowed(tag[1] as LookPart, tag[2]), tag.join(" ")).toBe(true);
  });

  it("writes a note exactly as NSWP's vectors have it: the same tags, in NSWP-05's order, with alt", () => {
    for (const { event } of vectors.avatarEvents) {
      const read = readLookNote(event)!;
      expect(buildLookNote(read.parts, read.model, event.created_at).tags).toEqual(event.tags);
      expect(isLookNote({ ...event, content: "" })).toBe(true);
    }
  });

  it("reads a model by NSWP-05's rules, and is stricter only where a world is asking", () => {
    const model = (tags: string[][]) => {
      const m = tags.find((t) => t[0] === "model");
      const h = tags.find((t) => t[0] === "height");
      const t = tags.find((t) => t[0] === "thumb");
      return m ? readLookModel({ url: m[1], format: m[2], sha256: m[3], ...(h ? { height: Number(h[1]) } : {}), ...(t ? { thumb: { url: t[1], sha256: t[2] } } : {}) }, true) : null;
    };
    for (const v of vectors.models) {
      // NSWP holds a too-tall model to the most, and drops a thumb with no hash. A world asking for those is refused
      // instead (why "model"): what the person is shown is what is signed.
      if (v.name === "glb_too_tall_held_to_the_most" || v.name === "a_thumb_without_a_hash_is_dropped") {
        expect(model(v.note.tags), v.name).toBeNull();
        continue;
      }
      expect(model(v.note.tags) === null, v.name).toBe(v.expect === null);
      // The file itself as NSWP reads it. (A reader fills in the standard height where none is given; a note need not.)
      const want = v.expect as { url: string; format: string; sha256: string; height?: number } | null;
      if (want) expect(model(v.note.tags)).toMatchObject({ url: want.url, format: want.format, sha256: want.sha256, ...(v.note.tags.some((t) => t[0] === "height") ? { height: want.height } : {}) });
    }
    expect(vectors.heightLimits).toMatchObject({ least: 0.85, most: 2.55 });
  });
});

describe("what a world's look asks", () => {
  it("takes known parts on their lists, drops unknown keys unseen, and refuses a known part off its list", () => {
    expect(readLookAsk({ head: "tall", light: "#47f561", mark: "ffff", d: "other", wat: 1 })).toEqual({ parts: { head: "tall", light: "#47f561" } });
    expect(readLookAsk({ head: "pointy" })).toEqual({ why: "parts" });
    expect(readLookAsk({ light: "#47F561" })).toEqual({ why: "parts" });
    expect(readLookAsk({ light: "green" })).toEqual({ why: "parts" });
    expect(readLookAsk({})).toEqual({ why: "parts" });
    expect(readLookAsk(null)).toEqual({ why: "parts" });
    expect(readLookAsk(["head", "tall"])).toEqual({ why: "parts" });
  });

  it("takes one emoji for the eye or the chest, and nothing more", () => {
    for (const ok of ["\u{1F98A}", "\u{1F1EC}\u{1F1E7}", "1️⃣", "\u{1F469}\u{1F3FD}‍\u{1F4BB}", "❤️"]) expect(isOneEmoji(ok), ok).toBe(true);
    for (const no of ["ab", "\u{1F98A}\u{1F98A}", "\u{1F98A} ", "", "x\u{1F98A}"]) expect(isOneEmoji(no), no).toBe(false);
    expect(readLookAsk({ eye: "\u{1F98A}", chest: "banner" })).toEqual({ parts: { eye: "\u{1F98A}", chest: "banner" } });
    expect(readLookAsk({ head: "\u{1F98A}" })).toEqual({ why: "parts" });
  });

  it("takes a model only by its rules: https, a public host, a hash, a format, a height in range", () => {
    const sha = "c".repeat(64);
    expect(readLookAsk({ head: "tall" }, { url: "https://files.cdn.net/a.vrm", format: "vrm", sha256: sha, height: 1.92 })).toMatchObject({ model: { height: 1.92 } });
    for (const bad of [
      { url: "http://files.cdn.net/a.vrm", format: "vrm", sha256: sha },
      { url: "https://user:pw@files.cdn.net/a.vrm", format: "vrm", sha256: sha },
      { url: "https://192.168.1.4/a.vrm", format: "vrm", sha256: sha },
      { url: "https://nas.local/a.vrm", format: "vrm", sha256: sha },
      { url: "https://files.cdn.net/a.fbx", format: "fbx", sha256: sha },
      { url: "https://files.cdn.net/a.vrm", format: "vrm" },
      { url: "https://files.cdn.net/a.vrm", format: "vrm", sha256: sha, height: 3.4 },
      { url: "https://files.cdn.net/a.vrm", format: "vrm", sha256: sha, height: 1.925 }
    ]) {
      expect(readLookAsk({ head: "tall" }, bad), JSON.stringify(bad)).toEqual({ why: "model" });
    }
  });
});

describe("the note, and the floor that signs only it", () => {
  it("is BitLogin's own building: d, parts in order, model, height, alt; empty content; no site mark", () => {
    const note = buildLookNote({ head: "tall", light: "#47f561" }, { url: "https://files.cdn.net/a.vrm", format: "vrm", sha256: "c".repeat(64), height: 1.9 }, 1_800_000_000);
    expect(note).toEqual({
      kind: 37301,
      created_at: 1_800_000_000,
      content: "",
      tags: [["d", "default"], ["simple", "light", "#47f561"], ["simple", "head", "tall"], ["model", "https://files.cdn.net/a.vrm", "vrm", "c".repeat(64)], ["height", "1.90"], ["alt", "Avatar preference"]]
    });
    expect(isLookNote(note)).toBe(true);
  });

  it("refuses anything that isn't exactly such a note: a mark, another order, words, another kind", () => {
    const note = buildLookNote({ head: "tall", light: "#47f561" }, undefined, 1_800_000_000);
    expect(isLookNote({ ...note, tags: [...note.tags, ["nswp:world", "https://w.example"]] })).toBe(false);
    expect(isLookNote({ ...note, tags: [note.tags[0]!, note.tags[2]!, note.tags[1]!, note.tags[3]!] })).toBe(false);
    expect(isLookNote({ ...note, content: "hi" })).toBe(false);
    expect(isLookNote({ ...note, kind: 0 })).toBe(false);
    expect(isLookNote({ ...note, tags: note.tags.map((t) => (t[1] === "head" ? ["simple", "head", "pointy"] : t)) })).toBe(false);
  });
});

describe("the words the person reads", () => {
  it("says what changes against their look, every colour exactly, an emoji with its code points", () => {
    const now = { parts: { head: "round", light: "#3a9f5c", build: "medium" } };
    const next = { parts: { head: "tall", light: "#47f561", build: "medium", eye: "\u{1F98A}" } };
    const words = lookLines(now, next);
    // In NSWP-05's order of parts.
    expect(words.lines).toEqual(["Light: #3a9f5c → #47f561", "Head: round → tall", "Eye: \u{1F98A} (U+1F98A)", "1 part stays as it is."]);
    expect(words.first).toBe(false);
    expect(lookLines({ parts: {} }, next).first).toBe(true);
    expect(lookLines(null, next).lines[0]).toBe("Your look as it is now couldn't be read, so the whole new look is shown.");
  });

  it("says a model plainly, by its host and height, and that this page fetches none of it", () => {
    const lines = lookLines({ parts: {} }, { parts: {}, model: { url: "https://files.cdn.net/a.vrm", format: "vrm", sha256: "c".repeat(64), height: 1.92 } }).lines;
    expect(lines[0]).toBe("Wear a 3D model (VRM) in worlds that draw them, kept at files.cdn.net, 1.92 m tall.");
    expect(lines[1]).toContain("This page fetches nothing of it.");
  });
});
