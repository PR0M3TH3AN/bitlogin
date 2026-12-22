/** Known-password change: mandatory tombstone + NIP-09 deletion of the old locator (§18.1). */
import { getPublicKeyHex } from "../crypto/secp256k1.js";
import { derivePasswordKeys, normalizeLoginName } from "./normalize.js";
import { nextCreatedAt } from "./timestamp.js";
import { UNCOUNTED_VAULT_RELAYS, relaysWrittenTo } from "../nostr/bootstrap.js";
import { RelayPool, countAcknowledgements } from "../nostr/pool.js";
import {
  D_TAG_PASSWORD_CAPSULE,
  KIND_APP_DATA,
  SCHEMA_CREDENTIAL_V1,
} from "../nostr/kinds.js";
import { readCredentialCapsule } from "./capsuleReader.js";
import {
  buildCredentialCapsuleEvent,
  buildCredentialTombstoneEvent,
} from "../capsules/credentialCapsule.js";
import { buildDeletionRequest } from "../nostr/nip09.js";
import {
  PROTOCOL_CAPSULE_ENCRYPTION,
  PROTOCOL_PASSWORD_KDF,
  PROTOCOL_RECOVERY_DERIVATION,
  everydayDerivationField,
  vaultRelayHints,
  isEverydayKeyDerived,
} from "../capsules/types.js";
import type { CredentialPayload } from "../capsules/types.js";
import { publishAndVerify, type PublishVerificationResult } from "./publish.js";
import { checkAddressFree, UNCHECKED_WORDS } from "./freeAddress.js";
import {
  AccountAlreadyExistsError,
  AccountNotFoundError,
  RegistrationFailedError,
  RollbackDetectedError,
} from "./errors.js";
import { getHighWaterMark, raiseHighWaterMark } from "./highWaterMark.js";
import {
  InMemoryKeyValueStore,
  type KeyValueStore,
} from "../storage/interface.js";
import type { NostrEvent } from "../nostr/event.js";

export interface ChangePasswordParams {
  loginName: string;
  oldPassword: string;
  newPassword: string;
  vaultRelayUrls: string[];
  /** Relays the new copy is not sent to (RESTING_VAULT_RELAYS where not given). They are asked, and tombstoned, all the same. */
  notWrittenTo?: readonly string[];
  /**
   * The person's own relays among `vaultRelayUrls`. A new device doesn't look there, so their copy is one more, as
   * BitRelay's is: never one of those needed before the old password is ended, nor their "nothing here" an answer.
   */
  uncounted?: readonly string[];
  /** Relays asked nothing and sent nothing but the end of the old password: ones the person stopped using. */
  alsoEndedAt?: readonly string[];
  /** The account signed in: a login name and password that open another one are refused, and nothing is changed. */
  expectPublicKey?: string;
  store?: KeyValueStore;
  minAcknowledgements?: number;
  timeoutMs?: number;
  now?: number;
  /** See {@link RollbackDetectedError} and the equivalent option on `LoginParams` (§16.2 step 6). */
  acknowledgeRollback?: boolean;
}

export interface ChangePasswordResult {
  normalizedLoginName: string;
  oldLocatorPublicKey: string;
  newLocatorPublicKey: string;
  newGeneration: number;
  /** Carried forward unchanged from the old capsule (§14.1: rotation never touches the recovery capsule). */
  recoveryPublicKey: string;
  recoveryCapsuleEvent: NostrEvent;
  newCredentialEvent: NostrEvent;
  tombstoneEvent: NostrEvent;
  deletionRequestEvent: NostrEvent;
  newCredentialPublish: PublishVerificationResult;
  tombstoneAcknowledgedCount: number;
  deletionAcknowledgedCount: number;
}

export async function changePassword(
  params: ChangePasswordParams,
): Promise<ChangePasswordResult> {
  const now = params.now ?? Math.floor(Date.now() / 1000);
  const normalizedLoginName = normalizeLoginName(params.loginName);

  const oldKeys = await derivePasswordKeys(
    params.oldPassword,
    normalizedLoginName,
  );
  const oldLocatorPublicKey = getPublicKeyHex(oldKeys.locatorPrivateKey);

  const uncounted = [...UNCOUNTED_VAULT_RELAYS, ...(params.uncounted ?? [])];
  const readPool = new RelayPool(params.vaultRelayUrls, {
    extras: uncounted,
    authPrivateKey: oldKeys.locatorPrivateKey,
  });
  let readResult;
  try {
    readResult = await readCredentialCapsule(
      readPool,
      oldLocatorPublicKey,
      oldKeys.capsuleKey,
      params.timeoutMs,
    );
  } finally {
    readPool.closeAll();
  }
  if (!readResult.quorumMet) throw new AccountNotFoundError("quorum-not-met");
  if (!readResult.best) {
    throw new AccountNotFoundError(
      readResult.candidates.length > 0
        ? "no-valid-candidate"
        : "no-matching-event",
    );
  }
  const oldPayload = readResult.best.payload!;
  const oldEvent = readResult.best.event;
  if (params.expectPublicKey !== undefined && oldPayload.operational_public_key !== params.expectPublicKey) {
    throw new RegistrationFailedError("That login name and password belong to another account. Nothing was changed.");
  }

  // §16.2 step 6: the "old password" supplied here derives its own locator address, distinct
  // from any other password's -- if this device has already seen a newer generation than what
  // that address reports, the safe assumption is that this password itself is stale (already
  // rotated away elsewhere) and a relay is simply replaying its last-known capsule, not that
  // this is a legitimate in-progress rotation.
  const store = params.store ?? new InMemoryKeyValueStore();
  const hwm = await getHighWaterMark(store, oldPayload.operational_public_key);
  if (oldPayload.generation < hwm.generation && !params.acknowledgeRollback) {
    throw new RollbackDetectedError(hwm.generation, oldPayload.generation);
  }

  const newKeys = await derivePasswordKeys(
    params.newPassword,
    normalizedLoginName,
  );
  const newLocatorPublicKey = getPublicKeyHex(newKeys.locatorPrivateKey);

  // §15.6/§18.1 — the new locator address is a NIP-33 replaceable event too, fully
  // determined by login name + the chosen new password. If some other account already
  // exists there (this login name rotated to a password that happens to already be
  // registered under it), publishing would silently destroy that other account exactly
  // like an unchecked registration would.
  // As at registration (freeAddress.ts, 2026-11-25): the new password's address is free only where a quorum answered
  // "nothing here" and no relay that connected was left unfinished; the new capsule goes only to those.
  const free = await checkAddressFree({
    urls: params.vaultRelayUrls,
    uncounted,
    timeoutMs: params.timeoutMs,
    read: async (urls, timeoutMs) => {
      const newLocatorCheckPool = new RelayPool(urls, { authPrivateKey: newKeys.locatorPrivateKey, extras: uncounted });
      try {
        return await readCredentialCapsule(newLocatorCheckPool, newLocatorPublicKey, newKeys.capsuleKey, timeoutMs);
      } finally {
        newLocatorCheckPool.closeAll();
      }
    },
  });
  if (free.state === "taken") {
    throw new AccountAlreadyExistsError(
      "Another account is already registered with this login name and the new password you chose. Pick a different new password.",
    );
  }
  if (free.state === "unchecked") {
    throw new RegistrationFailedError(
      `Couldn't check that the new password is free under this login name: ${UNCHECKED_WORDS[free.why]}. Your password wasn't changed. Try again in a moment.`,
    );
  }
  // The old capsule's tombstone, below, goes everywhere: a relay no longer written to must not keep an old password working.
  const newCredentialRelayUrls = relaysWrittenTo(free.writeUrls, params.notWrittenTo);

  const newGeneration = oldPayload.generation + 1;

  const newPayload: CredentialPayload = {
    schema: SCHEMA_CREDENTIAL_V1,
    account_id: oldPayload.account_id,
    generation: newGeneration,
    operational_private_key: oldPayload.operational_private_key,
    operational_public_key: oldPayload.operational_public_key,
    recovery_public_key: oldPayload.recovery_public_key,
    recovery_capsule_event: oldPayload.recovery_capsule_event,
    // Carry only the session root. A legacy credential may contain the sudo
    // key, but rotation deliberately scrubs it; personal-tier access remains
    // phrase-gated through the recovery capsule.
    ...(oldPayload.connection_vault_root !== undefined
      ? { connection_vault_root: oldPayload.connection_vault_root }
      : {}),
    created_at: now,
    vault_relay_hints: vaultRelayHints(params.vaultRelayUrls),
    protocol: {
      password_kdf: PROTOCOL_PASSWORD_KDF,
      capsule_encryption: PROTOCOL_CAPSULE_ENCRYPTION,
      recovery_derivation: PROTOCOL_RECOVERY_DERIVATION,
      ...everydayDerivationField(isEverydayKeyDerived(oldPayload)),
    },
  };
  const newCredentialEvent = await buildCredentialCapsuleEvent({
    locatorPrivateKey: newKeys.locatorPrivateKey,
    capsuleKey: newKeys.capsuleKey,
    payload: newPayload,
  });

  // Only the relays that answered "nothing here" at the new address.
  const newPool = new RelayPool(newCredentialRelayUrls, {
    extras: uncounted,
    authPrivateKey: newKeys.locatorPrivateKey,
  });
  const newCredentialPublish = await publishAndVerify(
    newPool,
    newCredentialEvent,
    {
      dTag: D_TAG_PASSWORD_CAPSULE,
      minAcks: params.minAcknowledgements,
      timeoutMs: params.timeoutMs,
      uncounted,
    },
  );
  newPool.closeAll();

  // ORDERING IS A SAFETY PROPERTY, not a style choice. The tombstone below
  // DESTROYS the old capsule; publishing it before confirming the new one is
  // durable can leave an account with NEITHER password working -- the new
  // capsule missing quorum while the tombstone lands, recoverable only by
  // phrase. A partially hostile relay set can induce that deliberately
  // (accept the tombstone, drop the new capsule). Failing here instead leaves
  // the OLD password working and the rotation simply retryable, which is the
  // strictly safer end state.
  if (!newCredentialPublish.success) {
    throw new RegistrationFailedError(
      "Your password wasn't changed: too few relays kept the new one. Your existing password still works. Please retry.",
    );
  }

  // §18.1 steps 4-5: mandatory tombstone + NIP-09 deletion at the OLD locator address.
  const tombstoneEvent = buildCredentialTombstoneEvent({
    oldLocatorPrivateKey: oldKeys.locatorPrivateKey,
    createdAt: nextCreatedAt(oldEvent.created_at, now),
  });
  const deletionRequestEvent = buildDeletionRequest({
    privateKey: oldKeys.locatorPrivateKey,
    eventIdToDelete: oldEvent.id,
    deletedEventKind: KIND_APP_DATA,
    createdAt: now,
  });

  // Every relay given its whole time here, an extra copy too: where this doesn't arrive, the old password still works.
  const oldPool = new RelayPool([...new Set([...params.vaultRelayUrls, ...(params.alsoEndedAt ?? [])])], {
    extras: [],
    authPrivateKey: oldKeys.locatorPrivateKey,
  });
  const [tombstoneOutcomes, deletionOutcomes] = await Promise.all([
    oldPool.publishAll(tombstoneEvent, params.timeoutMs),
    oldPool.publishAll(deletionRequestEvent, params.timeoutMs),
  ]);
  oldPool.closeAll();

  await raiseHighWaterMark(store, oldPayload.operational_public_key, {
    generation: newGeneration,
  });

  return {
    normalizedLoginName,
    oldLocatorPublicKey,
    newLocatorPublicKey,
    newGeneration,
    recoveryPublicKey: oldPayload.recovery_public_key,
    recoveryCapsuleEvent: oldPayload.recovery_capsule_event,
    newCredentialEvent,
    tombstoneEvent,
    deletionRequestEvent,
    newCredentialPublish,
    tombstoneAcknowledgedCount: countAcknowledgements(tombstoneOutcomes),
    deletionAcknowledgedCount: countAcknowledgements(deletionOutcomes),
  };
}
