import { describe, expect, it } from "vitest";
import { generatePrivateKey, getPublicKeyHex } from "../crypto/secp256k1.js";
import { nostrSignatureValid, signNostrEvent, type NostrEvent } from "./event.js";
import { createCheckedOnce } from "./checkedOnce.js";

const key = generatePrivateKey();
const pubkey = getPublicKeyHex(key);
const signed = (content: string, created_at = 1_800_000_000): NostrEvent => signNostrEvent({ pubkey, kind: 7375, created_at, tags: [], content }, key);
/** A checker that counts its signature checks. */
const counting = (kept?: number) => {
  let checks = 0;
  const cache = createCheckedOnce({ kept, signatureValid: (event) => (checks++, nostrSignatureValid(event)) });
  return { cache, checks: () => checks };
};

describe("each event's signature checked once in a page", () => {
  it("checks the same event from three relays once, and hands on the first copy each time", () => {
    const { cache, checks } = counting();
    const event = signed("a");
    const copies = [{ ...event }, { ...event }, { ...event }];
    const out = copies.map((copy) => cache.check(copy));
    expect(checks()).toBe(1);
    expect(out[0]).toEqual(copies[0]);
    expect(out[1]).toBe(out[0]);
    expect(out[2]).toBe(out[0]);
  });

  it("refuses a forged signature on an id it hasn't seen", () => {
    const { cache } = counting();
    const event = signed("b");
    const other = signed("other");
    expect(cache.check({ ...event, sig: other.sig })).toBeNull();
    expect(cache.size()).toBe(0);
    // And the real one still passes after.
    expect(cache.check(event)).toEqual(event);
  });

  it("refuses a copy of a checked event with a field changed: its id no longer matches", () => {
    const { cache, checks } = counting();
    const event = signed("c");
    expect(cache.check(event)).toEqual(event);
    for (const changed of [{ ...event, content: "c!" }, { ...event, created_at: event.created_at + 1 }, { ...event, tags: [["e", "x"]] }, { ...event, kind: 1 }]) {
      expect(cache.check(changed)).toBeNull();
    }
    expect(checks()).toBe(1);
  });

  it("drops a checked id arriving with another signature, and keeps the first copy", () => {
    const { cache, checks } = counting();
    const event = signed("d");
    const first = cache.check(event);
    expect(first).toEqual(event);
    // A second valid signature over the same id (BIP-340 signatures differ with their randomness), and a broken one.
    const resigned = signNostrEvent({ pubkey, kind: event.kind, created_at: event.created_at, tags: event.tags, content: event.content }, key);
    expect(resigned.id).toBe(event.id);
    expect(resigned.sig).not.toBe(event.sig);
    expect(cache.check(resigned)).toBeNull();
    expect(cache.check({ ...event, sig: "0".repeat(128) })).toBeNull();
    expect(cache.check({ ...event })).toBe(first);
    expect(checks()).toBe(1);
  });

  it("refuses what isn't an event at all", () => {
    const { cache, checks } = counting();
    for (const junk of [null, undefined, 1, "x", [], {}, { id: "nope" }]) expect(cache.check(junk)).toBeNull();
    expect(checks()).toBe(0);
  });

  it("keeps a bounded number, forgetting the oldest first", () => {
    const { cache, checks } = counting(3);
    const events = ["1", "2", "3", "4"].map((content) => signed(content));
    for (const event of events) cache.check(event);
    expect(cache.size()).toBe(3);
    expect(checks()).toBe(4);
    // The newest three are still known; the oldest was forgotten, so it is checked again.
    cache.check({ ...events[3]! });
    cache.check({ ...events[1]! });
    expect(checks()).toBe(4);
    cache.check({ ...events[0]! });
    expect(checks()).toBe(5);
  });

  it("hands on a frozen copy, tags too, so no caller can change what the next is handed", () => {
    const { cache } = counting();

    const resent = signNostrEvent({ pubkey, kind: 7375, created_at: 1_800_000_000, tags: [["t", "x"]], content: "e" }, key);
    const first = cache.check(resent)!;
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(first.tags)).toBe(true);
    expect(Object.isFrozen(first.tags[0])).toBe(true);
    expect(() => { (first as { content: string }).content = "changed"; }).toThrow();
    expect(() => { (first.tags as string[][]).push(["p", "y"]); }).toThrow();
    expect(() => { (first.tags[0] as string[])[1] = "y"; }).toThrow();
    // What the relay sent is the caller's still: changing it changes nothing kept.
    (resent.tags[0] as string[])[1] = "changed";
    expect(cache.check({ ...resent, tags: [["t", "x"]] })!.tags[0]![1]).toBe("x");
  });
});
