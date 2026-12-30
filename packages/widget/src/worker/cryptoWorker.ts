/**
 * Dedicated crypto Web Worker (§11.10, §22.4). All Argon2id/HKDF/scalar
 * derivation, private key custody, signing, and NIP-44 encryption happen
 * here. The main thread (UI, custom element, window.nostr shim) only ever
 * sees public keys, signed events, ciphertext, and warning strings.
 */
import {
  registerAccount,
  loginWithPassword,
  recoverWithPhrase,
  previewPhraseRebuild,
  rebuildAccountFromPhrase,
  completeRecoveryWithNewCredentials,
  changePassword as changePasswordFlow,
  publishInitialProfile,
  buildRecoveryExport,
  rebroadcastCapsules,
  checkReplicaHealth,
  importAccount,
  decodeEverydayPrivateKey,
  NostrSigner,
  type RebroadcastResult,
  type RecoveredIdentity,
  type ReplicaHealthResult
} from "@bitlogin/core/account";
import { adviceFor, changeRelayChoices, cleanRelayUrl, loadRelayChoices, loadRelayNotes, noteLook, noteSent, notWrittenTo, ownRelays, relaysUsed, saveRelayNotes, shortRelayList, trialWords, whyNotStop, type RelayChange, type RelayChoices } from "./relayChoices.js";
import { readCopiesMark, topUpCopies } from "./quietCopies.js";
import { sweepCounts, takeKeptCount, type CountAnswer, type CountLimits, type CountLocks } from "./keptCounts.js";
import { keeperClear, keeperHold, keeperHolds, keeperOffers, keeperUsed, whenKeeperClears } from "./keeperLink.js";
import { lockKeyFromCarry, lockKeyToCarry, mayMoveTo, MOVE_FAMILY, MOVED_KEY, sessionFromCarry, sessionToCarry, takesMove } from "./move.js";
import type { CachedSessionData, UnsavedWords } from "./sessionCache.js";
import type { SignerGrant } from "./signerGrant.js";
import {
  countAcknowledgements,
  RelayConnection,
  RelayPool,
  BUILTIN_VAULT_RELAYS,
  BUILTIN_DISCOVERY_RELAYS,
  loadCachedBootstrapList,
  refreshBootstrapList,
  relaySetsFor,
  type RelaySets,
  relaysWrittenTo,
  signNostrEvent,
  encodeNsec,
  encodeNpub,
  Nip46Client,
  parseBunkerUri,
  verifyNostrEvent,
  buildNostrconnectUri,
  listenForNostrconnect,
  type NostrEvent,
  isAllowedRelayUrl,
  type RelayQueryOutcome
} from "@bitlogin/core/nostr";
import { hmacSha256, getPublicKeyHex, base64urlToBytes, wipe, generatePrivateKey, randomBytes, bytesToHex, getConversationKey } from "@bitlogin/core/crypto";
import {
  VaultSession,
  parseNwcUri,
  toNwcUri,
  sameNwcCredential,
  validateNwcCredential,
  type DecryptedConnectionRecord,
  type NwcCredential
} from "@bitlogin/core/vault";
import { WorkerStore } from "../storage/pageStore.js";
import { InMemoryKeyValueStore } from "@bitlogin/core/storage";
import { hereKey, stillHere, stillHereOnceKnown } from "./stillHere.js";
import { forCleared, keptPart, keptSats, mayKeep, notKeptWords } from "./clearedKeep.js";
import type { SignerRestoreResult } from "./protocol.js";
import { saveCachedSession, loadCachedSession, clearCachedSession, cachedSessionState, clearSessionSlot, keptSlot } from "./sessionCache.js";
import { describe as describeKept, forget as forgetKept, keep as keepKept, loadKept, readKept, saveKept, type KeptAccount } from "./keptAccounts.js";
import { keepCarriedLock, LOCK_LIMITS, openLockWithDevice, openLockWithPin, readLock, removeLock, removeLockDevice, setLockDevice, setLockPin, type OpenResult } from "./lock.js";
import { isLookNote, LOOK_D, LOOK_KIND } from "../embedded/look.js";
import { signBacklog } from "./backlog.js";
import { postBacklogBring, previewBacklogBring } from "./backlogBring.js";
import { postBacklogImport, previewBacklogImport } from "./backlogImport.js";
import { importOrigin, type BringRequest, type ImportRequest } from "../embedded/backlog.js";
import { createSealedText, sealSchemeOf } from "./sealedText.js";
import { DEVICE_ACTIONS, openAppHandoff, sealHandoff, SIGNER_ONLY_ACTIONS, VR_ACTIONS, vrNarrow, type HandoffApp, type SealedHandoff } from "./handoff.js";
import { guardWorkerFetch, VR_WAY } from "../embedded/vrWay.js";
import { selfNotice, vrNoticeText } from "../embedded/vrNotice.js";
import { deletableInVr, deletionTemplate, firstLine, profileKeepsMoney, relayListKeeps, VR_DELETE_MOST, VR_OWN_PAGE } from "../embedded/vrPost.js";
import { HISTORY_KIND, readHistory } from "../ecash/nip60.js";
import { DEVICE_GRANT_MAX_SEC, DEVICE_KEYS, DEVICES_OUT_D, DEVICES_OUT_KIND, deviceGrantTemplate, devicesOutTemplate, FROM_PHONE, isDeviceOut, readDevicesOut } from "../embedded/deviceGrant.js";
import { allowsInVr, inFamily, knownFamily, noAllowApp, readFamily } from "../embedded/family.js";
import { APP_LIMITS, SIGN_IN_ADDRESSES, isLocalAddress, isSignInAddress, knownAppName, mayDecryptFrom, mayEncryptText, mayEncryptTo, mayHold, MESSAGE_KINDS, prepareForApp, readPeersFor, readPermissions, touchesMoney, type AppPermissions } from "../embedded/permissions.js";
import { cleanOrigin, createSignGate, HELD_MOST, passAllowed, prepareAsked, prepareForGuest, SIGN_LIMITS, signClass } from "../embedded/policy.js";
import { openSave, SAVE_LIMITS, saveAddress, sealSave } from "../embedded/saves.js";
import { SCORE_LIMITS, scoreForWorld } from "../embedded/scores.js";
import { ACHIEVEMENT_LIMITS, achievementForWorld } from "../embedded/achievements.js";
import { buildRelayAuth, KnownSessions, loadSessionsRelay, openFromSession, saveSessionsRelay, sealToSession, SESSIONS_AUTH_LIMITS, SESSIONS_OPEN_LIMITS, SESSIONS_SEND_LIMITS, sessionsRelaySite, type SessionsRelaySetting } from "./sessionsRelay.js";
import { buildMessageRelayAuth, buildMessageRelays, cleanMessageRelay, MESSAGE_AUTH_WORLD_LIMITS, MESSAGE_RELAYS_KIND, MESSAGE_WORLD_LIMITS, openWrap, REACH_WORLD_LIMITS, sealMessage, UNWRAP_WORLD_LIMITS } from "../embedded/messages.js";
import { believedList, cleanMore, FOLLOW_LIMITS, followForWorld, FOLLOWS_KIND, readFollowList, WORLD_MORE, type WorldMore } from "../embedded/follows.js";
import { AGENTS_LOOK_LIMITS, AGENTS_WORDS, AGENTS_SEND_LIMITS, AGENTS_START_LIMITS, AGENT_COMMENT_SITES, COMMENT_ID, COMPUTERS_D, COMPUTERS_KIND, HANDLE, mayCommentToAgents, mayStartAgents, readComputers, type Computer } from "../embedded/agents.js";
import { AgentsLine } from "./agentsLine.js";
import { mayHoldYes, mergeSiteYeses, NO_YESES, openSiteYeses, readSiteYeses, SITE_YES_D, SITE_YES_KIND, lineRead, siteAllowed, siteYesRecord, YES_FRESH_SEC, YES_STANDS_SEC, type Yeses, type YesFor } from "./siteYes.js";
import { mayHaveOwnFolder, OWN_FOLDER_SITES } from "../embedded/ownFolder.js";
import { familyOf } from "../embedded/publicSuffix.js";
import { addNoAsk, loadNoAsk, noAskFor, removeNoAsk } from "./noAsk.js";
import { addToBag, BAG_ADD_LIMITS, BAG_D, BAG_KIND, BAG_LIMITS, BAG_LOOK_LIMITS, dayCount, enoughAnswered, ITEM_KIND, itemCoordinate, keptFromGuests, newestBag, newestItem, readBag } from "../embedded/bag.js";
import { buildRoomPass, newestProfile, profileFromMetadata, type Profile } from "../embedded/profile.js";
import { CASHU_MINT_KIND, MINT_RECOMMENDATION_KIND, rankMints } from "../ecash/mints.js";
import { keepReceipts, loadReceipts, peekReceipts } from "./receiptStore.js";
import { loadPaySettings, nothingUnsent, raisesLimit, savePaySettings, sendUnsent } from "./paySettings.js";
import { ecashBegun } from "./ecashBegun.js";
import { ecashFunding } from "./ecashFunding.js";
import { quickRelays } from "./quickRelays.js";
import { isListSubject, listD, ownerListTemplate, resolveOwnerList, type ListScope } from "../embedded/guests.js";
import { lightningAddressOfProfile } from "../pay/lightning.js";
import { cleanCoordinate, sellerOf, UNLOCK_SERVICES } from "../pay/listing.js";
import { createOwnFiles, OwnRefusal, type OwnFiles, type OwnPut } from "../drive/ownFiles.js";
import type { OwnRefused } from "./protocol.js";
import { createOwnPace } from "../drive/ownPace.js";
import { FILE_ID, WORLD_KEY } from "../drive/ownVersions.js";
import { cleanType } from "../drive/tree.js";
import { blossomAuth, loadDrive, peekDrive, rankServers, saveDrive, SERVER_LIST_KIND, serversIn, type DriveSave, type DriveState } from "./driveStore.js";
import { SUGGESTED_SERVER } from "../drive/tree.js";
import { cleanServer, DRIVE_LIMITS } from "../drive/tree.js";
import { keepEcashTrial, noteEcashLists, loadEcash, peekEcash, rollEcash, sameAccount, setEcashMints, type EcashRoll, type EcashState } from "./ecashStore.js";
import { ecashSeed } from "./ecashSeed.js";
import { drawLane, forwardLane, repinKeyset, reserveOutputs, seedBlinded, seedLane, seedShared, seedUnblind, trialOutput, workerLock } from "./ecashLanes.js";
import { deleteSignerGrant, grantedAt, grantFromCarry, grantKey, grantSite, grantSitesKept, grantsToKeep, grantToCarry, keptUntil, loadSignerGrant, ownGrantFor, saveSignerGrant } from "./signerGrant.js";
import { forgetGuest, forgetPairedPhrase, keepCarriedGuest, keepCarryKey, keepPairedPhrase, keepWindowGuestKey, loadGuest, loadPairedPhrase, makeGuest, takeCarryKey, takeCarrySeal, takeLiftedGuest, takeWindowGuestKey } from "./guestRecord.js";
import { CARRY_FROM, CARRY_FROM_FAMILY, CARRY_TO, CARRY_TO_FAMILY, readCarried, type CarryRefusal } from "../embedded/carry.js";
import { phonePairing, startHeadsetPairing, type HeadsetPairing, type PhonePairing } from "./pairing.js";
import { PAIRING_PAUSED, pairingPaused, type PairOffer } from "../embedded/pair.js";

/** How long a guest's signer stays unlocked in one page before it takes the guest up again: a day. */
const GUEST_SESSION_SEC = 24 * 3600;
/** A visitor's session in a world (docs/no-allow.md): taken up again from BitLogin's own each time it runs out. */
const VISITOR_SESSION_SEC = 12 * 3600;
import {
  checkDue,
  checkLearned,
  cleanRelays,
  isTakenBack,
  isVrTakenBack,
  mergeTakenBack,
  newestTakeBackEvent,
  readTakeBackRound,
  takeBackWatchFilter,
  TAKE_BACK_LIMITS,
  takeBackRoundKey,
  NOTHING_TAKEN_BACK,
  readTakenBack,
  RELAY_LIST_KIND,
  TAKE_BACK_D,
  TAKE_BACK_KIND,
  takeBack,
  writeRelaysFrom,
  writeTakenBack,
  readSeenTakenBack,
  readWidgetCheck,
  SIGNED_IN_BEFORE_THIS,
  stillAllowed,
  takeBackSeenKey,
  widgetCheckDue,
  widgetCheckKey,
  widgetCheckOutcome,
  writeWidgetCheck,
  mergeSignedInAt,
  newestOwnRecord,
  NOTHING_SIGNED_IN,
  readSignedInAt,
  signedInChanges,
  SIGNED_IN_D,
  writeSignedInAt,
  type SignedInAt,
  type TakenBack
} from "../embedded/takeBack.js";
import { savePublicSession, clearPublicSession, parsePublicSession, PUBLIC_SESSION_KEY, SIGNER_CHANNEL } from "../publicSession.js";
import { LaneQueue } from "./serialQueue.js";
import { publicFields, editedProfile, type ProfileDraft } from "./profileEdit.js";
import { RelayKeeper } from "./relayKeeper.js";
import { BitRelayRoom } from "./bitRelayRoom.js";
import { bytesOf, neverSent, stillStands, WorldSends, type RelaySent } from "./worldSends.js";
import type { VaultConnectionSummary, WorkerNotification } from "./protocol.js";
import { errorResponse } from "./protocol.js";
import { laneFor, outsideQueue } from "./lanes.js";
import { carryFilesBy } from "../drive/blossom.js";
import { createFileCarrier } from "../drive/fileDoor.js";
import { beforeClose, fromPage, shared as onOwnStorage, toPage, whenCarried, whenPageStore } from "./workerPort.js";
import { UPLOAD_STANDIN } from "../embedded/itemAsk.js";
import { BITRELAY, BITRELAY_PATHS, claimBodyOk, memoryKey, parseMemory, relayProofTemplate, type BitrelayPath, type EnrollMemory } from "../bitrelayEnroll.js";

/** BitRelay's claim is BitLogin's account page's alone (docs/bitrelay-enroll.md): a BitLogin account, at one of
 *  BitLogin's own addresses, on a page of its own. */
function bitrelayHere(): void {
  if (session.signerOnly || !session.accountId || onOwnStorage || !isSignInAddress(selfOrigin())) throw new Error("That is done on BitLogin's own account page.");
}
import { sealAccount, readAccount } from "./accountHandoff.js";
import { readQrText } from "../embedded/pairQr.js";
import type {
  WorkerRequest,
  WorldSavePayload,
  WorldFindPayload,
  WorldOpenPayload,
  RelayPublishPayload,
  WorldFollowPayload,
  WorldBagAddPayload,
  WorldBagAddResult,
  WorldScorePayload,
  WorldAchievePayload,
  WorldSealPayload,
  WorldUnwrapPayload,
  WorldReachPayload,
  WorkerResponse,
  ConfigurePayload,
  RegisterPayload,
  LoginPayload,
  RecoverPayload,
  CompleteRecoveryPayload,
  PhraseRebuildPayload,
  RecoverResult,
  ChangePasswordPayload,
  PublishProfilePayload,
  SignEventPayload,
  Nip44EncryptPayload,
  Nip44DecryptPayload,
  Nip04EncryptPayload,
  Nip04DecryptPayload,
  PreviewImportKeyPayload,
  Nip46ConnectPayload,
  Nip46NostrconnectStartPayload,
  AllowedStandsPayload,
  HandoffExportPayload,
  AppCryptPayload,
  AppDecryptEventPayload,
  LoadProfilePayload,
  LockDevicePayload,
  LockOpenPayload,
  AccountPayload,
  LockPinPayload,
  LockStatusResult,
  RestoreSessionResult,
  RoomPassPayload,
  SignerKeepPayload,
  LogoutPayload,
  TakeBackPayload,
  TakeBackResult,
  SignerSitePayload,
  SignerCountPayload,
  SignedWhat
} from "./protocol.js";

interface SessionState {
  /** The account signed in to BitLogin itself, for a site with nothing allowed (docs/no-allow.md). */
  visitor: boolean;
  signer: NostrSigner | null;
  everydayPrivateKey: Uint8Array | null;
  accountId: string | null;
  recoveryPublicKey: string | null;
  activeCredentialEvent: NostrEvent | null;
  activeRecoveryEvent: NostrEvent | null;
  pendingRecovery: RecoveredIdentity | null;
  /** The capsule's hint that the recovery phrase alone rebuilds this identity
   *  (spec §12.1). False for imported, rotated, pre-v0.7 and unknown. */
  everydayKeyDerived: boolean;
  /** When this account was made in this browser, in unix seconds; 0 for any other. */
  madeAt: number;
  /** Connection Vault root (§CV5.2), or null when the account predates the
   *  vault OR the restored cache predates the field — vaultKnown tells the
   *  two apart. The SUDO key is deliberately NOT session state: personal-tier
   *  records are out of scope for the widget until a sudo ceremony exists,
   *  and the key is wiped the moment a login result delivers it. */
  connectionVaultRoot: Uint8Array | null;
  vaultKnown: boolean;
  vault: VaultSession | null;
  /** True for a session that arrived by a signer hand-off (docs/sign-in-window.md):
   *  the everyday key and nothing else, held in memory, never cached. Such a
   *  session can sign and can say who it is. It can do nothing else. */
  signerOnly: boolean;
  /** For a signer-only session: what an application was approved for (§SW9), from inside the sealed hand-off or
   *  the grant kept from one. Null for a site that declared nothing. Everything such a session is asked is held
   *  to this here, in the worker, whatever the page that asks says. */
  app: HandoffApp | null;
  /** For a signer-only session: the site it serves, from inside the sealed hand-off or the grant kept from one.
   *  Null where an older hand-off named none: then no room pass is made (§SW16). */
  site: string | null;
  /** The person's own signed profile (kind 0), fetched and checked here. In a full session it is what
   *  `loadProfile` found; in a signer-only one it is what the hand-off or the grant carried. */
  profile: Profile | null;
  /** For a signer-only session: whether it may be kept for its site across page loads (§SW11). True for one
   *  taken up from a kept grant. False for a site allowed for one visit: nothing of it is ever written down. */
  remember: boolean;
  /** For a signer-only session: when its site was allowed, in seconds (docs/take-back.md). Null where unknown. */
  grantAt: number | null;
  /** The user's own write relays (NIP-65). In a full session, what `loadProfile` found; in a signer-only one,
   *  what the hand-off or the grant carried. Where a signer looks for their take-back record. */
  relays: string[];
  /** For a signer-only session: the family of sites its grant is kept for (docs/site-family.md), where the user
   *  allowed every site under one domain. Null for a grant kept for its site alone. `site` is still the exact
   *  site it serves: a room pass names that, never the family. */
  family: string | null;
  /** The family an application's own grant was allowed with in the same press (SF5a): a sign-out here ends it too. */
  memberOf: string | null;
  /** For a signer-only session: the family whose guest account this is (docs/guest-accounts.md), or null. */
  guest: string | null;
  /** For a signer-only session: the device a phone paired, by its random id (docs/pair-a-headset.md), or null. */
  device: string | null;
  /**
   * Way 2: the key this session holds is the headset's own, and this is the account's grant for it (kind 27305). Then
   * it serves passes and the grant's own checks, and nothing else: "Do this from your phone."
   */
  deviceGrant: NostrEvent | null;
  /** VR way, chosen at the pairing: the wallet's and the files' own actions are open to this signer frame too. */
  vr: boolean;
  /** The set an application at this site was allowed in the same press as VR way: kept as its own grant, by `signerKeep`,
   *  and used by nothing in this session. Null once kept, and in every other session. */
  beside: AppPermissions | null;
  /** For a signer-only session serving a world: what the user let it do beyond a note and a reaction, by name. */
  more: readonly string[];
}

// The worker's own fetch reaches BitLogin's own address, and over https nothing else, whatever any page's policy says.
if (typeof globalThis.fetch === "function") globalThis.fetch = guardWorkerFetch(globalThis.fetch.bind(globalThis), selfOrigin(), [BITRELAY]);

const session: SessionState = {
  signer: null,
  everydayPrivateKey: null,
  accountId: null,
  recoveryPublicKey: null,
  activeCredentialEvent: null,
  activeRecoveryEvent: null,
  pendingRecovery: null,
  everydayKeyDerived: false,
  madeAt: 0,
  connectionVaultRoot: null,
  vaultKnown: false,
  vault: null,
  signerOnly: false,
  app: null,
  site: null,
  profile: null,
  remember: false,
  grantAt: null,
  relays: [],
  family: null,
  memberOf: null,
  guest: null,
  visitor: false,
  device: null,
  deviceGrant: null,
  vr: false,
  beside: null,
  more: []
};

/** The throwaway key a hand-off is to be sealed to, between handoffBegin and
 *  handoffAccept. One at a time, used once. */
let pendingHandoff: Uint8Array | null = null;
/** A headset waiting to be signed in from a phone (docs/pair-a-headset.md): one at a time. */
let headsetPairing: HeadsetPairing | null = null;
/** On the phone: the pairing under way, by the offers it found, and the throwaway key that speaks for it. */
/** The phone's side: the offers found for the code it was given, and the number it sent each to show. */
/** Way 1: the offer BitLogin's own /headset/ page makes, for the world's signer. */
/** Way 2's switch: off, as `DEVICE_KEYS`; a test may turn it on where BitLogin runs at a local address. */
let deviceKeysHere = DEVICE_KEYS;
/** VR way's switch: off, as `VR_WAY`; a test may turn it on where BitLogin runs at a local address. */
let vrWayHere = VR_WAY;
let pageOffer: HeadsetPairing | null = null;
/** Way 1: the headset's pairing once paired, kept only to tell the phone how it ended (pairing.ts TELL_WITHIN_MS). */
let pairedOffer: HeadsetPairing | null = null;
/** Way 1 on the phone: the offer just answered, to hear how the headset ended (pairOutcome). */
let answered: { phone: PhonePairing; offer: PairOffer } | null = null;
let phonePaired: { phone: PhonePairing; offers: Map<string, PairOffer>; numbers: Map<string, number>; /** A guest's offer whose number was typed right, and the account its phrase makes. */ picked?: { offer: string; pubkey: string } } | null = null;


let vaultRelayUrls: string[] = [...BUILTIN_VAULT_RELAYS];
let discoveryRelayUrls: string[] = [...BUILTIN_DISCOVERY_RELAYS];

const store = new WorkerStore();
whenPageStore((port) => store.takePort(port));
store.onClosedUnder = () => closedUnder();

let hostVaultRelays = false;
let hostDiscoveryRelays = false;

function applyRelaySets(sets: RelaySets): void {
  if (!hostVaultRelays) vaultRelayUrls = sets.vaultRelays;
  if (!hostDiscoveryRelays) discoveryRelayUrls = sets.discoveryRelays;
}

/** BitRelay (docs/relays.md): its copy is one more, and read back before it counts. */
const BITRELAY_KEEPS = "wss://relay.bitblocks.network";
/** The last look at the account's copies here, which "stop using" is measured against. */
let lastLook: { of: string; look: ReplicaHealthResult } | null = null;
/** The person's choice of relays. `relays` may be slow, or none may answer: then what this browser holds. */
async function relayChoices(): Promise<RelayChoices & { sure: boolean }> {
  const { signer } = requireUnlocked();
  const pool = storePool([...new Set([...cleanRelays(session.relays), ...vaultRelayUrls])].slice(0, 16));
  try {
    return await loadRelayChoices({ signer, store, relays: pool });
  } finally {
    pool.closeAll();
  }
}
/** Where a signed-in account's copies are: the shipped relays and the person's own, less those they stopped using. */
const accountRelays = async (): Promise<{ used: string[]; notTo: string[]; choices: RelayChoices; sure: boolean }> => {
  const { sure, ...choices } = await relayChoices().catch(() => ({ stopped: [], added: [], left: [], at: 0, sure: false }));
  return { used: relaysUsed(vaultRelayUrls, choices), notTo: notWrittenTo(choices), choices, sure };
};
/** Look at the copies, and keep what was seen of each relay in this browser. */
async function lookAtCopies(urls: string[]): Promise<ReplicaHealthResult> {
  const { signer } = requireUnlocked();
  if (!session.activeCredentialEvent || !session.activeRecoveryEvent) throw new Error("No active capsule events are known in this session yet.");
  const look = await checkReplicaHealth({ relayUrls: urls, credentialEvent: session.activeCredentialEvent, recoveryEvent: session.activeRecoveryEvent });
  await saveRelayNotes({ signer, store }, noteLook(await loadRelayNotes({ signer, store }), look, Date.now() / 1000)).catch(() => {});
  return look;
}
async function sendCopies(urls: string[]): Promise<RebroadcastResult> {
  const { signer } = requireUnlocked();
  if (!session.activeCredentialEvent || !session.activeRecoveryEvent) throw new Error("No active capsule events are known in this session yet.");
  const sent = await rebroadcastCapsules({ relayUrls: urls, credentialEvent: session.activeCredentialEvent, recoveryEvent: session.activeRecoveryEvent });
  await saveRelayNotes({ signer, store }, noteSent(await loadRelayNotes({ signer, store }), sent, Date.now() / 1000)).catch(() => {});
  return sent;
}
/** A relay tried as an account's copies are: a sealed record from a key made for it, sent, read back, and deleted. */
async function tryRelay(url: string): Promise<void> {
  const key = generatePrivateKey();
  const pubkey = getPublicKeyHex(key);
  const at = Math.floor(Date.now() / 1000);
  const sign = (kind: number, tags: string[][], content: string) => signNostrEvent({ pubkey, kind, created_at: at, tags, content }, key);
  const seal = new NostrSigner(key);
  const test = sign(30078, [["d", "bitlogin-relay-test"], ["expiration", String(at + 3600)]], seal.nip44Encrypt(pubkey, "A test of this relay. Nothing is in it.".padEnd(3000)));
  const pool = new RelayPool([url], { authPrivateKey: key, atOnce: 1 });
  let took = false;
  try {
    const sent = (await pool.publishAll(test, 8000))[0]!.result;
    const answered = sent.ok || !/connecting to relay|Not connected|Timed out/u.test(sent.message);
    const back = sent.ok ? (await pool.queryQuorum({ kinds: [30078], authors: [pubkey], limit: 1 }, 8000)).outcomes[0]!.events.some((e) => e.id === test.id) : false;
    took = sent.ok;
    const wrong = trialWords(answered ? sent : null, back);
    if (wrong) throw new Error(wrong);
  } finally {
    // Whether it passed or not: what the relay took, it is asked to delete. It runs out by itself in an hour too.
    if (took) await pool.publishAll(sign(5, [["e", test.id], ["a", `30078:${pubkey}:bitlogin-relay-test`], ["k", "30078"]], ""), 4000).catch(() => []);
    pool.closeAll();
    wipe(key);
  }
}
const COPIES_MARK = "bitlogin:copies:v1:";
/** A test's, at a local address: top up on the relays its page names. */
let quietCopiesHere = false;
/** An account's copies topped up by themselves (quietCopies.ts): on BitLogin's own page, for a full session. */
async function topUpQuietly(): Promise<void> {
  if (!session.signer || session.signerOnly || !session.activeCredentialEvent || !session.activeRecoveryEvent) return;
  // A page that names its own relays has decided where its accounts live.
  if (!quietCopiesHere && (hostVaultRelays || !isSignInAddress(selfOrigin()) || isLocalAddress(selfOrigin()))) return;
  const of = session.signer.getPublicKey();
  const work = async () =>
    topUpCopies({
      mark: readCopiesMark(await store.get(COPIES_MARK + of).catch(() => null)),
      save: (mark) => store.set(COPIES_MARK + of, JSON.stringify(mark)),
      relays: async () => {
        const { used, notTo, sure } = await accountRelays();
        return sure ? relaysWrittenTo(used, notTo) : null;
      },
      bitrelay: vaultRelayUrls.includes(BITRELAY_KEEPS) ? BITRELAY_KEEPS : "",
      look: lookAtCopies,
      send: sendCopies,
      still: () => session.signer?.getPublicKey() === of && !leaving(),
      now: () => Date.now() / 1000
    });
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  // One tab at a time; another that finds it taken leaves it.
  await (locks ? locks.request(`bitlogin:copies:${of}`, { ifAvailable: true }, (lock) => (lock ? work() : undefined)) : work());
}
/** How long the wallet's opening waits for the account's relay list to be read again, where the session has one. */
const RELAY_LIST_WAIT_MS = 1500;
const requestQueue = new LaneQueue();
// Which line each action takes: lanes.ts.

// ---- The optional lock (lock.ts, spec §21.5) ----

/** The lock key, while the user has unlocked. Null when the lock is off, and when it is on and locked. */
let lockKey: Uint8Array | null = null;
/** When this worker was last asked to do something, in milliseconds: an unlocked session unused for long enough locks itself. */
let lastUsed = Date.now();
/** Asking these is not using the session, and none of them is refused for being idle. */
const NOT_USE = new Set(["configure", "lockStatus", "lockOpen", "restoreSession", "getSessionStatus", "logout"]);

// ---- Taking a site back (docs/take-back.md) ----

/** This browser's own copy of the last take-back record it wrote, by account. Not a secret: a list of addresses. */
const LOCAL_TAKEN_BACK = "bitlogin:taken-back:v1:";

async function loadLocalTakenBack(pubkey: string): Promise<TakenBack> {
  try {
    const raw = await store.get(LOCAL_TAKEN_BACK + pubkey);
    return (raw ? readTakenBack(JSON.parse(raw)) : null) ?? NOTHING_TAKEN_BACK;
  } catch {
    return NOTHING_TAKEN_BACK;
  }
}

/** A take-back record's content, opened with the key that sealed it to itself. Null for anything else. */
function openTakenBack(signer: NostrSigner, content: string): TakenBack | null {
  try {
    return readTakenBack(JSON.parse(signer.nip44Decrypt(signer.getPublicKey(), content)));
  } catch {
    return null;
  }
}

/** Lock: the keys go from memory. What is cached stays, sealed, for the next unlock. */
function lockNow(): void {
  clearSession();
  if (lockKey) wipe(lockKey);
  lockKey = null;
}
// A worker on BitLogin's own storage, closed at its frame's word: its keys go first, as a dedicated one's go with it.
beforeClose(lockNow);
// Locked, removed or turned off in another frame (the lock-keeper, lockKeeper.ts): here too, at once. Turned off, the
// session stays, as it does in the frame that turned it off; locked, this frame's page is told.
whenKeeperClears((why) => {
  if (!lockKey) return;
  if (why === "off") {
    wipe(lockKey);
    lockKey = null;
    return;
  }
  lockNow();
  toPage({ notify: "locked" } satisfies WorkerNotification);
});

/**
 * The site's data cleared under an open tab (2026-12-03, the owner: "Yes, sign it out for bitlogin clear data"). When
 * the browser closes this worker's storage connection under it, whether its session is still kept here is read before
 * anything else uses it (worker/stillHere.ts). Gone: the session is let go, every page this worker serves is told, and
 * nothing of it is written again. Still there, or not readable: it carries on.
 */
let closedPending = false;
/** The session let go by clearing, until its teardown has run behind whatever was already under way. */
let leavingFrom: NostrSigner | null = null;
/** A signer's session taken up: its witness, by its site (worker/stillHere.ts). Written whatever else is kept. */
async function markSignerHere(): Promise<void> {
  if (session.signerOnly && session.site) await store.set(hereKey(session.site), "1").catch(() => undefined);
}
/** The account last signed out here by clearing: the only one a claim may take up again (ecashCanKeep). */
let clearedFrom = "";
/** Whether the session in hand is the one let go by clearing: then nothing may use it, and nothing of it is written. */
function leaving(): boolean {
  return leavingFrom !== null && session.signer === leavingFrom;
}
const CLEARED_SIGNED_OUT = "This browser's BitLogin data was cleared, so you're signed out here. Sign in again.";
function closedUnder(): void {
  if (closedPending) return;
  closedPending = true;
  void afterClosedUnder().finally(() => (closedPending = false));
}
async function afterClosedUnder(): Promise<void> {
  if (!session.signer || !session.everydayPrivateKey || leaving()) return;
  const held = session.signer;
  const pubkey = held.getPublicKey();
  // Read at once, beside whatever is under way: a read changes nothing. Just after a store was taken away, opening it
  // again can fail for a while, longer on a slow device: asked again, with a growing gap, until it answers. A read that
  // fails is never taken as "gone" (stillHere.ts).
  const signerOnly = session.signerOnly;
  const site = session.site;
  const here = await stillHereOnceKnown(
    () => stillHere(store, { pubkey, signerOnly, site, keptSlot: keptSlot(pubkey) }),
    () => session.signer === held
  );
  if (here !== false || session.signer !== held || !session.everydayPrivateKey) return;
  // From now on nothing uses this session, and the pages are told at once. Sats the page already holds from a mint,
  // in the moment between the mint's answer and their keeping, are still kept: sealed to the account, on its relays,
  // never in this browser again. For a few minutes, and nothing else.
  leavingFrom = held;
  clearedFrom = pubkey;
  keepOnlyFor(session.everydayPrivateKey.slice(), [...session.relays]);
  toPage({ notify: "signed-out", why: "storage-cleared" } satisfies WorkerNotification);
  // The key itself goes once what was already under way has finished: alone, as signing out does.
  void requestQueue
    .run(null, async () => {
      if (session.signer === held) lockNow();
    })
    .catch(() => undefined)
    .finally(() => {
      if (leavingFrom === held) leavingFrom = null;
    });
}
/**
 * Keep proofs the page already holds, after a sign-out by clearing (worker/clearedKeep.ts): the keep alone, sealed to
 * the account as any token record, and published to its relays, so the next sign-in anywhere finds them. Nothing goes
 * in this browser's store, nothing on relays is deleted, and no history is written. The answer says the tab is signed
 * out. Where no relay takes it, that is said, with the amount, and never that it was saved.
 */
async function keepAfterClearing(roll: unknown): Promise<EcashState> {
  const held = keepOnly!;
  const only = keptPart(roll);
  const relayUrls = [...new Set([...held.relays, ...vaultRelayUrls])].slice(0, 16);
  const pool = storePool(relayUrls);
  try {
    const kept = await rollEcash({ signer: held.signer, store: new InMemoryKeyValueStore(), relays: pool }, only);
    if (kept.unsaved) throw new Error(notKeptWords(keptSats(only.keep)));
    // Nothing of the wallet is held here any more but what was just kept: its mints are those, so the wallet's screen
    // shows what was added, not an empty wallet.
    return { ...kept, mints: [...new Set(kept.tokens.map((token) => token.mint))], signedOut: true };
  } finally {
    pool.closeAll();
  }
}
/**
 * The seed's actions after a sign-out by clearing, within the grace: "no-seed-here", which tells the wallet to add as
 * before, unseeded, so a funding invoice already paid is still claimed, and kept by keepAfterClearing. Where the mint
 * had already signed seeded outputs, they are the seed's, and "Restore from the mints" brings them back after signing
 * in again. Past the grace, the ordinary refusal: a claim stops then before the mint is asked (ecashCanKeep).
 */
function clearedNoSeed(): Error {
  return Object.assign(new Error("This browser's BitLogin data was cleared, so you're signed out here."), { code: "no-seed-here" });
}
/**
 * How long sats already in hand may still be kept after a sign-out by clearing: an hour. A mint answers a payment or a
 * swap in seconds; the one wait that is longer is an invoice to add sats, shown before the clear and paid from another
 * wallet after it, and an hour is as long as a mint commonly leaves such an invoice payable. Only a keep passes in that
 * time. Past it, nothing does, and a claim stops before it asks the mint (ecashCanKeep): the invoice stays paid at the
 * mint, and the wallet's screen goes on asking, so signing in again in that tab claims it.
 */
const KEEP_ONLY_MS = 60 * 60_000;
/** Shorter only in a test, where BitLogin runs at a local address. */
let keepOnlyMsHere = KEEP_ONLY_MS;
let keepOnly: { signer: NostrSigner; relays: string[]; timer: ReturnType<typeof setTimeout> } | null = null;
function keepOnlyFor(key: Uint8Array, relays: string[]): void {
  endKeepOnly();
  // The signer holds this copy itself, and wipes it when it is destroyed.
  const signer = new NostrSigner(key);
  keepOnly = { signer, relays, timer: setTimeout(endKeepOnly, keepOnlyMsHere) };
}
function endKeepOnly(): void {
  if (!keepOnly) return;
  clearTimeout(keepOnly.timer);
  keepOnly.signer.destroy();
  keepOnly = null;
}

async function lockStatus(): Promise<LockStatusResult> {
  const record = await readLock(store);
  if (!record) return { on: false, locked: false, device: false, triesLeft: 0 };
  return {
    on: true,
    // Locked with nothing in the active slot too, where other accounts are kept: theirs are sealed under it.
    locked: !lockKey && ((await cachedSessionState(store)) === "locked" || (await loadKept(store)).length > 0),
    device: !!record.device,
    ...(record.device ? { credentialId: record.device.credentialId } : {}),
    triesLeft: Math.max(0, LOCK_LIMITS.tries - record.tries)
  };
}

function requireUnlocked(): { signer: NostrSigner; everydayPrivateKey: Uint8Array } {
  if (leaving()) throw new Error(CLEARED_SIGNED_OUT);
  if (!session.signer || !session.everydayPrivateKey) {
    throw new Error("No identity is unlocked in this session.");
  }
  return { signer: session.signer, everydayPrivateKey: session.everydayPrivateKey };
}

/**
 * A world: a site that declared nothing, in a session that arrived by a hand-off for it. What it keeps for its
 * visitor (saves) is asked of this, and of nothing else: an application is held to the set the user read.
 */
function requireWorld(): { signer: NostrSigner; everydayPrivateKey: Uint8Array; site: string } {
  const unlocked = requireUnlocked();
  if (!session.signerOnly || session.app || !session.site) throw new Error("refused");
  return { ...unlocked, site: session.site };
}

/**
 * One world's own counts, apart from notes and passes: each world has its own, whether it was allowed by itself or
 * as one of a family (a save is kept by the world's exact address). Kept where loading the page again can't lose
 * them; where nothing can be kept, a grant ends with the page too, so the count in memory is enough.
 */
const WORLD_COUNTS = "bitlogin:world-counts:v1:";
/** A world's own save from before its page was loaded, sent to BitRelay again: the same one, and all of a world's. */
const EARLIER_SAME: CountLimits = { burst: 3, perMs: 3_600_000, hourly: 3 };
const EARLIER_ALL: CountLimits = { burst: 60, perMs: 60_000, hourly: 60 };
/** The time of the newest follow list of an account that this signer has signed, been handed or found: by public key. */
const FOLLOWS_SEEN = "bitlogin:follows-seen:v1:";
/** The newest bag of an account that this signer has signed or found, whole: by public key. A world may not have published the last one. */
const BAG_KEPT = "bitlogin:bag-kept:v1:";
/** When one world added to a bag in the last day: by site. */
const BAG_DAY = "bitlogin:bag-day:v1:";
const worldCounts = new Map<string, number[]>();
/** Your sessions relay (docs/sessions-relay.md): the sessions heard announce themselves here, for the visit. */
const knownSessions = new KnownSessions();
/** The setting as last read, and when: read again before each sign-in, and after ten minutes. */
let sessionsSetting: { of: string; setting: SessionsRelaySetting; at: number } | null = null;
async function sessionsSettingFor(signer: NostrSigner, fresh: boolean): Promise<SessionsRelaySetting> {
  const me = signer.getPublicKey();
  if (!fresh && sessionsSetting && sessionsSetting.of === me && Date.now() - sessionsSetting.at < 600_000) return sessionsSetting.setting;
  const pool = readPool([...vaultRelayUrls].slice(0, 9));
  try {
    const setting = await loadSessionsRelay({ signer, store, relays: pool }).catch(() => ({ relay: "", on: false, at: 0 }));
    if (sessionsSetting?.of !== me) knownSessions.clear();
    sessionsSetting = { of: me, setting, at: Date.now() };
    return setting;
  } finally {
    pool.closeAll();
  }
}
// ---- A comment straight to the person's agents (embedded/agents.ts, agentsLine.ts, siteYes.ts)

/** The yeses kept with the account, as last read, and when relays last said them. */
let yesesHeld: { of: string; yeses: Yeses; readAt: number; computers: boolean } | null = null;
let agentsLine: { of: string; line: AgentsLine } | null = null;
const YESES_KEPT = "bitlogin:site-yes:v1:";
/** A site not allowed yet asks again this soon: the person may have just said yes on their phone. */
const YES_AGAIN_SEC = 5;

const yesRelays = (): string[] => [...new Set([...cleanRelays(session.relays), ...vaultRelayUrls])].slice(0, 12);

async function keptYeses(signer: NostrSigner): Promise<{ yeses: Yeses; readAt: number; /** Whether this browser last saw a computer for agents on their list. */ computers: boolean } | null> {
  const me = signer.getPublicKey();
  if (yesesHeld?.of === me) return yesesHeld;
  try {
    const sealed = await store.get(YESES_KEPT + me);
    const kept = sealed ? (JSON.parse(signer.nip44Decrypt(me, sealed)) as { readAt?: unknown; computers?: unknown }) : null;
    const yeses = readSiteYeses(kept);
    return yeses && typeof kept!.readAt === "number" ? { yeses, readAt: Math.min(kept!.readAt, Date.now() / 1000), computers: kept!.computers === true } : null;
  } catch {
    return null;
  }
}
async function keepYeses(signer: NostrSigner, yeses: Yeses, readAt: number, seen?: boolean): Promise<void> {
  const me = signer.getPublicKey();
  const computers = seen ?? (await keptYeses(signer))?.computers ?? false;
  // Signed out or changed over while the store answered: nothing of theirs is held again.
  if (session.signer !== signer) return;
  yesesHeld = { of: me, yeses, readAt, computers };
  await store.set(YESES_KEPT + me, signer.nip44Encrypt(me, JSON.stringify({ v: 1, ...yeses, readAt, computers }))).catch(() => {});
}

/** The yeses as the relays have them now, joined with what is held here. Null where none could be read. */
async function readYeses(signer: NostrSigner, urls: string[] = yesRelays()): Promise<{ yeses: Yeses; at: number; rest: Record<string, unknown>; newest: NostrEvent | null; without: string[] } | null> {
  const me = signer.getPublicKey();
  const pool = readPool(urls);
  try {
    const found = await pool.queryQuorum({ kinds: [SITE_YES_KIND], authors: [me], "#d": [SITE_YES_D], limit: 2 }, 4000);
    if (!found.respondedCount || session.signer !== signer) return null;
    const events = found.outcomes.flatMap((o) => o.events);
    const read = openSiteYeses(signer, events, Date.now() / 1000);
    if (read === "unread") return null;
    const newest = read === "none" ? null : newestOwnRecord(events, me, SITE_YES_D, Date.now() / 1000);
    // Relays that answered and have an older word, or none.
    const without = newest ? found.outcomes.filter((o) => o.responded && !o.events.some((e) => e.id === newest.id)).map((o) => o.relayUrl) : [];
    const had = (await keptYeses(signer))?.yeses ?? NO_YESES;
    const yeses = read === "none" ? had : mergeSiteYeses(had, read.yeses);
    if (session.signer !== signer) return null;
    await keepYeses(signer, yeses, Date.now() / 1000);
    return { yeses, at: read === "none" ? 0 : read.at, rest: read === "none" ? {} : read.rest, newest, without };
  } catch {
    return null;
  } finally {
    pool.closeAll();
  }
}

/** The site this signer serves, for a person: never a guest, nor a headset's own key, which isn't the person's. */
function requireAgentsSite(): { signer: NostrSigner; site: string } {
  const { signer } = requireUnlocked();
  if (!session.signerOnly || !session.site || session.guest || session.deviceGrant || !mayCommentToAgents(session.site)) throw new Error("refused");
  return { signer, site: session.site };
}

/** Whether that site may, by the account's own record. Null where it couldn't be read, and nothing read lately says so. */
async function yesStands(signer: NostrSigner, what: YesFor, site: string, fresh = false, freshSec = YES_FRESH_SEC, /** The line it must have been given to. */ words = 1, /** By what is held here alone. */ known = false): Promise<boolean | null> {
  const now = Date.now() / 1000;
  // A site, its family or everything taken back since ends the yes with it (docs/take-back.md).
  const back = await seenTakenBack(signer.getPublicKey(), null, now);
  const stands = (yeses: Yeses): boolean => siteAllowed(yeses, what, site, 0, words) && !(back && (isTakenBack(back, site, yeses[what][site]!.at) || (!!familyOf(site) && isTakenBack(back, familyOf(site)!, yeses[what][site]!.at))));
  const kept = await keptYeses(signer);
  if (known) return kept ? stands(kept.yeses) : null;
  if (kept && !fresh && now - kept.readAt < (stands(kept.yeses) ? freshSec : YES_AGAIN_SEC)) return stands(kept.yeses);
  const read = await readYeses(signer);
  if (read) return stands(read.yeses);
  return kept && now - kept.readAt < YES_STANDS_SEC ? stands(kept.yeses) : null;
}
const agentsAllowed = (signer: NostrSigner, site: string, fresh = false): Promise<boolean | null> => yesStands(signer, "agents", site, fresh);
/** And whether it may start new chats: that needs a yes to the line that says so. */
const startsAllowed = (signer: NostrSigner, site: string, fresh = false, known = false): Promise<boolean | null> => yesStands(signer, "agents", site, fresh, YES_FRESH_SEC, AGENTS_WORDS.version, known);

/** The person's computers, as BitPortal keeps them, from BitRelay and the person's own relays. */
async function agentComputers(signer: NostrSigner): Promise<Computer[] | null> {
  const me = signer.getPublicKey();
  const pool = readPool([...new Set([BITRELAY_KEEPS, ...yesRelays()])]);
  try {
    const found = await pool.queryQuorum({ kinds: [COMPUTERS_KIND], authors: [me], "#d": [COMPUTERS_D], limit: 2 }, 4000);
    const last = newestOwnRecord(found.outcomes.flatMap((o) => o.events), me, COMPUTERS_D, Date.now() / 1000);
    // One nobody has renewed goes by its own date, also where a relay still has it: then no list was found.
    const ends = Number(last?.tags.find((t) => t[0] === "expiration")?.[1] ?? Infinity);
    const newest = last && ends > Date.now() / 1000 ? last : null;
    // "None" only at BitRelay's word, where BitPortal always writes it: another relay may simply not have it.
    if (!newest) return found.outcomes.some((o) => o.responded && o.relayUrl === BITRELAY_KEEPS) ? [] : null;
    // Relays on this machine only where BitLogin itself runs on it (its tests).
    return readComputers(JSON.parse(signer.nip44Decrypt(me, newest.content)), isLocalAddress(selfOrigin()) ? (url) => (typeof url === "string" && isAllowedRelayUrl(url) ? url : "") : undefined);
  } catch {
    return null;
  } finally {
    pool.closeAll();
  }
}

function lineToAgents(signer: NostrSigner): AgentsLine {
  const me = signer.getPublicKey();
  if (agentsLine?.of === me) return agentsLine.line;
  const { everydayPrivateKey } = requireUnlocked();
  const key = everydayPrivateKey.slice();
  const names = hmacSha256(key, new TextEncoder().encode("bitlogin:agent-handles:v1"));
  const line = new AgentsLine({
    key: signer,
    store,
    computers: () => agentComputers(signer),
    // Signed in as the person where a relay asks: BitRelay gives private messages to their reader alone.
    open: (url) => new RelayConnection(url, { authPrivateKey: key, askAgainSignedIn: true, connectTimeoutMs: READ_CONNECT_MS }),
    once: () => {
      const once = new NostrSigner(generatePrivateKey());
      return { key: once, done: () => once.destroy() };
    },
    random: randomBytes,
    handle: (site, computer, id) => bytesToHex(hmacSha256(names, new TextEncoder().encode(`${site}|${computer}|${id}`))).slice(0, 32),
    start: { may: mayStartAgents, allowed: (site, known) => startsAllowed(signer, site, false, known), take: (site) => takeWorldCount("agents-start", site, AGENTS_START_LIMITS) },
    changed: () => toPage({ notify: "agents-changed" }),
    ended: () => (wipe(key), wipe(names))
  });
  agentsLine = { of: me, line };
  return line;
}

// ---- Files and folders: the relays they are on, and the person's own file servers (driveStore.ts)

/** The relays the folders are on: where the person writes, and BitLogin's. `lists`: where a server list may be, too. */
async function drivePool(signer: NostrSigner, lists: boolean): Promise<ReturnType<typeof storePool>> {
  const me = signer.getPublicKey();
  const finderUrls = [...new Set([...discoveryRelayUrls, ...vaultRelayUrls])].slice(0, 8);
  let mine: string[] = session.relays;
  if (mine.length === 0 && finderUrls.length) {
    const finder = readPool(finderUrls);
    try {
      mine = writeRelaysFrom((await finder.queryQuorum({ kinds: [RELAY_LIST_KIND], authors: [me], limit: 2 }, 4000)).outcomes.flatMap((o) => o.events), me);
      // Kept for this session, as loadProfile keeps it: the next read needn't look it up again.
      if (mine.length && session.signer === signer) session.relays = mine;
    } catch {
      mine = [];
    } finally {
      finder.closeAll();
    }
  }
  return storePool([...new Set([...mine, ...vaultRelayUrls, ...(lists ? discoveryRelayUrls : [])])].slice(0, 16));
}
async function ownServerList(pool: ReturnType<typeof storePool>, me: string): Promise<string[]> {
  return (await readServerList(pool, me)).mine;
}
type Found = Awaited<ReturnType<RelayPool["queryQuorum"]>>;
type Ask = Parameters<RelayPool["queryQuorum"]>[0];
/** Every relay asked, also one passed over for having been silent a moment ago: "Try again" then tries again. */
async function askEvery(pool: RelayPool, filter: Ask, timeoutMs: number): Promise<Found["outcomes"]> {
  const { outcomes } = await pool.queryQuorum(filter, timeoutMs);
  return Promise.all(
    outcomes.map(async (o) => {
      if (o.responded || !/^(?:timeout: an extra|Not waited for)/u.test(o.error ?? "")) return o;
      const alone = readPool([o.relayUrl]);
      return alone.queryQuorum(filter, timeoutMs).then((r) => r.outcomes[0] ?? o, () => o).finally(() => alone.closeAll());
    })
  );
}
const serverListIn = (outcomes: Found["outcomes"], me: string) => {
  // Silence is not "no servers": a list written from it would replace the real one.
  if (!outcomes.some((o) => o.responded)) throw new Error("No relay answered for your server list.");
  const newest = outcomes.flatMap((o) => o.events).filter((event) => event.kind === SERVER_LIST_KIND && event.pubkey === me && verifyNostrEvent(event)).sort((a, b) => b.created_at - a.created_at)[0];
  return { mine: newest ? serversIn(newest) : [], at: newest?.created_at ?? 0 };
};
async function readServerList(pool: RelayPool, me: string): Promise<{ mine: string[]; at: number }> {
  return serverListIn((await pool.queryQuorum({ kinds: [SERVER_LIST_KIND], authors: [me], limit: 2 }, 4000)).outcomes, me);
}
/** An account made here this lately has no list elsewhere. What was written from here since is still looked for. */
const JUST_MADE_SEC = 1800;
const JUST_MADE_LOOK_MS = 1500;
/**
 * The person's list of file servers, and whether an empty one is `sure`: their own relays are known and every one of
 * them answered, BitRelay too, and more than half of all that were asked. A list only a silent relay has isn't replaced.
 */
async function sureServerList(signer: NostrSigner): Promise<{ mine: string[]; at: number; sure: boolean; pool: RelayPool }> {
  const me = signer.getPublicKey();
  const justMade = session.signer === signer && session.madeAt > 0 && Math.abs(Date.now() / 1000 - session.madeAt) < JUST_MADE_SEC;
  let own = [...session.relays];
  let known = own.length > 0 || justMade;
  if (!known) {
    const finder = readPool([...new Set([...discoveryRelayUrls, ...vaultRelayUrls])].slice(0, 8));
    try {
      const said = await askEvery(finder, { kinds: [RELAY_LIST_KIND], authors: [me], limit: 2 }, 4000);
      own = writeRelaysFrom(said.flatMap((o) => o.events), me);
      if (own.length && session.signer === signer) session.relays = own;
      known = own.length > 0 || said.filter((o) => o.responded).length * 2 > said.length;
    } finally {
      finder.closeAll();
    }
  }
  const pool = storePool([...new Set([...own, ...vaultRelayUrls, ...discoveryRelayUrls])].slice(0, 16));
  try {
    const said = await askEvery(pool, { kinds: [SERVER_LIST_KIND], authors: [me], limit: 2 }, justMade ? JUST_MADE_LOOK_MS : 4000);
    const answered = new Set(said.filter((o) => o.responded).map((o) => o.relayUrl));
    const must = [...own, ...(pool.relayUrls.includes(BITRELAY_KEEPS) ? [BITRELAY_KEEPS] : [])];
    const read = justMade && answered.size === 0 ? { mine: [], at: 0 } : serverListIn(said, me);
    return { ...read, sure: read.mine.length > 0 || justMade || (known && must.every((url) => answered.has(url)) && answered.size * 2 > said.length), pool };
  } catch (err) {
    pool.closeAll();
    throw err;
  }
}
/** The standard, public list (BUD-03): it is how other apps find a person's files when a link breaks. */
async function writeServerList(pool: ReturnType<typeof storePool>, signer: NostrSigner, servers: string[], after = 0): Promise<boolean> {
  const event = signer.signEvent({ kind: SERVER_LIST_KIND, created_at: Math.max(Math.floor(Date.now() / 1000), after + 1), tags: servers.map((server) => ["server", server]), content: "" });
  return countAcknowledgements(await pool.publishAll(event, 6000)) >= Math.min(2, pool.relayUrls.length);
}
/** A folder is allowed only where files have a place to go: null, or why not. BitRelay is put on an empty list only where the person read that it is. */
async function serversForFolder(signer: NostrSigner, bitrelay: boolean): Promise<"none" | "unread" | "unsaved" | null> {
  const read = await sureServerList(signer).catch(() => null);
  if (!read) return "unread";
  try {
    if (read.mine.length) return null;
    if (!read.sure) return "unread";
    if (!bitrelay) return "none";
    return (await writeServerList(read.pool, signer, [SUGGESTED_SERVER], read.at)) ? null : "unsaved";
  } finally {
    read.pool.closeAll();
  }
}

// ---- A site's own worlds in the person's files (docs/own-files.md, drive/ownFiles.ts)

const OWN_DAY = "bitlogin:own-day:v1:";
/** Reading, naming and taking off the list: generous, as a world is opened from many files at once. */
const OWN_LOOKS: CountLimits = { burst: 120, perMs: 60_000, hourly: 2000 };
const OWN_CHANGES: CountLimits = { burst: 20, perMs: 60_000, hourly: 300 };
/** This worker reaches no file server, and none is opened to it: the signer frame carries each request (drive/fileDoor.ts). */
const OWN_CARRY_MS = 540_000;
/** The yes a save goes by was read at most this long ago: a page that sends several at once asks the relays once. */
const OWN_YES_SEC = 10;
const OWN_LIST_MS = 60_000;
const carrier = createFileCarrier((id, ask) => toPage({ notify: "file-ask", id, ask } satisfies WorkerNotification), OWN_CARRY_MS, async (server) => {
  // Asked again before each request, so a save under way stops too once a take-back is known here.
  const held = ownHeld;
  if (!held || !(await held.servers()).includes(server)) return false;
  const { signer, site } = requireOwnSite();
  return ownHeld === held && held.of === signer.getPublicKey() && (await yesStands(signer, "files", site)) === true && session.signer === signer;
});
carryFilesBy(carrier.fetch);
whenCarried(carrier.heard);
/** `servers`: the person's own list, read a minute ago at most. A server that only a file names isn't one. */
let ownHeld: { of: string; site: string; files: OwnFiles; servers: () => Promise<string[]> } | null = null;

/** The site this signer serves, for a person: never a guest, nor a headset's own key, which isn't the person's. */
function requireOwnSite(): { signer: NostrSigner; site: string } {
  const { signer } = requireUnlocked();
  if (!session.signerOnly || !session.site || session.guest || session.deviceGrant || !mayHaveOwnFolder(session.site)) throw new Error("refused");
  return { signer, site: session.site };
}
function ownFilesOf(signer: NostrSigner, site: string): OwnFiles {
  const me = signer.getPublicKey();
  if (ownHeld?.of === me && ownHeld.site === site) return ownHeld.files;
  // A save takes a while. Signed out or changed over meanwhile, nothing more is read, signed or kept for it.
  const still = (): void => {
    if (session.signer !== signer) throw new Error("Signed out.");
  };
  const withPool = async <T>(lists: boolean, work: (pool: ReturnType<typeof storePool>) => Promise<T>): Promise<T> => {
    still();
    const pool = await drivePool(signer, lists);
    try {
      still();
      return await work(pool);
    } finally {
      pool.closeAll();
    }
  };
  let listed: { at: number; servers: string[] } | null = null;
  const servers = () =>
    withPool(true, async (relays) => {
      const chosen = await ownServerList(relays, me);
      listed = { at: Date.now(), servers: chosen };
      return chosen;
    });
  const allowed = async (): Promise<string[]> => {
    const chosen = listed && Date.now() - listed.at < OWN_LIST_MS ? listed.servers : await servers();
    return chosen;
  };
  const files = createOwnFiles(
    {
      load: () => withPool(false, (relays) => loadDrive({ signer, store, relays })),
      save: (changes) => withPool(false, (relays) => saveDrive({ signer, store, relays }, changes)),
      servers,
      auth: async (verb, server, sha256) => (still(), blossomAuth(signer, { verb, server, sha256 })),
      pubkey: me,
      pace: createOwnPace({ store, key: `${OWN_DAY}${me}:${site}`, now: () => Date.now(), locks: countLocks() })
    },
    site
  );
  ownHeld = { of: me, site, files, servers: allowed };
  return files;
}

/** A refusal is an answer. Anything else that goes wrong is no answer about the file: it couldn't be read now. */
async function ownAnswer<T>(work: Promise<T>): Promise<T | OwnRefused> {
  try {
    return await work;
  } catch (err) {
    return err instanceof OwnRefusal ? { ...err.more, refused: err.why } : { refused: "unread" };
  }
}

async function takeWorldCount(what: string, site: string, limits: CountLimits, /** False for a count too busy to write down each time: it starts again with the page, and is generous either way. */ kept = true): Promise<boolean> {
  return (await countFor(`${what}:${site}`, limits, kept, kept && (await outlivesPage(site)))) === "ok";
}
const countLocks = () => (typeof navigator === "undefined" ? undefined : (navigator.locks as CountLocks | undefined));
/** Counts whose hour has passed, let go: at the worker's start, behind each count written, and as an account leaves. */
const sweepWorldCounts = () => sweepCounts({ store, prefix: WORLD_COUNTS, memory: worldCounts, now: () => Date.now(), locks: countLocks() }).catch(() => undefined);
const countFor = async (key: string, limits: CountLimits, write: boolean, outlives: boolean): Promise<CountAnswer> => {
  const answer = await takeKeptCount({ store, memory: worldCounts, key: WORLD_COUNTS + key, limits, write, outlives, now: () => Date.now(), locks: countLocks() });
  if (write) void sweepWorldCounts();
  return answer;
};
/** The grant this session was taken up from or kept as, where one is kept: a family's counts are the family's. */
const keptGrantOf = (site: string) => loadSignerGrant(store, session.family && inFamily(site, session.family) ? session.family : site, Date.now() / 1000);
/** Whether what this session may do for the site is still there once its page is loaded again. */
async function outlivesPage(site: string): Promise<boolean> {
  if (session.visitor || session.guest) return true;
  const kept = await keptGrantOf(site);
  return !!kept && !!session.everydayPrivateKey && getPublicKeyHex(kept.everydayPrivateKey) === getPublicKeyHex(session.everydayPrivateKey);
}
/** What is counted for a site's signatures (docs/sign-in-window.md, "The count"), and how often each may be. */
const SIGNED_COUNTS: Readonly<Record<SignedWhat, CountLimits>> = {
  note: { burst: SIGN_LIMITS.burst, perMs: SIGN_LIMITS.perMs, hourly: SIGN_LIMITS.hourly },
  pass: { burst: SIGN_LIMITS.passBurst, perMs: SIGN_LIMITS.perMs, hourly: SIGN_LIMITS.passHourly },
  public: APP_LIMITS.public,
  sensitive: APP_LIMITS.sensitive
};
const VISITOR_PASSES: CountLimits = { burst: SIGN_LIMITS.visitorPassBurst, perMs: SIGN_LIMITS.perMs, hourly: SIGN_LIMITS.visitorPassHourly };

function requireApp(): HandoffApp {
  if (!session.signerOnly || !session.app) throw new Error("refused");
  return session.app;
}

/** What may be signed for a site where its text is sealed (worker/sealedText.ts). */
const sealedText = createSealedText();
const maySignText = (signer: NostrSigner, site: string | null, note: { kind: number; tags: string[][]; content: string }): Promise<boolean> =>
  sealedText.may(signer, site, note, session.app?.permissions.peers ?? [], async (filter) => {
    // Asked of where they write, and of the usual relays, as for a follow list.
    const relayUrls = [...new Set([...cleanRelays(session.relays), ...discoveryRelayUrls, ...vaultRelayUrls])].slice(0, 8);
    if (relayUrls.length === 0) return [];
    const pool = readPool(relayUrls);
    try {
      return (await pool.queryQuorum(filter, 3500)).outcomes.flatMap((o) => o.events);
    } finally {
      pool.closeAll();
    }
  });

/** Read for a take-back: what the account's relays keep of it, and which relays the next one goes to. */
interface TakeBackNote {
  relayUrls: string[];
  events: NostrEvent[];
  /** No relay answered: an earlier record made on another device could not be carried forward. */
  silent: boolean;
}
/** A sign-out being asked about, with that account's note being read since `at`; and other sites being told, after one. */
let signOutAsked: { me: string; at: number; note: Promise<TakeBackNote> } | null = null;
/** A note read longer ago than this is read again before it is signed: another device may have written in it since. */
const NOTE_FRESH_MS = 20_000;
let telling: Promise<TakeBackResult> | null = null;

async function readTakeBackNote(me: string): Promise<TakeBackNote> {
  const finder = readPool([...new Set([...discoveryRelayUrls, ...vaultRelayUrls])].slice(0, 8));
  let mine: string[];
  try {
    mine = writeRelaysFrom((await finder.queryQuorum({ kinds: [RELAY_LIST_KIND], authors: [me], limit: 2 }, 4000)).outcomes.flatMap((o) => o.events), me);
  } finally {
    finder.closeAll();
  }
  // Their own write relays, and BitLogin's, which every signer knows without being told.
  const relayUrls = [...new Set([...mine, ...vaultRelayUrls])].slice(0, 16);
  const pool = readPool(relayUrls);
  try {
    const found = await pool.queryQuorum({ kinds: [TAKE_BACK_KIND], authors: [me], "#d": [TAKE_BACK_D], limit: 2 }, 5000);
    return { relayUrls, events: found.outcomes.flatMap((o) => o.events), silent: found.respondedCount === 0 };
  } finally {
    pool.closeAll();
  }
}

/** The newest of this account's own lists for a world, as relays hold it, and whether any of them answered. */
async function standingList(me: string, scope: ListScope, subject: string): Promise<{ event: NostrEvent | null; answered: boolean }> {
  // A careful read, not a quick one: the list found here decides whether the world's is the newest, and a new one is
  // written on it. Every relay that connects within the limit is waited for.
  const pool = readPool([...new Set([...session.relays, ...vaultRelayUrls, ...discoveryRelayUrls])].slice(0, 12));
  try {
    const found = await pool.queryQuorum({ kinds: [30078], authors: [me], "#d": [listD(scope, subject)], limit: 4 }, 5000);
    const events = found.outcomes.flatMap((o) => o.events);
    // The one that stands, by the readers' own rule. One that doesn't read is no list to change.
    const d = listD(scope, subject);
    const standing = resolveOwnerList(events, { scope, subject, root: [me] });
    const mine = events.filter((e) => e.pubkey === me && e.kind === 30078 && e.tags.some((t) => t[0] === "d" && t[1] === d) && e.created_at <= Date.now() / 1000 + 600).sort((a, b) => b.created_at - a.created_at || (a.id < b.id ? -1 : 1));
    return { event: standing.ok ? (mine[0] ?? null) : null, answered: found.respondedCount > 0 };
  } finally {
    pool.closeAll();
  }
}

/** Sign the account's take-back record with these added to everything it already says, and send it. */
async function publishTakeBack(signer: NostrSigner, me: string, whats: Parameters<typeof takeBack>[1][], note: TakeBackNote): Promise<TakeBackResult> {
  const { relayUrls } = note;
  if (note.silent) return { ok: false, accepted: 0, of: relayUrls.length };
  const now = Date.now() / 1000;
  const newest = newestTakeBackEvent(note.events, me, now);
  const onRelays = newest ? openTakenBack(signer, newest.content) : null;
  const local = await loadLocalTakenBack(me);
  const next = whats.reduce((record, what) => takeBack(record, what, now), mergeTakenBack(onRelays ?? NOTHING_TAKEN_BACK, local, now));
  const event = signer.signEvent({
    kind: TAKE_BACK_KIND,
    // Later than the one it replaces, whatever the two clocks say.
    created_at: Math.max(Math.floor(now), (newest?.created_at ?? 0) + 1),
    tags: [["d", TAKE_BACK_D]],
    content: signer.nip44Encrypt(me, writeTakenBack(next))
  });
  const pool = readPool(relayUrls);
  try {
    const accepted = countAcknowledgements(await pool.publishAll(event, 6000));
    const ok = accepted >= Math.min(2, relayUrls.length);
    // Kept here only once it is out: this browser's copy is what the next record is built on.
    if (ok) await store.set(LOCAL_TAKEN_BACK + me, writeTakenBack(next)).catch(() => {});
    return { ok, accepted, of: relayUrls.length };
  } finally {
    pool.closeAll();
  }
}

/**
 * The sites (and families) kept signed in on this storage as one of these accounts. By the key that is kept, or, where
 * a device holds a key of its own, by the account that let it.
 */
async function grantSitesOf(accounts: readonly string[]): Promise<string[]> {
  const mine: string[] = [];
  for (const site of await grantSitesKept(store)) {
    const grant = await loadSignerGrant(store, site, Date.now() / 1000);
    if (!grant) continue;
    if (accounts.includes(grant.deviceGrant?.pubkey ?? getPublicKeyHex(grant.everydayPrivateKey))) mine.push(site);
    wipe(grant.everydayPrivateKey);
  }
  return mine;
}
/** Signed out of BitLogin here means signed out of the sites kept on this storage too, for those accounts and no other. */
async function forgetSitesOf(accounts: readonly string[]): Promise<void> {
  for (const site of await grantSitesOf(accounts)) {
    await deleteSignerGrant(store, site);
    await store.delete(HELD_RECEIPTS + site).catch(() => {});
  }
}

/**
 * When the person last proved in this worker who they are, by their password or passkey (docs/paying.md): asked for before
 * a limit on what is paid without a question is raised. Lowering asks nothing.
 */
let provedAt: number | null = null;
const PROOF_STANDS_MS = 5 * 60_000;
function requireProof(): void {
  const age = provedAt === null ? -1 : Date.now() - provedAt;
  if (age < 0 || age > PROOF_STANDS_MS) throw Object.assign(new Error("Raising this limit takes your password or passkey."), { name: "ProofNeededError" });
}

function clearSession(): void {
  provedAt = null;
  sealedText.clear();
  // The kept relay connections go with the session (relayKeeper.ts): at sign-out, the lock, or another account.
  relayKeeper.closeAll();
  agentsLine?.line.close();
  agentsLine = null;
  ownHeld = null;
  yesesHeld = null;
  bitRelayRoom.clear();
  worldSends.clear();
  session.signer?.destroy();
  if (session.everydayPrivateKey) session.everydayPrivateKey.fill(0);
  session.signer = null;
  session.everydayPrivateKey = null;
  session.accountId = null;
  session.recoveryPublicKey = null;
  session.activeCredentialEvent = null;
  session.activeRecoveryEvent = null;
  session.everydayKeyDerived = false;
  session.vault?.destroy();
  session.vault = null;
  if (session.connectionVaultRoot) session.connectionVaultRoot.fill(0);
  session.connectionVaultRoot = null;
  session.vaultKnown = false;
  session.signerOnly = false;
  session.app = null;
  session.site = null;
  session.profile = null;
  session.remember = false;
  session.madeAt = 0;
  session.grantAt = null;
  session.relays = [];
  session.family = null;
  session.memberOf = null;
  session.guest = null;
  session.visitor = false;
  session.device = null;
  session.deviceGrant = null;
  session.vr = false;
  session.beside = null;
  session.more = [];
  if (session.pendingRecovery) {
    session.pendingRecovery.recoveryPrivateKey.fill(0);
    session.pendingRecovery.everydayPrivateKey.fill(0);
    session.pendingRecovery = null;
  }
}

/** Shared by phrase recovery and rebuild-from-phrase (spec §17.4, §17.6): holds
 *  the recovered identity until completeRecovery sets new login credentials. */
function adoptRecoveredIdentity(recovered: RecoveredIdentity): RecoverResult {
  clearSession();
  session.pendingRecovery = recovered;
  session.signer = new NostrSigner(recovered.everydayPrivateKey);
  session.everydayPrivateKey = recovered.everydayPrivateKey;
  session.accountId = recovered.accountId;
  session.recoveryPublicKey = recovered.recoveryPublicKey;
  session.activeRecoveryEvent = recovered.currentRecoveryEvent;
  session.everydayKeyDerived = recovered.everydayKeyDerived;
  // §CV13.2 — the roots ride the recovery capsule; the sudo copy is not retained.
  adoptVaultMaterial(
    recovered.currentRecoveryPayload.connection_vault_root
      ? base64urlToBytes(recovered.currentRecoveryPayload.connection_vault_root)
      : undefined
  );
  // A sign-in, by the recovery phrase: when it was, for the take-back check of the widget inside an application (TB11).
  void markSignedIn();
  return {
    everydayPublicKey: recovered.everydayPublicKey,
    accountId: recovered.accountId,
    generalRelays: recovered.generalRelays,
    dmRelays: recovered.dmRelays,
    chainWarning: recovered.chainWarning,
    everydayKeyDerived: recovered.everydayKeyDerived
  };
}

/** Adopts vault material from a login/register/recovery result: keeps the
 *  root, WIPES the sudo key immediately (see SessionState comment). */
function adoptVaultMaterial(root: Uint8Array | undefined, sudoKey?: Uint8Array): void {
  session.connectionVaultRoot = root ?? null;
  session.vaultKnown = true;
  session.vault = null;
  if (sudoKey) wipe(sudoKey);
}

// Caches the current session (§21) so a later page load can restore it via
// "restoreSession" instead of asking for the login name + password again.
// Best-effort and silent on any missing field -- every call site here runs
// right after setting all five, so this only ever no-ops if IndexedDB itself
// is unavailable (saveCachedSession's own concern, not this one's).
async function persistSession(words?: UnsavedWords | null): Promise<void> {
  // The store was closed under this worker and isn't read yet, or the session was let go by clearing
  // (afterClosedUnder): what was cleared is not written back.
  if (closedPending || leaving()) return;
  if (
    !session.everydayPrivateKey ||
    !session.accountId ||
    !session.recoveryPublicKey ||
    !session.activeCredentialEvent ||
    !session.activeRecoveryEvent
  ) {
    return;
  }
  // A sign-in made while the lock was on and locked is the way past a forgotten PIN: it turns the lock off.
  // Nothing is lost by that, and nothing is gained by anyone who could not sign in.
  const lock = await readLock(store);
  if (lock && !lockKey) {
    await removeLock(store);
    // The other accounts kept here were sealed under that lock, and its key is gone with it. They are signed
    // in to again the ordinary way.
    await forgetEveryKeptAccount();
  }
  const me = getPublicKeyHex(session.everydayPrivateKey);
  // Words not saved yet stay with the account through whatever else is written of it: null takes them off.
  const waiting = words === undefined ? await wordsKeptFor(me, session.recoveryPublicKey) : words;
  const data = {
    everydayPrivateKey: session.everydayPrivateKey,
    accountId: session.accountId,
    recoveryPublicKey: session.recoveryPublicKey,
    activeCredentialEvent: session.activeCredentialEvent,
    activeRecoveryEvent: session.activeRecoveryEvent,
    ...(session.connectionVaultRoot ? { connectionVaultRoot: session.connectionVaultRoot } : {}),
    ...(session.vaultKnown ? { vaultEnabled: session.connectionVaultRoot !== null } : {}),
    everydayKeyDerived: session.everydayKeyDerived,
    ...(session.madeAt ? { madeAt: session.madeAt } : {}),
    ...(waiting ? { unsavedWords: waiting } : {})
  };
  const sealWith = lock && lockKey ? lockKey : null;
  await saveCachedSession(store, data, sealWith);
  // And in a slot of its own, so that signing in as another account does not sign this one out of the device
  // (docs/account-switching.md). The list of them holds nothing secret.
  await saveCachedSession(store, data, sealWith, keptSlot(me));
  const kept = keepKept(await loadKept(store), me, Date.now() / 1000);
  for (const gone of kept.dropped) await clearSessionSlot(store, keptSlot(gone));
  await saveKept(store, kept.list);
  await persistPublicSession(!!waiting);
}

/** The 12 words still waiting for this account here, if they are of the recovery it has now. */
async function wordsKeptFor(pubkey: string, recoveryPublicKey: string): Promise<UnsavedWords | null> {
  const kept = await loadCachedSession(store, lockKey, keptSlot(pubkey)).catch(() => null);
  if (!kept) return null;
  wipe(kept.everydayPrivateKey);
  if (kept.connectionVaultRoot) wipe(kept.connectionVaultRoot);
  return kept.recoveryPublicKey === recoveryPublicKey ? (kept.unsavedWords ?? null) : null;
}
/** Those of the account signed in here. Read before the lock's key changes: they are sealed under it. */
const wordsHere = async (): Promise<UnsavedWords | null> => (session.everydayPrivateKey && session.recoveryPublicKey ? wordsKeptFor(getPublicKeyHex(session.everydayPrivateKey), session.recoveryPublicKey) : null);

/** Every kept account but the list itself is a slot: remove them all, and the list. */
async function forgetEveryKeptAccount(): Promise<void> {
  for (const account of await loadKept(store)) await clearSessionSlot(store, keptSlot(account.pubkey));
  await saveKept(store, []);
}

/**
 * The lock's key is about to change (turned on, or off): every kept account but the one signed in is sealed
 * again under the new one. One that can't be read with the old key is forgotten: it could never be opened.
 */
async function resealKeptAccounts(oldKey: Uint8Array | null, newKey: Uint8Array | null): Promise<void> {
  const me = session.everydayPrivateKey ? getPublicKeyHex(session.everydayPrivateKey) : "";
  let list = await loadKept(store);
  for (const account of list) {
    if (account.pubkey === me) continue;
    const data = await loadCachedSession(store, oldKey, keptSlot(account.pubkey));
    if (data) {
      await saveCachedSession(store, data, newKey, keptSlot(account.pubkey));
      data.everydayPrivateKey.fill(0);
      data.connectionVaultRoot?.fill(0);
    } else {
      await clearSessionSlot(store, keptSlot(account.pubkey));
      list = forgetKept(list, account.pubkey);
    }
  }
  await saveKept(store, list);
}

/**
 * The account signed in to BitLogin itself, as a world's signer-only session (docs/no-allow.md): its everyday key
 * from the cached session, opened with the lock key where the lock is on (the keeper's, when another world opened
 * it). Null where nobody is signed in, or the lock is shut: then the world is told only who it is, as before.
 */
async function visitorSession(site: string, app: AppPermissions | null = null): Promise<SignerRestoreResult | null> {
  const who = parsePublicSession(await store.get(PUBLIC_SESSION_KEY).catch(() => undefined));
  if (!who) return null;
  const cached = await loadCachedSession(store, lockKey).catch(() => null);
  if (!cached || getPublicKeyHex(cached.everydayPrivateKey) !== who.pubkey) return null;
  clearSession();
  session.signer = new NostrSigner(cached.everydayPrivateKey);
  session.everydayPrivateKey = cached.everydayPrivateKey;
  session.signerOnly = true;
  // A BitBlocks app's own set (docs/no-allow.md NA9), as the page declared it: no Allow, and nothing written.
  session.app = app ? { site, permissions: app } : null;
  session.site = site;
  session.visitor = true;
  await markSignerHere();
  session.remember = false;
  session.profile = null;
  session.relays = [];
  session.more = app ? [] : [...WORLD_MORE];
  const listed = (await loadKept(store).catch(() => [])).find((entry) => entry.pubkey === who.pubkey);
  const name = listed?.name || who.name;
  const noAsk = noAskFor(await loadNoAsk(store), site, who.pubkey);
  return {
    restored: true,
    everydayPublicKey: who.pubkey,
    until: Math.floor(Date.now() / 1000) + VISITOR_SESSION_SEC,
    ...(name ? { name } : {}),
    ...(listed?.picture ? { profile: { picture: listed.picture } } : {}),
    ...(app ? { permissions: app } : { more: [...WORLD_MORE] }),
    visitor: true,
    ...(lockKey ? { lockOn: true as const } : {}),
    ...(noAsk && !app ? { noAsk: true } : {})
  };
}

/** Whether a cached session is the very one in hand: the same account, whole, and nothing newer kept. */
function isInHand(cached: CachedSessionData): boolean {
  return (
    session.signer !== null &&
    !session.signerOnly &&
    !session.pendingRecovery &&
    !leaving() &&
    session.signer.getPublicKey() === getPublicKeyHex(cached.everydayPrivateKey) &&
    session.activeCredentialEvent?.id === cached.activeCredentialEvent.id &&
    session.activeRecoveryEvent?.id === cached.activeRecoveryEvent.id &&
    (cached.vaultEnabled === undefined || session.vaultKnown) &&
    Boolean(session.connectionVaultRoot) === Boolean(cached.connectionVaultRoot)
  );
}

/** Take up the cached session, with the lock key where the lock is on: the active one, or a kept account's. */
async function restoreFromCache(slot?: string): Promise<RestoreSessionResult> {
  let why = "";
  const cached = await loadCachedSession(store, lockKey, slot, (name) => (why = name));
  if (!cached) return { restored: false, ...(why ? { why } : {}) };
  // A sign-in quicker than the page's first look (2026-12-25): what is kept is what it has just saved, the session in
  // hand. Taking that up afresh would close the connections its own questions are waiting on.
  if (slot === undefined && isInHand(cached)) {
    wipe(cached.everydayPrivateKey);
    if (cached.connectionVaultRoot) wipe(cached.connectionVaultRoot);
    return {
      restored: true,
      everydayPublicKey: session.signer!.getPublicKey(),
      ...(cached.unsavedWords ? { wordsUnsaved: true as const } : {}),
      accountId: cached.accountId,
      everydayKeyDerived: session.everydayKeyDerived
    };
  }
  clearSession();
  session.signer = new NostrSigner(cached.everydayPrivateKey);
  session.everydayPrivateKey = cached.everydayPrivateKey;
  session.accountId = cached.accountId;
  session.recoveryPublicKey = cached.recoveryPublicKey;
  session.activeCredentialEvent = cached.activeCredentialEvent;
  session.activeRecoveryEvent = cached.activeRecoveryEvent;
  session.everydayKeyDerived = cached.everydayKeyDerived ?? false;
  session.madeAt = cached.madeAt ?? 0;
  session.connectionVaultRoot = cached.connectionVaultRoot ?? null;
  // vaultKnown only when the cache recorded a definitive answer; an old
  // cache entry leaves it false so requireVault says "sign in again"
  // rather than falsely claiming the account has no vault.
  session.vaultKnown = cached.vaultEnabled !== undefined;
  // Self-heal: a session cached before the public-record feature has an
  // encrypted entry but no cleartext one. Writing it here means the very
  // next lightweight read sees the identity, no re-login required.
  // Opening a kept slot only prepares a switch. Its caller verifies the account and persists the active
  // session before announcing the change. Otherwise another tab can wake up and restore the previous slot.
  if (slot === undefined) await persistPublicSession(!!cached.unsavedWords);
  // An app this browser hasn't put in the person's record yet (TB11.2): once, in the background.
  void rememberSignedIn();
  return {
    restored: true,
    everydayPublicKey: session.signer.getPublicKey(),
    ...(cached.unsavedWords ? { wordsUnsaved: true as const } : {}),
    accountId: cached.accountId,
    everydayKeyDerived: session.everydayKeyDerived
  };
}

// Writes the cleartext public-only identity (publicSession.ts) beside the
// encrypted record so a read-only page can show "signed in as …" without
// loading this worker. Public data only -- never key material. Kept in lockstep
// with persistSession()/logout so it can't outlive the real session.
async function persistPublicSession(wordsUnsaved: boolean): Promise<void> {
  if (!session.signer || closedPending || leaving()) return;
  const pubkey = session.signer.getPublicKey();
  const was = parsePublicSession(await store.get(PUBLIC_SESSION_KEY).catch(() => undefined))?.pubkey ?? "";
  await savePublicSession(store, { pubkey, npub: encodeNpub(pubkey), ...(wordsUnsaved ? { wordsUnsaved: true as const } : {}) });
  if (was !== pubkey) tellAccountChanged();
}

/**
 * Nobody is signed in to BitLogin here now (log out, a switch that failed, a removal for wrong tries, room made for
 * another account): the record goes, and every frame on this storage is told, where someone was.
 */
async function signedOutHere(): Promise<void> {
  const was = parsePublicSession(await store.get(PUBLIC_SESSION_KEY).catch(() => undefined));
  await clearPublicSession(store);
  if (was) tellAccountChanged();
}

/**
 * Who is signed in to BitLogin changed on this storage (docs/no-allow.md NA8, the owner 2026-12-16: "once logged in,
 * any site that is open, refreshed or whatever shuld be logged in now"). Said on the signer frames' channel, where
 * every BitLogin frame on this same storage hears it, in every world: on BitLogin's own storage, this worker's
 * channel is BitLogin's own (a frame's worker is started from its storage handle); on a world's own store, only that
 * world's frames, which share the store. Each takes up again what it has and tells its world. Nothing but the word
 * goes: no key, no name.
 */
function tellAccountChanged(): void {
  try {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel(SIGNER_CHANNEL);
    channel.postMessage({ account: true });
    channel.close();
  } catch {
    /* no channel here: frames take it up at their next load */
  }
}

/** A folder's yes taken back: the site's open frames that share this storage send nothing from now (ownFrame.ts `shut`). */
function tellFolderTakenBack(site: string): void {
  try {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel(SIGNER_CHANNEL);
    channel.postMessage({ site, folder: false });
    channel.close();
  } catch {
    /* no channel here: a frame reads the record again before each save */
  }
}

/** An item's description (NSWP-17). */
const ITEM_NOTE_KIND = 37303;

/** A note about to be signed is dated now. One signed before keeps its date, however long its page stood open. */
const nearNow = (note: { created_at: number }): boolean => Math.abs(note.created_at - Date.now() / 1000) <= 600;
/**
 * The page hands back a note it was given signed, to be sent again: sent as it is, so trying again never makes a second
 * one. Null where nothing was signed yet. One that isn't this account's own, or not this very note, is refused.
 */
function signedBefore(given: object, unsigned: { kind: number; tags: string[][]; content: string; created_at: number }, me: string): NostrEvent | null {
  const { id, sig, pubkey } = given as { id?: unknown; sig?: unknown; pubkey?: unknown };
  if (sig === undefined) return null;
  const event = { ...unsigned, id, sig, pubkey } as NostrEvent;
  if (typeof id !== "string" || typeof sig !== "string" || pubkey !== me || !verifyNostrEvent(event)) throw new Error("refused");
  return event;
}

/**
 * A note of the person's own, signed at their press on BitLogin's page (a look, an item): published to their own write
 * relays and BitLogin's, so it follows them even if the world that asked drops it.
 */
async function publishOwn(event: NostrEvent, me: string): Promise<{ event: NostrEvent; accepted: number }> {
  let mine: string[] = [];
  const finder = readPool([...new Set([...discoveryRelayUrls, ...vaultRelayUrls])].slice(0, 8));
  try {
    mine = writeRelaysFrom((await finder.queryQuorum({ kinds: [RELAY_LIST_KIND], authors: [me], limit: 2 }, 4000)).outcomes.flatMap((o) => o.events), me);
  } catch {
    mine = [];
  } finally {
    finder.closeAll();
  }
  const pool = readPool([...new Set([...mine, ...session.relays, ...vaultRelayUrls])].slice(0, 16));
  try {
    return { event, accepted: countAcknowledgements(await pool.publishAll(event, 6000)) };
  } catch {
    // Signed, and perhaps sent: the page is given the note, so what it tries again is this one and no other.
    return { event, accepted: 0 };
  } finally {
    pool.closeAll();
  }
}

/**
 * The origin this worker actually runs in, derived rather than accepted.
 *
 * Every vault call used to take `origin` from the message payload, which made
 * the per-origin binding -- the vault's ENTIRE authorization model -- advisory:
 * a caller could claim any origin, bind another site's wallet to itself, or
 * plant a wallet under a victim origin. The worker is same-origin with its
 * page and can simply look. A dedicated worker's self.location.origin is the
 * origin of the script's URL, which is the embedding page's origin.
 */
function selfOrigin(): string {
  try {
    return new URL(self.location.href).origin;
  } catch {
    return "";
  }
}

/** Where a site's signer keeps the receipts it was handed, by site. */
const HELD_RECEIPTS = "bitlogin:held:v1:";

/**
 * How long a relay may take to accept a connection before it counts as not answering (docs/panel-speed-2026-11-23.md).
 * Without it a relay that accepts and then says nothing (relay.nostr.band, measured 2026-11-23) held every question
 * for eight seconds before that question's own timer even started. Three covers the slowest relay seen to answer
 * (2.7 s). A question still waits for every relay that connects, so what is written after a read is built on all
 * that answered.
 */
const READ_CONNECT_MS = 3000;
/**
 * And how long a relay that did connect may take to answer one question, on its own limit: a relay that connects and
 * then says nothing is cut off here, not left to each question's longer timer. Relays that answer were measured to
 * answer within a third of a second of connecting.
 */
const READ_ANSWER_MS = 2500;
/** The worker's relay connections, kept between actions, and the relays that failed a moment ago (relayKeeper.ts). */
const relayKeeper = new RelayKeeper(READ_CONNECT_MS, Date.now, (url, connectTimeoutMs) =>
  new RelayConnection(url, { connectTimeoutMs, ...(url === BITRELAY_KEEPS ? { signInAs: (pubkey: string) => bitRelayRoom.signInAs(pubkey) } : {}) })
);
/** One call to BitRelay, with a proof signed for exactly that address, method and body, and for nothing else. */
function callBitRelay(signer: NostrSigner, path: BitrelayPath, method: "GET" | "POST", bodyHash: string | null, body?: string): Promise<Response> {
  const event = signer.signEvent(relayProofTemplate(path, method, bodyHash, bytesToHex(randomBytes(16)), Date.now() / 1000));
  const json = new TextEncoder().encode(JSON.stringify(event));
  let binary = "";
  for (const byte of json) binary += String.fromCharCode(byte);
  return fetch(`${BITRELAY}${path}`, {
    method,
    headers: { Authorization: `Nostr ${btoa(binary)}`, ...(method === "POST" ? { "Content-Type": "application/json" } : {}) },
    ...(method === "POST" ? { body } : {}),
    credentials: "omit",
    cache: "no-store",
    referrerPolicy: "no-referrer",
    // BitRelay's own answer only: a redirect anywhere is an error, never followed.
    redirect: "error",
    signal: AbortSignal.timeout(20_000)
  });
}
/** The room BitRelay keeps for the person, for BitLogin's own records (bitRelayRoom.ts). */
const bitRelayRoom = new BitRelayRoom({
  url: BITRELAY_KEEPS,
  // The person's own key alone: never a guest's, nor a headset's own.
  person: () => (session.signer && !session.guest && !session.deviceGrant ? session.signer.getPublicKey() : null),
  key: () => session.everydayPrivateKey,
  // Where the choice can't be read, it isn't used.
  used: async () => {
    const { sure, stopped } = await relayChoices();
    return sure && !stopped.includes(BITRELAY_KEEPS);
  },
  relays: () => readPool([...new Set([BITRELAY_KEEPS, ...cleanRelays(session.relays), ...vaultRelayUrls])].slice(0, 12)),
  send: async (event) => (await readPool([BITRELAY_KEEPS]).publishAll(event, 6000))[0]!.result,
  usage: () => bitRelayUsage()
});
/** BitRelay's count of what the person has there. Read by the worker for itself, and told to no page. It creates nothing there. A local copy never asks BitRelay. */
async function bitRelayUsage(): Promise<unknown> {
  if (!isSignInAddress(selfOrigin()) || isLocalAddress(selfOrigin()) || !session.signer) return null;
  const response = await callBitRelay(session.signer, BITRELAY_PATHS.usage, "GET", null);
  return response.ok ? response.json() : null;
}
/** A world's records for its visitor, sent to BitRelay signed in as them (worldSends.ts). */
const worldSends = new WorldSends({
  url: BITRELAY_KEEPS,
  signInAs: (pubkey) => bitRelayRoom.signInAs(pubkey),
  usage: bitRelayUsage,
  there: async (event) => {
    const replaces = event.kind === 0 || event.kind === 3 || (event.kind >= 10_000 && event.kind < 20_000);
    const addressed = event.kind >= 30_000 && event.kind < 40_000;
    if (!replaces && !addressed) return 0;
    const d = event.tags.find((t) => t[0] === "d")?.[1] ?? "";
    const pool = readPool([BITRELAY_KEEPS]);
    try {
      const said = (await pool.queryQuorum({ kinds: [event.kind], authors: [event.pubkey], ...(addressed ? { "#d": [d] } : {}), limit: 1 })).outcomes[0];
      return said?.responded ? Math.max(0, ...said.events.map(bytesOf)) : null;
    } finally {
      pool.closeAll();
    }
  },
  stands: async (event) => {
    const d = event.tags.find((t) => t[0] === "d")?.[1] ?? "";
    const from = { authors: [event.pubkey], limit: 20 };
    const pool = readPool([...new Set([BITRELAY_KEEPS, ...cleanRelays(session.relays), ...vaultRelayUrls])].slice(0, 12));
    try {
      const [there, byId, byAddress] = (
        await Promise.all([
          pool.queryQuorum({ ...from, kinds: [event.kind], "#d": [d] }),
          pool.queryQuorum({ ...from, kinds: [5], "#e": [event.id] }),
          pool.queryQuorum({ ...from, kinds: [5], "#a": [`${event.kind}:${event.pubkey}:${d}`] })
        ])
      ).map((found) => found.outcomes) as [RelayQueryOutcome[], RelayQueryOutcome[], RelayQueryOutcome[]];
      // BitRelay alone can't say: a newer one, or its deletion, may never have reached it.
      if (![there, byId, byAddress].every((answers) => answers.some((o) => o.responded && o.relayUrl !== BITRELAY_KEEPS))) return null;
      return stillStands(event, there.flatMap((o) => o.events), [...byId, ...byAddress].flatMap((o) => o.events));
    } finally {
      pool.closeAll();
    }
  }
});
const readPool = (urls: string[]): RelayPool => {
  const pool = new RelayPool(urls, {
    connectTimeoutMs: READ_CONNECT_MS,
    connectionFor: relayKeeper.connectionFor,
    notWaitedFor: relayKeeper.notWaitedFor,
    heard: relayKeeper.heard
  });
  const ask = pool.queryQuorum.bind(pool);
  pool.queryQuorum = async (filter, timeoutMs = READ_ANSWER_MS) => {
    const found = await ask(filter, Math.min(timeoutMs, READ_ANSWER_MS));
    bitRelayRoom.heard(filter, found.outcomes);
    return found;
  };
  return pool;
};
/**
 * How long, after two relays have taken a store's record, the rest are still given (docs/panel-speed-2026-11-23.md).
 * The stores count a record as kept once two have, as before. Every relay that is answering takes it within this; a
 * relay that connects and never answers cost each record its whole six seconds, one after another, and sats paid for
 * took eighteen to show.
 */
const SEND_GRACE_MS = 1500;
/** A careful read, and records sent until two relays have taken them and the rest have had their moment. */
const storePool = (urls: string[]): RelayPool => {
  const pool = readPool(urls);
  pool.publishAll = (event, timeoutMs) => pool.publishEnough(event, timeoutMs, 2, SEND_GRACE_MS);
  return pool;
};

/** Relays for the paying screens: asked together, and not waited on to the last one (quickRelays.ts). */
const quick = (urls: readonly string[]) => quickRelays(urls, (url) => readPool([url]));

/** Paying and buying are done on BitLogin's own pages, and nowhere a copy of the widget is hosted. */
function requireSignInAddress(): void {
  if (!isSignInAddress(selfOrigin())) throw new Error("That is done at BitLogin's own address.");
}

/**
 * The site a wallet connection is for. This page's own origin, always, except in one place: at one of BitLogin's
 * own sign-in addresses the page may name the site, because there the page is BitLogin's panel or window
 * answering for a world, and the person is shown that world's address before anything is shared (§SW20). In a
 * vendored copy at an application's address a named site is refused, so a host can never adopt, or be handed, a
 * wallet the user connected to another site.
 */
function walletSite(named: unknown): string {
  if (named === undefined) return selfOrigin();
  const site = grantSite(named);
  if (!site || !isSignInAddress(selfOrigin())) throw new Error("A wallet connection is for this site only.");
  return site;
}

function requireVault(): VaultSession {
  if (!session.signer) throw new Error("No identity is unlocked in this session.");
  if (!session.connectionVaultRoot) {
    throw new Error(
      session.vaultKnown
        ? "This account predates the Connection Vault. Enable it from your BitLogin account manager (recovery phrase required)."
        : "Sign in again to use wallet connections on this device."
    );
  }
  session.vault ??= new VaultSession(session.connectionVaultRoot.slice());
  return session.vault;
}

function summarize(decrypted: DecryptedConnectionRecord): VaultConnectionSummary {
  const { record } = decrypted;
  const summary: VaultConnectionSummary = {
    connectionId: record.connection_id,
    connectionType: record.connection_type,
    label: record.label,
    state: record.state,
    origin: record.application_binding.origin,
    createdAt: record.created_at,
    updatedAt: record.updated_at
  };
  if (record.connection_type === "nwc" && record.state !== "deleted") {
    const credential = record.credential as unknown as NwcCredential;
    summary.walletPubkey = credential.wallet_pubkey;
    summary.relayCount = credential.relays?.length;
  }
  return summary;
}

/** Fetch + decrypt the live (non-deleted) connections. */
async function listLiveConnections(): Promise<{
  vault: VaultSession;
  connections: DecryptedConnectionRecord[];
  rollbackWarnings: string[];
  unreadable: string[];
  truncated: boolean;
  quorumMet: boolean;
}> {
  const vault = requireVault();
  const listed = await vault.listConnections({ relayUrls: vaultRelayUrls, store });
  return {
    vault,
    connections: listed.connections.filter((c) => c.record.state !== "deleted"),
    rollbackWarnings: listed.rollbackWarnings,
    unreadable: listed.unreadable,
    truncated: listed.truncated,
    quorumMet: listed.quorumMet
  };
}

async function findConnection(connectionId: string): Promise<{
  vault: VaultSession;
  connection: DecryptedConnectionRecord;
}> {
  const { vault, connections } = await listLiveConnections();
  const connection = connections.find((c) => c.record.connection_id === connectionId);
  if (!connection) throw new Error("That connection no longer exists.");
  return { vault, connection };
}

// ---- NIP-46 remote-signer session (§LM5) ----
// Deliberately separate from `session`: a remote-signer session has no account,
// no vault, and nothing persisted. The ephemeral client key never leaves this
// worker (§LM5.4); close() ends everything.
let nip46: { client: Nip46Client; userPubkey: string } | null = null;
let nostrconnectPending: {
  clientSecretKey: Uint8Array;
  relayUrls: string[];
  secret: string;
  abort: AbortController;
} | null = null;

function postAuthUrlNotification(url: string): void {
  toPage({ notify: "nip46-auth-url", url });
}

function requireNip46(): { client: Nip46Client; userPubkey: string } {
  if (!nip46) throw new Error("No remote signer is connected.");
  return nip46;
}

/** Ends a superseded or abandoned nostrconnect attempt for real (BL-22):
 *  the active listener is cancelled and the pending ephemeral key wiped --
 *  never merely dereferenced. NOT used when the key's ownership transfers
 *  into an adopted Nip46Client. */
function discardNostrconnectPending(): void {
  if (!nostrconnectPending) return;
  nostrconnectPending.abort.abort();
  wipe(nostrconnectPending.clientSecretKey);
  nostrconnectPending = null;
}

/** Retires a session with local revocation FIRST (BL-26): the logout event
 *  is pre-signed while the key exists, then close() immediately rejects
 *  every pending request and wipes keys -- nothing can resolve after logout
 *  begins -- and only then is the courtesy event delivered, asynchronously
 *  and bounded. Current NIP-46 defines logout as a courtesy, never a
 *  security boundary, so its delivery is allowed to fail silently. */
function retireNip46Client(client: Nip46Client): void {
  const farewell = client.buildLogoutEvent();
  client.close();
  if (farewell) void client.publishCourtesy(farewell);
}

function adoptNip46Client(client: Nip46Client, userPubkey: string): void {
  if (nip46) retireNip46Client(nip46.client);
  nip46 = { client, userPubkey };
}

/**
 * VR way's notice on the phone: the account tells itself, sealed and wrapped, on its own DM relays, what was done in
 * VR here: a payment, a profile or relay list changed, notes deleted. The site is the session's. With no DM relays
 * named, nothing is sent. It is no limit and blocks nothing.
 */
async function tellPhoneInVr(what: Parameters<typeof vrNoticeText>[0]): Promise<number> {
  const { signer } = requireUnlocked();
  if (!session.signerOnly || !session.vr || !session.site) throw new Error("refused");
  const me = signer.getPublicKey();
  const finder = readPool([...new Set([...session.relays, ...vaultRelayUrls])].slice(0, 12));
  let dmRelays: string[] = [];
  try {
    const found = await finder.queryQuorum({ kinds: [MESSAGE_RELAYS_KIND], authors: [me], limit: 2 }, 4000);
    const newest = found.outcomes.flatMap((o) => o.events).filter((e) => e.kind === MESSAGE_RELAYS_KIND && e.pubkey === me && verifyNostrEvent(e)).sort((a, b) => b.created_at - a.created_at)[0];
    dmRelays = [...new Set((newest?.tags ?? []).filter((t) => t[0] === "relay").map((t) => cleanMessageRelay(t[1])).filter(Boolean))].slice(0, 8);
  } finally {
    finder.closeAll();
  }
  if (!dmRelays.length) return 0;
  const wrap = selfNotice(signer, vrNoticeText(what, session.site), Date.now() / 1000);
  const pool = readPool(dmRelays);
  try {
    return (await pool.publishAll(wrap, 6000)).filter((o) => o.result.ok).length;
  } finally {
    pool.closeAll();
  }
}

/**
 * The floor under a profile or a relay list signed in VR (embedded/vrPost.ts): read against what the person's relays
 * hold now, by this worker. A profile keeps where money and its verified name point; a relay list keeps every relay
 * it has. Where what is there now can't be read, nothing is signed. Throws in words a world can show.
 */
async function vrFloor(asked: { kind: number; content: string; tags: string[][] }): Promise<void> {
  const { signer } = requireUnlocked();
  const me = signer.getPublicKey();
  if (asked.kind !== 0 && asked.kind !== 10002) throw new Error(VR_OWN_PAGE);
  const relayUrls = [...new Set([...session.relays, ...discoveryRelayUrls, ...vaultRelayUrls])].slice(0, 12);
  if (relayUrls.length === 0) throw new Error(`What you have now couldn't be read, so it can't be changed from here. ${VR_OWN_PAGE}`);
  const pool = readPool(relayUrls);
  let newest: NostrEvent | undefined;
  let answered = false;
  try {
    const found = await pool.queryQuorum({ kinds: [asked.kind], authors: [me], limit: 2 }, 4000);
    answered = found.respondedCount > 0;
    newest = found.outcomes.flatMap((o) => o.events).filter((event) => event.kind === asked.kind && event.pubkey === me && verifyNostrEvent(event)).sort((a, b) => b.created_at - a.created_at)[0];
  } finally {
    pool.closeAll();
  }
  if (!answered) throw new Error(`What you have now couldn't be read, so it can't be changed from here. Try again, or ${VR_OWN_PAGE[0]!.toLowerCase()}${VR_OWN_PAGE.slice(1)}`);
  if (asked.kind === 0 && !profileKeepsMoney(asked.content, newest?.content ?? "{}")) throw new Error(`Your lightning address and verified name are changed only on BitLogin's own page. ${VR_OWN_PAGE}`);
  if (asked.kind === 10002 && !relayListKeeps(asked.tags, newest?.tags ?? [])) throw new Error(`A few relays can be added from here, after the ones you have. Anything else in your relay list is changed only on BitLogin's own page. ${VR_OWN_PAGE}`);
}

/** A visible signer frame's listening for a take-back made elsewhere (`signerWatch`): one at a time. */
let takeBackWatch: { closers: (() => void)[]; wait: () => void } | null = null;
const stopTakeBackWatch = (): void => {
  const was = takeBackWatch;
  takeBackWatch = null;
  if (!was) return;
  was.wait();
  for (const close of was.closers) {
    try {
      close();
    } catch {
      /* already gone */
    }
  }
};

/**
 * A sign-in here, now: when it was, kept for the take-back check of the widget inside an application (TB11). A
 * take-back made before it ends nothing of it. Never for a signer frame's session, which keeps its own grant's time.
 */
async function markSignedIn(): Promise<void> {
  if (!session.everydayPrivateKey || session.signerOnly) return;
  const now = Math.floor(Date.now() / 1000);
  await store.set(widgetCheckKey(getPublicKeyHex(session.everydayPrivateKey)), writeWidgetCheck({ at: now, checkedAt: now, seenAt: 0 })).catch(() => {});
  void rememberSignedIn();
}

/**
 * The app this widget is in, put in the person's own sealed record of where they signed in (2026-12-09, docs/take-back.md
 * TB11.2, D-T2), so /sites/ lists it on every device. Only where the app is new to the record: this browser keeps what
 * it last knew of it, so returning to an app asks nothing and writes nothing. Never written blind: with no relay
 * answering, an app named only on another device would be dropped, so nothing is written till one does.
 */
async function rememberSignedIn(): Promise<void> {
  if (!session.signer || !widgetChecked()) return;
  const signer = session.signer;
  const site = selfOrigin();
  const me = signer.getPublicKey();
  const localKey = `${SIGNED_IN_D}:${me}`;
  const read = (raw: unknown) => {
    try {
      return typeof raw === "string" ? readSignedInAt(JSON.parse(raw)) : null;
    } catch {
      return null;
    }
  };
  const local = read(await store.get(localKey).catch(() => undefined)) ?? NOTHING_SIGNED_IN;
  if (!signedInChanges(local, site)) return;
  const relayUrls = [...new Set([...cleanRelays(session.relays), ...vaultRelayUrls])].slice(0, 12);
  const pool = readPool(relayUrls);
  try {
    const found = await pool.queryQuorum({ kinds: [TAKE_BACK_KIND], authors: [me], "#d": [SIGNED_IN_D], limit: 2 }, 5000);
    if (found.respondedCount < Math.min(2, relayUrls.length) || session.signer !== signer) return;
    const now = Date.now() / 1000;
    const newest = newestOwnRecord(found.outcomes.flatMap((o) => o.events), me, SIGNED_IN_D, now);
    let onRelays: SignedInAt | null = null;
    if (newest) {
      try {
        onRelays = readSignedInAt(JSON.parse(signer.nip44Decrypt(me, newest.content)));
      } catch {
        onRelays = null;
      }
      // A record that can't be read is not replaced by one built without it.
      if (!onRelays) return;
    }
    const known = mergeSignedInAt(onRelays ?? NOTHING_SIGNED_IN, local);
    if (!signedInChanges(known, site)) return void (await store.set(localKey, writeSignedInAt(known)).catch(() => {}));
    const next = mergeSignedInAt(known, { apps: [{ site, at: Math.floor(now) }] });
    const event = signer.signEvent({
      kind: TAKE_BACK_KIND,
      created_at: Math.max(Math.floor(now), (newest?.created_at ?? 0) + 1),
      tags: [["d", SIGNED_IN_D]],
      content: signer.nip44Encrypt(me, writeSignedInAt(next))
    });
    const accepted = countAcknowledgements(await pool.publishAll(event, 6000));
    if (accepted >= Math.min(2, relayUrls.length)) await store.set(localKey, writeSignedInAt(next)).catch(() => {});
  } catch {
    // Relays gone: the next sign-in or load here tries again.
  } finally {
    pool.closeAll();
  }
}

/**
 * One round of asking the relays for the account's take-back record and relay list: shared for ten seconds by
 * everything checking for this account here (frames that load together, a page and its signer frames), as TB5 has it.
 * Null where another is asking now and didn't finish in a few seconds: nothing was learned this time.
 */
async function takeBackRound(me: string, relayUrls: string[], fresh: boolean): Promise<NonNullable<ReturnType<typeof readTakeBackRound>> | null> {
  const roundKey = takeBackRoundKey(me);
  const readRound = async () => readTakeBackRound(await store.get(roundKey).catch(() => undefined), Date.now() / 1000);
  let round = fresh ? null : await readRound();
  for (let waited = 0; round?.pending && waited < 6000; waited += 300) {
    await new Promise((done) => setTimeout(done, 300));
    round = await readRound();
  }
  if (round?.pending) return null;
  if (round) return round;
  const now = Date.now() / 1000;
  await store.set(roundKey, JSON.stringify({ at: Math.floor(now), pending: true })).catch(() => {});
  const pool = readPool(relayUrls);
  let records: Awaited<ReturnType<RelayPool["queryQuorum"]>>;
  let lists: Awaited<ReturnType<RelayPool["queryQuorum"]>>;
  try {
    [records, lists] = await Promise.all([
      pool.queryQuorum({ kinds: [TAKE_BACK_KIND], authors: [me], "#d": [TAKE_BACK_D], limit: 2 }, 5000),
      pool.queryQuorum({ kinds: [RELAY_LIST_KIND], authors: [me], limit: 2 }, 5000)
    ]);
  } catch (err) {
    await store.delete(roundKey).catch(() => {});
    throw err;
  } finally {
    pool.closeAll();
  }
  const made = { at: Math.floor(now), asked: relayUrls.length, answered: records.respondedCount, records: records.outcomes.flatMap((o) => o.events).slice(0, 24), lists: lists.outcomes.flatMap((o) => o.events).slice(0, 24) };
  await store.set(roundKey, JSON.stringify(made)).catch(() => {});
  return made;
}

/** How long one relay may take in a round somebody is waiting on, its connection included. */
const QUICK_ROUND_MS = 2500;
/**
 * A round of its own for BitLogin's window, where the person waits (docs/sign-in-window.md §SW18): each relay by itself,
 * so one that says nothing costs its own time and no more, and the round goes on with those that answered. What counts as
 * learned is the caller's to judge, by the same rule as any round (`checkLearned`). Never written down for the frames that
 * share theirs: it may have heard fewer relays than they would wait for.
 */
async function quickTakeBackRound(me: string, relayUrls: string[]): Promise<{ asked: number; answered: number; records: NostrEvent[] }> {
  const answers = await Promise.all(
    relayUrls.map(async (url) => {
      const pool = readPool([url]);
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const asked = pool.queryQuorum({ kinds: [TAKE_BACK_KIND], authors: [me], "#d": [TAKE_BACK_D], limit: 2 }, QUICK_ROUND_MS);
        return await Promise.race([asked, new Promise<null>((done) => (timer = setTimeout(() => done(null), QUICK_ROUND_MS)))]);
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
        pool.closeAll();
      }
    })
  );
  const heard = answers.filter((answer) => answer !== null && answer.respondedCount > 0);
  return { asked: relayUrls.length, answered: heard.length, records: heard.flatMap((answer) => answer!.outcomes.flatMap((o) => o.events)).slice(0, 24) };
}

/**
 * What this browser has seen taken back for the account, joined with a record just read, and kept (docs/take-back.md
 * TB11.3). The rule is applied to the join, so a newer record with an entry left out can't undo one seen here.
 */
async function seenTakenBack(me: string, record: TakenBack | null, nowSeconds: number): Promise<TakenBack | null> {
  const seen = readSeenTakenBack(await store.get(takeBackSeenKey(me)).catch(() => undefined));
  if (!record) return seen;
  const joined = seen ? mergeTakenBack(seen, record, nowSeconds) : record;
  await store.set(takeBackSeenKey(me), writeTakenBack(joined)).catch(() => {});
  return joined;
}

/**
 * The widget inside an application, at an address of its own (TB11): not one of BitLogin's own addresses, where
 * "sign out of every site" is pressed and must not sign the person out of BitLogin itself. (BitLogin's own pages at a
 * local address say so themselves: their widget never asks.)
 */
let ownPageHere = false;
const widgetChecked = (): boolean => !session.signerOnly && !session.deviceGrant && !ownPageHere && !!selfOrigin() && !SIGN_IN_ADDRESSES.includes(selfOrigin());

/** Where BitLogin's own storage notes that a world's store was carried from, once (docs/storage-access.md SA6). */
const LIFTED_PREFIX = "bitlogin:lifted:v1:";
/**
 * What a family's guest was let do in a world beyond a note and a reaction, at its press on BitLogin's card in VR
 * (docs/vr-way.md, "Allow in VR"): by site, for that guest's own key only. Not a secret: a list of names.
 */
const GUEST_MORE_PREFIX = "bitlogin:guest-more:v1:";
/** Signed out here by the person's own press, by site or family: BitLogin's window then puts its whole question. */
const SIGNED_OUT_PREFIX = "bitlogin:signed-out:v1:";
async function loadGuestMore(site: string, pubkey: string, nowSeconds: number): Promise<WorldMore[]> {
  try {
    const kept = JSON.parse((await store.get(GUEST_MORE_PREFIX + site)) ?? "null") as { v?: unknown; pubkey?: unknown; more?: unknown; until?: unknown } | null;
    if (!kept || kept.v !== 1 || kept.pubkey !== pubkey || typeof kept.until !== "number" || nowSeconds >= kept.until) return [];
    return cleanMore(kept.more);
  } catch {
    return [];
  }
}
/** The site and family a carry-over is for (SA6): an origin, and only the family it belongs to. */
function liftPlace(payload: unknown): { site: string; family: string | null } {
  const p = payload as { site?: unknown; family?: unknown };
  const site = cleanOrigin(p.site);
  if (!site) throw new Error("Not a site.");
  const family = typeof p.family === "string" && readFamily(p.family) && inFamily(site, p.family) ? p.family : null;
  return { site, family };
}
/** A sealed box carried between this frame's two workers: from a throwaway sender, and nothing else. */
function readLifted(input: unknown): { senderPublicKey: string; payload: string } | null {
  const s = input as { senderPublicKey?: unknown; payload?: unknown } | null;
  if (!s || typeof s !== "object" || typeof s.senderPublicKey !== "string" || !/^[0-9a-f]{64}$/u.test(s.senderPublicKey)) return null;
  if (typeof s.payload !== "string" || s.payload.length === 0 || s.payload.length > 200_000) return null;
  return { senderPublicKey: s.senderPublicKey, payload: s.payload };
}
/** A carry step refused, with its reason (embedded/carry.ts): said to BitPortal's page as `why`. */
const carryRefused = (why: CarryRefusal): Error => Object.assign(new Error(`carry: ${why}`), { code: `carry-${why}` });

async function handle(action: string, payload: unknown, id = ""): Promise<unknown> {
  // VR way: where the person chose it at the pairing, the wallet's and the files' own actions too, and nothing more.
  if (session.signerOnly && !SIGNER_ONLY_ACTIONS.has(action) && !(session.vr && VR_ACTIONS.has(action))) {
    throw new Error("This session can only sign. Sign in at your own BitLogin page for anything else.");
  }
  // And two of those only narrowly: never the pay limit, and nothing opened but what a known selling service sealed.
  if (session.signerOnly && !SIGNER_ONLY_ACTIONS.has(action) && !vrNarrow(action, payload, (key) => UNLOCK_SERVICES.some((service) => service.pubkey === key) || isLocalAddress(selfOrigin()))) {
    throw new Error("This session can only sign. Sign in at your own BitLogin page for anything else.");
  }
  // Way 2: a headset holding its own key makes passes, keeps and checks its grant, and nothing else.
  if (session.deviceGrant && !DEVICE_ACTIONS.has(action)) throw Object.assign(new Error(FROM_PHONE), { code: "from-phone" });
  // Opened in another world, and still kept by the lock-keeper (lockKeeper.ts): open here too, with no PIN.
  if (!lockKey) {
    const offered = keeperOffers();
    if (offered && (await readLock(store))) lockKey = offered;
    else if (offered) wipe(offered);
  }
  // With the lock on, a session nobody has used for a while locks itself before anything more is done with it. While
  // the keeper holds the key it keeps that rule across every world, and tells each when the time is up.
  if (lockKey && action !== "configure" && !keeperHolds() && Date.now() - lastUsed > LOCK_LIMITS.idleSec * 1000) lockNow();
  if (!NOT_USE.has(action)) {
    lastUsed = Date.now();
    keeperUsed();
  }
  switch (action) {
    // ---- The optional lock (lock.ts) ----

    case "lockStatus":
      return lockStatus();

    // Turn it on, or change the PIN. Only with a full session unlocked: the key that is sealed is the one in hand.
    case "lockEnable": {
      requireUnlocked();
      if ((await readLock(store)) && !lockKey) throw new Error("Unlock first.");
      const words = await wordsHere();
      const fresh = await setLockPin(store, (payload as LockPinPayload).pin, lockKey ?? undefined);
      await resealKeptAccounts(lockKey, fresh);
      if (lockKey) wipe(lockKey);
      lockKey = fresh;
      await persistSession(words);
      keeperHold(fresh);
      return lockStatus();
    }

    case "lockSetDevice": {
      requireUnlocked();
      if (!lockKey) throw new Error("Turn the lock on first.");
      const p = payload as LockDevicePayload;
      const prf = base64urlToBytes(String(p.prfOutput));
      try {
        await setLockDevice(store, lockKey, String(p.credentialId), prf);
      } finally {
        wipe(prf);
      }
      return lockStatus();
    }

    case "lockRemoveDevice": {
      requireUnlocked();
      if (!lockKey) throw new Error("Turn the lock on first.");
      await removeLockDevice(store);
      return lockStatus();
    }

    case "lockDisable": {
      requireUnlocked();
      if ((await readLock(store)) && !lockKey) throw new Error("Unlock first.");
      const words = await wordsHere();
      await resealKeptAccounts(lockKey, null);
      await removeLock(store);
      if (lockKey) wipe(lockKey);
      lockKey = null;
      await persistSession(words);
      keeperClear("off");
      return lockStatus();
    }

    case "lockNow": {
      if (!lockKey) throw new Error("The lock is not on.");
      lockNow();
      keeperClear("locked");
      return lockStatus();
    }

    // Open it, with the PIN or with the device. A wrong try is counted; one too many removes the lock and the
    // cached session with it, and the user signs in again the ordinary way.
    case "lockOpen": {
      const p = payload as LockOpenPayload;
      let result: OpenResult;
      if (typeof p.prfOutput === "string") {
        const prf = base64urlToBytes(p.prfOutput);
        try {
          result = await openLockWithDevice(store, prf);
        } finally {
          wipe(prf);
        }
      } else {
        result = await openLockWithPin(store, p.pin);
      }
      if (result.ok) {
        if (lockKey) wipe(lockKey);
        lockKey = result.lockKey;
        lastUsed = Date.now();
        const restored = await restoreFromCache();
        if (restored.restored && lockKey) keeperHold(lockKey);
        if (restored.restored) return { ok: true, left: LOCK_LIMITS.tries, removed: false, ...restored };
        // Nobody is signed in, and other accounts are kept under this lock: it is open, for one to be chosen.
        if ((await cachedSessionState(store)) === "none" && (await loadKept(store)).length > 0) {
          if (lockKey) keeperHold(lockKey);
          return { ok: true, left: LOCK_LIMITS.tries, removed: false, restored: false };
        }
        // The lock opened and there was nothing behind it that could be read: there is no lock to keep.
        await removeLock(store);
        lockNow();
        result = { ok: false, left: 0, removed: true };
      }
      if (result.removed) {
        lockNow();
        keeperClear("locked");
        await forgetEveryKeptAccount();
        await clearCachedSession(store);
        await signedOutHere();
      }
      return { ok: false, left: result.left, removed: result.removed, restored: false };
    }

    // ---- Signer hand-off (docs/sign-in-window.md) ----

    // The receiving side, first: a throwaway key for the hand-off to be sealed to.
    case "handoffBegin": {
      if (pendingHandoff) wipe(pendingHandoff);
      pendingHandoff = generatePrivateKey();
      return { recipientPublicKey: getPublicKeyHex(pendingHandoff) };
    }

    // The sending side: this worker has the session, and seals the everyday
    // key (only that) to the receiving worker's throwaway key.
    case "handoffExport": {
      const { everydayPrivateKey } = requireUnlocked();
      const sender = generatePrivateKey();
      const p = payload as HandoffExportPayload;
      try {
        // The profile is this worker's own finding (loadProfile), never a page's word.
        return sealHandoff(everydayPrivateKey, p.recipientPublicKey, sender, p.app, {
          ...(p.site !== undefined ? { site: p.site } : {}),
          // Who they are, as a world is told: an application too (2026-12-04, the owner: applications get the
          // profile, picture and about, as a world does). It still signs only what the user read and allowed.
          ...(session.profile ? { profile: session.profile } : {}),
          ...(p.remember === true ? { remember: true } : {}),
          ...(p.family !== undefined ? { family: p.family } : {}),
          ...(p.more !== undefined ? { more: p.more } : {}),
          // With the lock on, nothing is kept for any site: a key at rest in a site's storage would be a key
          // the lock does not cover. Every site is allowed for the visit, and asks at the sign-in address again.
          ...(lockKey ? { visitOnly: true } : {}),
          // When it was allowed, by this worker's clock, and where the user writes: what a signer needs to
          // find out later whether the site was taken back (docs/take-back.md).
          // Handed over again, it keeps the date it was allowed on, and never a later one than now.
          at: typeof p.at === "number" && p.at > 0 ? Math.min(p.at, Date.now() / 1000) : Date.now() / 1000,
          relays: session.relays
        });
      } finally {
        wipe(sender);
      }
    }

    // Before a site is handed again what was allowed earlier (allowed.ts, `standingFor`): relays are asked now, and only
    // a round that could have found a take-back, and found none since `at`, says it stands. Anything short of that, and
    // the person is asked in full. Never with the lock on: then nothing is kept for any site.
    case "allowedStands": {
      const { signer } = requireUnlocked();
      const p = payload as AllowedStandsPayload;
      if (session.signerOnly || lockKey || !(typeof p.at === "number" && p.at > 0)) return { stands: false };
      const me = signer.getPublicKey();
      const now = Date.now() / 1000;
      const round = await quickTakeBackRound(me, [...new Set([...cleanRelays(session.relays), ...vaultRelayUrls])].slice(0, 12)).catch(() => null);
      if (!round || session.signer !== signer) return { stands: false };
      const before = readSeenTakenBack(await store.get(takeBackSeenKey(me)).catch(() => undefined));
      const newest = newestTakeBackEvent(round.records, me, now);
      const record = newest ? openTakenBack(signer, newest.content) : null;
      if (record) await seenTakenBack(me, record, now);
      return { stands: stillAllowed({ site: p.site, ...(p.family ? { family: p.family } : {}), at: p.at }, { asked: round.asked, answered: round.answered, newestAt: newest ? newest.created_at : null, record, seen: before, here: await loadLocalTakenBack(me), now }) };
    }

    // The receiving side, last: open it with the throwaway key, which is
    // then gone. What results is a signer-only session, in memory. It is
    // never written to the session cache or the public record.
    // ---- What the embedded signer remembers for a site (signerGrant.ts) ----

    // Keep this hand-off for the site that asked, so the user is not asked again on its next page load. Only a
    // session that arrived by a hand-off is ever kept this way: a full session is never written as a grant.
    case "signerKeep": {
      const { everydayPrivateKey } = requireUnlocked();
      if (!session.signerOnly) throw new Error("Only a signer-only session can be remembered for a site.");
      const p = payload as SignerKeepPayload;
      const now = Date.now() / 1000;
      // Both before the `try`: a hand-off made for somewhere else is refused whole, and nothing it holds is let go for it.
      // An application's grant is for the site its hand-off was sealed for, and no other.
      if ((session.app && session.app.site !== p.site) || (session.site && session.site !== p.site)) throw new Error("This hand-off was for another site.");
      const family = session.family ?? session.memberOf;
      if (family && !inFamily(p.site, family)) throw new Error("This hand-off was for another site.");
      let kept = true;
      try {
        // Allowed for this visit only: nothing is kept, whatever the page asks.
        if (!session.remember) return { kept: false };
        // Allowed for every site of a family: kept once, under the family. A world's own grant (an older choice) is
        // forgotten, so what the user chose last is what applies. An application allowed with its family keeps two
        // (docs/site-family.md SF5a): its own set at its own address, and the family's, which holds no set.
        // Never an application's own set, which is another frame's at this address (the rule per frame): a family site's
        // sign-in leaves it be.
        if (session.family && !(await loadSignerGrant(store, p.site, now))?.permissions) await deleteSignerGrant(store, p.site);
        const grants = grantsToKeep({ site: p.site, app: session.app, family, more: cleanMore(session.more) });
        for (const g of grants) {
          // An application allowed with its family, where the family is signed in already as this account (from a
          // phone, with its choice of the VR way and its device's name): the family's grant stays exactly as it is.
          if (session.app && family && g.site === family) {
            const standing = await loadSignerGrant(store, family, now);
            if (standing && getPublicKeyHex(standing.everydayPrivateKey) === getPublicKeyHex(everydayPrivateKey)) continue;
          }
          kept =
            (await saveSignerGrant(
              store,
              {
                site: g.site,
                everydayPrivateKey,
                // The application's own grant for as long as the signer worked out for it; the family's by its own name.
                // Way 2: never past the account's grant for the headset's own key.
                until: Math.min(session.app && family && g.site === family ? keptUntil(now) : p.until, session.deviceGrant ? Number(session.deviceGrant.tags.find((t) => t[0] === "expiration")?.[1]) || 0 : Infinity),
                ...(p.name ? { name: p.name } : {}),
                ...(session.profile ? { profile: session.profile } : {}),
                at: session.grantAt ?? Math.floor(now),
                ...(session.relays.length ? { relays: session.relays } : {}),
                signed: [],
                ...(g.more ? { more: g.more } : {}),
                ...(g.memberOf ? { memberOf: g.memberOf } : {}),
                ...(session.device ? { device: session.device } : {}),
                ...(session.deviceGrant ? { deviceGrant: session.deviceGrant } : {}),
                ...(session.vr ? { vr: true } : {}),
                ...(g.permissions ? { permissions: g.permissions, signedSensitive: [] } : {})
              },
              now
            )) && kept;
          // Signed in here again: an earlier sign-out here says nothing any more.
          await store.delete(SIGNED_OUT_PREFIX + g.site).catch(() => {});
        }
      } finally {
        // The set is the application's, never the world signer's beside it (docs/vr-way.md, the rule per frame): once it
        // is kept for the application's own client, this session goes on as a site of the family, or the site alone.
        if (p.asWorld === true && session.app) {
          session.app = null;
          session.family = session.memberOf;
          session.memberOf = null;
        }
      }
      // The application at this address, allowed on the phone in the same press as VR way (docs/vr-way.md): its own
      // grant beside the family's, as `vrAllowApp` writes it after a press in VR. Never in this session.
      const beside = session.beside;
      session.beside = null;
      if (kept && beside && session.vr && session.family && !session.deviceGrant && mayHold(p.site, beside)) {
        await saveSignerGrant(
          store,
          {
            site: p.site,
            everydayPrivateKey,
            until: p.until,
            ...(p.name ? { name: p.name } : {}),
            ...(session.profile ? { profile: session.profile } : {}),
            at: session.grantAt ?? Math.floor(now),
            ...(session.relays.length ? { relays: session.relays } : {}),
            signed: [],
            memberOf: session.family,
            ...(session.device ? { device: session.device } : {}),
            permissions: beside,
            signedSensitive: []
          },
          now
        );
      }
      return { kept };
    }

    // The site's page was loaded again: what was kept for that site, if it is still in date, becomes a
    // signer-only session. It touches nothing a full session uses.
    // Whether a guest is kept here for a family: its public key, and nothing else of it. For BitLogin's own panel,
    // which says so and offers to secure it (docs/guest-accounts.md G3, G8).
    case "guestStatus": {
      const family = (payload as { family?: unknown }).family;
      const guest = typeof family === "string" && readFamily(family) ? await loadGuest(store, family) : null;
      return guest ? { pubkey: getPublicKeyHex(guest.key) } : {};
    }

    // "Don't ask again in this world" (docs/no-allow.md NA2): only a world's own signer, for the account it holds
    // there, and only that world. Said by the person on BitLogin's page; the frame passes it on.
    case "noAskSet": {
      if (!session.signerOnly || !session.signer || !session.site || session.app) throw new Error("refused");
      return { kept: await addNoAsk(store, session.site, session.signer.getPublicKey(), Date.now() / 1000) };
    }
    // For BitLogin's own /sites/ page: never a world's signer.
    case "noAskList": {
      if (session.signerOnly) throw new Error("refused");
      return { list: await loadNoAsk(store) };
    }
    case "noAskForget": {
      if (session.signerOnly) throw new Error("refused");
      const p = payload as { site?: unknown; pubkey?: unknown };
      if (typeof p.site !== "string") throw new Error("No world named.");
      await removeNoAsk(store, p.site, typeof p.pubkey === "string" ? p.pubkey : undefined);
      return {};
    }

    // Who is signed in to BitLogin, for a world's frame on BitLogin's own storage (docs/storage-access.md SA8, decided
    // 2026-12-09: being known needs no ask, acting does). Only the public key, name and picture.
    // A frame on its own store (a world's partition) is told nothing, as before.
    case "knownVisitor": {
      if (!onOwnStorage) return {};
      const who = parsePublicSession(await store.get(PUBLIC_SESSION_KEY).catch(() => undefined));
      if (!who) return {};
      // The name and picture from their own signed profile, as this device's list of accounts last read it.
      const listed = (await loadKept(store).catch(() => [])).find((entry) => entry.pubkey === who.pubkey);
      const name = listed?.name || who.name;
      return { pubkey: who.pubkey, ...(name ? { name } : {}), ...(listed?.picture ? { picture: listed.picture } : {}) };
    }

    // ---- Carrying a world's own store into BitLogin's own, once (docs/storage-access.md SA6) ----
    // Asked by BitLogin's own signer frame in a world, the first time it runs on BitLogin's own storage, of two workers
    // of its own: this one on BitLogin's own storage, and one on the world's own store, started for this alone. Only
    // that world's site and its family, as the browser reported them. Sealed from one to the other: the page that
    // passes it sees nothing but the sealed box. Nothing is ever written the other way.
    case "liftReady": {
      if (!onOwnStorage) throw new Error("Only BitLogin's own storage takes what a world's store kept.");
      const { site, family } = liftPlace(payload);
      const now = Date.now() / 1000;
      // Tried once per world, kept here, in BitLogin's own storage: the world's page reaches storage only through this
      // worker. Marked before anything is carried, so a carry that stops part way is not tried again: nothing is lost
      // by that, as what the world's store kept stays there.
      const mark = `${LIFTED_PREFIX}${site}`;
      if (await store.get(mark)) return { to: null, grant: false, familyGrant: false, guest: false };
      await store.set(mark, String(Math.floor(now)));
      const grant = !(await loadSignerGrant(store, site, now));
      const familyGrant = !!family && !(await loadSignerGrant(store, family, now));
      const guest = !!family && knownFamily(family);
      if (!grant && !familyGrant && !guest) return { to: null, grant, familyGrant, guest };
      return { to: await keepCarryKey(store, now), grant, familyGrant, guest };
    }
    case "liftSeal": {
      if (onOwnStorage) throw new Error("Only a world's own store gives what it kept.");
      const { site, family } = liftPlace(payload);
      const p = payload as { to?: unknown; grant?: unknown; familyGrant?: unknown; guest?: unknown };
      if (typeof p.to !== "string" || !/^[0-9a-f]{64}$/u.test(p.to)) throw new Error("No box to seal to.");
      const now = Date.now() / 1000;
      const grants = [p.grant === true ? await loadSignerGrant(store, site, now) : null, p.familyGrant === true && family ? await loadSignerGrant(store, family, now) : null].filter((g): g is NonNullable<typeof g> => g !== null);
      const guest = p.guest === true && family && knownFamily(family) ? await loadGuest(store, family) : null;
      try {
        if (!grants.length && !guest) return { sealed: null };
        const sender = generatePrivateKey();
        try {
          const sealer = new NostrSigner(sender.slice());
          const plain = JSON.stringify({ grants: grants.map(grantToCarry), ...(guest ? { guest: guest.phrase } : {}) });
          return { sealed: { senderPublicKey: sealer.getPublicKey(), payload: sealer.nip44Encrypt(p.to, plain) } };
        } finally {
          wipe(sender);
        }
      } finally {
        for (const g of grants) wipe(g.everydayPrivateKey);
        if (guest) wipe(guest.key);
      }
    }
    case "liftOpen": {
      if (!onOwnStorage) throw new Error("Only BitLogin's own storage takes what a world's store kept.");
      const { site, family } = liftPlace(payload);
      const sealed = readLifted((payload as { sealed?: unknown }).sealed);
      // The one-time key is taken here, once, whatever follows.
      const key = await takeCarryKey(store, Date.now() / 1000);
      if (!key || !sealed) {
        if (key) wipe(key);
        throw new Error("Nothing to open.");
      }
      let opened: { grants?: unknown; guest?: unknown };
      try {
        opened = JSON.parse(new NostrSigner(key.slice()).nip44Decrypt(sealed.senderPublicKey, sealed.payload)) as typeof opened;
      } finally {
        wipe(key);
      }
      const now = Date.now() / 1000;
      const kept: string[] = [];
      for (const raw of Array.isArray(opened.grants) ? opened.grants.slice(0, 2) : []) {
        const g = grantFromCarry(raw);
        if (!g) continue;
        try {
          // Only this world's own grant, or its family's; never over one BitLogin's own storage has.
          if ((g.site !== site && g.site !== family) || (await loadSignerGrant(store, g.site, now))) continue;
          if (await saveSignerGrant(store, g, now)) kept.push(g.site);
        } finally {
          wipe(g.everydayPrivateKey);
        }
      }
      const guest = typeof opened.guest === "string" && family && knownFamily(family) ? await takeLiftedGuest(store, family, opened.guest).catch(() => null) : null;
      return { kept, guest };
    }
    // The panel's own sign-in, carried at the press of "Stay signed in across worlds" (SA6): the panel's worker, on its
    // own store, seals the account it is signed in as to a one-time key on BitLogin's own storage. The same account,
    // signed in there once, and from then on in every world. Never where BitLogin's own storage has its lock on: a
    // sign-in there turns the lock off, and that is the person's to do.
    case "liftSessionReady": {
      if (!onOwnStorage) throw new Error("Only BitLogin's own storage takes a sign-in.");
      if (await readLock(store)) return { to: null, why: "locked" };
      return { to: await keepCarryKey(store, Date.now() / 1000) };
    }
    case "liftSessionSeal": {
      if (onOwnStorage) throw new Error("Only a world's own store gives its sign-in.");
      const to = (payload as { to?: unknown }).to;
      if (typeof to !== "string" || !/^[0-9a-f]{64}$/u.test(to)) throw new Error("No box to seal to.");
      // The session in hand, or the one kept here where it is open: a locked one can't be read without its PIN.
      const held = session.signer && !session.signerOnly && session.everydayPrivateKey && session.accountId && session.recoveryPublicKey && session.activeCredentialEvent && session.activeRecoveryEvent;
      const data = held
        ? {
            everydayPrivateKey: session.everydayPrivateKey!.slice(),
            accountId: session.accountId!,
            recoveryPublicKey: session.recoveryPublicKey!,
            activeCredentialEvent: session.activeCredentialEvent!,
            activeRecoveryEvent: session.activeRecoveryEvent!,
            ...(session.connectionVaultRoot ? { connectionVaultRoot: session.connectionVaultRoot.slice() } : {}),
            ...(session.vaultKnown ? { vaultEnabled: session.connectionVaultRoot !== null } : {}),
            everydayKeyDerived: session.everydayKeyDerived
          }
        : await loadCachedSession(store, lockKey).catch(() => null);
      if (!data) return { sealed: null };
      const sender = generatePrivateKey();
      try {
        const sealer = new NostrSigner(sender.slice());
        const plain = JSON.stringify({
          key: Array.from(data.everydayPrivateKey, (b) => b.toString(16).padStart(2, "0")).join(""),
          accountId: data.accountId,
          recoveryPublicKey: data.recoveryPublicKey,
          activeCredentialEvent: data.activeCredentialEvent,
          activeRecoveryEvent: data.activeRecoveryEvent,
          ...(data.connectionVaultRoot ? { vaultRoot: Array.from(data.connectionVaultRoot, (b) => b.toString(16).padStart(2, "0")).join("") } : {}),
          ...(typeof data.vaultEnabled === "boolean" ? { vaultEnabled: data.vaultEnabled } : {}),
          ...(typeof data.everydayKeyDerived === "boolean" ? { everydayKeyDerived: data.everydayKeyDerived } : {})
        });
        return { sealed: { senderPublicKey: sealer.getPublicKey(), payload: sealer.nip44Encrypt(to, plain) } };
      } finally {
        wipe(sender);
        wipe(data.everydayPrivateKey);
        if (data.connectionVaultRoot) wipe(data.connectionVaultRoot);
      }
    }
    case "liftSessionOpen": {
      if (!onOwnStorage) throw new Error("Only BitLogin's own storage takes a sign-in.");
      const sealed = readLifted((payload as { sealed?: unknown }).sealed);
      const key = await takeCarryKey(store, Date.now() / 1000);
      if (!key || !sealed) {
        if (key) wipe(key);
        throw new Error("Nothing to open.");
      }
      let p: Record<string, unknown>;
      try {
        p = JSON.parse(new NostrSigner(key.slice()).nip44Decrypt(sealed.senderPublicKey, sealed.payload)) as Record<string, unknown>;
      } finally {
        wipe(key);
      }
      const hex = (v: unknown): Uint8Array | null => (typeof v === "string" && /^[0-9a-f]{64}$/u.test(v) ? Uint8Array.from(v.match(/.{2}/gu)!, (pair) => Number.parseInt(pair, 16)) : null);
      const everyday = hex(p.key);
      const isEvent = (e: unknown) => !!e && typeof e === "object" && typeof (e as { id?: unknown }).id === "string";
      if (!everyday || typeof p.accountId !== "string" || typeof p.recoveryPublicKey !== "string" || !isEvent(p.activeCredentialEvent) || !isEvent(p.activeRecoveryEvent)) {
        if (everyday) wipe(everyday);
        throw new Error("That isn't a sign-in.");
      }
      if (await readLock(store)) {
        wipe(everyday);
        return { session: "locked" };
      }
      // Someone signed in here already stays the one signed in: the carried account is kept beside them, as another
      // account on this device (docs/account-switching.md), never in their place.
      if ((await cachedSessionState(store)) !== "none") {
        const pubkey = getPublicKeyHex(everyday);
        const data: CachedSessionData = {
          everydayPrivateKey: everyday,
          accountId: p.accountId,
          recoveryPublicKey: p.recoveryPublicKey,
          activeCredentialEvent: p.activeCredentialEvent as NostrEvent,
          activeRecoveryEvent: p.activeRecoveryEvent as NostrEvent,
          ...(hex(p.vaultRoot) ? { connectionVaultRoot: hex(p.vaultRoot)! } : {}),
          ...(typeof p.vaultEnabled === "boolean" ? { vaultEnabled: p.vaultEnabled } : {}),
          everydayKeyDerived: p.everydayKeyDerived === true
        };
        const words = await wordsKeptFor(pubkey, p.recoveryPublicKey);
        if (words) data.unsavedWords = words;
        try {
          await saveCachedSession(store, data, null, keptSlot(pubkey));
          const kept = keepKept(await loadKept(store), pubkey, Date.now() / 1000);
          for (const gone of kept.dropped) await clearSessionSlot(store, keptSlot(gone));
          await saveKept(store, kept.list);
        } finally {
          wipe(everyday);
          if (data.connectionVaultRoot) wipe(data.connectionVaultRoot);
        }
        return { session: "beside" };
      }
      // Nobody signed in here: signed in as that account, exactly as a sign-in here is kept, then let go from this
      // worker: the panel, loaded again, takes it up from BitLogin's own storage.
      clearSession();
      session.signer = new NostrSigner(everyday.slice());
      session.everydayPrivateKey = everyday;
      session.accountId = p.accountId;
      session.recoveryPublicKey = p.recoveryPublicKey;
      session.activeCredentialEvent = p.activeCredentialEvent as NostrEvent;
      session.activeRecoveryEvent = p.activeRecoveryEvent as NostrEvent;
      session.connectionVaultRoot = hex(p.vaultRoot);
      session.vaultKnown = typeof p.vaultEnabled === "boolean";
      session.everydayKeyDerived = p.everydayKeyDerived === true;
      session.signerOnly = false;
      try {
        await persistSession();
      } finally {
        lockNow();
      }
      return { session: "kept" };
    }

    case "liftDone": {
      if (onOwnStorage) throw new Error("Only a world's own store lets go what it kept.");
      const { site, family } = liftPlace(payload);
      const p = payload as { kept?: unknown; guest?: unknown };
      // Only what BitLogin's own storage said it keeps now: nothing else of the world's store is touched.
      for (const s of Array.isArray(p.kept) ? p.kept : []) if (s === site || (family && s === family)) await deleteSignerGrant(store, s);
      if (p.guest === true && family) await forgetGuest(store, family).catch(() => {});
      return { done: true };
    }

    // ---- Bringing BitLogin's sign-ins to login.bitportal.network, once (docs/one-site-login.md) ----
    // The new address's worker makes a one-time key, only while it keeps nothing; bitlogin.network's worker, in the
    // window opened from it, seals what it keeps to that key, for that address only; the new address opens and keeps
    // it. The pages pass only the sealed box. Nothing at bitlogin.network is removed.
    case "moveReady": {
      if (!takesMove(selfOrigin())) throw new Error("Only BitLogin's new address takes sign-ins brought from its other one.");
      const empty = (await cachedSessionState(store)) === "none" && (await loadKept(store)).length === 0 && !(await readLock(store));
      if (!empty || (await store.get(MOVED_KEY))) return { to: null };
      return { to: await keepCarryKey(store, Date.now() / 1000) };
    }
    case "moveSeal": {
      const p = payload as { to?: unknown; for?: unknown };
      if (!mayMoveTo(selfOrigin(), p.for)) throw new Error("Sign-ins kept here go only to BitLogin's own other address.");
      if (typeof p.to !== "string" || !/^[0-9a-f]{64}$/u.test(p.to)) throw new Error("No box to seal to.");
      const lock = await readLock(store);
      // Sealed under the lock: opened first, here, with the PIN or the device, as any use of them is.
      if (lock && !lockKey) return { sealed: null, locked: true };
      const now = Date.now() / 1000;
      const opened: CachedSessionData[] = [];
      try {
        const active = await loadCachedSession(store, lockKey).catch(() => null);
        if (active) opened.push(active);
        const kept: { entry: KeptAccount; session: Record<string, unknown> }[] = [];
        for (const entry of await loadKept(store)) {
          const data = await loadCachedSession(store, lockKey, keptSlot(entry.pubkey)).catch(() => null);
          if (!data) continue;
          opened.push(data);
          kept.push({ entry, session: sessionToCarry(data) });
        }
        const guest = await loadGuest(store, MOVE_FAMILY).catch(() => null);
        const grants: SignerGrant[] = [];
        for (const site of await grantSitesKept(store as never).catch(() => [] as string[])) {
          if (site !== MOVE_FAMILY && !inFamily(site, MOVE_FAMILY)) continue;
          const g = await loadSignerGrant(store, site, now).catch(() => null);
          if (g) grants.push(g);
        }
        try {
          if (!active && !kept.length && !guest && !grants.length) return { sealed: null };
          const plain = JSON.stringify({
            v: 1,
            ...(lock && lockKey ? { lock: { record: lock, key: lockKeyToCarry(lockKey) } } : {}),
            ...(active ? { active: sessionToCarry(active) } : {}),
            kept,
            ...(guest ? { guest: guest.phrase } : {}),
            grants: grants.map(grantToCarry)
          });
          const sender = generatePrivateKey();
          try {
            const sealer = new NostrSigner(sender.slice());
            return { sealed: { senderPublicKey: sealer.getPublicKey(), payload: sealer.nip44Encrypt(p.to, plain) } };
          } finally {
            wipe(sender);
          }
        } finally {
          if (guest) wipe(guest.key);
          for (const g of grants) wipe(g.everydayPrivateKey);
        }
      } finally {
        for (const data of opened) {
          wipe(data.everydayPrivateKey);
          if (data.connectionVaultRoot) wipe(data.connectionVaultRoot);
        }
      }
    }
    case "moveOpen": {
      if (!takesMove(selfOrigin())) throw new Error("Only BitLogin's new address takes sign-ins brought from its other one.");
      const sealed = readLifted((payload as { sealed?: unknown }).sealed);
      const key = await takeCarryKey(store, Date.now() / 1000);
      if (!key || !sealed) {
        if (key) wipe(key);
        throw new Error("Nothing to open.");
      }
      let p: Record<string, unknown>;
      try {
        p = JSON.parse(new NostrSigner(key.slice()).nip44Decrypt(sealed.senderPublicKey, sealed.payload)) as Record<string, unknown>;
      } finally {
        wipe(key);
      }
      // Only into a store that keeps nothing yet: never over a sign-in made here.
      if ((await cachedSessionState(store)) !== "none" || (await loadKept(store)).length || (await readLock(store))) throw new Error("Something is kept here already.");
      const now = Date.now() / 1000;
      await store.set(MOVED_KEY, String(Math.floor(now)));
      // The lock first: what follows is sealed under it, as it was there.
      const carriedLock = p.lock && typeof p.lock === "object" ? (p.lock as { record?: unknown; key?: unknown }) : null;
      const carriedKey = carriedLock ? lockKeyFromCarry(carriedLock.key) : null;
      if (carriedLock && (!carriedKey || !(await keepCarriedLock(store, carriedLock.record)))) {
        if (carriedKey) wipe(carriedKey);
        throw new Error("The lock didn't come with it.");
      }
      if (lockKey) wipe(lockKey);
      lockKey = carriedKey;
      let accounts = 0;
      // The other accounts kept there, each in its own place, and the list of them.
      const listed: KeptAccount[] = [];
      for (const item of Array.isArray(p.kept) ? p.kept.slice(0, 20) : []) {
        const entry = readKept(JSON.stringify([(item as { entry?: unknown } | null)?.entry]))[0];
        const data = sessionFromCarry((item as { session?: unknown } | null)?.session);
        if (!entry || !data) {
          if (data) wipe(data.everydayPrivateKey);
          continue;
        }
        try {
          if (getPublicKeyHex(data.everydayPrivateKey) !== entry.pubkey) continue;
          await saveCachedSession(store, data, lockKey, keptSlot(entry.pubkey));
          listed.push(entry);
          accounts++;
        } finally {
          wipe(data.everydayPrivateKey);
          if (data.connectionVaultRoot) wipe(data.connectionVaultRoot);
        }
      }
      if (listed.length) await saveKept(store, listed);
      // The family's guest, where there was one.
      const guest = typeof p.guest === "string" ? await keepCarriedGuest(store, MOVE_FAMILY, p.guest).then(() => true, () => false) : false;
      // The family's grants and its worlds' own: the same, so no world asks again.
      let grants = 0;
      for (const raw of Array.isArray(p.grants) ? p.grants.slice(0, 200) : []) {
        const g = grantFromCarry(raw);
        if (!g) continue;
        try {
          if (g.site !== MOVE_FAMILY && !inFamily(g.site, MOVE_FAMILY)) continue;
          if (await saveSignerGrant(store, g, now)) grants++;
        } finally {
          wipe(g.everydayPrivateKey);
        }
      }
      // The one signed in there, signed in here, kept as a sign-in here is; then let go from this worker, and the
      // panel, loaded again, takes it up. Under the lock, the key goes to the keeper: no PIN twice.
      const active = sessionFromCarry(p.active);
      if (active) {
        clearSession();
        session.signer = new NostrSigner(active.everydayPrivateKey.slice());
        session.everydayPrivateKey = active.everydayPrivateKey;
        session.accountId = active.accountId;
        session.recoveryPublicKey = active.recoveryPublicKey;
        session.activeCredentialEvent = active.activeCredentialEvent;
        session.activeRecoveryEvent = active.activeRecoveryEvent;
        session.connectionVaultRoot = active.connectionVaultRoot ?? null;
        session.vaultKnown = typeof active.vaultEnabled === "boolean";
        session.everydayKeyDerived = active.everydayKeyDerived === true;
        session.signerOnly = false;
        const me = getPublicKeyHex(active.everydayPrivateKey);
        await persistSession(active.unsavedWords);
        if (!listed.some((entry) => entry.pubkey === me)) accounts++;
      }
      if (lockKey) keeperHold(lockKey);
      lockNow();
      return { accounts, guest, grants, locked: !!carriedLock };
    }

    case "signerRestore": {
      const p = payload as SignerSitePayload;
      // The site's own grant first. Where it has none, the family's, for a site in that family: the embedded
      // signer names the family, from the site's address, by the Public Suffix List (docs/site-family.md).
      // An own grant that carries an application's set is this frame's only where its page declared a set.
      const ownGrant = ownGrantFor(await loadSignerGrant(store, p.site, Date.now() / 1000), p.asApplication === true);
      const family = !ownGrant && p.family !== undefined && readFamily(p.family) && inFamily(p.site, p.family) ? p.family : null;
      const grant = ownGrant ?? (family ? await loadSignerGrant(store, family, Date.now() / 1000) : null);
      // Signed in means signed in (docs/no-allow.md, the owner 2026-12-16): nothing kept for the site or its family,
      // and the frame runs on BitLogin's own storage, where someone is signed in to BitLogin itself. That account,
      // for this site, with a world's whole scope, and nothing written: the per-world Allow is gone, not made for
      // them. An account wins over a guest. Never for an application's own frame: its set is still approved.
      // BitBlocks' own apps (docs/no-allow.md NA9): the same, with the set the page declared, where it may hold it.
      if (p.onlyGuest === true && grant) return { restored: false };
      const familyApp = p.asApplication === true && noAllowApp(p.site) ? readPermissions(p.permissions) : null;
      if (!grant && p.visitor === true && p.onlyGuest !== true && onOwnStorage && (p.asApplication !== true || (familyApp && mayHold(p.site, familyApp)))) {
        const visiting = await visitorSession(p.site, familyApp);
        if (visiting) return visiting;
      }
      // Nobody signed in here for the site or its family: its guest account, for a family BitLogin knows
      // (docs/guest-accounts.md). Taken up where one is kept; made only where the site asked for one. An account wins.
      if (!grant || (family && grant.site !== family)) {
        const guestFamily = p.family !== undefined && readFamily(p.family) && inFamily(p.site, p.family) && knownFamily(p.family) ? p.family : null;
        const guest = guestFamily ? (p.guest === true ? await makeGuest(store, guestFamily).catch(() => null) : await loadGuest(store, guestFamily)) : null;
        if (!guest) return { restored: false };
        clearSession();
        session.signer = new NostrSigner(guest.key);
        session.everydayPrivateKey = guest.key;
        session.signerOnly = true;
        session.app = null;
        session.site = p.site;
        await markSignerHere();
        session.guest = guestFamily;
        session.remember = false;
        session.profile = null;
        session.relays = [];
        // What this guest was let do here in VR, where it was (docs/vr-way.md, "Allow in VR").
        session.more = await loadGuestMore(p.site, session.signer.getPublicKey(), Date.now() / 1000);
        return { restored: true, everydayPublicKey: session.signer.getPublicKey(), until: Math.floor(Date.now() / 1000) + GUEST_SESSION_SEC, guest: true, ...(session.more.length ? { more: session.more } : {}) };
      }
      clearSession();
      session.signer = new NostrSigner(grant.everydayPrivateKey);
      session.everydayPrivateKey = grant.everydayPrivateKey;
      session.signerOnly = true;
      session.app = grant.permissions ? { site: grant.site, permissions: grant.permissions } : null;
      // The site it serves is the one asking, whichever grant it was kept under.
      session.site = family ? p.site : grant.site;
      await markSignerHere();
      session.family = family;
      session.memberOf = !family && grant.memberOf ? grant.memberOf : null;
      session.device = grant.device ?? null;
      session.deviceGrant = grant.deviceGrant ?? null;
      session.vr = grant.vr === true;
      session.profile = grant.profile ?? null;
      session.remember = true;
      session.grantAt = grantedAt(grant);
      session.relays = grant.relays ?? [];
      // More than a note and a reaction is the site's own grant's to say, never a family's.
      session.more = family ? [] : (grant.more ?? []);
      return {
        restored: true,
        everydayPublicKey: session.signer.getPublicKey(),
        ...(grant.deviceGrant ? { deviceGrant: grant.deviceGrant, identity: grant.deviceGrant.pubkey } : {}),
        ...(grant.vr ? { vr: true } : {}),
        until: grant.until,
        ...(grant.name ? { name: grant.name } : {}),
        ...(grant.profile ? { profile: grant.profile } : {}),
        check: checkDue(Date.now() / 1000, grantedAt(grant), grant.checkedAt ?? 0),
        ...(family ? { family } : {}),
        ...(session.memberOf ? { memberOf: session.memberOf } : {}),
        ...(session.more.length ? { more: cleanMore(session.more) } : {}),
        ...(grant.permissions ? { permissions: grant.permissions } : {})
      };
    }

    // Count a signature against the site, where reloading the page can't lose the count.
    // One signature for the site, counted before it is made (keptCounts.ts). For a site let sign for this visit only,
    // nothing is written: its permission ends with the page.
    case "signerCount": {
      requireUnlocked();
      if (!session.signerOnly) throw new Error("Only a signer-only session is counted for a site.");
      const { site, what } = payload as SignerCountPayload;
      const limits = Object.hasOwn(SIGNED_COUNTS, what) ? SIGNED_COUNTS[what] : null;
      if (!limits || (session.site && session.site !== site)) throw new Error("refused");
      const outlives = await outlivesPage(site);
      const where = session.family && inFamily(site, session.family) ? session.family : site;
      // The passes of the account signed in here, and of a guest, have their own number and their own count: a site
      // allowed later begins the count of what it was allowed.
      const unasked = what === "pass" && (session.visitor || session.guest);
      return { answer: await countFor(`${unasked ? "visitor-pass" : what}:${where}`, unasked ? VISITOR_PASSES : limits, outlives, outlives) };
    }

    // Signing out of a site that was allowed as one of a family signs out of the family: otherwise its next page
    // load would take the family's grant up again, and the sign-out would not have happened (SF6).
    case "signedOutOf": {
      const { site, family } = payload as SignerSitePayload;
      const names = [site, family && inFamily(site, family) ? family : ""].filter(Boolean);
      return { out: (await Promise.all(names.map((name) => store.get(SIGNED_OUT_PREFIX + name)))).some((mark) => mark != null) };
    }
    case "signerForget": {
      const site = (payload as SignerSitePayload).site;
      await deleteSignerGrant(store, site);
      // Its family too, where it was signed in by it, or allowed with it in the same press (SF5a); and where this
      // address has two frames (an application's client, and a family site's signer beside it), the family's grant
      // of the same account, so signing out in one ends both.
      const named = (payload as SignerSitePayload).family;
      const beside = named && readFamily(named) && inFamily(site, named) ? await loadSignerGrant(store, named, Date.now() / 1000) : null;
      const same = beside && session.everydayPrivateKey && getPublicKeyHex(beside.everydayPrivateKey) === getPublicKeyHex(session.everydayPrivateKey);
      const family = session.family ?? session.memberOf ?? (same ? named! : null);
      if (family && inFamily(site, family)) await deleteSignerGrant(store, family);
      if ((payload as SignerSitePayload).byPress === true) for (const name of [site, family && inFamily(site, family) ? family : ""]) if (name) await store.set(SIGNED_OUT_PREFIX + name, "1").catch(() => {});
      await store.delete(HELD_RECEIPTS + site).catch(() => {});
      await store.delete(GUEST_MORE_PREFIX + site).catch(() => {});
      // Its counts go with it: nothing is left here that says the site was ever used.
      // Counts belong to a permission given for the site. Those of the account signed in here, and of a guest, are the
      // hour's, and run out with it.
      if (!session.visitor && !session.guest) for (const what of ["save", "follow", "seal", "unwrap", "reach", "score", "achieve", ...Object.keys(SIGNED_COUNTS)]) {
        worldCounts.delete(`${WORLD_COUNTS}${what}:${site}`);
        await store.delete(`${WORLD_COUNTS}${what}:${site}`).catch(() => {});
      }
      return {};
    }

    // The receipts BitLogin's own page handed a site's signer (docs/paying.md): the person's, for that site's own
    // listings. Kept beside the site's grant, so a page loaded again still knows what its visitor holds (owner,
    // 2026-11-21). They are signed notes and no secret; each is checked again where it is used. A signer-only
    // session only, and only for the site its hand-off was sealed for.
    case "signerHold":
    case "signerHeld": {
      const { signer } = requireUnlocked();
      if (!session.signerOnly) throw new Error("Only a site's signer holds receipts for it.");
      const site = grantSite((payload as { site?: unknown }).site);
      if (!site) throw new Error("That is not a site.");
      if ((session.app && session.app.site !== site) || (session.site && session.site !== site)) throw new Error("That is another site's.");
      const me = signer.getPublicKey();
      if (action === "signerHold") {
        const offered = (payload as { receipts?: unknown }).receipts;
        const receipts = (Array.isArray(offered) ? offered.slice(0, HELD_MOST) : []).filter((event): event is NostrEvent => !!event && typeof event === "object" && (event as NostrEvent).kind === 30078 && typeof (event as NostrEvent).content === "string" && (event as NostrEvent).content.length <= 8000 && verifyNostrEvent(event as NostrEvent));
        await store.set(HELD_RECEIPTS + site, JSON.stringify({ pubkey: me, receipts }));
        return {};
      }
      try {
        const kept = JSON.parse((await store.get(HELD_RECEIPTS + site)) ?? "null") as { pubkey?: unknown; receipts?: unknown } | null;
        return { receipts: kept?.pubkey === me && Array.isArray(kept.receipts) ? (kept.receipts as NostrEvent[]).slice(0, HELD_MOST) : [] };
      } catch {
        return { receipts: [] };
      }
    }

    // ---- A headset signed in from a phone (docs/pair-a-headset.md). The headset's side, in its signer frame: a
    // one-time key made here, an offer naming the code by hash, and the phone's notes heard. What arrives is the same
    // sealed hand-off an Allow sends, opened once and taken up as one.
    case "pairBegin": {
      if (PAIRING_PAUSED) pairingPaused();
      const p = payload as { site?: unknown; device?: unknown };
      const site = grantSite(p.site);
      if (!site) throw new Error("That is not a site.");
      headsetPairing?.cancel();
      headsetPairing = await startHeadsetPairing({ relayUrls: vaultRelayUrls, site, device: typeof p.device === "string" ? p.device.slice(0, 48) : "a device" });
      return { code: headsetPairing.code, expires: headsetPairing.expires };
    }
    case "pairPoll": {
      if (!headsetPairing) return { status: "ended" };
      const state = headsetPairing.state();
      if (state.status !== "paired" || !state.opened) return { status: state.status, ...(state.number !== undefined ? { number: state.number } : {}) };
      headsetPairing = null;
      const opened = state.opened;
      clearSession();
      session.signer = new NostrSigner(opened.key);
      session.everydayPrivateKey = opened.key;
      session.signerOnly = true;
      session.app = null;
      session.site = opened.site;
      await markSignerHere();
      session.profile = opened.profile;
      session.remember = opened.remember;
      session.grantAt = opened.at;
      session.relays = opened.relays;
      session.family = opened.family;
      session.more = [];
      session.device = opened.device ?? null;
      return {
        status: "paired",
        everydayPublicKey: session.signer.getPublicKey(),
        ...(opened.site ? { site: opened.site } : {}),
        ...(opened.profile ? { profile: opened.profile } : {}),
        ...(opened.remember ? { remember: true } : {}),
        ...(opened.family ? { family: opened.family } : {})
      };
    }
    case "pairCancel": {
      headsetPairing?.cancel();
      headsetPairing = null;
      return {};
    }

    // Way 1 (docs/pair-a-headset.md): BitLogin's own /headset/ page, top-level in the headset's 2D browser, where the
    // world can't draw. It offers the code for the world's signer, named by that signer's one-time hand-off key, and
    // keeps what the phone sends sealed, as it came: only that signer can open it. No session is needed or touched.
    // Not on the list a handed-over session may ask: no signer frame offers a code.
    case "headsetBegin": {
      const p = payload as { site?: unknown; device?: unknown; to?: unknown; create?: unknown; wants?: unknown; own?: unknown; account?: unknown; scanned?: unknown };
      if (p.create === true && !vrWayHere) throw new Error("That isn't offered yet.");
      // The phone showed the code, and this page read it (docs/phone-shows-the-code.md Q2): only BitLogin's own page,
      // at one of its sign-in addresses, answers a QR. What isn't Q1's address is said plainly and not acted on.
      let qr: { phoneKey: string; secret: string } | undefined;
      if (p.scanned !== undefined) {
        if (!isSignInAddress(selfOrigin())) throw new Error("That is done at BitLogin's own address.");
        if (p.create === true) throw new Error("An account is made from a typed code only.");
        const read = readQrText(p.scanned);
        if (!read) throw new Error("That isn't a BitLogin code.");
        qr = { phoneKey: read.phoneKey, secret: read.secret };
      }
      const site = grantSite(p.site);
      if (!site) throw new Error("That is not a site.");
      // The whole account (docs/phone-shows-the-code.md W2): asked only by BitLogin's own page, at one of its sign-in
      // addresses, for this page's own worker's key, made here by handoffBegin. Never by a session handed over.
      let account: { key: string; page: string } | undefined;
      if (p.account !== undefined) {
        if (!isSignInAddress(selfOrigin())) throw new Error("That is done at BitLogin's own address.");
        if (session.signerOnly || session.deviceGrant) throw new Error("That is done at BitLogin's own address.");
        if (!pendingHandoff || p.account !== getPublicKeyHex(pendingHandoff)) throw new Error("That is not this page's key.");
        if (p.create === true) throw new Error("That isn't offered with an account made on the phone.");
        account = { key: p.account, page: selfOrigin() };
      }
      // A world's signer's key (Way 1), or none where the page asks for the account alone, for its own address.
      if (p.to === undefined && !(account && site === selfOrigin())) throw new Error("That is not a signer's key.");
      if (p.to !== undefined && (typeof p.to !== "string" || !/^[0-9a-f]{64}$/u.test(p.to))) throw new Error("That is not a signer's key.");
      pageOffer?.cancel();
      // What the world's application asks for, read again here, and only a set this site may hold: the phone shows it
      // and allows it in its one Allow (2026-12-07).
      // A creating offer carries the set too (docs/pair-a-headset.md P1, 2026-12-11): allowed on the phone, once the account is made.
      const asked = p.wants === undefined ? null : readPermissions(p.wants);
      const wants = asked && mayHold(site, asked) ? asked : undefined;
      pageOffer = await startHeadsetPairing({ relayUrls: vaultRelayUrls, site, device: typeof p.device === "string" ? p.device.slice(0, 48) : "a device", ...(typeof p.to === "string" ? { to: p.to } : {}), ...(p.create === true ? { create: true } : {}), ...(wants && typeof p.to === "string" ? { wants } : {}), ...(p.own === true && mayHaveOwnFolder(site) ? { own: true } : {}), ...(account ? { account } : {}), ...(qr ? { qr } : {}) });
      return { code: pageOffer.code, expires: pageOffer.expires };
    }
    case "headsetPoll": {
      if (!pageOffer) return { status: "ended" };
      const state = pageOffer.state();
      if (state.status === "paired") {
        pairedOffer = pageOffer;
        pageOffer = null;
      }
      return { status: state.status, ...(state.number !== undefined ? { number: state.number } : {}), ...(state.failed ? { failed: true } : {}), ...(state.sealed ? { sealed: state.sealed } : {}), ...(state.account ? { account: state.account } : {}), ...(state.phone ? { phone: state.phone } : {}) };
    }
    // Way 1, after the hand-off: whether the world took the grant, told to the phone that sent it, so the phone says
    // "Signed in on the headset" rather than "Sent." (2026-12-07). Once; the key is wiped after.
    case "headsetTell": {
      const told = pairedOffer;
      pairedOffer = null;
      if (told) await told.tell((payload as { signedIn?: unknown }).signedIn === true);
      return {};
    }
    // The guest's phrase, sealed by the world's signer to the phone that typed this page's number: passed on, unread.
    case "headsetSend": {
      const s = (payload as { sealed?: { senderPublicKey?: unknown; payload?: unknown } }).sealed;
      if (!pageOffer || !s || typeof s.senderPublicKey !== "string" || !/^[0-9a-f]{64}$/u.test(s.senderPublicKey) || typeof s.payload !== "string" || s.payload.length > 4000) throw new Error("Nothing to send.");
      await pageOffer.send(JSON.stringify({ phrase: { senderPublicKey: s.senderPublicKey, payload: s.payload } }));
      return {};
    }
    // In a world's signer frame, signed in as its family's guest: that guest's phrase, sealed to a phone's throwaway
    // key with a key made for this alone. Asked by BitLogin's own headset page through the signer, never by a world.
    // Carrying a guest from BitPortal's old address to its new one (embedded/carry.ts, docs/site-family.md). The site is
    // the signer page's, which the browser vouches for; only the exact addresses there are answered.
    case "carryReady": {
      const site = String((payload as { site?: unknown }).site ?? "");
      if (!CARRY_TO.includes(site)) throw carryRefused("address");
      // Never over a guest or an account already here.
      if (session.signer || (await loadGuest(store, CARRY_TO_FAMILY)) || (await store.get("bitlogin:session:v1")) !== undefined || (await loadSignerGrant(store, site, Date.now() / 1000)) || (await loadSignerGrant(store, CARRY_TO_FAMILY, Date.now() / 1000))) throw carryRefused("taken");
      return { to: await keepCarryKey(store, Date.now() / 1000) };
    }
    case "carrySeal": {
      const p = payload as { site?: unknown; to?: unknown };
      const site = String(p.site ?? "");
      if (!CARRY_FROM.includes(site)) throw carryRefused("address");
      if (typeof p.to !== "string" || !/^[0-9a-f]{64}$/u.test(p.to)) throw carryRefused("box");
      const guest = await loadGuest(store, CARRY_FROM_FAMILY);
      if (!guest) throw carryRefused("none");
      try {
        if (!(await takeCarrySeal(store, Date.now() / 1000))) throw carryRefused("slow");
        // The phrase alone, sealed to the new side's one-time key, from a throwaway sender, as guestSeal does. The
        // guest stays kept here: nothing is lost if the carry stops halfway.
        const sender = generatePrivateKey();
        try {
          const sealer = new NostrSigner(sender.slice());
          return { sealed: { senderPublicKey: sealer.getPublicKey(), payload: sealer.nip44Encrypt(p.to, JSON.stringify({ phrase: guest.phrase })) } };
        } finally {
          wipe(sender);
        }
      } finally {
        wipe(guest.key);
      }
    }
    case "carryOpen": {
      const p = payload as { site?: unknown; sealed?: unknown };
      const site = String(p.site ?? "");
      if (!CARRY_TO.includes(site)) throw carryRefused("address");
      const sealed = readCarried(p.sealed);
      // The one-time key is taken here, once, whatever follows.
      const key = await takeCarryKey(store, Date.now() / 1000);
      if (!key) throw carryRefused("expired");
      try {
        if (!sealed) throw carryRefused("box");
        if (session.signer || (await loadGuest(store, CARRY_TO_FAMILY)) || (await store.get("bitlogin:session:v1")) !== undefined || (await loadSignerGrant(store, site, Date.now() / 1000)) || (await loadSignerGrant(store, CARRY_TO_FAMILY, Date.now() / 1000))) throw carryRefused("taken");
        let phrase: unknown;
        try {
          phrase = (JSON.parse(new NostrSigner(key.slice()).nip44Decrypt(sealed.senderPublicKey, sealed.payload)) as { phrase?: unknown }).phrase;
        } catch {
          throw carryRefused("box");
        }
        if (typeof phrase !== "string") throw carryRefused("box");
        return { pubkey: await keepCarriedGuest(store, CARRY_TO_FAMILY, phrase).catch(() => Promise.reject(carryRefused("box"))) };
      } finally {
        wipe(key);
      }
    }

    // BitLogin's own sign-in window, opened by a world whose visitor is its family's guest (2026-12-10, docs/guest-accounts.md
    // G6a): a one-time key for the world's BitLogin frame to seal the guest's phrase to, then the phrase opened and kept
    // as a phone keeps a headset's, for the sign-up here ("fromPaired"). Only at BitLogin's own sign-in addresses.
    case "windowGuestReady": {
      if (!isSignInAddress(selfOrigin())) throw new Error("That is done at BitLogin's own address.");
      return { to: await keepWindowGuestKey(store, Date.now() / 1000) };
    }
    case "windowGuestOpen": {
      if (!isSignInAddress(selfOrigin())) throw new Error("That is done at BitLogin's own address.");
      const sealed = readCarried((payload as { sealed?: unknown }).sealed);
      // Taken here, once, whatever follows.
      const key = await takeWindowGuestKey(store, Date.now() / 1000);
      if (!key) throw new Error("That took too long. Press it again.");
      try {
        if (!sealed) throw new Error("The guest account didn't arrive.");
        let phrase: unknown;
        try {
          phrase = (JSON.parse(new NostrSigner(key.slice()).nip44Decrypt(sealed.senderPublicKey, sealed.payload)) as { phrase?: unknown }).phrase;
        } catch {
          throw new Error("The guest account didn't arrive.");
        }
        if (typeof phrase !== "string") throw new Error("The guest account didn't arrive.");
        return { pubkey: await keepPairedPhrase(store, phrase, Date.now() / 1000) };
      } finally {
        wipe(key);
      }
    }

    case "guestSeal": {
      const to = (payload as { to?: unknown }).to;
      // The switch is held where this begins and ends: the headset page's offer (headsetBegin) and the phone's pick.
      if (!session.signerOnly || !session.guest || typeof to !== "string" || !/^[0-9a-f]{64}$/u.test(to)) throw new Error("No guest account is signed in here.");
      const guest = await loadGuest(store, session.guest);
      if (!guest || getPublicKeyHex(guest.key) !== session.signer?.getPublicKey()) throw new Error("No guest account is signed in here.");
      const sender = generatePrivateKey();
      try {
        const sealer = new NostrSigner(sender.slice());
        return { sealed: { senderPublicKey: sealer.getPublicKey(), payload: sealer.nip44Encrypt(to, JSON.stringify({ phrase: guest.phrase })) } };
      } finally {
        wipe(sender);
        wipe(guest.key);
      }
    }
    // On the phone: the number the person typed from the headset's own page. Right, and the headset's guest arrives,
    // sealed to this pairing's throwaway key; it is kept sealed in this browser for the sign-up, and no page reads it.
    case "pairPick": {
      const p = payload as { offer?: unknown; number?: unknown };
      const offer = phonePaired?.offers.get(String(p.offer ?? ""));
      if (!vrWayHere) throw new Error("That isn't offered yet.");
      if (!phonePaired || !offer || !offer.create || !offer.to) throw new Error("That headset isn't asking for an account.");
      if (!Number.isSafeInteger(p.number) || phonePaired.picked) throw new Error("Not the number the headset shows.");
      const phrase = await phonePaired.phone.pick(offer, p.number as number);
      if (!phrase) {
        phonePaired = null;
        throw new Error("Not the number the headset shows.");
      }
      phonePaired.picked = { offer: offer.id, pubkey: await keepPairedPhrase(store, phrase, Date.now() / 1000) };
      return {};
    }
    case "headsetCancel": {
      pageOffer?.cancel();
      pageOffer = null;
      return {};
    }

    // The phone's side, at BitLogin's own /pair, signed in: find the offer by its code, the number to match, and the
    // answer: the hand-off an Allow would send that site, sealed to the headset's one-time key, with a device id.
    case "pairFind": {
      // A pairing begun again: the one before says nothing more.
      phonePaired?.phone.stop();
      phonePaired = { phone: phonePairing({ relayUrls: vaultRelayUrls }), offers: new Map(), numbers: new Map() };
      const offers = await phonePaired.phone.find(String((payload as { code?: unknown }).code ?? ""));
      for (const offer of offers) phonePaired.offers.set(offer.id, offer);
      return { offers };
    }
    // The phone shows the code (docs/phone-shows-the-code.md Q1, Q3): a QR for this phone's own address, and what
    // answered it. One device answering is found as a typed code's offer is, and goes on the same way: its number
    // (four digits, Q4), the question, the answer. Two or more are all refused, and told so.
    case "pairQrShow": {
      phonePaired?.phone.stop();
      phonePaired = { phone: phonePairing({ relayUrls: vaultRelayUrls }), offers: new Map(), numbers: new Map() };
      return phonePaired.phone.qrShow(selfOrigin());
    }
    case "pairQrPoll": {
      if (!phonePaired) return { status: "expired" };
      const { phone, offers } = phonePaired;
      const heard = phone.qrPoll();
      if (heard.status === "found" && heard.offers?.[0]) {
        offers.set(heard.offers[0].id, heard.offers[0]);
        return { status: "found", offers: heard.offers };
      }
      if (heard.status === "two") {
        phonePaired = null;
        for (const offer of heard.offers ?? []) await phone.end(offer).catch(() => {});
        phone.stop();
      }
      return { status: heard.status };
    }
    case "pairFound":
    case "pairEnd": {
      const offer = phonePaired?.offers.get(String((payload as { offer?: unknown }).offer ?? ""));
      if (!phonePaired || !offer) throw new Error("That headset isn't being paired here.");
      if (action === "pairEnd") {
        await phonePaired.phone.end(offer, (payload as { failed?: unknown }).failed === true);
        phonePaired = null;
        return {};
      }
      // One number to an offer: asked again, the one sent is said again, so it can't be tried until one matches.
      const sent = phonePaired.numbers.get(offer.id);
      if (sent !== undefined) return { number: sent };
      const number = await phonePaired.phone.found(offer);
      phonePaired.numbers.set(offer.id, number);
      return { number };
    }
    case "pairAnswer": {
      const { everydayPrivateKey } = requireUnlocked();
      if (session.signerOnly) throw new Error("A headset is signed in from BitLogin's own page only.");
      const p = payload as { offer?: unknown; number?: unknown; family?: unknown; vr?: unknown };
      const offer = phonePaired?.offers.get(String(p.offer ?? ""));
      if (!phonePaired || !offer) throw new Error("That headset isn't being paired here.");
      // Only an offer from BitLogin's own headset page, naming the world's signer (Way 1). One drawn in a world, of the
      // paused kind, is answered by no phone: a hostile world could show the code of its own headset's pairing.
      if (PAIRING_PAUSED && !offer.to && !offer.account) pairingPaused();
      // The whole account (docs/phone-shows-the-code.md W2): sealed only to one of BitLogin's own pages, named in the
      // offer. Any other address ends it here, before the number, and nothing is sent.
      if (offer.account && (!offer.page || !isSignInAddress(offer.page))) {
        const { phone } = phonePaired;
        phonePaired = null;
        await phone.end(offer).catch(() => {});
        throw new Error("That isn't BitLogin's own page, so nothing was sent.");
      }
      // Only from a whole account here (W4): a password, passkey or phrase sign-in, never one handed over. Where the
      // device asked for a world's sign-in as well, the world is still signed in, and the phone says the rest wasn't.
      const whole = !session.deviceGrant && session.accountId && session.recoveryPublicKey && session.activeCredentialEvent && session.activeRecoveryEvent;
      if (offer.account && !offer.to && !whole) throw new Error("Sign in to BitLogin on this phone with your password first.");
      // A guest's offer is answered only by the account made from that guest, after its number was typed right.
      if (offer.create && (phonePaired.picked?.offer !== offer.id || phonePaired.picked.pubkey !== session.signer?.getPublicKey())) throw new Error("That headset is waiting for the account made from its guest.");
      // Only once the person tapped the number the headset shows (docs/pair-a-headset.md P4a). Another, and it ends.
      const sent = phonePaired.numbers.get(offer.id);
      if (sent === undefined || p.number !== sent) {
        const { phone } = phonePaired;
        phonePaired = null;
        await phone.end(offer).catch(() => {});
        throw new Error("Not the number the headset shows.");
      }
      // A family only where it is the headset site's own, and one BitLogin knows, as the window offers it.
      if (p.family !== undefined && (typeof p.family !== "string" || !readFamily(p.family) || !inFamily(offer.site, p.family) || !knownFamily(p.family))) throw new Error("Not that site's family.");
      const device = bytesToHex(randomBytes(16));
      const sender = generatePrivateKey();
      let accountSent = false;
      // Way 2: the headset gets a key of its own, D, and the account's grant for it, never the account's key. The grant
      // is for its family where the person chose that, else its site; thirty days for one BitLogin knows, seven for
      // another, and one day while the lock is on (the headset keeps it for the visit only).
      // VR way, chosen on the phone: the account's own key (a device key can't open the wallet or files), and only
      // where VR way is offered at all.
      const vr = p.vr === true;
      if (vr && !vrWayHere) throw new Error("VR way isn't offered yet.");
      const own = deviceKeysHere && !vr ? generatePrivateKey() : null;
      let deviceGrant: NostrEvent | null = null;
      if (own) {
        const family = typeof p.family === "string" ? p.family : null;
        const known = family ? knownFamily(family) : knownAppName(offer.site) !== null;
        const lasts = lockKey ? 86400 : known ? DEVICE_GRANT_MAX_SEC : 7 * 86400;
        deviceGrant = session.signer!.signEvent(deviceGrantTemplate({ device: getPublicKeyHex(own), origin: family ?? offer.site, expires: Math.floor(Date.now() / 1000) + lasts, label: offer.device }));
      }
      try {
        // The application's set, where the offer carried one and the phone showed it before this Allow: the world is
        // then signed in for all it asked, with nothing more to allow in the headset. Never with a headset's own key.
        // With VR way the set isn't this grant's: it goes beside it, and the headset keeps two (docs/vr-way.md).
        const app = offer.wants && offer.to && !own && !vr ? { site: offer.site, permissions: offer.wants } : undefined;
        // The whole account, beside the world's grant or alone, sealed to the page's own worker's key (W1).
        const accountSealed =
          offer.account && offer.page && whole
            ? sealAccount(
                {
                  everydayPrivateKey,
                  accountId: session.accountId!,
                  recoveryPublicKey: session.recoveryPublicKey!,
                  activeCredentialEvent: session.activeCredentialEvent!,
                  activeRecoveryEvent: session.activeRecoveryEvent!,
                  connectionVaultRoot: session.connectionVaultRoot,
                  ...(session.vaultKnown ? { vaultEnabled: session.connectionVaultRoot !== null } : {}),
                  everydayKeyDerived: session.everydayKeyDerived
                },
                offer.account,
                offer.page,
                Date.now() / 1000
              )
            : undefined;
        accountSent = !!accountSealed;
        if (!offer.to) {
          await phonePaired.phone.answer(offer, null, accountSealed);
        } else {
        const sealed = sealHandoff(own ?? everydayPrivateKey, offer.to ?? offer.key, sender, app, {
          site: offer.site,
          ...(session.profile ? { profile: session.profile } : {}),
          remember: true,
          ...(typeof p.family === "string" ? { family: p.family } : {}),
          ...(lockKey ? { visitOnly: true } : {}),
          at: Date.now() / 1000,
          relays: session.relays,
          device,
          ...(deviceGrant ? { deviceGrant } : {}),
          ...(vr ? { vr: true, ...(offer.wants ? { beside: offer.wants } : {}) } : {})
        });
        await phonePaired.phone.answer(offer, sealed, accountSealed);
        }
      } finally {
        wipe(sender);
      }
      answered = { phone: phonePaired.phone, offer };
      phonePaired = null;
      const deviceKey = own ? getPublicKeyHex(own) : null;
      if (own) wipe(own);
      return { device, ...(deviceKey ? { deviceKey } : {}), ...(offer.account ? { account: accountSent } : {}) };
    }

    // Way 1 on the phone, after "Sent.": what the headset said of it. true: the world took it; false: it didn't; null:
    // no word within the wait (the headset page closed, or its relays went quiet).
    case "pairOutcome": {
      const a = answered;
      if (!a) return { signedIn: null };
      const said = await a.phone.outcome(a.offer);
      if (answered === a) answered = null;
      return { signedIn: said };
    }

    // VR way's notice on the phone: the account tells itself, sealed and wrapped, on its own DM relays, that a payment
    // was made in VR here. The amount is the frame's own reading; the site is the session's. No relays named: no notice.
    case "vrNotice": {
      const p = payload as { paid?: unknown; shown?: unknown };
      // A receipt for something bought elsewhere, shown to this world at the person's press in VR: named in a line.
      if (typeof p.shown === "string" && p.shown.length > 0 && p.shown.length <= 200 && p.paid === undefined) return { sent: await tellPhoneInVr({ shown: p.shown }) };
      if (!Number.isSafeInteger(p.paid) || (p.paid as number) <= 0) throw new Error("refused");
      return { sent: await tellPhoneInVr({ paid: p.paid as number }) };
    }

    // Whether a profile or relay list a world proposes would be signed in VR: asked before it is put to the person,
    // so a no comes before the press. The same floor is held again where it is signed (`signEvent`).
    case "vrProposeCheck": {
      requireUnlocked();
      if (!session.signerOnly || !session.vr || !session.site) throw new Error(VR_OWN_PAGE);
      const asked = prepareAsked((payload as { event?: unknown }).event, session.site, Date.now() / 1000);
      if (!asked || asked.kind === 5) throw new Error(VR_OWN_PAGE);
      await vrFloor(asked);
      return {};
    }

    // A deletion in VR. Only notes this worker fetched from the person's relays and found to be theirs, of a kind a
    // world may post, and posted through this world or its family. Built and signed here: nothing a world wrote is in
    // it but the reason. One note not found, or not that, and nothing is deleted.
    case "vrDelete": {
      const { signer } = requireUnlocked();
      if (!session.signerOnly || !session.vr || !session.site) throw new Error(VR_OWN_PAGE);
      const p = payload as { ids?: unknown; reason?: unknown; dry?: unknown };
      const ids = Array.isArray(p.ids) ? [...new Set(p.ids.filter((id): id is string => typeof id === "string" && /^[0-9a-f]{64}$/u.test(id)))] : [];
      if (!Array.isArray(p.ids) || ids.length !== p.ids.length || ids.length === 0 || ids.length > VR_DELETE_MOST) throw new Error(VR_OWN_PAGE);
      const me = signer.getPublicKey();
      const relayUrls = [...new Set([...session.relays, ...vaultRelayUrls, ...discoveryRelayUrls])].slice(0, 12);
      if (relayUrls.length === 0) throw new Error("Your relays couldn't be asked just now, so nothing was deleted. Try again.");
      const pool = readPool(relayUrls);
      let found: NostrEvent[] = [];
      try {
        found = (await pool.queryQuorum({ ids, limit: ids.length * 2 }, 5000)).outcomes.flatMap((o) => o.events);
      } finally {
        pool.closeAll();
      }
      const family = session.family ?? session.guest ?? null;
      const targets = ids.map((id) => found.find((event) => event.id === id && deletableInVr(event, { me, site: session.site!, family })) ?? null);
      if (targets.some((event) => !event)) throw new Error(`Only notes you posted through this world can be deleted from here. ${VR_OWN_PAGE}`);
      const lines = (targets as NostrEvent[]).map(firstLine);
      if (p.dry === true) return { lines };
      const deletion = deletionTemplate(targets as NostrEvent[], p.reason, session.site, Date.now() / 1000);
      if (!(await maySignText(signer, null, deletion))) throw new Error(VR_OWN_PAGE);
      const event = signer.signEvent(deletion);
      void tellPhoneInVr({ deleted: ids.length }).catch(() => 0);
      return { lines, event };
    }

    // "Payments made in VR", on BitLogin's own pages: read from the wallet's own history, where a payment made in VR
    // names its site inside the encrypted line. Not the notice: that may never have arrived.
    // The apps the person signed in to with the widget inside them (TB11.2): for /sites/, on BitLogin's own page. Each
    // with when it was first signed in at, and when it was last taken back, if it was.
    case "signedInList": {
      const { signer } = requireUnlocked();
      if (session.signerOnly) throw new Error("This is listed on BitLogin's own page.");
      const me = signer.getPublicKey();
      const now = Date.now() / 1000;
      const pool = readPool([...new Set([...cleanRelays(session.relays), ...vaultRelayUrls])].slice(0, 12));
      let events: unknown[];
      try {
        events = (await pool.queryQuorum({ kinds: [TAKE_BACK_KIND], authors: [me], "#d": [SIGNED_IN_D, TAKE_BACK_D], limit: 4 }, 5000)).outcomes.flatMap((o) => o.events);
      } finally {
        pool.closeAll();
      }
      const listed = newestOwnRecord(events, me, SIGNED_IN_D, now);
      let record: SignedInAt | null = null;
      try {
        record = listed ? readSignedInAt(JSON.parse(signer.nip44Decrypt(me, listed.content))) : null;
      } catch {
        record = null;
      }
      const taken = newestTakeBackEvent(events, me, now);
      const takenBack = await seenTakenBack(me, taken ? openTakenBack(signer, taken.content) : null, now);
      const local = await loadLocalTakenBack(me);
      const known = takenBack ? mergeTakenBack(takenBack, local, now) : local;
      const lastTaken = (site: string) => {
        const entry = known.sites.find((e) => e.site === site)?.before ?? 0;
        return Math.max(entry, known.allBefore);
      };
      return { apps: (record?.apps ?? []).map((app) => ({ ...app, ...(lastTaken(app.site) >= app.at ? { takenBackAt: lastTaken(app.site) } : {}) })) };
    }

    case "vrPayments": {
      const { signer } = requireUnlocked();
      if (session.signerOnly) throw new Error("This is listed on BitLogin's own page.");
      const me = signer.getPublicKey();
      const pool = readPool([...new Set([...session.relays, ...vaultRelayUrls, ...discoveryRelayUrls])].slice(0, 12));
      try {
        const found = await pool.queryQuorum({ kinds: [HISTORY_KIND], authors: [me], limit: 200 }, 5000);
        const seen = new Set<string>();
        const payments: { sats: number; site: string; at: number }[] = [];
        for (const e of found.outcomes.flatMap((o) => o.events)) {
          if (e.kind !== HISTORY_KIND || e.pubkey !== me || seen.has(e.id) || !verifyNostrEvent(e)) continue;
          seen.add(e.id);
          let line: ReturnType<typeof readHistory> = null;
          try {
            line = readHistory(signer.nip44Decrypt(me, e.content));
          } catch {
            line = null;
          }
          if (line?.vr && line.direction === "out") payments.push({ sats: line.amount, site: line.vr, at: e.created_at });
        }
        return { payments: payments.sort((a, b) => b.at - a.at).slice(0, 50) };
      } finally {
        pool.closeAll();
      }
    }

    // VR way turned off in the world itself (the safe direction, so a press in VR may do it): at once, and kept.
    case "vrOff": {
      requireUnlocked();
      if (!session.signerOnly || !session.vr) return {};
      session.vr = false;
      const keptAs = session.family ?? session.site;
      const grant = keptAs ? await loadSignerGrant(store, keptAs, Date.now() / 1000) : null;
      if (grant?.vr) {
        const { vr: _off, ...rest } = grant;
        await saveSignerGrant(store, rest, Date.now() / 1000);
      }
      return {};
    }

    // Allow in VR (docs/vr-way.md): a world of a family whose code is ours, signed in by the family's grant the phone
    // pairing made with the VR way chosen, let do more than the family's set at the person's press on BitLogin's card.
    // No key is handed over: the site's own grant is written beside the family's, with the same key, exactly the parts
    // the card showed added, as the window's "Allow, and let it…" writes it. Never money (VS3a): `more` names none.
    case "vrAllowMore": {
      const { everydayPrivateKey } = requireUnlocked();
      // A family's own guest (the orchestrator, 2026-12-09: the one exception to "only on a pairing's grant"): made
      // for these worlds so a visitor never meets a prompt, with no wallet and no identity of its own yet. Only its
      // own parts are widened, for this site, and only in a family whose code is ours.
      if (session.guest) {
        const guestFamily = session.guest;
        if (!session.signerOnly || !session.site || session.app || session.deviceGrant || !allowsInVr(guestFamily) || !inFamily(session.site, guestFamily)) throw new Error(VR_OWN_PAGE);
        const asked = cleanMore((payload as { more?: unknown }).more);
        const kept = await loadGuest(store, guestFamily);
        const same = kept ? getPublicKeyHex(kept.key) === getPublicKeyHex(everydayPrivateKey) : false;
        if (kept) wipe(kept.key);
        if (!asked.length || !same) throw new Error(VR_OWN_PAGE);
        const now = Date.now() / 1000;
        const pubkey = getPublicKeyHex(everydayPrivateKey);
        const more = cleanMore([...(await loadGuestMore(session.site, pubkey, now)), ...session.more, ...asked]);
        await store.set(GUEST_MORE_PREFIX + session.site, JSON.stringify({ v: 1, pubkey, more, until: keptUntil(now, more) }));
        session.more = more;
        return { more };
      }
      const family = session.family ?? session.memberOf;
      if (!session.signerOnly || !session.vr || !session.site || !family || session.app || session.deviceGrant) throw new Error(VR_OWN_PAGE);
      if (!allowsInVr(family) || !inFamily(session.site, family)) throw new Error(VR_OWN_PAGE);
      const asked = cleanMore((payload as { more?: unknown }).more);
      if (!asked.length) throw new Error(VR_OWN_PAGE);
      const now = Date.now() / 1000;
      // Only on the family's grant the pairing made, VR way and all, for this same account.
      const standing = await loadSignerGrant(store, family, now);
      if (!standing || !standing.vr || getPublicKeyHex(standing.everydayPrivateKey) !== getPublicKeyHex(everydayPrivateKey)) throw new Error(VR_OWN_PAGE);
      // An application's set at this address is another frame's (the rule per frame): it is never written over here.
      const own = await loadSignerGrant(store, session.site, now);
      if (own?.permissions || (own && getPublicKeyHex(own.everydayPrivateKey) !== getPublicKeyHex(everydayPrivateKey))) throw new Error(VR_OWN_PAGE);
      const more = cleanMore([...(own?.more ?? []), ...session.more, ...asked]);
      const kept = await saveSignerGrant(
        store,
        {
          site: session.site,
          everydayPrivateKey,
          // Never past the family's, and a site let read private messages for seven days at most.
          until: Math.min(standing.until, keptUntil(now, more)),
          ...(standing.name ? { name: standing.name } : {}),
          ...(session.profile ? { profile: session.profile } : {}),
          at: Math.floor(now),
          ...(session.relays.length ? { relays: session.relays } : {}),
          signed: [],
          more,
          memberOf: family,
          ...(session.device ? { device: session.device } : {}),
          vr: true
        },
        now
      );
      if (!kept) throw new Error(VR_OWN_PAGE);
      session.more = more;
      // The phone is told, as for a payment made in VR, with where to take it back.
      void tellPhoneInVr({ allowed: asked, as: standing.name ?? "" }).catch(() => 0);
      return { more };
    }

    // Allow in VR for an application's own client (docs/vr-way.md): its set, as its page declared it, at the press on
    // BitLogin's card. As the window writes an application allowed with its family (SF5a): its own grant at its own
    // address, with its set and the family named, the family's grant left as it is. Same key; nothing handed over.
    // Never a guest's, never a set that touches money (VS3a), never one this address may not hold.
    case "vrAllowApp": {
      const { everydayPrivateKey } = requireUnlocked();
      const family = session.family;
      if (!session.signerOnly || !session.vr || !session.site || !family || session.app || session.deviceGrant || session.guest) throw new Error(VR_OWN_PAGE);
      if (!allowsInVr(family) || !inFamily(session.site, family)) throw new Error(VR_OWN_PAGE);
      const permissions = readPermissions((payload as { permissions?: unknown }).permissions);
      if (!permissions || !mayHold(session.site, permissions) || touchesMoney(permissions)) throw new Error(VR_OWN_PAGE);
      const now = Date.now() / 1000;
      const standing = await loadSignerGrant(store, family, now);
      if (!standing || !standing.vr || getPublicKeyHex(standing.everydayPrivateKey) !== getPublicKeyHex(everydayPrivateKey)) throw new Error(VR_OWN_PAGE);
      const own = await loadSignerGrant(store, session.site, now);
      if (own && getPublicKeyHex(own.everydayPrivateKey) !== getPublicKeyHex(everydayPrivateKey)) throw new Error(VR_OWN_PAGE);
      const kept = await saveSignerGrant(
        store,
        {
          site: session.site,
          everydayPrivateKey,
          until: Math.min(standing.until, keptUntil(now)),
          ...(standing.name ? { name: standing.name } : {}),
          ...(session.profile ? { profile: session.profile } : {}),
          at: Math.floor(now),
          ...(session.relays.length ? { relays: session.relays } : {}),
          signed: [],
          memberOf: family,
          ...(session.device ? { device: session.device } : {}),
          permissions,
          signedSensitive: []
        },
        now
      );
      if (!kept) throw new Error(VR_OWN_PAGE);
      void tellPhoneInVr({ app: knownAppName(session.site) ?? "", as: standing.name ?? "" }).catch(() => 0);
      return { kept: true };
    }

    // Way 2, on the phone: sign a headset's own key out, on the account's public list of devices signed out (kind
    // 37312), joined onto the newest list found. Worlds read it, and so does the headset's own signer.
    case "devicesOut": {
      const { signer } = requireUnlocked();
      if (session.signerOnly) throw new Error("A headset is signed out from BitLogin's own page only.");
      const deviceKey = String((payload as { deviceKey?: unknown }).deviceKey ?? "");
      if (!/^[0-9a-f]{64}$/u.test(deviceKey)) throw new Error("That is not a device's key.");
      const me = signer.getPublicKey();
      const finder = readPool([...new Set([...discoveryRelayUrls, ...vaultRelayUrls])].slice(0, 8));
      let mine: string[];
      try {
        mine = writeRelaysFrom((await finder.queryQuorum({ kinds: [RELAY_LIST_KIND], authors: [me], limit: 2 }, 4000)).outcomes.flatMap((o) => o.events), me);
      } finally {
        finder.closeAll();
      }
      const relayUrls = [...new Set([...mine, ...vaultRelayUrls])].slice(0, 16);
      const pool = readPool(relayUrls);
      try {
        const found = await pool.queryQuorum({ kinds: [DEVICES_OUT_KIND], authors: [me], "#d": [DEVICES_OUT_D], limit: 2 }, 5000);
        // With no relay answering, the list another device signed could not be carried forward.
        if (found.respondedCount === 0) return { ok: false, accepted: 0, of: relayUrls.length };
        const newest = found.outcomes.flatMap((o) => o.events).filter((e) => e.kind === DEVICES_OUT_KIND && e.pubkey === me).sort((a, b) => b.created_at - a.created_at)[0];
        const now = Math.floor(Date.now() / 1000);
        const event = signer.signEvent({ ...devicesOutTemplate(newest ? readDevicesOut(newest, me) : [], [{ device: deviceKey, before: now }]), created_at: Math.max(now, (newest?.created_at ?? 0) + 1) });
        const outcomes = await pool.publishAll(event, 6000);
        const accepted = outcomes.filter((o) => o.result.ok).length;
        return { ok: accepted >= Math.min(2, relayUrls.length), accepted, of: relayUrls.length };
      } finally {
        pool.closeAll();
      }
    }

    case "handoffAccept": {
      if (!pendingHandoff) throw new Error("No hand-off was begun here.");
      const mine = pendingHandoff;
      pendingHandoff = null;
      let opened: ReturnType<typeof openAppHandoff>;
      try {
        opened = openAppHandoff(payload as SealedHandoff, mine);
      } finally {
        wipe(mine);
      }
      // The guest here was secured as this very account (on a phone): its phrase is the account's now, and is not left
      // in this browser. Any other account leaves the guest be, as before.
      const wasGuest = session.guest;
      const keptGuest = wasGuest ? await loadGuest(store, wasGuest).catch(() => null) : null;
      if (wasGuest && keptGuest && getPublicKeyHex(keptGuest.key) === getPublicKeyHex(opened.key)) await forgetGuest(store, wasGuest);
      clearSession();
      session.signer = new NostrSigner(opened.key);
      session.everydayPrivateKey = opened.key;
      session.signerOnly = true;
      session.app = opened.app;
      session.site = opened.site;
      await markSignerHere();
      session.profile = opened.profile;
      session.remember = opened.remember;
      session.grantAt = opened.at;
      session.relays = opened.relays;
      // An application allowed with its family (SF5a) serves as itself, under its own grant: the family is what it
      // was allowed with, kept beside it and ended with it, never what its signatures are counted or checked under.
      session.family = opened.app ? null : opened.family;
      session.memberOf = opened.app ? opened.family : null;
      session.device = opened.device ?? null;
      session.deviceGrant = opened.deviceGrant ?? null;
      session.vr = opened.vr === true;
      session.beside = opened.beside ?? null;
      session.more = opened.deviceGrant ? [] : opened.more;
      return {
        everydayPublicKey: session.signer.getPublicKey(),
        ...(opened.deviceGrant ? { deviceGrant: opened.deviceGrant, identity: opened.deviceGrant.pubkey } : {}),
        ...(opened.vr ? { vr: true } : {}),
        ...(opened.beside ? { beside: true } : {}),
        ...(opened.app ? { app: opened.app } : {}),
        ...(opened.site ? { site: opened.site } : {}),
        ...(opened.profile ? { profile: opened.profile } : {}),
        ...(opened.remember ? { remember: true } : {}),
        ...(opened.family ? { family: opened.family } : {}),
        ...(opened.more.length ? { more: opened.more } : {})
      };
    }

    // The whole account, from a phone (docs/phone-shows-the-code.md W5): opened with this page's one-time key, only for
    // this page's own address, at one of BitLogin's sign-in addresses, and kept as a password sign-in here is. Anyone
    // already signed in here stays so: the account is kept beside them. A device whose lock is shut is not opened
    // past: its PIN opens it first.
    case "accountAccept": {
      if (!isSignInAddress(selfOrigin())) throw new Error("That is done at BitLogin's own address.");
      if (session.signerOnly || session.deviceGrant) throw new Error("That is done at BitLogin's own address.");
      const sealed = readLifted((payload as { sealed?: unknown }).sealed);
      if (!pendingHandoff || !sealed) throw new Error("No sign-in was begun here.");
      const mine = pendingHandoff;
      pendingHandoff = null;
      let plain: string;
      try {
        plain = new NostrSigner(mine.slice()).nip44Decrypt(sealed.senderPublicKey, sealed.payload);
      } catch {
        throw new Error("That sign-in wasn't for this page.");
      } finally {
        wipe(mine);
      }
      const got = readAccount(plain, selfOrigin());
      const pubkey = getPublicKeyHex(got.everydayPrivateKey);
      if ((await readLock(store)) && !lockKey) {
        wipe(got.everydayPrivateKey);
        if (got.connectionVaultRoot) wipe(got.connectionVaultRoot);
        return { session: "locked" };
      }
      if (session.signer || (await cachedSessionState(store)) !== "none") {
        if (session.signer?.getPublicKey() === pubkey) {
          wipe(got.everydayPrivateKey);
          if (got.connectionVaultRoot) wipe(got.connectionVaultRoot);
          return { session: "here", everydayPublicKey: pubkey, accountId: got.accountId, everydayKeyDerived: got.everydayKeyDerived === true };
        }
        try {
          const words = await wordsKeptFor(pubkey, got.recoveryPublicKey);
          await saveCachedSession(
            store,
            {
              ...(words ? { unsavedWords: words } : {}),
              everydayPrivateKey: got.everydayPrivateKey,
              accountId: got.accountId,
              recoveryPublicKey: got.recoveryPublicKey,
              activeCredentialEvent: got.activeCredentialEvent,
              activeRecoveryEvent: got.activeRecoveryEvent,
              ...(got.connectionVaultRoot ? { connectionVaultRoot: got.connectionVaultRoot } : {}),
              ...(typeof got.vaultEnabled === "boolean" ? { vaultEnabled: got.vaultEnabled } : {}),
              everydayKeyDerived: got.everydayKeyDerived === true
            },
            lockKey,
            keptSlot(pubkey)
          );
          const kept = keepKept(await loadKept(store), pubkey, Date.now() / 1000);
          for (const gone of kept.dropped) await clearSessionSlot(store, keptSlot(gone));
          await saveKept(store, kept.list);
        } finally {
          wipe(got.everydayPrivateKey);
          if (got.connectionVaultRoot) wipe(got.connectionVaultRoot);
        }
        // The account the phone just sent is the one signed in here from now (the owner, 2026-12-16): the one before it
        // stays in Accounts, never the other way round. Taken up from its own slot, as Accounts switches to one.
        const switched = await restoreFromCache(keptSlot(pubkey)).catch(() => null);
        if (switched?.restored && switched.everydayPublicKey === pubkey) {
          await persistSession();
          return { session: "kept", everydayPublicKey: pubkey, accountId: got.accountId, everydayKeyDerived: got.everydayKeyDerived === true };
        }
        return { session: "beside", everydayPublicKey: pubkey, accountId: got.accountId, everydayKeyDerived: got.everydayKeyDerived === true };
      }
      clearSession();
      session.signer = new NostrSigner(got.everydayPrivateKey.slice());
      session.everydayPrivateKey = got.everydayPrivateKey;
      session.accountId = got.accountId;
      session.recoveryPublicKey = got.recoveryPublicKey;
      session.activeCredentialEvent = got.activeCredentialEvent;
      session.activeRecoveryEvent = got.activeRecoveryEvent;
      session.connectionVaultRoot = got.connectionVaultRoot ?? null;
      session.vaultKnown = typeof got.vaultEnabled === "boolean";
      session.everydayKeyDerived = got.everydayKeyDerived === true;
      session.signerOnly = false;
      await persistSession();
      return { session: "kept", everydayPublicKey: pubkey, accountId: got.accountId, everydayKeyDerived: got.everydayKeyDerived === true };
    }

    // ---- Who someone is, to a world they allowed (§SW16).

    // A full session, at the sign-in address: the person's own profile, asked of relays and believed only as
    // far as its signature goes. It is sealed into the next hand-off. A session that arrived by a hand-off
    // never asks a relay anything: this action is not on its list.
    case "loadProfile": {
      const { signer } = requireUnlocked();
      const me = signer.getPublicKey();
      const wantProfile = (payload as LoadProfilePayload).profile !== false;
      const relayUrls = [...new Set([...discoveryRelayUrls, ...vaultRelayUrls])].slice(0, 8);
      if (relayUrls.length === 0) return {};
      const pool = readPool(relayUrls);
      try {
        // Their profile (only for a site that is to be told who they are), and their relay list (NIP-65), which
        // every hand-off carries: it is where a signer later looks for their take-back record.
        const [profiles, lists] = await Promise.all([
          wantProfile ? pool.queryQuorum({ kinds: [0], authors: [me], limit: 2 }, 4000) : Promise.resolve(null),
          pool.queryQuorum({ kinds: [RELAY_LIST_KIND], authors: [me], limit: 2 }, 4000)
        ]);
        // Still the same session: a sign-out while relays were answering must not leave any of it behind.
        if (session.signer !== signer) return {};
        session.profile = profiles ? newestProfile(profiles.outcomes.flatMap((outcome) => outcome.events), me) : null;
        session.relays = writeRelaysFrom(lists.outcomes.flatMap((outcome) => outcome.events), me);
        // What the chooser calls this account: as its own profile has it, when last read. The relays were asked
        // outside the queue (a sign-out doesn't wait on them, 2026-12-08); the one write is queued, and made only if
        // this is still the session that asked, so it can't bring an account back after a sign-out.
        const profile = session.profile;
        if (profile && !session.signerOnly) {
          await requestQueue.run("profile", async () => {
            if (session.signer === signer) await saveKept(store, describeKept(await loadKept(store), me, profile));
          });
        }
      } finally {
        pool.closeAll();
      }
      return { ...(session.profile ? { profile: session.profile } : {}), relays: session.relays };
    }

    // ---- Taking a site back (docs/take-back.md) ----

    // At the sign-in address, with a full session: publish the record that says a site, or every site, is taken
    // back as of now. It carries everything an earlier record said, from the relays and from this browser's own
    // copy, so a record built here can never give a site back.
    case "takeBack": {
      const { signer } = requireUnlocked();
      const p = payload as TakeBackPayload;
      const what = p.all === true ? ({ all: true } as const) : typeof p.device === "string" ? { device: p.device } : { site: String(p.site ?? ""), ...(p.vr === true ? { vr: true as const } : {}) };
      const me = signer.getPublicKey();
      return publishTakeBack(signer, me, [what], await readTakeBackNote(me));
    }

    // Signing out, before it is done: which of the sites the page knows this account allowed here the sign-out can't
    // reach, since what they keep isn't in this storage. Their note is read already, so that a yes to signing out of
    // them too waits for no relay.
    case "signOutAsk": {
      const { signer } = requireUnlocked();
      if (session.signerOnly) throw new Error("Only BitLogin's own session is signed out of here.");
      const me = signer.getPublicKey();
      const kept = await grantSitesOf([me]);
      const asked = (payload as { sites?: unknown }).sites;
      const left = (Array.isArray(asked) ? asked : []).slice(0, 200).filter((site): site is string => typeof site === "string" && !!grantKey(site) && !kept.includes(site));
      signOutAsked = left.length ? { me, at: Date.now(), note: readTakeBackNote(me) } : null;
      // Waited for only where the person says yes.
      signOutAsked?.note.catch(() => {});
      return { left };
    }

    // How telling the other sites went, after the sign-out that began it. Asked once.
    case "signOutTold": {
      const going = telling;
      telling = null;
      return (await going) ?? { ok: false, accepted: 0, of: 0 };
    }

    // In the embedded signer, for a kept grant: ask the user's relays whether this site was taken back. Asked on
    // every load, and hourly while a page stays open. It can end the grant or leave it be, and nothing else.
    // While a signer frame's page is visible (2026-12-04, the owner: "Yes to all"): listen on its grant's relays (their
    // own write relays, at most 4; BitLogin's own where the grant knows none) for a new take-back record by the
    // account. On one, check afresh, at most once in ten seconds, and where that ends the grant tell the page. What a
    // relay sends is only a nudge: the check fetches, verifies and opens the record itself.
    case "signerWatch": {
      stopTakeBackWatch();
      const on = (payload as { on?: unknown }).on === true;
      const widget = (payload as { widget?: unknown }).widget === true;
      const { signer } = requireUnlocked();
      if (!on) return {};
      let site = "";
      let check: "signerCheck" | "widgetCheck" = "signerCheck";
      let relays: string[];
      if (widget) {
        // The widget inside an application (TB11): the account's own write relays, or BitLogin's where none are known.
        if (!widgetChecked()) return {};
        site = selfOrigin();
        check = "widgetCheck";
        relays = (cleanRelays(session.relays).length ? cleanRelays(session.relays) : vaultRelayUrls).slice(0, TAKE_BACK_LIMITS.relays);
      } else {
        if (!session.signerOnly || !session.site || session.deviceGrant) return {};
        site = session.family ?? session.site;
        const grant = await loadSignerGrant(store, site, Date.now() / 1000);
        if (!grant) return {};
        relays = (cleanRelays(grant.relays).length ? cleanRelays(grant.relays) : vaultRelayUrls).slice(0, TAKE_BACK_LIMITS.relays);
      }
      const me = signer.getPublicKey();
      const held = session.signer;
      let last = 0;
      let wait: ReturnType<typeof setTimeout> | undefined;
      const nudge = () => {
        clearTimeout(wait);
        wait = setTimeout(async () => {
          last = Date.now();
          if (session.signer !== held) return stopTakeBackWatch();
          const found = (await handle(check, { site, fresh: true }).catch(() => ({ state: "ok" }))) as { state?: string };
          if (found.state === "ended") {
            stopTakeBackWatch();
            toPage({ notify: "taken-back" } satisfies WorkerNotification);
          }
        }, Math.max(500, last + TAKE_BACK_LIMITS.checkEverySec * 1000 - Date.now()));
      };
      const filter = takeBackWatchFilter(me, Math.floor(Date.now() / 1000) - TAKE_BACK_LIMITS.skewSec);
      takeBackWatch = { closers: [], wait: () => clearTimeout(wait) };
      for (const url of relays) {
        const connection = new RelayConnection(url, { connectTimeoutMs: READ_CONNECT_MS });
        const watch = takeBackWatch;
        void connection
          .subscribeLive(filter, (event) => {
            if (event.kind === TAKE_BACK_KIND && event.pubkey === me) nudge();
          })
          .then((sub) => {
            if (takeBackWatch !== watch) return void (sub.close(), connection.close());
            watch.closers.push(() => (sub.close(), connection.close()));
          })
          .catch(() => connection.close());
      }
      return {};
    }

    case "signerCheck": {
      const { signer } = requireUnlocked();
      if (!session.signerOnly || !session.site) return { state: "ok" };
      // What is checked is what the grant is kept under: the site, or its family.
      const site = session.family ?? session.site;
      const now = Date.now() / 1000;
      const grant = await loadSignerGrant(store, site, now);
      // Allowed for one visit: held in memory, ends with the page, and is not checked.
      if (!grant) return { state: "ok" };
      const me = signer.getPublicKey();
      const at = grantedAt(grant);
      const due = checkDue(now, at, grant.checkedAt ?? 0);
      // A take-back just seen published (the page listens while visible): asked afresh, whatever was asked lately.
      const fresh = (payload as SignerSitePayload).fresh === true;
      if (due === "fresh" && !fresh) return { state: "ok" };
      // Way 2: a headset's own key can't open the account's sealed take-back. It reads the account's public list of
      // devices signed out (kind 37312) instead, and ends where the list names its key.
      if (grant.deviceGrant) {
        const identity = grant.deviceGrant.pubkey;
        const pool = readPool([...new Set([...cleanRelays(grant.relays), ...vaultRelayUrls])].slice(0, 12));
        let found: Awaited<ReturnType<RelayPool["queryQuorum"]>>;
        try {
          found = await pool.queryQuorum({ kinds: [DEVICES_OUT_KIND], authors: [identity], "#d": [DEVICES_OUT_D], limit: 2 }, 5000);
        } finally {
          pool.closeAll();
        }
        if (session.signer !== signer) return { state: "ok" };
        const newest = found.outcomes.flatMap((o) => o.events).filter((e) => readDevicesOut(e, identity).length || e.kind === DEVICES_OUT_KIND).sort((a, b) => b.created_at - a.created_at)[0];
        if (newest && isDeviceOut(readDevicesOut(newest, identity), me, at)) {
          await deleteSignerGrant(store, site);
          clearSession();
          return { state: "ended" };
        }
        if (found.respondedCount === 0) return { state: due === "overdue" ? "stale" : "ok" };
        await saveSignerGrant(store, { ...grant, checkedAt: Math.floor(now) }, now);
        return { state: "ok" };
      }
      // One round for frames that load together (within ten seconds of its start), shared by every frame keeping grants
      // here (takeBack.ts): asked by the first frame to need it, used by the rest. One being asked now is waited for,
      // a few seconds, never asked beside. A load past the ten seconds asks afresh.
      const round = await takeBackRound(me, [...new Set([...cleanRelays(grant.relays), ...vaultRelayUrls])].slice(0, 12), fresh);
      // Still being asked elsewhere: nothing learned here this time. Overdue stays locked until something is.
      if (!round) return { state: due === "overdue" ? "stale" : "ok" };
      // The page was closed, or the site signed out of, while relays were answering.
      if (session.signer !== signer) return { state: "ok" };
      // The newest valid record across every relay that answered: never the first to arrive. A shared round's answer
      // is as old as the round: it is recorded as checked then (round.at), never now, so a grant isn't counted fresh on
      // an answer older than it looks.
      const newest = newestTakeBackEvent(round.records, me, now);
      const record = newest ? openTakenBack(signer, newest.content) : null;
      // Joined with what this browser has seen taken back (TB11.3): a record with an entry left out undoes nothing.
      const known = await seenTakenBack(me, record, now);
      // Whatever else is true of this round, a record that ends the grant ends it.
      if (known && isTakenBack(known, site, at, grant.device)) {
        await deleteSignerGrant(store, site);
        clearSession();
        return { state: "ended" };
      }
      // VR way turned off on BitLogin's page: the grant stays, and its VR way goes, here and kept.
      if (known && grant.vr && isVrTakenBack(known, site, at)) {
        session.vr = false;
        const { vr: _off, ...rest } = grant;
        await saveSignerGrant(store, { ...rest, checkedAt: round.at }, now);
        return { state: "vr-off" };
      }
      // Otherwise the round counts as a check only if it could have found one (takeBack.ts, checkLearned).
      const learned = checkLearned({
        asked: round.asked,
        answered: round.answered,
        seenAt: grant.seenAt ?? 0,
        newestAt: newest ? newest.created_at : null,
        readable: record !== null
      });
      // Nothing was learned. A grant too long unchecked is locked until something is.
      if (!learned) return { state: due === "overdue" ? "stale" : "ok" };
      // They may have changed where they write since: the next check follows their list as it is now.
      const theirs = writeRelaysFrom(round.lists, me);
      await saveSignerGrant(
        store,
        {
          ...grant,
          checkedAt: round.at,
          seenAt: Math.max(grant.seenAt ?? 0, record && newest ? newest.created_at : 0),
          ...(theirs.length ? { relays: theirs } : {})
        },
        now
      );
      if (theirs.length) session.relays = theirs;
      return { state: "ok" };
    }

    // The widget inside an application (2026-12-09, docs/take-back.md TB11): its own full session, at the address it is
    // on, checked against the take-back record as a signer's grant is, by TB3's rule and TB5's clocks. Ended, the
    // session is signed out here, as its own Sign out does. Stale (three days with no check that learned anything):
    // said, and the widget asks the person to sign in again.
    case "widgetCheck": {
      const { signer } = requireUnlocked();
      if (!widgetChecked()) return { state: "ok" };
      const site = selfOrigin();
      const me = signer.getPublicKey();
      const now = Date.now() / 1000;
      let mark = readWidgetCheck(await store.get(widgetCheckKey(me)).catch(() => undefined));
      if (!mark) {
        // Kept from before sessions knew when they signed in: as made at the start of time (TB11.1), checked now, and
        // its three days counted from now (as if last checked just past the time a check is good for).
        mark = { at: SIGNED_IN_BEFORE_THIS, checkedAt: Math.floor(now) - TAKE_BACK_LIMITS.checkEverySec, seenAt: 0 };
        await store.set(widgetCheckKey(me), writeWidgetCheck(mark)).catch(() => {});
      }
      const due = widgetCheckDue(now, mark);
      const fresh = (payload as { fresh?: unknown }).fresh === true;
      if (due === "fresh" && !fresh) return { state: "ok" };
      const round = await takeBackRound(me, [...new Set([...cleanRelays(session.relays), ...vaultRelayUrls])].slice(0, 12), fresh);
      // Being asked by another frame now: nothing learned here, and nothing counted against the session for it.
      if (session.signer !== signer || !round) return { state: "ok" };
      const newest = newestTakeBackEvent(round.records, me, now);
      const record = newest ? openTakenBack(signer, newest.content) : null;
      const known = await seenTakenBack(me, record, now);
      const outcome = widgetCheckOutcome({ site, check: mark, due, round, known, newestAt: newest ? newest.created_at : null, readable: record !== null });
      // Taken back, or three days without a check that learned anything: signed out here, as its own Sign out does.
      if (outcome.state !== "ok") {
        await store.delete(widgetCheckKey(me)).catch(() => {});
        await handle("logout", {});
        return { state: outcome.state };
      }
      if (outcome.check) await store.set(widgetCheckKey(me), writeWidgetCheck(outcome.check)).catch(() => {});
      return { state: "ok" };
    }

    // A room pass (NSWP kind 27300) for the site this session serves, and for no other. The site, the time, how
    // long it lasts and the profile are all this worker's own: what is asked for is a session public key. For an
    // application only where the set the user read already signs the pass's kind (passAllowed); for a guest, said.
    case "roomPass": {
      const { signer } = requireUnlocked();
      if (!session.signerOnly || !passAllowed(session.app ? session.app.permissions : null) || !session.site) throw new Error("refused");
      const pass = buildRoomPass({
        session: (payload as RoomPassPayload).session,
        site: session.site,
        identity: signer.getPublicKey(),
        nowSeconds: Date.now() / 1000,
        profile: session.profile,
        guest: !!session.guest
      });
      if (!pass) throw new Error("refused");
      return signer.signEvent(pass);
    }

    // ---- What a world keeps for its visitor (NSWP-12; embedded/saves.ts). The world is never taken from what is
    // asked: it is the site this session serves, as the browser gave it to the signer's page.

    case "worldSave": {
      const { signer, everydayPrivateKey, site } = requireWorld();
      const p = payload as WorldSavePayload;
      const conversationKey = getConversationKey(everydayPrivateKey, signer.getPublicKey());
      try {
        const save = sealSave({ conversationKey, world: site, slot: p.slot, data: p.data, nowSeconds: Date.now() / 1000 });
        if (!save || !(await takeWorldCount("save", site, SAVE_LIMITS))) throw new Error("refused");
        return signer.signEvent(save);
      } finally {
        wipe(conversationKey);
      }
    }

    // A record this frame signed for its world a moment ago (embedded/signer.ts holds it to that), sent to BitRelay.
    case "relayPublish": {
      const { signer, everydayPrivateKey, site } = requireWorld();
      if (session.guest || session.deviceGrant) throw new Error("refused");
      const { event, earlier } = payload as RelayPublishPayload;
      if (!verifyNostrEvent(event) || event.pubkey !== signer.getPublicKey() || neverSent(event.kind)) return { ok: false, why: "not-ours" } satisfies RelaySent;
      if (!earlier) return worldSends.send(event);
      // From before this page was loaded: only a save, and only one that says inside, sealed, that it is this world's.
      const conversationKey = getConversationKey(everydayPrivateKey, signer.getPublicKey());
      try {
        if (!openSave(event, { conversationKey, pubkey: signer.getPublicKey(), world: site })) return { ok: false, why: "not-ours" } satisfies RelaySent;
      } finally {
        wipe(conversationKey);
      }
      // Counted where loading the page again doesn't start it anew: all of them first, so that no more than those sixty
      // leave a count of their own in the browser, each until its hour has passed.
      if (!(await takeWorldCount("earlier", site, EARLIER_ALL)) || !(await takeWorldCount(`earlier-${event.id}`, site, EARLIER_SAME))) return { ok: false, said: "rate-limited: too many older saves this hour" } satisfies RelaySent;
      return worldSends.send(event, true);
    }

    case "worldFind": {
      const { signer, everydayPrivateKey, site } = requireWorld();
      const conversationKey = getConversationKey(everydayPrivateKey, signer.getPublicKey());
      try {
        const d = saveAddress(conversationKey, site, (payload as WorldFindPayload).slot);
        if (!d) throw new Error("refused");
        return { d };
      } finally {
        wipe(conversationKey);
      }
    }

    case "worldOpen": {
      const { signer, everydayPrivateKey, site } = requireWorld();
      const event = (payload as WorldOpenPayload).event;
      if (!verifyNostrEvent(event)) throw new Error("refused");
      const conversationKey = getConversationKey(everydayPrivateKey, signer.getPublicKey());
      try {
        const opened = openSave(event, { conversationKey, pubkey: signer.getPublicKey(), world: site });
        if (!opened) throw new Error("refused");
        return opened;
      } finally {
        wipe(conversationKey);
      }
    }

    // ---- Following from inside a world (NSWP-14; embedded/follows.ts). Only for a world the user let do this, by
    // name, in the window. The world hands over their newest follow list and one change; what is signed is that
    // list with that change and nothing else. A follow list replaces the last, so before a world's word is
    // believed this worker looks at the user's own relays itself: a world that is behind, or that says there is
    // no list where one merely couldn't be reached, is refused.
    case "worldFollow": {
      const { signer, site } = requireWorld();
      if (!session.more.includes("follows")) throw new Error("refused");
      const p = payload as WorldFollowPayload;
      const me = signer.getPublicKey();
      const list = p.list === null ? null : readFollowList(p.list, me);
      if (p.list !== null && !list) throw new Error("refused");
      const seenKey = FOLLOWS_SEEN + me;
      let seen = 0;
      try {
        const kept = Number(await store.get(seenKey));
        if (Number.isSafeInteger(kept) && kept > 0) seen = kept;
      } catch {
        /* nothing kept: only what is handed over and what relays say is known */
      }
      // Asked of where they write, and of the usual relays. A world's own choice of relays is not asked.
      const relayUrls = [...new Set([...cleanRelays(session.relays), ...discoveryRelayUrls, ...vaultRelayUrls])].slice(0, 8);
      let answered = 0;
      let newestAt = 0;
      if (relayUrls.length) {
        const pool = readPool(relayUrls);
        try {
          const lists = await pool.queryQuorum({ kinds: [FOLLOWS_KIND], authors: [me], limit: 2 }, 3500);
          answered = lists.respondedCount;
          for (const found of lists.outcomes.flatMap((o) => o.events)) {
            if (found.created_at > newestAt && readFollowList(found, me)) newestAt = found.created_at;
          }
        } catch {
          /* no relay could be asked: as if none answered */
        } finally {
          pool.closeAll();
        }
      }
      // The page was closed, or the site signed out of, while relays were answering.
      if (session.signer !== signer || !session.more.includes("follows")) throw new Error("refused");
      seen = Math.max(seen, newestAt);
      if (seen) await store.set(seenKey, String(seen)).catch(() => {});
      if (!believedList(list, { answered, newestAt })) throw new Error("refused");
      const next = followForWorld({ list, ...(p.add !== undefined ? { add: p.add } : {}), ...(p.remove !== undefined ? { remove: p.remove } : {}), pubkey: me, nowSeconds: Date.now() / 1000, seen });
      if (!next || !(await takeWorldCount("follow", site, FOLLOW_LIMITS))) throw new Error("refused");
      // No mark of the site on it: a follow list that named the world it was last changed in would say where its
      // owner had been.
      const signed = signer.signEvent(next);
      await store.set(seenKey, String(Math.max(seen, signed.created_at))).catch(() => {});
      return signed;
    }

    // ---- One thing a world offers, put in its visitor's bag (docs/bag-add.md; embedded/bag.ts). For a guest,
    // unasked; for an account, only for a world the user let do this, by name, in the window. The world names one
    // item. The bag it is put in is this worker's own finding: the newest of what the person's relays hold, what
    // this signer last signed or found, and what the world handed over, each believed only by its signature. A bag
    // replaces the last, so nothing is signed unless enough relays answered. Never a removal, never a reorder.
    case "worldBagAdd": {
      const { signer, site } = requireWorld();
      const let_ = () => session.signer === signer && (!!session.guest || session.more.includes("items"));
      if (!let_()) throw new Error("refused");
      const p = payload as WorldBagAddPayload;
      const no = (why: "full" | "unread" | "item" | "slow"): WorldBagAddResult => ({ why });
      const item = itemCoordinate(p.item);
      if (!item) return no("item");
      const [, maker, name] = item.split(":") as [string, string, string];
      // Looking costs relays a question each time, whatever comes of it: counted apart from adding, and not kept.
      if (!(await takeWorldCount("bag-look", site, BAG_LOOK_LIMITS, false))) return no("slow");
      const me = signer.getPublicKey();
      const theirs = cleanRelays(session.relays);
      // Asked of where they write, and of the usual relays. A world's own choice of relays is not asked.
      const relayUrls = [...new Set([...theirs, ...discoveryRelayUrls, ...vaultRelayUrls])].slice(0, 12);
      if (relayUrls.length === 0) return no("unread");
      // The item's note alone is also asked of the relay hints the world's own file gives for it, three at most,
      // after those: a note is believed by its maker's signature, wherever it was kept. The bag never is asked there.
      const hinted = (Array.isArray(p.hints) ? p.hints : []).filter((url): url is string => typeof url === "string" && url.length <= BAG_LIMITS.hintChars);
      const local = isLocalAddress(selfOrigin());
      const hints = [...new Set([...cleanRelays(hinted, BAG_LIMITS.hints), ...(local ? hinted.filter((url) => /^ws:\/\/127\.0\.0\.1:\d{1,5}$/u.test(url)) : [])])].filter((url) => !relayUrls.includes(url)).slice(0, BAG_LIMITS.hints);
      let found: NostrEvent | null = null;
      let enough = false;
      let note: NostrEvent | null = null;
      const pool = readPool(relayUrls);
      const hintPool = hints.length ? readPool(hints) : null;
      try {
        const [bags, items, more] = await Promise.all([
          pool.queryQuorum({ kinds: [BAG_KIND], authors: [me], "#d": [BAG_D], limit: 2 }, 4000),
          pool.queryQuorum({ kinds: [ITEM_KIND], authors: [maker], "#d": [name], limit: 2 }, 4000),
          hintPool ? hintPool.queryQuorum({ kinds: [ITEM_KIND], authors: [maker], "#d": [name], limit: 2 }, 4000).catch(() => null) : null
        ]);
        enough = enoughAnswered(bags.outcomes, theirs);
        found = newestBag(bags.outcomes.flatMap((o) => o.events), me);
        note = newestItem([...items.outcomes, ...(more?.outcomes ?? [])].flatMap((o) => o.events), item);
      } catch {
        /* no relay could be asked: as if none answered */
      } finally {
        pool.closeAll();
        hintPool?.closeAll();
      }
      // The page was closed, or the site signed out of, while relays were answering.
      if (!let_()) throw new Error("refused");
      if (!enough) return no("unread");
      // Only an item whose own note was found and is its maker's; and for a guest, one its maker lets guests have.
      if (!note || (session.guest && keptFromGuests(note))) return no("item");
      const keptKey = BAG_KEPT + me;
      let kept: unknown = null;
      try {
        kept = JSON.parse((await store.get(keptKey)) ?? "null");
      } catch {
        /* nothing kept: what relays and the world gave is all that is known */
      }
      const base = newestBag([found, kept, p.bag], me);
      if (base && base !== readBag(kept, me)) await store.set(keptKey, JSON.stringify(base)).catch(() => {});
      const made = addToBag(base, item, Date.now() / 1000);
      if (!made) return no("item");
      if ("had" in made) return { event: base!, had: true };
      if ("full" in made) return no("full");
      // Counted only now, when there is something to sign: by the minute and the hour, and by the day.
      const dayKey = BAG_DAY + site;
      let day = dayCount(null, Date.now());
      try {
        day = dayCount(JSON.parse((await store.get(dayKey)) ?? "[]"), Date.now());
      } catch {
        /* nothing kept */
      }
      if (!day.ok || !(await takeWorldCount("bag-add", site, BAG_ADD_LIMITS))) return no("slow");
      await store.set(dayKey, JSON.stringify([...day.times, Date.now()])).catch(() => {});
      // No mark of the site on it: a bag that named the world it was last changed in would say where its owner had been.
      const signed = signer.signEvent(made.next);
      await store.set(keptKey, JSON.stringify(signed)).catch(() => {});
      return { event: signed };
    }

    // ---- A score on one of a world's boards (NSWP-15; embedded/scores.ts). For any world its visitor allowed: it
    // is less than a note. The world names its coordinate, a board and a number; the note and the mark that says
    // which site asked are this worker's own.
    case "worldScore": {
      const { signer, site } = requireWorld();
      const p = payload as WorldScorePayload;
      const score = scoreForWorld({ world: p.world, board: p.board, score: p.score, title: p.title, format: p.format, origin: site, nowSeconds: Date.now() / 1000 });
      if (!score || !(await takeWorldCount("score", site, SCORE_LIMITS))) throw new Error("refused");
      return signer.signEvent(score);
    }

    // ---- An achievement held in a world (NSWP-16; embedded/achievements.ts). As a score: for any world its visitor
    // allowed, built here from three plain fields, and marked with the site this session serves.
    case "worldAchieve": {
      const { signer, site } = requireWorld();
      const p = payload as WorldAchievePayload;
      const held = achievementForWorld({ world: p.world, id: p.achievement, title: p.title, origin: site, nowSeconds: Date.now() / 1000 });
      if (!held || !(await takeWorldCount("achieve", site, ACHIEVEMENT_LIMITS))) throw new Error("refused");
      return signer.signEvent(held);
    }

    // ---- Private messages from inside a world (NSWP-14; embedded/messages.ts). Only for a world the user let do
    // this, by name, in the window. The world names a reader and the words, or hands over a wrap; it is never given
    // a key, and nothing else is encrypted or decrypted for it.

    case "worldSeal": {
      const { signer, site } = requireWorld();
      if (!session.more.includes("messages")) throw new Error("refused");
      const p = payload as WorldSealPayload;
      const sealed = sealMessage(signer, { to: p.to, text: p.text, nowSeconds: Date.now() / 1000 });
      if (!sealed || !(await takeWorldCount("seal", site, MESSAGE_WORLD_LIMITS))) throw new Error("refused");
      return sealed;
    }

    case "worldUnwrap": {
      const { signer, site } = requireWorld();
      if (!session.more.includes("messages")) throw new Error("refused");
      if (!(await takeWorldCount("unwrap", site, UNWRAP_WORLD_LIMITS, false))) throw new Error("refused");
      const message = openWrap(signer, (payload as WorldUnwrapPayload).event);
      if (!message) throw new Error("refused");
      return { message };
    }

    case "worldReach": {
      const { signer, site } = requireWorld();
      if (!session.more.includes("messages")) throw new Error("refused");
      const list = buildMessageRelays((payload as WorldReachPayload).relays, Date.now() / 1000);
      if (!list || !(await takeWorldCount("reach", site, REACH_WORLD_LIMITS))) throw new Error("refused");
      // No mark of the site on it: where messages reach someone should not say where they have been.
      return signer.signEvent(list);
    }

    // A relay that asked Messages to sign in (docs/message-relay-sign-in.md MR1): for a world given Messages, never a
    // guest, built whole here, the relay exactly as asked, and counted.
    case "messagesAuth": {
      const { signer, site } = requireWorld();
      if (!session.more.includes("messages") || session.guest) throw new Error("refused");
      const auth = buildMessageRelayAuth(payload as { relay?: unknown; challenge?: unknown } as { relay: unknown; challenge: unknown }, Date.now() / 1000);
      if (!auth || !(await takeWorldCount("messages-auth", site, MESSAGE_AUTH_WORLD_LIMITS))) throw new Error("refused");
      return signer.signEvent(auth);
    }

    // ---- Your sessions relay (docs/sessions-relay.md). For a world served from the relay's own address only: the
    // setting is the account's, read from the vault relays (again before each sign-in), and an application's set is
    // refused, as requireWorld refuses it.
    case "sessionsAuth":
    case "sessionsSeal":
    case "sessionsOpen": {
      const { signer, site } = requireWorld();
      const setting = await sessionsSettingFor(signer, action === "sessionsAuth");
      if (!setting.on || sessionsRelaySite(setting.relay) !== site) throw new Error("refused");
      if (action === "sessionsAuth") {
        const auth = buildRelayAuth(setting.relay, payload as { relay?: unknown; challenge?: unknown } as { relay: unknown; challenge: unknown }, Date.now() / 1000);
        if (!auth || !(await takeWorldCount("sessions-auth", site, SESSIONS_AUTH_LIMITS))) throw new Error("refused");
        return signer.signEvent(auth);
      }
      if (action === "sessionsSeal") {
        const p = payload as { to?: unknown; text?: unknown; replyTo?: unknown };
        const sealed = sealToSession(signer, knownSessions, { to: p.to, text: p.text, ...(p.replyTo !== undefined ? { replyTo: p.replyTo } : {}), nowSeconds: Date.now() / 1000 });
        if (!sealed || !(await takeWorldCount("sessions-seal", site, SESSIONS_SEND_LIMITS))) throw new Error("refused");
        return sealed;
      }
      if (!(await takeWorldCount("sessions-open", site, SESSIONS_OPEN_LIMITS, false))) throw new Error("refused");
      return openFromSession(signer, knownSessions, (payload as { event?: unknown }).event);
    }
    // ---- A comment straight to the person's agents (embedded/agents.ts). For one exact address, at a yes kept with
    // the account. A world names a session by BitLogin's handle and hands over a comment; it is given no envelope,
    // key, relay or challenge, and there is no way to say anything but a comment.
    case "agentsAllowed": {
      const { signer, site } = requireAgentsSite();
      const { fresh, start } = payload as { fresh?: unknown; start?: unknown };
      if (start === true && !mayStartAgents(site)) throw new Error("refused");
      return { allowed: await (start === true ? startsAllowed : agentsAllowed)(signer, site, fresh === true) };
    }
    case "agentsSessions":
    case "agentsComment":
    case "agentsComments": {
      const { signer, site } = requireAgentsSite();
      const allowed = await agentsAllowed(signer, site);
      if (session.signer !== signer) throw new Error("refused");
      if (!allowed) return { refused: allowed === null ? "unread" : "not-allowed" };
      const line = lineToAgents(signer);
      if (action === "agentsComment") {
        const p = payload as { to?: unknown; comment?: unknown; points?: unknown; build?: unknown };
        if (typeof p.to !== "string" || !HANDLE.test(p.to)) return { refused: "no-session" };
        if (!(await takeWorldCount("agents-comment", site, AGENTS_SEND_LIMITS))) return { refused: "slow" };
        return line.comment(site, { to: p.to, comment: p.comment, ...(p.points !== undefined ? { points: p.points } : {}), ...(p.build !== undefined ? { build: p.build } : {}) });
      }
      if (!(await takeWorldCount("agents-look", site, AGENTS_LOOK_LIMITS, false))) return { refused: "slow" };
      if (action === "agentsSessions") return (await line.sessions(site)) ?? { refused: "unread" };
      const ids = (payload as { ids?: unknown }).ids;
      return { comments: await line.comments(site, Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string" && COMMENT_ID.test(id)) : []) };
    }
    // ---- A site's own worlds in the person's files (docs/own-files.md). For one exact address, at a yes kept with the
    // account. The site names a world and hands over bytes, and is given back only files it made itself.
    case "ownAllowed": {
      const { signer, site } = requireOwnSite();
      return { allowed: await yesStands(signer, "files", site, (payload as { fresh?: unknown }).fresh === true) };
    }
    case "ownPut":
    case "ownWorlds":
    case "ownVersions":
    case "ownGet":
    case "ownName":
    case "ownRemove": {
      const { signer, site } = requireOwnSite();
      // A save sends something out: the record is read again for it, so a take-back on another device counts from the next one.
      const allowed = await yesStands(signer, "files", site, false, action === "ownPut" ? OWN_YES_SEC : undefined);
      if (session.signer !== signer) throw new Error("refused");
      if (!allowed) return { refused: allowed === null ? "unread" : "not-allowed" };
      const p = payload as { put?: unknown; key?: unknown; name?: unknown; bytes?: unknown; type?: unknown; uses?: unknown; base?: unknown; open?: unknown; checkpoint?: unknown; file?: unknown };
      const ids = (value: unknown): string[] | null => (value === undefined ? [] : Array.isArray(value) && value.length <= 100 && value.every((id) => typeof id === "string" && FILE_ID.test(id)) ? (value as string[]) : null);
      const no = { refused: null };
      if (action === "ownPut") {
        const [uses, open] = [ids(p.uses), ids(p.open)];
        if (typeof p.put !== "string" || typeof p.key !== "string" || typeof p.name !== "string" || !(p.bytes instanceof Uint8Array) || !uses || !open) return no;
        if ((p.base !== undefined && typeof p.base !== "string") || (p.checkpoint !== undefined && typeof p.checkpoint !== "string")) return no;
        const put = p.put;
        const ask: OwnPut = { key: p.key, name: p.name, bytes: p.bytes, type: cleanType(p.type), uses, open, ...(p.base !== undefined ? { base: p.base } : {}), ...(p.checkpoint !== undefined ? { checkpoint: p.checkpoint } : {}) };
        return ownAnswer(ownFilesOf(signer, site).put(ask, (step) => toPage({ notify: "own-step", put, step } satisfies WorkerNotification)));
      }
      const changes = action === "ownName" || action === "ownRemove";
      if (!(await takeWorldCount(changes ? "own-change" : "own-look", site, changes ? OWN_CHANGES : OWN_LOOKS, changes))) return { refused: "slow", after: 60 };
      const files = ownFilesOf(signer, site);
      if (action === "ownWorlds") return ownAnswer(files.worlds().then((worlds) => ({ worlds })));
      if (action === "ownVersions") return typeof p.key === "string" && WORLD_KEY.test(p.key) ? ownAnswer(files.versions(p.key)) : no;
      if (typeof p.file !== "string" || !FILE_ID.test(p.file)) return no;
      if (action === "ownGet") return ownAnswer(files.get(p.file));
      if (action === "ownRemove") return ownAnswer(files.remove(p.file).then(() => ({ done: true })));
      return typeof p.name === "string" ? ownAnswer(files.name(p.file, p.name).then(() => ({ done: true }))) : no;
    }
    // BitLogin's own page, with the whole session: what was said of each site that can hold that yes, and saying it.
    case "siteYesList": {
      const { signer } = requireUnlocked();
      if (session.signerOnly) throw new Error("This is set on BitLogin's own page.");
      requireSignInAddress();
      const list = (yeses: Yeses, what: YesFor, sites: readonly string[]) => sites.map((site) => ({ site, on: siteAllowed(yeses, what, site), at: Object.hasOwn(yeses[what], site) ? yeses[what][site]!.at : 0, ...(what === "agents" && mayStartAgents(site) ? { starts: siteAllowed(yeses, what, site, 0, AGENTS_WORDS.version) } : {}) }));
      const told = (yeses: Yeses) => ({ sites: list(yeses, "agents", AGENT_COMMENT_SITES), files: list(yeses, "files", OWN_FOLDER_SITES) });
      if ((payload as { kept?: unknown }).kept === true) {
        // What this browser knows from before, at once and with no relay asked.
        const known = await keptYeses(signer);
        return { read: false, computers: known?.computers ? true : null, ...told(known?.yeses ?? NO_YESES) };
      }
      const [read, listed] = await Promise.all([readYeses(signer), agentComputers(signer)]);
      if (session.signer !== signer) throw new Error("refused");
      const computers = listed && listed.length > 0;
      const kept = await keptYeses(signer);
      const yeses = read?.yeses ?? kept?.yeses ?? NO_YESES;
      if (computers !== null && computers !== (kept?.computers ?? false)) await keepYeses(signer, yeses, kept?.readAt ?? 0, computers);
      if (read?.newest && read.without.length) {
        // The newest word, as it was signed, to those that missed it: a yes taken back at one relay ends at the others.
        // The answer doesn't wait for it: a phone signing a device in is waiting for that.
        const pool = readPool(read.without);
        void pool.publishAll(read.newest, 6000).catch(() => []).finally(() => pool.closeAll());
      }
      return { read: read !== null, computers, ...told(yeses) };
    }
    case "siteYesSet": {
      const { signer } = requireUnlocked();
      if (session.signerOnly) throw new Error("This is set on BitLogin's own page.");
      requireSignInAddress();
      const p = payload as { site?: unknown; on?: unknown; what?: unknown; bitrelay?: unknown; words?: unknown };
      const what: YesFor | null = p.what === undefined || p.what === "agents" ? "agents" : p.what === "files" ? "files" : null;
      if (!what || !mayHoldYes(what, p.site) || typeof p.on !== "boolean") throw new Error("refused");
      // The person's own write relays too: a headset reads there, and at BitLogin's.
      const urls = [...new Set([...cleanRelays(session.relays), ...vaultRelayUrls])].slice(0, 16);
      const read = await readYeses(signer, urls);
      // Unread, another site's word could be written over: nothing is changed.
      if (!read) return { ok: false, accepted: 0, of: urls.length };
      const servers = what === "files" && p.on ? await serversForFolder(signer, p.bitrelay === true) : null;
      if (servers) return { ok: false, accepted: 0, of: urls.length, ...(servers === "unsaved" ? {} : { servers }) };
      const now = Math.floor(Date.now() / 1000);
      const at = Math.max(now, (Object.hasOwn(read.yeses[what], p.site) ? read.yeses[what][p.site]!.at : 0) + 1);
      const next: Yeses = { ...read.yeses, [what]: { ...read.yeses[what], [p.site]: { on: p.on, at, ...(p.on ? lineRead(what, p.words) : {}) } } };
      const pool = readPool(urls);
      try {
        const outcomes = await pool.publishAll(siteYesRecord(signer, next, Math.max(now, read.at + 1), read.rest), 6000);
        const accepted = countAcknowledgements(outcomes);
        // One relay is enough for it to count: every device takes the newest word it finds (`readYeses`).
        let ok = accepted > 0;
        let unsure = false;
        // One that gave no word may have it all the same: those alone are asked, as a pool with others passes them over.
        const silent = outcomes.filter((o) => /^(?:timeout|Not waited for)/u.test(o.result.message)).map((o) => o.relayUrl);
        if (!ok && silent.length) {
          const again = await readYeses(signer, silent);
          const found = again && Object.hasOwn(again.yeses[what], p.site) ? again.yeses[what][p.site]! : null;
          ok = found?.at === at && found.on === p.on;
          unsure = !ok;
        }
        if (ok) await keepYeses(signer, next, Date.now() / 1000);
        if (what === "files" && !p.on && (ok || unsure)) tellFolderTakenBack(p.site);
        return { ok, accepted, of: urls.length, ...(unsure ? { unsure: true as const } : {}) };
      } finally {
        pool.closeAll();
      }
    }

    case "sessionsRelayLoad":
    case "sessionsRelaySave": {
      const { signer } = requireUnlocked();
      if (session.signerOnly) throw new Error("This is set on BitLogin's own page.");
      requireSignInAddress();
      const pool = storePool([...vaultRelayUrls].slice(0, 9));
      try {
        const deps = { signer, store, relays: pool };
        if (action === "sessionsRelayLoad") return await loadSessionsRelay(deps);
        return await saveSessionsRelay(deps, (payload ?? {}) as { relay?: unknown; on?: unknown });
      } finally {
        pool.closeAll();
      }
    }

    // ---- What an approved application may ask beyond signing (§SW9.5). Refused without a permission set.

    case "appEncrypt": {
      const { signer } = requireUnlocked();
      const app = requireApp();
      const p = payload as AppCryptPayload;
      const me = signer.getPublicKey();
      // To the user's own key, to a key they were shown, or (where they approved sending messages) to whoever
      // a message is for.
      const sendsMessages = app.permissions.sign.some((kind) => MESSAGE_KINDS.includes(kind));
      if (!mayEncryptTo(app.permissions, me, p.peerPublicKey) && !(sendsMessages && /^[0-9a-f]{64}$/u.test(String(p.peerPublicKey)))) {
        throw new Error("refused");
      }
      if (typeof p.text !== "string" || p.text.length > 100_000 || !mayEncryptText(app.site, p.text)) throw new Error("refused");
      // Sealed with the site's mark, which only this account can read: `sealedText` asks for it before signing.
      const text = signer.sealFor(app.site, p.peerPublicKey, p.text, p.scheme === "nip04" ? "nip04" : "nip44");
      sealedText.sealed(app.site, text);
      return { text };
    }

    case "appDecrypt": {
      const { signer } = requireUnlocked();
      const app = requireApp();
      const p = payload as AppCryptPayload;
      // Only against a key the user was shown. Never the user's own: that would read everything they ever
      // encrypted to themselves, whatever kind it was kept in.
      if (!mayDecryptFrom(app.permissions, signer.getPublicKey(), p.peerPublicKey) || typeof p.text !== "string") throw new Error("refused");
      return { text: p.scheme === "nip04" ? signer.nip04Decrypt(p.peerPublicKey, p.text) : signer.nip44Decrypt(p.peerPublicKey, p.text) };
    }

    // A note a site wants put to the person, to be signed on BitLogin's own page at their yes: held to the same rule
    // before it is put to them, since that page signs as BitLogin itself. No site is named: nothing sealed goes in.
    case "sealedInside": {
      const { signer } = requireUnlocked();
      const p = payload as { kind: number; tags: string[][]; content: string };
      return { sealed: !(await maySignText(signer, null, { kind: p.kind, tags: p.tags, content: p.content })) };
    }

    case "appDecryptEvent": {
      const { signer } = requireUnlocked();
      const app = requireApp();
      const event: unknown = (payload as AppDecryptEventPayload).event;
      // Reading is tied to an event that really is what it says: signed, of a kind the user approved reading.
      if (!verifyNostrEvent(event)) throw new Error("refused");
      const peers = readPeersFor(app.permissions, signer.getPublicKey(), event);
      const older = sealSchemeOf(event) === "nip04";
      // Against the key the event names, and then, for one the user signed themselves, their own: a note saved
      // for them alone is sealed to their own key whatever tags it carries.
      for (const peer of peers) {
        let text: string;
        try {
          text = older ? signer.nip04Decrypt(peer, event.content) : signer.nip44Decrypt(peer, event.content);
        } catch {
          // Not sealed to that key: the next is tried, and with none left it is refused.
          continue;
        }
        if (!sealedText.mayRead(signer, app.site, event, peer, text)) throw new Error("refused");
        return { text };
      }
      throw new Error("refused");
    }

    case "nip46Connect": {
      const p = payload as Nip46ConnectPayload;
      const pointer = parseBunkerUri(p.uri);
      const client = new Nip46Client({
        clientSecretKey: generatePrivateKey(),
        pointer,
        onAuthUrl: postAuthUrlNotification
      });
      try {
        await client.connect();
        const userPubkey = await client.getUserPublicKey();
        adoptNip46Client(client, userPubkey);
        // The paste leg won; a QR listener still waiting is superseded.
        discardNostrconnectPending();
        return { userPubkey };
      } catch (err) {
        client.close();
        throw err;
      }
    }

    case "nip46NostrconnectStart": {
      const p = payload as Nip46NostrconnectStartPayload;
      // Two relays, not the whole list: every relay URL inflates the QR by a
      // version step or two, and a dense code with tiny modules is measurably
      // harder for a phone camera to lock onto. NIP-46 needs one shared
      // relay; the second is the redundancy.
      const relayUrls = vaultRelayUrls.filter((url) => url !== BITRELAY_KEEPS).slice(0, 2);
      // A fresh attempt supersedes any prior one: cancel its listener and
      // wipe its key rather than orphaning them (BL-22).
      discardNostrconnectPending();
      const clientSecretKey = generatePrivateKey();
      // The secret is the proof-of-scan: whoever echoes it back becomes this
      // session's signer, so it gets real entropy, not a friendly string.
      const secret = bytesToHex(randomBytes(16));
      nostrconnectPending = { clientSecretKey, relayUrls, secret, abort: new AbortController() };
      const uri = buildNostrconnectUri({
        clientPubkey: getPublicKeyHex(clientSecretKey),
        relayUrls,
        secret,
        name: p.appName?.trim() || "BitLogin",
        perms: ["sign_event", "nip44_encrypt", "nip44_decrypt", "nip04_encrypt", "nip04_decrypt"]
      });
      return { uri };
    }

    case "nip46NostrconnectAwait": {
      const pending = nostrconnectPending;
      if (!pending) throw new Error("No signer-connection attempt is in progress.");
      let signerPubkey: string;
      try {
        ({ signerPubkey } = await listenForNostrconnect({
          clientSecretKey: pending.clientSecretKey,
          relayUrls: pending.relayUrls,
          secret: pending.secret,
          timeoutMs: 180_000,
          signal: pending.abort.signal
        }));
      } catch (err) {
        // Natural failure (timeout, unreachable relays) must not orphan the
        // ephemeral key in worker memory (BL-27) -- but only if this attempt
        // still owns the pending slot; a superseding attempt already
        // discarded it.
        if (nostrconnectPending === pending) discardNostrconnectPending();
        throw err;
      }
      if (nostrconnectPending !== pending) throw new Error("This signer-connection attempt was superseded.");
      // Ownership of the ephemeral key transfers into the client below --
      // dereference only; discardNostrconnectPending would wipe it.
      nostrconnectPending = null;
      const client = new Nip46Client({
        clientSecretKey: pending.clientSecretKey,
        pointer: { signerPubkey, relayUrls: pending.relayUrls },
        onAuthUrl: postAuthUrlNotification
      });
      try {
        // The signer initiated (it echoed the secret), so no connect RPC is
        // needed -- go straight to asking whose key it signs for.
        const userPubkey = await client.getUserPublicKey();
        adoptNip46Client(client, userPubkey);
        return { userPubkey };
      } catch (err) {
        client.close();
        throw err;
      }
    }

    case "nip46SignEvent": {
      const p = payload as SignEventPayload;
      return requireNip46().client.signEvent({
        kind: p.kind,
        content: p.content,
        tags: (p.tags ?? []) as string[][],
        created_at: p.created_at ?? Math.floor(Date.now() / 1000)
      });
    }

    case "nip46Nip44Encrypt": {
      const p = payload as Nip44EncryptPayload;
      return { ciphertext: await requireNip46().client.nip44Encrypt(p.peerPublicKey, p.plaintext) };
    }

    case "nip46Nip44Decrypt": {
      const p = payload as Nip44DecryptPayload;
      return { plaintext: await requireNip46().client.nip44Decrypt(p.peerPublicKey, p.payload) };
    }

    case "nip46Nip04Encrypt": {
      const p = payload as Nip04EncryptPayload;
      return { ciphertext: await requireNip46().client.nip04Encrypt(p.peerPublicKey, p.plaintext) };
    }

    case "nip46Nip04Decrypt": {
      const p = payload as Nip04DecryptPayload;
      return { plaintext: await requireNip46().client.nip04Decrypt(p.peerPublicKey, p.payload) };
    }

    case "nip46Disconnect": {
      const active = nip46;
      nip46 = null;
      discardNostrconnectPending();
      if (active) retireNip46Client(active.client);
      return {};
    }

    case "configure": {
      void sweepWorldCounts();
      const p = payload as ConfigurePayload;
      // A host that names its own relays has taken that decision on itself:
      // the signed relay list (spec §19.1) only ever extends the BUILT-IN
      // lists, and never touches a list the host supplied.
      hostVaultRelays = Boolean(p.vaultRelayUrls?.length);
      hostDiscoveryRelays = Boolean(p.discoveryRelayUrls?.length);
      if (p.vaultRelayUrls?.length) vaultRelayUrls = p.vaultRelayUrls;
      if (p.discoveryRelayUrls?.length) discoveryRelayUrls = p.discoveryRelayUrls;
      // Way 2's switch, off: a test turns it on only where BitLogin runs at a local address (never a live one).
      if (p.deviceKeys === true && isLocalAddress(selfOrigin())) deviceKeysHere = true;
      if (p.quietCopies === true && isLocalAddress(selfOrigin())) quietCopiesHere = true;
      if (p.vrWay === true && isLocalAddress(selfOrigin())) vrWayHere = true;
      if (p.ownPage === true && isLocalAddress(selfOrigin())) ownPageHere = true;
      if (typeof p.keepOnlyMs === "number" && p.keepOnlyMs > 0 && p.keepOnlyMs < KEEP_ONLY_MS && isLocalAddress(selfOrigin())) keepOnlyMsHere = p.keepOnlyMs;
      // The list this device already accepted applies at once; looking for a
      // newer one happens in the background and must never delay sign-in.
      applyRelaySets(relaySetsFor(await loadCachedBootstrapList(store)));
      if (!hostVaultRelays || !hostDiscoveryRelays) {
        void refreshBootstrapList(store).then(applyRelaySets, () => undefined);
      }
      return {};
    }

    case "register": {
      const p = payload as RegisterPayload;
      // Securing a guest (docs/guest-accounts.md G6): made from the guest's own phrase, so its key is the guest's.
      const fromGuest = p.fromGuest !== undefined && !p.importKey && readFamily(p.fromGuest) && knownFamily(p.fromGuest) ? p.fromGuest : null;
      if (p.fromGuest !== undefined && !fromGuest) throw new Error("That is not a guest account kept here.");
      const guest = fromGuest ? await loadGuest(store, fromGuest) : null;
      if (fromGuest && !guest) throw new Error("No guest account is kept here to secure.");
      // A headset's guest, secured on this phone: made from the phrase the headset sealed to it.
      const paired = p.fromPaired === true && !p.importKey && !fromGuest ? await loadPairedPhrase(store, Date.now() / 1000) : null;
      if (p.fromPaired === true && !paired) throw new Error("The headset's account isn't waiting here any more. Start again on the headset.");
      const result = p.importKey
        ? await importAccount({ nsecOrHex: p.importKey, loginName: p.loginName, password: p.password, vaultRelayUrls })
        : await registerAccount({ loginName: p.loginName, password: p.password, vaultRelayUrls, ...(guest ? { recoveryPhrase: guest.phrase } : paired ? { recoveryPhrase: paired } : {}) });
      clearSession();
      session.signer = new NostrSigner(result.everydayPrivateKey);
      session.everydayPrivateKey = result.everydayPrivateKey;
      session.accountId = result.accountId;
      session.recoveryPublicKey = result.recoveryPublicKey;
      session.activeCredentialEvent = result.credentialEvent;
      session.activeRecoveryEvent = result.recoveryEvent;
      session.everydayKeyDerived = result.everydayKeyDerived;
      adoptVaultMaterial(result.connectionVaultRoot, result.vaultSudoKey);
      // A new key: not one brought in, nor a guest's.
      if (!p.importKey && !guest && !paired) session.madeAt = Math.floor(Date.now() / 1000);
      // Kept with the sign-in, sealed as it is, from the moment there is one: a page closed before the words were saved
      // shows them again (wordsWaiting), and they go once the person says so (wordsSaved).
      await persistSession({ phrase: result.recoveryPhrase, ...(p.passkey === true ? { passkey: true } : { loginName: p.loginName }), ...(result.imported ? { imported: true } : {}) });
      // Only now: until the words are kept with the account, the guest's own record is the one place they are.
      if (paired) await forgetPairedPhrase(store);
      if (fromGuest) {
        // The family is signed in as the account now, by the family's grant, as SF4's is: the guest is forgotten,
        // and every world of the family takes the account up, the same key, no longer a guest.
        const now = Date.now() / 1000;
        await saveSignerGrant(store, { site: fromGuest, everydayPrivateKey: result.everydayPrivateKey, until: keptUntil(now), at: Math.floor(now), signed: [] }, now);
        await forgetGuest(store, fromGuest);
      }
      await markSignedIn();
      return {
        recoveryPhrase: result.recoveryPhrase,
        everydayPublicKey: result.everydayPublicKey,
        recoveryPublicKey: result.recoveryPublicKey,
        accountId: result.accountId,
        imported: result.imported,
        everydayKeyDerived: result.everydayKeyDerived,
        credentialEventId: result.credentialEvent.id,
        recoveryEventId: result.recoveryEvent.id
      };
    }

    case "previewImportKey": {
      // Validates and previews the npub WITHOUT publishing anything, so the user can
      // confirm they pasted the right key before committing to registration (§SF10).
      const p = payload as PreviewImportKeyPayload;
      const key = decodeEverydayPrivateKey(p.nsecOrHex);
      const everydayPublicKey = getPublicKeyHex(key);
      const preview = { everydayPublicKey, npub: encodeNpub(everydayPublicKey) };
      key.fill(0); // §11.10 — the previewed key is not retained
      return preview;
    }

    case "login": {
      const p = payload as LoginPayload;
      const result = await loginWithPassword({
        loginName: p.loginName,
        password: p.password,
        vaultRelayUrls,
        store,
        acknowledgeRollback: p.acknowledgeRollback
      });
      clearSession();
      session.signer = new NostrSigner(result.everydayPrivateKey);
      session.everydayPrivateKey = result.everydayPrivateKey;
      session.accountId = result.accountId;
      session.recoveryPublicKey = result.recoveryPublicKey;
      session.activeCredentialEvent = result.credentialEvent;
      session.activeRecoveryEvent = result.recoveryCapsuleEvent;
      session.everydayKeyDerived = result.everydayKeyDerived;
      adoptVaultMaterial(result.connectionVaultRoot, result.vaultSudoKey);
      await persistSession();
      await markSignedIn();
      // Replica repair after sign-in (spec §24.4): top up any relay that has
      // dropped a capsule, so relays losing the account one at a time never
      // add up to losing it everywhere. Not awaited, and never an error the
      // user sees. Skipped when this sign-in looked stale in any way: a
      // capsule the relays disagree about, or one older than this device has
      // seen, must not be spread further.
      if (!result.rollbackWarning && !result.relayDisagreementWarning) {
        void accountRelays()
          .then(async ({ used, notTo, sure }) => {
            // Not known which relays the person stopped using: nothing is sent, and the next opening looks again.
            if (sure) await rebroadcastCapsules({ relayUrls: relaysWrittenTo(used, notTo), credentialEvent: result.credentialEvent, recoveryEvent: result.recoveryCapsuleEvent });
          })
          .catch(() => undefined);
      }
      return {
        everydayPublicKey: result.everydayPublicKey,
        accountId: result.accountId,
        generation: result.generation,
        everydayKeyDerived: result.everydayKeyDerived,
        rollbackWarning: result.rollbackWarning,
        relayDisagreementWarning: result.relayDisagreementWarning
      };
    }

    case "recover": {
      const p = payload as RecoverPayload;
      const recovered = await recoverWithPhrase({
        phrase: p.phrase,
        vaultRelayUrls,
        discoveryRelayUrls,
        offlineRecoveryCapsuleEvents: p.offlineExportFile?.recovery_capsule_events
      });
      return adoptRecoveredIdentity(recovered);
    }

    case "previewPhraseRebuild": {
      // Publishes nothing and unlocks nothing: the user has to confirm the
      // identity shown before rebuildFromPhrase runs (spec §17.6 step 3).
      const p = payload as PhraseRebuildPayload;
      const preview = await previewPhraseRebuild({ phrase: p.phrase, vaultRelayUrls, discoveryRelayUrls });
      return { ...preview, npub: encodeNpub(preview.everydayPublicKey) };
    }

    case "rebuildFromPhrase": {
      const p = payload as PhraseRebuildPayload;
      const rebuilt = await rebuildAccountFromPhrase({ phrase: p.phrase, vaultRelayUrls, discoveryRelayUrls });
      return adoptRecoveredIdentity(rebuilt);
    }

    case "completeRecovery": {
      const p = payload as CompleteRecoveryPayload;
      if (!session.pendingRecovery) throw new Error("No recovery is in progress in this session.");
      const result = await completeRecoveryWithNewCredentials({
        recovered: session.pendingRecovery,
        newLoginName: p.newLoginName,
        newPassword: p.newPassword,
        vaultRelayUrls,
        ...(session.signer ? { notWrittenTo: (await accountRelays()).notTo } : {}),
        store
      });
      session.activeCredentialEvent = result.credentialEvent;
      session.activeRecoveryEvent = result.refreshedRecoveryEvent;
      // The recovery phrase's signing key must not linger beyond the operations that need it (§7.1, §11.10).
      session.pendingRecovery.recoveryPrivateKey.fill(0);
      session.pendingRecovery = null;
      // Just typed by the person: they have them.
      await persistSession(null);
      return {
        locatorPublicKey: result.locatorPublicKey,
        credentialEventId: result.credentialEvent.id,
        refreshedRecoveryEventId: result.refreshedRecoveryEvent.id
      };
    }

    // Their password, or what their passkey derives, opens this account's own record on relays. Nothing of the session
    // changes, and what was opened is wiped.
    case "proveSelf": {
      const { signer } = requireUnlocked();
      if (session.signerOnly) throw new Error("Only BitLogin's own session proves who it is.");
      const p = payload as LoginPayload;
      const opened = await loginWithPassword({ loginName: p.loginName, password: p.password, vaultRelayUrls, store });
      const same = getPublicKeyHex(opened.everydayPrivateKey) === signer.getPublicKey();
      for (const secret of [opened.everydayPrivateKey, opened.connectionVaultRoot, opened.vaultSudoKey]) if (secret) wipe(secret);
      if (session.signer !== signer) throw new Error("Another account is signed in now.");
      if (!same) throw new Error("That is another account of yours. Use the one that is signed in here.");
      provedAt = Date.now();
      return {};
    }

    case "changePassword": {
      const p = payload as ChangePasswordPayload;
      const mine = await accountRelays();
      const result = await changePasswordFlow({
        loginName: p.loginName,
        oldPassword: p.oldPassword,
        newPassword: p.newPassword,
        // The person's own relays too: the old password's copy there is ended like the others, also on one they stopped
        // using. The new one there is an extra: a new device doesn't look there, so it never makes up the two needed.
        vaultRelayUrls: [...new Set([...vaultRelayUrls, ...mine.choices.added])],
        uncounted: ownRelays(vaultRelayUrls, mine.choices.added),
        alsoEndedAt: mine.choices.left,
        notWrittenTo: mine.notTo,
        // The login name is typed by hand where it isn't known: it must open this account and no other.
        ...(session.everydayPrivateKey ? { expectPublicKey: getPublicKeyHex(session.everydayPrivateKey) } : {}),
        store,
        acknowledgeRollback: p.acknowledgeRollback
      });
      // Keep the session's capsule references current so a recovery export or replica
      // repair requested right after rotation (without an intervening re-login) still
      // finds the NEW credential capsule and the (unchanged) recovery capsule.
      session.activeCredentialEvent = result.newCredentialEvent;
      session.recoveryPublicKey = result.recoveryPublicKey;
      session.activeRecoveryEvent = result.recoveryCapsuleEvent;
      await persistSession();
      return {
        newLocatorPublicKey: result.newLocatorPublicKey,
        newGeneration: result.newGeneration,
        tombstoneAcknowledgedCount: result.tombstoneAcknowledgedCount,
        deletionAcknowledgedCount: result.deletionAcknowledgedCount
      };
    }

    case "publishProfileAndRelayLists": {
      const p = payload as PublishProfilePayload;
      const { everydayPrivateKey } = requireUnlocked();
      return publishInitialProfile({
        everydayPrivateKey,
        name: p.name,
        about: p.about,
        picture: p.picture,
        generalRelays: p.generalRelays,
        dmRelays: p.dmRelays,
        discoveryRelays: discoveryRelayUrls
      });
    }

    case "getPublicKey": {
      const { signer } = requireUnlocked();
      return { publicKey: signer.getPublicKey() };
    }

    case "previewBacklogImport":
    case "postBacklogImport": {
      if (session.signerOnly || session.deviceGrant || session.guest || !importOrigin(selfOrigin())) throw new Error("refused");
      const { signer } = requireUnlocked();
      return action === "previewBacklogImport"
        ? previewBacklogImport(signer, payload as ImportRequest)
        : await postBacklogImport(signer, payload as ImportRequest);
    }
    // The whole backlog at once (docs/agents-backlog.md): the same account, page and place as an import, and no other.
    case "previewBacklogBring":
    case "postBacklogBring": {
      if (session.signerOnly || session.deviceGrant || session.guest || !importOrigin(selfOrigin())) throw new Error("refused");
      const { signer } = requireUnlocked();
      if (action === "postBacklogBring") return await postBacklogBring(signer, payload as BringRequest);
      return await previewBacklogBring(signer, payload as BringRequest, async () => {
        const response = await callBitRelay(signer, BITRELAY_PATHS.usage, "GET", null);
        return response.ok ? response.json() : null;
      });
    }
    case "signBacklog": {
      if (session.signerOnly || session.deviceGrant || session.guest || !isSignInAddress(selfOrigin())) throw new Error("refused");
      return signBacklog(requireUnlocked().signer, payload);
    }
    case "signEvent": {
      const { signer } = requireUnlocked();
      const p = payload as SignEventPayload;
      if (session.signerOnly) {
        // The floor under the embedded signer's page (§SW5, §SW9.8): a session that arrived by a hand-off
        // signs only what its site may have signed, decided again here whatever that page prepared. For an
        // application that is its permission set, applied in full. For a site that declared nothing it is the
        // kind alone, a note or a reaction: this worker is never told which site a plain hand-off was for, so
        // the rest of that site's rules stay with the page.
        if (session.app) {
          const allowed = prepareForApp(session.app.permissions, p, session.app.site, Date.now() / 1000);
          if (!allowed || !(await maySignText(signer, session.app.site, allowed))) throw new Error("refused");
          return signer.signEvent(allowed);
        }
        // A site that isn't an application has nothing sealed for it: no text that opens with their key goes in a note.
        if (!(await maySignText(signer, null, { kind: p.kind, tags: p.tags ?? [], content: p.content }))) throw new Error("refused");
        // A guest account: a note, a reaction and its bag, and nothing else (docs/guest-accounts.md G4).
        if (session.guest) {
          const allowed = session.site ? prepareForGuest(p, session.site, Date.now() / 1000) : null;
          if (!allowed) throw new Error("refused");
          return signer.signEvent(allowed);
        }
        // VR way: a profile or a relay list, for this session's own site, after the kit's press on the frame's
        // confirm. Prepared again here, with the site's mark and the time.
        const asked = session.vr && session.site ? prepareAsked(p, session.site, Date.now() / 1000) : null;
        if (asked) {
          // Never a deletion: that is `vrDelete`'s alone, which fetches and checks what it names. A profile and a
          // relay list are held to their floor again here, whatever the page checked. Then the phone is told.
          if (asked.kind === 5) throw new Error("refused");
          await vrFloor(asked);
          const signed = signer.signEvent(asked);
          void tellPhoneInVr({ changed: asked.kind === 0 ? "profile" : "relays" }).catch(() => 0);
          return signed;
        }
        if (signClass(p.kind) !== "ordinary") throw new Error("refused");
      }
      return signer.signEvent({ kind: p.kind, tags: p.tags, content: p.content, created_at: p.created_at });
    }

    case "nip44Encrypt": {
      const { signer } = requireUnlocked();
      const p = payload as Nip44EncryptPayload;
      return { ciphertext: signer.nip44Encrypt(p.peerPublicKey, p.plaintext) };
    }

    case "nip44Decrypt": {
      const { signer } = requireUnlocked();
      const p = payload as Nip44DecryptPayload;
      return { plaintext: signer.nip44Decrypt(p.peerPublicKey, p.payload) };
    }

    case "nip04Encrypt": {
      const { signer } = requireUnlocked();
      const p = payload as Nip04EncryptPayload;
      return { ciphertext: signer.nip04Encrypt(p.peerPublicKey, p.plaintext) };
    }

    case "nip04Decrypt": {
      const { signer } = requireUnlocked();
      const p = payload as Nip04DecryptPayload;
      return { plaintext: signer.nip04Decrypt(p.peerPublicKey, p.payload) };
    }

    case "exportIdentity": {
      const { everydayPrivateKey, signer } = requireUnlocked();
      return { nsec: encodeNsec(everydayPrivateKey), npub: encodeNpub(signer.getPublicKey()) };
    }

    case "buildRecoveryExport": {
      const { signer } = requireUnlocked();
      if (!session.recoveryPublicKey || !session.activeRecoveryEvent) {
        throw new Error("No recovery capsule is known in this session yet.");
      }
      void signer;
      return buildRecoveryExport({
        recoveryPublicKeyHex: session.recoveryPublicKey,
        vaultRelayUrls,
        recoveryCapsuleEvents: [session.activeRecoveryEvent],
        relayListEvents: []
      });
    }

    // Your relays (docs/relays.md): the account's copies, where they are and where they aren't. On a person's press.
    case "repairReplicas": {
      const { to } = payload as { to?: unknown };
      const { used, notTo } = await accountRelays();
      const writable = relaysWrittenTo(used, notTo);
      const asked = Array.isArray(to) ? writable.filter((url) => to.includes(url)) : writable;
      return sendCopies(asked.length > 0 ? asked : writable);
    }

    case "checkReplicaHealth": {
      const { signer } = requireUnlocked();
      const { used, choices } = await accountRelays();
      const look = await lookAtCopies(used);
      lastLook = { of: signer.getPublicKey(), look };
      const notes = await loadRelayNotes({ signer, store });
      return {
        ...look,
        advice: Object.fromEntries(look.relays.flatMap(({ relayUrl }) => { const advice = adviceFor(relayUrl, notes[relayUrl]); return advice ? [[relayUrl, advice]] : []; })),
        added: ownRelays(vaultRelayUrls, choices.added),
        stopped: choices.stopped
      };
    }

    // Stop using, use again, or add: the person's own press, kept with the account.
    case "relaysChange": {
      const { signer } = requireUnlocked();
      const p = payload as RelayChange;
      const stop = Array.isArray(p.stop) ? p.stop : [];
      if (stop.length > 0) {
        if (!lastLook || lastLook.of !== signer.getPublicKey()) throw new Error("Check your relays first, then choose.");
        // Told from the look itself, so it doesn't hang on the choice being read once more.
        const why = whyNotStop(lastLook.look, stop, ownRelays(vaultRelayUrls, lastLook.look.relays.map((r) => r.relayUrl)));
        if (why) throw new Error(why);
      }
      const pool = storePool([...new Set([...cleanRelays(session.relays), ...vaultRelayUrls])].slice(0, 16));
      try {
        const { stopped, added } = await changeRelayChoices({ signer, store, relays: pool }, { stop, ...(Array.isArray(p.use) ? { use: p.use } : {}) });
        bitRelayRoom.forgetChoice();
        return { stopped, added };
      } finally {
        pool.closeAll();
      }
    }

    // A relay of the person's own, tried before it is added: a sealed test record, from a new key as an account's
    // copies are, sent and read back, then asked to be deleted. Only then is it kept in the list.
    case "relaysAdd": {
      const { signer } = requireUnlocked();
      const url = cleanRelayUrl((payload as { url?: unknown }).url);
      if (!url) throw new Error("That isn't a relay's address. It looks like wss://relay.example.");
      const { used, choices } = await accountRelays();
      if (used.includes(url)) throw new Error("You use that relay already.");
      if (choices.stopped.includes(url)) throw new Error("You stopped using that relay. Press “Use again” beside it.");
      await tryRelay(url);
      const pool = storePool([...new Set([...cleanRelays(session.relays), ...vaultRelayUrls])].slice(0, 16));
      try {
        const { stopped, added } = await changeRelayChoices({ signer, store, relays: pool }, { add: [url] });
        await sendCopies([url]).catch(() => undefined);
        return { stopped, added };
      } finally {
        pool.closeAll();
      }
    }

    // The public list of relays (kind 10002), as it is and as the short one would be. Published only by "publicRelaysSave".
    case "publicRelays":
    case "publicRelaysSave": {
      const { signer } = requireUnlocked();
      const me = signer.getPublicKey();
      const good = (lastLook?.of === me ? lastLook.look.relays : []).filter((r) => r.credential === "current" && r.recovery === "current").map((r) => r.relayUrl);
      const ask = [...new Set([...cleanRelays(session.relays), ...discoveryRelayUrls, ...vaultRelayUrls])].slice(0, 28);
      const pool = readPool(ask);
      try {
        const found = await pool.queryQuorum({ kinds: [10002], authors: [me], limit: 2 }, 4000);
        const now = found.outcomes.flatMap((o) => o.events).filter((e) => e.kind === 10002 && e.pubkey === me && verifyNostrEvent(e)).sort((a, b) => b.created_at - a.created_at)[0];
        const shipped = [...BUILTIN_VAULT_RELAYS, ...BUILTIN_DISCOVERY_RELAYS, ...vaultRelayUrls];
        const shippedHere = new Set(shipped.map(cleanRelayUrl));
        const short = shortRelayList(now?.tags ?? [], good, shipped);
        const view = { id: now?.id ?? "", now: (now?.tags ?? []).filter((t) => t[0] === "r" && t[1]).map((t) => t[1]!), short: short?.map((t) => t[1]!) ?? null, yours: short?.filter((t) => !shippedHere.has(cleanRelayUrl(t[1]))).length ?? 0 };
        if (action === "publicRelays") return view;
        if (found.respondedCount === 0 || !now || !short || (payload as { id?: unknown }).id !== now.id) throw new Error("Your public list couldn't be read, or changed meanwhile. Nothing was changed. Try again.");
        const record = signer.signEvent({ kind: 10002, created_at: Math.max(Math.floor(Date.now() / 1000), now.created_at + 1), tags: [...now.tags.filter((t) => t[0] !== "r"), ...short], content: now.content });
        const took = countAcknowledgements(await pool.publishAll(record, 6000));
        if (took === 0) throw new Error("No relay took the new list. Nothing was changed. Try again in a moment.");
        return { id: record.id, now: view.short!, short: null, yours: 0 };
      } finally {
        pool.closeAll();
      }
    }

    case "getSessionStatus": {
      if (leaving()) return { unlocked: false, signerOnly: false };
      return { unlocked: !!session.signer, everydayPublicKey: session.signer?.getPublicKey(), signerOnly: session.signerOnly };
    }

    // Called once, right after "configure", before the widget renders its welcome
    // screen -- restores whatever persistSession() last cached for this origin, so
    // a page reload doesn't ask for the login name + password again. A missing or
    // corrupt cache is not an error: it just means the widget falls through to its
    // normal welcome screen, exactly like it always has.
    case "restoreSession": {
      // Sealed under the lock, and not unlocked: not "no session". The caller asks for the PIN or the device.
      if (!lockKey && (await cachedSessionState(store)) === "locked") {
        const waits = parsePublicSession(await store.get(PUBLIC_SESSION_KEY).catch(() => undefined))?.wordsUnsaved;
        return { restored: false, locked: true, ...(waits ? { wordsUnsaved: true as const } : {}) };
      }
      const restored = await restoreFromCache();
      if (restored.restored) void topUpQuietly().catch(() => undefined);
      return restored;
    }

    case "wordsWaiting": {
      requireUnlocked();
      return { words: await wordsHere() };
    }
    case "wordsSaved": {
      requireUnlocked();
      await persistSession(null);
      return {};
    }

    // Log out: this account is forgotten on this device. Other accounts kept here stay, and so does the lock
    // they are sealed under; with none left, everything goes as it always did.
    case "logout": {
      void sweepWorldCounts();
      const own = !session.signerOnly;
      const me = session.everydayPrivateKey && own ? getPublicKeyHex(session.everydayPrivateKey) : "";
      const kept = await loadKept(store);
      // Before anybody hears of the sign-out: a world that takes up again what it has finds nothing of this account.
      // Pressed at the lock, whose account can't be read, every account here goes, and so do all their sites.
      if (own) await forgetSitesOf(me ? [me] : kept.map((account) => account.pubkey));
      // The other sites are told by a signer of its own, which ends with that: the session's goes now.
      const also = me ? ((payload as LogoutPayload).tell ?? []) : [];
      const age = signOutAsked ? Date.now() - signOutAsked.at : 0;
      const asked = signOutAsked?.me === me && age >= 0 && age <= NOTE_FRESH_MS ? signOutAsked : null;
      signOutAsked = null;
      if (also.length && session.everydayPrivateKey) {
        const key = session.everydayPrivateKey.slice();
        const signer = new NostrSigner(key);
        telling = (asked?.note ?? readTakeBackNote(me))
          .then((note) => publishTakeBack(signer, me, also.map((site) => ({ site })), note))
          .catch(() => ({ ok: false, accepted: 0, of: 0 }))
          .finally(() => {
            signer.destroy();
            wipe(key);
          });
      }
      const others = forgetKept(kept, me);
      if (me) await clearSessionSlot(store, keptSlot(me));
      if (others.length > 0 && me) {
        await saveKept(store, others);
        clearSession();
        await clearSessionSlot(store);
        await signedOutHere();
        return {};
      }
      lockNow();
      await removeLock(store);
      await forgetEveryKeptAccount();
      await clearCachedSession(store);
      await signedOutHere();
      return {};
    }

    // ---- Several accounts on one device (docs/account-switching.md) ----

    // Who is kept here, and which of them is signed in. Public keys and what their own profiles call them.
    case "accountsList": {
      const active = session.everydayPrivateKey && !session.signerOnly ? getPublicKeyHex(session.everydayPrivateKey) : "";
      return { accounts: (await loadKept(store)).map((account) => ({ ...account, active: account.pubkey === active })) };
    }

    // Switch to a kept account: its own slot is opened, on this device, with no password and no relay. With the
    // lock on and locked, it says so, and nothing changes.
    case "accountsSwitch": {
      if (session.signerOnly) throw new Error("A signer-only session cannot switch accounts.");
      const pubkey = String((payload as AccountPayload).pubkey ?? "");
      const list = await loadKept(store);
      if (!list.some((account) => account.pubkey === pubkey)) return { restored: false };
      if (!lockKey && (await cachedSessionState(store, keptSlot(pubkey))) === "locked") return { restored: false, locked: true };
      const restored = await restoreFromCache(keptSlot(pubkey));
      if (!restored.restored || restored.everydayPublicKey !== pubkey) {
        // Unreadable, or not the account it was filed as: it is forgotten, and signed in to again the ordinary way.
        clearSession();
        await clearSessionSlot(store, keptSlot(pubkey));
        await saveKept(store, forgetKept(list, pubkey));
        await clearSessionSlot(store);
        await signedOutHere();
        return { restored: false };
      }
      await persistSession();
      return restored;
    }

    // Make room to sign in as another account: nobody is signed in, and everyone kept stays kept.
    case "accountsAdd": {
      if (session.signerOnly) throw new Error("A signer-only session cannot add accounts.");
      clearSession();
      await clearSessionSlot(store);
      await signedOutHere();
      return {};
    }

    // Forget one kept account that is not the one signed in. (For that one: log out.)
    case "accountsRemove": {
      void sweepWorldCounts();
      const pubkey = String((payload as AccountPayload).pubkey ?? "");
      const active = session.everydayPrivateKey && !session.signerOnly ? getPublicKeyHex(session.everydayPrivateKey) : "";
      if (pubkey === active) throw new Error("Sign out to remove the account that is signed in.");
      const kept = await loadCachedSession(store, lockKey, keptSlot(pubkey)).catch(() => null);
      const unsaved = !!kept?.unsavedWords;
      if (kept) wipe(kept.everydayPrivateKey);
      if (kept?.connectionVaultRoot) wipe(kept.connectionVaultRoot);
      if (unsaved) throw new Error("Its 12 words aren't saved yet. Switch to it to see them, then you can remove it.");
      await forgetSitesOf([pubkey]);
      await clearSessionSlot(store, keptSlot(pubkey));
      await saveKept(store, forgetKept(await loadKept(store), pubkey));
      tellAccountChanged();
      return {};
    }

    // ---- Connection Vault (connection-vault.md §12, reveal mode) ----

    // ---- An ecash wallet kept with the account (docs/ecash.md). A full session only: none of these is on the list a
    // handed-over session may ask, so no embedded signer, and so no site, can read a token.
    // ---- A person's files (docs/files.md). A full session only: none of these is on the list a handed-over
    // session may ask, so no embedded signer, and so no site, can read the index or have a permission note signed.
    // The BitLogin allowance on BitRelay (docs/bitrelay-enroll.md): one of its three calls, made here, to its pinned
    // address only, with a NIP-98 proof signed with the everyday key. Only a BitLogin account at one of BitLogin's own
    // addresses, on a page of its own (never a frame's worker on BitLogin's storage, never a handed-over session: that
    // one is refused before here). The claim says how the key came, from the account itself: "new" where the phrase
    // rebuilds it, "imported" otherwise.
    case "bitrelayCall": {
      const { signer } = requireUnlocked();
      bitrelayHere();
      const p = payload as { path?: unknown; body?: unknown };
      const path = p.path as BitrelayPath;
      const setup = session.everydayKeyDerived ? "new" : "imported";
      const method = path === BITRELAY_PATHS.usage ? "GET" : "POST";
      let bodyHash: string | null = null;
      if (method === "POST") {
        if (typeof p.body !== "string" || !claimBodyOk(path, p.body)) throw new Error("Not a BitRelay call BitLogin makes.");
        if (path === BITRELAY_PATHS.claim && (JSON.parse(p.body) as { setup: string }).setup !== setup) throw new Error("Not how this account's key came.");
        bodyHash = bytesToHex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(p.body))));
      } else if (p.body !== undefined) throw new Error("Not a BitRelay call BitLogin makes.");
      const response = await callBitRelay(signer, path, method, bodyHash, p.body as string | undefined);
      const text = (await response.text().catch(() => "")).slice(0, 16_384);
      let body: unknown = null;
      try {
        body = JSON.parse(text);
      } catch {
        body = null;
      }
      return { status: response.status, body, retryAfter: response.headers.get("Retry-After"), setup };
    }
    // What this device remembers of the claim, for the account signed in: in the worker's store, beside its session.
    case "bitrelayMemory": {
      requireUnlocked();
      bitrelayHere();
      const key = memoryKey(getPublicKeyHex(session.everydayPrivateKey!));
      const set = (payload as { memory?: EnrollMemory }).memory;
      if (set !== undefined) {
        const m = parseMemory(JSON.stringify(set));
        if (!m.enrolled && !m.offered && !m.pending) await store.delete(key);
        else await store.set(key, JSON.stringify(m));
      }
      return parseMemory(await store.get(key));
    }
    case "blossomAuth": {
      const { signer } = requireUnlocked();
      return { token: blossomAuth(signer, payload as { verb: unknown; server: unknown; sha256?: unknown }) };
    }
    case "driveLoad":
    case "driveSave":
    case "blossomServers":
    case "blossomSetServers": {
      const { signer } = requireUnlocked();
      const me = signer.getPublicKey();
      const pool = await drivePool(signer, action.startsWith("blossom"));
      try {
        const deps = { signer, store, relays: pool };
        if (action === "driveLoad") return await loadDrive(deps);
        if (action === "driveSave") {
          const to = (payload as { settings?: { autoPaySats?: unknown } }).settings?.autoPaySats;
          if (typeof to === "number" && to > (await peekDrive(deps)).settings.autoPaySats) requireProof();
          return await saveDrive(deps, payload as DriveSave);
        }
        const ownList = async () => {
          if ((payload as { surely?: unknown }).surely !== true) return { mine: await ownServerList(pool, me), sure: false };
          const read = await sureServerList(signer);
          read.pool.closeAll();
          return { mine: read.mine, sure: read.sure };
        };
        if (action === "blossomSetServers") {
          const servers = [...new Set(((payload as { servers?: unknown }).servers as unknown[] | undefined ?? []).map(cleanServer).filter(Boolean))].slice(0, DRIVE_LIMITS.servers);
          if (servers.length === 0) throw new Error("Name at least one file server, by its https address.");
          if (!(await writeServerList(pool, signer, servers))) throw new Error("No relay took your server list. Try again when you are online.");
          return { mine: servers };
        }
        // The servers people use are for the screen where a server is chosen, and only asked for there. They are only
        // shown, never written from, so they are asked quickly: not waiting on the slowest relay.
        if ((payload as { ranked?: unknown }).ranked !== true) return await ownList().then(({ mine, sure }) => ({ mine, sure, ranked: [] }));
        const shown = quick(pool.relayUrls);
        const [own, lists, follows] = await Promise.all([
          ownList(),
          shown.queryQuorum({ kinds: [SERVER_LIST_KIND], limit: 500 }, 5000),
          shown.queryQuorum({ kinds: [FOLLOWS_KIND], authors: [me], limit: 2 }, 4000)
        ]).finally(() => shown.closeAll());
        const followList = follows.outcomes.flatMap((o) => o.events).filter((event) => event.pubkey === me && event.kind === FOLLOWS_KIND && verifyNostrEvent(event)).sort((a, b) => b.created_at - a.created_at)[0];
        const followed = new Set((followList?.tags ?? []).filter((tag) => tag[0] === "p" && typeof tag[1] === "string").map((tag) => tag[1]!));
        const byId = new Map(lists.outcomes.flatMap((o) => o.events).filter((event) => event.pubkey !== me && verifyNostrEvent(event)).map((event) => [event.id, event]));
        return { mine: own.mine, sure: own.sure, ranked: rankServers([...byId.values()], followed) };
      } finally {
        pool.closeAll();
      }
    }

    // ---- Paying, and buying (docs/paying.md). A full session at one of BitLogin's own sign-in addresses only: none
    // of these is on the list a handed-over session may ask, so no embedded signer, and so no site, can have a
    // buyer's permission note signed or read what a person bought. The one other asker is a world's signer frame where
    // the person chose BitLogin inside VR at the pairing (VR_BUY_ACTIONS, handoff.ts): BitLogin's own code in that
    // frame runs the purchase, and hands the world only the receipt.

    // Whom a tip is for: the name and the lightning address in that person's own signed profile. Read-only.
    case "payProfile": {
      requireUnlocked();
      requireSignInAddress();
      const who = (payload as { pubkey?: unknown }).pubkey;
      if (typeof who !== "string" || !/^[0-9a-f]{64}$/u.test(who)) throw new Error("That is not an account.");
      const relayUrls = [...new Set([...session.relays, ...discoveryRelayUrls, ...vaultRelayUrls])].slice(0, 10);
      if (relayUrls.length === 0) return { name: "", picture: "", address: "", answered: false };
      const pool = quick(relayUrls);
      try {
        const found = await pool.queryQuorum({ kinds: [0], authors: [who], limit: 2 }, 3500);
        const events = found.outcomes.flatMap((o) => o.events);
        const newest = events.filter((event) => event.kind === 0 && event.pubkey === who && verifyNostrEvent(event)).sort((a, b) => b.created_at - a.created_at)[0];
        const profile = newestProfile(events, who);
        return { name: profile?.name ?? "", picture: profile?.picture ?? "", address: newest ? lightningAddressOfProfile(newest.content, { local: isLocalAddress(selfOrigin()) }) : "", answered: found.respondedCount > 0 };
      } finally {
        pool.closeAll();
      }
    }

    // A listing, by its coordinate, from the relays its service names and the account's own. The page checks it.
    case "payListing": {
      requireUnlocked();
      requireSignInAddress();
      const p = payload as { coordinate?: unknown; relays?: unknown };
      const coordinate = cleanCoordinate(p.coordinate);
      if (!coordinate) throw new Error("That is not a listing.");
      const local = isLocalAddress(selfOrigin());
      const named = (Array.isArray(p.relays) ? p.relays : []).filter((url): url is string => typeof url === "string" && url.length <= 200 && (/^wss:\/\//u.test(url) || (local && /^ws:\/\/(localhost|127\.0\.0\.1)[:/]/u.test(url)))).slice(0, 6);
      const relayUrls = [...new Set([...named, ...session.relays, ...discoveryRelayUrls])].slice(0, 12);
      if (relayUrls.length === 0) return { event: null, answered: false };
      const pool = quick(relayUrls);
      try {
        const found = await pool.queryQuorum({ kinds: [30078], authors: [sellerOf(coordinate)], "#d": [coordinate.slice(71)], limit: 4 }, 5000);
        const newest = found.outcomes.flatMap((o) => o.events).filter((event) => event.kind === 30078 && event.pubkey === sellerOf(coordinate) && event.tags.some((tag) => tag[0] === "d" && tag[1] === coordinate.slice(71)) && verifyNostrEvent(event)).sort((a, b) => b.created_at - a.created_at)[0];
        return { event: newest ?? null, answered: found.respondedCount > 0 };
      } finally {
        pool.closeAll();
      }
    }

    // A buyer's permission note (NIP-98) for one request to a selling service BitLogin knows: this address, this
    // method, this body, once. Kind 27235 is signed here and nowhere else, and never for a site.
    case "unlockAuth": {
      const { signer } = requireUnlocked();
      requireSignInAddress();
      const p = payload as { url?: unknown; method?: unknown; payload?: unknown };
      let url: URL;
      try {
        url = new URL(String(p.url));
      } catch {
        throw new Error("That is not an address.");
      }
      const known = UNLOCK_SERVICES.some((service) => service.endpoint === url.origin) || (isLocalAddress(selfOrigin()) && isLocalAddress(url.origin));
      if (typeof p.url !== "string" || p.url.length > 1000 || url.toString() !== p.url || url.username || url.password || !known) throw new Error("That is not a service BitLogin buys from.");
      if (p.method !== "GET" && p.method !== "POST") throw new Error("That is not something a selling service is asked.");
      const body = typeof p.payload === "string" && /^[0-9a-f]{64}$/u.test(p.payload) ? p.payload : "";
      if (p.method === "POST" && !body) throw new Error("A permission note names what is sent with it.");
      const event = signer.signEvent({ kind: 27235, created_at: Math.floor(Date.now() / 1000), tags: [["u", p.url], ["method", p.method], ["bitunlock:nonce", crypto.randomUUID()], ...(body ? [["payload", body]] : [])], content: "" });
      const bytes = new TextEncoder().encode(JSON.stringify(event));
      let binary = "";
      for (const byte of bytes) binary += String.fromCharCode(byte);
      return { token: `Nostr ${btoa(binary)}` };
    }

    // ---- A world owner's lists (embedded/guests.ts). A full session at one of BitLogin's own sign-in addresses
    // only: the page asks the owner every time, and these build nothing a world wrote but the people. Kind 30078 stays
    // on the never list for every site's `sign` and `propose`.

    // The newest of this account's own lists for a world, as relays hold it: so a world can't hand over an old one.
    case "guestListFind": {
      const { signer } = requireUnlocked();
      requireSignInAddress();
      const p = payload as { subject?: unknown; scope?: unknown };
      if (!isListSubject(p.subject) || (p.scope !== "user-allow" && p.scope !== "user-deny")) throw new Error("That is not a world's list.");
      return standingList(signer.getPublicKey(), p.scope, p.subject);
    }

    // Sign this account's list for a world: built here from the world, which list, and who is on it. Nothing else. The
    // page says which list the change was made to (null: none). It is looked up again now: the question may have stood
    // open while another device changed it, and signing over that would undo it.
    case "guestListSign": {
      const { signer } = requireUnlocked();
      requireSignInAddress();
      const p = payload as { subject?: unknown; scope?: unknown; people?: unknown; replaces?: unknown };
      const base = p.replaces as { id?: unknown; created_at?: unknown } | null | undefined;
      if (base === undefined || (base !== null && (typeof base !== "object" || typeof base.id !== "string" || !Number.isSafeInteger(base.created_at)))) throw new Error("That doesn't say which list it changes.");
      if (!isListSubject(p.subject) || (p.scope !== "user-allow" && p.scope !== "user-deny")) throw new Error("That is not a list this account can keep.");
      const { event: newest } = await standingList(signer.getPublicKey(), p.scope, p.subject);
      if (session.signer !== signer) throw new Error("Another account is signed in now.");
      const dated = base ? (base.created_at as number) : 0;
      if (newest && newest.id !== base?.id && newest.created_at >= dated)
        throw Object.assign(new Error("This list was just changed on another device, so nothing was saved. Open it again to see the change."), { name: "ListChangedError" });
      const notBefore = base && dated <= Date.now() / 1000 + 600 ? dated : undefined;
      const template = ownerListTemplate({ scope: p.scope, subject: p.subject, people: Array.isArray(p.people) ? (p.people as string[]) : [], createdAt: Math.floor(Date.now() / 1000), ...(notBefore !== undefined ? { notBefore } : {}) });
      if (!template) throw new Error("That is not a list this account can keep.");
      return { event: signer.signEvent(template) };
    }
    // The receipts kept with the account: in this browser first, then on its relays, each sealed to its own key.
    case "paySettingsLoad":
    case "paySettingsSave":
    case "receiptsLoad":
    case "receiptsKeep": {
      const { signer } = requireUnlocked();
      requireSignInAddress();
      // Looked at before their relay list is: a sign-out waits for this, and with nothing to send it has no relay to ask.
      const unsentOnly = action === "paySettingsLoad" && (payload as { unsentOnly?: unknown }).unsentOnly === true;
      const settled = unsentOnly ? await nothingUnsent({ signer, store }) : null;
      if (settled) return settled;
      const me = signer.getPublicKey();
      const finderUrls = [...new Set([...discoveryRelayUrls, ...vaultRelayUrls])].slice(0, 8);
      let mine: string[] = session.relays;
      if (mine.length === 0 && finderUrls.length) {
        const finder = quick(finderUrls);
        try {
          mine = writeRelaysFrom((await finder.queryQuorum({ kinds: [RELAY_LIST_KIND], authors: [me], limit: 2 }, 4000)).outcomes.flatMap((o) => o.events), me);
          // Kept for this session, as loadProfile keeps it: the next read needn't look it up again.
          if (mine.length) session.relays = mine;
        } catch {
          mine = [];
        } finally {
          finder.closeAll();
        }
      }
      // The settings are written whole from what is read here, so they are read carefully: every relay that connects
      // within the limit is waited for. A receipt record is never changed once written (one record a receipt, the same
      // words each time), so sending it again can't overwrite anything newer: those may be read quickly.
      const relayUrlsHere = [...new Set([...mine, ...vaultRelayUrls])].slice(0, 16);
      const pool = action === "receiptsLoad" || action === "receiptsKeep" ? quick(relayUrlsHere) : storePool(relayUrlsHere);
      try {
        const deps = { signer, store, relays: pool };
        if (action === "paySettingsLoad") return await (unsentOnly ? sendUnsent(deps) : loadPaySettings(deps));
        if (action === "paySettingsSave") {
          if (await raisesLimit(deps, payload)) requireProof();
          return await savePaySettings(deps, payload);
        }
        return action === "receiptsLoad" ? await loadReceipts(deps) : await keepReceipts(deps, (payload as { receipts?: unknown }).receipts, (payload as { heard?: unknown }).heard);
      } finally {
        pool.closeAll();
      }
    }

    // The words of their newest profile note, to show what a proposed one would change. Read-only, and theirs.
    // A look signed once (docs/look-signed-once.md). Both for BitLogin's own page session only: a signer's session
    // (any world's frame) is refused these by the floor above, as it is not on SIGNER_ONLY_ACTIONS.
    case "lookCurrent": {
      const { signer } = requireUnlocked();
      if (session.signerOnly) throw new Error("refused");
      const me = signer.getPublicKey();
      const relayUrls = [...new Set([...session.relays, ...discoveryRelayUrls, ...vaultRelayUrls])].slice(0, 10);
      if (relayUrls.length === 0) return { event: null, answered: false };
      const pool = readPool(relayUrls);
      try {
        const found = await pool.queryQuorum({ kinds: [LOOK_KIND], authors: [me], "#d": [LOOK_D], limit: 2 }, 3500);
        const newest = found.outcomes.flatMap((o) => o.events).filter((event) => event.kind === LOOK_KIND && event.pubkey === me && verifyNostrEvent(event)).sort((a, b) => b.created_at - a.created_at)[0];
        return { event: newest ?? null, answered: found.respondedCount > 0 };
      } finally {
        pool.closeAll();
      }
    }
    case "lookSave": {
      const { signer } = requireUnlocked();
      if (session.signerOnly) throw new Error("refused");
      const p = (payload as { event?: { kind?: unknown; tags?: unknown; content?: unknown; created_at?: unknown } }).event;
      if (!p || !Array.isArray(p.tags) || typeof p.content !== "string" || typeof p.kind !== "number" || typeof p.created_at !== "number") throw new Error("refused");
      const unsigned = { kind: p.kind, tags: p.tags as string[][], content: p.content, created_at: Math.floor(p.created_at) };
      // The floor: exactly a look BitLogin builds, and dated near now (later than their newest is the page's to set).
      if (!isLookNote(unsigned)) throw new Error("refused");
      const before = signedBefore(p, unsigned, signer.getPublicKey());
      if (!before && !nearNow(unsigned)) throw new Error("refused");
      return publishOwn(before ?? signer.signEvent(unsigned), signer.getPublicKey());
    }
    // An item the person makes (the Forge): theirs, found by its name, so the page can say what a new one replaces.
    case "itemCurrent": {
      const { signer } = requireUnlocked();
      if (session.signerOnly) throw new Error("refused");
      const d = String((payload as { d?: unknown }).d ?? "");
      if (!/^[a-z0-9][a-z0-9-]{0,63}$/u.test(d)) throw new Error("refused");
      const me = signer.getPublicKey();
      const relayUrls = [...new Set([...session.relays, ...discoveryRelayUrls, ...vaultRelayUrls])].slice(0, 10);
      if (relayUrls.length === 0) return { event: null, answered: false };
      const pool = readPool(relayUrls);
      try {
        const found = await pool.queryQuorum({ kinds: [ITEM_NOTE_KIND], authors: [me], "#d": [d], limit: 2 }, 3500);
        const newest = found.outcomes.flatMap((o) => o.events).filter((event) => event.kind === ITEM_NOTE_KIND && event.pubkey === me && verifyNostrEvent(event) && event.tags.some((t) => t[0] === "d" && t[1] === d)).sort((a, b) => b.created_at - a.created_at)[0];
        return { event: newest ?? null, answered: found.respondedCount > 0 };
      } finally {
        pool.closeAll();
      }
    }
    case "itemSave": {
      const { signer } = requireUnlocked();
      if (session.signerOnly) throw new Error("refused");
      const p = (payload as { event?: { kind?: unknown; tags?: unknown; content?: unknown; created_at?: unknown } }).event;
      if (!p || !Array.isArray(p.tags) || p.content !== "" || p.kind !== ITEM_NOTE_KIND || typeof p.created_at !== "number") throw new Error("refused");
      const tags = p.tags as unknown[];
      // The floor: an item's tags, named, with every file saved (no stand-in left), and dated near now.
      if (!tags.every((t) => Array.isArray(t) && t.length > 0 && t.every((v) => typeof v === "string" && v.length <= 400))) throw new Error("refused");
      const typed = tags as string[][];
      const d = typed.find((t) => t[0] === "d")?.[1] ?? "";
      if (!/^[a-z0-9][a-z0-9-]{0,63}$/u.test(d) || typed.some((t) => t.some((v) => v.startsWith(UPLOAD_STANDIN)))) throw new Error("refused");
      const unsigned = { kind: ITEM_NOTE_KIND, tags: typed, content: "", created_at: Math.floor(p.created_at) };
      const before = signedBefore(p, unsigned, signer.getPublicKey());
      if (!before && !nearNow(unsigned)) throw new Error("refused");
      return publishOwn(before ?? signer.signEvent(unsigned), signer.getPublicKey());
    }

    case "publicProfileRead":
    case "publicProfileSave": {
      const { signer } = requireUnlocked();
      if (session.signerOnly || session.deviceGrant || !session.accountId || onOwnStorage || !isSignInAddress(selfOrigin()))
        throw Error("Open your full account at BitLogin.");
      const me = signer.getPublicKey();
      const base = [...new Set([...session.relays,...discoveryRelayUrls,...vaultRelayUrls])].slice(0,10);
      const discovery = readPool(base);
      let mine: string[];
      try {
        const lists = await discovery.queryQuorum({ kinds: [RELAY_LIST_KIND], authors: [me], limit: 2 });
        if (!lists.quorumMet || lists.respondedCount < 2) throw Error("Cannot check your relays.");
        mine = writeRelaysFrom(lists.outcomes.flatMap(o => o.events),me);
      } finally { discovery.closeAll(); }
      const pool = readPool([...new Set([...mine,...base])].slice(0,16));
      try {
        const found = await pool.queryQuorum({ kinds: [0], authors: [me], limit: 2 });
        if (!found.quorumMet || found.respondedCount < 2) throw Error("Cannot check your profile.");
        const current = found.outcomes.flatMap(o => o.events)
          .filter(e => e.kind === 0 && e.pubkey === me && verifyNostrEvent(e))
          .sort((a,b) => b.created_at-a.created_at || a.id.localeCompare(b.id))[0];
        // Another tab can replace or clear the shared account while these relays answer.
        // The worker's unlocked signer alone does not establish who is still signed in.
        const active = parsePublicSession(await store.get(PUBLIC_SESSION_KEY));
        if (active?.pubkey !== me || requireUnlocked().signer !== signer) throw Error("Account changed.");
        if (action === "publicProfileRead") return publicFields(me,current);
        const event = signer.signEvent(editedProfile(me,current,payload as ProfileDraft,Math.floor(Date.now()/1000)));
        const accepted = countAcknowledgements(await pool.publishAll(event,6000));
        const profile = accepted ? profileFromMetadata(event, me) : null;
        if (profile && session.signer === signer) {
          const kept = await loadKept(store).catch(() => null);
          const who = parsePublicSession(await store.get(PUBLIC_SESSION_KEY));
          if (session.signer !== signer || who?.pubkey !== me) throw Error("Account changed.");
          session.profile = profile;
          if (kept) await saveKept(store, describeKept(kept, me, profile));
        }
        return { accepted, ...(profile ? { profile } : {}) };
      } finally { pool.closeAll(); }
    }

    case "profileContent": {
      const { signer } = requireUnlocked();
      const me = signer.getPublicKey();
      const relayUrls = [...new Set([...session.relays, ...discoveryRelayUrls, ...vaultRelayUrls])].slice(0, 10);
      if (relayUrls.length === 0) return { content: null, answered: false };
      const pool = readPool(relayUrls);
      try {
        const found = await pool.queryQuorum({ kinds: [0], authors: [me], limit: 2 }, 3500);
        const newest = found.outcomes.flatMap((o) => o.events).filter((event) => event.kind === 0 && event.pubkey === me && verifyNostrEvent(event)).sort((a, b) => b.created_at - a.created_at)[0];
        return { content: newest ? newest.content : null, answered: found.respondedCount > 0 };
      } finally {
        pool.closeAll();
      }
    }

    // The mints people recommend (NIP-87): read from relays, counted one voice per account, the user's own follows
    // first. It reads public notes and the user's follow list, and writes nothing.
    case "ecashMints": {
      const { signer } = requireUnlocked();
      const me = signer.getPublicKey();
      const relayUrls = [...new Set([...discoveryRelayUrls, ...vaultRelayUrls])].slice(0, 8);
      if (relayUrls.length === 0) return { mints: [] };
      // Only shown, never written from: asked quickly, not waiting on the slowest relay.
      const pool = quick(relayUrls);
      try {
        const [recommended, lists] = await Promise.all([
          pool.queryQuorum({ kinds: [MINT_RECOMMENDATION_KIND], "#k": [CASHU_MINT_KIND], limit: 500 }, 5000),
          pool.queryQuorum({ kinds: [FOLLOWS_KIND], authors: [me], limit: 2 }, 4000)
        ]);
        const newest = lists.outcomes.flatMap((o) => o.events).filter((event) => event.pubkey === me && event.kind === FOLLOWS_KIND && verifyNostrEvent(event)).sort((a, b) => b.created_at - a.created_at)[0];
        const follows = new Set((newest?.tags ?? []).filter((tag) => tag[0] === "p" && typeof tag[1] === "string").map((tag) => tag[1]!));
        const byId = new Map(recommended.outcomes.flatMap((o) => o.events).filter((event) => verifyNostrEvent(event)).map((event) => [event.id, event]));
        return { mints: rankMints([...byId.values()], follows) };
      } finally {
        pool.closeAll();
      }
    }

    // The browser's own copies, asked of no relay and writing nothing: shown at once, marked as being checked, while
    // the careful read above runs behind them (docs/panel-speed-2026-11-23.md). A full session only, as the loads are.
    // ---- The wallet's seed (docs/ecash-seed-counter.md). A full session only: none of these is on the list a
    // handed-over session may ask, so no embedded signer, and so no site, can have an output made or a lane read.
    // The seed is made here from the account's key and never leaves: the page is handed the outputs alone.
    // The worker keeps the counters too (2026-11-25, the review's finding 3): an output's secret and blinding factor are
    // handed over only for counters it reserves itself, for one operation, under the lock every tab shares. Anything
    // else is a blinded message, or a finished proof for a signature the mint already made.
    case "ecashLaneGet":
    case "ecashDraw":
    case "ecashReserve":
    case "ecashForward":
    case "ecashTrialOutput":
    case "ecashRepin": {
      // Signed out here by clearing: no seed. The wallet adds as before, unseeded, and keeps what it adds (above).
      if ((!session.signer || leaving()) && keepOnly) throw clearedNoSeed();
      const { signer, everydayPrivateKey } = requireUnlocked();
      const deps = { signer, store, seed: () => ecashSeed(everydayPrivateKey), lock: workerLock() };
      // Whose seed is meant is said by the wallet: another account's is never used for it.
      sameAccount(signer, (payload as { of?: unknown } | null)?.of);
      const p = payload as { keysetId?: unknown; lane?: unknown; amounts?: unknown; next?: unknown; keyset?: unknown };
      // The owner's press (the fourth review's 2): the keys checked against the id, then pinned in place of the pin.
      if (action === "ecashRepin") return await repinKeyset(deps, p.keysetId, p.keyset);
      if (action === "ecashLaneGet") return { state: await seedLane(deps, p.keysetId), shared: await seedShared(deps, p.keysetId).catch(() => false) };
      if (action === "ecashDraw") return { state: await drawLane(deps, p.keysetId, p.lane) };
      if (action === "ecashReserve") return await reserveOutputs(deps, p.keysetId, p.amounts, p.keyset);
      if (action === "ecashForward") return { state: await forwardLane(deps, p.keysetId, p.next) };
      return { output: await trialOutput(deps, p.keysetId, p.keyset) };
    }
    // Blinded messages, and proofs for signatures the mint proved it made (DLEQ, checked here), and only where the
    // worker has the lock every tab shares (the review's second finding 1).
    case "ecashBlinded":
    case "ecashUnblind": {
      if ((!session.signer || leaving()) && keepOnly) throw clearedNoSeed();
      const { signer, everydayPrivateKey } = requireUnlocked();
      const deps = { signer, store, seed: () => ecashSeed(everydayPrivateKey), lock: workerLock() };
      sameAccount(signer, (payload as { of?: unknown } | null)?.of);
      const p = payload as { keysetId?: unknown; from?: unknown; count?: unknown; keyset?: unknown; found?: unknown };
      if (action === "ecashBlinded") return { blinded: await seedBlinded(deps, p.keysetId, p.from, p.count) };
      return { proofs: (await seedUnblind(deps, p.keysetId, p.keyset, p.found)).map((proof) => ({ id: proof.id, amount: Number(proof.amount), secret: proof.secret, C: proof.C })) };
    }

    // Whether what a mint is about to issue can be kept: asked by a claim before it asks the mint, so that after a
    // sign-out by clearing, past the grace, a paid invoice is left at the mint rather than made into proofs that
    // nothing would keep.
    case "ecashCanKeep": {
      const { of } = (payload ?? {}) as { of?: unknown };
      const may = mayKeep(session.signer && !leaving() ? session.signer.getPublicKey() : null, keepOnly ? keepOnly.signer.getPublicKey() : null, of);
      if (may === "here") return { keep: true };
      if (may === "cleared") return { keep: true, cleared: true };
      if (may === "other") return { keep: false, other: true };
      // Signed in again in this browser since, as the same account (the account box below, say): taken up here, so an
      // invoice paid meanwhile is claimed for the account it was made for, and for no other.
      if (!session.signer && clearedFrom && (of === undefined || of === clearedFrom) && parsePublicSession(await store.get(PUBLIC_SESSION_KEY).catch(() => undefined))?.pubkey === clearedFrom) {
        const taken = await restoreFromCache();
        if (taken.restored && taken.everydayPublicKey === clearedFrom) return { keep: true };
      }
      return { keep: false };
    }

    case "ecashPeek":
    case "drivePeek":
    case "receiptsPeek": {
      const { signer } = requireUnlocked();
      if (action === "receiptsPeek") requireSignInAddress();
      const deps = { signer, store };
      return action === "ecashPeek" ? await peekEcash(deps) : action === "drivePeek" ? await peekDrive(deps) : await peekReceipts(deps);
    }

    case "ecashFunding":
      return { funding: await ecashFunding({ signer: requireUnlocked().signer, store }, payload) };

    case "ecashBegun":
      return { begun: await ecashBegun({ signer: requireUnlocked().signer, store }, payload) };

    case "ecashLoad":
    case "ecashSetMints":
    case "ecashKeepTrial":
    case "ecashNoteLists":
    case "ecashRoll": {
      // Signed out here by clearing, with sats already in hand from a mint: those are kept, and only those.
      // Sats asked for by that account are its own, also where another has signed in here since.
      if (keepOnly && action === "ecashRoll" && forCleared(keepOnly.signer.getPublicKey(), session.signer && !leaving() ? session.signer.getPublicKey() : null, (payload as { of?: unknown } | null)?.of)) return keepAfterClearing(payload);
      const { signer } = requireUnlocked();
      const me = signer.getPublicKey();
      // Their own write relays, and BitLogin's: the same place a take-back is kept. The list is read again each time
      // (2026-11-24): one changed in another app since sign-in, to relays that take wallet records, is used at the
      // next opening, with no sign-out. Where the session already has a list, that read is waited for only briefly,
      // and finishes behind, for the next time.
      const finder = readPool([...new Set([...discoveryRelayUrls, ...vaultRelayUrls])].slice(0, 8));
      const fresh = finder
        .queryQuorum({ kinds: [RELAY_LIST_KIND], authors: [me], limit: 2 }, 4000)
        .then((found) => writeRelaysFrom(found.outcomes.flatMap((o) => o.events), me))
        .catch(() => [] as string[])
        .then((list) => {
          // Kept for this session, as loadProfile keeps it, unless the session changed meanwhile.
          if (list.length && session.signer === signer) session.relays = list;
          return list;
        })
        .finally(() => finder.closeAll());
      let mine: string[] = session.relays;
      if (mine.length === 0) mine = await fresh;
      else {
        const read = await Promise.race([fresh, new Promise<string[]>((done) => setTimeout(() => done([]), RELAY_LIST_WAIT_MS))]);
        if (read.length) mine = read;
      }
      const relayUrls = [...new Set([...mine, ...vaultRelayUrls])].slice(0, 16);
      const pool = storePool(relayUrls);
      try {
        const deps = { signer, store, relays: pool };
        if (action === "ecashLoad") return await loadEcash(deps);
        if (action === "ecashSetMints") return await setEcashMints({ ...deps, newKey: () => bytesToHex(generatePrivateKey()) }, (payload as { mints?: unknown }).mints);
        if (action === "ecashNoteLists") return await noteEcashLists(deps, (payload as { seen?: unknown }).seen);
        if (action === "ecashKeepTrial") return await keepEcashTrial(deps, (payload as { trial?: unknown }).trial);
        // The page is told once the new proofs are sealed here, for that call alone: "Added" is true from then on.
        // VR way: a line of history made in a world's frame names that world, as the browser named it; any other says
        // no site, whatever the page passed.
        const roll = payload as EcashRoll;
        if (roll.history) roll.history = { direction: roll.history.direction, amount: roll.history.amount, ...(session.signerOnly && session.vr && session.site && roll.history.direction === "out" ? { vr: session.site } : {}) };
        return await rollEcash(deps, roll, () => toPage({ notify: "ecash-sealed", id } satisfies WorkerNotification));
      } finally {
        pool.closeAll();
      }
    }

    case "vaultStatus": {
      if (!session.signer) return { enabled: false };
      if (session.connectionVaultRoot) {
        return { enabled: true, vaultPublicKey: requireVault().vaultPublicKey };
      }
      return { enabled: false, reason: session.vaultKnown ? "no-vault" : "stale-cache" };
    }

    case "vaultList": {
      const { connections, rollbackWarnings, unreadable, truncated, quorumMet } = await listLiveConnections();
      return { connections: connections.map(summarize), rollbackWarnings, unreadable, truncated, quorumMet };
    }

    case "vaultSaveNwc": {
      const p = payload as { uri: string; label: string; site?: unknown };
      const origin = walletSite(p.site);
      const vault = requireVault();
      const credential = parseNwcUri(p.uri);
      const label = p.label.trim().slice(0, 120) || "Wallet connection";
      const { record, event } = await vault.createConnection({
        connection_type: "nwc",
        tier: "connectable",
        label,
        credential: credential as unknown as { schema: string } & Record<string, unknown>,
        application_binding: { origin, app_pubkey: null }
      });
      const publish = await vault.publish({
        event,
        connectionId: record.connection_id,
        relayUrls: vaultRelayUrls,
        store
      });
      if (!publish.success) {
        // Nothing was stored anywhere durable -- say so instead of letting the
        // user believe a connection exists that no device can ever restore.
        throw new Error("The connection could not be saved to enough relays. Please try again.");
      }
      const decrypted = await vault.decryptEvent(event);
      return summarize(decrypted!);
    }

    case "vaultFindForOrigin": {
      const origin = walletSite((payload as { site?: unknown }).site);
      const { connections } = await listLiveConnections();
      const match = connections.find(
        (c) =>
          c.record.connection_type === "nwc" &&
          c.record.state === "active" &&
          c.record.application_binding.origin === origin
      );
      return { connection: match ? summarize(match) : null };
    }

    case "vaultRevealNwc": {
      const p = payload as { connectionId: string; site?: unknown };
      const forSite = walletSite(p.site);
      const { connection } = await findConnection(p.connectionId);
      if (connection.record.connection_type !== "nwc" || connection.record.state !== "active") {
        throw new Error("That connection is not an active wallet connection.");
      }
      // THE authorization check. Reveal mode concedes that the requesting
      // origin receives the credential IT was granted (connection-vault.md
      // §12.3) -- it concedes nothing about OTHER origins' grants. Without
      // this, any caller that can name a connection id (they appear in the
      // management UI's markup) could pull a wallet the user connected to a
      // different site entirely.
      const boundOrigin = connection.record.application_binding.origin;
      if (boundOrigin !== null && boundOrigin !== forSite) {
        throw new Error("That connection belongs to a different site.");
      }
      const credential = connection.record.credential as unknown as NwcCredential;
      validateNwcCredential(credential);
      return { uri: toNwcUri(credential) };
    }

    case "vaultSetBinding": {
      // Two transitions only, and the difference is the whole feature:
      // origin === null is UNBIND (the dashboard's "Revoke app access"), and
      // anything else binds to THIS origin -- never a caller-named one, or a
      // host could adopt a wallet the user bound to another site.
      //
      // The bare identifier `origin` sat here and silently resolved to the
      // WORKER GLOBAL self.origin, so revoke rebound the record to the
      // calling page instead of clearing it -- the exact adoption this guard
      // exists to prevent, wearing the label of the button that prevents it.
      // It typechecked because the DOM lib declares that global.
      const p = payload as { connectionId: string; origin: string | null };
      const { vault, connection } = await findConnection(p.connectionId);
      const nextOrigin = p.origin === null ? null : selfOrigin();
      const { record, event } = await vault.updateConnection(connection, {
        application_binding: { origin: nextOrigin, app_pubkey: null }
      });
      const publish = await vault.publish({
        event,
        connectionId: record.connection_id,
        relayUrls: vaultRelayUrls,
        store
      });
      if (!publish.success) throw new Error("The change could not reach enough relays. Please try again.");
      const decrypted = await vault.decryptEvent(event);
      return summarize(decrypted!);
    }

    case "vaultDelete": {
      const p = payload as { connectionId: string };
      const { vault, connection } = await findConnection(p.connectionId);
      const { record, event } = await vault.deleteConnection(connection);
      const publish = await vault.publish({
        event,
        connectionId: record.connection_id,
        relayUrls: vaultRelayUrls,
        store
      });
      if (!publish.success) throw new Error("The deletion could not reach enough relays. Please try again.");
      // §CV11 step 3: best-effort NIP-09 request for the replaced event id.
      try {
        const deletion = vault.buildDeletionRequest(connection.event.id);
        const pool = new RelayPool(vaultRelayUrls);
        await pool.publishAll(deletion);
        pool.closeAll();
      } catch {
        // The tombstone is the durable part; a failed NIP-09 broadcast is not.
      }
      return {};
    }

    case "vaultOfferCheck": {
      // READ-ONLY on purpose. This used to publish an origin rebinding to
      // relays -- a real, durable mutation of the user's account -- from a
      // plain host API call, before any consent screen existed. Deduping is
      // a question, not a write. If the caller wants the binding refreshed,
      // that happens through the consented save path.
      const p = payload as { uri: string };
      const origin = selfOrigin();
      const credential = parseNwcUri(p.uri);
      const { connections } = await listLiveConnections();
      const existing = connections.find(
        (c) =>
          c.record.connection_type === "nwc" &&
          sameNwcCredential(c.record.credential as unknown as NwcCredential, credential)
      );
      if (!existing) return { duplicate: false };
      // Only report it as already-saved when it is already THIS origin's.
      // A wallet stored under another origin is not this caller's to claim
      // silently; treating it as new sends the user through consent, which
      // is the only place a cross-origin binding may legitimately change.
      if (existing.record.application_binding.origin !== origin) return { duplicate: false };
      return { duplicate: true, connection: summarize(existing) };
    }

    default:
      throw new Error(`Unknown worker action: ${action}`);
  }
}

const KNOWN_ACTIONS = new Set<string>([
  "configure", "register", "wordsWaiting", "wordsSaved", "previewImportKey", "login", "recover", "previewPhraseRebuild",
  "rebuildFromPhrase", "completeRecovery",
  "changePassword", "publishProfileAndRelayLists", "getPublicKey", "signEvent", "signBacklog", "previewBacklogImport", "postBacklogImport", "previewBacklogBring", "postBacklogBring",
  "nip44Encrypt", "nip44Decrypt", "nip04Encrypt", "nip04Decrypt", "exportIdentity",
  "buildRecoveryExport", "repairReplicas", "checkReplicaHealth", "relaysChange", "relaysAdd", "publicRelays", "publicRelaysSave", "getSessionStatus", "restoreSession", "logout",
  "handoffBegin", "handoffExport", "allowedStands", "signedOutOf", "handoffAccept", "accountAccept", "pairBegin", "pairPoll", "pairCancel", "headsetBegin", "headsetPoll", "headsetCancel", "devicesOut", "vrOff", "vrNotice", "vrAllowMore", "vrAllowApp", "vrPayments", "signedInList", "messagesAuth", "pairFind", "pairQrShow", "pairQrPoll", "pairFound", "pairEnd", "pairAnswer", "pairOutcome", "headsetSend", "headsetTell", "guestSeal", "pairPick", "vrProposeCheck", "vrDelete",
  "signerKeep", "signerRestore", "guestStatus", "knownVisitor", "noAskSet", "noAskList", "noAskForget", "liftReady", "liftSeal", "liftOpen", "liftDone", "liftSessionReady", "liftSessionSeal", "liftSessionOpen", "moveReady", "moveSeal", "moveOpen", "signerCount", "signerForget", "signerHold", "signerHeld",
  "sealedInside", "appEncrypt", "appDecrypt", "appDecryptEvent", "loadProfile", "roomPass", "worldSave", "relayPublish", "worldFind", "worldOpen", "worldFollow", "worldBagAdd", "worldScore", "worldAchieve", "worldSeal", "worldUnwrap", "worldReach", "sessionsAuth", "sessionsSeal", "sessionsOpen", "sessionsRelayLoad", "sessionsRelaySave",
  "agentsSessions", "agentsComment", "agentsComments", "agentsAllowed", "siteYesList", "siteYesSet",
  "ownAllowed", "ownPut", "ownWorlds", "ownVersions", "ownGet", "ownName", "ownRemove",
  "proveSelf", "takeBack", "signOutAsk", "signOutTold", "signerCheck", "signerWatch", "widgetCheck", "carryReady", "carrySeal", "carryOpen", "windowGuestReady", "windowGuestOpen", "accountsList", "accountsSwitch", "accountsAdd", "accountsRemove",
  "lockStatus", "lockEnable", "lockSetDevice", "lockRemoveDevice", "lockDisable", "lockNow", "lockOpen",
  "ecashLoad", "ecashSetMints", "ecashRoll", "ecashMints", "publicProfileRead", "publicProfileSave", "profileContent", "lookCurrent", "lookSave", "itemCurrent", "itemSave", "ecashLaneGet", "ecashDraw", "ecashReserve", "ecashForward", "ecashBlinded", "ecashUnblind", "ecashTrialOutput", "ecashRepin", "ecashKeepTrial", "ecashNoteLists",
  "ecashPeek", "ecashBegun", "ecashFunding", "ecashCanKeep", "drivePeek", "receiptsPeek", "payProfile", "payListing", "unlockAuth", "guestListFind", "guestListSign", "receiptsLoad", "receiptsKeep", "paySettingsLoad", "paySettingsSave",
  "driveLoad", "driveSave", "blossomAuth", "bitrelayCall", "bitrelayMemory", "blossomServers", "blossomSetServers",
  "vaultStatus", "vaultList", "vaultSaveNwc", "vaultFindForOrigin", "vaultRevealNwc",
  "vaultSetBinding", "vaultDelete", "vaultOfferCheck",
  "nip46Connect", "nip46NostrconnectStart", "nip46NostrconnectAwait", "nip46SignEvent",
  "nip46Nip44Encrypt", "nip46Nip44Decrypt", "nip46Nip04Encrypt", "nip46Nip04Decrypt",
  "nip46Disconnect"
]);

fromPage((event: MessageEvent<WorkerRequest>) => {
  // Validate the envelope BEFORE destructuring. A malformed frame (or a
  // stray postMessage from anything else on the page) used to throw straight
  // out of this listener, which posts no response at all and leaves the
  // caller's promise pending forever.
  const frame = event.data as Partial<WorkerRequest> | null;
  if (!frame || typeof frame !== "object" || typeof frame.id !== "string") return;
  if (typeof frame.action !== "string" || !KNOWN_ACTIONS.has(frame.action)) {
    const response: WorkerResponse = {
      id: frame.id,
      ok: false,
      error: `Unknown worker action: ${String(frame.action)}`,
      errorName: "Error"
    };
    toPage(response);
    return;
  }
  const { id, action, payload } = event.data;
  // Outside the queue, or in its line (lanes.ts).
  const run = outsideQueue(action)
    ? (operation: () => Promise<unknown>) => operation()
    : (operation: () => Promise<unknown>) => requestQueue.run(laneFor(action), operation);
  run(() => handle(action, payload, id)).then(
    (result) => {
      const response: WorkerResponse = { id, ok: true, result };
      toPage(response);
    },
    (err: unknown) => {
      toPage(errorResponse(id, err));
    }
  );
});
