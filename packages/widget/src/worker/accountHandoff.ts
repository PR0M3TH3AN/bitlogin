/**
 * The whole account, from a phone to BitLogin's own page on another device (docs/phone-shows-the-code.md W1–W6; the
 * owner, 2026-12-15: "The whole account"). What is sealed is what BitLogin already moves between its own workers when
 * a panel's sign-in is brought onto its own storage (`liftSessionSeal`), under a purpose of its own, and the address of
 * the page it is for. No password, recovery phrase or passkey is in it.
 */
import { NostrSigner } from "@bitlogin/core/account";
import { generatePrivateKey } from "@bitlogin/core/crypto";
import type { NostrEvent } from "@bitlogin/core/nostr";
import { cleanOrigin } from "../embedded/policy.js";

export const ACCOUNT_PURPOSE = "bitlogin:account-handoff:v1";

export interface WholeAccount {
  everydayPrivateKey: Uint8Array;
  accountId: string;
  recoveryPublicKey: string;
  activeCredentialEvent: NostrEvent;
  activeRecoveryEvent: NostrEvent;
  connectionVaultRoot?: Uint8Array | null;
  vaultEnabled?: boolean;
  everydayKeyDerived?: boolean;
}

const HEX64 = /^[0-9a-f]{64}$/u;
const toHex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const fromHex = (v: unknown): Uint8Array | null => (typeof v === "string" && HEX64.test(v) ? Uint8Array.from(v.match(/.{2}/gu)!, (pair) => Number.parseInt(pair, 16)) : null);
const isEvent = (e: unknown): e is NostrEvent => !!e && typeof e === "object" && typeof (e as { id?: unknown }).id === "string" && typeof (e as { pubkey?: unknown }).pubkey === "string";

/** Sealed from a throwaway sender to `to`, for the page at `site`. The sender's key is wiped before this returns. */
export function sealAccount(data: WholeAccount, to: string, site: string, nowSec: number): { senderPublicKey: string; payload: string } {
  if (!HEX64.test(to)) throw new Error("No key to seal to.");
  if (cleanOrigin(site) !== site) throw new Error("That is not a page's address.");
  const sender = generatePrivateKey();
  try {
    const sealer = new NostrSigner(sender.slice());
    const plain = JSON.stringify({
      purpose: ACCOUNT_PURPOSE,
      site,
      at: Math.floor(nowSec),
      key: toHex(data.everydayPrivateKey),
      accountId: data.accountId,
      recoveryPublicKey: data.recoveryPublicKey,
      activeCredentialEvent: data.activeCredentialEvent,
      activeRecoveryEvent: data.activeRecoveryEvent,
      ...(data.connectionVaultRoot ? { vaultRoot: toHex(data.connectionVaultRoot) } : {}),
      ...(typeof data.vaultEnabled === "boolean" ? { vaultEnabled: data.vaultEnabled } : {}),
      ...(typeof data.everydayKeyDerived === "boolean" ? { everydayKeyDerived: data.everydayKeyDerived } : {})
    });
    return { senderPublicKey: sealer.getPublicKey(), payload: sealer.nip44Encrypt(to, plain) };
  } finally {
    sender.fill(0);
  }
}

/**
 * The account, read from what the opener's key decrypted: only of this purpose, only for the page at `here`, and only
 * whole. Anything else is refused in words, and nothing of it is kept.
 */
export function readAccount(plain: string, here: string): WholeAccount {
  let p: Record<string, unknown>;
  try {
    p = JSON.parse(plain) as Record<string, unknown>;
  } catch {
    throw new Error("That isn't a sign-in.");
  }
  if (p.purpose !== ACCOUNT_PURPOSE) throw new Error("That isn't a sign-in for this page.");
  if (p.site !== here) throw new Error("That sign-in is for another address.");
  const key = fromHex(p.key);
  if (!key || typeof p.accountId !== "string" || typeof p.recoveryPublicKey !== "string" || !HEX64.test(p.recoveryPublicKey) || !isEvent(p.activeCredentialEvent) || !isEvent(p.activeRecoveryEvent)) {
    if (key) key.fill(0);
    throw new Error("That isn't a sign-in.");
  }
  const root = fromHex(p.vaultRoot);
  return {
    everydayPrivateKey: key,
    accountId: p.accountId,
    recoveryPublicKey: p.recoveryPublicKey,
    activeCredentialEvent: p.activeCredentialEvent,
    activeRecoveryEvent: p.activeRecoveryEvent,
    ...(root ? { connectionVaultRoot: root } : {}),
    ...(typeof p.vaultEnabled === "boolean" ? { vaultEnabled: p.vaultEnabled } : {}),
    everydayKeyDerived: p.everydayKeyDerived === true
  };
}
