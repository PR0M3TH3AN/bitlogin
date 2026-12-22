/** A person's own relays in a password change (docs/relays.md RL3): one more copy, and the old password ended there too. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MockRelay } from "../test-support/mockRelay.js";
import { getPublicKeyHex } from "../crypto/secp256k1.js";
import { registerAccount } from "./create.js";
import { changePassword } from "./changePassword.js";
import { derivePasswordKeys, normalizeLoginName } from "./normalize.js";
import { loginWithPassword } from "./login.js";
import { rebroadcastCapsules } from "./repair.js";

const oldPassword = "an old throwaway password 71";
const newPassword = "a new throwaway password 72";
const locator = async (loginName: string, password: string) => getPublicKeyHex((await derivePasswordKeys(password, normalizeLoginName(loginName))).locatorPrivateKey);

describe("a password change with relays of one's own", () => {
  let shipped: MockRelay[] = [];
  let own: MockRelay[] = [];
  const urls = (list: MockRelay[]) => list.map((relay) => relay.url);
  beforeEach(async () => {
    shipped = await Promise.all([1, 2, 3].map(() => MockRelay.start()));
    own = await Promise.all([1, 2, 3, 4].map(() => MockRelay.start()));
  });
  afterEach(async () => {
    await Promise.all([...shipped, ...own].map((relay) => relay.close()));
  });
  const account = async (loginName: string) => {
    const made = await registerAccount({ loginName, password: oldPassword, vaultRelayUrls: urls(shipped) });
    await rebroadcastCapsules({ relayUrls: urls(own), credentialEvent: made.credentialEvent, recoveryEvent: made.recoveryEvent });
    return made;
  };

  it("that only they took: it fails, and the old password still signs in on a new device", async () => {
    const loginName = "own-relays-only";
    await account(loginName);
    const next = await locator(loginName, newPassword);
    for (const relay of shipped.slice(0, 2)) relay.refusePublishFrom.add(next);
    await expect(changePassword({ loginName, oldPassword, newPassword, vaultRelayUrls: urls([...shipped, ...own]), uncounted: urls(own) })).rejects.toThrow(/still works/u);
    expect((await loginWithPassword({ loginName, password: oldPassword, vaultRelayUrls: urls(shipped) })).everydayPublicKey).toMatch(/^[0-9a-f]{64}$/u);
  }, 60_000);

  it("isn't begun where only they say the new password is free", async () => {
    const loginName = "own-relays-free";
    await account(loginName);
    for (const relay of shipped.slice(0, 2)) relay.refuseConnections = true;
    await expect(changePassword({ loginName, oldPassword, newPassword, vaultRelayUrls: urls([...shipped, ...own]), uncounted: urls(own), timeoutMs: 1500 })).rejects.toThrow(/wasn't changed/u);
  }, 60_000);

  it("reaches them all where the shipped ones take it, and ends the old password also on one that was stopped", async () => {
    const loginName = "own-relays-too";
    await account(loginName);
    const [stopped, ...kept] = own;
    await changePassword({ loginName, oldPassword, newPassword, vaultRelayUrls: urls([...shipped, ...kept]), uncounted: urls(kept), alsoEndedAt: [stopped!.url] });
    const [was, next] = [await locator(loginName, oldPassword), await locator(loginName, newPassword)];
    for (const relay of [...shipped, ...kept]) expect(relay.storedEvents().some((e) => e.pubkey === next)).toBe(true);
    expect(stopped!.storedEvents().some((e) => e.pubkey === next), "no new copy where it was stopped").toBe(false);
    for (const relay of [...shipped, ...own]) await expect(loginWithPassword({ loginName, password: oldPassword, vaultRelayUrls: [relay.url] })).rejects.toThrow();
    expect((await loginWithPassword({ loginName, password: newPassword, vaultRelayUrls: urls(shipped) })).everydayPublicKey).toMatch(/^[0-9a-f]{64}$/u);
  }, 90_000);
});
