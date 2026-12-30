/** Request/response envelope for the main-thread <-> crypto-worker RPC channel. */
import type { FileAsk } from "../drive/fileDoor.js";
import type { OwnPut, OwnRoom, OwnSaved, OwnStep, OwnVersion, OwnWhy } from "../drive/ownFiles.js";
import type { OwnToday } from "../drive/ownPace.js";
import type { RelaySent } from "./worldSends.js";
import type { UnsavedWords } from "./sessionCache.js";
import type { NostrEvent, NostrTag } from "@bitlogin/core/nostr";
import type { RebroadcastResult, RecoveryExportFile, ReplicaHealthResult } from "@bitlogin/core/account";
import type { AppPermissions } from "../embedded/permissions.js";
import type { PairOffer } from "../embedded/pair.js";
import type { Profile } from "../embedded/profile.js";
import type { SessionsForWorld } from "../embedded/agents.js";
import type { CommentState, SendRefusal } from "./agentsLine.js";
import type { WorldMore } from "../embedded/follows.js";
import type { ReadMessage, WrittenMessage } from "../embedded/messages.js";
import type { OpenRefusal, SessionsMessage, SessionsRelaySetting } from "./sessionsRelay.js";

export interface WorkerRequest<TAction extends string = string, TPayload = unknown> {
  id: string;
  action: TAction;
  payload: TPayload;
}

export type WorkerResponse<TResult = unknown> =
  | { id: string; ok: true; result: TResult }
  | { id: string; ok: false; error: string; errorName?: string; errorCode?: string };

/**
 * A refusal as the worker posts it: its words, its name, and its code where it has one (2026-11-25, the review's
 * second finding 3: "no-lane" and "no-seed-here" tell the wallet to add as before, and were lost on the way).
 */
export function errorResponse(id: string, err: unknown): WorkerResponse {
  const error = err instanceof Error ? err : new Error(String(err));
  const code = (error as { code?: unknown }).code;
  return { id, ok: false, error: error.message, errorName: error.name, ...(typeof code === "string" && /^[a-z0-9-]{1,40}$/u.test(code) ? { errorCode: code } : {}) };
}

export interface ConfigurePayload {
  vaultRelayUrls?: string[];
  discoveryRelayUrls?: string[];
  /** Way 2's switch, for tests: taken only where BitLogin itself runs at a local address, never on a live one. */
  deviceKeys?: boolean;
  /** VR way's switch, for tests: taken only where BitLogin itself runs at a local address. */
  vrWay?: boolean;
  /** A test's, at a local address only: an account's copies are topped up by themselves on the relays the page names. */
  quietCopies?: boolean;
  /** One of BitLogin's own pages at a local address (ownPage.ts): not checked, and not put in the record of apps. Taken only at a local address. */
  ownPage?: boolean;
  /** For tests: how long sats in hand are still kept after a sign-out by clearing. Taken only at a local address. */
  keepOnlyMs?: number;
}

export interface RegisterPayload {
  loginName: string;
  password: string;
  /** When present, import this existing identity (nsec or 64-char hex) instead of generating one (§SF10). */
  importKey?: string;
  /**
   * Secure this family's guest account (docs/guest-accounts.md G6): the account is made from the guest's own phrase,
   * so its key is the guest's, and the family is then signed in as it, the guest forgotten.
   */
  fromGuest?: string;
  /**
   * Secure a headset's guest on this phone ("Create an account using Phone"): the account is made from the phrase the
   * headset sealed to this phone, which this browser kept sealed for the sign-up. Nothing of the phone's is touched.
   */
  fromPaired?: boolean;
  /** The login name and password come from a passkey: said again where the step with the 12 words is shown later. */
  passkey?: boolean;
}
export interface RegisterResult {
  recoveryPhrase: string;
  everydayPublicKey: string;
  recoveryPublicKey: string;
  accountId: string;
  imported: boolean;
  /** True when the recovery phrase alone can rebuild this identity (spec §11.6). */
  everydayKeyDerived: boolean;
  credentialEventId: string;
  recoveryEventId: string;
}

export interface PreviewImportKeyPayload {
  nsecOrHex: string;
}
export interface PreviewImportKeyResult {
  everydayPublicKey: string;
  npub: string;
}

export interface LoginPayload {
  loginName: string;
  password: string;
  /** See `LoginParams.acknowledgeRollback` in `@bitlogin/core/account` (§16.2 step 6). */
  acknowledgeRollback?: boolean;
}
export interface LoginResult {
  everydayPublicKey: string;
  accountId: string;
  generation: number;
  everydayKeyDerived: boolean;
  rollbackWarning?: string;
  relayDisagreementWarning?: string;
}

export interface RecoverPayload {
  phrase: string;
  /**
   * A previously downloaded recovery export file (§19.5), parsed on the main thread and
   * passed through as-is. Used as a fallback alongside the live relay read when every
   * configured relay is unreachable or has lost the capsule -- never a replacement for the
   * phrase, which the file never contains.
   */
  offlineExportFile?: RecoveryExportFile;
}
export interface RecoverResult {
  everydayPublicKey: string;
  accountId: string;
  generalRelays: string[];
  dmRelays: string[];
  chainWarning?: string;
  everydayKeyDerived: boolean;
}

/** Rebuild from phrase (spec §17.6). */
export interface PhraseRebuildPayload {
  phrase: string;
}
export interface PhraseRebuildPreviewResult {
  everydayPublicKey: string;
  npub: string;
  profileFound: boolean;
  relayListFound: boolean;
}

export interface CompleteRecoveryPayload {
  newLoginName: string;
  newPassword: string;
}
export interface CompleteRecoveryResult {
  locatorPublicKey: string;
  credentialEventId: string;
  refreshedRecoveryEventId: string;
}

export interface ChangePasswordPayload {
  loginName: string;
  oldPassword: string;
  newPassword: string;
  /** See `ChangePasswordParams.acknowledgeRollback` in `@bitlogin/core/account` (§16.2 step 6). */
  acknowledgeRollback?: boolean;
}
export interface ChangePasswordResult {
  newLocatorPublicKey: string;
  newGeneration: number;
  tombstoneAcknowledgedCount: number;
  deletionAcknowledgedCount: number;
}

export interface PublishProfilePayload {
  name?: string;
  about?: string;
  picture?: string;
  generalRelays: string[];
  dmRelays: string[];
}
export interface PublishProfileResult {
  profilePublished: boolean;
  relayListAcknowledgedCount: number;
  dmRelayListAcknowledgedCount: number;
  /** True when an existing kind:0 profile was already found for this identity, so BitLogin left it untouched (§28.1). */
  profileSkippedExisting: boolean;
  /** True when an existing NIP-65 relay list was already found and left untouched (§28.1). */
  relayListSkippedExisting: boolean;
  /** True when an existing NIP-17 DM relay list was already found and left untouched (§28.1). */
  dmRelayListSkippedExisting: boolean;
}

export interface SignEventPayload {
  kind: number;
  tags?: NostrTag[];
  content: string;
  created_at?: number;
}

export interface Nip44EncryptPayload {
  peerPublicKey: string;
  plaintext: string;
}
export interface Nip44DecryptPayload {
  peerPublicKey: string;
  payload: string;
}

export interface Nip04EncryptPayload {
  peerPublicKey: string;
  plaintext: string;
}
export interface Nip04DecryptPayload {
  peerPublicKey: string;
  payload: string;
}

export interface ExportIdentityResult {
  nsec: string;
  npub: string;
}

export type RepairReplicasResult = RebroadcastResult;

export interface SessionStatusResult {
  unlocked: boolean;
  everydayPublicKey?: string;
  /** True when the session arrived by a signer hand-off: it can sign and
   *  nothing else, and is never cached (docs/sign-in-window.md). */
  signerOnly?: boolean;
}

// ---- Signer hand-off (docs/sign-in-window.md) ----

export interface HandoffBeginResult {
  /** A throwaway public key, made in the receiving worker, for the hand-off to be sealed to. */
  recipientPublicKey: string;
}

export interface HandoffExportPayload {
  recipientPublicKey: string;
  /** What an application was approved for, as the window showed it (§SW9). The worker reads it again before sealing. */
  app?: { site: string; permissions: unknown };
  /** The site the hand-off is for. Sealed with the key, so the worker that opens it knows which site it serves. */
  site?: string;
  /** The user left "remember" ticked in the window. Without it nothing is kept. */
  remember?: boolean;
  /** The user allowed every site of this family (docs/site-family.md). The worker refuses one that does not hold `site`. */
  family?: string;
  /** What the user let this world do beyond a note and a reaction, by name. Never with `app` or `family`. */
  more?: string[];
  /**
   * When it was allowed, in seconds, where this hands over again what was allowed earlier: the date stays the earlier
   * one, so a take-back made since then ends it. Never later than now.
   */
  at?: number;
}

/** Whether what was allowed at `at` for the site, and its family where that is handed over too, is known to stand. */
export interface AllowedStandsPayload {
  site: string;
  family?: string;
  at: number;
}

// ---- Taking a site back (docs/take-back.md) ----

export interface LoadProfilePayload {
  /** False to fetch only the relay list, where the profile isn't wanted. */
  profile?: boolean;
}
export interface TakeBackPayload {
  /** The site to take back. */
  site?: string;
  /** Every site, on every device: "sign out of every site". */
  all?: boolean;
  /** One device a phone paired, by its id (docs/pair-a-headset.md): "Sign out this headset". */
  device?: string;
  /** With `site`: turn VR way off there, and leave the sign-in standing. */
  vr?: boolean;
}
/** Signing out of BitLogin here. `tell`: sites this storage doesn't reach, ended on every device by the account's note. */
export interface LogoutPayload {
  tell?: string[];
}
export interface TakeBackResult {
  /** Enough relays accepted the record for it to be found. False: nothing was taken back. */
  ok: boolean;
  accepted: number;
  of: number;
}
export interface SignerCheckResult {
  /** "ok": carry on. "ended": the site was taken back; the grant is gone. "stale": too long unchecked, and no
   *  relay answered: locked until one does. */
  state: "ok" | "ended" | "stale" | "vr-off";
}

export interface HandoffSealed {
  senderPublicKey: string;
  payload: string;
}

export interface HandoffAcceptResult {
  everydayPublicKey: string;
  /** What the hand-off says an application was approved for, as the worker read it. Absent for a plain one. */
  app?: { site: string; permissions: AppPermissions };
  /** The site the hand-off was sealed for, where it names one. */
  site?: string;
  /** The person's own signed profile, as the sending worker fetched and checked it. */
  profile?: Profile;
  /** Whether the hand-off may be kept for the site across page loads (§SW11). */
  remember?: boolean;
  /** The family of sites it is to be kept for, where the user allowed every site of one (docs/site-family.md). */
  family?: string;
  /** What this world was let do beyond a note and a reaction, by name. */
  more?: WorldMore[];
  /** Way 2: the key handed over is the headset's own; this is the account's grant for it, and whose account it is. */
  deviceGrant?: NostrEvent;
  identity?: string;
  /** VR way, chosen at the pairing. */
  vr?: true;
  /** It carried an application's set too, kept as a grant of its own by `signerKeep`. */
  beside?: true;
}

/** A world's session public key. Everything else in a room pass is the worker's own (§SW16). */
export interface RoomPassPayload {
  session: string;
}

/** What a world keeps for its visitor (NSWP-12). The world it is for is the worker's own: the site the session serves. */
export interface WorldSavePayload {
  slot: string;
  data: string;
}
export interface WorldFindPayload {
  slot: string;
}
export interface RelayPublishPayload {
  /** A record this session signed for its site, as the page handed it back. Checked whole by the worker. */
  event: unknown;
  /** Not handed over by this frame lately: taken only where it is this world's own save. */
  earlier?: boolean;
}

export interface WorldOpenPayload {
  event: unknown;
}
/** One person followed or unfollowed, for a world the user let do that (NSWP-14). */
export interface WorldFollowPayload {
  /** The visitor's newest follow list as the world found it, or null where it says they have none. */
  list: unknown;
  add?: string;
  remove?: string;
}
/** One thing a world offers, put in its visitor's bag (docs/bag-add.md). */
export interface WorldBagAddPayload {
  /** The item's coordinate. */
  item: string;
  /** The visitor's bag as the world found it, where it has one: weighed only as a newer one than relays gave. */
  bag?: unknown;
  /** Where the item's note may be found besides the usual relays: the relay hints of the world's own file, for that item. Asked for the note only, never for the bag. */
  hints?: string[];
}
export type WorldBagAddResult = { event: NostrEvent; had?: true } | { why: "full" | "unread" | "item" | "slow" };
/** Private messages, for a world the user let do that (NSWP-14). The writer is the worker's own: the key it holds. */
export interface WorldSealPayload {
  to: string;
  text: string;
}
export interface WorldSealResult {
  message: WrittenMessage;
  seals: [NostrEvent, NostrEvent];
}
export interface WorldUnwrapPayload {
  event: unknown;
}
/** Your sessions relay (docs/sessions-relay.md): for a world served from the relay's own address, and nothing else. */
export interface SessionsAuthPayload {
  relay: string;
  challenge: string;
}
export interface SessionsSealPayload {
  to: string;
  text: string;
  replyTo?: string;
}
export interface SessionsOpenPayload {
  event: unknown;
}
export interface WorldReachPayload {
  relays: string[];
}
/** A score on one of a world's boards (NSWP-15). The site it is marked with is the worker's own: the one the session serves. */
export interface WorldScorePayload {
  world: string;
  board: string;
  score: number;
  title?: string;
  format?: "time";
}
/** An achievement held in a world (NSWP-16). The site it is marked with is the worker's own. */
export interface WorldAchievePayload {
  world: string;
  achievement: string;
  title: string;
}
export interface WorldOpenResult {
  slot: string;
  data: string;
  at: number;
}

// ---- What an approved application may ask beyond signing (docs/sign-in-window.md §SW9.5) ----

export interface AppCryptPayload {
  peerPublicKey: string;
  /** Plaintext to encrypt, or ciphertext to decrypt. */
  text: string;
  scheme: "nip44" | "nip04";
}
export interface AppDecryptEventPayload {
  /** A whole signed event. Its signature is checked in the worker. */
  event: unknown;
}

// ---- What the embedded signer remembers for a site (docs/sign-in-window.md §SW11) ----

export interface SignerKeepPayload {
  /** The asking site's origin, as the browser reported it. */
  site: string;
  /** When it stops, in seconds. Never kept past the limit, whatever this says. */
  until: number;
  name?: string;
  /** The frame's page declared no set: a set the hand-off carries is kept for the application, and let go of here. */
  asWorld?: boolean;
}

export interface SignerSitePayload {
  site: string;
  /**
   * For signerCheck: a take-back record was just seen published, while the page was open (2026-12-04, the owner):
   * ask the relays afresh, past any shared round and however lately this grant was checked.
   */
  fresh?: boolean;
  /** For signerRestore: the family the site is in, by the embedded signer's Public Suffix List. Its grant is taken up where the site has none of its own. */
  family?: string;
  /** For signerForget: the person signed out by their own press, which is remembered here until a sign-in is kept again. */
  byPress?: boolean;
  /** For signerRestore: make the family's guest account where nobody is signed in here and none is kept (docs/guest-accounts.md). */
  guest?: boolean;
  /**
   * For signerRestore: the frame's page declared an application's set (`want` with permissions). Only then is an own
   * grant that carries a set taken up; otherwise the family's is (signerGrant.ts, `ownGrantFor`).
   * For signerForget: nothing.
   */
  asApplication?: boolean;
  /**
   * For signerRestore with `asApplication`: the set the page declared. Taken up with the visitor's account, with no
   * Allow, only for BitBlocks' own apps (embedded/family.ts `noAllowApp`, docs/no-allow.md NA9); ignored anywhere else.
   */
  permissions?: unknown;
  /**
   * For signerRestore: where nothing is kept for the site or its family, take up the account signed in to BitLogin
   * itself, on BitLogin's own storage (docs/no-allow.md, the owner 2026-12-16: signed in means signed in).
   */
  visitor?: boolean;
  /**
   * For signerRestore: the family's guest and nothing else (after a sign-out, docs/guest-accounts.md).
   * Where a grant still stands for the site or its family, nobody: an account wins over a guest, and isn't taken up.
   */
  onlyGuest?: boolean;
}

/** What is counted for a site, each apart: its notes and reactions, its room passes, and an application's own two. */
export type SignedWhat = "note" | "pass" | "public" | "sensitive";
export interface SignerCountPayload {
  site: string;
  what: SignedWhat;
}

export interface SignerRestoreResult {
  restored: boolean;
  /** Way 2: a headset's own key, kept with the account's grant for it, and whose account it is. */
  deviceGrant?: NostrEvent;
  identity?: string;
  /** VR way, kept with the grant. */
  vr?: true;
  everydayPublicKey?: string;
  until?: number;
  name?: string;
  profile?: Profile;
  /** Whether the take-back check is fresh, due behind the answer, or overdue and to be made before answering. */
  check?: "fresh" | "due" | "overdue";
  /** The family whose grant it was, where it was not the site's own. */
  family?: string;
  /** The family a site's own grant was made within (Allow in VR, docs/vr-way.md): its family's grant stays beside it. */
  memberOf?: string;
  permissions?: AppPermissions;
  /** What this world was let do beyond a note and a reaction, by name. */
  more?: WorldMore[];
  /** A guest account (docs/guest-accounts.md), not yet secured. */
  guest?: boolean;
  /** The account signed in to BitLogin itself, with nothing kept for this site (docs/no-allow.md). */
  visitor?: true;
  /** With `visitor`: their lock is on, so whether the next page finds it open isn't known. */
  lockOn?: true;
  /** The person said "Don't ask again in this world", as this account (docs/no-allow.md NA2). */
  noAsk?: true;
}

// ---- The optional lock (docs/sign-in-window.md §SW12) ----

export interface LockStatusResult {
  /** Whether the lock is turned on in this browser. */
  on: boolean;
  /** On, and not unlocked: a session is cached, sealed, and nothing can sign until it is opened. */
  locked: boolean;
  /** Whether the device's own unlock was added. */
  device: boolean;
  /** The passkey that is the device's unlock, to ask the browser for exactly that one. */
  credentialId?: string;
  triesLeft: number;
}
export interface LockPinPayload {
  pin: string;
}
export interface LockDevicePayload {
  /** base64url. */
  credentialId: string;
  /** The passkey's PRF output, base64url. */
  prfOutput: string;
}
export interface LockOpenPayload {
  pin?: string;
  /** The passkey's PRF output, base64url. Used where it is given; the PIN otherwise. */
  prfOutput?: string;
}
export interface LockOpenResult extends RestoreSessionResult {
  ok: boolean;
  /** Wrong tries left before the lock and the cached session are removed. */
  left: number;
  /** They were removed: sign in again the ordinary way. */
  removed: boolean;
}

/** One of the accounts kept signed in on this device (docs/account-switching.md). */
export interface KeptAccountInfo {
  pubkey: string;
  npub: string;
  name?: string;
  picture?: string;
  about?: string;
  at: number;
  /** The one signed in now. */
  active: boolean;
}

export interface AccountPayload {
  pubkey: string;
}

export interface RestoreSessionResult {
  restored: boolean;
  /** A session is cached but sealed under the lock: ask for the PIN or the device, then `lockOpen`. */
  locked?: boolean;
  everydayPublicKey?: string;
  accountId?: string;
  everydayKeyDerived?: boolean;
  /** Made in this browser, and its 12 words not said to be saved yet: that step comes before anything else. */
  wordsUnsaved?: true;
  /** Not restored because a cached session couldn't be read: the error's name, and nothing else (2026-12-03). */
  why?: string;
}

// ---- Connection Vault (connection-vault.md §12, phase D; reveal mode) ----

export interface VaultStatusResult {
  /** True when this session holds the vault root and can use connections. */
  enabled: boolean;
  /** Set when enabled=false: the account predates the vault ("no-vault") or
   *  the root simply wasn't in the restored cache and a fresh sign-in would
   *  load it ("stale-cache"). */
  reason?: "no-vault" | "stale-cache";
  vaultPublicKey?: string;
}

/** Everything the UI needs and nothing an app must not see: no secrets. */
export interface VaultConnectionSummary {
  connectionId: string;
  connectionType: string;
  label: string;
  state: string;
  origin: string | null;
  createdAt: number;
  updatedAt: number;
  /** NWC display metadata (non-secret). */
  walletPubkey?: string;
  relayCount?: number;
}

export interface VaultListResult {
  connections: VaultConnectionSummary[];
  rollbackWarnings: string[];
  /** Signed records that could not be decrypted or validated and were omitted. */
  unreadable: string[];
  /** True when at least one relay filled the fetch page, so records may be missing. */
  truncated: boolean;
  /** True when enough configured relays participated in the read. */
  quorumMet: boolean;
}

export interface VaultSaveNwcPayload {
  uri: string;
  label: string;
  /** The site it is for, where that is not this page: honoured only at one of BitLogin's sign-in addresses (§SW20). */
  site?: string;
}

/** No origin field: the worker derives its own (see selfOrigin). */
export type VaultFindForOriginPayload = { /** As in VaultSaveNwcPayload. */ site?: string };

export interface VaultRevealNwcPayload {
  connectionId: string;
  /** As in VaultSaveNwcPayload. */
  site?: string;
}
export interface VaultRevealNwcResult {
  uri: string;
}

export interface VaultSetBindingPayload {
  connectionId: string;
  origin: string | null;
}

export interface VaultDeletePayload {
  connectionId: string;
}

export interface VaultOfferCheckPayload {
  uri: string;
}
/** duplicate=true means the same wallet+secret is already stored; the worker
 *  has silently refreshed its origin binding, and no consent UI is needed —
 *  nothing new entered the vault. */
export interface VaultOfferCheckResult {
  duplicate: boolean;
  connection?: VaultConnectionSummary;
}

// ---- NIP-46 remote-signer session (docs/login-methods.md §LM5) ----
// Memory-only: the ephemeral client key and Nip46Client live in the worker
// (§LM5.4) and vanish with it. Nothing below touches account/vault state.

export interface Nip46ConnectPayload {
  /** A bunker:// URI pasted by the user. */
  uri: string;
}
export interface Nip46ConnectResult {
  userPubkey: string;
}
export interface Nip46NostrconnectStartPayload {
  appName?: string;
}
export interface Nip46NostrconnectStartResult {
  /** The nostrconnect:// URI to show as a QR / copyable string. */
  uri: string;
}
export interface Nip46NostrconnectAwaitResult {
  userPubkey: string;
}

/**
 * Unsolicited worker -> main-thread frame. Distinguished from WorkerResponse
 * by having `notify` and no `id`; used where a request/response pair cannot
 * carry the information -- the signer's interactive-approval URL arrives in
 * the middle of a still-pending connect call.
 */
/** Why nothing was done for a world's comment. "unread": what it needs couldn't be read now, which is never a no. */
export type AgentsRefusal = SendRefusal;

/** Why nothing was done with a site's own worlds. No word: a plain no. */
export interface OwnRefused {
  refused: OwnWhy | "not-allowed" | null;
  files?: string[];
  limit?: number;
  after?: number;
  room?: OwnRoom;
  said?: string;
}

export type WorkerNotification =
  /** How far the save asked for as `put` has got. Says nothing else. */
  | { notify: "own-step"; put: string; step: OwnStep }
  /** One request to a file server, for the signer frame to carry (drive/fileDoor.ts). Answered with FILE_CARRIED. */
  | { notify: "file-ask"; id: string; ask: FileAsk }
  /** What a world was told of the person's agents, or of a comment it sent, has changed. Says nothing else. */
  | { notify: "agents-changed" }
  | { notify: "nip46-auth-url"; url: string }
  /** Locked in another frame, through the lock-keeper (lockKeeper.ts): locked here too. */
  | { notify: "locked" }
  /**
   * The ecash of the call `id` is sealed in this browser, before any relay is asked: from here it can't be lost
   * (docs/panel-speed-2026-11-23.md). Says nothing else.
   */
  | { notify: "ecash-sealed"; id: string }
  /**
   * This browser's BitLogin data was cleared under the page, and the session this worker held was kept nowhere any
   * more: it is let go, and the page signs out here (2026-12-03). Says nothing else.
   */
  | { notify: "signed-out"; why: "storage-cleared" }
  /**
   * The grant this signer's session holds was taken back elsewhere, learned while its page was visible (2026-12-04):
   * the worker checked afresh and ended it. Says nothing else.
   */
  | { notify: "taken-back" };

// ---- An ecash wallet kept with the account (docs/ecash.md; worker/ecashStore.ts) ----
export type { EcashState, EcashRoll } from "./ecashStore.js";
import type { EcashState, EcashRoll } from "./ecashStore.js";
import type { BegunChange, EcashBegun } from "./ecashBegun.js";
import type { EcashFunding, FundingChange } from "./ecashFunding.js";
import type { BlindedAt, FoundAt, KeysetGiven, SeededOutput } from "./ecashSeed.js";
import type { LaneState } from "../ecash/seedLanes.js";
import type { RankedMint } from "../ecash/mints.js";
export type { RankedMint };

// ---- A person's files (docs/files.md; worker/driveStore.ts) ----
import type { PaidPart, TriedPart } from "../pay/paidPart.js";
import type { OpenOrder, PaySettings } from "./paySettings.js";
import type { RelayAdvice } from "./relayChoices.js";
export type { RelayAdvice };
export type { OpenOrder, PaySettings };
import type { HeardPurchase } from "../pay/closed.js";
import type { KeptReceipt, ReceiptsState } from "./receiptStore.js";
export type { KeptReceipt, ReceiptsState };
import type { DriveSave, DriveState, RankedServer } from "./driveStore.js";
export type { DriveSave, DriveState, RankedServer };

/** What BitLogin's own storage lacks, and so takes from a world's own store (SA6). */
export interface LiftWants {
  grant: boolean;
  familyGrant: boolean;
  guest: boolean;
}

/** Your relays (docs/relays.md): a look at an account's copies, with what is advised of each relay. */
export interface RelaysChosen {
  added: string[];
  stopped: string[];
}
export type RelaysLook = ReplicaHealthResult & RelaysChosen & { advice: Record<string, RelayAdvice> };
/** The public list of relays: as it is, and the short one, or null where there is none to offer. */
export interface PublicRelays {
  id: string;
  now: string[];
  short: string[] | null;
  /** How many on the short list the person or another app added: they stay. */
  yours: number;
}

export type WorkerActionMap = {
  configure: [ConfigurePayload, Record<string, never>];
  register: [RegisterPayload, RegisterResult];
  previewImportKey: [PreviewImportKeyPayload, PreviewImportKeyResult];
  login: [LoginPayload, LoginResult];
  recover: [RecoverPayload, RecoverResult];
  previewPhraseRebuild: [PhraseRebuildPayload, PhraseRebuildPreviewResult];
  rebuildFromPhrase: [PhraseRebuildPayload, RecoverResult];
  completeRecovery: [CompleteRecoveryPayload, CompleteRecoveryResult];
  changePassword: [ChangePasswordPayload, ChangePasswordResult];
  publishProfileAndRelayLists: [PublishProfilePayload, PublishProfileResult];
  getPublicKey: [Record<string, never>, { publicKey: string }];
  previewBacklogImport: [import("../embedded/backlog.js").ImportRequest, import("../embedded/backlog.js").Proposal[]];
  postBacklogImport: [import("../embedded/backlog.js").ImportRequest, import("../embedded/backlog.js").ImportResult[]];
  previewBacklogBring: [import("../embedded/backlog.js").BringRequest, import("./backlogBring.js").BringPreview];
  postBacklogBring: [import("../embedded/backlog.js").BringRequest, import("./backlogBring.js").BringBatch];
  signBacklog: [import("../embedded/backlog.js").BacklogRequest, NostrEvent[]];
  signEvent: [SignEventPayload, NostrEvent];
  nip44Encrypt: [Nip44EncryptPayload, { ciphertext: string }];
  nip44Decrypt: [Nip44DecryptPayload, { plaintext: string }];
  nip04Encrypt: [Nip04EncryptPayload, { ciphertext: string }];
  nip04Decrypt: [Nip04DecryptPayload, { plaintext: string }];
  exportIdentity: [Record<string, never>, ExportIdentityResult];
  buildRecoveryExport: [Record<string, never>, RecoveryExportFile];
  repairReplicas: [{ to?: string[] }, RepairReplicasResult];
  checkReplicaHealth: [Record<string, never>, RelaysLook];
  relaysChange: [{ stop?: string[]; use?: string[] }, RelaysChosen];
  relaysAdd: [{ url: string }, RelaysChosen];
  publicRelays: [Record<string, never>, PublicRelays];
  publicRelaysSave: [{ id: string }, PublicRelays];
  getSessionStatus: [Record<string, never>, SessionStatusResult];
  restoreSession: [Record<string, never>, RestoreSessionResult];
  /** The 12 words of the account signed in here, made in this browser and not said to be saved yet; or none. */
  wordsWaiting: [Record<string, never>, { words: UnsavedWords | null }];
  /** The person has them: they are kept here no longer. */
  wordsSaved: [Record<string, never>, Record<string, never>];
  handoffBegin: [Record<string, never>, HandoffBeginResult];
  handoffExport: [HandoffExportPayload, HandoffSealed];
  /** Asked of relays before a site is handed again what was allowed earlier. False where that couldn't be learned. */
  allowedStands: [AllowedStandsPayload, { stands: boolean }];
  handoffAccept: [HandoffSealed, HandoffAcceptResult];
  signerKeep: [SignerKeepPayload, { kept: boolean }];
  signerRestore: [SignerSitePayload, SignerRestoreResult];
  /** A headset signed in from a phone (docs/pair-a-headset.md): its side, in its signer frame. */
  pairBegin: [{ site: string; device: string }, { code: string; expires: number }];
  pairPoll: [Record<string, never>, { status: "waiting" | "found" | "paired" | "ended" | "expired"; number?: number; everydayPublicKey?: string; site?: string; profile?: Profile; remember?: boolean; family?: string }];
  pairCancel: [Record<string, never>, Record<string, never>];
  /** Way 1: BitLogin's own /headset/ page offers the code for the world's signer, and keeps the answer sealed for it. */
  headsetBegin: [{ site: string; device: string; to?: string; create?: boolean; wants?: unknown; /** The whole account: this page's own key, from handoffBegin (docs/phone-shows-the-code.md W2). */ account?: string; /** The text of the phone's QR, as the browser's scan gave it (Q2). */ scanned?: string; /** The world asks for a folder of its own. */ own?: boolean }, { code: string; expires: number }];
  headsetPoll: [Record<string, never>, { status: "waiting" | "found" | "picked" | "paired" | "ended" | "expired"; number?: number; failed?: boolean; sealed?: { senderPublicKey: string; payload: string }; account?: { senderPublicKey: string; payload: string }; phone?: string }];
  /** The whole account from a phone, opened by this page's own worker (W5). */
  accountAccept: [{ sealed: { senderPublicKey: string; payload: string } }, { session: "kept" | "beside" | "here" | "locked"; everydayPublicKey?: string; accountId?: string; everydayKeyDerived?: boolean }];
  headsetTell: [{ signedIn: boolean }, Record<string, never>];
  headsetSend: [{ sealed: { senderPublicKey: string; payload: string } }, Record<string, never>];
  guestSeal: [{ to: string }, { sealed: { senderPublicKey: string; payload: string } }];
  pairPick: [{ offer: string; number: number }, Record<string, never>];
  headsetCancel: [Record<string, never>, Record<string, never>];
  /** Way 2, on the phone: sign a headset's own key out, on the account's list of devices signed out (kind 37312). */
  devicesOut: [{ deviceKey: string }, { ok: boolean; accepted: number; of: number }];
  /** VR way turned off in the world itself: at once, and kept. */
  vrOff: [Record<string, never>, Record<string, never>];
  /** Allow in VR (docs/vr-way.md): this family site let do more, at the press on BitLogin's card. */
  vrAllowMore: [{ more: WorldMore[] }, { more: WorldMore[] }];
  /** Allow in VR for an application's own client (docs/vr-way.md): its set, at the press on BitLogin's card. */
  vrAllowApp: [{ permissions: AppPermissions }, { kept: boolean }];
  vrNotice: [{ paid: number } | { shown: string }, { sent: number }];
  /** Whether a profile or relay list a world proposes would be signed in VR. Throws, in words, where it wouldn't. */
  vrProposeCheck: [{ event: { kind: number; content: string; tags: string[][] } }, Record<string, never>];
  /** A deletion in VR: `dry` says what would be deleted, a line each, and signs nothing. */
  vrDelete: [{ ids: string[]; reason?: string; dry?: boolean }, { lines: string[]; event?: NostrEvent }];
  vrPayments: [Record<string, never>, { payments: { sats: number; site: string; at: number }[] }];
  /** The apps signed in to with the widget inside them (docs/take-back.md TB11.2): for BitLogin's own /sites/. */
  signedInList: [Record<string, never>, { apps: { site: string; at: number; takenBackAt?: number }[] }];
  /** And the phone's, at BitLogin's own /pair. */
  pairFind: [{ code: string }, { offers: PairOffer[] }];
  /** The phone shows the code (docs/phone-shows-the-code.md Q1), and what answered it (Q3). */
  pairQrShow: [Record<string, never>, { text: string; expires: number } | { unreachable: true }];
  pairQrPoll: [Record<string, never>, { status: "waiting" | "found" | "two" | "expired"; offers?: PairOffer[] }];
  pairFound: [{ offer: string }, { number: number }];
  pairEnd: [{ offer: string; failed?: boolean }, Record<string, never>];
  pairAnswer: [{ offer: string; number: number; family?: string; vr?: boolean }, { device: string; deviceKey?: string; account?: boolean }];
  pairOutcome: [Record<string, never>, { signedIn: boolean | null }];
  /** Whether a guest account is kept here for a family, by its public key alone (docs/guest-accounts.md G3). */
  guestStatus: [{ family: string }, { pubkey?: string }];
  /** Who is signed in to BitLogin, by public key and name, for a frame on BitLogin's own storage only (docs/storage-access.md SA8). */
  knownVisitor: [Record<string, never>, { pubkey?: string; name?: string; picture?: string }];
  /** "Don't ask again in this world" (docs/no-allow.md NA2): said by the person on BitLogin's page, kept by the world's signer. */
  noAskSet: [Record<string, never>, { kept: boolean }];
  /** The worlds that don't ask, for BitLogin's own /sites/ page. */
  noAskList: [Record<string, never>, { list: { site: string; pubkey: string; at: number }[] }];
  /** A world asks again. */
  noAskForget: [{ site: string; pubkey?: string }, Record<string, never>];
  /** Carrying a world's own store into BitLogin's own, once (docs/storage-access.md SA6). */
  liftReady: [{ site: string; family?: string }, LiftWants & { to: string | null }];
  liftSeal: [{ site: string; family?: string; to: string } & LiftWants, { sealed: { senderPublicKey: string; payload: string } | null }];
  liftOpen: [{ site: string; family?: string; sealed: { senderPublicKey: string; payload: string } }, { kept: string[]; guest: "kept" | "apart" | "same" | null }];
  liftDone: [{ site: string; family?: string; kept: string[]; guest: boolean }, { done: true }];
  /** The panel's own sign-in, carried at the press (SA6). */
  liftSessionReady: [Record<string, never>, { to: string | null; why?: "locked" }];
  liftSessionSeal: [{ to: string }, { sealed: { senderPublicKey: string; payload: string } | null }];
  liftSessionOpen: [{ sealed: { senderPublicKey: string; payload: string } }, { session: "kept" | "beside" | "locked" }];
  /** Bringing BitLogin's sign-ins to login.bitportal.network, once (docs/one-site-login.md). */
  moveReady: [Record<string, never>, { to: string | null }];
  moveSeal: [{ to: string; for: string }, { sealed: { senderPublicKey: string; payload: string } | null; locked?: true }];
  moveOpen: [{ sealed: { senderPublicKey: string; payload: string } }, { accounts: number; guest: boolean; grants: number; locked: boolean }];
  signerCount: [SignerCountPayload, { answer: "ok" | "slow" | "unsaved" }];
  signerForget: [SignerSitePayload, Record<string, never>];
  /** Whether the person signed out of the site or its family here by their own press, with no sign-in kept here since. */
  signedOutOf: [SignerSitePayload, { out: boolean }];
  /** Keep, and read back, the receipts BitLogin's page handed a site's signer. A signer-only session only. */
  signerHold: [{ site: string; receipts: NostrEvent[] }, Record<string, never>];
  signerHeld: [{ site: string }, { receipts: NostrEvent[] }];
  appEncrypt: [AppCryptPayload, { text: string }];
  appDecrypt: [AppCryptPayload, { text: string }];
  appDecryptEvent: [AppDecryptEventPayload, { text: string }];
  sealedInside: [{ kind: number; tags: string[][]; content: string }, { sealed: boolean }];
  loadProfile: [LoadProfilePayload, { profile?: Profile; relays?: string[] }];
  /** The words of the account's newest profile note, as relays hold them: to show what a new one would change (§SW20). Null where none was found. */
  publicProfileRead: [Record<string, never>, import("./profileEdit.js").ProfileDraft];
  publicProfileSave: [import("./profileEdit.js").ProfileDraft, { accepted: number; profile?: import("../embedded/profile.js").Profile }];
  profileContent: [Record<string, never>, { content: string | null; answered: boolean }];
  carryReady: [{ site: string }, { to: string }];
  /** BitLogin's own window: a one-time key for a world's frame to seal its guest to, and that guest opened here. */
  windowGuestReady: [Record<string, never>, { to: string }];
  windowGuestOpen: [{ sealed: { senderPublicKey: string; payload: string } }, { pubkey: string }];
  carrySeal: [{ site: string; to: string }, { sealed: { senderPublicKey: string; payload: string } }];
  carryOpen: [{ site: string; sealed: { senderPublicKey: string; payload: string } }, { pubkey: string }];
  /** The account's newest look note (kind 37301, `d` `default`), as relays hold it: to show what a new one would change. */
  lookCurrent: [Record<string, never>, { event: NostrEvent | null; answered: boolean }];
  /** A visible signer frame listens for a take-back made elsewhere (on), or stops (off): its own grant's relays only. */
  /** `widget`: for the widget inside an application (docs/take-back.md TB11), its own full session, not a grant. */
  signerWatch: [{ on: boolean; widget?: boolean }, Record<string, never>];
  /** The widget inside an application: whether its session was taken back (docs/take-back.md TB11). */
  widgetCheck: [{ fresh?: boolean }, SignerCheckResult];
  /**
   * A look (docs/look-signed-once.md), signed by BitLogin's own page session and published to the account's write
   * relays and BitLogin's: only a note that is exactly a look BitLogin builds. Never a signer's session.
   */
  lookSave: [{ event: { kind: number; tags: string[][]; content: string; created_at: number } }, { event: NostrEvent; accepted: number }];
  /** The person's own item with this name (kind 37303), the newest, where one is found: "This replaces your item …". */
  itemCurrent: [{ d: string }, { event: NostrEvent | null; answered: boolean }];
  /** An item BitLogin built, signed at the person's press on BitLogin's page and published to their relays. */
  itemSave: [{ event: { kind: number; tags: string[][]; content: string; created_at: number } }, { event: NostrEvent; accepted: number }];
  takeBack: [TakeBackPayload, TakeBackResult];
  proveSelf: [LoginPayload, Record<string, never>];
  /** Of the sites this page knows were allowed here: those a sign-out here doesn't reach. */
  signOutAsk: [{ sites: string[] }, { left: string[] }];
  /** After a sign-out with `tell`: whether enough relays took the note. */
  signOutTold: [Record<string, never>, TakeBackResult];
  signerCheck: [SignerSitePayload, SignerCheckResult];
  accountsList: [Record<string, never>, { accounts: KeptAccountInfo[] }];
  accountsSwitch: [AccountPayload, RestoreSessionResult];
  accountsAdd: [Record<string, never>, Record<string, never>];
  accountsRemove: [AccountPayload, Record<string, never>];
  lockStatus: [Record<string, never>, LockStatusResult];
  lockEnable: [LockPinPayload, LockStatusResult];
  lockSetDevice: [LockDevicePayload, LockStatusResult];
  lockRemoveDevice: [Record<string, never>, LockStatusResult];
  lockDisable: [Record<string, never>, LockStatusResult];
  lockNow: [Record<string, never>, LockStatusResult];
  lockOpen: [LockOpenPayload, LockOpenResult];
  roomPass: [RoomPassPayload, NostrEvent];
  worldSave: [WorldSavePayload, NostrEvent];
  worldFind: [WorldFindPayload, { d: string }];
  worldOpen: [WorldOpenPayload, WorldOpenResult];
  relayPublish: [RelayPublishPayload, RelaySent];
  worldFollow: [WorldFollowPayload, NostrEvent];
  worldBagAdd: [WorldBagAddPayload, WorldBagAddResult];
  worldScore: [WorldScorePayload, NostrEvent];
  worldAchieve: [WorldAchievePayload, NostrEvent];
  worldSeal: [WorldSealPayload, WorldSealResult];
  worldUnwrap: [WorldUnwrapPayload, { message: ReadMessage }];
  worldReach: [WorldReachPayload, NostrEvent];
  sessionsAuth: [SessionsAuthPayload, NostrEvent];
  /** Messages signing in to a relay that asked (docs/message-relay-sign-in.md). */
  messagesAuth: [SessionsAuthPayload, NostrEvent];
  sessionsSeal: [SessionsSealPayload, { message: SessionsMessage; seals: [NostrEvent, NostrEvent] }];
  sessionsOpen: [SessionsOpenPayload, { message: SessionsMessage } | { refused: OpenRefusal }];
  /** BitLogin's own account page only: the sessions relay set, or none. */
  /** A comment straight to the person's agents (embedded/agents.ts): for the one site this signer serves, at the yes kept with the account. */
  agentsSessions: [Record<string, never>, SessionsForWorld | { refused: AgentsRefusal }];
  agentsComment: [{ to: string; comment: unknown; points?: number; build?: unknown }, CommentState | { refused: AgentsRefusal }];
  agentsComments: [{ ids: string[] }, { comments: CommentState[] } | { refused: AgentsRefusal }];
  /** Whether that yes stands. `fresh`: relays are asked now. */
  agentsAllowed: [{ fresh?: boolean; /** To start new chats too. */ start?: boolean }, { allowed: boolean | null }];
  /** A site's own worlds in the person's files (docs/own-files.md): the same, for a yes of its own. */
  ownAllowed: [{ fresh?: boolean }, { allowed: boolean | null }];
  /** `put`: a name for this call, given back with each step. */
  ownPut: [OwnPut & { put: string }, OwnSaved | OwnRefused];
  ownWorlds: [Record<string, never>, { worlds: { key: string; name: string; versions: number; size: number; at: number }[] } | OwnRefused];
  ownVersions: [{ key: string }, { name: string; versions: OwnVersion[]; newest?: string; room?: OwnRoom; today?: OwnToday } | OwnRefused];
  ownGet: [{ file: string }, { name: string; type: string; bytes: Uint8Array } | OwnRefused];
  ownName: [{ file: string; name: string }, { done: true } | OwnRefused];
  ownRemove: [{ file: string }, { done: true } | OwnRefused];
  /** BitLogin's own page only: the sites that can hold that yes and what was said of each, and saying it. */
  siteYesList: [{ /** Only what this browser knows from before, with no relay asked. */ kept?: true }, { read: boolean; /** Whether the person has a computer for agents on their list; null where that couldn't be read. */ computers: boolean | null; sites: { site: string; on: boolean; at: number; /** Whether that yes covers starting new chats; only where the site can. */ starts?: boolean }[]; /** The same for a folder of its own in their files. */ files: { site: string; on: boolean; at: number }[] }];
  siteYesSet: [{ site: string; on: boolean; /** What for. Left out: comments to their agents. */ what?: "agents" | "files"; /** The person read that BitRelay goes on their empty list of file servers with this. */ bitrelay?: boolean; /** The number of the line the page showed: left out, the first. */ words?: number }, { ok: boolean; accepted: number; of: number; /** Not known: a relay gave no answer. */ unsure?: true; /** Why a folder wasn't allowed: they have no file server and weren't told of BitRelay, or their list couldn't be read. */ servers?: "none" | "unread" }];
  sessionsRelayLoad: [Record<string, never>, SessionsRelaySetting];
  sessionsRelaySave: [{ relay?: string; on?: boolean }, SessionsRelaySetting & { saved: boolean }];
  driveLoad: [Record<string, never>, DriveState];
  driveSave: [DriveSave, DriveState];
  /** A permission note for one file at one Blossom server (BUD-11), as the `Authorization` header carries it. */
  bitrelayCall: [{ path: string; body?: string }, { status: number; body: unknown; retryAfter: string | null; setup: "new" | "imported" }];
  bitrelayMemory: [{ memory?: { enrolled?: true; offered?: true; pending?: { policyVersion: string; after: number } } }, { enrolled?: true; offered?: true; pending?: { policyVersion: string; after: number } }];
  blossomAuth: [{ verb: "upload" | "delete" | "get"; server: string; sha256: string }, { token: string }];
  /** The account's own server list (BUD-03), and the servers people use, the user's follows first. */
  /** `ranked`: also the servers people use, for the screen where one is chosen. Without it, the account's own list alone. */
  /** `sure`, only where asked `surely`: they have servers, or it was read well enough to know they have none. */
  blossomServers: [{ ranked?: boolean; /** Read so that an empty list can be believed (`sureServerList`). */ surely?: boolean }, { mine: string[]; ranked: RankedServer[]; sure: boolean }];
  blossomSetServers: [{ servers: string[] }, { mine: string[] }];
  /** Whom a tip is for: the name and lightning address in that account's own signed profile. */
  payProfile: [{ pubkey: string }, { name: string; /** From their signed profile, where it names one. Shown as an image only. */ picture?: string; address: string; answered: boolean }];
  /** A listing, by coordinate, as relays hold it. Checked by the page that asked (pay/listing.ts). */
  payListing: [{ coordinate: string; relays: string[] }, { event: NostrEvent | null; answered: boolean }];
  /** A buyer's permission note (NIP-98) for one request to a selling service BitLogin knows. */
  unlockAuth: [{ url: string; method: "GET" | "POST"; payload?: string }, { token: string }];
  /** The person's own limit on a payment with no receipt, kept with the account. */
  /** `unsentOnly`: at a sign-in, only what this browser holds unsent for this account is sent; else nothing is asked. */
  paySettingsLoad: [{ unsentOnly?: true }, PaySettings];
  paySettingsSave: [{ limitSats: number } | { addOrder: Omit<OpenOrder, "at"> } | { removeOrder: string } | { paidPart: { order: string; part: PaidPart } } | { triedPart: { order: string; part: TriedPart } }, PaySettings];
  /** The newest of this account's own lists for a world on relays, and whether any relay answered. */
  guestListFind: [{ subject: string; scope: "user-allow" | "user-deny" }, { event: NostrEvent | null; answered: boolean }];
  /** Sign this account's list for a world, built in the worker from the world, the list's scope and the people. */
  guestListSign: [{ subject: string; scope: "user-allow" | "user-deny"; people: string[]; /** The list the change was made to; null where there was none. */ replaces: { id: string; created_at: number } | null }, { event: NostrEvent }];
  receiptsLoad: [Record<string, never>, ReceiptsState];
  receiptsKeep: [{ receipts: KeptReceipt[]; heard?: HeardPurchase[] }, ReceiptsState];
  ecashLoad: [Record<string, never>, EcashState];
  /** The browser's own copies, asking no relay and writing nothing: to show at once while the careful read runs. */
  ecashPeek: [Record<string, never>, EcashState];
  /** Whether what a mint is about to issue can be kept here now (a sign-out by clearing, past its grace: no). `of`: whose. `cleared`: within it, and only on relays. `other`: somebody else is signed in. */
  ecashCanKeep: [{ of?: string }, { keep: boolean; cleared?: true; other?: true }];
  drivePeek: [Record<string, never>, DriveState];
  receiptsPeek: [Record<string, never>, ReceiptsState];
  ecashSetMints: [{ mints: string[] }, EcashState];
  /**
   * The wallet's seed (docs/ecash-seed-counter.md, rule 7). The worker keeps the seed and the counters: an output's
   * secret is handed over only for counters it reserves itself, for one operation (the review's finding 3). `of`: whose
   * seed is meant; refused where another account is signed in.
   */
  ecashLaneGet: [{ of?: string; keysetId: string }, { state: LaneState | null; shared: boolean }];
  /** Take a lane the mint shows as empty, where this browser has none; the lane kept is returned. */
  ecashDraw: [{ of?: string; keysetId: string; lane: number }, { state: LaneState }];
  /** Outputs for one operation, at counters reserved from this browser's lane and written down first. */
  ecashReserve: [{ of?: string; keysetId: string; amounts: number[]; keyset: KeysetGiven }, { outputs: SeededOutput[]; from: number; next: number }];
  /** Move this browser's lane forward, never back. */
  ecashForward: [{ of?: string; keysetId: string; next: number }, { state: LaneState | null }];
  /** Blinded messages at any counters, for restore and the check before use: nothing that unblinds them. */
  ecashBlinded: [{ of?: string; keysetId: string; from: number; count: number }, { blinded: BlindedAt[] }];
  /** Finished proofs for what a mint signed at this seed's counters, unblinded here. */
  ecashUnblind: [{ of?: string; keysetId: string; keyset: KeysetGiven; found: FoundAt[] }, { proofs: { id: string; amount: number; secret: string; C: string }[] }];
  /** One output for a trial, at the next trial counter not yet handed out. */
  ecashTrialOutput: [{ of?: string; keysetId: string; keyset: KeysetGiven }, { output: SeededOutput }];
  ecashRepin: [{ of?: string; keysetId: string; keyset: KeysetGiven }, { hash: string; at: number }];
  /** Keep a mint keyset's trial with the wallet record (docs/ecash-seed-counter.md, rule 4). */
  /** The keysets its mints were seen to list, written down for a later restore. */
  ecashNoteLists: [{ seen: { mint: string; ids: string[] }[] }, EcashState];
  ecashKeepTrial: [{ trial: { mint: string; keysetId: string; outcome: "passed" | "failed" } }, EcashState];
  ecashRoll: [EcashRoll, EcashState];
  /** What a payment is about to ask a mint to make, written down first (ecashBegun.ts). */
  ecashBegun: [BegunChange, { begun: EcashBegun[] }];
  /** Invoices made to add sats, written down before they are shown (ecashFunding.ts). */
  ecashFunding: [FundingChange, { funding: EcashFunding[] }];
  /** The mints people recommend (NIP-87), the user's own follows first. */
  ecashMints: [Record<string, never>, { mints: RankedMint[] }];
  logout: [LogoutPayload, Record<string, never>];
  vaultStatus: [Record<string, never>, VaultStatusResult];
  vaultList: [Record<string, never>, VaultListResult];
  vaultSaveNwc: [VaultSaveNwcPayload, VaultConnectionSummary];
  vaultFindForOrigin: [VaultFindForOriginPayload, { connection: VaultConnectionSummary | null }];
  vaultRevealNwc: [VaultRevealNwcPayload, VaultRevealNwcResult];
  vaultSetBinding: [VaultSetBindingPayload, VaultConnectionSummary];
  vaultDelete: [VaultDeletePayload, Record<string, never>];
  vaultOfferCheck: [VaultOfferCheckPayload, VaultOfferCheckResult];
  nip46Connect: [Nip46ConnectPayload, Nip46ConnectResult];
  nip46NostrconnectStart: [Nip46NostrconnectStartPayload, Nip46NostrconnectStartResult];
  nip46NostrconnectAwait: [Record<string, never>, Nip46NostrconnectAwaitResult];
  nip46SignEvent: [SignEventPayload, NostrEvent];
  nip46Nip44Encrypt: [Nip44EncryptPayload, { ciphertext: string }];
  nip46Nip44Decrypt: [Nip44DecryptPayload, { plaintext: string }];
  nip46Nip04Encrypt: [Nip04EncryptPayload, { ciphertext: string }];
  nip46Nip04Decrypt: [Nip04DecryptPayload, { plaintext: string }];
  nip46Disconnect: [Record<string, never>, Record<string, never>];
};

export type WorkerAction = keyof WorkerActionMap;
