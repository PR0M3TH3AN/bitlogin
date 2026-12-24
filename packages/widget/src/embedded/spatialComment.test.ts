import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { COMMENT_LIMITS, readSpatialComment } from "./spatialComment.js";

/** NSWP's own vectors (vectors/spatial-comments.json at ed1136f9), copied whole. Never edited here. */
const vectors = JSON.parse(readFileSync(new URL("./spatial-comments.vectors.json", import.meta.url), "utf8")) as { limits: Record<string, number>; reading: Record<string, unknown>[] };

describe("a comment made in a place, read as NSWP reads it", () => {
  it("has its limits", () => expect(COMMENT_LIMITS).toEqual(vectors.limits));
  it.each(vectors.reading.map((v) => [String(v.name), v] as const))("%s", (_name, v) => {
    const wanted = "read" in v ? v.read : "expect" in v ? v.expect : v.result;
    expect(wanted).not.toBeUndefined();
    expect(readSpatialComment(v.comment)).toEqual(wanted);
  });
});
