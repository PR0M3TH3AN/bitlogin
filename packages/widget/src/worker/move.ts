/**
 * Bringing BitLogin's sign-ins from bitlogin.network to login.bitportal.network, once, at the person's press
 * (docs/one-site-login.md). BitLogin at an address under bitportal.network is first-party in every bitportal.network
 * world, in every browser: nothing kept apart, nothing to ask for. Its store starts empty; this fills it from
 * bitlogin.network's, sealed from one of BitLogin's own workers to the other.
 */
import { readUnsavedWords, type CachedSessionData } from "./sessionCache.js";
import type { NostrEvent } from "@bitlogin/core/nostr";
import { isLocalAddress } from "../embedded/permissions.js";

/** The address sign-ins are brought to, and the one they are brought from. */
export const MOVE_TO = "https://login.bitportal.network";
export const MOVE_FROM = "https://bitlogin.network";
/** The family whose worlds the new address serves: its guest and its grants come too. */
export const MOVE_FAMILY = "bitportal.network";
/** Kept at the new address once something was brought, so it is offered once. */
export const MOVED_KEY = "bitlogin:moved-in:v1";

/** Whether `here` takes sign-ins brought from BitLogin's other address: the new address, or a local copy. */
export const takesMove = (here: string): boolean => here === MOVE_TO || isLocalAddress(here);

/** Whether sign-ins kept at `from` may be sealed for `to`: only bitlogin.network for the new address, or two local copies. */
export const mayMoveTo = (from: string, to: unknown): boolean => typeof to === "string" && ((from === MOVE_FROM && to === MOVE_TO) || (isLocalAddress(from) && isLocalAddress(to) && from !== to));

const toHex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const fromHex = (v: unknown): Uint8Array | null => (typeof v === "string" && /^[0-9a-f]{64}$/u.test(v) ? Uint8Array.from(v.match(/.{2}/gu)!, (pair) => Number.parseInt(pair, 16)) : null);
const isEvent = (e: unknown): e is NostrEvent => !!e && typeof e === "object" && typeof (e as { id?: unknown }).id === "string";

/** A sign-in as it is sealed for the other address. The caller wipes the data it gave. */
export function sessionToCarry(data: CachedSessionData): Record<string, unknown> {
  return {
    key: toHex(data.everydayPrivateKey),
    accountId: data.accountId,
    recoveryPublicKey: data.recoveryPublicKey,
    activeCredentialEvent: data.activeCredentialEvent,
    activeRecoveryEvent: data.activeRecoveryEvent,
    ...(data.connectionVaultRoot ? { vaultRoot: toHex(data.connectionVaultRoot) } : {}),
    ...(typeof data.vaultEnabled === "boolean" ? { vaultEnabled: data.vaultEnabled } : {}),
    ...(typeof data.everydayKeyDerived === "boolean" ? { everydayKeyDerived: data.everydayKeyDerived } : {}),
    ...(data.unsavedWords ? { unsavedWords: data.unsavedWords } : {})
  };
}

/** A sealed sign-in read back, or null for anything that isn't one. The caller wipes what it gets. */
export function sessionFromCarry(input: unknown): CachedSessionData | null {
  if (!input || typeof input !== "object") return null;
  const p = input as Record<string, unknown>;
  const everyday = fromHex(p.key);
  if (!everyday) return null;
  if (typeof p.accountId !== "string" || typeof p.recoveryPublicKey !== "string" || !isEvent(p.activeCredentialEvent) || !isEvent(p.activeRecoveryEvent)) {
    everyday.fill(0);
    return null;
  }
  const root = fromHex(p.vaultRoot);
  const words = readUnsavedWords(p.unsavedWords);
  return {
    everydayPrivateKey: everyday,
    accountId: p.accountId,
    recoveryPublicKey: p.recoveryPublicKey,
    activeCredentialEvent: p.activeCredentialEvent,
    activeRecoveryEvent: p.activeRecoveryEvent,
    ...(root ? { connectionVaultRoot: root } : {}),
    ...(typeof p.vaultEnabled === "boolean" ? { vaultEnabled: p.vaultEnabled } : {}),
    ...(typeof p.everydayKeyDerived === "boolean" ? { everydayKeyDerived: p.everydayKeyDerived } : {}),
    ...(words ? { unsavedWords: words } : {})
  };
}

export const lockKeyToCarry = toHex;
export const lockKeyFromCarry = fromHex;
