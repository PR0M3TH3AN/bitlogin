import { describe, expect, it } from "vitest";
import { buildItem, type ItemInput } from "./item.js";
import vectors from "./item.vectors.json";

/** NSWP's `building` vectors (item.vectors.json, pinned at NSWP 65320b4): BitLogin's copy writes the very same tags. */
describe("an item's description, as NSWP writes it (protocol/17-items.md)", () => {
  it("is pinned to NSWP's vectors at 65320b4", () => {
    expect(vectors.source).toContain("65320b4");
    expect(vectors.building.map((c) => c.name)).toEqual(["a_plain_item", "a_hat", "the_lantern", "a_dart_blaster", "its_own_order", "refused"]);
  });
  for (const c of vectors.building) {
    it(`writes ${c.name} exactly (${c.why.slice(0, 60)}…)`, () => {
      const made = buildItem({ ...(c.input as unknown as ItemInput), now: 1_800_000_000 });
      if (c.expect === null) return void expect(made).toBeNull();
      expect(made).not.toBeNull();
      expect(made!.kind).toBe(37303);
      expect(made!.content).toBe("");
      expect(made!.created_at).toBe(1_800_000_000);
      expect(made!.tags).toEqual(c.expect);
    });
  }
  it("builds no item for sale: a sale is put to the person on a page of its own, later", () => {
    const plain = vectors.building[0]!.input as unknown as ItemInput;
    expect(buildItem({ ...plain, now: 0 })).not.toBeNull();
    expect(buildItem({ ...plain, sale: { price: 100 }, now: 0, maker: "a".repeat(64) })).toBeNull();
  });
});
