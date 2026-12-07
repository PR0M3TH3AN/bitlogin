/** Carrying a guest from BitPortal's old address to its new one (embedded/carry.ts, docs/site-family.md, 2026-12-07). */
import { describe, expect, it } from "vitest";
import { NostrSigner } from "@bitlogin/core/account";
import { generatePrivateKey, getPublicKeyHex } from "@bitlogin/core/crypto";
import type { KeyValueStore } from "@bitlogin/core/storage";
import { CARRY_FROM, CARRY_FROM_FAMILY, CARRY_TO, CARRY_TO_FAMILY, readCarried } from "../embedded/carry.js";
import { readSignerRequest } from "../embedded/policy.js";
import { CARRY_SEAL_EVERY_SEC, CARRY_TTL_SEC, keepCarriedGuest, keepCarryKey, loadGuest, makeGuest, takeCarryKey, takeCarrySeal } from "./guestRecord.js";

/** One browser's storage under one top site: the old portal's and the new portal's are two of these. */
class TestStore implements KeyValueStore {
  values = new Map<string, string>();
  keys = new Map<string, CryptoKey>();
  async get(key: string): Promise<string | undefined> { return this.values.get(key); }
  async set(key: string, value: string): Promise<void> { this.values.set(key, value); }
  async delete(key: string): Promise<void> { this.values.delete(key); }
  async getOrCreateDeviceKey(key: string): Promise<CryptoKey> {
    let value = this.keys.get(key);
    if (!value) {
      value = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
      this.keys.set(key, value);
    }
    return value;
  }
}
const NOW = 1_800_000_000;
/** The old side's sealing, as the worker's carrySeal does it: the phrase alone, from a throwaway sender. */
const seal = (to: string, phrase: string) => {
  const sealer = new NostrSigner(generatePrivateKey());
  return { senderPublicKey: sealer.getPublicKey(), payload: sealer.nip44Encrypt(to, JSON.stringify({ phrase })) };
};
const open = (key: Uint8Array, sealed: { senderPublicKey: string; payload: string }) => (JSON.parse(new NostrSigner(key).nip44Decrypt(sealed.senderPublicKey, sealed.payload)) as { phrase: string }).phrase;

describe("carrying a guest to BitPortal's new address", () => {
  it("arrives as the same guest, and the old one is kept", async () => {
    const oldSide = new TestStore();
    const newSide = new TestStore();
    const guest = await makeGuest(oldSide, CARRY_FROM_FAMILY);
    const to = await keepCarryKey(newSide, NOW);
    const box = seal(to, guest.phrase);
    // What travels between BitPortal's pages says nothing of the phrase.
    expect(JSON.stringify(box)).not.toContain(guest.phrase.split(" ")[0]);
    const key = (await takeCarryKey(newSide, NOW + 30))!;
    const pubkey = await keepCarriedGuest(newSide, CARRY_TO_FAMILY, open(key, box));
    expect(pubkey).toBe(getPublicKeyHex(guest.key));
    expect(getPublicKeyHex((await loadGuest(newSide, CARRY_TO_FAMILY))!.key)).toBe(pubkey);
    // The old copy stays: nothing is lost if the carry stops halfway.
    expect(getPublicKeyHex((await loadGuest(oldSide, CARRY_FROM_FAMILY))!.key)).toBe(pubkey);
    // Nothing of the one-time key is left on the new side.
    expect([...newSide.values.keys()].filter((k) => k.includes("carry"))).toEqual([]);
  });

  it("uses the one-time key once, and not after ten minutes", async () => {
    const store = new TestStore();
    await keepCarryKey(store, NOW);
    expect(await takeCarryKey(store, NOW + 1)).not.toBeNull();
    expect(await takeCarryKey(store, NOW + 2)).toBeNull();
    await keepCarryKey(store, NOW);
    expect(await takeCarryKey(store, NOW + CARRY_TTL_SEC + 1)).toBeNull();
    // Gone even when too old: a later try finds nothing.
    expect(await takeCarryKey(store, NOW + 1)).toBeNull();
    expect(CARRY_TTL_SEC).toBe(600);
  });

  it("never writes over a guest kept on the new side, and keeps only a real phrase", async () => {
    const store = new TestStore();
    const there = await makeGuest(store, CARRY_TO_FAMILY);
    const other = await makeGuest(new TestStore(), CARRY_FROM_FAMILY);
    await expect(keepCarriedGuest(store, CARRY_TO_FAMILY, other.phrase)).rejects.toThrow();
    expect(getPublicKeyHex((await loadGuest(store, CARRY_TO_FAMILY))!.key)).toBe(getPublicKeyHex(there.key));
    const empty = new TestStore();
    for (const bad of ["not a phrase", "abandon ".repeat(12).trim(), ""]) await expect(keepCarriedGuest(empty, CARRY_TO_FAMILY, bad), bad).rejects.toThrow();
    expect(await loadGuest(empty, CARRY_TO_FAMILY)).toBeNull();
  });

  it("seals at most once a minute from one browser's old side", async () => {
    const store = new TestStore();
    expect(await takeCarrySeal(store, NOW)).toBe(true);
    expect(await takeCarrySeal(store, NOW + CARRY_SEAL_EVERY_SEC - 1)).toBe(false);
    expect(await takeCarrySeal(store, NOW + CARRY_SEAL_EVERY_SEC)).toBe(true);
  });

  it("is answered only at the exact addresses, and reads only a box and a key", () => {
    expect(CARRY_FROM).toEqual(["https://portal.bitblocks.network"]);
    expect(CARRY_TO).toEqual(["https://bitportal.network", "https://www.bitportal.network"]);
    const wrap = (m: Record<string, unknown>) => ({ nswp: "nswp-signer", v: 1, id: "c1", ...m });
    expect(readSignerRequest(wrap({ t: "carryReady" }))).toEqual({ t: "carryReady", id: "c1" });
    expect(readSignerRequest(wrap({ t: "carrySeal", to: "a".repeat(64) }))).toEqual({ t: "carrySeal", id: "c1", to: "a".repeat(64) });
    expect(readSignerRequest(wrap({ t: "carrySeal", to: "not a key" }))).toBeNull();
    const box = { senderPublicKey: "b".repeat(64), payload: "x" };
    expect(readSignerRequest(wrap({ t: "carryOpen", sealed: { ...box, extra: 1 } }))).toEqual({ t: "carryOpen", id: "c1", sealed: box });
    expect(readSignerRequest(wrap({ t: "carryOpen", sealed: { senderPublicKey: "nope", payload: "x" } }))).toBeNull();
    expect(readCarried({ senderPublicKey: "b".repeat(64), payload: "y".repeat(4001) })).toBeNull();
  });
});
