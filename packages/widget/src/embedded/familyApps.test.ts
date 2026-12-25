import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getPublicKeyHex, generatePrivateKey } from "@bitlogin/core/crypto";
import { noAllowApp, NO_ALLOW_APP_FAMILIES } from "./family.js";
import { handoffMessage, MONEY_RECORD_KINDS, PROTOCOL_VERSION, readHandoffMessage, readSignerRequest, SIGNER_PROTOCOL } from "./policy.js";

/** BitBlocks' own apps with no Allow (docs/no-allow.md NA9): which sites, and the one new question. */
describe("BitBlocks' own apps, signed in with no Allow (NA9)", () => {
  it("is BitBlocks' family only, at https and a public name in it", () => {
    expect(NO_ALLOW_APP_FAMILIES).toEqual(["bitblocks.network"]);
    for (const yes of ["https://relay.bitblocks.network", "https://w1.bitblocks.network", "https://a.b.bitblocks.network"]) expect(noAllowApp(yes), yes).toBe(true);
    for (const no of [
      "https://bitblocks.network.evil.example",
      "http://relay.bitblocks.network",
      "https://relay.bitportal.network",
      "https://login.bitportal.network",
      "https://relay.bitblocks.network.",
      "https://evilbitblocks.network",
      "https://127.0.0.1",
      "http://localhost:5173",
      "",
      null,
      42
    ])
      expect(noAllowApp(no), String(no)).toBe(false);
  });

  it("tells a client that waits through \"asking\" from one that doesn't: only its own word, `asks: true`, counts", () => {
    const set = { name: "An app", sign: [1], read: [7375] };
    const want = (extra: Record<string, unknown>) => readSignerRequest({ nswp: SIGNER_PROTOCOL, v: PROTOCOL_VERSION, id: "w1", t: "want", permissions: set, ...extra });
    expect(want({ asks: true })).toMatchObject({ t: "want", asks: true });
    // 79261c5's client sends no `asks`: it is an older client, and keeps its Allow.
    for (const older of [{}, { asks: "true" }, { asks: 1 }, { asks: false }]) expect(want(older), JSON.stringify(older)).not.toHaveProperty("asks");
  });

  it("asks to open a NIP-60 wallet record by kind and time only, and nothing else", () => {
    const key = getPublicKeyHex(generatePrivateKey());
    const SITE = "https://relay.bitblocks.network";
    const frame = (ask: unknown) => readHandoffMessage({ ...handoffMessage({ t: "frame", nonce: "n1", world: SITE, recipient: key }), ask, pubkey: key });
    expect(MONEY_RECORD_KINDS).toEqual([7374, 7375, 7376, 17375]);
    // BitLogin's page has its own words for each: one it doesn't know would ask nothing at all.
    const page = readFileSync(new URL("../../../demo/public/assets/connect.js", import.meta.url), "utf8");
    const words = page.slice(page.indexOf("const UNSEAL_WORDS = {"), page.indexOf("const askUnseal"));
    for (const kind of MONEY_RECORD_KINDS) expect(words, String(kind)).toContain(`\n  ${kind}: ["Open `);
    for (const kind of MONEY_RECORD_KINDS) expect(frame({ what: "unseal", kind, created: 1_800_000_000 })).toMatchObject({ ask: { what: "unseal", kind, created: 1_800_000_000 } });
    // Any other kind, a time that is not one, or the record itself: no question at all.
    for (const bad of [
      { what: "unseal", kind: 4, created: 1 },
      { what: "unseal", kind: 1059, created: 1 },
      { what: "unseal", kind: 7375, created: -1 },
      { what: "unseal", kind: 7375, created: 1.5 },
      { what: "unseal", kind: "7375", created: 1 },
      { what: "unseal", kind: 7375 }
    ])
      expect((frame(bad) as { ask?: unknown } | null)?.ask, JSON.stringify(bad)).toBeUndefined();
    const withRecord = frame({ what: "unseal", kind: 7375, created: 1, content: "sealed" }) as { ask?: Record<string, unknown> };
    expect(withRecord.ask).toEqual({ what: "unseal", kind: 7375, created: 1 });
  });
});
