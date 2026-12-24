import { describe, expect, it, vi } from "vitest";
import { NostrSigner } from "@bitlogin/core/account";
import { generatePrivateKey, getPublicKeyHex } from "@bitlogin/core/crypto";
import { createSealedText, isOwnRecord } from "./sealedText.js";

const signer = new NostrSigner(generatePrivateKey());
const me = signer.getPublicKey();
const SITE = "https://notes.example.org";
const content = signer.nip44Encrypt(me, "private part");
const list = (over: object = {}) => signer.signEvent({ kind: 30000, created_at: 5, tags: [["d", "friends"], ["p", "a".repeat(64)]], content, ...over });
const next = { kind: 30000, tags: [["d", "friends"], ["p", "b".repeat(64)]], content };

describe("a list's private part, carried over", () => {
  it("is looked for on their relays, in that very record, once", async () => {
    const find = vi.fn(async () => [list()]);
    const texts = createSealedText();
    expect(await texts.may(signer, SITE, next, [], find)).toBe(true);
    expect(await texts.may(signer, SITE, next, [], find)).toBe(true);
    expect(find.mock.calls).toEqual([[{ kinds: [30000], authors: [me], "#d": ["friends"], limit: 4 }]]);
    texts.clear();
    expect(await texts.may(signer, SITE, next, [], async () => [])).toBe(false);
  });

  it("isn't believed from a relay that answers with something else, or not at all", async () => {
    const stranger = new NostrSigner(generatePrivateKey());
    const forged = { ...list(), content: signer.nip44Encrypt(me, "other") };
    for (const answer of [
      [],
      [list({ tags: [["d", "other"]] })],
      [list({ kind: 30001 })],
      [list({ content: signer.nip44Encrypt(me, "private part") })],
      [stranger.signEvent({ kind: 30000, created_at: 5, tags: [["d", "friends"]], content })],
      [{ ...forged, content }].map((e) => ({ ...e, sig: "0".repeat(128) }))
    ]) {
      expect(await createSealedText().may(signer, SITE, next, [], async () => answer)).toBe(false);
    }
    expect(await createSealedText().may(signer, SITE, next, [], () => Promise.reject(new Error("silent")))).toBe(false);
  });

  it("a text sealed to somebody else stays with the same person", async () => {
    const [ann, ben] = [getPublicKeyHex(generatePrivateKey()), getPublicKeyHex(generatePrivateKey())];
    const toAnn = signer.nip44Encrypt(ann, "to Ann");
    const held = signer.signEvent({ kind: 30000, created_at: 5, tags: [["d", "friends"], ["p", ben]], content: toAnn });
    expect(await createSealedText().may(signer, SITE, { kind: 30000, tags: [["d", "friends"], ["p", ann]], content: toAnn }, [], async () => [held])).toBe(false);
  });

  it("asks nobody for a note that replaces nothing, names two records, or isn't sealed", async () => {
    const find = vi.fn(async () => []);
    for (const note of [{ kind: 1, tags: [], content }, { ...next, tags: [["d", "a"], ["d", "b"]] }]) expect(await createSealedText().may(signer, SITE, note, [], find)).toBe(false);
    for (const text of ["", "hello", "{}"]) expect(await createSealedText().may(signer, SITE, { ...next, content: text }, [], find)).toBe(true);
    expect(find).not.toHaveBeenCalled();
  });
});

describe("one of BitLogin's own records", () => {
  it("is known by what it is written with", () => {
    for (const record of [
      [["privkey", "a".repeat(64)], ["mint", "https://mint.example"]],
      [["mint", "https://mint.example"]],
      [["direction", "in"], ["amount", "5"], ["unit", "sat"]],
      { mint: "https://mint.example", unit: "sat", proofs: [] },
      { v: 1, folder: { id: "root", name: "Files", parent: "", files: [], at: 1 } },
      { v: 1, settings: { autoPaySats: 0 }, at: 1 },
      { v: 1, event: {}, title: "A hat", via: "x" },
      { v: 1, limitSats: 100, orders: [], at: 1 },
      { stopped: [], added: [], left: [], at: 1 },
      { v: 1, relay: "wss://x.example", on: true, at: 1 },
      { v: 1, all_before: 0, sites: [] },
      { v: 1, apps: [{ site: SITE, at: 1 }] },
      { v: 1, agents: { [SITE]: { at: 1, on: true } } },
      { v: 1, world: SITE, slot: "main", data: "x" }
    ]) expect(isOwnRecord(JSON.stringify(record)), JSON.stringify(record)).toBe(true);
  });
  it("isn't what applications keep: BitPortal's settings, notes, comments and computers, a private list, drafts, plain words", () => {
    for (const text of [
      "", "hello", "5", "null", "[]", "{}",
      JSON.stringify({ v: 1, sections: { settings: { value: "{}", at: 5 }, home: { value: null, at: 0 } } }),
      JSON.stringify({ v: 1, done: [{ id: "x", at: 1 }] }),
      JSON.stringify({ v: 1, computers: [{ pubkey: "a".repeat(64), name: "Desk", relays: [] }] }),
      JSON.stringify({ v: 1, settings: { theme: "dark" } }),
      JSON.stringify({ apps: ["one"], agents: [] }),
      JSON.stringify({ v: 1, agents: [{ name: "x" }] }),
      JSON.stringify([["p", "a".repeat(64)], ["word", "spoilers"]]),
      JSON.stringify({ kind: 14, content: "hi", tags: [] })
    ]) expect(isOwnRecord(text), text).toBe(false);
  });
});
