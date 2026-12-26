import { describe, expect, it } from "vitest";
import { NostrSigner } from "@bitlogin/core/account";
import { generatePrivateKey } from "@bitlogin/core/crypto";
import { InMemoryKeyValueStore } from "@bitlogin/core/storage";
import { BEGUN_MOST, BEGUN_ROOM, ecashBegun } from "./ecashBegun.js";
import { ecashFunding } from "./ecashFunding.js";

const note = (n: number, at = 1) => ({ id: `0000${n.toString(16).padStart(8, "0")}`, mint: "https://mint.example", at, outputs: [{ n }] });

describe("what a payment is about to ask a mint to make", () => {
  it("is sealed to its account, under its own key, and let go only when told", async () => {
    const store = new InMemoryKeyValueStore();
    const [mine, theirs] = [new NostrSigner(generatePrivateKey()), new NostrSigner(generatePrivateKey())];
    await ecashBegun({ signer: mine, store }, { add: { ...note(1), quote: "q1" } });
    expect(await store.get(`bitlogin:ecash-begun:v1:${mine.getPublicKey()}`)).not.toContain("mint.example");
    expect(await ecashBegun({ signer: theirs, store }, {})).toEqual([]);
    expect(await ecashBegun({ signer: mine, store, now: 1e10 }, {})).toEqual([{ ...note(1), quote: "q1", of: mine.getPublicKey() }]);
    expect(await ecashBegun({ signer: mine, store, now: 50 }, { looked: [{ id: note(1).id, empty: false }] })).toMatchObject([{ asked: 50 }]);
    expect(await ecashBegun({ signer: mine, store, now: 99 }, { looked: [{ id: note(1).id, empty: true }] })).toMatchObject([{ asked: 50 }]);
    expect(await ecashBegun({ signer: mine, store }, { done: [note(1).id] })).toEqual([]);
  });

  it("makes room only of those the mint has nothing for, oldest first, before anything is refused", async () => {
    const deps = { signer: new NostrSigner(generatePrivateKey()), store: new InMemoryKeyValueStore() };
    for (let i = 0; i < BEGUN_ROOM; i++) await ecashBegun(deps, { add: note(i) });
    await ecashBegun(deps, { looked: [{ id: note(3).id, empty: true }, { id: note(5).id, empty: true }] });
    const held = await ecashBegun(deps, { add: note(1000) });
    expect(held).toHaveLength(BEGUN_ROOM);
    expect(held.some((one) => one.id === note(3).id)).toBe(false);
    expect(held.some((one) => one.id === note(5).id)).toBe(true);
    await ecashBegun(deps, { add: note(1001) });
    // None left with nothing in it: none is dropped, and the payment is still taken.
    expect(await ecashBegun(deps, { add: note(1002) })).toHaveLength(BEGUN_ROOM + 1);
    expect(BEGUN_MOST).toBeGreaterThan(BEGUN_ROOM * 2);
  });
});

describe("a list of notes that isn't understood", () => {
  const invoice = { mint: "https://mint.example", quote: "q1", amount: 5, invoice: "lnbc50n1", at: 1 };
  for (const [what, add, change] of [
    ["ecash-begun", ecashBegun, { add: note(1) }],
    ["ecash-funding", ecashFunding, { add: invoice }]
  ] as const)
    it(`${what}: is put aside whole before a new one takes its place, and not by looking`, async () => {
      const deps = { signer: new NostrSigner(generatePrivateKey()), store: new InMemoryKeyValueStore() };
      const [key, aside] = [`bitlogin:${what}:v1:`, `bitlogin:${what}-aside:v1:`].map((k) => k + deps.signer.getPublicKey()) as [string, string];
      for (const was of ["[{\"cut", "{}", "[{\"another\":\"form\"}]"]) {
        await deps.store.set(key, was);
        expect(await add(deps, {})).toEqual([]);
        expect(await deps.store.get(key)).toBe(was);
        expect(await add(deps, change)).toHaveLength(1);
        expect(JSON.parse((await deps.store.get(aside))!)).toContain(was);
      }
      expect(JSON.parse((await deps.store.get(aside))!)).toHaveLength(3);
      await deps.store.set(key, "[{");
      const full = { ...deps, store: { get: deps.store.get.bind(deps.store), set: (k: string, v: string) => (k === aside ? Promise.reject(new Error("full")) : deps.store.set(k, v)) } as never };
      await deps.store.set(aside, "[]");
      await expect(add(full, change)).rejects.toThrow("full");
      expect(await deps.store.get(key)).toBe("[{");
    });
});
