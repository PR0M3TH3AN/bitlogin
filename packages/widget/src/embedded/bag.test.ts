import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { generatePrivateKey, getPublicKeyHex } from "@bitlogin/core/crypto";
import { decodeNaddr, encodeNaddr, signNostrEvent } from "@bitlogin/core/nostr";
import { addToBag, bagIn, BAG_ADD_A_DAY, BAG_LIMITS, dayCount, enoughAnswered, itemCoordinate, keptFromGuests, newestBag, newestItem, offeredIn, offeredWith, readBag, readItem } from "./bag.js";
import { cleanMore } from "./follows.js";
import { readSignerRequest, SIGNER_PROTOCOL } from "./policy.js";

const vectors = JSON.parse(readFileSync(new URL("./bag.vectors.json", import.meta.url), "utf8")) as {
  reading: { event: { tags: string[][] }; expect: string[] };
  adding: { name: string; newest: { kind: number; created_at: number; tags: string[][] } | null; change: { add: string; now: number; fromNothing?: boolean; relay?: string }; expect: unknown }[];
};

const key = generatePrivateKey();
const me = getPublicKeyHex(key);
const makerKey = generatePrivateKey();
const maker = getPublicKeyHex(makerKey);
const NOW = 1_800_000_000;
const item = (name: string) => `37303:${maker}:${name}`;
const bagOf = (tags: string[][], created_at = NOW - 100, by = key) => signNostrEvent({ kind: 37308, pubkey: getPublicKeyHex(by), created_at, tags: [["d", "bag"], ...tags], content: "" }, by);

describe("a bag, read (NSWP-17)", () => {
  it("reads what NSWP's vectors say is in one", () => {
    expect(bagIn(vectors.reading.event)).toEqual(vectors.reading.expect);
  });

  it("takes an item's coordinate only in its one shape", () => {
    expect(itemCoordinate(item("brass-lantern"))).toBe(item("brass-lantern"));
    for (const bad of [`37300:${maker}:x`, `37303:${maker.toUpperCase()}:x`, `37303:${maker}:`, `37303:${maker}:Has Space`, `37303:${maker}:${"a".repeat(65)}`, `37303:${maker}:a:b`, 7, null, ""]) expect(itemCoordinate(bad)).toBe("");
  });

  it("believes a bag only as far as its signature goes, and only one that is theirs", () => {
    const bag = bagOf([["a", item("old-book")]]);
    expect(readBag(bag, me)).toBe(bag);
    expect(readBag(bag, maker)).toBeNull();
    expect(readBag({ ...bag, tags: [["d", "bag"], ["a", item("other")]] }, me)).toBeNull();
    expect(readBag(signNostrEvent({ kind: 37308, pubkey: me, created_at: NOW, tags: [["d", "other"]], content: "" }, key), me)).toBeNull();
    expect(readBag(signNostrEvent({ kind: 3, pubkey: me, created_at: NOW, tags: [["d", "bag"]], content: "" }, key), me)).toBeNull();
    expect(readBag(bagOf(Array.from({ length: BAG_LIMITS.tags }, () => ["t", "x"])), me)).toBeNull();
    expect(readBag(null, me)).toBeNull();
  });

  it("takes the newest of theirs among what relays and a world gave", () => {
    const old = bagOf([["a", item("old-book")]], NOW - 500);
    const newer = bagOf([["a", item("brass-lantern")]], NOW - 50);
    const forged = { ...bagOf([], NOW - 10, makerKey), pubkey: me };
    expect(newestBag([old, forged, newer, bagOf([], NOW, makerKey), "junk"], me)).toBe(newer);
    expect(newestBag([], me)).toBeNull();
  });
});

describe("whether enough relays answered to add to a bag", () => {
  const o = (relayUrl: string, responded: boolean) => ({ relayUrl, responded });
  it("wants two, or the one where only one could be asked, and never none", () => {
    expect(enoughAnswered([o("wss://a", true), o("wss://b", true), o("wss://c", false)], [])).toBe(true);
    expect(enoughAnswered([o("wss://a", true), o("wss://b", false), o("wss://c", false)], [])).toBe(false);
    expect(enoughAnswered([o("wss://a", true)], [])).toBe(true);
    expect(enoughAnswered([o("wss://a", false)], [])).toBe(false);
    expect(enoughAnswered([], [])).toBe(false);
  });
  it("wants one of the person's own write relays among them, where they have any", () => {
    expect(enoughAnswered([o("wss://a", true), o("wss://b", true), o("wss://mine", false)], ["wss://mine"])).toBe(false);
    expect(enoughAnswered([o("wss://a", true), o("wss://b", false), o("wss://mine", true)], ["wss://mine"])).toBe(true);
    // A write relay that was never asked is not waited for.
    expect(enoughAnswered([o("wss://a", true), o("wss://b", true)], ["wss://elsewhere"])).toBe(true);
  });
});

describe("one item put in a bag for a world", () => {
  it("makes exactly what NSWP's changeBag makes for each add in its vectors", () => {
    expect(vectors.adding.length).toBeGreaterThan(0);
    for (const v of vectors.adding) {
      // A relay hint is the kit's own client's to write; a first bag is the worker's to decide (relays answered and had none).
      if (v.change.relay || (!v.newest && !v.change.fromNothing)) continue;
      const made = addToBag(v.newest, v.change.add, v.change.now);
      expect(made && "next" in made ? made.next : null, v.name).toEqual(v.expect);
    }
  });

  it("puts it last, keeps everything else in its order, and moves the time on", () => {
    const base = bagOf([["a", item("old-book"), "wss://hint.example"], ["tint", item("old-book"), "cover=#aa0000"], ["t", "kept"], ["bitlogin:site", "https://was.example"]], NOW + 5);
    const made = addToBag(base, item("brass-lantern"), NOW) as { next: { created_at: number; tags: string[][]; content: string } };
    expect(made.next.tags).toEqual([["d", "bag"], ["a", item("old-book"), "wss://hint.example"], ["tint", item("old-book"), "cover=#aa0000"], ["t", "kept"], ["a", item("brass-lantern")], ["alt", "A bag: the items this person has"]]);
    expect(made.next.created_at).toBe(NOW + 6);
    expect(made.next.content).toBe("");
  });

  it("signs nothing for one that is there, never drops one from a full bag, and starts a first bag", () => {
    expect(addToBag(bagOf([["a", item("old-book")]]), item("old-book"), NOW)).toEqual({ had: true });
    const full = bagOf(Array.from({ length: BAG_LIMITS.items }, (_, i) => ["a", item(`thing-${i}`)]));
    expect(addToBag(full, item("one-more"), NOW)).toEqual({ full: true });
    expect(addToBag(full, item("thing-7"), NOW)).toEqual({ had: true });
    expect(addToBag(null, item("old-book"), NOW)).toEqual({ next: { kind: 37308, created_at: NOW, tags: [["d", "bag"], ["a", item("old-book")], ["alt", "A bag: the items this person has"]], content: "" } });
    expect(addToBag(null, "37303:nope", NOW)).toBeNull();
  });
});

describe("the item itself, and the world's word that it offers it", () => {
  const note = (name: string, tags: string[][] = [], created_at = NOW, by = makerKey) => signNostrEvent({ kind: 37303, pubkey: getPublicKeyHex(by), created_at, tags: [["d", name], ...tags], content: "" }, by);
  it("is its maker's own signed note under that name, and nothing else", () => {
    const lantern = note("brass-lantern");
    expect(readItem(lantern, item("brass-lantern"))).toBe(lantern);
    expect(readItem(lantern, item("old-book"))).toBeNull();
    expect(readItem(note("brass-lantern", [], NOW, key), item("brass-lantern"))).toBeNull();
    expect(readItem({ ...lantern, content: "changed" }, item("brass-lantern"))).toBeNull();
    const newer = note("brass-lantern", [["guests", "no"]], NOW + 9);
    expect(newestItem([lantern, "junk", newer, note("old-book", [], NOW + 99)], item("brass-lantern"))).toBe(newer);
    expect(keptFromGuests(newer)).toBe(true);
    expect(keptFromGuests(lantern)).toBe(false);
  });

  it("reads a world's file for the items it offers: the first 60, each good one once", () => {
    expect(offeredIn({ items_offered: [item("a"), "junk", item("a"), item("b"), 7] })).toEqual([item("a"), item("b")]);
    expect(offeredIn({ items_offered: Array.from({ length: 70 }, (_, i) => item(`n-${i}`)) })).toHaveLength(BAG_LIMITS.offered);
    for (const none of [null, [], "x", {}, { items_offered: item("a") }, { worlds: { x: { items_offered: [item("a")] } } }]) expect(offeredIn(none)).toEqual([]);
  });
});

describe("an offered item written as an naddr, with where its note is kept", () => {
  it("names the same item, and carries three relay hints at most", () => {
    const relays = ["wss://one.example", "wss://two.example", "wss://three.example", "wss://four.example"];
    const named = encodeNaddr({ kind: 37303, pubkey: maker, identifier: "brass-lantern", relays });
    expect(decodeNaddr(named)).toEqual({ kind: 37303, pubkey: maker, identifier: "brass-lantern", relays });
    expect(offeredWith({ items_offered: [named, item("old-book"), item("brass-lantern")] })).toEqual([
      { item: item("brass-lantern"), relays: relays.slice(0, 3) },
      { item: item("old-book"), relays: [] }
    ]);
    expect(offeredIn({ items_offered: [named] })).toEqual([item("brass-lantern")]);
    // A hint too long to be a relay is left out; the item is still offered.
    expect(offeredWith({ items_offered: [encodeNaddr({ kind: 37303, pubkey: maker, identifier: "x", relays: [`wss://${"a".repeat(220)}.example`] })] })).toEqual([{ item: item("x"), relays: [] }]);
  });

  it("is nothing where it names something that isn't an item, or isn't an naddr whole", () => {
    const world = encodeNaddr({ kind: 37300, pubkey: maker, identifier: "brass-lantern" });
    const loud = encodeNaddr({ kind: 37303, pubkey: maker, identifier: "Brass Lantern" });
    const good = encodeNaddr({ kind: 37303, pubkey: maker, identifier: "brass-lantern" });
    expect(offeredWith({ items_offered: [world, loud, good.slice(0, -4), `${good}x`, "naddr1", "npub1qqqq"] })).toEqual([]);
    for (const bad of [good.slice(0, -4), "naddr1", 7, null, `naddr1${"q".repeat(3000)}`]) expect(decodeNaddr(bad)).toBeNull();
  });
});

describe("how often, and how it is asked", () => {
  it("lets one world add twenty times in a day", () => {
    const times = Array.from({ length: BAG_ADD_A_DAY }, (_, i) => NOW * 1000 - i * 60_000);
    expect(dayCount(times.slice(1), NOW * 1000).ok).toBe(true);
    expect(dayCount(times, NOW * 1000).ok).toBe(false);
    expect(dayCount(times, NOW * 1000 + 86_400_000).ok).toBe(true);
    expect(dayCount("junk", NOW * 1000)).toEqual({ times: [], ok: true });
  });

  it("is asked with one item, and a bag to weigh where the world has one; nothing else is read", () => {
    const ask = (more: Record<string, unknown>) => readSignerRequest({ nswp: SIGNER_PROTOCOL, v: 1, id: "b1", t: "bagAdd", ...more });
    expect(ask({ item: item("old-book"), remove: item("x"), items: [item("y")], tags: [["a", "x"]] })).toEqual({ t: "bagAdd", id: "b1", item: item("old-book") });
    const bag = bagOf([]);
    expect(ask({ item: item("old-book"), bag })).toEqual({ t: "bagAdd", id: "b1", item: item("old-book"), bag });
    expect(ask({ item: "37303:nope" })).toBeNull();
    expect(ask({ item: [item("a"), item("b")] })).toBeNull();
    expect(ask({})).toBeNull();
  });

  it("is let by name, as following is", () => {
    expect(cleanMore(["items", "keys", "follows"])).toEqual(["follows", "items"]);
  });
});
