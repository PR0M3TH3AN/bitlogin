/**
 * Guest accounts (docs/guest-accounts.md, the owner's decisions of 2026-11-23 and 2026-11-25): an account BitLogin
 * makes, with no press, for a visitor who arrives signed out at a site of a family it knows. Each part, failing
 * before it was built.
 */
import { describe, expect, it } from "vitest";
import type { KeyValueStore } from "@bitlogin/core/storage";
import { getPublicKeyHex } from "@bitlogin/core/crypto";
import { deriveEverydayPrivateKey } from "@bitlogin/core/account";
import { recoveryPhraseToSeed } from "@bitlogin/core/crypto";
import { readSignerRequest, prepareForGuest, passAllowed } from "./policy.js";
import { buildRoomPass } from "./profile.js";
import { forgetGuest, guestSiblings, keepCarriedGuest, loadGuest, makeGuest, takeLiftedGuest, type GuestLocks } from "../worker/guestRecord.js";

const FAMILY = "https://*.bitblocks.network";
const SITE = "https://portal.bitblocks.network";
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

class TestStore implements KeyValueStore {
  values = new Map<string, string>();
  keys = new Map<string, CryptoKey>();
  async get(key: string): Promise<string | undefined> {
    return this.values.get(key);
  }
  async set(key: string, value: string): Promise<void> {
    this.values.set(key, value);
  }
  async delete(key: string): Promise<void> {
    this.values.delete(key);
  }
  async getOrCreateDeviceKey(key: string): Promise<CryptoKey> {
    let value = this.keys.get(key);
    if (!value) {
      value = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
      this.keys.set(key, value);
    }
    return value;
  }
}

/** A stand-in for navigator.locks, which Node hasn't: one lock per name, for all the frames of a test. */
function standInLocks(): GuestLocks {
  const held = new Map<string, Promise<unknown>>();
  return {
    request: <T>(name: string, { signal }: { signal: AbortSignal }, work: () => Promise<T>): Promise<T> => {
      const before = held.get(name) ?? Promise.resolve();
      return new Promise<T>((resolve, reject) => {
        let begun = false;
        signal.addEventListener("abort", () => begun || reject(signal.reason));
        const turn = before.then(async () => {
          if (signal.aborted) return;
          begun = true;
          await work().then(resolve, reject);
        });
        held.set(name, turn);
      });
    }
  };
}
/** The same, and when the first turn was asked for: what is started after that is behind it. */
function locksSeen(): { locks: GuestLocks; asked: Promise<void> } {
  const inner = standInLocks();
  let heard = () => {};
  const asked = new Promise<void>((done) => (heard = done));
  const locks: GuestLocks = {
    request: (name, options, work) => {
      const turn = inner.request(name, options, work);
      heard();
      return turn;
    }
  };
  return { locks, asked };
}
/** Another frame holds the turn and is asleep: it never comes. */
const neverLocks: GuestLocks = { request: (_name, { signal }) => new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason))) };
const PORTAL_FAMILY = "https://*.bitportal.network";
const nameOf = (guest: { key: Uint8Array } | null) => getPublicKeyHex(guest!.key);

describe("a guest account", () => {
  it("is asked for with the family, and only as `guest: true`", () => {
    const wrap = (m: Record<string, unknown>) => ({ nswp: "nswp-signer", v: 1, ...m });
    expect(readSignerRequest(wrap({ t: "want", id: "g1", family: FAMILY, guest: true }))).toEqual({ t: "wantFamily", id: "g1", family: FAMILY, guest: true });
    expect(readSignerRequest(wrap({ t: "want", id: "g2", family: FAMILY, guest: "yes" }))).toEqual({ t: "wantFamily", id: "g2", family: FAMILY });
    expect(readSignerRequest(wrap({ t: "want", id: "g3", family: FAMILY }))).toEqual({ t: "wantFamily", id: "g3", family: FAMILY });
  });

  it("may have its bag written with no press, and nothing else beyond a note and a reaction", () => {
    const bag = prepareForGuest({ kind: 37308, content: "{}", tags: [["d", "bag"]] }, SITE, 1000);
    expect(bag).toMatchObject({ kind: 37308 });
    expect(bag!.tags).toContainEqual(["d", "bag"]);
    expect(prepareForGuest({ kind: 1, content: "hello", tags: [] }, SITE, 1000)).toMatchObject({ kind: 1 });
    // Another address of the same kind, an item's description, a profile, a follow list: no.
    expect(prepareForGuest({ kind: 37308, content: "{}", tags: [["d", "other"]] }, SITE, 1000)).toBeNull();
    expect(prepareForGuest({ kind: 37308, content: "{}", tags: [] }, SITE, 1000)).toBeNull();
    for (const kind of [0, 3, 37303, 30078]) expect(prepareForGuest({ kind, content: "{}", tags: [["d", "bag"]] }, SITE, 1000), String(kind)).toBeNull();
  });

  it("has its bag signed whole only at BitPortal's own address: a world puts one thing in with bagAdd", () => {
    const bag = { kind: 37308, content: "", tags: [["d", "bag"], ["a", `37303:${"a".repeat(64)}:lantern`]] };
    expect(prepareForGuest(bag, "https://portal.bitblocks.network", 1000)).toMatchObject({ kind: 37308 });
    // And at BitPortal's new address (2026-12-04/05); a world there is still a world.
    expect(prepareForGuest(bag, "https://bitportal.network", 1000)).toMatchObject({ kind: 37308 });
    expect(prepareForGuest(bag, "https://www.bitportal.network", 1000)).toMatchObject({ kind: 37308 });
    expect(prepareForGuest(bag, "https://grove.bitportal.network", 1000)).toBeNull();
    for (const world of ["https://w1.bitblocks.network", "https://grove.bitblocks.network", "https://bitblocks.network", "https://portal.bitblocks.network.example", "http://portal.bitblocks.network", "https://portal.bitblocks.network:8443", "https://evil.example"]) {
      expect(prepareForGuest(bag, world, 1000), world).toBeNull();
      // A note is still a note, wherever the guest is.
      expect(prepareForGuest({ kind: 1, content: "hello", tags: [] }, world, 1000), world).toMatchObject({ kind: 1 });
    }
  });

  it("is said on the room pass a world gets", () => {
    const identity = "aa".repeat(32);
    const session = "bb".repeat(32);
    const guest = buildRoomPass({ session, site: SITE, identity, nowSeconds: 1000, guest: true })!;
    expect(guest.tags.slice(0, 3)).toEqual([["nswp:session", session], ["nswp:origin", SITE], ["nswp:guest", "1"]]);
    const account = buildRoomPass({ session, site: SITE, identity, nowSeconds: 1000 })!;
    expect(account.tags.some((t) => t[0] === "nswp:guest")).toBe(false);
  });

  it("is made from a recovery phrase of its own, kept sealed, one for each family", async () => {
    const store = new TestStore();
    expect(await loadGuest(store, FAMILY)).toBeNull();
    const made = await makeGuest(store, FAMILY);
    // Its key is the one its phrase makes, as any new account's is: securing it later gives an ordinary account.
    expect(hex(deriveEverydayPrivateKey(await recoveryPhraseToSeed(made.phrase)))).toBe(hex(made.key));
    // Asked again: the same guest, never another while one exists.
    const again = await makeGuest(store, FAMILY);
    expect(getPublicKeyHex(again.key)).toBe(getPublicKeyHex(made.key));
    expect(getPublicKeyHex((await loadGuest(store, FAMILY))!.key)).toBe(getPublicKeyHex(made.key));
    // Nothing of it in the clear.
    for (const value of store.values.values()) {
      expect(value).not.toContain(hex(made.key));
      expect(value).not.toContain(made.phrase.split(" ")[0]! + " " + made.phrase.split(" ")[1]!);
    }
    // Another family's is its own; and a guest is only for a family.
    expect(await loadGuest(store, "https://*.other.example")).toBeNull();
    await expect(makeGuest(store, SITE)).rejects.toThrow();
    await forgetGuest(store, FAMILY);
    expect(await loadGuest(store, FAMILY)).toBeNull();
  });

  it("one guest for the owner's two families: a world of either finds the other's, where it has none of its own (2026-12-09)", async () => {
    const BLOCKS = "https://*.bitblocks.network";
    const PORTAL = "https://*.bitportal.network";
    // Made under one, then asked for by the other: the same guest, kept under both from then on.
    for (const [first, second] of [[BLOCKS, PORTAL], [PORTAL, BLOCKS]] as const) {
      const store = new TestStore();
      const made = await makeGuest(store, first);
      expect(await loadGuest(store, second)).toBeNull();
      const same = await makeGuest(store, second);
      expect(getPublicKeyHex(same.key)).toBe(getPublicKeyHex(made.key));
      expect(same.phrase).toBe(made.phrase);
      expect(getPublicKeyHex((await loadGuest(store, second))!.key)).toBe(getPublicKeyHex(made.key));
      // Forgotten for one (secured there): still the same key for the other's worlds, never a new guest.
      await forgetGuest(store, first);
      expect(getPublicKeyHex((await makeGuest(store, second)).key)).toBe(getPublicKeyHex(made.key));
    }
    // Two guests already kept apart (one under each, from before): each keeps its own, and nothing is written over.
    const two = new TestStore();
    const blocks = await makeGuest(two, BLOCKS);
    const portal = await makeGuest(new TestStore(), PORTAL);
    await keepCarriedGuest(two, PORTAL, portal.phrase);
    expect(getPublicKeyHex((await makeGuest(two, BLOCKS)).key)).toBe(getPublicKeyHex(blocks.key));
    expect(getPublicKeyHex((await makeGuest(two, PORTAL)).key)).toBe(getPublicKeyHex(portal.key));
    // Any other family is its own.
    const other = new TestStore();
    const theirs = await makeGuest(other, BLOCKS);
    expect(getPublicKeyHex((await makeGuest(other, "https://*.other.example")).key)).not.toBe(getPublicKeyHex(theirs.key));
    expect(guestSiblings("https://*.other.example")).toEqual([]);
    expect(guestSiblings(PORTAL)).toEqual([BLOCKS]);
  });

  it("is one for every frame that asks in the same moment, for one family and for the two that are one place", async () => {
    for (const asked of [[FAMILY, FAMILY, FAMILY], [PORTAL_FAMILY, FAMILY, PORTAL_FAMILY]]) {
      const store = new TestStore();
      const locks = standInLocks();
      const names = new Set((await Promise.all(asked.map((family) => makeGuest(store, family, locks)))).map(nameOf));
      expect(names.size).toBe(1);
      for (const family of new Set(asked)) expect(names).toContain(nameOf(await loadGuest(store, family)));
    }
  });

  it("is the sibling's for every frame that asks in the same moment, where the sibling has one", async () => {
    for (const locks of [standInLocks(), null]) {
      const store = new TestStore();
      const theirs = nameOf(await makeGuest(store, FAMILY, null));
      const all = await Promise.all([1, 2, 3].map(() => makeGuest(store, PORTAL_FAMILY, locks)));
      expect(all.map(nameOf)).toEqual([theirs, theirs, theirs]);
      expect(nameOf(await loadGuest(store, FAMILY))).toBe(theirs);
      expect(nameOf(await loadGuest(store, PORTAL_FAMILY))).toBe(theirs);
    }
  });

  it("is one in a browser with no locks too: every frame goes on with the one that is kept", async () => {
    const store = new TestStore();
    const names = new Set((await Promise.all([1, 2, 3].map(() => makeGuest(store, FAMILY, null)))).map(nameOf));
    expect([...names]).toEqual([nameOf(await loadGuest(store, FAMILY))]);
  });

  it("carried here while a frame makes one: whichever is first is kept, and both say the same", async () => {
    const { phrase } = await makeGuest(new TestStore(), PORTAL_FAMILY, null);
    for (const carriedFirst of [true, false]) {
      const store = new TestStore();
      const { locks, asked } = locksSeen();
      const carry = () => keepCarriedGuest(store, PORTAL_FAMILY, phrase, locks).catch(() => null);
      const make = () => makeGuest(store, PORTAL_FAMILY, locks).then(nameOf);
      // The first to ask for its turn, not the first to be started, is first.
      const one = carriedFirst ? carry() : make();
      await asked;
      const two = carriedFirst ? make() : carry();
      const [carried, made] = carriedFirst ? [await one, await two] : [await two, await one];
      const kept = nameOf(await loadGuest(store, PORTAL_FAMILY));
      expect(made).toBe(kept);
      // Carried first: it is the guest. Made first: the carried one is refused, and nothing is written over.
      expect(carried).toBe(carriedFirst ? kept : null);
    }
  });

  it("forgotten while one is being made: the forgetting waits its turn, and that guest isn't found again", async () => {
    const store = new TestStore();
    const { locks, asked } = locksSeen();
    const making = makeGuest(store, FAMILY, locks);
    await asked;
    await forgetGuest(store, FAMILY, locks);
    const made = await making;
    expect(await loadGuest(store, FAMILY)).toBeNull();
    expect(nameOf(await makeGuest(store, FAMILY, locks))).not.toBe(nameOf(made));
    // A turn that never comes doesn't keep it from being forgotten.
    await forgetGuest(store, FAMILY, neverLocks, 20);
    expect(await loadGuest(store, FAMILY)).toBeNull();
  });

  it("one that is kept is taken up without a turn, and is never replaced", async () => {
    const store = new TestStore();
    const made = nameOf(await makeGuest(store, FAMILY, null));
    const before = new Map(store.values);
    expect(await Promise.all([1, 2, 3].map(() => makeGuest(store, FAMILY, neverLocks).then(nameOf)))).toEqual([made, made, made]);
    expect(store.values).toEqual(before);
    // A store that fails to answer isn't an empty one: nothing is written over what it keeps.
    const get = store.get.bind(store);
    store.get = async () => Promise.reject(new Error("not now"));
    await expect(makeGuest(store, FAMILY, standInLocks())).rejects.toThrow("not now");
    store.get = get;
    expect(nameOf(await loadGuest(store, FAMILY))).toBe(made);
  });

  it("a frame that sleeps through its turn and wakes up later goes on with the guest another one kept, and doesn't write over it", async () => {
    const store = new TestStore();
    const locks = standInLocks();
    // The same storage, seen by the frame that has the turn: its last look before writing is answered when it wakes.
    const sleeper = new TestStore();
    sleeper.values = store.values;
    sleeper.keys = store.keys;
    let sealed = false;
    let slept = false;
    let wake = () => {};
    let asleep = () => {};
    const sleeps = new Promise<void>((done) => (asleep = done));
    const makeKey = sleeper.getOrCreateDeviceKey.bind(sleeper);
    sleeper.getOrCreateDeviceKey = async (key) => ((sealed = true), makeKey(key));
    sleeper.get = async (key) => {
      const seen = store.values.get(key);
      if (sealed && !slept) {
        slept = true;
        await new Promise<void>((done) => {
          wake = done;
          asleep();
        });
      }
      return seen;
    };
    const holder = makeGuest(sleeper, FAMILY, locks);
    await sleeps;
    const other = nameOf(await makeGuest(store, FAMILY, locks, 20));
    expect(nameOf(await loadGuest(store, FAMILY))).toBe(other);
    await new Promise((done) => setTimeout(done, 1_100));
    wake();
    expect(nameOf(await holder)).toBe(other);
    expect(nameOf(await loadGuest(store, FAMILY))).toBe(other);
  });

  it("a turn that never comes doesn't leave a visitor without a guest, and what goes wrong in a turn is said once", async () => {
    const store = new TestStore();
    const late = await makeGuest(store, FAMILY, neverLocks, 20);
    expect(nameOf(await loadGuest(store, FAMILY))).toBe(nameOf(late));
    const full = new TestStore();
    let sets = 0;
    full.set = async () => {
      sets += 1;
      throw new Error("full");
    };
    await expect(makeGuest(full, FAMILY, standInLocks())).rejects.toThrow("full");
    expect(sets).toBe(1);
  });

  it("lifted from a world's store: kept where there is none, apart where there is another, and left alone where it is the same", async () => {
    const world = await makeGuest(new TestStore(), FAMILY, null);
    const own = new TestStore();
    expect(await takeLiftedGuest(own, FAMILY, world.phrase, null)).toBe("kept");
    expect(nameOf(await loadGuest(own, FAMILY))).toBe(nameOf(world));
    // The two stores are one here, or it was lifted before: nothing is written.
    const before = new Map(own.values);
    expect(await takeLiftedGuest(own, FAMILY, world.phrase, null)).toBe("same");
    expect(own.values).toEqual(before);
    // Another is kept here: it stays the guest, and the world's is kept beside it.
    const other = new TestStore();
    const mine = nameOf(await makeGuest(other, FAMILY, null));
    const count = other.values.size;
    expect(await takeLiftedGuest(other, FAMILY, world.phrase, null)).toBe("apart");
    expect(nameOf(await loadGuest(other, FAMILY))).toBe(mine);
    expect(other.values.size).toBe(count + 1);
    // Not a guest's phrase, or a store that takes nothing: not kept, and said so, so that it isn't let go elsewhere.
    expect(await takeLiftedGuest(other, FAMILY, "not a phrase", null)).toBeNull();
    other.set = async () => Promise.reject(new Error("full"));
    const third = await makeGuest(new TestStore(), FAMILY, null);
    expect(await takeLiftedGuest(other, FAMILY, third.phrase, null)).toBeNull();
  });

  it("a room pass: for a world or a guest, and for an application only where its approved set signs the pass's kind", () => {
    expect(passAllowed(null)).toBe(true);
    const app = (sign: number[]) => ({ name: "App", sign, appData: [], proofs: [], read: [], peers: [] });
    expect(passAllowed(app([1, 27300]))).toBe(true);
    expect(passAllowed(app([1, 30078]))).toBe(false);
  });

  it("a site asks for a pass with its session key alone: it can't add or take away what the pass says", () => {
    const wrap = (m: Record<string, unknown>) => ({ nswp: "nswp-signer", v: 1, ...m });
    const session = "bb".repeat(32);
    expect(readSignerRequest(wrap({ t: "pass", id: "p1", session, tags: [["nswp:guest", "0"]], guest: false }))).toEqual({ t: "pass", id: "p1", session });
  });
});
