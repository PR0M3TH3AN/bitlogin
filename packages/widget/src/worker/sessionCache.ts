/**
 * Local "stay signed in" cache (§21) -- lets a page reload restore the active
 * identity without re-running Argon2id + a relay quorum read (both
 * deliberately expensive, exactly the wrong tradeoff for something that
 * should happen on every navigation). Scoped by IndexedDB's own per-origin
 * isolation, same boundary a NIP-07 extension's own storage already relies
 * on -- one site's cached session is never visible to another.
 *
 * The session record is AES-GCM encrypted with a non-extractable CryptoKey
 * retained by IndexedDB. That keeps page-to-page restore seamless while
 * avoiding a raw everyday private key in application-readable storage. This
 * is protection at rest, not a substitute for CSP: active same-origin script
 * can still ask the browser to use the key and must never be untrusted.
 */
import type { KeyValueStore } from "@bitlogin/core/storage";
import type { NostrEvent } from "@bitlogin/core/nostr";

const SESSION_KEY = "bitlogin:session:v1";
const SESSION_DEVICE_KEY = "bitlogin:session-device-key:v1";

/** What the step that shows a new account's 12 words needs, should its page be closed before they are saved. */
export interface UnsavedWords {
  phrase: string;
  /** What the person signs in with, for the file they save. */
  loginName?: string;
  /** The account is a passkey's: its file names the passkey, not a login name. */
  passkey?: true;
  /** The key was brought in, so the words alone don't rebuild it. */
  imported?: true;
}
export function readUnsavedWords(input: unknown): UnsavedWords | null {
  const w = input as Partial<UnsavedWords> | null | undefined;
  if (!w || typeof w !== "object" || typeof w.phrase !== "string" || !/^[a-z]{3,8}(?: [a-z]{3,8}){11}$/u.test(w.phrase)) return null;
  const name = typeof w.loginName === "string" && w.loginName.length <= 64 ? w.loginName : "";
  return { phrase: w.phrase, ...(name ? { loginName: name } : {}), ...(w.passkey === true ? { passkey: true } : {}), ...(w.imported === true ? { imported: true } : {}) };
}

export interface CachedSessionData {
  everydayPrivateKey: Uint8Array;
  accountId: string;
  recoveryPublicKey: string;
  activeCredentialEvent: NostrEvent;
  activeRecoveryEvent: NostrEvent;
  /** Connection Vault root (§CV5.2). Same sensitivity class as the everyday
   *  key, cached under the same encrypted-at-rest tradeoff. The SUDO key is
   *  deliberately never cached: re-obtaining it is the sudo ceremony. */
  connectionVaultRoot?: Uint8Array;
  /** False when the logged-in capsule definitively carried no vault root, so
   *  a restored session can tell "account predates the vault" apart from
   *  "root missing because this cache entry predates the field". */
  vaultEnabled?: boolean;
  /** The capsule's hint that the recovery phrase alone rebuilds this identity
   *  (spec §12.1). Absent in cache entries written before the field existed. */
  everydayKeyDerived?: boolean;
  /** When this account was made in this browser, in unix seconds. Absent for one signed in to or brought in. */
  madeAt?: number;
  /** The recovery phrase of an account made here, until the person has said they saved it. */
  unsavedWords?: UnsavedWords;
}

interface PlainSession {
  everydayPrivateKeyHex: string;
  accountId: string;
  recoveryPublicKey: string;
  activeCredentialEvent: NostrEvent;
  activeRecoveryEvent: NostrEvent;
  connectionVaultRootHex?: string;
  vaultEnabled?: boolean;
  everydayKeyDerived?: boolean;
  /** When this account was made in this browser, in unix seconds. Absent for one signed in to or brought in. */
  madeAt?: number;
  /** The recovery phrase of an account made here, until the person has said they saved it. */
  unsavedWords?: UnsavedWords;
}

interface EncryptedSession {
  v: 2;
  iv: string;
  ciphertext: string;
}

/**
 * With the optional lock on (lock.ts, spec §21.5), the v2 record above is
 * sealed once more, under the lock key. Both layers are needed to read it:
 * the device key, which never leaves this browser profile, and the lock
 * key, which is in memory only while the user has unlocked.
 */
interface LockedSession {
  v: 3;
  iv: string;
  ciphertext: string;
}

function isLockedSession(value: unknown): value is LockedSession {
  return Boolean(value && typeof value === "object" && (value as LockedSession).v === 3 && typeof (value as LockedSession).iv === "string" && typeof (value as LockedSession).ciphertext === "string");
}

async function lockAes(lockKey: Uint8Array, usage: "encrypt" | "decrypt"): Promise<CryptoKey> {
  if (lockKey.length !== 32) throw new Error("Not a lock key.");
  return crypto.subtle.importKey("raw", toArrayBuffer(lockKey), "AES-GCM", false, [usage]);
}

/** What is cached: nothing, a session that can be restored, or one sealed under the lock. */
export async function cachedSessionState(store: SessionStore, slot: string = SESSION_KEY): Promise<"none" | "open" | "locked"> {
  try {
    const raw = await store.get(slot);
    if (!raw) return "none";
    const parsed = JSON.parse(raw) as unknown;
    return isLockedSession(parsed) ? "locked" : isEncryptedSession(parsed) ? "open" : "none";
  } catch {
    return "none";
  }
}

interface DeviceKeyStore {
  getOrCreateDeviceKey(key: string): Promise<CryptoKey>;
  deleteDeviceKey(key: string): Promise<void>;
}

type SessionStore = KeyValueStore & Partial<DeviceKeyStore>;

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function isEncryptedSession(value: unknown): value is EncryptedSession {
  return Boolean(
    value &&
      typeof value === "object" &&
      (value as EncryptedSession).v === 2 &&
      typeof (value as EncryptedSession).iv === "string" &&
      typeof (value as EncryptedSession).ciphertext === "string"
  );
}

export async function saveCachedSession(store: SessionStore, data: CachedSessionData, lockKey?: Uint8Array | null, slot: string = SESSION_KEY): Promise<void> {
  const stored: PlainSession = {
    everydayPrivateKeyHex: Array.from(data.everydayPrivateKey, (byte) => byte.toString(16).padStart(2, "0")).join(""),
    accountId: data.accountId,
    recoveryPublicKey: data.recoveryPublicKey,
    activeCredentialEvent: data.activeCredentialEvent,
    activeRecoveryEvent: data.activeRecoveryEvent,
    ...(data.connectionVaultRoot
      ? {
          connectionVaultRootHex: Array.from(data.connectionVaultRoot, (byte) =>
            byte.toString(16).padStart(2, "0")
          ).join("")
        }
      : {}),
    ...(data.vaultEnabled !== undefined ? { vaultEnabled: data.vaultEnabled } : {}),
    ...(data.everydayKeyDerived !== undefined ? { everydayKeyDerived: data.everydayKeyDerived } : {}),
    ...(data.madeAt ? { madeAt: data.madeAt } : {}),
    ...(data.unsavedWords ? { unsavedWords: data.unsavedWords } : {})
  };
  // Best-effort: a full disk or a browser blocking IndexedDB (some private-
  // browsing modes) shouldn't break the login/register/rotate call that
  // triggered this -- it just means the next page load asks for credentials
  // again, exactly like today.
  try {
    if (typeof store.getOrCreateDeviceKey !== "function") {
      // Never retain the legacy plaintext format when secure key storage is
      // unavailable (for example, an old/private browser implementation).
      await store.delete(slot);
      return;
    }
    const key = await store.getOrCreateDeviceKey(SESSION_DEVICE_KEY);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const plaintext = new TextEncoder().encode(JSON.stringify(stored));
    const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext);
    const encrypted: EncryptedSession = {
      v: 2,
      iv: toBase64(iv),
      ciphertext: toBase64(new Uint8Array(ciphertext))
    };
    if (!lockKey) {
      await store.set(slot, JSON.stringify(encrypted));
      return;
    }
    // The lock is on: the record is sealed once more, under the lock key.
    const lockIv = crypto.getRandomValues(new Uint8Array(12));
    const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv: lockIv }, await lockAes(lockKey, "encrypt"), new TextEncoder().encode(JSON.stringify(encrypted)));
    const locked: LockedSession = { v: 3, iv: toBase64(lockIv), ciphertext: toBase64(new Uint8Array(sealed)) };
    await store.set(slot, JSON.stringify(locked));
  } catch {
    // With the lock on, a session that could not be sealed is not left behind unsealed.
    if (lockKey) await store.delete(slot).catch(() => {});
  }
}

/**
 * The cached session, or null where there is none or it can't be read. `failed`, where given, is told the name of the
 * error that kept a cached session from being read (2026-12-03: a worker whose storage connection had died read every
 * session as none, and nothing said so). An error's name only: never a key, a value or a message.
 */
export async function loadCachedSession(store: SessionStore, lockKey?: Uint8Array | null, slot: string = SESSION_KEY, failed?: (name: string) => void): Promise<CachedSessionData | null> {
  let raw: string | undefined;
  try {
    raw = await store.get(slot);
  } catch (error) {
    failed?.(errorName(error));
    return null;
  }
  if (!raw) return null;
  try {
    let encrypted = JSON.parse(raw) as unknown;
    if (isLockedSession(encrypted)) {
      // Sealed under the lock. Without the lock key it stays where it is: it is not "no session", and it is
      // never removed for being unreadable. With the wrong key it is unreadable, and stays too.
      if (!lockKey) return null;
      const inner = await crypto.subtle.decrypt({ name: "AES-GCM", iv: toArrayBuffer(fromBase64(encrypted.iv)) }, await lockAes(lockKey, "decrypt"), toArrayBuffer(fromBase64(encrypted.ciphertext)));
      encrypted = JSON.parse(new TextDecoder().decode(inner)) as unknown;
    }
    if (!isEncryptedSession(encrypted) || typeof store.getOrCreateDeviceKey !== "function") {
      // A v1 record contains a plaintext private key. Remove it rather than
      // silently preserving the insecure cache; the user can sign in once.
      await store.delete(slot);
      return null;
    }
    const key = await store.getOrCreateDeviceKey(SESSION_DEVICE_KEY);
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: toArrayBuffer(fromBase64(encrypted.iv)) },
      key,
      toArrayBuffer(fromBase64(encrypted.ciphertext))
    );
    const parsed = JSON.parse(new TextDecoder().decode(plaintext)) as Partial<PlainSession>;
    if (
      typeof parsed.everydayPrivateKeyHex !== "string" ||
      typeof parsed.accountId !== "string" ||
      typeof parsed.recoveryPublicKey !== "string" ||
      !parsed.activeCredentialEvent ||
      !parsed.activeRecoveryEvent
    ) {
      return null;
    }
    return {
      everydayPrivateKey: Uint8Array.from(
        parsed.everydayPrivateKeyHex.match(/.{1,2}/g) || [],
        (pair) => Number.parseInt(pair, 16)
      ),
      accountId: parsed.accountId,
      recoveryPublicKey: parsed.recoveryPublicKey,
      activeCredentialEvent: parsed.activeCredentialEvent,
      activeRecoveryEvent: parsed.activeRecoveryEvent,
      ...(typeof parsed.connectionVaultRootHex === "string"
        ? {
            connectionVaultRoot: Uint8Array.from(
              parsed.connectionVaultRootHex.match(/.{1,2}/g) || [],
              (pair) => Number.parseInt(pair, 16)
            )
          }
        : {}),
      ...(typeof parsed.vaultEnabled === "boolean" ? { vaultEnabled: parsed.vaultEnabled } : {}),
      ...(typeof parsed.everydayKeyDerived === "boolean" ? { everydayKeyDerived: parsed.everydayKeyDerived } : {}),
      ...(typeof parsed.madeAt === "number" ? { madeAt: parsed.madeAt } : {}),
      ...(readUnsavedWords(parsed.unsavedWords) ? { unsavedWords: readUnsavedWords(parsed.unsavedWords)! } : {})
    };
  } catch (error) {
    // Corrupt or unrecognized cache entry -- treat as "no session," not an error.
    failed?.(errorName(error));
    return null;
  }
}

function errorName(error: unknown): string {
  return error instanceof Error && /^[A-Za-z]{1,40}$/u.test(error.name) ? error.name : "Error";
}

/**
 * Where a kept account's session lives (docs/account-switching.md): a slot of its own beside the active one, in
 * the same form and under the same device key, and sealed under the lock where the lock is on.
 */
export const KEPT_SESSION_PREFIX = "bitlogin:kept-session:v1:";
export const keptSlot = (pubkey: string): string => KEPT_SESSION_PREFIX + pubkey;

/** Remove one slot and leave the device key: other accounts are kept under it. */
export async function clearSessionSlot(store: SessionStore, slot: string = SESSION_KEY): Promise<void> {
  try {
    await store.delete(slot);
  } catch {
    // ignore
  }
}

export async function clearCachedSession(store: SessionStore): Promise<void> {
  try {
    await store.delete(SESSION_KEY);
    if (typeof store.deleteDeviceKey === "function") {
      await store.deleteDeviceKey(SESSION_DEVICE_KEY);
    }
  } catch {
    // ignore
  }
}
