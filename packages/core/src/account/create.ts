/** Registration flow (§15). Recovery capsule is built and published before the credential capsule. */
import {
  randomEntropy128,
  randomAccountId,
  randomBytes,
} from "../crypto/random.js";
import { bytesToBase64url, hexToBytes } from "../crypto/encoding.js";
import { wipe } from "../crypto/memory.js";
import { getPublicKeyHex, isValidScalar } from "../crypto/secp256k1.js";
import { decodeNsec } from "../nostr/nip19.js";
import {
  entropyToRecoveryPhrase,
  recoveryPhraseToSeed,
  isValidRecoveryPhrase,
  normalizePhrase,
} from "../crypto/bip39.js";
import {
  deriveEverydayPrivateKey,
  derivePasswordKeys,
  deriveRecoveryKeys,
  normalizeLoginName,
} from "./normalize.js";
import { relaysWrittenTo } from "../nostr/bootstrap.js";
import { RelayPool } from "../nostr/pool.js";
import {
  D_TAG_PASSWORD_CAPSULE,
  D_TAG_RECOVERY_CAPSULE,
  SCHEMA_CREDENTIAL_V1,
  SCHEMA_RECOVERY_V1,
} from "../nostr/kinds.js";
import { buildCredentialCapsuleEvent } from "../capsules/credentialCapsule.js";
import { buildRecoveryCapsuleEvent } from "../capsules/recoveryCapsule.js";
import {
  PROTOCOL_CAPSULE_ENCRYPTION,
  PROTOCOL_PASSWORD_KDF,
  PROTOCOL_RECOVERY_DERIVATION,
  everydayDerivationField,
  vaultRelayHints,
} from "../capsules/types.js";
import type { CredentialPayload, RecoveryPayload } from "../capsules/types.js";
import { publishAndVerify, type PublishVerificationResult } from "./publish.js";
import { checkAddressFree, UNCHECKED_WORDS } from "./freeAddress.js";
import { readCredentialCapsule } from "./capsuleReader.js";
import {
  RegistrationFailedError,
  AccountAlreadyExistsError,
} from "./errors.js";
import type { NostrEvent } from "../nostr/event.js";

export interface RegisterAccountParams {
  loginName: string;
  /** A client-generated credential (§9.2); manual passwords are prohibited in the alpha (§9.3). */
  password: string;
  vaultRelayUrls: string[];
  /**
   * Optional existing everyday identity to wrap instead of generating a fresh one (§28.1, §SF10).
   * A generated identity is derived from the recovery phrase (§11.6) and the phrase alone can
   * rebuild it; an imported one cannot be rebuilt from anything but its own `nsec`, and the
   * capsules record the difference (§12.1). Must be a valid 32-byte secp256k1 scalar; the
   * caller is responsible for decoding an `nsec` first.
   */
  everydayPrivateKey?: Uint8Array;
  /**
   * Optional recovery phrase to make the account from, instead of a fresh one: a guest account's own
   * (docs/guest-accounts.md G6), so that securing it gives an ordinary account whose phrase rebuilds its key, the
   * one the guest already had. Never with `everydayPrivateKey`.
   */
  recoveryPhrase?: string;
  minAcknowledgements?: number;
  timeoutMs?: number;
  /** Testing hook; defaults to the current time. */
  now?: number;
}

export interface RegisterAccountResult {
  normalizedLoginName: string;
  recoveryPhrase: string;
  everydayPrivateKey: Uint8Array;
  everydayPublicKey: string;
  recoveryPublicKey: string;
  locatorPublicKey: string;
  accountId: string;
  /** True when the everyday identity was imported (§SF10) rather than freshly generated. */
  imported: boolean;
  /** True when the recovery phrase alone can rebuild the everyday key (§11.6, §17.6). */
  everydayKeyDerived: boolean;
  /** Connection Vault root (§CV5.2, §CV6): derives the vault identity and connectable-tier record keys. */
  connectionVaultRoot: Uint8Array;
  /** Sudo key (§CV5.2): additional IKM for personal-tier records. Hold only inside a sudo window. */
  vaultSudoKey: Uint8Array;
  credentialEvent: NostrEvent;
  recoveryEvent: NostrEvent;
  credentialPublish: PublishVerificationResult;
  recoveryPublish: PublishVerificationResult;
}

export async function registerAccount(
  params: RegisterAccountParams,
): Promise<RegisterAccountResult> {
  const normalizedLoginName = normalizeLoginName(params.loginName);
  const now = params.now ?? Math.floor(Date.now() / 1000);

  // §15.6 — the credential capsule address is fully determined by login name + password,
  // and is a NIP-33 replaceable event: publishing over one that already exists there would
  // silently destroy that other account's identity binding, with no way back short of its
  // own recovery phrase. Derive the locator early and check before generating anything else
  // for this attempt, so a collision fails fast without discarding a freshly generated
  // recovery phrase or everyday keypair.
  const { locatorPrivateKey, capsuleKey: credentialCapsuleKey } =
    await derivePasswordKeys(params.password, normalizedLoginName);
  try {
    const locatorPublicKey = getPublicKeyHex(locatorPrivateKey);
    // Free only where a quorum answered "nothing here" and no relay that connected was left unfinished; and the
    // capsule is then written only to those that answered (freeAddress.ts, 2026-11-25).
    const free = await checkAddressFree({
      urls: params.vaultRelayUrls,
      timeoutMs: params.timeoutMs,
      read: async (urls, timeoutMs) => {
        const checkPool = new RelayPool(urls, { authPrivateKey: locatorPrivateKey });
        try {
          return await readCredentialCapsule(checkPool, locatorPublicKey, credentialCapsuleKey, timeoutMs);
        } finally {
          checkPool.closeAll();
        }
      },
    });
    // Any validly signed event at this address (decryptable by us or not) required
    // knowing this exact locator private key to publish -- which requires this exact
    // login name + password -- so its mere presence means an account already exists here.
    if (free.state === "taken") {
      throw new AccountAlreadyExistsError();
    }
    if (free.state === "unchecked") {
      throw new RegistrationFailedError(
        `Couldn't check that this login name and password are free: ${UNCHECKED_WORDS[free.why]}. Nothing was registered. Try again in a moment.`,
      );
    }
    const credentialRelayUrls = relaysWrittenTo(free.writeUrls);

    // §15.3 — validate an imported identity before minting any other account secrets.
    const imported = params.everydayPrivateKey !== undefined;
    if (imported && !isValidScalar(params.everydayPrivateKey!)) {
      throw new RegistrationFailedError(
        "The provided key is not a valid secp256k1 private key.",
      );
    }

    // §15.2 — recovery generation happens first so its signed event can be embedded below. A guest's own phrase
    // where one is given (docs/guest-accounts.md G6).
    if (params.recoveryPhrase !== undefined && (imported || !isValidRecoveryPhrase(normalizePhrase(params.recoveryPhrase)))) {
      throw new RegistrationFailedError("That recovery phrase can't make this account.");
    }
    const recoveryPhrase = params.recoveryPhrase !== undefined ? normalizePhrase(params.recoveryPhrase) : entropyToRecoveryPhrase(randomEntropy128());
    const bip39Seed = await recoveryPhraseToSeed(recoveryPhrase);
    let recoveryPrivateKey: Uint8Array;
    let recoveryCapsuleKey: Uint8Array;
    let everydayPrivateKey: Uint8Array;
    try {
      ({ recoveryPrivateKey, capsuleKey: recoveryCapsuleKey } =
        deriveRecoveryKeys(bip39Seed));
      // §11.6 — a generated identity comes from the phrase, so the phrase can
      // rebuild it with no relay's help (§17.6). An imported key stays as given.
      everydayPrivateKey = imported
        ? params.everydayPrivateKey!
        : deriveEverydayPrivateKey(bip39Seed);
    } finally {
      wipe(bip39Seed);
    }
    const everydayKeyDerived = !imported;
    const connectionVaultRoot = randomBytes(32);
    const vaultSudoKey = randomBytes(32);
    let completed = false;
    try {
      const recoveryPublicKey = getPublicKeyHex(recoveryPrivateKey);
      const everydayPublicKey = getPublicKeyHex(everydayPrivateKey);
      const accountId = bytesToBase64url(randomAccountId());

      // Connection Vault roots (§CV5.2): minted at registration so every new
      // account gets the vault for free — the phrase-gated migration ceremony
      // exists only for accounts that predate this field.

      // §15.4 — recovery capsule first, previous_recovery_event_id null (registration is generation 0)
      const recoveryPayload: RecoveryPayload = {
        schema: SCHEMA_RECOVERY_V1,
        account_id: accountId,
        recovery_generation: 0,
        previous_recovery_event_id: null,
        operational_private_key: bytesToBase64url(everydayPrivateKey),
        operational_public_key: everydayPublicKey,
        recovery_public_key: recoveryPublicKey,
        connection_vault_root: bytesToBase64url(connectionVaultRoot),
        vault_sudo_key: bytesToBase64url(vaultSudoKey),
        created_at: now,
        vault_relay_hints: vaultRelayHints(params.vaultRelayUrls),
        protocol: {
          capsule_encryption: PROTOCOL_CAPSULE_ENCRYPTION,
          recovery_derivation: PROTOCOL_RECOVERY_DERIVATION,
          ...everydayDerivationField(everydayKeyDerived),
        },
      };
      const recoveryEvent = await buildRecoveryCapsuleEvent({
        recoveryPrivateKey,
        capsuleKey: recoveryCapsuleKey,
        payload: recoveryPayload,
      });

      // §15.6 — recovery must be durable before a credential capsule that the
      // caller can use is allowed to exist. A failed recovery quorum therefore
      // exits before credential construction or publication.
      const recoveryPool = new RelayPool(relaysWrittenTo(params.vaultRelayUrls), {
        authPrivateKey: recoveryPrivateKey,
      });
      let recoveryPublish: PublishVerificationResult;
      try {
        recoveryPublish = await publishAndVerify(recoveryPool, recoveryEvent, {
          dTag: D_TAG_RECOVERY_CAPSULE,
          minAcks: params.minAcknowledgements,
          timeoutMs: params.timeoutMs,
        });
      } finally {
        recoveryPool.closeAll();
      }
      if (!recoveryPublish.success) {
        throw new RegistrationFailedError(
          "The recovery capsule did not reach the required relay acknowledgement and readback quorum. No login credential was published. Please retry, or add more vault relays.",
        );
      }

      // §15.5 — password path, embedding the now-durable signed recovery event
      // for keyless rebroadcast repair.
      const credentialPayload: CredentialPayload = {
        schema: SCHEMA_CREDENTIAL_V1,
        account_id: accountId,
        generation: 0,
        operational_private_key: bytesToBase64url(everydayPrivateKey),
        operational_public_key: everydayPublicKey,
        recovery_public_key: recoveryPublicKey,
        recovery_capsule_event: recoveryEvent,
        connection_vault_root: bytesToBase64url(connectionVaultRoot),
        created_at: now,
        vault_relay_hints: vaultRelayHints(params.vaultRelayUrls),
        protocol: {
          password_kdf: PROTOCOL_PASSWORD_KDF,
          capsule_encryption: PROTOCOL_CAPSULE_ENCRYPTION,
          recovery_derivation: PROTOCOL_RECOVERY_DERIVATION,
          ...everydayDerivationField(everydayKeyDerived),
        },
      };
      const credentialEvent = await buildCredentialCapsuleEvent({
        locatorPrivateKey,
        capsuleKey: credentialCapsuleKey,
        payload: credentialPayload,
      });

      // Only the relays that answered "nothing here": none that might hold an existing account is written over.
      const credentialPool = new RelayPool(credentialRelayUrls, {
        authPrivateKey: locatorPrivateKey,
      });
      let credentialPublish: PublishVerificationResult;
      try {
        credentialPublish = await publishAndVerify(
          credentialPool,
          credentialEvent,
          {
            dTag: D_TAG_PASSWORD_CAPSULE,
            minAcks: params.minAcknowledgements,
            timeoutMs: params.timeoutMs,
          },
        );
      } finally {
        credentialPool.closeAll();
      }
      if (!credentialPublish.success) {
        throw new RegistrationFailedError(
          "Registration did not reach the required credential acknowledgement and readback quorum. Please retry, or add more vault relays.",
        );
      }

      completed = true;
      return {
        normalizedLoginName,
        recoveryPhrase,
        everydayPrivateKey,
        everydayPublicKey,
        recoveryPublicKey,
        locatorPublicKey,
        accountId,
        imported,
        everydayKeyDerived,
        connectionVaultRoot,
        vaultSudoKey,
        credentialEvent,
        recoveryEvent,
        credentialPublish,
        recoveryPublish,
      };
    } finally {
      wipe(recoveryPrivateKey, recoveryCapsuleKey);
      if (!completed) {
        if (!imported) wipe(everydayPrivateKey);
        wipe(connectionVaultRoot, vaultSudoKey);
      }
    }
  } finally {
    wipe(locatorPrivateKey, credentialCapsuleKey);
  }
}

/**
 * Convenience wrapper for importing an existing Nostr identity (§28.1, §SF10).
 * Accepts an `nsec` (bech32) or 64-char lowercase-hex private key, decodes it,
 * and registers a new BitLogin account (fresh recovery phrase + password)
 * around that key. Everything downstream is identical to a generated account —
 * only the everyday key's origin differs.
 *
 * Honest limitation (§SF10): BitLogin secures its own storage of the key, but
 * copies that already exist elsewhere (extensions, other signers, clipboard
 * history, backups) remain live attack surface outside its reach. If the key
 * may already be compromised, rotate to a fresh identity instead of importing.
 */
export async function importAccount(
  params: Omit<RegisterAccountParams, "everydayPrivateKey"> & {
    nsecOrHex: string;
  },
): Promise<RegisterAccountResult> {
  const { nsecOrHex, ...rest } = params;
  const everydayPrivateKey = decodeEverydayPrivateKey(nsecOrHex);
  return registerAccount({ ...rest, everydayPrivateKey });
}

/** Decodes an `nsec` or 64-char hex string to a validated 32-byte scalar (§SF10). */
export function decodeEverydayPrivateKey(nsecOrHex: string): Uint8Array {
  const trimmed = nsecOrHex.trim();
  let key: Uint8Array;
  if (trimmed.startsWith("nsec1")) {
    key = decodeNsec(trimmed);
  } else if (/^[0-9a-fA-F]{64}$/u.test(trimmed)) {
    key = hexToBytes(trimmed.toLowerCase());
  } else {
    throw new RegistrationFailedError(
      "Enter a valid nsec (nsec1…) or a 64-character hex private key.",
    );
  }
  if (!isValidScalar(key)) {
    throw new RegistrationFailedError(
      "The provided key is not a valid secp256k1 private key.",
    );
  }
  return key;
}
