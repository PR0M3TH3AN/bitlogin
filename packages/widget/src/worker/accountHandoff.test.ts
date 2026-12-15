/**
 * The whole account from a phone (docs/phone-shows-the-code.md W1–W2): sealed for one page's address, opened only
 * there, only of its own purpose, and only whole.
 */
import { describe, expect, it } from "vitest";
import { generatePrivateKey, getPublicKeyHex } from "@bitlogin/core/crypto";
import { NostrSigner } from "@bitlogin/core/account";
import type { NostrEvent } from "@bitlogin/core/nostr";
import { ACCOUNT_PURPOSE, readAccount, sealAccount } from "./accountHandoff.js";
import { sealHandoff } from "./handoff.js";

const PAGE = "https://bitlogin.network";
const event = (id: string): NostrEvent => ({ id, pubkey: "a".repeat(64), created_at: 1, kind: 30078, tags: [], content: "", sig: "b".repeat(128) });
const account = () => ({
  everydayPrivateKey: generatePrivateKey(),
  accountId: "acct-1",
  recoveryPublicKey: "c".repeat(64),
  activeCredentialEvent: event("cred"),
  activeRecoveryEvent: event("rec"),
  connectionVaultRoot: generatePrivateKey(),
  vaultEnabled: true,
  everydayKeyDerived: true
});
const open = (sealed: { senderPublicKey: string; payload: string }, key: Uint8Array) => new NostrSigner(key.slice()).nip44Decrypt(sealed.senderPublicKey, sealed.payload);

describe("the whole account, sealed for one page", () => {
  it("opens at its own page, with every part of the session and nothing more", () => {
    const page = generatePrivateKey();
    const data = account();
    const sealed = sealAccount(data, getPublicKeyHex(page), PAGE, 1000);
    const plain = open(sealed, page);
    expect(JSON.parse(plain)).toMatchObject({ purpose: ACCOUNT_PURPOSE, site: PAGE, at: 1000 });
    expect(plain).not.toMatch(/password|phrase|passkey/u);
    const got = readAccount(plain, PAGE);
    expect(getPublicKeyHex(got.everydayPrivateKey)).toBe(getPublicKeyHex(data.everydayPrivateKey));
    expect(got).toMatchObject({ accountId: "acct-1", recoveryPublicKey: "c".repeat(64), vaultEnabled: true, everydayKeyDerived: true });
    expect(Array.from(got.connectionVaultRoot!)).toEqual(Array.from(data.connectionVaultRoot));
  });

  it("is refused at another address", () => {
    const page = generatePrivateKey();
    const plain = open(sealAccount(account(), getPublicKeyHex(page), PAGE, 1000), page);
    expect(() => readAccount(plain, "https://login.bitportal.network")).toThrow("another address");
    expect(() => readAccount(plain, "https://bitlogin.network.evil.example")).toThrow("another address");
  });

  it("can't be opened by any key but the page's", () => {
    const sealed = sealAccount(account(), getPublicKeyHex(generatePrivateKey()), PAGE, 1000);
    expect(() => open(sealed, generatePrivateKey())).toThrow();
  });

  it("is never a site's hand-off, and a site's hand-off is never it", () => {
    const page = generatePrivateKey();
    const site = sealHandoff(generatePrivateKey(), getPublicKeyHex(page), generatePrivateKey(), undefined, { site: PAGE, remember: true });
    expect(() => readAccount(open(site, page), PAGE)).toThrow("isn't a sign-in for this page");
  });

  it("refuses a part missing, and an address that isn't one", () => {
    const page = generatePrivateKey();
    const plain = JSON.parse(open(sealAccount(account(), getPublicKeyHex(page), PAGE, 1), page)) as Record<string, unknown>;
    for (const gone of ["key", "accountId", "recoveryPublicKey", "activeCredentialEvent", "activeRecoveryEvent"]) {
      const less = { ...plain };
      delete less[gone];
      expect(() => readAccount(JSON.stringify(less), PAGE)).toThrow("isn't a sign-in");
    }
    expect(() => sealAccount(account(), getPublicKeyHex(page), "https://bitlogin.network/connect/", 1)).toThrow("not a page's address");
  });
});
