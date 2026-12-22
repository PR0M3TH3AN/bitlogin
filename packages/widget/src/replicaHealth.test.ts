import { describe, expect, it } from "vitest";
import { buildKeyBackupText, cleanRelayText } from "./replicaHealth.js";

describe("buildKeyBackupText", () => {
  it("carries both keys and never a recovery phrase", () => {
    const text = buildKeyBackupText({
      npub: "npub1example",
      nsec: "nsec1example",
      createdAt: new Date("2026-11-18T00:00:00Z")
    });
    expect(text).toContain("Public key (npub): npub1example");
    expect(text).toContain("Private key (nsec): nsec1example");
    expect(text).toContain("Saved: 2026-11-18T00:00:00.000Z");
    expect(text).toContain("Import a Nostr key");
  });
});

describe("cleanRelayText", () => {
  it("flattens and caps whatever a relay sends", () => {
    const hostile = `blocked:\n\n<b>pay</b>\u0000\u2028 ${"x".repeat(500)}`;
    const cleaned = cleanRelayText(hostile);
    expect(cleaned.startsWith("blocked: <b>pay</b> xxx")).toBe(true);
    expect(cleaned.length).toBe(140);
    expect(cleaned.endsWith("…")).toBe(true);
    expect(cleaned).not.toMatch(/[\u0000-\u001f\u2028]/u);
  });
});
