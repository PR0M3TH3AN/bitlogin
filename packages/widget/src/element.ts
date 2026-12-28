/** <bitlogin-auth> — the embeddable BitLogin login/create/recover widget (§3, §27). */
// The narrow entry (2026-12-08): checking a name and reading an export, with no key derivation behind them.
import {
  isValidLoginName,
  parseRecoveryExport,
  RecoveryExportParseError,
  type RecoveryExportFile
} from "@bitlogin/core/account/light";
import { encodeNpub } from "@bitlogin/core/nostr";
import { codeOnScreen, tellBrowser } from "./browserTold.js";
import { randomUniformInt } from "@bitlogin/core/crypto/random";
import { WorkerClient } from "./worker/workerClient.js";
import { afterPayments, paymentGoing } from "./paymentGate.js";
import { createElementRoutedProvider, type Nip07Provider } from "./provider.js";
import { readConfigFromElement } from "./config.js";
import { WIDGET_STYLES } from "./styles.js";
import { chooseWalletViaBitcoinConnect } from "./vault/bitcoinConnect.js";
import type { PublicRelays, RecoverResult, RelaysLook, RepairReplicasResult, VaultConnectionSummary } from "./worker/protocol.js";
import { buildVaultIntegrityWarnings } from "./vault/integrityWarnings.js";
import { buildKeyBackupText } from "./replicaHealth.js";
import { buildRecoveryPhraseText, phraseTyped, RECOVERY_FILE } from "./recoveryFile.js";
import { notKeptNow, relayGroups, relayName, relaysAnswer, sentWords, tidyUp, type RelayRow } from "./relaysPage.js";
import { detectForeignNip07Provider, Nip07Signer } from "./signers/nip07.js";
import { Nip46Signer } from "./signers/nip46.js";
import type { Signer, SignerCapabilities, SignerMethod } from "./signers/types.js";
import { generatedPassphrase, prefetchWhenIdle, qrSvgIfReady } from "./lazy.js";
import { setActiveSession, clearActiveSession } from "./globalSession.js";
import type { BitLoginEventMap } from "./events.js";
import { accountPasskeyPrf, deriveCredentialFromPrf, passkeyAvailable, passkeyStoresLine, passkeySupported } from "./passkey.js";
import { askPasskeyWindow, usePasskeyWindow } from "./passkeyWindowAsk.js";
import { base64urlToBytes } from "@bitlogin/core/crypto";
import { askLockDevice, createLockDevice } from "./lockDevice.js";
import type { KeptAccountInfo, LockOpenResult, LockStatusResult } from "./worker/protocol.js";
import type { UnsavedWords } from "./worker/sessionCache.js";
import type { Profile } from "./embedded/profile.js";
import { isOwnBitLoginPage } from "./ownPage.js";
import { readRestoreFile, readWordsFile, RESTORE_FILE_LIMITS } from "./restoreFile.js";
import { deviceLabel, headsetPairUrl, phoneAddress } from "./embedded/pair.js";
import { inHeadsetBrowser } from "./embedded/headset.js";
import { isSignInAddress, SIGN_IN_ADDRESSES } from "./embedded/permissions.js";
import { BitrelayEnroll, STORAGE_HAS, STORAGE_NO_ANSWER, STORAGE_WHO, storageWords, type EnrollView } from "./bitrelayEnroll.js";
import { type HeldPress, keepFocus, watchPresses } from "./heldPress.js";
import { MAKE_CODE_MS, readQrText, SCAN_NUDGE_MS, SCAN_WAIT_MS, showQrNumber, TookTooLong, within } from "./embedded/pairQr.js";

/** A passkey's failure, with which stores work where the browser keeps none of its own (passkeyStoresLine). */
const withStoresLine = (message: string): string => {
  const line = passkeyStoresLine(typeof navigator === "undefined" ? "" : navigator.userAgent);
  return line ? `${message} ${line}` : message;
};

/** The screens that show a password BitLogin made: each gets it from the lazily loaded wordlist (lazy.ts). */
type CredentialScreen = "create-credential" | "change-password" | "recover-new-credentials";

type Screen =
  | "welcome"
  | "extension-confirm"
  | "bunker-connect"
  | "bunker-confirm"
  | "passkey"
  | "passkey-create"
  | "import-key"
  | "restore-file"
  | "create-name"
  | "create-credential"
  | "confirm-phrase"
  | "verify-phrase"
  | "save-key"
  | "login"
  | "recover-phrase"
  | "recover-rebuild"
  | "relays-slow"
  | "recover-new-credentials"
  | "dashboard"
  | "accounts"
  | "sign-out-sites"
  | "signed-out"
  | "change-password"
  | "export"
  | "health"
  | "rollback-confirm"
  | "vault-consent"
  | "vault-import"
  | "vault-manage"
  | "vault-offer"
  | "unlock"
  | "lock-settings"
  | "phone";

/** A site as the sign-out names it: its address, or a family, and what it is called. */
export interface SignOutSite {
  site: string;
  name: string;
  /** Where to open it, to sign out there. */
  href: string;
}

interface ConfirmSlot {
  index: number;
  value: string;
}

const countWord = (n: number): string => ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"][n] ?? String(n);
/** "Forge and Satisfied", or the first three and how many more. */
const namesOf = (sites: readonly { name: string }[]): string => {
  const names = sites.map((site) => site.name);
  const said = names.length > 4 ? [...names.slice(0, 3), `${names.length - 3} others`] : names;
  return said.length < 2 ? (said[0] ?? "") : `${said.slice(0, -1).join(", ")} and ${said.at(-1)}`;
};

/** A press on "I can read them" counts only this long after the file was saved. */
const PHRASE_FILE_READ_MS = 1000;
/** How long the mark of a success covers a screen: 0.3 s, and 0.2 s in which it fades (styles.ts). Not faded where less motion is asked for. */
const SUCCESS_MS = 500;
const SUCCESS_STILL_MS = 300;

/** Line icons for the "More sign-in options" menu: stroke-based so they pick
 *  up the muted foreground in either theme, sized by .option-icon. */
const OPTION_ICONS = {
  extension: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/><path d="M6.5 6.7h.01"/><path d="M9.3 6.7h.01"/></svg>`,
  remote: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3"/><path d="M21 14v0.01"/><path d="M14 21h0.01"/><path d="M17.5 17.5L21 21"/></svg>`,
  importKey: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="12" r="3.5"/><path d="M11.5 12H21"/><path d="M18 12v3.2"/><path d="M14.8 12v2.2"/></svg>`,
  recover: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 5v5h5"/><path d="M4.2 14a8 8 0 1 0 1.9-8.3L2.5 10"/></svg>`,
  passkey: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.5c-3 0-5.5 2.4-5.5 5.4v2.3c0 3.4-.7 5.3-1.6 6.8"/><path d="M12 7.2a2.9 2.9 0 0 0-2.9 2.9v2.1c0 2.6-.5 4.6-1.3 6.3"/><path d="M12 10.5v2.2c0 2.7-.4 4.9-1.1 6.8"/><path d="M15 9.6c.3.7.4 1.5.4 2.4 0 2.9-.3 5.3-.9 7.3"/><path d="M17.5 8.9c.6 3.4.4 7.1-.4 10.2"/></svg>`
} as const;

const CHEVRON_DOWN = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>`;

const CHEVRON_LEFT = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>`;


/** Closes the browser's own scan, where it offers that (`window.nswp.cancelScan`, BitBrowser 19l); else nothing. */
function cancelBrowserScan(): void {
  const nswp = (window as { nswp?: { cancelScan?: unknown } }).nswp;
  if (typeof nswp?.cancelScan !== "function") return;
  try {
    (nswp.cancelScan as () => unknown).call(nswp);
  } catch {
    // The scan's own answer (null) or its timeout still ends the run here.
  }
}

export class BitLoginAuthElement extends HTMLElement {
  private root: ShadowRoot;
  private worker: WorkerClient;
  private vaultRelayUrls: string[] = [];
  private discoveryRelayUrls: string[] = [];
  private installedProvider: Nip07Provider | null = null;

  private screen: Screen = "welcome";
  private busy = false;
  /** Sign out was pressed, and the worker hasn't answered yet. */
  private signingOut = false;
  /**
   * The sites the page knows were allowed from this browser as this account, given by BitLogin's own pages. Signing out
   * ends what this storage keeps; what it can't reach is asked about first. Absent on any other page.
   */
  signOutSites: { list(pubkey: string): SignOutSite[]; told(sites: string[], pubkey: string): void } | null = null;
  /** The sites being asked about, or told, and since when the question is on screen. */
  private leftSites: SignOutSite[] = [];
  private leftSaidAt = 0;
  private leftTold: "waiting" | "told" | "not-told" = "waiting";
  /** The host waits for this before it lets the panel go: the person has read how it went. */
  private leftRead: (() => void) | null = null;
  /** Signing out waits for a payment under way in this browser, in any of BitLogin's pages (paymentGate.ts). */
  private finishingPayment = false;
  /** Another account was chosen while a payment is going: it is finished first. */
  private switchWaits = false;
  /** The page asked for the lock's screen before the kept sign-in was taken up. */
  private lockWanted = false;
  /** "Lock now" pressed during a payment: asked whether to wait for it, then waiting. */
  private lockAsks: "" | "asked" | "waiting" = "";
  private presses: HeldPress | null = null;
  private errorMessage: string | undefined;
  /**
   * The relays that may hold the account didn't all answer (RelaysSlowError, 2026-11-26): the words, the same press
   * again, and where a path has one, its other way as a second, plainly worded press. Never the automatic next screen.
   */
  private relaysSlow: { message: string; retry: () => Promise<void>; anyway?: { label: string; run: () => Promise<void> } } | null = null;
  /** Show the relays-slow screen for this error, where it is one. True where it was. */
  private slowRelays(err: unknown, retry: () => Promise<void>, anyway?: { label: string; run: () => Promise<void> }): boolean {
    if (!(err instanceof Error) || err.name !== "RelaysSlowError") return false;
    this.relaysSlow = { message: err.message, retry, ...(anyway ? { anyway } : {}) };
    this.busy = false;
    this.goto("relays-slow");
    return true;
  }
  /** Welcome-screen disclosure for non-primary sign-in paths; survives
   *  re-renders so an open menu doesn't snap shut on an error render. */
  private moreOptionsOpen = false;
  /**
   * "Sign in using phone" (NSWP docs/backlog/phone-sign-in-reliable.md; the owner, 2026-12-15): offered only where
   * BitLogin's own account page asks for it (`phone-sign-in`), at one of BitLogin's own addresses, as the phone's
   * /pair/ takes codes only from those. The same words as the kit's menu row, so it reads as one feature.
   */
  private get phoneHere(): boolean {
    return this.hasAttribute("phone-sign-in") && isSignInAddress(location.origin);
  }

  /** In a headset (a headset's browser, or one that says it can run VR), the phone is the first way offered. */
  private phoneFirst = typeof navigator !== "undefined" && inHeadsetBrowser(navigator.userAgent);
  /** The code this page shows for the phone, its QR's address, and the number the phone asks, once it asks. */
  private phoneOffer: { code: string; url: string; minutes: number; number?: number; /** Answering the phone's QR (Q3): no code shown, a four-digit number. */ scanned?: true } | null = null;
  /** The scan press is up (docs/phone-shows-the-code.md Q2), and nothing is under way. */
  private phoneScanReady = false;
  /** The browser's scan is open: said as a scan, never as making a code (2026-12-16). */
  private phoneScanning = false;
  /** Nothing read after SCAN_NUDGE_MS: the typed code is offered first. */
  private phoneScanSlow = false;
  private phoneSlowTimer: ReturnType<typeof setTimeout> | null = null;
  /** A scan that read nothing opens "Other ways", so the typed code is one press away, in view (2026-12-16). */
  private phoneOtherOpen = false;
  /** The person asked for the typed code instead of the scan, on this screen. */
  private phoneTyped = false;
  private phoneSaid = "";
  private phoneTimer: ReturnType<typeof setTimeout> | null = null;
  /** Each start of the phone's code: an older one's answer is never taken once another has begun. */
  private phoneRun = 0;
  /**
   * `start="sign-in"` (2026-12-10, BitLogin's window as a panel in a headset): open at the password form, its first
   * field focused, where nobody is signed in and no account is kept here; offer a passkey only where the platform says
   * one can be used (a Quest has no Google Play services). Without the attribute nothing changes.
   */
  private get startAtSignIn(): boolean {
    return this.getAttribute("start") === "sign-in";
  }
  /** Whether the platform says a passkey can be used here, once asked: null until then. Asked only with `start`. */
  private passkeyHere: boolean | null = null;

  private loginName = "";
  private generatedCredential = "";
  private savedCheckbox = false;
  private recoveryPhrase = "";
  private confirmSlots: ConfirmSlot[] = [];
  /** The phrase just made is a passkey account's: its file names the passkey, not a login name. */
  private phraseOfPasskey = false;
  /** When the phrase was last saved as a file, on this page's clock, or null. Whether it arrived, no page can know. */
  private phraseFileAt: number | null = null;
  /** The step is shown again: its page was closed before the words were saved. */
  private phraseAgain = false;
  /** Shown again to somebody who has just proved who they are, not merely opened a page. */
  private phraseProved = true;
  /** The step's last press was taken, and the worker hasn't answered yet. */
  private phraseDone = false;
  /** Locked, with an account behind it whose 12 words aren't saved: signing out would lose them, so it is asked twice. */
  private lockedWords = false;
  /** When signing out with words unsaved was asked, and what it loses said; null where it wasn't. The next press does it. */
  private leaveSaidAt: number | null = null;
  /** Lets go of the file's words, held for the browser to save. */
  private dropPhraseFile: (() => void) | null = null;

  // Import flow (§SF10). importKey holds the pasted nsec/hex only until registration completes.
  private importKey = "";
  /** The family whose guest account this sign-up secures (docs/guest-accounts.md G6), or "". */
  private guestFamily = "";
  /** The sign-up under way is for a headset's guest, from the phrase it sealed to this phone. */
  private pairedGuest = false;
  private importPreviewNpub = "";
  /** The user ticked that they read how an imported key is kept (on relays, encrypted) before going on. */
  private importAck = false;

  private recoverPhraseInput = "";
  private recoveredPreview: { generalRelaysCount: number; dmRelaysCount: number; chainWarning?: string } | null = null;
  private newCredentialAfterRecovery = "";

  // Optional recovery-export-file fallback (§19.5) for when live relays can't be reached.
  // Never a substitute for the phrase -- the file never contains it or any phrase-derived key.
  private offlineExportFile: RecoveryExportFile | null = null;
  private offlineExportFileNotice: string | undefined;

  private session: { publicKey: string; npub: string; accountId?: string; method: SignerMethod } | null = null;
  /**
   * The signed-in account's own signed profile (kind 0), as the worker fetched and checked it: so the signed-in
   * view can show a name and a picture, and one account is not mistaken for another. Kept with the key it is
   * for, and shown only for that key. Null until relays answer, and where there is none.
   */
  private profile: { pubkey: string; found: Profile | null } | null = null;
  private profileAsked = "";
  /** The accounts kept signed in on this device (docs/account-switching.md), as the worker lists them. */
  private accounts: KeptAccountInfo[] = [];
  /** An account that was chosen while the lock was locked: switched to once it is open. */
  private pendingSwitch = "";

  // ---- Alternative-method sessions (docs/login-methods.md §LM4, §LM5, §LM7) ----
  // `pending*` state holds a candidate between "the signer answered" and the user
  // confirming that npub is theirs; only `altSigner` routes the public API. Thin by
  // design: no capsule, no vault, no persistence -- a reload simply signs the user
  // out, and the signer is asked again next visit.
  private pendingExtensionSigner: Nip07Signer | null = null;
  private altSigner: Signer | null = null;
  private extensionPreviewNpub = "";
  private extensionPreviewPubkey = "";

  // NIP-46 connect flow (§LM5). The QR/copyable nostrconnect URI, the signer's
  // interactive-approval URL if one arrives mid-connect, and the confirmed-but-
  // not-yet-adopted user identity.
  private bunkerConnectUri = "";
  private bunkerAuthUrl = "";
  private pendingBunker: { userPubkey: string; npub: string } | null = null;

  // ---- Passkey rail (docs/passkey-login.md) ----
  // Zero registration, zero servers: a PRF-capable passkey deterministically
  // derives this site's login name + password (a frozen contract, see
  // passkey.ts), and the ordinary password flows do everything else.
  // `pendingPasskey` holds the derived credential between "the ceremony
  // succeeded" and the new user's fresh-vs-import choice. `passkeySession`
  // marks the standing for dashboard labeling. There is deliberately NO
  // deferred-phrase state: passkey registration runs the recovery ceremony
  // before granting the session (see runPasskeyRegistration).
  private pendingPasskey: { loginName: string; password: string } | null = null;
  private passkeySession = false;
  private sessionWarnings: string[] = [];
  private lastSignedEventJson = "";
  private exportedNsec = "";
  /**
   * When the person last proved who they are in this widget: a sign-in, or the lock opened. Not a session taken
   * up from what the browser kept, and not a switch between kept accounts. Where the page asks for it
   * (`fresh-secrets`: BitLogin's panel, sign-in-window.md §SW19.4), the private key is shown only within five
   * minutes of that, so someone who finds the panel open cannot simply read it off.
   */
  private provedAt = 0;
  private takingUpKept = false;
  private revealNeedsProof = false;
  private changePasswordNewCredential = "";
  /** The login name on the password form. Known only since a sign-in on this page: it isn't kept, so it can be typed. */
  private changePasswordName = "";
  /**
   * The screen whose new password couldn't be made: the wordlist didn't load (offline before the service worker had
   * it, or a fetch that failed). That screen says so and offers to try again; nothing already done is undone.
   */
  private credentialUnmade: CredentialScreen | null = null;

  // Imported keys only (spec §15.7): a generated identity is derived from the
  // recovery phrase, so the phrase alone rebuilds it. An imported key is not,
  // so its phrase only works while a relay or a recovery export still holds
  // the capsule. Registration of an imported key therefore shows the private
  // key and requires it to be acknowledged as saved before the session exists.
  private keySavedCheckbox = false;
  private registeredByImport = false;

  /** The BitLogin allowance on BitRelay (docs/bitrelay-enroll.md), for the account shown: only on BitLogin's own
   *  account page, top-level, for a BitLogin account. Never in a frame, a world, or a site's copy of this widget. */
  private bitrelay: BitrelayEnroll | null = null;
  private bitrelayFor(): BitrelayEnroll | null {
    const session = this.session;
    let topLevel = false;
    try {
      // A local copy (development, the e2e) never asks the real BitRelay: only where a test has put a stand-in for it.
      const local = !SIGN_IN_ADDRESSES.includes(location.origin);
      topLevel = window.top === window && isSignInAddress(location.origin) && (!local || (window as { bitloginBitrelayStandIn?: unknown }).bitloginBitrelayStandIn === true);
    } catch {
      topLevel = false;
    }
    if (!session || session.method !== "bitlogin" || !session.accountId || !topLevel) return (this.bitrelay = null);
    if (this.bitrelay?.pubkey !== session.publicKey) {
      this.bitrelay = new BitrelayEnroll(session.publicKey, {
        call: (p) => this.worker.bitrelayCall(p),
        memory: (set) => this.worker.bitrelayMemory(set ? { memory: set } : {}),
        now: () => Date.now(),
        changed: () => {
          this.renderBehind("dashboard");
        }
      });
      const enroll = this.bitrelay;
      queueMicrotask(() => void enroll.check());
    }
    return this.bitrelay;
  }

  /** The capsule's own record (spec §12.1) of whether the recovery phrase
   *  alone rebuilds this identity. False for imported, pre-v0.7 and unknown,
   *  which is the safe default: those are told to keep their private key. */
  private phraseRebuildsIdentity = false;

  // Rebuild from phrase (spec §17.6): the identity this phrase derives, shown
  // for the user to confirm when no relay holds the account any more.
  private rebuildPreview: { npub: string; profileFound: boolean; relayListFound: boolean } | null = null;
  private recoveredByRebuild = false;

  // Replica health panel (§24.4): null while a check is running or has failed.
  private replicaHealth: RelaysLook | null = null;
  /** What the page is doing, in words shown beside the spinner; null when nothing. */
  private replicaHealthBusy: string | null = null;
  /** The public list of relays, once asked for (docs/relays.md). */
  private publicRelayList: PublicRelays | null = null;
  private relayTyped = "";
  private replicaRepairNote = "";
  /** Each relay's reply to the last re-send, so a refusal can be shown in the
   *  relay's own words. Cleared whenever a fresh check starts. */
  private replicaRepairReplies: RepairReplicasResult["relays"] | null = null;
  /** How often in this visit a relay took a copy and didn't have it afterwards. */
  private relaysNotKept: Map<string, number> = new Map();
  private relaysNotKeptOf = "";

  // Brief animated brass-seal stamp (matching the widget's own brand mark) shown once over
  // the destination screen right after a real security-relevant success -- see flashSuccess().
  private pendingSuccessLabel: string | null = null;
  private successDismissTimer: ReturnType<typeof setTimeout> | null = null;

  // Rollback confirmation (§16.2 step 6). A RollbackDetectedError from either login or
  // password-change means this device has already seen a newer credential generation than the
  // one just read -- most likely a rotated-away password being replayed from a relay that never
  // processed its tombstone. Rather than a passive dashboard banner shown after the fact (which
  // let an old, "revoked" password fully unlock a session), this blocks BEFORE claiming the
  // signer or dispatching bitlogin-login, and requires an explicit second step to proceed.
  private pendingRollback:
    | { kind: "login"; loginName: string; password: string }
    | { kind: "change-password"; oldPassword: string; newPassword: string }
    | null = null;
  private rollbackMessage = "";

  // ---- Connection Vault request flow (vault-ux.md §2-§4, reveal mode) ----
  // stage "auth": waiting for the user to sign in first; the goto("dashboard")
  // hook resumes the request exactly once. stage "active": the vault screens
  // own navigation until finishVaultRequest() settles the promise.
  private vaultRequest: {
    appName: string;
    reason?: string;
    origin: string;
    /** The site the connection is for, where that is not this page: BitLogin's own panel, answering for a world. */
    site?: string;
    stage: "auth" | "active";
    resolve: (uri: string | null) => void;
  } | null = null;
  private vaultCandidate: VaultConnectionSummary | null = null;
  /** True when the account cannot store the connection (no vault root); the
   *  flow still hands the URI to the app, labeled as unsaved. */
  private vaultUnsaved = false;
  private vaultUnsavedReason: "no-vault" | "stale-cache" | undefined;
  private vaultConnections: VaultConnectionSummary[] | null = null;
  private vaultIntegrityWarnings: string[] = [];
  /** offerNwcConnection state: the app already holds this URI; the only
   *  question on screen is whether a copy enters the user's vault. */
  /** Claimed synchronously by offerNwcConnection before any await (see there). */
  private offerInFlight = false;
  private vaultOffer: {
    uri: string;
    appName: string;
    label: string;
    resolve: (outcome: "saved" | "declined") => void;
  } | null = null;

  constructor() {
    super();
    this.root = this.attachShadow({ mode: "open" });
    // A parsed CSSStyleSheet assigned via adoptedStyleSheets isn't subject to a page's
    // style-src CSP the way an inline <style> element (or repeatedly re-injecting one on
    // every render()) is -- a host with a strict `style-src 'self'` (no 'unsafe-inline')
    // silently drops an inline <style>'s rules entirely, which left every shadow-DOM
    // element unstyled (the brand SVG rendering at its raw intrinsic ~590x119 size instead
    // of the intended 20px-tall lockup was the visible symptom). Built once here rather
    // than in render(), since the stylesheet text itself never changes between renders.
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(WIDGET_STYLES);
    this.root.adoptedStyleSheets = [sheet];
    this.worker = new WorkerClient();
    // This browser's BitLogin data was cleared under the page (2026-12-03): signed out here, said in a plain line.
    this.worker.onSignedOut = () => {
      if (!this.session || this.altSigner) return;
      // An action under way (a rotation, say) finishes first, and its own screen is not drawn over this.
      if (this.busy) return void (this.clearedPending = true);
      this.applyCleared();
    };
    // Taken back from the person's BitLogin page while this page was open and visible (docs/take-back.md TB11).
    this.worker.onTakenBack = () => this.applyTakenBack("ended");
    // Locked in another world or tab (the lock-keeper): this panel shows the lock too.
    this.worker.onLocked = () => {
      if (!this.session || this.altSigner) return;
      void this.worker.lockStatus().then((lock) => {
        this.lock = lock;
        if (lock.locked) this.showLocked();
      }, () => undefined);
    };
    this.worker.onNotification = (notification) => {
      if (notification.notify === "nip46-auth-url") {
        // Arrives mid-connect, while nip46Connect is still pending (§LM5.1).
        this.bunkerAuthUrl = notification.url;
        this.render();
      }
    };
  }

  connectedCallback(): void {
    const config = readConfigFromElement(this);
    this.vaultRelayUrls = config.vaultRelayUrls ?? [];
    this.discoveryRelayUrls = config.discoveryRelayUrls ?? [];
    void this.worker
      .configure({ vaultRelayUrls: this.vaultRelayUrls, discoveryRelayUrls: this.discoveryRelayUrls, ...(isOwnBitLoginPage() ? { ownPage: true } : {}), ...(this.hasAttribute("data-quiet-copies") ? { quietCopies: true } : {}) })
      .then(() => this.tryRestoreSession());

    // A browser that can run VR is a headset's, for which way comes first: asked once, quietly (it needs no permission).
    if (this.phoneHere && !this.phoneFirst) {
      const xr = (navigator as Navigator & { xr?: { isSessionSupported?: (mode: string) => Promise<boolean> } }).xr;
      void xr?.isSessionSupported?.("immersive-vr").then(
        (vr) => {
          if (vr && !this.phoneFirst) {
            this.phoneFirst = true;
            this.renderBehind("welcome", "login");
          }
        },
        () => undefined
      );
    }
    this.presses?.stop();
    this.presses = watchPresses(this.root, window);
    this.root.addEventListener("click", (e) => this.onClick(e));
    this.root.addEventListener("submit", (e) => this.onSubmit(e));
    this.root.addEventListener("change", (e) => void this.onFileChange(e));
    this.root.addEventListener("input", (e) => this.keepGeneratedPassword(e));
    // With the lock on, a session left unused locks itself in the worker. This is how the screen finds out.
    this.lockWatch = setInterval(() => void this.noticeLocked(), 30_000);
    this.render();
    if (this.startAtSignIn) void this.askPasskeyHere();
    // The wordlist and the QR code, fetched while the browser is idle after this first paint (lazy.ts).
    prefetchWhenIdle();

    // Routed through this element, not bound to the worker directly, so the
    // provider follows the ACTIVE signer -- worker for BitLogin accounts,
    // worker-held NIP-46 client for remote-signer sessions (§LM3, §LM5).
    this.installedProvider = createElementRoutedProvider(this, () => this.vaultRelayUrls);
    if (!(window as unknown as { nostr?: unknown }).nostr) {
      // See claimSigner()'s doc comment: an extension can make this property
      // non-configurable, which makes even this guarded assignment throw.
      try {
        (window as unknown as { nostr: unknown }).nostr = this.installedProvider;
      } catch {
        // Not fatal -- this element's own API surface doesn't depend on window.nostr.
      }
    }
  }

  disconnectedCallback(): void {
    this.presses?.stop();
    this.presses = null;
    this.stopPhone();
    this.sayCode(false);
    if (this.lockWatch !== null) clearInterval(this.lockWatch);
    this.lockWatch = null;
    this.stopTakeBackChecks();
    if (this.successDismissTimer !== null) clearTimeout(this.successDismissTimer);
    this.successDismissTimer = null;
    // Put back on a page later, it isn't still covered, and takes presses.
    this.pendingSuccessLabel = null;
    // Captured before clearActiveSession() below wipes the signal.
    const hadActiveSession = Boolean(this.session || this.altSigner);
    clearActiveSession(this);
    this.releaseSigner();
    // Removing <bitlogin-auth> from the DOM tears down its crypto worker. That's
    // correct on a genuine teardown, but a host that re-renders its surrounding
    // markup (a framework diff, an htmx swap, an innerHTML assignment) can remove
    // and re-insert the element incidentally -- and then every later
    // signEvent/getPublicKey call rejects, which is baffling without the cause.
    // Say so loudly rather than letting the app hit silent rejections. The fix is
    // to mount the element into a container the host's re-renders never replace
    // (README "Integration gotcha").
    if (hadActiveSession) {
      console.error(
        "[BitLogin] <bitlogin-auth> was removed from the DOM while a session was active. " +
          "Its crypto worker is now torn down, so later signEvent/getPublicKey calls will reject. " +
          "If this was an incidental re-render, mount the element in a stable container your re-renders " +
          "don't replace; see the BitLogin README, \"Integration gotcha\"."
      );
    }
    this.worker.terminate(
      "BitLogin's <bitlogin-auth> element was removed from the DOM, tearing down its signer. " +
        "Re-mount the widget or reload the page to sign in again."
    );
  }

  // ---- Public API mirroring window.nostr, scoped to this element instance ----
  // Routed through the active signer: the worker for BitLogin-account sessions (as
  // always), the extension's provider for a NIP-07 session (§LM3). Hosts holding a
  // reference to this element get the right backend either way.
  async getPublicKey(): Promise<string> {
    if (this.altSigner) return this.altSigner.getPublicKey();
    return (await this.worker.getPublicKey()).publicKey;
  }
  async signEvent(event: { kind: number; tags?: string[][]; content: string; created_at?: number }) {
    if (this.altSigner) return this.altSigner.signEvent(event);
    return this.worker.signEvent(event);
  }
  /**
   * Element-scoped NIP-44 encryption, matching getPublicKey/signEvent above. A host page
   * embedding multiple signing methods (its own extension detection, another widget) should
   * prefer this over reaching through `window.nostr.nip44` -- window.nostr is a single global
   * slot that whichever provider signed in last currently owns, so a host holding a direct
   * reference to ITS OWN `<bitlogin-auth>` element can talk to it deterministically instead of
   * racing other providers for that slot.
   */
  async nip44Encrypt(peerPublicKey: string, plaintext: string): Promise<string> {
    if (this.altSigner) return this.altSigner.nip44Encrypt(peerPublicKey, plaintext);
    return (await this.worker.nip44Encrypt({ peerPublicKey, plaintext })).ciphertext;
  }
  async nip44Decrypt(peerPublicKey: string, payload: string): Promise<string> {
    if (this.altSigner) return this.altSigner.nip44Decrypt(peerPublicKey, payload);
    return (await this.worker.nip44Decrypt({ peerPublicKey, payload })).plaintext;
  }
  /**
   * Legacy relative to nip44Encrypt/nip44Decrypt above, but still what a real NIP-07
   * extension exposes as window.nostr.nip04 -- implemented for drop-in parity with sites
   * (or their older DM code paths) that still expect NIP-04 rather than NIP-44.
   */
  async nip04Encrypt(peerPublicKey: string, plaintext: string): Promise<string> {
    if (this.altSigner) return this.altSigner.nip04Encrypt(peerPublicKey, plaintext);
    return (await this.worker.nip04Encrypt({ peerPublicKey, plaintext })).ciphertext;
  }
  async nip04Decrypt(peerPublicKey: string, payload: string): Promise<string> {
    if (this.altSigner) return this.altSigner.nip04Decrypt(peerPublicKey, payload);
    return (await this.worker.nip04Decrypt({ peerPublicKey, payload })).plaintext;
  }
  /**
   * Secure this browser's guest account for a family (docs/guest-accounts.md G6): the ordinary sign-up, a login
   * name, a generated password and the recovery phrase, made from the guest's own phrase, so the account keeps the
   * key every world already knows. For BitLogin's own panel only: the worker refuses where no guest is kept.
   */
  /**
   * Secure a headset's guest on this phone ("Create an account using Phone"): the same sign-up, made from the phrase
   * the headset sealed to this phone, which the worker kept. For BitLogin's own /pair page only: the worker refuses
   * where no such phrase is waiting.
   */
  securePaired(): void {
    this.pairedGuest = true;
    this.guestFamily = "";
    this.importKey = "";
    this.errorMessage = "";
    this.goto("create-name");
  }
  secureGuest(family: string): void {
    this.pairedGuest = false;
    this.guestFamily = family;
    this.importKey = "";
    this.errorMessage = "";
    this.goto("create-name");
  }

  /** The screen where the lock is turned on, for a page that offers it: at once, or when the kept sign-in is taken up. */
  showLock(): void {
    this.lockNote = "";
    if (this.session && !this.altSigner) this.goto("lock-settings");
    else this.lockWanted = true;
  }

  private signingOutWords(): string {
    return this.finishingPayment ? "Finishing your payment, then signing you out." : "Signing out…";
  }

  async logout(): Promise<void> {
    if (this.altSigner) {
      // Thin sessions persist nothing (§LM7). A NIP-46 session additionally
      // holds a live client in the worker to close, and claimed window.nostr
      // (its backend is ours) -- releaseSigner is a safe no-op for NIP-07,
      // which never claimed the slot (§LM4).
      if (this.altSigner.method === "nip46") void this.worker.nip46Disconnect();
      this.altSigner = null;
      this.session = null;
      this.passkeySession = false;
      this.phraseRebuildsIdentity = false;
      clearActiveSession(this);
      this.releaseSigner();
      tellBrowser(null);
      this.dispatchEvent(new CustomEvent("bitlogin-logout"));
      this.goto("welcome");
      return;
    }
    // Said at once, and pressed once (2026-12-08): the worker signs out after what it is already doing, which could
    // take a while with nothing on screen to say so.
    if (this.signingOut) return;
    // Words not saved yet leave this browser with the sign-out: said first, and the step with them shown.
    // A second press signs out all the same, so nobody has to leave their words on a computer that isn't theirs. Not the
    // second of a double press.
    const atStep = Boolean(this.session && this.recoveryPhrase);
    if (atStep || (this.lockedWords && this.screen === "unlock")) {
      if (this.leaveSaidAt !== null && performance.now() - this.leaveSaidAt < PHRASE_FILE_READ_MS) return;
      if (this.leaveSaidAt === null) {
        if (atStep) this.goto("confirm-phrase");
        this.leaveSaidAt = performance.now();
        this.render();
        return this.inSight();
      }
    }
    if (await this.askAboutSites()) return;
    return this.signOutNow([]);
  }

  /** Whether sites are left that this sign-out can't reach: then they are named, and what to do is asked. */
  private async askAboutSites(): Promise<boolean> {
    const me = this.session?.publicKey ?? "";
    const known = me ? (this.signOutSites?.list(me) ?? []) : [];
    if (known.length === 0) return false;
    this.signingOut = true;
    this.render();
    // Unread, all of them are named: better one too many than one unsaid.
    const left = await this.worker.signOutAsk(known.map((site) => site.site)).then((r) => r.left, () => known.map((site) => site.site));
    this.signingOut = false;
    // Signed out, or somebody else, meanwhile: nothing is left to ask.
    if (this.session?.publicKey !== me) return true;
    this.leftSites = known.filter((site) => left.includes(site.site));
    if (this.leftSites.length === 0) return false;
    this.goto("sign-out-sites");
    this.inSight();
    this.leftSaidAt = performance.now();
    return true;
  }

  /** The answer to the sites that are left. Not the second of a double press on "Sign out". */
  private async signOutAnswered(also: boolean): Promise<void> {
    if (this.screen !== "sign-out-sites" || this.signingOut || performance.now() - this.leftSaidAt < PHRASE_FILE_READ_MS) return;
    return this.signOutNow(also ? this.leftSites.map((site) => site.site) : []);
  }

  private async signOutNow(tell: string[]): Promise<void> {
    if (this.signingOut) return;
    const me = this.session?.publicKey ?? "";
    this.signingOut = true;
    this.render();
    try {
      await afterPayments(() => this.worker.logout(tell), {
        waiting: () => {
          this.finishingPayment = true;
          this.render();
        },
        save: () => this.worker.paySettingsLoad()
      });
    } catch (err) {
      // Said, with the button back: the press isn't left looking stuck.
      this.signingOut = false;
      this.finishingPayment = false;
      return this.fail(err);
    }
    this.signingOut = false;
    this.finishingPayment = false;
    this.session = null;
    this.forgetWords();
    this.exportedNsec = "";
    this.passkeySession = false;
    this.phraseRebuildsIdentity = false;
    clearActiveSession(this);
    this.releaseSigner();
    tellBrowser(null);
    if (tell.length === 0) {
      this.dispatchEvent(new CustomEvent("bitlogin-logout"));
      this.goto("welcome");
      this.inSight();
      void this.refreshAccounts();
      return;
    }
    // Signed out here already. The others hear it from relays, which nobody waited for.
    const read = new Promise<void>((done) => (this.leftRead = done));
    this.leftTold = "waiting";
    const sent = this.worker.signOutTold().then((r) => r.ok, () => false);
    this.dispatchEvent(new CustomEvent("bitlogin-logout", { detail: { read, sent } }));
    this.goto("signed-out");
    this.inSight();
    void this.refreshAccounts();
    const told = await sent;
    if (told) this.signOutSites?.told(tell, me);
    this.leftTold = told ? "told" : "not-told";
    if (this.screen !== "signed-out") return;
    this.render();
    this.inSight();
  }

  /** Read: on to the first screen, and the host may let the panel go. */
  private signedOutRead(): void {
    if (this.leftTold === "waiting") return;
    this.leftSites = [];
    this.goto("welcome");
    this.leftRead?.();
    this.leftRead = null;
  }

  /** The accounts kept on this device, read again from the worker; the view is drawn again where it shows them. */
  private async refreshAccounts(): Promise<void> {
    const before = JSON.stringify(this.accounts);
    try {
      this.accounts = (await this.worker.accountsList()).accounts;
    } catch {
      this.accounts = [];
    }
    // Drawn again only if the list changed: this runs just after the page opens, when a press is likeliest.
    if (JSON.stringify(this.accounts) === before) return;
    this.renderBehind("welcome", "accounts", "dashboard");
  }

  /** The account in hand is no longer the one signed in here: the host is told, and nothing of it is left. */
  private endSession(how?: { cleared: true }): void {
    this.stopTakeBackChecks();
    const had = Boolean(this.session);
    this.session = null;
    this.forgetWords();
    this.passkeySession = false;
    this.phraseRebuildsIdentity = false;
    this.loginName = "";
    this.sessionWarnings = [];
    this.lastSignedEventJson = "";
    clearActiveSession(this);
    this.releaseSigner();
    // Signed out by clearing: the host is told so, as `cleared`, since sats in hand may still be kept for a moment.
    if (had) tellBrowser(null);
    if (had) this.dispatchEvent(new CustomEvent("bitlogin-logout", how ? { detail: how } : undefined));
  }

  /**
   * Switch to another account kept on this device (docs/account-switching.md): no password, no relay. A host
   * hears bitlogin-logout for the one and bitlogin-login for the other. With the lock locked, it is opened first.
   */
  async switchAccount(pubkey: string): Promise<void> {
    if (!pubkey || this.altSigner || pubkey === this.session?.publicKey) return this.goto(this.session ? "dashboard" : "welcome");
    if (this.switchWaits) return;
    this.errorMessage = undefined;
    let result;
    try {
      result = await this.switchAfterPayments(() => this.worker.accountsSwitch(pubkey));
    } catch {
      this.errorMessage = "That account could not be opened here.";
      return this.render();
    }
    if (result.locked) {
      this.pendingSwitch = pubkey;
      this.lock = await this.worker.lockStatus().catch(() => null);
      return this.showLocked();
    }
    this.pendingSwitch = "";
    if (!result.restored || !result.everydayPublicKey) {
      // What was kept for it could not be read, and is gone. The account itself is untouched.
      this.endSession();
      this.goto("welcome");
      this.errorMessage = "That account is no longer kept on this device. Sign in to it the ordinary way.";
      return this.refreshAccounts();
    }
    this.endSession();
    await this.takeRestored(result);
    void this.refreshAccounts();
  }

  /** As a sign-out does (paymentGate.ts): a payment in any of BitLogin's pages is finished first, and that is said. */
  private async switchAfterPayments<T>(change: () => Promise<T>): Promise<T> {
    try {
      return await afterPayments(change, {
        waiting: () => {
          this.switchWaits = true;
          this.render();
        },
        save: () => this.worker.paySettingsLoad()
      });
    } finally {
      this.switchWaits = false;
    }
  }

  private renderSwitchWaits(): string {
    return this.switchWaits ? `<p role="status"><span class="spinner"></span>Finishing your payment, then switching you.</p>` : "";
  }

  /** Make room to sign in as another account. Everyone kept here stays kept. */
  private async addAccount(): Promise<void> {
    if (this.switchWaits) return;
    await this.switchAfterPayments(() => this.worker.accountsAdd());
    this.endSession();
    this.goto("welcome");
    void this.refreshAccounts();
  }

  /** A picture, or the first letter of a name where there is none or it can't be fetched. */
  private renderAvatar(name: string, picture?: string): string {
    const letter = (name || "?").trim().slice(0, 1).toUpperCase();
    return picture ? `<img data-avatar="${escapeHtml(letter)}" src="${escapeHtml(picture)}" alt="" referrerpolicy="no-referrer" />` : escapeHtml(letter);
  }

  /** The accounts kept here, as rows to press. `others` leaves out the one signed in. */
  private renderAccountRows(others: boolean): string {
    return this.accounts
      .filter((account) => !(others && account.active))
      .map((account) => {
        const short = `${account.npub.slice(0, 12)}…${account.npub.slice(-6)}`;
        const row = `
          <span class="who-pic" aria-hidden="true">${this.renderAvatar(account.name ?? "", account.picture)}</span>
          <span class="who-text">
            <span class="who-name">${escapeHtml(account.name || "An account with no name")}</span>
            <span class="pubkey">${escapeHtml(short)}</span>
          </span>`;
        return account.active
          ? `<div class="account-row current" data-account="${escapeHtml(account.pubkey)}">${row}<span class="small">Signed in</span></div>`
          : `<div class="account-line">
               <button class="account-row" type="button" data-action="account-switch" data-pubkey="${escapeHtml(account.pubkey)}" data-account="${escapeHtml(account.pubkey)}" ${this.switchWaits ? "disabled" : ""}>${row}</button>
               ${others ? "" : `<button class="link" type="button" data-action="account-remove" data-pubkey="${escapeHtml(account.pubkey)}">Remove from this device</button>`}
             </div>`;
      })
      .join("");
  }

  /**
   * Connection Vault request API (connection-vault.md §12, vault-ux.md §2-§4).
   *
   * Asks the user to share an NWC wallet connection with THIS page's origin
   * and resolves the raw `nostr+walletconnect://` URI, or null if the user
   * declines or dismisses. REVEAL MODE, stated plainly: the caller receives
   * the full bearer credential and everything its wallet-side budget allows —
   * an embedded same-origin widget cannot broker (§CV12.3), so it does not
   * pretend to. The consent copy tells the user the same thing.
   *
   * If nobody is signed in, the widget shows its sign-in flow first and
   * resumes the request after. If the account already has a connection bound
   * to this origin, the user sees a one-tap approval; otherwise a guided
   * import (Bitcoin Connect chooser, or paste).
   */
  async requestNwcConnection(options: { appName?: string; reason?: string; /** The site the connection is for, where that is not this page. Refused by the worker anywhere but BitLogin's own sign-in addresses (sign-in-window.md §SW20). */ forSite?: string } = {}): Promise<string | null> {
    if (this.vaultRequest) throw new Error("A wallet connection request is already in progress.");
    // Extension sessions are signer-only (§LM7): no vault, and prompting a password
    // sign-in over an active session would be worse than an honest decline.
    if (this.altSigner) return null;
    const origin = options.forSite ?? window.location.origin;
    const appName = options.appName?.trim() || window.location.hostname || "This app";
    return new Promise<string | null>((resolve) => {
      this.vaultRequest = { appName, reason: options.reason, origin, ...(options.forSite ? { site: options.forSite } : {}), stage: "auth", resolve };
      // Symmetric with bitlogin-offer-pending. Without it, a host following
      // the recommended hidden-mount pattern navigated a HIDDEN element to a
      // consent screen nobody could see, and the promise never settled.
      this.dispatchEvent(new CustomEvent("bitlogin-request-pending"));
      void (async () => {
        try {
          const status = await this.worker.getSessionStatus();
          if (!status.unlocked) {
            // Sign-in first; the goto("dashboard") hook resumes the request.
            this.goto("login");
            return;
          }
          await this.continueVaultRequest();
        } catch (err) {
          this.fail(err);
        }
      })();
    });
  }

  /**
   * Offer-to-save (the inverse of requestNwcConnection): the app OBTAINED an
   * NWC URI by its own means — its own wallet chooser, its own paste box —
   * and offers the user a portable copy. Consent-gated in this widget's own
   * UI, never silent: the write goes to the user's account (encrypted events
   * under their vault identity), and nothing enters or leaves the vault
   * without the user seeing it happen in BitLogin's chrome.
   *
   * Resolves "saved", "declined", "already-saved" (same wallet + secret
   * exists; its origin binding was refreshed, no UI shown), or "unavailable"
   * (no session or no vault root — the offer is quietly impossible, and an
   * app should treat that as a no-op rather than an error).
   */
  async offerNwcConnection(
    uri: string,
    options: { appName?: string; label?: string } = {}
  ): Promise<"saved" | "declined" | "already-saved" | "unavailable"> {
    // The slot is claimed SYNCHRONOUSLY. The guard used to sit above three
    // awaits, so two concurrent calls both passed it and the second
    // overwrote the first's resolve -- dropping a promise that never settled.
    if (this.vaultOffer || this.vaultRequest || this.offerInFlight) return "unavailable";
    this.offerInFlight = true;
    try {
      return await this.runOfferNwcConnection(uri, options);
    } finally {
      this.offerInFlight = false;
    }
  }

  private async runOfferNwcConnection(
    uri: string,
    options: { appName?: string; label?: string }
  ): Promise<"saved" | "declined" | "already-saved" | "unavailable"> {
    const status = await this.worker.getSessionStatus().catch(() => ({ unlocked: false }));
    if (!status.unlocked) return "unavailable";
    const vaultStatus = await this.worker.vaultStatus();
    if (!vaultStatus.enabled) return "unavailable";
    const check = await this.worker.vaultOfferCheck({ uri });
    if (check.duplicate) return "already-saved";

    const appName = options.appName?.trim() || window.location.hostname || "This app";
    return new Promise((resolve) => {
      this.vaultOffer = {
        uri,
        appName,
        label: options.label?.trim() || `${appName} wallet`,
        resolve
      };
      // Hosts that keep this element hidden until needed (the recommended
      // permanent-mount pattern) listen for this to reveal it: the silent
      // outcomes above never fire it, so nothing flashes for a duplicate.
      this.dispatchEvent(new CustomEvent("bitlogin-offer-pending"));
      this.goto("vault-offer");
    });
  }

  private finishVaultOffer(outcome: "saved" | "declined"): void {
    const offer = this.vaultOffer;
    if (!offer) return;
    this.vaultOffer = null;
    offer.resolve(outcome);
    this.goto(this.session ? "dashboard" : "welcome");
  }

  private async acceptVaultOffer(): Promise<void> {
    const offer = this.vaultOffer;
    if (!offer) return;
    this.setBusy(true);
    try {
      const label = this.field("vaultOfferLabel").trim() || offer.label;
      await this.worker.vaultSaveNwc({ uri: offer.uri, label });
      this.setBusy(false);
      this.finishVaultOffer("saved");
      this.flashSuccess(this.screen, "Wallet saved");
      this.dispatchEvent(
        new CustomEvent("bitlogin-connection-granted", { detail: { origin: window.location.origin } })
      );
    } catch (err) {
      this.setBusy(false);
      this.fail(err);
    }
  }

  /** Settles the pending request exactly once and returns to a neutral screen. */
  private finishVaultRequest(uri: string | null): void {
    const request = this.vaultRequest;
    if (!request) return;
    this.vaultRequest = null;
    this.vaultCandidate = null;
    this.vaultUnsaved = false;
    this.vaultUnsavedReason = undefined;
    request.resolve(uri);
    if (uri !== null) {
      this.dispatchEvent(
        new CustomEvent("bitlogin-connection-granted", { detail: { origin: request.origin } })
      );
    }
    this.goto(this.session ? "dashboard" : "welcome");
  }

  private async continueVaultRequest(): Promise<void> {
    const request = this.vaultRequest;
    if (!request) return;
    request.stage = "active";
    const status = await this.worker.vaultStatus();
    if (!status.enabled) {
      this.vaultUnsaved = true;
      this.vaultUnsavedReason = status.reason;
      this.goto("vault-import");
      return;
    }
    this.vaultUnsaved = false;
    const found = await this.worker.vaultFindForOrigin(request.site ? { site: request.site } : {});
    if (found.connection) {
      this.vaultCandidate = found.connection;
      this.goto("vault-consent");
    } else {
      this.goto("vault-import");
    }
  }

  private async approveVaultCandidate(): Promise<void> {
    const candidate = this.vaultCandidate;
    if (!candidate || !this.vaultRequest) return;
    this.setBusy(true);
    try {
      const site = this.vaultRequest.site;
      const { uri } = await this.worker.vaultRevealNwc({ connectionId: candidate.connectionId, ...(site ? { site } : {}) });
      this.setBusy(false);
      this.finishVaultRequest(uri);
      this.flashSuccess(this.screen, "Wallet shared");
    } catch (err) {
      this.setBusy(false);
      this.fail(err);
    }
  }

  private async runVaultBcChooser(): Promise<void> {
    const request = this.vaultRequest;
    if (!request) return;
    this.setBusy(true);
    try {
      const uri = await chooseWalletViaBitcoinConnect(request.appName);
      if (uri === null) {
        this.setBusy(false);
        return; // modal dismissed — stay on the import screen
      }
      await this.saveAndShareVaultUri(uri, this.field("vaultLabel"));
    } catch (err) {
      this.setBusy(false);
      this.fail(err);
    }
  }

  private async handleVaultImportSubmit(): Promise<void> {
    const uri = this.field("vaultUri").trim();
    if (!uri) return;
    this.setBusy(true);
    try {
      await this.saveAndShareVaultUri(uri, this.field("vaultLabel"));
    } catch (err) {
      this.setBusy(false);
      this.fail(err);
    }
  }

  private async saveAndShareVaultUri(uri: string, labelDraft: string): Promise<void> {
    const request = this.vaultRequest;
    if (!request) return;
    if (this.vaultUnsaved) {
      // No vault root in this session: hand the URI to the app, honestly unsaved.
      this.setBusy(false);
      this.finishVaultRequest(uri);
      return;
    }
    const label = labelDraft.trim() || `${request.appName} wallet`;
    await this.worker.vaultSaveNwc({ uri, label, ...(request.site ? { site: request.site } : {}) });
    this.setBusy(false);
    this.finishVaultRequest(uri);
    this.flashSuccess(this.screen, "Wallet connected");
  }

  private async loadVaultManage(): Promise<void> {
    this.vaultConnections = null;
    this.vaultIntegrityWarnings = [];
    this.goto("vault-manage");
    try {
      const listed = await this.worker.vaultList();
      this.vaultConnections = listed.connections;
      this.vaultIntegrityWarnings = buildVaultIntegrityWarnings(listed);
    } catch (err) {
      this.errorMessage = err instanceof Error ? err.message : String(err);
      this.vaultConnections = [];
    }
    this.render();
  }

  private async vaultUnbind(connectionId: string): Promise<void> {
    this.setBusy(true);
    try {
      await this.worker.vaultSetBinding({ connectionId, origin: null });
      this.busy = false;
      await this.loadVaultManage();
    } catch (err) {
      this.setBusy(false);
      this.fail(err);
    }
  }

  private async vaultDeleteConnection(connectionId: string): Promise<void> {
    this.setBusy(true);
    try {
      await this.worker.vaultDelete({ connectionId });
      this.busy = false;
      await this.loadVaultManage();
    } catch (err) {
      this.setBusy(false);
      this.fail(err);
    }
  }

  /**
   * (Re)installs this element's own provider as window.nostr, taking over from whatever is
   * currently there (an extension, a different BitLogin instance, or nothing). Called
   * automatically whenever a user completes sign-in through this widget — that's an
   * explicit signal they want BitLogin active. Also public: a host page offering several
   * signing methods can call it directly (e.g. `document.querySelector('bitlogin-auth').claimSigner()`)
   * when the user re-selects BitLogin from its own method picker, without a page reload.
   *
   * Best-effort: some NIP-07 extensions install window.nostr as a non-configurable,
   * non-writable property specifically to prevent another script from overwriting it, and
   * the plain assignment below throws a TypeError in that case ("Cannot assign to read only
   * property 'nostr'..."). This is never fatal to BitLogin's own session -- a host page
   * holding a reference to this element (getPublicKey/signEvent/nip44Encrypt/nip44Decrypt
   * above) never depends on window.nostr at all -- so the failure is caught and reported
   * through the returned boolean and the event detail rather than thrown, and every caller
   * below proceeds to complete sign-in regardless. Only a host page that reads window.nostr
   * directly (instead of talking to this element) is actually affected, and only for as long
   * as the other extension holds the slot.
   */
  claimSigner(): boolean {
    try {
      (window as unknown as { nostr: unknown }).nostr = this.installedProvider;
      this.dispatchEvent(new CustomEvent("bitlogin-signer-claimed", { detail: { windowNostrClaimed: true } }));
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.dispatchEvent(new CustomEvent("bitlogin-signer-claimed", { detail: { windowNostrClaimed: false, error: message } }));
      return false;
    }
  }

  /**
   * Surfaces a claimSigner() failure on the dashboard itself (not just the event detail),
   * using the same sessionWarnings/renderWarnings mechanism already shown for rollback and
   * relay-disagreement warnings -- so a user isn't left wondering why some other app still
   * seems to be using a different signer.
   */
  /** Single dispatch point for bitlogin-login so every sign-in path reports the same
   * detail shape: which method granted the session and what it can do (§LM3). The
   * pre-existing `publicKey` field is unchanged for hosts written before `method`. */
  private dispatchLogin(): void {
    if (!this.takingUpKept) this.provedAt = Date.now();
    // The browser's Settings line (browserTold.ts): who is signed in, with the name known so far.
    if (this.session) tellBrowser(this.session.publicKey, { name: this.shownName(this.session.publicKey), picture: this.profile?.pubkey === this.session.publicKey ? this.profile.found?.picture : undefined });
    this.startTakeBackChecks();
    void this.refreshAccounts();
    const capabilities: SignerCapabilities = this.altSigner?.capabilities ?? {
      nip44: true,
      nip04: true,
      getRelays: true
    };
    if (this.session) {
      // Keep window.bitlogin.activeMethod()/activeSession() in step with the
      // bitlogin-login event -- hosts may use either.
      setActiveSession(this, {
        method: this.session.method,
        publicKey: this.session.publicKey,
        npub: this.session.npub
      });
    }
    this.dispatchEvent(
      new CustomEvent("bitlogin-login", {
        detail: {
          publicKey: this.session?.publicKey,
          method: this.session?.method ?? "bitlogin",
          capabilities
        }
      })
    );
    // What a sign-out during a payment left unsent for this account goes to its relays now (worker/paySettings.ts).
    if (this.session && !this.altSigner) void this.worker.paySettingsLoad(true).catch(() => undefined);
  }

  private noteSignerClaim(claimed: boolean): void {
    if (claimed) return;
    this.sessionWarnings = [
      ...this.sessionWarnings,
      "Another Nostr signer (browser extension) is active in this browser and couldn't be replaced. You're signed in to BitLogin, but any app that reads window.nostr directly may still use that other signer instead of this one."
    ];
  }

  /**
   * Releases window.nostr back to undefined, but only if it's still this element's own
   * provider — never clobbers a different signing method a host page (or another widget
   * instance) may have since taken over. Called automatically on logout and on removal from
   * the DOM, so a page offering multiple signing methods (an extension, a NIP-46 bunker,
   * BitLogin) can let a user switch away from BitLogin without a full page reload — before
   * this existed, window.nostr stayed pointed at a signed-out BitLogin provider forever.
   * Returns whether it actually released anything. Best-effort for the same reason as
   * claimSigner above: a property some other extension made non-configurable can also fail
   * to `delete`, and that must not block logout either.
   */
  releaseSigner(): boolean {
    const w = window as unknown as { nostr?: unknown };
    if (this.installedProvider && w.nostr === this.installedProvider) {
      try {
        delete w.nostr;
      } catch {
        return false;
      }
      this.dispatchEvent(new CustomEvent("bitlogin-signer-released"));
      return true;
    }
    return false;
  }

  /** Signed out because this browser's BitLogin data was cleared, while an action was under way: said once it ends. */
  private clearedPending = false;
  // ---- Taken back from BitLogin's page (docs/take-back.md TB11) ----

  private takeBackHourly: ReturnType<typeof setInterval> | null = null;
  private takeBackVisible: (() => void) | null = null;

  /**
   * A session signed in or taken up here: checked against the person's take-back record now, hourly while the page
   * stays open, and within seconds while it is visible. Not on BitLogin's own pages (where "sign out of every site" is
   * pressed), and not for a session another signer holds.
   */
  private startTakeBackChecks(): void {
    this.stopTakeBackChecks();
    if (!this.session || this.altSigner || isOwnBitLoginPage()) return;
    void this.checkTakenBack();
    this.takeBackHourly = setInterval(() => void this.checkTakenBack(), 3600_000);
    const visible = () => void this.worker.signerWatch(document.visibilityState === "visible", true).catch(() => {});
    this.takeBackVisible = visible;
    document.addEventListener("visibilitychange", visible);
    visible();
  }

  private stopTakeBackChecks(): void {
    if (this.takeBackHourly !== null) clearInterval(this.takeBackHourly);
    this.takeBackHourly = null;
    if (this.takeBackVisible) {
      document.removeEventListener("visibilitychange", this.takeBackVisible);
      this.takeBackVisible = null;
      void this.worker.signerWatch(false, true).catch(() => {});
    }
  }

  private async checkTakenBack(): Promise<void> {
    if (!this.session || this.altSigner) return;
    const held = this.session;
    try {
      const { state } = await this.worker.widgetCheck();
      if (this.session !== held) return;
      if (state === "ended" || state === "stale") this.applyTakenBack(state);
    } catch {
      // No relay, or the worker busy: the next check will tell.
    }
  }

  /** The worker has signed out here already; the screen and the application follow, as for the widget's own Sign out. */
  private applyTakenBack(why: "ended" | "stale"): void {
    if (!this.session || this.altSigner) return;
    this.stopTakeBackChecks();
    this.busy = false;
    this.endSession();
    this.goto("welcome");
    this.errorMessage =
      why === "ended"
        ? "You signed this app out from your BitLogin page. Sign in again to use it here."
        : "Your sign-in here couldn't be checked for three days, so you're signed out. Sign in again.";
    this.render();
    void this.refreshAccounts();
  }

  private applyCleared(): void {
    this.clearedPending = false;
    this.busy = false;
    this.endSession({ cleared: true });
    this.goto("welcome");
    // After the screen is chosen: choosing one clears the line.
    this.errorMessage = "This browser's BitLogin data was cleared, so you're signed out here. Sign in again.";
    this.render();
    void this.refreshAccounts();
  }

  private goto(screen: Screen): void {
    if (this.clearedPending && screen !== "welcome") return this.applyCleared();
    if (screen === "dashboard" && this.lockWanted && this.session && !this.altSigner) {
      this.lockWanted = false;
      screen = "lock-settings";
    }
    // A pending wallet request hijacks the two navigation moments that decide
    // its fate: landing on the dashboard after the sign-in it was waiting for
    // (resume), and backing all the way out to welcome (decline).
    if (screen === "dashboard" && this.vaultRequest?.stage === "auth") {
      void this.continueVaultRequest().catch((err) => this.fail(err));
      return;
    }
    if (screen === "welcome" && this.vaultRequest) {
      this.finishVaultRequest(null);
      return;
    }
    if (screen === "welcome" && this.vaultOffer) {
      this.finishVaultOffer("declined");
      return;
    }
    // A revealed private key stays on the main thread only while one of the
    // two screens that display it is showing.
    if (screen !== "export" && screen !== "save-key") this.exportedNsec = "";
    if (screen !== "export") this.revealNeedsProof = false;
    if (screen !== "phone") this.stopPhone();
    const fromAccount = this.screen === "dashboard" && screen !== "dashboard";
    this.screen = screen;
    this.errorMessage = undefined;
    this.credentialUnmade = null;
    this.render();
    // Pressed in the account's long list: the view begins above that press. The lock comes by itself, too.
    if (fromAccount && screen !== "unlock") this.inSight();
  }

  /**
   * A new password for one of the screens that show one. If the wordlist can't be loaded, the screen stays as it is
   * (a password it already showed is kept) and says so, with a press that tries again: never an error page, and
   * never anything already done (a recovery, say) thrown away.
   */
  private async makeCredential(screen: CredentialScreen): Promise<void> {
    let secret: string;
    try {
      secret = await generatedPassphrase();
    } catch {
      this.credentialUnmade = screen;
      this.render();
      return;
    }
    if (screen === "create-credential") {
      // A password not yet shown can't have been saved: the box is disabled until it is (below), and starts unticked
      // for each new one. Ticked before it arrived, it was unticked under the press (2026-12-08).
      this.generatedCredential = secret;
      this.savedCheckbox = false;
    } else if (screen === "change-password") this.changePasswordNewCredential = secret;
    else this.newCredentialAfterRecovery = secret;
    if (this.credentialUnmade === screen) this.credentialUnmade = null;
    this.render();
  }

  /** The made password, to read and copy; or, while there is none, why not and a press to try again. */
  private renderNewCredential(screen: CredentialScreen, secret: string, copyLabel: string): string {
    const unmade =
      this.credentialUnmade === screen
        ? `<div class="notice warn" role="alert" data-credential-unmade>BitLogin couldn't make ${secret ? "a different" : "a new"} password: part of BitLogin didn't load. Check your connection, then try again.</div>
          <button class="${secret ? "secondary" : "primary"}" type="button" data-action="retry-credential">Make a new password</button>`
        : "";
    if (!secret) return unmade || `<p class="small" aria-live="polite"><span class="spinner"></span>Making a new password…</p>`;
    return `<div class="credential-box" id="credential-box">${escapeHtml(secret)}</div>
          <button class="secondary" type="button" data-action="copy-credential">${copyLabel}</button>${unmade}`;
  }

  private setBusy(busy: boolean): void {
    this.busy = busy;
    if (!busy && this.clearedPending) return this.applyCleared();
    this.render();
  }

  private fail(err: unknown): void {
    if (this.clearedPending) return this.applyCleared();
    this.errorMessage = err instanceof Error ? err.message : String(err);
    this.busy = false;
    this.render();
  }

  private field(name: string): string {
    return (this.root.querySelector(`[name="${name}"]`) as HTMLInputElement | null)?.value ?? "";
  }

  /**
   * The login name and the generated password as real fields of the form that
   * is about to be submitted, so that a browser or password manager can offer
   * to save them. The password is also shown as text above, to be read and
   * copied; a browser saves only from a field of type "password".
   *
   * The password field is not `readonly`, because some browsers pass over a
   * read-only password field. It cannot be changed all the same: see
   * keepGeneratedPassword.
   */
  private renderSavablePassword(password: string): string {
    return `
      <label for="generatedPassword">New password</label>
      <input type="password" name="password" id="generatedPassword" autocomplete="new-password" spellcheck="false" data-generated value="${escapeHtml(password)}" />
      <p class="small">Filled in for you, so that your browser or password manager can offer to save this login when you continue.</p>
    `;
  }

  private renderSavableLogin(loginName: string, password: string): string {
    return `
      <label for="savedLoginName">Login name</label>
      <input type="text" name="username" id="savedLoginName" autocomplete="username" value="${escapeHtml(loginName)}" readonly />
      ${this.renderSavablePassword(password)}
    `;
  }

  /**
   * The generated password is the password. If the field holding it for the
   * browser's benefit is typed in, or filled by a password manager's own
   * suggestion, it is put back: what the browser saves has to be what the
   * account is made with.
   */
  private keepGeneratedPassword(e: Event): void {
    const field = e.target;
    if (!(field instanceof HTMLInputElement) || !field.hasAttribute("data-generated")) return;
    if (field.value !== field.defaultValue) field.value = field.defaultValue;
  }

  /**
   * Asks the browser outright to offer saving this login, through the
   * Credential Management API. Only Chromium-based browsers have
   * `PasswordCredential`; Firefox and Safari decide from the forms themselves,
   * which is why every screen that makes or takes a password is a real form
   * with `autocomplete`-marked fields. Best-effort: never blocks or fails the
   * surrounding flow.
   */
  private async offerToSaveCredential(loginName: string, password: string): Promise<void> {
    try {
      const PasswordCredentialCtor = (
        window as unknown as { PasswordCredential?: new (data: { id: string; password: string; name?: string }) => Credential }
      ).PasswordCredential;
      if (!PasswordCredentialCtor || !navigator.credentials?.store) return;
      const credential = new PasswordCredentialCtor({ id: loginName, password, name: loginName });
      await navigator.credentials.store(credential);
    } catch {
      // Best-effort only.
    }
  }

  private async onClick(e: Event): Promise<void> {
    // A synthetic click is not consent. The shadow root is open (by design,
    // for host theming), so a host page can find and .click() any button in
    // here -- including "approve this wallet" and "reveal my nsec". isTrusted
    // is false for anything script-dispatched. This does NOT make the widget
    // a security boundary against its host (see connection-vault.md §12.3;
    // the host can still style the real button under its own), but it closes
    // the zero-effort version where no human ever sees a screen.
    if (!e.isTrusted) return;
    // The mark of a success covers the screen for half a second: nothing is pressed that can't be seen, by keys either.
    if (this.pendingSuccessLabel !== null) return;
    const target = (e.target as HTMLElement).closest<HTMLElement>("[data-action]");
    if (!target) return;
    const action = target.dataset.action!;
    switch (action) {
      case "vault-offer-save":
        return this.acceptVaultOffer();
      case "vault-offer-decline":
        this.finishVaultOffer("declined");
        return;
      case "vault-approve":
        return this.approveVaultCandidate();
      case "vault-different":
        this.vaultCandidate = null;
        this.goto("vault-import");
        return;
      case "vault-bc":
        return this.runVaultBcChooser();
      case "vault-cancel":
        this.finishVaultRequest(null);
        return;
      case "goto-vault-manage":
        return this.loadVaultManage();
      case "vault-unbind":
        return this.vaultUnbind(target.dataset.id!);
      case "vault-delete":
        return this.vaultDeleteConnection(target.dataset.id!);
      case "goto-create":
        this.loginName = "";
        this.importKey = "";
        this.importPreviewNpub = "";
        this.importAck = false;
        this.goto("create-name");
        return;
      case "goto-import":
        this.importKey = "";
        this.importPreviewNpub = "";
        this.importAck = false;
        this.goto("import-key");
        return;
      case "goto-restore-file":
        this.offlineExportFile = null;
        this.offlineExportFileNotice = undefined;
        this.importKey = "";
        this.importPreviewNpub = "";
        this.importAck = false;
        this.goto("restore-file");
        return;
      case "preview-import":
        return this.handlePreviewImport();
      case "import-continue":
        return this.handleImportContinue();
      case "goto-login":
        this.goto("login");
        return;
      case "words-file":
        this.root.querySelector<HTMLInputElement>('[name="wordsFile"]')?.click();
        return;
      case "goto-recover":
        this.offlineExportFile = null;
        this.offlineExportFileNotice = undefined;
        this.rebuildPreview = null;
        this.recoverPhraseInput = "";
        this.goto("recover-phrase");
        return;
      case "rebuild-confirm":
        return this.handleRebuildConfirm();
      case "relays-retry":
        if (this.busy || !this.relaysSlow) return;
        return this.relaysSlow.retry();
      case "relays-anyway":
        if (this.busy || !this.relaysSlow?.anyway) return;
        return this.relaysSlow.anyway.run();
      case "goto-welcome":
        this.pendingRollback = null;
        this.pendingExtensionSigner = null;
        this.pendingPasskey = null;
        // Backing out of an unfinished bunker connect abandons the worker-side
        // attempt -- but never a live session (altSigner) that's merely
        // navigating around.
        if (!this.altSigner && (this.bunkerConnectUri || this.pendingBunker)) {
          void this.worker.nip46Disconnect();
        }
        this.pendingBunker = null;
        this.bunkerConnectUri = "";
        this.bunkerAuthUrl = "";
        this.goto("welcome");
        return;
      case "toggle-more":
        this.moreOptionsOpen = !this.moreOptionsOpen;
        this.render();
        return;
      case "goto-passkey":
        this.pendingPasskey = null;
        this.errorMessage = undefined;
        this.goto("passkey");
        return;
      case "passkey-auth":
        return this.handlePasskeyAuth();
      case "passkey-register":
        return this.handlePasskeyRegisterCeremony();
      case "passkey-new":
        this.importKey = "";
        this.importPreviewNpub = "";
        this.importAck = false;
        return void this.runPasskeyRegistration();
      case "passkey-import":
        this.importKey = "";
        this.importPreviewNpub = "";
        this.importAck = false;
        this.goto("import-key");
        return;
      case "extension-signin":
        return this.handleExtensionSignIn();
      case "extension-continue":
        this.handleExtensionConfirm();
        return;
      case "goto-pair":
        // This phone (or computer) answers another device's "Sign in using phone" at BitLogin's /pair/, where the
        // accounts people have are kept (bitlogin.network, also from login.bitportal.network).
        window.location.assign(new URL("/pair/", phoneAddress(location.origin, document.documentElement.dataset.pairAt)).href);
        return;
      case "goto-phone":
        if (!this.phoneHere) return;
        this.goto("phone");
        this.phoneOtherOpen = false;
        // Where the browser gives this page a scan, the phone shows the code and this page reads it; else the typed code.
        if (this.scanHere && !this.phoneTyped) {
          this.phoneSaid = "";
          this.phoneScanReady = true;
          this.render();
        } else void this.startPhone();
        return;
      case "phone-scan":
        if (this.phoneHere && this.scanHere && this.phoneScanReady) void this.scanPhone();
        return;
      case "phone-typed":
        this.phoneTyped = true;
        void this.startPhone();
        return;
      case "goto-bunker":
        this.pendingBunker = null;
        this.bunkerConnectUri = "";
        this.bunkerAuthUrl = "";
        this.errorMessage = undefined;
        this.goto("bunker-connect");
        void this.startNostrconnect();
        return;
      case "bunker-continue":
        this.handleBunkerConfirm();
        return;
      case "copy-bunker-uri": {
        const button = target;
        const original = button.textContent ?? "Copy";
        const flash = (text: string) => {
          button.textContent = text;
          setTimeout(() => {
            if (button.isConnected) button.textContent = original;
          }, 2000);
        };
        if (!this.bunkerConnectUri || !navigator.clipboard?.writeText) {
          flash("Copy not available");
          return;
        }
        navigator.clipboard.writeText(this.bunkerConnectUri).then(
          () => flash("Copied"),
          () => flash("Copy failed")
        );
        return;
      }
      case "goto-dashboard":
        this.goto("dashboard");
        return;
      case "goto-verify-phrase":
        this.leaveSaidAt = null;
        this.goto("verify-phrase");
        return;
      case "download-phrase":
        return this.handleDownloadPhrase();
      case "phrase-file-read":
        // In the place of the press that saved the file: the second of a double press is not a yes to having read it.
        if (this.phraseFileAt === null || performance.now() - this.phraseFileAt < PHRASE_FILE_READ_MS) return;
        return await this.phraseSaved();
      case "goto-confirm-phrase":
        this.goto("confirm-phrase");
        return;
      case "goto-change-password":
        this.changePasswordNewCredential = "";
        this.changePasswordName = this.loginName;
        this.goto("change-password");
        void this.makeCredential("change-password");
        return;
      case "goto-export":
        this.goto("export");
        return;
      case "regenerate-credential":
        void this.makeCredential("create-credential");
        return;
      case "retry-credential":
        if (this.screen === "create-credential" || this.screen === "change-password" || this.screen === "recover-new-credentials")
          void this.makeCredential(this.screen);
        return;
      case "copy-credential": {
        const box = this.root.querySelector<HTMLElement>("#credential-box");
        const button = target;
        const original = button.textContent ?? "Copy";
        const flash = (text: string) => {
          button.textContent = text;
          setTimeout(() => {
            if (button.isConnected) button.textContent = original;
          }, 2000);
        };
        if (!box || !navigator.clipboard?.writeText) {
          flash("Copy not available — select the text manually");
          return;
        }
        navigator.clipboard.writeText(box.textContent ?? "").then(
          () => flash("Copied"),
          () => flash("Copy failed — select the text manually")
        );
        return;
      }
      case "download-recovery-export":
        return this.handleDownloadRecoveryExport();
      case "download-key-backup":
        this.handleDownloadKeyBackup();
        return;
      case "goto-health":
      case "health-recheck":
        return this.loadReplicaHealth();
      case "relays-send":
        return this.relaysWork("Sending your account…", { send: (target.dataset.relays ?? "").split(" ").filter(Boolean) });
      case "relays-stop":
        return this.relaysWork("Saving your choice…", { stop: [target.dataset.relay!] });
      case "relays-use":
        return this.relaysWork("Saving your choice…", { use: [target.dataset.relay!] });
      case "relays-tidy": {
        const tidy = this.replicaHealth && tidyUp(relayGroups(this.replicaHealth, this.replicaRepairReplies, this.relaysNotKept));
        return tidy ? this.relaysWork("Tidying up…", tidy) : undefined;
      }
      case "relays-public":
        return this.relaysPublic("Reading your public list…", () => this.worker.publicRelays());
      case "relays-public-save": {
        const id = this.publicRelayList?.id ?? "";
        return this.relaysPublic("Publishing the shorter list…", () => this.worker.publicRelaysSave(id), "Done. Your public list is the shorter one now.");
      }
      case "sign-test-event":
        return this.handleSignTestEvent();
      case "reveal-nsec":
        return this.handleRevealNsec();
      case "bitrelay-begin":
        return void this.bitrelay?.begin();
      case "bitrelay-not-now":
        return void this.bitrelay?.notNow();
      case "bitrelay-claim":
        return void this.bitrelay?.claim((this.root.querySelector("#bitrelay-key-saved") as HTMLInputElement | null)?.checked ?? false);
      case "bitrelay-close":
        return this.bitrelay?.close();
      case "logout":
        return this.logout();
      case "sign-out-all":
        return this.signOutAnswered(true);
      case "sign-out-here":
        return this.signOutAnswered(false);
      case "sign-out-cancel":
        // Back to where it was pressed: a new account's words that aren't saved yet come first.
        this.leaveSaidAt = null;
        return this.goto(this.recoveryPhrase ? "confirm-phrase" : "dashboard");
      case "signed-out-read":
        return this.signedOutRead();
      case "goto-accounts":
        void this.refreshAccounts();
        this.goto("accounts");
        return;
      case "account-switch":
        return this.switchAccount(target.dataset.pubkey ?? "");
      case "account-add":
        return this.addAccount();
      case "account-remove":
        this.errorMessage = "";
        try {
          await this.worker.accountsRemove(target.dataset.pubkey ?? "");
        } catch (err) {
          this.fail(err);
        }
        return this.refreshAccounts();
      case "lock-now":
        return this.lockNowPressed();
      case "lock-now-anyway":
        return this.lockHere();
      case "lock-now-wait":
        return this.lockAfterPayment();
      case "goto-lock-settings":
        this.lockNote = "";
        this.goto("lock-settings");
        return;
      case "lock-device-open":
        return this.unlockWithDevice();
      case "lock-device-add":
        return this.lockAddDevice();
      case "lock-device-remove":
        this.lock = await this.worker.lockRemoveDevice();
        this.lockNote = "This device's own unlock no longer opens the lock. The PIN does.";
        this.render();
        return;
      case "lock-off":
        this.lock = await this.worker.lockDisable();
        this.lockNote = "The lock is off.";
        this.render();
        return;
      case "rollback-retry": {
        const kind = this.pendingRollback?.kind;
        this.pendingRollback = null;
        this.goto(kind === "change-password" ? "change-password" : "login");
        return;
      }
      case "rollback-continue":
        return this.handleRollbackContinue();
      default:
        return;
    }
  }

  private async onSubmit(e: Event): Promise<void> {
    e.preventDefault();
    if (!e.isTrusted) return; // see onClick: synthetic submits are not consent
    if (this.pendingSuccessLabel !== null) return;

    const form = e.target as HTMLFormElement;
    const formName = form.dataset.form;
    try {
      switch (formName) {
        case "import-key":
          return await this.handlePreviewImport();
        case "create-name":
          return await this.handleCreateNameSubmit();
        case "create-credential":
          return await this.handleCreateCredentialSubmit();
        case "verify-phrase":
          return await this.handleVerifyPhraseSubmit();
        case "save-key":
          return this.handleSaveKeySubmit();
        case "login":
          return await this.handleLoginSubmit();
        case "lock-open":
          return await this.handleUnlockSubmit();
        case "lock-enable":
          return await this.handleLockEnableSubmit();
        case "recover-phrase":
          return await this.handleRecoverPhraseSubmit();
        case "recover-new-credentials":
          return await this.handleRecoverNewCredentialsSubmit();
        case "change-password":
          return await this.handleChangePasswordSubmit();
        case "relays-add":
          return await this.handleRelayAddSubmit();
        case "vault-import":
          return await this.handleVaultImportSubmit();
        case "bunker-connect":
          return await this.handleBunkerSubmit();
        default:
          return;
      }
    } catch (err) {
      this.fail(err);
    }
  }

  /**
   * Reads and validates an optional recovery-export file (§19.5) for the recover-phrase
   * screen. Purely a relay-outage fallback -- the file never contains the phrase or any
   * phrase-derived key, so it's ignored entirely unless the user also enters their phrase.
   */
  private async onFileChange(e: Event): Promise<void> {
    const target = e.target as HTMLElement;
    if (target instanceof HTMLInputElement && target.name === "restoreFile" && target.type === "file") return this.onRestoreFile(target);
    if (target instanceof HTMLInputElement && target.name === "wordsFile" && target.type === "file") return this.onWordsFile(target);
    if (!(target instanceof HTMLInputElement) || target.name !== "offlineExportFile" || target.type !== "file") return;
    const file = target.files?.[0];
    // The words already in the field stay there: the page is drawn anew below.
    const drawAgain = (): void => {
      const phrase = this.field("phrase");
      this.render();
      const field = this.root.querySelector<HTMLInputElement>('[name="phrase"]');
      if (field) field.value = phrase;
    };
    if (!file) {
      this.offlineExportFile = null;
      this.offlineExportFileNotice = undefined;
      drawAgain();
      return;
    }
    try {
      const text = await file.text();
      this.offlineExportFile = parseRecoveryExport(JSON.parse(text));
      this.offlineExportFileNotice = `Loaded recovery export from ${new Date(this.offlineExportFile.created_at * 1000).toLocaleString()}.`;
    } catch (err) {
      this.offlineExportFile = null;
      this.offlineExportFileNotice =
        err instanceof RecoveryExportParseError || err instanceof SyntaxError
          ? `Couldn't read that file: ${err.message}`
          : `Couldn't read that file: ${String(err)}`;
    }
    drawAgain();
  }

  /** The saved file, chosen where its words are typed. Any other file leaves what the field holds. */
  private async onWordsFile(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    if (!file) return;
    let read: ReturnType<typeof readWordsFile>;
    try {
      read = readWordsFile(file.size > RESTORE_FILE_LIMITS.bytes ? "" : await file.text());
    } catch {
      read = { why: "That file could not be read." };
    }
    // Chosen again, the same file is read again.
    input.value = "";
    if (input.isConnected) this.sayWordsRead(read);
  }

  /** Put in the field as if typed, and nowhere else: to be looked at, and sent on by the person's own press. */
  private sayWordsRead(read: { phrase: string } | { why: string }): void {
    const field = this.root.querySelector<HTMLInputElement>('[name="phrase"]');
    const line = this.root.querySelector<HTMLElement>("[data-phrase-read]");
    if (!field || !line) return;
    if ("phrase" in read) field.value = read.phrase;
    line.textContent = "phrase" in read ? "Your 12 words were read from the file. Press Continue." : read.why;
  }

  /**
   * "Restore from an export file": either file that Export identity makes is read, and the user is taken to the
   * step that uses it. A recovery export goes to the recovery phrase, which it is useless without. A key file
   * goes to "Import a Nostr key" with the key already checked, where the identity it holds is shown before
   * anything is made. The file itself is never kept, and a key read from one is held as a pasted one is.
   */
  private async onRestoreFile(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    if (!file) return;
    this.errorMessage = undefined;
    if (file.size > RESTORE_FILE_LIMITS.bytes) {
      this.errorMessage = "That file is too large to be a BitLogin export.";
      return this.render();
    }
    let read: ReturnType<typeof readRestoreFile>;
    try {
      read = readRestoreFile(await file.text());
    } catch {
      read = { kind: "unknown", why: "The file could not be read." };
    }
    if (read.kind === "recovery-export") {
      this.offlineExportFile = read.file;
      this.offlineExportFileNotice = `Loaded recovery export from ${new Date(read.file.created_at * 1000).toLocaleString()}. Enter the recovery phrase for that account to restore it.`;
      this.rebuildPreview = null;
      this.recoverPhraseInput = "";
      return this.goto("recover-phrase");
    }
    if (read.kind === "phrase") {
      this.offlineExportFile = null;
      this.offlineExportFileNotice = undefined;
      this.rebuildPreview = null;
      this.recoverPhraseInput = "";
      this.goto("recover-phrase");
      return this.sayWordsRead(read);
    }
    if (read.kind === "key") {
      this.setBusy(true);
      try {
        const preview = await this.worker.previewImportKey({ nsecOrHex: read.key });
        this.importKey = read.key;
        this.importPreviewNpub = preview.npub;
      // A key just checked is a new question: the box is ticked for the key on the page, not one before it.
      this.importAck = false;
        this.busy = false;
        return this.goto("import-key");
      } catch (err) {
        this.importKey = "";
        this.importPreviewNpub = "";
        this.importAck = false;
        return this.fail(err);
      }
    }
    this.errorMessage = read.why;
    this.render();
  }

  private async handlePreviewImport(): Promise<void> {
    const pasted = this.field("importKey").trim();
    if (!pasted) {
      this.errorMessage = "Paste your nsec or hex private key first.";
      this.render();
      return;
    }
    this.setBusy(true);
    try {
      const preview = await this.worker.previewImportKey({ nsecOrHex: pasted });
      this.importKey = pasted;
      this.importPreviewNpub = preview.npub;
      // A key just checked is a new question: the box is ticked for the key on the page, not one before it.
      this.importAck = false;
      this.busy = false;
      this.render();
    } catch (err) {
      this.importKey = "";
      this.importPreviewNpub = "";
      this.importAck = false;
      this.fail(err);
    }
  }

  private handleImportContinue(): void {
    // Reached only after a successful preview; move into the normal name -> credential flow,
    // which will register with importKey set (§SF10).
    if (!this.importKey || !this.importPreviewNpub) {
      this.errorMessage = "Check your key before continuing.";
      this.render();
      return;
    }
    // Nobody goes on without having said they read where this key will be kept. The box is read where it is
    // ticked, as the "I have saved this" boxes are.
    this.importAck = (this.root.querySelector("#import-ack-check") as HTMLInputElement | null)?.checked ?? false;
    if (!this.importAck) {
      this.errorMessage = "Tick the box to say you understand where this key will be kept, or go back and choose another way in.";
      this.render();
      return;
    }
    if (this.pendingPasskey) {
      // Passkey setup chose "use my existing key": same §SF10 wrap, with the
      // passkey-derived credential in place of a typed password.
      void this.runPasskeyRegistration();
      return;
    }
    this.loginName = "";
    this.goto("create-name");
  }

  private static readonly PRF_UNSUPPORTED_MESSAGE =
    "This passkey (or this browser) doesn't support the extension BitLogin needs. Try a different browser or password manager, or use one of the other sign-in methods.";

  /** Runs a WebAuthn ceremony and returns the derived credential, or null
   *  after rendering the appropriate message (cancelled / PRF-unsupported). */
  private async runPasskeyCeremony(kind: "get" | "create"): Promise<{ loginName: string; password: string } | null> {
    try {
      // At login.bitportal.network, where the browser can't use bitlogin.network's passkeys from here: through
      // BitLogin's own window, opened now, inside the press (docs/one-site-login.md, "Firefox: the passkey window").
      let prf: Uint8Array | null;
      if (usePasskeyWindow()) {
        const answer = await askPasskeyWindow(kind === "get" ? "sign-in" : "sign-up");
        if (!answer) throw Object.assign(new Error("The passkey window was closed."), { name: "NotAllowedError" });
        prf = base64urlToBytes(answer.prf);
      } else prf = await accountPasskeyPrf(kind);
      if (!prf) {
        this.busy = false;
        this.errorMessage = withStoresLine(BitLoginAuthElement.PRF_UNSUPPORTED_MESSAGE);
        this.render();
        return null;
      }
      return deriveCredentialFromPrf(prf);
    } catch (err) {
      this.busy = false;
      this.errorMessage =
        err instanceof Error && err.name === "NotAllowedError"
          ? // Also what a browser says where no passkey was found: so which stores work, where that isn't plain.
            withStoresLine("The passkey prompt was cancelled or timed out.")
          : err instanceof Error
            ? err.message
            : String(err);
      this.render();
      return null;
    }
  }

  /** "Use my passkey": sign in, or route a passkey with no account here into
   *  first-time setup with the credential it derived. */
  private async handlePasskeyAuth(): Promise<void> {
    if (this.busy) return;
    this.setBusy(true);
    const parts = await this.runPasskeyCeremony("get");
    if (!parts) return;
    await this.passkeyLogin(parts);
  }

  /** Sign in with what a passkey derived: again on Try again, with no new ceremony. */
  private async passkeyLogin(parts: { loginName: string; password: string }): Promise<void> {
    this.setBusy(true);
    try {
      const result = await this.worker.login({ loginName: parts.loginName, password: parts.password });
      this.loginName = parts.loginName;
      this.session = {
        publicKey: result.everydayPublicKey,
        npub: encodeNpub(result.everydayPublicKey),
        accountId: result.accountId,
        method: "bitlogin"
      };
      this.sessionWarnings = [result.rollbackWarning, result.relayDisagreementWarning].filter((w): w is string => !!w);
      this.phraseRebuildsIdentity = result.everydayKeyDerived;
      if (await this.wordsFirst(true)) return void (this.busy = false, this.passkeySession = true, this.render());
      this.busy = false;
      this.passkeySession = true;
      this.noteSignerClaim(this.claimSigner());
      this.dispatchLogin();
      this.flashSuccess("dashboard", "Signed in");
    } catch (err) {
      if (err instanceof Error && err.name === "AccountNotFoundError") {
        // A perfectly good passkey with no account on this site yet.
        this.pendingPasskey = parts;
        this.busy = false;
        this.goto("passkey-create");
        return;
      }
      if (err instanceof Error && err.name === "RollbackDetectedError") {
        this.pendingRollback = { kind: "login", loginName: parts.loginName, password: parts.password };
        this.rollbackMessage = err.message;
        this.busy = false;
        this.goto("rollback-confirm");
        return;
      }
      // Some relays didn't answer: try again first; a new account only as a second press, never on a guess.
      if (
        this.slowRelays(err, () => this.passkeyLogin(parts), {
          label: "Make a new account anyway",
          run: async () => {
            this.pendingPasskey = parts;
            this.goto("passkey-create");
          }
        })
      )
        return;
      this.fail(err);
    }
  }

  /** "Create a new passkey": mint it, then set up (or rejoin) its account. */
  private async handlePasskeyRegisterCeremony(): Promise<void> {
    if (this.busy) return;
    this.setBusy(true);
    const parts = await this.runPasskeyCeremony("create");
    if (!parts) return;
    this.pendingPasskey = parts;
    this.busy = false;
    this.goto("passkey-create");
  }

  /** Registers the account a passkey-derived credential unlocks (fresh
   *  identity, or wrapping an imported key, §SF10). Tier B2 phrase handling:
   *  ceremony deferred behind the dashboard card. */
  private async runPasskeyRegistration(): Promise<void> {
    const pending = this.pendingPasskey;
    if (!pending) return;
    this.setBusy(true);
    try {
      const result = await this.worker.register({
        loginName: pending.loginName,
        password: pending.password,
        passkey: true,
        importKey: this.importKey || undefined
      });
      this.importKey = "";
      this.importPreviewNpub = "";
      this.importAck = false;
      this.pendingPasskey = null;
      this.loginName = pending.loginName;
      this.phraseRebuildsIdentity = result.everydayKeyDerived;
      this.askWords({ phrase: result.recoveryPhrase, passkey: true, ...(result.imported ? { imported: true } : {}) });
      this.session = {
        publicKey: result.everydayPublicKey,
        npub: encodeNpub(result.everydayPublicKey),
        accountId: result.accountId,
        method: "bitlogin"
      };
      this.sessionWarnings = [];
      void this.worker.publishProfileAndRelayLists({
        name: this.loginName,
        generalRelays: this.vaultRelayUrls,
        dmRelays: this.vaultRelayUrls
      });
      this.busy = false;
      this.passkeySession = true;
      // MANDATORY recovery ceremony, exactly as password signup does it
      // (owner decision 2026-08-04). A passkey account has NO custodian: lose
      // the passkey -- platform account gone, or this site's domain changed,
      // which changes the WebAuthn RP id -- and the phrase is the only way
      // back. The deferred "secure it later" card this replaced came from the
      // OAuth on-ramp design, where a service still held a copy; nothing
      // holds a copy here. Sign-in is dispatched only once the phrase is
      // verified, in handleVerifyPhraseSubmit.
      this.goto("confirm-phrase");
    } catch (err) {
      if (err instanceof Error && err.name === "AccountAlreadyExistsError") {
        // This passkey already has an account here (an earlier setup finished
        // after all) -- just sign in with the same derived credential.
        this.pendingPasskey = null;
        this.busy = false;
        void this.handlePasskeySignInWith(pending);
        return;
      }
      this.fail(err);
    }
  }

  private async handlePasskeySignInWith(parts: { loginName: string; password: string }): Promise<void> {
    this.passkeySession = true;
    await this.attemptLogin(parts.loginName, parts.password);
  }

  private async handleCreateNameSubmit(): Promise<void> {
    const name = this.field("loginName").trim().toLowerCase();
    if (!isValidLoginName(name)) {
      this.errorMessage = "Login name must be 3-32 characters: a-z, 0-9, '.', '_', '-', and not start/end with punctuation.";
      this.render();
      return;
    }
    this.loginName = name;
    this.generatedCredential = "";
    this.savedCheckbox = false;
    this.goto("create-credential");
    await this.makeCredential("create-credential");
  }

  private async handleCreateCredentialSubmit(): Promise<void> {
    // Read the checkbox before password validation so a rejected password doesn't also
    // silently un-check it on the retry render.
    this.savedCheckbox = (this.root.querySelector("#saved-check") as HTMLInputElement | null)?.checked ?? false;
    const password = this.generatedCredential;
    if (!password) return;
    if (!this.savedCheckbox) {
      this.errorMessage = "Please confirm you saved your password before continuing.";
      this.render();
      return;
    }
    this.setBusy(true);
    const result = await this.worker.register({
      loginName: this.loginName,
      password,
      importKey: this.importKey || undefined,
      ...(this.guestFamily && !this.importKey ? { fromGuest: this.guestFamily } : {}),
      ...(this.pairedGuest && !this.guestFamily && !this.importKey ? { fromPaired: true } : {})
    });
    this.guestFamily = "";
    this.pairedGuest = false;
    // The pasted key is now wrapped in the capsules; drop the main-thread copy (§11.10).
    this.importKey = "";
    this.importPreviewNpub = "";
    this.importAck = false;
    this.phraseRebuildsIdentity = result.everydayKeyDerived;
    this.askWords({ phrase: result.recoveryPhrase, loginName: this.loginName, ...(result.imported ? { imported: true } : {}) });
    this.session = { publicKey: result.everydayPublicKey, npub: encodeNpub(result.everydayPublicKey), accountId: result.accountId, method: "bitlogin" };
    this.busy = false;
    this.goto("confirm-phrase");
    // §15.8/§19.6 — publish relay preferences immediately after successful registration,
    // defaulting the public profile name to the chosen login name so the account isn't
    // just a bare npub in every other Nostr client. This same call also runs after
    // importing an existing nsec; the worker checks for an existing profile/relay list
    // first and never overwrites one, so an imported identity's real profile survives (§28.1).
    void this.worker.publishProfileAndRelayLists({
      name: this.loginName,
      generalRelays: this.vaultRelayUrls,
      dmRelays: this.vaultRelayUrls
    });
    void this.offerToSaveCredential(this.loginName, password);
  }

  /** The words, and the file made of them, let go from this page. */
  private forgetWords(): void {
    this.recoveryPhrase = "";
    this.confirmSlots = [];
    this.phraseAgain = false;
    this.phraseFileAt = null;
    this.leaveSaidAt = null;
    this.dropPhraseFile?.();
  }

  /** Sets up the step that shows an account's 12 words. */
  private askWords(words: UnsavedWords): void {
    this.recoveryPhrase = words.phrase;
    this.registeredByImport = words.imported === true;
    this.phraseOfPasskey = words.passkey === true;
    if (words.loginName) this.loginName = words.loginName;
    this.phraseFileAt = null;
    this.phraseAgain = false;
    this.phraseProved = true;
    this.phraseDone = false;
    this.leaveSaidAt = null;
    this.confirmSlots = pickRandomIndices(words.phrase.split(" ").length, 3).map((index) => ({ index, value: "" }));
  }

  /**
   * An account made here whose 12 words were never said to be saved: its page was closed at that step. The step comes
   * before anything else, however the person got in, and the session is granted at its end, as at a sign-up. True where
   * it is shown now. `proved` is false where a kept sign-in was only taken up.
   */
  private async wordsFirst(proved: boolean): Promise<boolean> {
    const { words } = await this.worker.wordsWaiting();
    if (!words) return false;
    this.askWords(words);
    this.phraseAgain = true;
    this.phraseProved = proved;
    this.goto("confirm-phrase");
    return true;
  }

  private async handleVerifyPhraseSubmit(): Promise<void> {
    const words = this.recoveryPhrase.split(" ");
    for (const slot of this.confirmSlots) {
      const typed = this.field(`confirm-${slot.index}`).trim().toLowerCase();
      if (typed !== words[slot.index]) {
        this.errorMessage = `Word #${slot.index + 1} doesn't match. Please check your saved phrase and try again.`;
        this.render();
        return;
      }
    }
    await this.phraseSaved();
  }

  /** The person has the phrase: they typed the words asked for, or read them in the file they saved. */
  private async phraseSaved(): Promise<void> {
    if (!this.registeredByImport) {
      // A generated identity is derived from the phrase just saved, so the
      // phrase is a complete backup of it (spec §11.6, §15.7).
      return this.finishRegistration();
    }
    // An imported key is not in the phrase. No session yet: it is granted only
    // once the key is acknowledged as saved (handleSaveKeySubmit).
    const { nsec } = await this.worker.exportIdentity();
    this.keySavedCheckbox = false;
    this.exportedNsec = nsec;
    this.goto("save-key");
  }

  private async handleSaveKeySubmit(): Promise<void> {
    this.keySavedCheckbox = (this.root.querySelector("#key-saved-check") as HTMLInputElement | null)?.checked ?? false;
    if (!this.keySavedCheckbox) {
      this.errorMessage = "Please confirm you saved your private key before continuing.";
      this.render();
      return;
    }
    await this.finishRegistration();
  }

  /** The one place a brand-new account's session is granted. */
  private async finishRegistration(): Promise<void> {
    if (this.phraseDone) return;
    this.phraseDone = true;
    try {
      // Kept in this browser no longer, before any page is told somebody is signed in.
      await this.worker.wordsSaved();
    } catch (err) {
      this.phraseDone = false;
      return this.fail(err);
    }
    const again = this.phraseAgain;
    this.forgetWords();
    this.sessionWarnings = [];
    this.noteSignerClaim(this.claimSigner());
    this.takingUpKept = !this.phraseProved;
    this.dispatchLogin();
    this.takingUpKept = false;
    this.flashSuccess("dashboard", again ? "Saved" : "Account created");
  }

  /**
   * "Sign in using phone": the same code and QR as BitLogin's /headset/ page, shown here, for the phone's /pair/ to
   * answer. The phone seals its answer to a one-time key made in this page's own worker (handoffBegin), and only that
   * worker can open it. The number the phone asks is shown here only.
   */
  /**
   * Whether the browser gives this page the scan (docs/phone-shows-the-code.md Q2): BitLogin's own page, top-level, at
   * one of its sign-in addresses, with `window.nswp.scanCode`. The scan is taken from that call alone, after a press
   * here, never from a message, which a page that opened this one could send.
   */
  private get scanHere(): boolean {
    return window.top === window && typeof (window as { nswp?: { scanCode?: unknown } }).nswp?.scanCode === "function" && isSignInAddress(location.origin);
  }

  /** Scan the phone's code, then answer it: no code shown here, a four-digit number to tap on the phone. */
  private async scanPhone(): Promise<void> {
    const run = ++this.phoneRun;
    this.phoneScanReady = false;
    this.phoneScanning = true;
    this.phoneScanSlow = false;
    this.phoneSaid = "";
    this.render();
    this.phoneSlowTimer = setTimeout(() => {
      this.phoneSlowTimer = null;
      if (run !== this.phoneRun || !this.phoneScanning) return;
      this.phoneScanSlow = true;
      this.render();
    }, SCAN_NUDGE_MS);
    let text: unknown = null;
    let late = false;
    try {
      // A scan the browser never answers ends here, in words, with the press back (SCAN_WAIT_MS).
      text = await within((window as unknown as { nswp: { scanCode(): Promise<unknown> } }).nswp.scanCode(), SCAN_WAIT_MS);
    } catch (err) {
      text = null;
      late = err instanceof TookTooLong;
    }
    if (this.phoneSlowTimer !== null) clearTimeout(this.phoneSlowTimer);
    this.phoneSlowTimer = null;
    if (run !== this.phoneRun) return;
    this.phoneScanning = false;
    this.phoneScanSlow = false;
    if (this.screen !== "phone") return;
    if (typeof text !== "string" || !readQrText(text)) {
      this.phoneScanReady = true;
      this.phoneOtherOpen = true;
      this.phoneSaid = late
        ? "The scan didn't answer. Press Scan your phone's code again, or show a code to type on your phone instead."
        : typeof text !== "string"
          ? "No code was read. Hold your phone's code in view, and press again."
          : "That isn't a BitLogin code. On your phone, open bitlogin.network/pair: it shows the code to scan.";
      this.render();
      return;
    }
    await this.startPhone(text);
  }

  private async startPhone(scanned?: string): Promise<void> {
    this.stopPhone();
    const run = ++this.phoneRun;
    this.phoneOffer = null;
    this.phoneScanReady = false;
    this.phoneSaid = "";
    this.render();
    try {
      // The whole account, for this page alone (docs/phone-shows-the-code.md W2): no world's key, and this page's own
      // worker's key as the one the account is sealed to. Start to finish within MAKE_CODE_MS, else said, with a retry.
      const offer = await within(
        this.worker.handoffBegin().then(({ recipientPublicKey }) => this.worker.headsetBegin(location.origin, deviceLabel(navigator.userAgent), undefined, false, undefined, recipientPublicKey, scanned)),
        MAKE_CODE_MS
      );
      if (run !== this.phoneRun || this.screen !== "phone") return void this.worker.headsetCancel().catch(() => undefined);
      const pairAt = document.documentElement.dataset.pairAt;
      const minutes = Math.max(1, Math.round((offer.expires - Date.now() / 1000) / 60));
      this.phoneOffer = scanned !== undefined ? { code: "", url: "", minutes, scanned: true } : { code: offer.code, url: headsetPairUrl(location.origin, offer.code, pairAt), minutes };
      this.render();
      this.phoneTimer = setTimeout(() => void this.pollPhone(run), 700);
    } catch {
      if (run !== this.phoneRun) return;
      void this.worker.headsetCancel().catch(() => undefined);
      this.phoneSaid = scanned !== undefined ? "That didn't work. Check this device is online, then scan again." : "That didn't work. Check this device is online, then show a new code.";
      if (scanned !== undefined) this.phoneScanReady = true;
      this.render();
    }
  }

  private async pollPhone(run: number): Promise<void> {
    this.phoneTimer = null;
    if (run !== this.phoneRun || this.screen !== "phone") return;
    let now: Awaited<ReturnType<WorkerClient["headsetPoll"]>>;
    try {
      now = await this.worker.headsetPoll();
    } catch {
      now = { status: "ended" };
    }
    if (run !== this.phoneRun || this.screen !== "phone") return;
    if (now.status === "found" && now.number !== undefined && this.phoneOffer && this.phoneOffer.number !== now.number) {
      this.phoneOffer = { ...this.phoneOffer, number: now.number };
      this.render();
    }
    if (now.status === "paired" && now.account) {
      this.phoneOffer = null;
      this.phoneSaid = "Signing in.";
      this.render();
      let signedIn = false;
      try {
        signedIn = await this.takePhoneSignIn(now.account);
      } finally {
        // The phone is told how it ended, so it says "Signed in" rather than only "Sent.".
        void this.worker.headsetTell(signedIn).catch(() => undefined);
      }
      if (!signedIn && run === this.phoneRun) {
        this.phoneSaid = "This device couldn't use that sign-in, so nothing changed. Show a new code, and scan it with your phone again.";
        this.render();
      }
      return;
    }
    if (now.status === "ended" || now.status === "expired" || now.status === "paired") {
      this.phoneOffer = null;
      this.phoneSaid = now.status === "expired" ? "The code ran out. Nothing was signed in." : "The phone said no, so nothing was signed in.";
      this.render();
      return;
    }
    this.phoneTimer = setTimeout(() => void this.pollPhone(run), 700);
  }

  /**
   * The whole account from the phone (the owner, 2026-12-15: "The whole account"), opened by this page's own worker
   * and kept as a password sign-in is (docs/phone-shows-the-code.md W5). Not counted as a fresh proof: revealing the
   * key still asks for one here, as after any sign-in taken up rather than typed.
   */
  private async takePhoneSignIn(sealed: { senderPublicKey: string; payload: string }): Promise<boolean> {
    let got: Awaited<ReturnType<WorkerClient["accountAccept"]>>;
    try {
      got = await this.worker.accountAccept(sealed);
    } catch {
      return false;
    }
    if (got.session === "locked") {
      this.phoneSaid = "This device is locked. Open it with its PIN, then sign in using your phone again.";
      this.render();
      return false;
    }
    if (got.session === "beside") {
      // Only where the phone's account could not be taken up from its own slot: kept beside, in Accounts. Otherwise it
      // is the one signed in now, and the one before stays in Accounts (the owner, 2026-12-16).
      void this.refreshAccounts();
      this.phoneSaid = "Signed in. Your account is kept on this device beside the one already signed in: switch to it from Accounts on this device.";
      this.render();
      return true;
    }
    if (!got.everydayPublicKey) return false;
    this.session = { publicKey: got.everydayPublicKey, npub: encodeNpub(got.everydayPublicKey), accountId: got.accountId, method: "bitlogin" };
    this.phraseRebuildsIdentity = got.everydayKeyDerived ?? false;
    if (await this.wordsFirst(false)) return true;
    this.noteSignerClaim(this.claimSigner());
    void this.refreshAccounts();
    this.takingUpKept = true;
    this.dispatchLogin();
    this.takingUpKept = false;
    this.flashSuccess("dashboard", "Signed in");
    return true;
  }

  /** The code is dropped here and in the worker: leaving the screen, a new code, or the element going. */
  private stopPhone(): void {
    if (this.phoneTimer !== null) clearTimeout(this.phoneTimer);
    this.phoneTimer = null;
    if (this.phoneOffer) void this.worker.headsetCancel().catch(() => undefined);
    this.phoneRun++;
    this.phoneOffer = null;
    // A scan still open is closed in the browser too (its camera off), where it can (BitBrowser 19l): the typed code
    // instead, or leaving this screen. Its pending scanCode() then answers null, after this run is let go.
    if (this.phoneScanning) cancelBrowserScan();
    this.phoneScanning = false;
    this.phoneScanSlow = false;
    if (this.phoneSlowTimer !== null) clearTimeout(this.phoneSlowTimer);
    this.phoneSlowTimer = null;
  }

  private async handleLoginSubmit(): Promise<void> {
    const loginName = this.field("loginName").trim().toLowerCase();
    const password = this.field("password");
    this.passkeySession = false; // typed credentials: the user is their own password manager here
    await this.attemptLogin(loginName, password);
  }

  /**
   * "Use your Nostr extension instead" (§LM4) -- asks the detected extension for its
   * public key, then shows it for the user to confirm before any session exists. The
   * provider reference is snapshotted here so a later change of window.nostr occupant
   * can never swap the backend mid-session.
   */
  private async handleExtensionSignIn(): Promise<void> {
    if (this.busy) return;
    const provider = detectForeignNip07Provider();
    if (!provider) {
      this.errorMessage = "No Nostr signer extension was found in this browser.";
      this.render();
      return;
    }
    this.setBusy(true);
    try {
      const signer = new Nip07Signer(provider);
      const publicKey = await signer.getPublicKey();
      this.pendingExtensionSigner = signer;
      this.extensionPreviewPubkey = publicKey;
      this.extensionPreviewNpub = encodeNpub(publicKey);
      this.busy = false;
      this.goto("extension-confirm");
    } catch (err) {
      this.pendingExtensionSigner = null;
      this.fail(err);
    }
  }

  /** The user confirmed the npub the extension reported is theirs; grant the thin
   * session (§LM7). Deliberately no claimSigner(): the extension owns window.nostr
   * and this session's whole point is to use it, not replace it (§LM4). */
  private handleExtensionConfirm(): void {
    const signer = this.pendingExtensionSigner;
    if (!signer || !this.extensionPreviewPubkey) {
      this.goto("welcome");
      return;
    }
    this.pendingExtensionSigner = null;
    this.altSigner = signer;
    this.session = { publicKey: this.extensionPreviewPubkey, npub: this.extensionPreviewNpub, method: "nip07" };
    this.sessionWarnings = [];
    // A wallet request that was waiting on sign-in expected a BitLogin account; an
    // extension session has no vault, so settle it honestly instead of letting the
    // dashboard hook run it into worker calls that cannot succeed (§LM7).
    if (this.vaultRequest) this.finishVaultRequest(null);
    this.dispatchLogin();
    this.flashSuccess("dashboard", "Signed in");
  }

  /**
   * nostrconnect leg of the remote-signer flow (§LM5.1): the worker mints an
   * ephemeral client key and a secret, we show the resulting URI as a QR for a
   * phone signer to scan, and the worker listens for whichever signer echoes
   * the secret. Runs alongside the paste form -- whichever leg completes first
   * wins, and the worker refuses a superseded listen.
   */
  private async startNostrconnect(): Promise<void> {
    try {
      const { uri } = await this.worker.nip46NostrconnectStart({
        appName: window.location.hostname || "BitLogin"
      });
      if (this.screen !== "bunker-connect") return; // user navigated away
      this.bunkerConnectUri = uri;
      this.render();
      const { userPubkey } = await this.worker.nip46NostrconnectAwait();
      if (this.screen !== "bunker-connect" || this.pendingBunker) {
        // The paste leg (or another flow entirely) won while we listened.
        return;
      }
      this.adoptBunkerPreview(userPubkey);
    } catch (err) {
      // Only worth surfacing if the user is still looking at this screen and
      // nothing else succeeded -- a superseded or abandoned listen is expected.
      if (this.screen === "bunker-connect" && !this.pendingBunker && !this.session) {
        this.bunkerConnectUri = "";
        this.fail(err);
      }
    }
  }

  /** bunker:// paste leg (§LM5.1). */
  private async handleBunkerSubmit(): Promise<void> {
    const uri = this.field("bunkerUri").trim();
    if (!uri) {
      this.errorMessage = "Paste a bunker:// address first.";
      this.render();
      return;
    }
    this.setBusy(true);
    this.bunkerAuthUrl = "";
    try {
      const { userPubkey } = await this.worker.nip46Connect({ uri });
      this.busy = false;
      this.adoptBunkerPreview(userPubkey);
    } catch (err) {
      this.fail(err);
    }
  }

  private adoptBunkerPreview(userPubkey: string): void {
    this.pendingBunker = { userPubkey, npub: encodeNpub(userPubkey) };
    this.bunkerConnectUri = "";
    this.bunkerAuthUrl = "";
    this.errorMessage = undefined;
    this.goto("bunker-confirm");
  }

  /** The user confirmed the identity their remote signer reported (§LM5). */
  private handleBunkerConfirm(): void {
    const pending = this.pendingBunker;
    if (!pending) {
      this.goto("welcome");
      return;
    }
    this.pendingBunker = null;
    this.altSigner = new Nip46Signer(this.worker, pending.userPubkey);
    this.session = { publicKey: pending.userPubkey, npub: pending.npub, method: "nip46" };
    this.sessionWarnings = [];
    if (this.vaultRequest) this.finishVaultRequest(null);
    // Unlike NIP-07 there is no extension owning window.nostr here -- the
    // element-routed provider IS this session's public surface, so claim the
    // slot (best-effort, §LM4's claim semantics unchanged).
    this.noteSignerClaim(this.claimSigner());
    this.dispatchLogin();
    this.flashSuccess("dashboard", "Signed in");
  }

  /**
   * Called once per connectedCallback, right after "configure" -- restores whatever
   * a prior login/register/rotate cached locally (§21), so a page reload lands
   * straight on the dashboard instead of asking for the login name + password
   * again. Silent by design: no flashSuccess() stamp (that's reserved for a
   * deliberate action the user just took) and no offerToSaveCredential (there's
   * no password in hand to save). If the welcome screen already rendered by the
   * time this resolves, goto() just re-renders over it -- a brief flash, not a
   * correctness issue.
   */
  // ---- The optional lock (docs/sign-in-window.md §SW12) ----

  private lock: LockStatusResult | null = null;
  private lockWatch: ReturnType<typeof setInterval> | null = null;
  private lockNote = "";

  /** The session is gone from memory and sealed at rest: say so to the host, and ask to unlock. */
  private showLocked(): void {
    const had = Boolean(this.session);
    this.lockAsks = "";
    this.lockedWords = this.recoveryPhrase !== "";
    this.forgetWords();
    this.session = null;
    clearActiveSession(this);
    this.releaseSigner();
    // Signed out by the lock: `locked` says so, for a page that tells its client why (the panel, §SW19.8).
    if (had) this.dispatchEvent(new CustomEvent("bitlogin-logout", { detail: { locked: true } }));
    this.lockNote = "";
    this.goto("unlock");
  }

  private async noticeLocked(): Promise<void> {
    if (!this.session || this.altSigner || !this.lock?.on) return;
    try {
      const status = await this.worker.lockStatus();
      this.lock = status;
      if (status.locked) this.showLocked();
    } catch {
      // The worker is busy or gone: the next look will tell.
    }
  }

  /**
   * "Lock now" wipes the account's key at once, everywhere. During a payment that stops it half way, to be finished after
   * the unlock, so it is asked first (the orchestrator, 2026-12-21). Too many wrong PINs ask nothing, and wait for nothing.
   */
  private async lockNowPressed(): Promise<void> {
    if (!(await paymentGoing())) return this.lockHere();
    this.lockAsks = "asked";
    this.render();
  }

  private async lockHere(): Promise<void> {
    this.lockAsks = "";
    // Locked meanwhile from another of BitLogin's pages: that is what was asked for.
    this.lock = await this.worker.lockNow().catch(() => this.worker.lockStatus());
    this.showLocked();
  }

  private async lockAfterPayment(): Promise<void> {
    this.lockAsks = "waiting";
    this.render();
    await afterPayments(async () => {
      if (this.lockAsks === "waiting" && this.session) await this.lockHere();
    }, { save: () => this.worker.paySettingsLoad() });
  }

  /** What an unlock came back with: in, wrong with tries left, or removed. */
  private async afterUnlock(result: LockOpenResult): Promise<void> {
    this.busy = false;
    const chosen = this.pendingSwitch;
    if (result.ok && chosen && chosen !== result.everydayPublicKey) {
      // It was opened to switch to another account: the lock is open now, so that is done.
      this.lock = await this.worker.lockStatus();
      if (result.everydayPublicKey) await this.takeRestored({ ...result, wordsUnsaved: undefined });
      return this.switchAccount(chosen);
    }
    this.pendingSwitch = "";
    if (result.ok && result.everydayPublicKey) {
      this.lock = await this.worker.lockStatus();
      await this.takeRestored(result, true);
      // The PIN or the device's own unlock was just given: that is proof.
      this.provedAt = Date.now();
      return;
    }
    if (result.ok) {
      // Open, with nobody signed in: the accounts kept here can be chosen from.
      this.lock = await this.worker.lockStatus();
      this.goto("welcome");
      return this.refreshAccounts();
    }
    if (result.removed) {
      this.lock = null;
      this.goto("welcome");
      this.errorMessage = "Too many wrong tries. The lock and what this browser kept were removed. Sign in again the ordinary way.";
      this.render();
      return;
    }
    this.lock = await this.worker.lockStatus();
    this.errorMessage = `That didn't open it. ${result.left} ${result.left === 1 ? "try" : "tries"} left before this browser is signed out.`;
    this.render();
  }

  private async unlockWithDevice(): Promise<void> {
    if (!this.lock?.credentialId) return;
    this.errorMessage = undefined;
    const prfOutput = await askLockDevice(this.lock.credentialId);
    if (!prfOutput) {
      // Cancelled, or a device that can't: not a wrong try. The PIN is right there.
      this.errorMessage = withStoresLine("The device didn't unlock it. Use your PIN.");
      this.render();
      return;
    }
    this.setBusy(true);
    await this.afterUnlock(await this.worker.lockOpen({ prfOutput }));
  }

  private async handleUnlockSubmit(): Promise<void> {
    const pin = this.field("lockPin");
    this.errorMessage = undefined;
    this.setBusy(true);
    await this.afterUnlock(await this.worker.lockOpen({ pin }));
  }

  private async handleLockEnableSubmit(): Promise<void> {
    const pin = this.field("newLockPin");
    if (pin !== this.field("newLockPinAgain")) {
      this.errorMessage = "The two PINs are not the same.";
      this.render();
      return;
    }
    if ([...pin.normalize("NFKC")].length < 6) {
      this.errorMessage = "A PIN is at least six characters.";
      this.render();
      return;
    }
    this.errorMessage = undefined;
    this.setBusy(true);
    this.lock = await this.worker.lockEnable({ pin });
    this.busy = false;
    this.lockNote = "The lock is on. This browser asks for it each time a page is opened, and after fifteen minutes unused.";
    this.render();
  }

  private async lockAddDevice(): Promise<void> {
    this.errorMessage = undefined;
    const made = await createLockDevice();
    if (!made) {
      this.errorMessage = withStoresLine("This device or browser couldn't set that up. The PIN still works.");
      this.render();
      return;
    }
    this.lock = await this.worker.lockSetDevice(made);
    this.lockNote = "This device's own unlock opens the lock now. The PIN still does too.";
    this.render();
  }

  private renderLockButtons(): string {
    if (!this.lock) return "";
    if (this.lock.on && this.lockAsks === "asked")
      return `<p role="status">A payment is still going. It will be finished after you unlock.</p>
         <button class="secondary" type="button" data-action="lock-now-anyway">Lock now</button>
         <button class="secondary" type="button" data-action="lock-now-wait">Wait</button>`;
    if (this.lock.on && this.lockAsks === "waiting")
      return `<p role="status">Your payment is being finished first. Then BitLogin locks.</p>
         <button class="secondary" type="button" data-action="lock-now-anyway">Lock now</button>`;
    return this.lock.on
      ? `<button class="secondary" type="button" data-action="lock-now">Lock now</button>
         <button class="secondary" type="button" data-action="goto-lock-settings">Lock settings</button>`
      : `<button class="secondary" type="button" data-action="goto-lock-settings">Set up a lock</button>`;
  }

  /** A session taken up from what this browser kept: after a page load, or after an unlock. */
  private async takeRestored(result: { everydayPublicKey?: string; accountId?: string; everydayKeyDerived?: boolean; wordsUnsaved?: true }, proved = false): Promise<void> {
    if (!result.everydayPublicKey) return;
    this.session = {
      publicKey: result.everydayPublicKey,
      npub: encodeNpub(result.everydayPublicKey),
      accountId: result.accountId,
      method: "bitlogin"
    };
    this.phraseRebuildsIdentity = result.everydayKeyDerived ?? false;
    if (result.wordsUnsaved && (await this.wordsFirst(proved))) return;
    this.noteSignerClaim(this.claimSigner());
    this.takingUpKept = true;
    this.dispatchLogin();
    this.takingUpKept = false;
    this.goto("dashboard");
  }

  private async tryRestoreSession(): Promise<void> {
    try {
      const result = await this.worker.restoreSession();
      this.lock = await this.worker.lockStatus().catch(() => null);
      void this.refreshAccounts();
      // A sign-up or sign-in finished while this first look was still out (2026-11-30): that is the session, and its
      // own screens are showing. Taking it up as "kept" would put the dashboard over them, and a new account's
      // recovery phrase, shown once and kept nowhere, would never be seen.
      if (this.session) return;
      if (result.locked) {
        this.lockedWords = result.wordsUnsaved === true;
        return this.goto("unlock");
      }
      if (!result.restored || !result.everydayPublicKey) {
        // Nobody signed in here: a browser that still shows someone is put right.
        tellBrowser(null);
        return void this.openAtSignIn();
      }
      this.session = {
        publicKey: result.everydayPublicKey,
        npub: encodeNpub(result.everydayPublicKey),
        accountId: result.accountId,
        method: "bitlogin"
      };
      this.phraseRebuildsIdentity = result.everydayKeyDerived ?? false;
      if (result.wordsUnsaved && (await this.wordsFirst(false))) return;
      this.noteSignerClaim(this.claimSigner());
      this.takingUpKept = true;
      this.dispatchLogin();
      this.takingUpKept = false;
      this.goto("dashboard");
    } catch {
      // No cached session, or the worker/IndexedDB isn't available -- fall
      // through to the normal welcome screen already rendered.
      void this.openAtSignIn();
    }
  }

  /**
   * With `start="sign-in"`: from the welcome screen to the password form, its login name focused, so a headset's
   * keyboard comes up at once. Not where an account is kept here (its "Continue as" is quicker), nor once the visitor
   * has pressed anything that left the welcome screen.
   */
  private async openAtSignIn(): Promise<void> {
    if (!this.startAtSignIn || this.session || this.screen !== "welcome") return;
    await this.refreshAccounts();
    if (this.accounts.length > 0 || this.session || this.screen !== "welcome") return;
    this.goto("login");
    this.root.querySelector<HTMLInputElement>("#loginName")?.focus();
  }

  /**
   * Asks the platform once whether a passkey can be used here, then shows or keeps hidden the passkey ways already
   * drawn. Not by drawing the screen again: that would empty a field being typed in.
   */
  private async askPasskeyHere(): Promise<void> {
    this.passkeyHere = await passkeyAvailable();
    for (const element of this.root.querySelectorAll<HTMLElement>("[data-passkey-here]")) element.hidden = !this.passkeyHere;
  }

  /**
   * Shared by the login form and the "continue anyway" rollback-confirmation step so both
   * paths grant a session identically -- claimSigner() and the bitlogin-login event only ever
   * fire once a RollbackDetectedError (if any) has been resolved one way or the other.
   */
  private async attemptLogin(loginName: string, password: string, acknowledgeRollback = false): Promise<void> {
    this.setBusy(true);
    try {
      const result = await this.worker.login({ loginName, password, acknowledgeRollback });
      this.loginName = loginName;
      this.session = { publicKey: result.everydayPublicKey, npub: encodeNpub(result.everydayPublicKey), accountId: result.accountId, method: "bitlogin" };
      this.sessionWarnings = [result.rollbackWarning, result.relayDisagreementWarning].filter((w): w is string => !!w);
      this.phraseRebuildsIdentity = result.everydayKeyDerived;
      if (await this.wordsFirst(true)) return void (this.busy = false, this.render());
      this.busy = false;
      this.noteSignerClaim(this.claimSigner());
      this.dispatchLogin();
      this.flashSuccess("dashboard", "Signed in");
      void this.offerToSaveCredential(loginName, password);
    } catch (err) {
      if (err instanceof Error && err.name === "RollbackDetectedError") {
        this.pendingRollback = { kind: "login", loginName, password };
        this.rollbackMessage = err.message;
        this.busy = false;
        this.goto("rollback-confirm");
        return;
      }
      if (this.slowRelays(err, () => this.attemptLogin(loginName, password, acknowledgeRollback))) return;
      this.fail(err);
    }
  }

  private async handleRollbackContinue(): Promise<void> {
    const pending = this.pendingRollback;
    this.pendingRollback = null;
    if (!pending) {
      this.goto("welcome");
      return;
    }
    if (pending.kind === "login") {
      await this.attemptLogin(pending.loginName, pending.password, true);
    } else {
      await this.attemptChangePassword(pending.oldPassword, pending.newPassword, true);
    }
  }

  private async handleRecoverPhraseSubmit(): Promise<void> {
    await this.recoverFromPhrase(phraseTyped(this.field("phrase")));
  }

  /** Recover with a phrase: again on Try again. */
  private async recoverFromPhrase(phrase: string): Promise<void> {
    this.setBusy(true);
    let result: RecoverResult;
    try {
      result = await this.worker.recover({ phrase, offlineExportFile: this.offlineExportFile ?? undefined });
    } catch (err) {
      // Some relays didn't answer: try again first; the rebuild only as a second press, never on a guess.
      if (this.slowRelays(err, () => this.recoverFromPhrase(phrase), { label: "Rebuild from your phrase anyway", run: () => this.offerRebuild(phrase, err) })) return;
      if (!(err instanceof Error) || err.name !== "AccountNotFoundError") throw err;
      return this.offerRebuild(phrase, err);
    }
    this.recoveredByRebuild = false;
    this.adoptRecoverResult(result);
  }

  /** The rebuild from the phrase, previewed first (spec §17.6). */
  private async offerRebuild(phrase: string, err: unknown): Promise<void> {
    this.setBusy(true);
    try {
      // No relay holds this account, or the person chose the rebuild where some didn't answer. If its identity was derived from the
      // phrase, the phrase can still rebuild it (spec §17.6). The preview
      // refuses on its own when relays simply didn't answer, in which case
      // the original "not found" is the honest message.
      let preview;
      try {
        preview = await this.worker.previewPhraseRebuild({ phrase });
      } catch {
        throw err;
      }
      this.recoverPhraseInput = phrase;
      this.rebuildPreview = { npub: preview.npub, profileFound: preview.profileFound, relayListFound: preview.relayListFound };
      this.busy = false;
      this.goto("recover-rebuild");
    } catch (failed) {
      this.fail(failed);
    }
  }

  /** The user confirmed the identity shown is theirs (spec §17.6 step 3). */
  private async handleRebuildConfirm(): Promise<void> {
    if (this.busy || !this.rebuildPreview || !this.recoverPhraseInput) return;
    this.setBusy(true);
    try {
      const result = await this.worker.rebuildFromPhrase({ phrase: this.recoverPhraseInput });
      this.recoveredByRebuild = true;
      this.adoptRecoverResult(result);
    } catch (err) {
      this.fail(err);
    }
  }

  private adoptRecoverResult(result: RecoverResult): void {
    this.rebuildPreview = null;
    this.recoverPhraseInput = "";
    this.recoveredPreview = {
      generalRelaysCount: result.generalRelays.length,
      dmRelaysCount: result.dmRelays.length,
      chainWarning: result.chainWarning
    };
    this.session = { publicKey: result.everydayPublicKey, npub: encodeNpub(result.everydayPublicKey), accountId: result.accountId, method: "bitlogin" };
    this.phraseRebuildsIdentity = result.everydayKeyDerived;
    // The recovery is kept first; the new password is made after, and if it can't be, the screen offers to try again.
    this.newCredentialAfterRecovery = "";
    this.busy = false;
    this.goto("recover-new-credentials");
    void this.makeCredential("recover-new-credentials");
  }

  private async handleRecoverNewCredentialsSubmit(): Promise<void> {
    const newLoginName = this.field("newLoginName").trim().toLowerCase();
    if (!isValidLoginName(newLoginName)) {
      this.errorMessage = "Login name must be 3-32 characters: a-z, 0-9, '.', '_', '-', and not start/end with punctuation.";
      this.render();
      return;
    }
    const newPassword = this.newCredentialAfterRecovery;
    if (!newPassword) return;
    this.setBusy(true);
    await this.worker.completeRecovery({ newLoginName, newPassword });
    this.loginName = newLoginName;
    this.busy = false;
    this.sessionWarnings = [];
    this.noteSignerClaim(this.claimSigner());
    this.dispatchLogin();
    this.flashSuccess("dashboard", "Account recovered");
    void this.offerToSaveCredential(newLoginName, newPassword);
  }

  private async handleChangePasswordSubmit(): Promise<void> {
    const oldPassword = this.field("oldPassword");
    const newPassword = this.changePasswordNewCredential;
    if (!newPassword) return;
    this.changePasswordName = this.field("username").trim().toLowerCase();
    if (!isValidLoginName(this.changePasswordName)) {
      this.errorMessage = "Type the login name you sign in with.";
      this.render();
      return;
    }
    await this.attemptChangePassword(oldPassword, newPassword);
  }

  /** Shared by the rotation form and the "continue anyway" rollback-confirmation step; see attemptLogin. */
  private async attemptChangePassword(oldPassword: string, newPassword: string, acknowledgeRollback = false): Promise<void> {
    this.setBusy(true);
    try {
      await this.worker.changePassword({
        loginName: this.changePasswordName,
        oldPassword,
        newPassword,
        acknowledgeRollback
      });
      this.loginName = this.changePasswordName;
      this.busy = false;
      this.sessionWarnings = [];
      this.noteSignerClaim(this.claimSigner());
      this.flashSuccess("dashboard", "Password updated");
      void this.offerToSaveCredential(this.loginName, newPassword);
    } catch (err) {
      if (err instanceof Error && err.name === "RollbackDetectedError") {
        this.pendingRollback = { kind: "change-password", oldPassword, newPassword };
        this.rollbackMessage = err.message;
        this.busy = false;
        this.goto("rollback-confirm");
        return;
      }
      this.fail(err);
    }
  }

  /** Offers a file made here to the browser to save. Returns what lets go of it, which happens by itself too. */
  private downloadTextFile(filename: string, text: string, type: string): () => void {
    const blob = new Blob([text], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    // Not at once: Safari reads the address after the click has returned, and asks the person first (2026-12-23).
    const drop = () => {
      clearTimeout(timer);
      URL.revokeObjectURL(url);
    };
    const timer = setTimeout(drop, 60_000);
    return drop;
  }

  /** The words on this screen, saved as a text file at the person's press. Made here, and sent nowhere. */
  private handleDownloadPhrase(): void {
    if (!this.recoveryPhrase || !this.session) return;
    this.dropPhraseFile?.();
    this.dropPhraseFile = this.downloadTextFile(
      RECOVERY_FILE,
      buildRecoveryPhraseText({
        phrase: this.recoveryPhrase,
        npub: this.session.npub,
        loginName: this.phraseOfPasskey ? "" : this.loginName,
        imported: this.registeredByImport,
        savedOn: new Date()
      }),
      "text/plain"
    );
    this.phraseFileAt = performance.now();
    this.leaveSaidAt = null;
    this.render();
  }

  private async handleDownloadRecoveryExport(): Promise<void> {
    const file = await this.worker.buildRecoveryExport();
    this.downloadTextFile("bitlogin-recovery-export.json", JSON.stringify(file, null, 2), "application/json");
  }

  /** Saves the key already revealed on screen; never fetches it on its own. */
  private handleDownloadKeyBackup(): void {
    if (!this.exportedNsec || !this.session) return;
    this.downloadTextFile(
      "bitlogin-private-key.txt",
      buildKeyBackupText({ npub: this.session.npub, nsec: this.exportedNsec, createdAt: new Date() }),
      "text/plain"
    );
  }

  /** Runs the replica health check (§24.4) and shows it. Only ever started by
   *  the user: it opens a connection to every vault relay. */
  private async loadReplicaHealth(): Promise<void> {
    if (this.replicaHealthBusy) return;
    this.replicaHealth = null;
    this.replicaRepairNote = "";
    this.replicaRepairReplies = null;
    this.publicRelayList = null;
    this.relayTyped = "";
    // Kept from look to look, and never carried to another account.
    const of = this.session?.publicKey ?? "";
    if (of !== this.relaysNotKeptOf) this.relaysNotKept = new Map();
    this.relaysNotKeptOf = of;
    this.replicaHealthBusy = "Asking each relay for your account…";
    this.goto("health");
    await this.refreshReplicaHealth();
  }

  private async refreshReplicaHealth(): Promise<void> {
    try {
      await this.lookAgain(false);
    } catch (err) {
      this.replicaHealth = null;
      this.errorMessage = err instanceof Error ? err.message : String(err);
    }
    this.replicaHealthBusy = null;
    this.renderBehind("health");
  }

  /**
   * One press on the relays page: send first, look again, and only then stop using, so "fewer than four would keep
   * your account" is measured against what is there now. Sending needs no key: a relay keeps whichever copy is newest,
   * so it can bring back a dropped account and never roll one back (§24.4).
   */
  private async relaysWork(busy: string, work: { send?: string[]; stop?: string[]; use?: string[] }): Promise<void> {
    if (this.replicaHealthBusy) return;
    this.replicaHealthBusy = busy;
    this.replicaRepairNote = "";
    this.errorMessage = undefined;
    this.render();
    const said: string[] = [];
    try {
      if (work.send?.length) {
        this.replicaRepairReplies = (await this.worker.repairReplicas(work.send)).relays;
        await this.lookAgain();
        if (this.replicaHealth) {
          this.relaysNotKept = notKeptNow(this.relaysNotKept, this.replicaRepairReplies, this.replicaHealth);
          said.push(sentWords(work.send, this.replicaHealth));
        }
      }
      if (work.stop?.length || work.use?.length) {
        await this.worker.relaysChange({ ...(work.stop ? { stop: work.stop } : {}), ...(work.use ? { use: work.use } : {}) });
        const [one, more] = work.stop ?? [];
        if (one) said.push(more ? `You stopped using ${work.stop!.length} relays.` : `You stopped using ${relayName(one)}.`);
        await this.lookAgain();
      }
    } catch (err) {
      this.errorMessage = err instanceof Error ? err.message : String(err);
    }
    this.replicaRepairNote = said.join(" ");
    this.replicaHealthBusy = null;
    this.renderBehind("health");
  }

  private async lookAgain(say = true): Promise<void> {
    if (say) {
      this.replicaHealthBusy = "Checking again…";
      this.renderBehind("health");
    }
    this.replicaHealth = await this.worker.checkReplicaHealth();
  }

  private async handleRelayAddSubmit(): Promise<void> {
    if (this.replicaHealthBusy) return;
    this.relayTyped = this.field("relay-address").trim();
    this.replicaHealthBusy = "Trying that relay with a test record…";
    this.replicaRepairNote = "";
    this.errorMessage = undefined;
    this.render();
    try {
      await this.worker.relaysAdd(this.relayTyped);
      const url = this.relayTyped.replace(/^wss:\/\//iu, "").replace(/\/+$/u, "").toLowerCase();
      this.relayTyped = "";
      await this.lookAgain();
      // What is said of the copies is what the look found, never that they were sent.
      const there = this.replicaHealth?.relays.find((r) => r.relayUrl.replace(/^wss?:\/\//u, "") === url.replace(/^ws:\/\//u, ""));
      this.replicaRepairNote = there?.credential === "current" && there.recovery === "current" ? "Added. It passed the test, and keeps your copies now." : "Added. It passed the test, but doesn't have your copies yet.";
    } catch (err) {
      this.errorMessage = err instanceof Error ? err.message : String(err);
    }
    this.replicaHealthBusy = null;
    this.renderBehind("health");
  }

  private async relaysPublic(busy: string, ask: () => Promise<PublicRelays>, done = ""): Promise<void> {
    if (this.replicaHealthBusy) return;
    this.replicaHealthBusy = busy;
    this.replicaRepairNote = "";
    this.errorMessage = undefined;
    this.render();
    try {
      this.publicRelayList = await ask();
      this.replicaRepairNote = done;
    } catch (err) {
      this.errorMessage = err instanceof Error ? err.message : String(err);
    }
    this.replicaHealthBusy = null;
    this.renderBehind("health");
  }

  /** What this account's backups can and cannot do, from the capsule's own
   *  record of where its key came from (spec §12.1, §15.7). */
  private renderBackupAdvice(): string {
    return this.phraseRebuildsIdentity
      ? "Relays can drop an account at any time. Your recovery phrase can rebuild your identity even then. It cannot bring back saved wallet connections; the recovery export file keeps those."
      : "Relays can drop an account at any time, and this account's key is not contained in its recovery phrase (it was imported, or the account predates phrase-derived keys). Keep your recovery phrase <strong>and</strong> your private key: the phrase only works while a relay, or your recovery export file, still holds the account.";
  }

  /** The two ways on from the phrase: a file of it, or written down and three words asked. */
  /** What signing out loses, said after the first press. Below the button: above it, what is pressed next would move. */
  private renderLeaveSaid(instead: string): string {
    return this.leaveSaidAt === null ? "" : `<div class="notice error" role="alert" data-leave-said>Your 12 words aren't saved yet, and signing out would take them off this browser for good. ${instead}, press sign out again.</div>`;
  }

  /** The way out of a new account's last steps, below the ways on: quiet, and asked twice (logout). */
  private renderLeaveStep(): string {
    return `<button class="link" type="button" data-action="logout" ${this.signingOut ? "disabled" : ""}>${this.signingOut ? this.signingOutWords() : "Sign out"}</button>
          ${this.renderLeaveSaid("Save them first. If you don't want this account")}`;
  }

  private renderPhraseWays(): string {
    if (this.phraseFileAt !== null) {
      return `
          <div class="notice info" role="status" data-phrase-file><strong>Open the file and check that you can read your 12 words.</strong> It's called ${RECOVERY_FILE}. Then keep it somewhere safe: anyone who reads it can take over your account.</div>
          <button class="primary" type="button" data-action="phrase-file-read">I can read them, continue</button>
          <button class="secondary" type="button" data-action="download-phrase">Download again</button>
          <button class="link" type="button" data-action="goto-verify-phrase">I'll write them down instead</button>`;
    }
    // In a headset the file would stay in the headset, so writing down comes first there.
    const file = (kind: string) => `<button class="${kind}" type="button" data-action="download-phrase">Download as a text file</button>`;
    const byHand = (kind: string) => `<button class="${kind}" type="button" data-action="goto-verify-phrase">I'll write them down</button>`;
    return this.phoneFirst
      ? `${byHand("primary")}${file("secondary")}<p class="small">A file you download here stays in this headset.</p>`
      : `${file("primary")}${byHand("secondary")}`;
  }

  /** One relay: a line, and more once it is opened. The button that mends it stays in sight. */
  private renderRelayRow(row: RelayRow, action: "stop" | "use", inSight: boolean): string {
    const button = `<button class="relay-act" type="button" data-action="relays-${action}" data-relay="${escapeHtml(row.url)}" ${this.replicaHealthBusy ? "disabled" : ""} aria-label="${action === "stop" ? "Stop using" : "Use"} ${escapeHtml(row.name)}${action === "use" ? " again" : ""}">${action === "stop" ? "Stop using" : "Use again"}</button>`;
    const line = `<span class="relay-name">${escapeHtml(row.name)}</span>${row.says ? `<span class="relay-says">${escapeHtml(row.says)}</span>` : ""}`;
    const more = row.technical.map((text) => `<p>${escapeHtml(text)}</p>`).join("");
    return `
      <li class="relay-row">
        ${more ? `<details class="relay-more"><summary>${line}</summary>${more}${inSight ? "" : button}</details>` : `<div class="relay-line">${line}</div>`}
        ${inSight ? button : ""}
      </li>`;
  }

  /** Your relays (docs/relays.md): the answer, then what can be done about it. */
  private renderReplicaHealth(): string {
    const busy = this.replicaHealthBusy;
    const result = this.replicaHealth;
    const off = busy ? "disabled" : "";
    const working = busy ? `<p class="sub" role="status"><span class="spinner"></span>${escapeHtml(busy)}</p>` : "";
    const said = this.replicaRepairNote ? `<p class="relays-said" role="status">${escapeHtml(this.replicaRepairNote)}</p>` : "";
    const backupReminder = `<div class="notice info">${this.renderBackupAdvice()} <button class="link-inline" type="button" data-action="goto-export">Open Export identity</button></div>`;
    const again = `<button class="secondary" type="button" data-action="health-recheck" ${off}>Check again</button>`;
    const head = this.renderScreenHead("Your relays", "goto-dashboard");
    if (!result) return `${head}${working}${this.renderError()}${said}${busy ? "" : again}${backupReminder}`;

    const answer = relaysAnswer(result);
    const verdict = `<div class="relays-answer ${answer.level}"><strong>${escapeHtml(answer.headline)}</strong><span>${escapeHtml(answer.detail)}</span></div>`;
    const top = `${head}${verdict}${working}${this.renderError()}${said}`;
    if (answer.level === "unknown" || answer.level === "stale") return `${top}${again}${backupReminder}`;

    const groups = relayGroups(result, this.replicaRepairReplies, this.relaysNotKept);
    const tidy = tidyUp(groups);
    const send = groups.missing.map((row) => row.url);
    const sendButton =
      send.length > 0
        ? `<button class="${tidy || answer.level === "safe" ? "secondary" : "primary"}" type="button" data-action="relays-send" data-relays="${escapeHtml(send.join(" "))}" ${off}>${send.length === 1 ? "Send your account to this one" : `Send your account to these ${send.length}`}</button>`
        : "";
    // Too few copies, or none: the button that mends it comes before anything else on the page.
    const urgent = !tidy && (answer.level === "gone" || answer.level === "danger") ? sendButton : "";
    const list = (rows: RelayRow[], sight: (row: RelayRow) => boolean) => `<ul class="relay-list">${rows.map((row) => this.renderRelayRow(row, "stop", sight(row))).join("")}</ul>`;
    const listed = this.publicRelayList;
    const names = (urls: string[]) => escapeHtml(urls.map(relayName).join(", "));
    // What the list is for stays above it, opened or not.
    const publicPart = `<p>Other Nostr apps read this to find your posts. A short list can make them faster.</p>${!listed
      ? `<button class="secondary" type="button" data-action="relays-public" ${off}>Show my public list</button>`
      : listed.now.length === 0
        ? `<p>You have no public list, or no relay answered with it.</p>`
        : listed.short
          ? `<p><strong>Now (${listed.now.length}):</strong> ${names(listed.now)}</p><p><strong>Shorter list (${listed.short.length}):</strong> ${names(listed.short)}</p>${listed.yours > 0 ? `<p>${listed.yours} you added ${listed.yours === 1 ? "stays" : "stay"}.</p>` : ""}<p>Posts that are only on a relay left out can be harder to find.</p><button class="secondary" type="button" data-action="relays-public-save" ${off}>Publish the shorter list</button>`
          : `<p><strong>Now (${listed.now.length}):</strong> ${names(listed.now)}</p><p>There is nothing to shorten.</p>`}`;
    return `
      ${top}
      ${urgent}
      ${tidy ? `<button class="primary" type="button" data-action="relays-tidy" ${off}>${escapeHtml(tidy.words)}</button>` : ""}
      ${groups.missing.length > 0 ? `<section class="relay-group"><h3>Missing a copy</h3>${list(groups.missing, () => false)}${urgent ? "" : sendButton}</section>` : ""}
      ${groups.later.length > 0 ? `<p class="small">BitRelay has no room for a copy today. BitLogin tries again another day.</p>` : ""}
      ${groups.notWorking.length > 0 ? `<section class="relay-group"><h3>Trouble right now</h3>${list(groups.notWorking, (row) => row.advised)}</section>` : ""}
      ${groups.keeping.length > 0 ? `<details class="relay-fold"><summary>Keeping your account <span>${groups.keeping.length}</span></summary>${list(groups.keeping.map((row) => ({ ...row, says: "" })), () => false)}</details>` : ""}
      ${
        result.stopped.length > 0
          ? `<details class="relay-fold"><summary>You stopped using <span>${result.stopped.length}</span></summary><ul class="relay-list">${result.stopped
              .map((url) => this.renderRelayRow({ url, name: relayName(url), says: "Gets no new copies", advised: false, technical: [] }, "use", true))
              .join("")}</ul><p>If you change your password, these still get one note that ends the old one.</p></details>`
          : ""
      }
      <details class="relay-fold"${this.relayTyped ? " open" : ""}>
        <summary>Add a relay</summary>
        <form data-form="relays-add" autocomplete="off">
          <label for="relay-address">Its address</label>
          <input id="relay-address" name="relay-address" type="text" inputmode="url" autocapitalize="none" spellcheck="false" placeholder="wss://relay.example" value="${escapeHtml(this.relayTyped)}" ${off}>
          <button class="secondary" type="submit" ${off}>Test it and add it</button>
        </form>
        <p>A new device doesn't look there when you sign in, so it counts as an extra copy.</p>
        <p>It's tried first with a sealed test record, which has nothing of yours in it.</p>
      </details>
      <details class="relay-fold"${listed ? " open" : ""}><summary>Your public list of relays</summary>${publicPart}</details>
      <p class="small">When you stop using a relay, it gets no new copies of your account. A new device still looks there when you sign in, so an old copy can be found.</p>
      ${again}
      <p class="small">Checked at ${escapeHtml(new Date(result.checkedAt * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }))}.</p>
      ${backupReminder}
    `;
  }

  private async handleSignTestEvent(): Promise<void> {
    // this.signEvent, not this.worker.signEvent: routes to the extension for a NIP-07 session.
    try {
      const event = await this.signEvent({ kind: 1, content: `Hello from BitLogin at ${new Date().toISOString()}` });
      this.lastSignedEventJson = JSON.stringify(event, null, 2);
      this.render();
    } catch (err) {
      // An extension can decline or time out where the worker path couldn't (§LM4).
      this.fail(err);
    }
  }

  private async handleRevealNsec(): Promise<void> {
    if (this.hasAttribute("fresh-secrets") && Date.now() - this.provedAt > 5 * 60_000) {
      this.revealNeedsProof = true;
      this.render();
      return;
    }
    this.revealNeedsProof = false;
    const { nsec } = await this.worker.exportIdentity();
    this.exportedNsec = nsec;
    this.render();
  }

  /**
   * A redraw nobody pressed for, on these screens only: it waits for a press in hand, which it would lose
   * (heldPress.ts), and the button in focus stays in focus. Never for a screen that asks for a yes to something: a
   * question that has changed is drawn at once, and a press on the old one is lost (heldPress.test.ts keeps the list).
   */
  private renderBehind(...screens: Screen[]): void {
    const draw = () => {
      if (screens.includes(this.screen)) keepFocus(this.root, () => this.render());
    };
    if (this.presses) this.presses.redraw(draw);
    else draw();
  }

  private render(): void {
    const successOverlay = this.pendingSuccessLabel ? this.renderSuccessOverlay(this.pendingSuccessLabel) : "";
    this.root.innerHTML = `<div class="card">${this.renderScreen()}${successOverlay}</div>`;
    // One thing being done, rather than the account or the first screen: BitLogin's panel then shows nothing beside it.
    this.toggleAttribute("data-alone", (this.screen !== "dashboard" && this.screen !== "welcome") || this.leaveSaidAt !== null);
    // A picture that can't be fetched (it is gone, or the host page's policy forbids it) gives way to a letter.
    for (const img of this.root.querySelectorAll<HTMLImageElement>("img[data-avatar]")) {
      img.addEventListener("error", () => img.replaceWith(document.createTextNode(img.dataset.avatar ?? "?")), { once: true });
    }
    this.exposeParts();
    const offer = this.screen === "phone" ? this.phoneOffer : null;
    this.sayCode(!!offer && (!offer.scanned || offer.number !== undefined));
  }

  /**
   * What a press at the foot of a long view brings ("Sign out", or a view from the account's list), seen and heard by
   * whoever pressed it: what takes its place begins above it, and the button that had the focus is gone.
   */
  private inSight(): void {
    const card = this.root.querySelector(".card");
    if (!card) return;
    const heading = card.querySelector<HTMLElement>("h2");
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
    // Clear of a bar the page keeps at its top, too (scroll-margin-top in styles.ts).
    if (card.getBoundingClientRect().top < (parseFloat(getComputedStyle(card).scrollMarginTop) || 0)) card.scrollIntoView({ block: "start" });
  }

  private codeSaid = false;
  /** Said only where it changes, and taken back only by the element that said it (browserTold.ts). */
  private sayCode(shown: boolean): void {
    if (shown === this.codeSaid) return;
    this.codeSaid = shown;
    codeOnScreen(shown);
  }

  /**
   * Who is signed in, for the signed-in view: a picture (or a letter), the name from their own signed profile,
   * and the whole key. The profile is asked for once per account, behind the view; the view is drawn again when
   * it arrives. Everything from a profile is escaped, and a picture is only ever an https address the worker
   * cleaned.
   */
  /** The claim on the account page: the one-time offer, BitRelay's own disclosure to confirm, and how it went. */
  private renderBitrelay(view: EnrollView): string {
    const close = `<button class="link-inline" type="button" data-action="bitrelay-close">Close</button>`;
    switch (view.t) {
      case "offer":
        return view.once
          ? `<div class="notice info" data-bitrelay-offer>Your account can have more free storage on BitRelay, BitBlocks' own server: ${storageWords()}. <button class="link-inline" type="button" data-action="bitrelay-begin">See what it means</button> <button class="link-inline" type="button" data-action="bitrelay-not-now">Not now</button></div>`
          : "";
      case "working":
        return `<div class="notice info" data-bitrelay-working><span class="spinner"></span>Asking BitRelay…</div>`;
      case "confirm":
        return `<div class="notice info" data-bitrelay-confirm>
            <p><strong>More storage on BitRelay, free:</strong> ${escapeHtml(storageWords(view.plan.liveBytes))}. ${STORAGE_WHO}</p>
            <p class="small" style="white-space:pre-wrap" data-bitrelay-disclosure>${escapeHtml(view.disclosure)}</p>
            ${
              view.keySaved
                ? `<label class="checkbox-row"><input type="checkbox" id="bitrelay-key-saved" /> I've saved this account's private key somewhere separate (from <button class="link-inline" type="button" data-action="goto-export">Export identity</button>).</label>`
                : ""
            }
            <button class="primary" type="button" data-action="bitrelay-claim">Get more storage</button>
            <button class="link-inline" type="button" data-action="bitrelay-close">Not now</button>
          </div>`;
      case "done":
        return `<div class="notice info" data-bitrelay-done>Done: your account has more storage on BitRelay. ${close}</div>`;
      case "later":
        return `<div class="notice info" data-bitrelay-later>BitRelay is taking no more claims today. Your yes is kept, and the storage is added on a later visit; nothing is lost. ${close}</div>`;
      case "clock":
        return `<div class="notice warn" data-bitrelay-clock>BitRelay says this device's clock looks wrong. Set the date and time to automatic, then try again. <button class="link-inline" type="button" data-action="bitrelay-begin">Try again</button></div>`;
      case "unavailable":
        return `<div class="notice warn" data-bitrelay-unavailable>BitRelay didn't answer. Your account is fine; you can try again later. ${close}</div>`;
      default:
        return "";
    }
  }

  private renderWho(): string {
    const session = this.session;
    if (!session) return "";
    if (session.method === "bitlogin" && this.profileAsked !== session.publicKey) {
      this.profileAsked = session.publicKey;
      void this.fetchProfile(session.publicKey);
    }
    const found = this.profile?.pubkey === session.publicKey ? this.profile.found : null;
    const name = found?.name || (session.method === "bitlogin" ? this.loginName : "") || "";
    const picture = this.renderAvatar(name, found?.picture);
    return `
      <div class="who">
        <span class="who-pic" aria-hidden="true">${picture}</span>
        <div class="who-text">
          ${name ? `<p class="who-name">${escapeHtml(name)}</p>` : ""}
          ${found?.about ? `<p class="small who-about">${escapeHtml(found.about)}</p>` : ""}
          <p class="pubkey">${escapeHtml(session.npub)}</p>
        </div>
      </div>`;
  }

  /** The name shown for this account: its profile's, or the login name it was signed in with. */
  private shownName(pubkey: string): string {
    const found = this.profile?.pubkey === pubkey ? this.profile.found : null;
    return found?.name || (this.session?.method === "bitlogin" ? this.loginName : "") || "";
  }

  private async fetchProfile(pubkey: string): Promise<void> {
    try {
      const found = (await this.worker.loadProfile({})).profile ?? null;
      // Signed out, or signed in as someone else, while relays were answering: it is not theirs to show.
      if (this.session?.publicKey !== pubkey) return;
      this.profile = { pubkey, found };
      if (found?.name || found?.picture) tellBrowser(pubkey, { name: found.name || this.shownName(pubkey), picture: found.picture });
      if (found) this.renderBehind("dashboard");
    } catch {
      // No relay answered, or the worker is locked: the key is shown without a name, and it is asked again
      // the next time someone signs in.
      if (this.profileAsked === pubkey) this.profileAsked = "";
    }
  }

  /**
   * Stamps `part` attributes onto the freshly rendered markup so a host page can
   * theme the widget through the shadow boundary with `bitlogin-auth::part(...)`
   * -- structural styling (padding, borders, shadows, layout) that the `:host`
   * CSS custom properties (see styles.ts) can't reach. Custom properties remain
   * the first tool for colours/radius/font; parts are the escape hatch for
   * matching a host design system without the widget looking pasted in.
   *
   * Done here, once per render, rather than inline on ~60 rendered elements:
   * the markup is regenerated on every render(), and mapping by existing class
   * keeps new buttons/notices exposed automatically instead of drifting. The
   * exposed set is a documented contract (README "Theming") -- keep the names
   * stable. Purely decorative nodes (success overlay, spinner) stay unexposed.
   */
  private exposeParts(): void {
    const set = (el: Element, ...parts: string[]) => el.setAttribute("part", parts.join(" "));

    const card = this.root.querySelector(".card");
    if (card) set(card, "card");

    this.root.querySelectorAll("button, a").forEach((el) => {
      if (el.classList.contains("primary")) set(el, "button", "button-primary");
      else if (el.classList.contains("secondary")) set(el, "button", "button-secondary");
      else if (el.classList.contains("link") || el.classList.contains("link-inline")) set(el, "link");
      else set(el, "button");
    });

    this.root.querySelectorAll("input").forEach((el) => {
      set(el, el.type === "checkbox" ? "checkbox" : "input");
    });

    this.root.querySelectorAll("h2").forEach((el) => set(el, "heading"));
    this.root.querySelectorAll(".sub, .small, .field-hint").forEach((el) => set(el, "text"));

    this.root.querySelectorAll(".notice").forEach((el) => {
      const variant = el.classList.contains("warn")
        ? "notice-warn"
        : el.classList.contains("error")
          ? "notice-error"
          : el.classList.contains("info")
            ? "notice-info"
            : null;
      if (variant) set(el, "notice", variant);
      else set(el, "notice");
    });
  }

  private renderSuccessOverlay(label: string): string {
    return `
      <div class="success-overlay" data-success-overlay>
        <span class="success-stamp">
          <svg viewBox="0 0 64 64" aria-hidden="true">
            <defs>
              <linearGradient id="bl-success-brass" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stop-color="#e6c481" />
                <stop offset="1" stop-color="#b3924a" />
              </linearGradient>
            </defs>
            <circle cx="32" cy="32" r="21" fill="none" stroke="url(#bl-success-brass)" stroke-width="2.5" />
            <path d="M27 32.5l3.6 3.6L38 28.2" fill="none" stroke="url(#bl-success-brass)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </span>
        <p class="success-label">${escapeHtml(label)}</p>
      </div>
    `;
  }

  /**
   * Navigates to `screen` and briefly stamps it with the same brass-ring-and-checkmark mark
   * used in the logo, for the handful of moments that are a genuine security-relevant success
   * -- signing in, creating an account, recovering one, or rotating a password -- rather than
   * every validation step or navigation. It covers the screen for 0.3 s and fades in 0.2 s
   * (styles.ts), and takes every press until it is gone: a button that can't be seen isn't
   * pressed. A JS timer (not just the CSS animation) guarantees it's removed.
   */
  private flashSuccess(screen: Screen, label: string): void {
    this.goto(screen);
    if (this.successDismissTimer !== null) clearTimeout(this.successDismissTimer);
    this.pendingSuccessLabel = label;
    this.render();
    this.successDismissTimer = setTimeout(() => {
      this.pendingSuccessLabel = null;
      this.successDismissTimer = null;
      this.root.querySelector("[data-success-overlay]")?.remove();
    }, window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? SUCCESS_STILL_MS : SUCCESS_MS);
  }

  /** Screen header with an icon back button, replacing the dangling "Back"
   *  link every pre-auth screen used to end with -- back navigation belongs
   *  where the eye starts, not after the form. */
  private renderScreenHead(title: string, backAction = "goto-welcome"): string {
    return `
      <div class="screen-head">
        <button class="icon-back" type="button" data-action="${backAction}" aria-label="Back">${CHEVRON_LEFT}</button>
        <h2>${title}</h2>
      </div>`;
  }

  private renderError(): string {
    return this.errorMessage ? `<div class="notice error">${escapeHtml(this.errorMessage)}</div>` : "";
  }

  private renderWarnings(): string {
    return this.sessionWarnings.map((w) => `<div class="notice warn">${escapeHtml(w)}</div>`).join("");
  }

  /** The widget's own brand lockup (mark + wordmark), inlined as vector paths rather than
   * relying on the host page having loaded any particular font -- shown once, on the
   * welcome screen, as the widget's one branding moment. */
  private renderBrandLockup(): string {
    return `<svg class="brand-lockup" xmlns="http://www.w3.org/2000/svg" viewBox="0 -74.8 511.6 103.3" role="img" aria-label="BitLogin"> <defs> <linearGradient id="bl-lockup-seal" x1="0" y1="0" x2="1" y2="1"> <stop offset="0" stop-color="#8368ff" /> <stop offset="1" stop-color="#6a4de8" /> </linearGradient> <linearGradient id="bl-lockup-brass" x1="0" y1="0" x2="1" y2="1"> <stop offset="0" stop-color="#e6c481" /> <stop offset="1" stop-color="#b3924a" /> </linearGradient> </defs> <g transform="translate(0 -61.88) scale(1.3496)"> <circle cx="32" cy="32" r="21" fill="none" stroke="url(#bl-lockup-brass)" stroke-width="2.5" /> <circle cx="32" cy="32" r="14.5" fill="url(#bl-lockup-seal)" /> <path d="M27 32.5l3.6 3.6L38 28.2" fill="none" stroke="url(#bl-lockup-brass)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" /> </g> <g transform="translate(92.50 0)"> <path d="M68.55 -16.85Q68.55 -9.4 62.13 -4.7Q55.7 0 42.85 0L8.2 0Q6.65 0 5.93 -0.62Q5.2 -1.25 5.2 -2.3Q5.2 -4.2 7.3 -4.85L10.15 -5.5Q11.4 -5.85 12.03 -6.55Q12.65 -7.25 12.65 -8.35L12.65 -61.65Q12.65 -62.75 12.03 -63.45Q11.4 -64.15 10.15 -64.5L7.3 -65.15Q5.2 -65.8 5.2 -67.7Q5.2 -68.8 5.93 -69.4Q6.65 -70 8.2 -70L35.2 -70Q44.5 -70 51.08 -67.45Q57.65 -64.9 61.1 -60.37Q64.55 -55.85 64.55 -49.8Q64.55 -44.75 61.73 -40.8Q58.9 -36.85 53.35 -34.58Q47.8 -32.3 39.65 -32.3L42.45 -33.85Q50.4 -33.85 56.25 -31.67Q62.1 -29.5 65.33 -25.67Q68.55 -21.85 68.55 -16.85ZM37.15 -30.45L23.8 -30.45L23.8 -34.5L35.9 -34.5Q40.35 -34.5 43.45 -36.18Q46.55 -37.85 48.15 -41.1Q49.75 -44.35 49.75 -49Q49.75 -53.95 47.78 -57.62Q45.8 -61.3 42 -63.35Q38.2 -65.4 32.7 -65.4L28.15 -65.4L28.15 -9.45Q28.15 -7 29.68 -5.8Q31.2 -4.6 34.15 -4.6L39.45 -4.6Q43.9 -4.6 46.93 -6.15Q49.95 -7.7 51.5 -10.57Q53.05 -13.45 53.05 -17.25Q53.05 -23.25 48.98 -26.85Q44.9 -30.45 37.15 -30.45ZM94.5 -45.1L94.5 -8Q94.5 -6.45 94.93 -5.72Q95.35 -5 96.25 -4.7L98.15 -4.2Q99.1 -3.9 99.55 -3.37Q100 -2.85 100 -2.05Q100 -1.1 99.35 -0.55Q98.7 0 97.25 0L77.55 0Q76.15 0 75.5 -0.55Q74.85 -1.1 74.85 -2.05Q74.85 -2.8 75.3 -3.32Q75.75 -3.85 76.7 -4.2L78.65 -4.7Q79.55 -5.05 79.98 -5.75Q80.4 -6.45 80.4 -8L80.4 -36.65Q80.4 -37.95 80.03 -38.5Q79.65 -39.05 78.8 -39.2L76.15 -39.4Q75.25 -39.6 74.85 -40.05Q74.45 -40.5 74.45 -41.2Q74.45 -42.05 74.93 -42.55Q75.4 -43.05 76.75 -43.55L86.05 -46.95Q88 -47.65 89.18 -47.95Q90.35 -48.25 91.15 -48.25Q92.85 -48.25 93.68 -47.37Q94.5 -46.5 94.5 -45.1ZM86.35 -55.9Q82.35 -55.9 79.93 -57.97Q77.5 -60.05 77.5 -63.4Q77.5 -66.75 79.93 -68.78Q82.35 -70.8 86.35 -70.8Q90.4 -70.8 92.83 -68.78Q95.25 -66.75 95.25 -63.4Q95.25 -60.05 92.83 -57.97Q90.4 -55.9 86.35 -55.9ZM108.9 -42.45L106.6 -43.15Q105.4 -43.55 104.9 -44.07Q104.4 -44.6 104.4 -45.3Q104.4 -46.3 105.08 -46.82Q105.75 -47.35 106.9 -47.35L109.95 -47.35Q111.15 -47.35 111.95 -47.8Q112.75 -48.25 113.6 -49.4L119.05 -57.05Q120.1 -58.35 121.05 -58.95Q122 -59.55 122.95 -59.55Q124 -59.55 124.6 -58.9Q125.2 -58.25 125.2 -57L125.2 -14.25Q125.2 -10.75 126.58 -8.9Q127.95 -7.05 130.4 -7.05Q132.25 -7.05 133.28 -7.77Q134.3 -8.5 134.9 -9.45Q135.5 -10.4 136.08 -11.12Q136.65 -11.85 137.55 -11.9Q138.3 -11.9 138.73 -11.4Q139.15 -10.9 139.15 -9.75Q139.1 -6.9 137.28 -4.45Q135.45 -2 132.2 -0.47Q128.95 1.05 124.8 1.05Q118.4 1.05 114.78 -2.18Q111.15 -5.4 111.15 -11.9L111.15 -39.5Q111.15 -40.8 110.63 -41.42Q110.1 -42.05 108.9 -42.45ZM119.65 -42.4L119.65 -47.35L136.2 -47.35Q137.35 -47.35 138.03 -46.87Q138.7 -46.4 138.7 -45.5Q138.7 -44.2 137.4 -43.3Q136.1 -42.4 133.2 -42.4ZM174.95 -65.15L172.1 -64.5Q170.9 -64.15 170.25 -63.45Q169.6 -62.75 169.6 -61.65L169.6 -8.55Q169.6 -6.65 170.7 -5.82Q171.8 -5 174.05 -5L182.35 -5Q185.2 -5 187.2 -5.77Q189.2 -6.55 190.8 -8.5Q192.4 -10.45 194.05 -14.05L197.05 -20.95Q197.65 -22.2 198.53 -22.62Q199.4 -23.05 200.55 -22.75Q201.75 -22.45 202.25 -21.62Q202.75 -20.8 202.35 -19.4L197.85 -1.8Q197.3 0.05 196.48 0.95Q195.65 1.85 194.05 1.85Q193 1.85 191.98 1.4Q190.95 0.95 189.73 0.48Q188.5 0 186.65 0L149.7 0Q148.15 0 147.43 -0.62Q146.7 -1.25 146.7 -2.3Q146.7 -4.2 148.8 -4.85L151.65 -5.5Q152.85 -5.85 153.5 -6.55Q154.15 -7.25 154.15 -8.35L154.15 -61.65Q154.15 -62.75 153.5 -63.45Q152.85 -64.15 151.65 -64.5L148.8 -65.15Q146.7 -65.8 146.7 -67.7Q146.7 -68.8 147.43 -69.4Q148.15 -70 149.7 -70L174.05 -70Q175.6 -70 176.33 -69.4Q177.05 -68.8 177.05 -67.7Q177.05 -65.8 174.95 -65.15ZM234.65 -48.5Q242.4 -48.5 248.25 -45.35Q254.1 -42.2 257.38 -36.58Q260.65 -30.95 260.65 -23.5Q260.65 -16.45 257.27 -10.85Q253.9 -5.25 247.95 -2Q242 1.25 234.15 1.25Q226.45 1.25 220.63 -1.95Q214.8 -5.15 211.5 -10.77Q208.2 -16.4 208.2 -23.75Q208.2 -30.9 211.58 -36.47Q214.95 -42.05 220.9 -45.28Q226.85 -48.5 234.65 -48.5ZM238.2 -4Q241.6 -4.5 243.68 -7.12Q245.75 -9.75 246.33 -14.35Q246.9 -18.95 245.7 -25.4Q244.55 -31.85 242.35 -36.02Q240.15 -40.2 237.15 -42.05Q234.15 -43.9 230.65 -43.3Q227.2 -42.75 225.13 -40.12Q223.05 -37.5 222.53 -32.93Q222 -28.35 223.15 -21.85Q224.3 -15.45 226.5 -11.27Q228.7 -7.1 231.7 -5.25Q234.7 -3.4 238.2 -4ZM299.9 -4.6Q292.95 -5.6 289.83 -6.37Q286.7 -7.15 285.9 -7.85Q285.1 -8.55 285.1 -9.3Q285.1 -10.1 285.75 -10.8Q286.4 -11.5 287.9 -12.15L286.85 -12.95Q281.9 -12.45 279.08 -11.12Q276.25 -9.8 275.08 -7.95Q273.9 -6.1 273.9 -4Q273.9 -1.6 275.33 0.1Q276.75 1.8 280.65 3.13Q284.55 4.45 292.05 5.55Q298.15 6.45 301.55 7.48Q304.95 8.5 306.3 9.8Q307.65 11.1 307.65 12.85Q307.65 15.05 306.25 16.63Q304.85 18.2 301.8 19.03Q298.75 19.85 293.7 19.85Q284.9 19.85 281.35 17.23Q277.8 14.6 277.8 10.3Q277.8 7.95 279.77 6.08Q281.75 4.2 285.5 3.6L284.7 2.1Q274.75 3.3 270.9 6.35Q267.05 9.4 267.05 13.35Q267.05 16.55 269.35 19.08Q271.65 21.6 276.97 23.05Q282.3 24.5 291.35 24.5Q305.3 24.5 312.68 20.13Q320.05 15.75 320.05 8.9Q320.05 5.15 318.13 2.5Q316.2 -0.15 311.77 -1.87Q307.35 -3.6 299.9 -4.6ZM301.05 -43.3L304.3 -42.85Q306.15 -46.5 307.35 -47.75Q308.55 -49 310.15 -49Q311.6 -49 312.43 -48.28Q313.25 -47.55 313.9 -46.6Q314.55 -45.65 315.45 -44.92Q316.35 -44.2 317.95 -44.2Q320.25 -44.2 321.6 -45.87Q322.95 -47.55 322.95 -50.3Q322.95 -53.4 320.95 -55.17Q318.95 -56.95 315.8 -56.95Q311.95 -56.95 308.52 -54.42Q305.1 -51.9 302.75 -46.8ZM315.9 -30.45Q315.9 -35.5 313.13 -39.58Q310.35 -43.65 305.23 -46Q300.1 -48.35 293 -48.35Q285.7 -48.35 280.22 -45.9Q274.75 -43.45 271.72 -39.08Q268.7 -34.7 268.7 -28.9Q268.7 -23.85 271.47 -19.78Q274.25 -15.7 279.4 -13.35Q284.55 -11 291.65 -11Q298.95 -11 304.43 -13.45Q309.9 -15.9 312.9 -20.28Q315.9 -24.65 315.9 -30.45ZM290.5 -44.1Q294.8 -44.4 297.55 -40.7Q300.3 -37 301.1 -30Q301.9 -23.15 300.08 -19.45Q298.25 -15.75 294.1 -15.45Q291.25 -15.3 289.05 -16.87Q286.85 -18.45 285.45 -21.67Q284.05 -24.9 283.5 -29.55Q283 -34.15 283.63 -37.3Q284.25 -40.45 286 -42.17Q287.75 -43.9 290.5 -44.1ZM345.55 -45.1L345.55 -8Q345.55 -6.45 345.98 -5.72Q346.4 -5 347.3 -4.7L349.2 -4.2Q350.15 -3.9 350.6 -3.37Q351.05 -2.85 351.05 -2.05Q351.05 -1.1 350.4 -0.55Q349.75 0 348.3 0L328.6 0Q327.2 0 326.55 -0.55Q325.9 -1.1 325.9 -2.05Q325.9 -2.8 326.35 -3.32Q326.8 -3.85 327.75 -4.2L329.7 -4.7Q330.6 -5.05 331.03 -5.75Q331.45 -6.45 331.45 -8L331.45 -36.65Q331.45 -37.95 331.08 -38.5Q330.7 -39.05 329.85 -39.2L327.2 -39.4Q326.3 -39.6 325.9 -40.05Q325.5 -40.5 325.5 -41.2Q325.5 -42.05 325.97 -42.55Q326.45 -43.05 327.8 -43.55L337.1 -46.95Q339.05 -47.65 340.23 -47.95Q341.4 -48.25 342.2 -48.25Q343.9 -48.25 344.73 -47.37Q345.55 -46.5 345.55 -45.1ZM337.4 -55.9Q333.4 -55.9 330.98 -57.97Q328.55 -60.05 328.55 -63.4Q328.55 -66.75 330.98 -68.78Q333.4 -70.8 337.4 -70.8Q341.45 -70.8 343.88 -68.78Q346.3 -66.75 346.3 -63.4Q346.3 -60.05 343.88 -57.97Q341.45 -55.9 337.4 -55.9ZM377.2 -45.1L377.2 -8Q377.2 -6.45 377.65 -5.75Q378.1 -5.05 379 -4.7L380.8 -4.2Q382.4 -3.55 382.4 -2.2Q382.4 0 379.6 0L360.3 0Q358.9 0 358.25 -0.55Q357.6 -1.1 357.6 -2.05Q357.6 -2.8 358.03 -3.32Q358.45 -3.85 359.4 -4.2L361.4 -4.7Q362.3 -5.05 362.73 -5.75Q363.15 -6.45 363.15 -8L363.15 -36.65Q363.15 -37.95 362.78 -38.5Q362.4 -39.05 361.55 -39.2L358.9 -39.4Q358 -39.6 357.6 -40.05Q357.2 -40.5 357.2 -41.2Q357.2 -42.05 357.67 -42.55Q358.15 -43.05 359.5 -43.55L368.8 -46.95Q370.7 -47.65 371.85 -47.95Q373 -48.25 374.05 -48.25Q375.6 -48.25 376.4 -47.37Q377.2 -46.5 377.2 -45.1ZM375.7 -33.95L373.4 -36.3L375.35 -38.05Q381.7 -43.85 386.42 -46.17Q391.15 -48.5 395.3 -48.5Q401.75 -48.5 405.67 -44.4Q409.6 -40.3 409.6 -33.4L409.6 -8.15Q409.6 -6.5 410.08 -5.75Q410.55 -5 411.5 -4.7L413.25 -4.2Q414.25 -3.85 414.67 -3.32Q415.1 -2.8 415.1 -2.05Q415.1 -1.1 414.45 -0.55Q413.8 0 412.4 0L393.05 0Q390.25 0 390.25 -2.2Q390.25 -3.55 391.8 -4.2L393.7 -4.7Q394.7 -5.05 395.13 -5.8Q395.55 -6.55 395.55 -8.15L395.55 -31.35Q395.55 -35.75 393.4 -37.93Q391.25 -40.1 387.65 -40.1Q385.4 -40.1 382.88 -39.05Q380.35 -38 377.7 -35.7Z" fill="currentColor" /> </g> </svg>`;
  }

  private renderScreen(): string {
    switch (this.screen) {
      case "welcome": {
        // Username/password is the primary method (§LM9.1, resolved:
        // password-first); every alternative path lives behind the collapsed
        // "More sign-in options" disclosure below the two primary buttons.
        const optionRow = (action: string, icon: string, title: string, sub: string, disabled = false) => `
          <button class="option-row" type="button" data-action="${action}" ${disabled ? "disabled" : ""}>
            <span class="option-icon">${icon}</span>
            <span class="option-text"><span>${title}</span><span class="option-sub">${sub}</span></span>
          </button>`;
        const extensionRow = detectForeignNip07Provider()
          ? optionRow(
              "extension-signin",
              OPTION_ICONS.extension,
              this.busy ? "Asking your extension…" : "Nostr extension",
              "Use the signer extension in this browser",
              this.busy
            )
          : "";
        // Passkey rail (docs/passkey-login.md): zero site setup, zero servers
        // -- the sub-label states where the custody actually lives.
        const passkeyRow = passkeySupported() && (!this.startAtSignIn || this.passkeyHere === true)
          ? optionRow(
              "goto-passkey",
              OPTION_ICONS.passkey,
              "Continue with a passkey",
              "Kept in your phone or browser's password manager"
            )
          : "";
        const optionsMenu = this.moreOptionsOpen
          ? `<div class="option-menu">
              <div class="option-group-label">Use an account you already have</div>
              ${passkeyRow}
              ${extensionRow}
              ${optionRow("goto-bunker", OPTION_ICONS.remote, "Remote signer", "Scan a code with Amber or another signer app")}
              ${optionRow("goto-import", OPTION_ICONS.importKey, "Import a Nostr key", "Stores an encrypted copy of your key on public relays")}
              ${optionRow("goto-recover", OPTION_ICONS.recover, "Recover account", "Sign back in with your 12-word recovery phrase")}
              ${optionRow("goto-restore-file", OPTION_ICONS.recover, "Restore from an export file", "Use a file you saved from BitLogin")}
            </div>`
          : "";
        return `
          ${this.renderBrandLockup()}
          ${this.startAtSignIn ? "" : `<p class="sub">One account for this site and many others. A name and a password are enough.</p>`}
          ${this.renderError()}
          ${
            this.accounts.length > 0 && !this.session
              ? `<div class="account-list" data-continue-as>
                   <p class="small">Continue as an account kept on this device:</p>
                   ${this.renderAccountRows(true)}
                 </div>
                 <div class="divider"></div>`
              : ""
          }
          ${this.phoneHere && this.phoneFirst ? `<button class="primary" type="button" data-action="goto-phone">Sign in using phone</button>` : ""}
          <button class="${this.phoneHere && this.phoneFirst ? "secondary" : "primary"}" data-action="goto-login">Sign in</button>
          ${this.phoneHere && !this.phoneFirst ? `<button class="secondary" type="button" data-action="goto-phone">Sign in using phone</button>` : ""}
          <button class="secondary" data-action="goto-create">Create account</button>
          <button class="options-toggle ${this.moreOptionsOpen ? "open" : ""}" type="button" data-action="toggle-more" aria-expanded="${this.moreOptionsOpen}">
            More sign-in options ${CHEVRON_DOWN}
          </button>
          ${optionsMenu}
        `;
      }

      case "passkey":
        return `
          ${this.renderScreenHead("Use a passkey")}
          <p class="sub">A passkey kept in your phone, browser, or security key — usually synced by your Google or Apple account. This site needs no setup and runs no server; the passkey itself unlocks your Nostr account.</p>
          ${this.renderError()}
          <button class="primary" type="button" data-action="passkey-auth" ${this.busy ? "disabled" : ""}>
            ${this.busy ? '<span class="spinner"></span>Waiting for your passkey…' : "Use my passkey"}
          </button>
          <button class="secondary" type="button" data-action="passkey-register" ${this.busy ? "disabled" : ""}>Create a new passkey</button>
          <p class="small">First time here? "Use my passkey" also works — if this passkey has no account on this site yet, you'll be taken to set one up.</p>
        `;

      case "passkey-create":
        return `
          ${this.renderScreenHead("Almost there")}
          <p class="sub">Your passkey is ready — it will unlock this account from now on, with nothing stored anywhere else. Choose how to set up the account's identity:</p>
          ${this.renderError()}
          <button class="primary" type="button" data-action="passkey-new" ${this.busy ? "disabled" : ""}>
            ${this.busy ? '<span class="spinner"></span>Creating your account…' : "Create a fresh identity"}
          </button>
          <button class="secondary" type="button" data-action="passkey-import" ${this.busy ? "disabled" : ""}>I already have a Nostr key</button>
          <p class="small">Next you'll save a 12-word recovery phrase. It's the only way back if you ever lose the passkey, so it isn't optional — and it's the same phrase that lets you take full control of this account, or leave for any other Nostr app, without losing your identity.</p>
        `;

      case "extension-confirm":
        return `
          ${this.renderScreenHead("Sign in with your extension")}
          <p class="sub">Your Nostr signer extension reports this identity:</p>
          <div class="credential-box">${escapeHtml(this.extensionPreviewNpub)}</div>
          <p>Check the account above. Your extension signs for you until you log out or leave this page.</p>
          <details class="approval-info">
            <summary>More info</summary>
            <p class="small">An extension can hold more than one identity. Your private key stays in your extension. Wallet connections, password changes and recovery require a BitLogin account.</p>
          </details>
          ${this.renderError()}
          <button class="primary" type="button" data-action="extension-continue">This is me — continue</button>
        `;

      case "phone": {
        const offer = this.phoneOffer;
        const said = this.phoneSaid ? `<p class="sub" role="status">${escapeHtml(this.phoneSaid)}</p>` : "";
        const body = offer?.scanned
          ? offer.number !== undefined
            ? `<p class="phone-number">Tap <strong data-phone-number>${showQrNumber(offer.number)}</strong> on your phone.</p>
               <p class="small">Then your phone asks whether to sign this device in. Nothing is typed here.</p>`
            : `<p class="sub"><span class="spinner"></span>Your phone shows a number in a moment.</p>`
          : this.phoneScanReady
            ? `<p class="sub">Show this device the code on your phone. On your phone, open <strong>${escapeHtml(new URL(phoneAddress(location.origin, document.documentElement.dataset.pairAt)).host)}/pair</strong> : it shows a code.</p>
               <button class="primary" type="button" data-action="phone-scan">Scan your phone's code</button>
               <details class="small other-ways" data-other-ways${this.phoneOtherOpen ? " open" : ""}>
                 <summary>Other ways to sign in</summary>
                 <button class="secondary" type="button" data-action="phone-typed">Show a code to type on your phone instead</button>
               </details>`
          : offer
          ? `<p class="sub">On your phone, scan this, or open <strong>${escapeHtml(new URL(offer.url).host)}/pair</strong> and type the code.</p>
             <div class="qr-wrap" aria-hidden="true" data-phone-url="${escapeHtml(offer.url)}">${qrSvgIfReady(offer.url, "A QR code for your phone", () => this.render()) ?? '<span class="spinner"></span>'}</div>
             <p class="phone-code" data-phone-code aria-label="The code">${escapeHtml(offer.code)}</p>
             ${offer.number !== undefined ? `<p class="phone-number">Your phone asks: <strong data-phone-number>${offer.number}</strong></p>` : ""}
             <p class="small">The code lasts ${offer.minutes} minutes and works once. Your phone has to be signed in to BitLogin.</p>`
          : this.phoneScanning
            ? // The typed code in view while the scan is open, and offered first once nothing is read (SCAN_NUDGE_MS).
              `<p class="sub"><span class="spinner"></span>${this.phoneScanSlow ? "Nothing read yet. Hold your phone's code in view, or show a code to type on your phone instead." : "Scanning. Hold your phone's code in view."}</p>
               <button class="${this.phoneScanSlow ? "primary" : "secondary"}" type="button" data-action="phone-typed">Show a code to type on your phone instead</button>`
          : this.phoneSaid
            ? `<button class="secondary" type="button" data-action="goto-phone">Show a new code</button>`
            : `<p class="sub"><span class="spinner"></span>Making a code for your phone…</p>`;
        return `
          ${this.renderScreenHead("Sign in using phone", this.startAtSignIn ? "goto-login" : "goto-welcome")}
          ${said}
          ${body}
          <p class="small">Check that the address bar says ${escapeHtml(location.host)}. Nothing is typed on this device.</p>
        `;
      }

      case "bunker-connect": {
        // The auth URL is validated https-only in core (sanitizeAuthUrl);
        // parse defensively anyway and show the HOSTNAME so the user sees
        // where the signer is sending them before they click.
        let authNotice = "";
        if (this.bunkerAuthUrl) {
          try {
            const authHost = new URL(this.bunkerAuthUrl).hostname;
            authNotice = `<div class="notice info">Your signer asks you to approve this connection first.
               <a href="${escapeHtml(this.bunkerAuthUrl)}" target="_blank" rel="noopener noreferrer">Open the approval page at ${escapeHtml(authHost)}</a>, then return here.</div>`;
          } catch {
            authNotice = "";
          }
        }
        const qrBlock = this.bunkerConnectUri
          ? `<div class="qr-wrap" aria-live="polite">${qrSvgIfReady(this.bunkerConnectUri, "Nostr Connect QR code", () => this.render()) ?? '<span class="spinner"></span>'}</div>
             <button class="secondary" type="button" data-action="copy-bunker-uri">Copy connection code</button>
             <p class="small">Waiting for your signer to connect…</p>`
          : this.errorMessage
            ? `<button class="secondary" type="button" data-action="goto-bunker">Generate a new code</button>`
            : `<p class="sub"><span class="spinner"></span>Preparing connection code…</p>`;
        return `
          ${this.renderScreenHead("Use a remote signer")}
          <p class="sub">Scan with a signer app on your phone (Amber, nsec.app, …). Your key stays in the signer; BitLogin only requests signatures.</p>
          ${this.renderError()}
          ${authNotice}
          ${qrBlock}
          <div class="divider"></div>
          <form data-form="bunker-connect">
            <label for="bunkerUri">Or paste a bunker:// address</label>
            <input type="password" name="bunkerUri" id="bunkerUri" autocomplete="off" placeholder="bunker://…" />
            <button class="secondary" type="submit" ${this.busy ? "disabled" : ""}>
              ${this.busy ? '<span class="spinner"></span>Contacting your signer…' : "Connect"}
            </button>
          </form>
        `;
      }

      case "bunker-confirm":
        return `
          ${this.renderScreenHead("Remote signer connected")}
          <p class="sub">Your signer reports this identity:</p>
          <div class="credential-box">${escapeHtml(this.pendingBunker?.npub ?? "")}</div>
          <p>Check the account above. Your remote signer signs for you until you log out or leave this page.</p>
          <details class="approval-info">
            <summary>More info</summary>
            <p class="small">Your signer keeps your private key and receives requests over relays. It can require approval for each signature. You can disconnect at any time. Wallet connections, password changes and recovery require a BitLogin account.</p>
          </details>
          ${this.renderError()}
          <button class="primary" type="button" data-action="bunker-continue">This is me — continue</button>
        `;

      case "restore-file":
        return `
          ${this.renderScreenHead("Restore from an export file")}
          <p class="sub">Choose a file you saved from BitLogin. It is read on this device, and you are taken to the next step.</p>
          ${this.renderError()}
          <label for="restoreFile">Export file</label>
          <input type="file" name="restoreFile" id="restoreFile" accept=".json,.txt,application/json,text/plain" ${this.busy ? "disabled" : ""} />
          <p class="small"><strong>Recovery export</strong> (bitlogin-recovery-export.json): restores the whole account, saved wallet connections included, even if no relay holds it any more. You will be asked for that account's 12-word recovery phrase: the file is sealed, and can't be opened without it.</p>
          <p class="small"><strong>Recovery phrase file</strong> (bitlogin-recovery-phrase.txt): its 12 words are filled in for you.</p>
          <p class="small"><strong>Key file</strong> (bitlogin-private-key.txt): holds your private key. BitLogin shows you the identity it belongs to, and you choose a new login name and password for it. It brings back the identity, not the old account's login name or saved wallet connections.</p>
        `;

      case "import-key": {
        const previewed = !!this.importPreviewNpub;
        return `
          ${this.renderScreenHead("Import an existing Nostr key")}
          <p class="sub">Use a Nostr identity you already have with a BitLogin login.</p>
          <div class="notice info" data-import-instead>
            <strong>Most people should start a fresh account instead.</strong>
            <p class="small">Importing puts an encrypted copy of your private key on public relays, for good. If you don't want that, don't import it:</p>
            <ul class="risk-list">
              <li><strong>Start a fresh account.</strong> BitLogin makes a new key for it, and your existing key is never involved. This is what we recommend for a key you care about.</li>
              <li><strong>Keep your key where it is.</strong> Sign in with a browser extension or a remote signer: they sign for you, and BitLogin never holds or stores the key.</li>
            </ul>
            <button class="secondary" type="button" data-action="goto-create">Create a fresh account instead</button>
            <button class="secondary" type="button" data-action="goto-welcome">Other ways to sign in</button>
          </div>
          <div class="notice warn" data-import-risk>
            <strong>If you import anyway: what happens to your key</strong>
            <ul class="risk-list">
              <li><strong>It is stored on public Nostr relays, encrypted.</strong> BitLogin has no server. So that you can sign in from any device, it encrypts your private key and publishes it to relays as notes: one opened by your login (a generated password, or your passkey), and one opened by a 12-word recovery phrase.</li>
              <li><strong>Anyone can download those notes.</strong> Nothing can limit how many guesses someone makes against them. What protects your key is the strength of the generated password and phrase, and the encryption itself.</li>
              <li><strong>It can't be taken back.</strong> A relay may keep its copy for good, even after you change your password or stop using BitLogin. If that password or phrase ever leaks, or the encryption is one day broken, whoever kept a copy has your key.</li>
              <li><strong>A Nostr key can't be changed.</strong> If this one is exposed, the identity is lost for good: its name, its followers and everything it signed.</li>
              <li><strong>Pasting a key into a web page is a risk of its own.</strong> Only do it on a BitLogin address you trust, and clear your clipboard afterward. BitLogin can't protect copies of this key that already exist elsewhere.</li>
            </ul>
          </div>
          ${this.renderError()}
          <form data-form="import-key">
            <label for="importKey">Your nsec or hex private key</label>
            <input type="password" name="importKey" id="importKey" autocomplete="off" placeholder="nsec1… or 64-character hex" required />
            <button class="secondary" type="submit" ${this.busy ? "disabled" : ""}>
              ${this.busy ? '<span class="spinner"></span>Checking…' : "Check key"}
            </button>
            <p class="small">Checking shows you which identity the key belongs to. Nothing is stored or sent until you finish setting up the account.</p>
          </form>
          ${
            previewed
              ? `<div class="notice info">This key's public identity:</div>
                 <div class="credential-box">${escapeHtml(this.importPreviewNpub)}</div>
                 <label class="checkbox-row">
                   <input type="checkbox" id="import-ack-check" ${this.importAck ? "checked" : ""} />
                   I understand that an encrypted copy of this private key will be published to public relays, that it can't be taken back, and that my login password and recovery phrase are all that protect it.
                 </label>
                 <button class="primary" type="button" data-action="import-continue">This is my identity. Import it</button>`
              : ""
          }
        `;
      }

      case "create-name":
        return `
          ${this.renderScreenHead(this.guestFamily || this.pairedGuest ? "Make this your account" : this.importKey ? "Set up your login" : "Create your BitLogin")}
          <p class="sub">${
            this.importKey
              ? "Choose a login name for your imported identity. It's a convenience, not a secret."
              : "Choose a login name. It's a convenience, not a secret (it contributes no security)."
          }</p>
          ${this.renderError()}
          <form data-form="create-name">
            <label for="loginName">Login name</label>
            <input type="text" name="loginName" id="loginName" placeholder="adam" autocomplete="off" required minlength="3" maxlength="32" />
            <button class="primary" type="submit">Continue</button>
          </form>
        `;

      case "create-credential": {
        const submitLabel = this.busy
          ? `<span class="spinner"></span>${this.importKey ? "Importing…" : "Creating account…"}`
          : this.importKey
            ? "Import account"
            : "Create account";

        return `
          <h2>Your generated password</h2>
          <p class="sub">BitLogin generates your password because no server can rate-limit guesses against a downloadable encrypted file.</p>
          ${this.renderNewCredential("create-credential", this.generatedCredential, "Copy")}
          ${this.generatedCredential ? `<button class="secondary" type="button" data-action="regenerate-credential">Generate a different one</button>` : ""}
          ${this.renderError()}
          <form data-form="create-credential" autocomplete="on">
            ${this.renderSavableLogin(this.loginName, this.generatedCredential)}
            <label class="checkbox-row">
              <input type="checkbox" id="saved-check" ${this.savedCheckbox ? "checked" : ""} ${this.generatedCredential ? "" : "disabled"} />
              I have saved this password somewhere safe.
            </label>
            ${this.generatedCredential ? "" : `<p class="small" data-saved-wait>You can tick this once your password is shown above.</p>`}
            <button class="primary" type="submit" ${this.busy || !this.generatedCredential ? "disabled" : ""}>${submitLabel}</button>
          </form>
        `;
      }

      case "confirm-phrase":
        return `
          <h2>Save your 12 words</h2>
          ${this.phraseAgain ? `<div class="notice warn" role="status" data-words-first>Save your 12 words first. If you lose your ${this.phraseOfPasskey ? "passkey" : "password"}, they're the only way back in.</div>` : ""}
          <p class="sub">These 12 words can recover your identity if you forget your password or lose all your devices. We cannot recover these words for you.</p>
          <p class="small">${
            this.registeredByImport
              ? "Because you imported your own key, it is not contained in these words. The phrase can only find your account on the relays that store it, so after this you'll also confirm your private key is saved."
              : "Your identity is derived from these words, so they are a complete backup of it: they work even if every relay drops your account."
          }</p>
          <p class="small">Do not enter a Bitcoin or other cryptocurrency-wallet recovery phrase into BitLogin. This is a BitLogin-only phrase.</p>
          <div class="phrase-grid">
            ${this.recoveryPhrase
              .split(" ")
              .map((w, i) => `<div class="phrase-word"><span>${i + 1}.</span>${escapeHtml(w)}</div>`)
              .join("")}
          </div>
          ${this.renderError()}
          ${this.renderPhraseWays()}
          ${this.renderLeaveStep()}
        `;

      case "verify-phrase":
        return `
          <h2>Check your 12 words</h2>
          <p class="sub">They're hidden now, so you can check that you saved them. Type the ones asked for below.</p>
          ${this.renderError()}
          <form data-form="verify-phrase">
            ${this.confirmSlots
              .map(
                (slot) => `
              <label for="confirm-${slot.index}">Word #${slot.index + 1}</label>
              <input type="text" name="confirm-${slot.index}" id="confirm-${slot.index}" autocomplete="off" required />
            `
              )
              .join("")}
            <button class="primary" type="submit">Confirm and continue</button>
          </form>
          <button class="link" data-action="goto-confirm-phrase">Back to phrase</button>
        `;

      case "save-key":
        return `
          <h2>Keep your private key safe</h2>
          <p class="sub">Imported accounts are different. An account BitLogin creates can be rebuilt from its recovery phrase alone. Yours can't: this key (your <strong>nsec</strong>) came from outside, so the phrase only works while relays still hold your encrypted account, and relays can drop it. If that happens, this key is the only way back.</p>
          <p class="small">It's the key you just imported. Make sure the copy you have is stored safely, or save it again here.</p>
          <div class="credential-box" id="credential-box">${escapeHtml(this.exportedNsec)}</div>
          <button class="secondary" type="button" data-action="copy-credential">Copy</button>
          <button class="secondary" type="button" data-action="download-key-backup">Download key file</button>
          <div class="notice warn">Anyone with this key controls your identity. Store it like your password: in a password manager or offline. Never paste it into a site you don't trust.</div>
          <button class="link" type="button" data-action="download-recovery-export">Also download the recovery export (safe to store anywhere; useless without your phrase)</button>
          ${this.renderError()}
          <form data-form="save-key">
            <label class="checkbox-row">
              <input type="checkbox" id="key-saved-check" ${this.keySavedCheckbox ? "checked" : ""} />
              I have saved both my recovery phrase and my private key.
            </label>
            <button class="primary" type="submit">Finish</button>
          </form>
          ${this.renderLeaveStep()}
        `;

      case "login":
        return `
          ${this.renderScreenHead("Sign in")}
          ${this.renderError()}
          ${
            this.phoneHere && this.phoneFirst
              ? `<button class="primary" type="button" data-action="goto-phone">Sign in using phone</button>
                 <p class="small">Nothing to type here: your phone signs this device in.</p>
                 <div class="divider"></div>`
              : ""
          }
          <form data-form="login" autocomplete="on">
            <label for="loginName">Login name</label>
            <input type="text" name="loginName" id="loginName" autocomplete="username" autocapitalize="none" spellcheck="false" required />
            <label for="password">Password</label>
            <input type="password" name="password" id="password" autocomplete="current-password" required />
            <div class="field-hint">
              <button class="link-inline" type="button" data-action="goto-recover">Forgot password?</button>
            </div>
            <button class="primary" type="submit" ${this.busy ? "disabled" : ""}>
              ${this.busy ? '<span class="spinner"></span>Signing in…' : "Sign in"}
            </button>
          </form>
          ${this.phoneHere && !this.phoneFirst ? `<button class="secondary" type="button" data-action="goto-phone">Sign in using phone</button>` : ""}
          ${
            this.startAtSignIn
              ? `<button class="secondary" type="button" data-action="goto-passkey" data-passkey-here ${this.passkeyHere === true ? "" : "hidden"}>Use a passkey instead</button>
                 <button class="link" type="button" data-action="goto-create">New here? Create an account</button>`
              : ""
          }
        `;

      case "recover-phrase":
        return `
          ${this.renderScreenHead("Recover with phrase")}
          <p class="sub">Enter your 12-word BitLogin recovery phrase.</p>
          <p class="small">Do not enter a Bitcoin or other cryptocurrency-wallet recovery phrase into BitLogin.</p>
          ${this.renderError()}
          <form data-form="recover-phrase">
            <label for="phrase">Recovery phrase</label>
            <input type="text" name="phrase" id="phrase" autocomplete="off" required placeholder="12 words separated by spaces" />
            <button class="secondary" type="button" data-action="words-file" ${this.busy ? "disabled" : ""}>Read them from my saved file</button>
            <input type="file" name="wordsFile" accept=".txt,.json,text/plain,application/json" hidden />
            <p class="small" data-phrase-read role="status"></p>
            <button class="primary" type="submit" ${this.busy ? "disabled" : ""}>
              ${this.busy ? '<span class="spinner"></span>Recovering…' : "Continue"}
            </button>
            <label for="offlineExportFile" style="margin-top:14px">Recovery export file, only if your account isn't found</label>
            <input type="file" name="offlineExportFile" id="offlineExportFile" accept=".json,application/json" />
            <p class="small">Needed if relays are unreachable or have dropped your account; the phrase above is still required either way. The file alone can never recover an account by itself.</p>
            <p class="small">If no relay holds your account any more, the phrase can still rebuild an identity BitLogin created. An imported key can't be rebuilt this way: go back and choose "Import a Nostr key" with your saved private key instead.</p>
            ${
              this.offlineExportFileNotice
                ? `<div class="notice ${this.offlineExportFile ? "info" : "warn"}">${escapeHtml(this.offlineExportFileNotice)}</div>`
                : ""
            }
          </form>
        `;

      case "relays-slow": {
        const slow = this.relaysSlow;
        if (!slow) return `<div class="notice error">Nothing is waiting here.</div>`;
        return `
          ${this.renderScreenHead("Your relays didn't all answer", "goto-welcome")}
          <div class="notice warn">${escapeHtml(slow.message)}</div>
          ${this.renderError()}
          <button class="primary" type="button" data-action="relays-retry" ${this.busy ? "disabled" : ""}>
            ${this.busy ? '<span class="spinner"></span>Trying again…' : "Try again"}
          </button>
          ${slow.anyway ? `<p class="small">Only if you're sure there is no account to find:</p><button class="secondary" type="button" data-action="relays-anyway" ${this.busy ? "disabled" : ""}>${escapeHtml(slow.anyway.label)}</button>` : ""}
        `;
      }

      case "recover-rebuild": {
        const preview = this.rebuildPreview;
        if (!preview) return `<div class="notice error">No recovery is in progress.</div>`;
        const trace =
          preview.profileFound || preview.relayListFound
            ? `<div class="notice info">Relays still hold a public ${
                preview.profileFound ? "profile" : "relay list"
              } signed by this identity, so it has been used before.</div>`
            : `<div class="notice warn">No trace of this identity was found on the relays. That is expected if they dropped everything, but check the identity above carefully.</div>`;
        return `
          ${this.renderScreenHead("Rebuild your account", "goto-recover")}
          <p class="sub">The relays no longer hold an account for this phrase. Your phrase can still rebuild the identity BitLogin derived from it:</p>
          <div class="credential-box">${escapeHtml(preview.npub)}</div>
          ${trace}
          <div class="notice warn"><strong>Only continue if this is your npub.</strong> If you imported your own key, or created the account before phrase-derived keys, this is a new, empty identity and not yours. Go back and use "Import a Nostr key" with your saved private key instead.</div>
          <p class="small">Rebuilding restores your identity and lets you set a new login. Saved wallet connections are not restored.</p>
          ${this.renderError()}
          <button class="primary" type="button" data-action="rebuild-confirm" ${this.busy ? "disabled" : ""}>
            ${this.busy ? '<span class="spinner"></span>Rebuilding…' : "This is my identity — rebuild"}
          </button>
        `;
      }

      case "recover-new-credentials": {
        const chainWarning = this.recoveredPreview?.chainWarning
          ? `<div class="notice warn">${escapeHtml(this.recoveredPreview.chainWarning)}</div>`
          : "";
        const submitLabel = this.busy ? '<span class="spinner"></span>Finishing recovery…' : "Finish recovery";
        return `
          <h2>${this.recoveredByRebuild ? "Identity rebuilt" : "Identity recovered"}</h2>
          <p class="sub">${
            this.recoveredByRebuild ? "Rebuilt your identity from your phrase." : "Found your account."
          } Restored ${this.recoveredPreview?.generalRelaysCount ?? 0} general relay(s) and ${
            this.recoveredPreview?.dmRelaysCount ?? 0
          } DM relay(s) from your public events.</p>
          ${chainWarning}
          <p class="sub">Now set a new login name. BitLogin generated a new high-entropy password for this account.</p>
          ${this.renderNewCredential("recover-new-credentials", this.newCredentialAfterRecovery, "Copy generated password")}
          ${this.renderError()}
          <form data-form="recover-new-credentials" autocomplete="on">
            <label for="newLoginName">New login name</label>
            <input type="text" name="newLoginName" id="newLoginName" autocomplete="username" autocapitalize="none" spellcheck="false" required />
            ${this.renderSavablePassword(this.newCredentialAfterRecovery)}
            <button class="primary" type="submit" ${this.busy || !this.newCredentialAfterRecovery ? "disabled" : ""}>${submitLabel}</button>
          </form>
        `;
      }

      case "dashboard": {
        // Alternative-method sessions are signer-only (§LM7): the account actions
        // below the divider are all account-backed (vault, rotation, export) and have
        // no meaning without a BitLogin account, so they are omitted rather than left
        // to fail.
        const method = this.session?.method ?? "bitlogin";
        const altNote =
          method === "nip07"
            ? "Signed in through your Nostr extension."
            : "Signed in through your remote signer — each signature is requested from it over relays.";
        const accountActions =
          method !== "bitlogin"
            ? `<p class="small">${altNote} Wallet connections, password rotation, and identity export are features of BitLogin accounts — create one to get your settings on every device.</p>`
            : `
          ${this.phoneHere ? `<button class="secondary" type="button" data-action="goto-pair">Sign in another device</button>` : ""}
          <button class="secondary" type="button" data-action="goto-vault-manage">Wallet connections</button>
          <button class="secondary" type="button" data-action="goto-health">Your relays</button>
          <button class="secondary" type="button" data-action="goto-change-password">Rotate password</button>
          <button class="secondary" type="button" data-action="goto-export">Export identity</button>
          ${this.bitrelay?.view.t === "offer" ? `<button class="secondary" type="button" data-action="bitrelay-begin" data-bitrelay-row>Get more storage on BitRelay</button><p class="small">Free: ${storageWords()}. ${STORAGE_WHO}</p>` : this.bitrelay?.view.t === "has" ? `<p class="small" data-bitrelay-has>${STORAGE_HAS}</p>` : this.bitrelay?.view.t === "no-answer" ? `<p class="small" data-bitrelay-no-answer>${STORAGE_NO_ANSWER}</p>` : ""}`;
        const passkeyStanding = this.passkeySession
          ? `<p class="small">Signed in with a passkey — it unlocks this account from your device's password manager; your identity lives on the open Nostr network. Your recovery phrase works even if the passkey is lost.</p>`
          : "";
        // Imported keys and accounts from before phrase-derived keys (spec
        // §15.7): the phrase alone cannot bring these back, and nothing else
        // ever told the older ones so.
        const keyBackupNotice =
          method === "bitlogin" && !this.phraseRebuildsIdentity
            ? `<div class="notice warn" data-key-backup-notice>This account's key is not contained in its recovery phrase. If relays ever drop the account, only your private key can restore it. <button class="link-inline" type="button" data-action="goto-export">Save it from Export identity</button></div>`
            : "";
        return `
          <h2>Signed in</h2>
          ${this.renderWarnings()}
          ${this.renderWho()}
          ${method === "bitlogin" ? `<button class="link" type="button" data-action="goto-accounts">${this.accounts.length > 1 ? "Switch account" : "Add another account"}</button>` : ""}
          ${keyBackupNotice}
          ${this.renderBitrelay(this.bitrelayFor()?.view ?? { t: "hidden" })}
          ${passkeyStanding}
          ${this.renderError()}
          <button class="secondary" type="button" data-action="sign-test-event">Sign a test event</button>
          ${
            this.lastSignedEventJson
              ? `<div class="credential-box" style="white-space:pre-wrap">${escapeHtml(this.lastSignedEventJson)}</div>`
              : ""
          }
          <div class="divider"></div>
          ${accountActions}
          ${method === "bitlogin" ? this.renderLockButtons() : ""}
          ${method === "bitlogin" && this.accounts.length > 1 ? `<p class="small">Only changing accounts? <button class="link-inline" type="button" data-action="goto-accounts">Switch account</button> keeps both here.</p>` : ""}
          <button class="secondary" type="button" data-action="logout" ${this.signingOut ? "disabled" : ""}>${this.signingOut ? `<span class="spinner"></span>${this.signingOutWords()}` : "Sign out"}</button>
        `;
      }

      case "sign-out-sites": {
        const n = this.leftSites.length;
        const busy = this.signingOut ? "disabled" : "";
        return `
          <h2>${n === 1 ? "One site here may still be signed in as you" : `${countWord(n)} sites here may still be signed in as you`}</h2>
          <p class="sub">${escapeHtml(namesOf(this.leftSites))}. There may be others you opened here.</p>
          ${this.renderError()}
          <button class="primary" type="button" data-action="sign-out-all" ${busy}>${this.signingOut ? `<span class="spinner"></span>${this.signingOutWords()}` : n === 1 ? "Sign out of it too" : "Sign out of these too"}</button>
          <p class="small">Also on your other devices: there you press Allow once more.</p>
          <button class="secondary" type="button" data-action="sign-out-here" ${busy}>${n === 1 ? "Leave it signed in" : "Leave them signed in"}</button>
          <p class="small">Only on your own computer.</p>
          <button class="link" type="button" data-action="sign-out-cancel" ${busy}>Cancel</button>
        `;
      }

      case "signed-out": {
        const names = escapeHtml(namesOf(this.leftSites));
        const one = this.leftSites.length === 1;
        if (this.leftTold === "waiting")
          return `
          <h2>You're signed out of BitLogin here</h2>
          <p class="sub" role="status"><span class="spinner"></span>Wait a moment. ${names} ${one ? "is" : "are"} being told.</p>
        `;
        if (this.leftTold === "told")
          return `
          <h2>You're out</h2>
          <p class="sub" role="status">Close the ${one ? "tab" : "tabs"} of ${names}, then you can go.</p>
          <button class="secondary" type="button" data-action="signed-out-read">Done</button>
        `;
        return `
          <h2>${names} may still be signed in</h2>
          <p class="sub" role="alert">You're signed out of BitLogin here. The others couldn't be told. Open each one and sign out there.</p>
          ${this.leftSites.map((site) => `<p class="small"><a href="${escapeHtml(site.href)}" target="_blank" rel="noopener noreferrer">Open ${escapeHtml(site.name)}</a></p>`).join("")}
          <button class="secondary" type="button" data-action="signed-out-read">Done</button>
        `;
      }

      case "accounts":
        return `
          ${this.renderScreenHead("Accounts on this device", "goto-dashboard")}
          <p class="sub">Each is a separate account, with its own password and recovery phrase. Switching needs no password: they are kept on this device.</p>
          ${this.renderError()}
          ${this.renderSwitchWaits()}
          <div class="account-list">${this.renderAccountRows(false)}</div>
          <button class="secondary" type="button" data-action="account-add" ${this.switchWaits ? "disabled" : ""}>Add another account</button>
          <p class="small">To remove the account that is signed in, sign out of it.</p>
        `;

      case "unlock":
        return `
          <h2>Unlock BitLogin</h2>
          <p class="sub">This browser is locked. Open it to carry on as the account that is signed in here.</p>
          ${this.renderError()}
          ${
            this.lock?.device
              ? `<button class="primary" type="button" data-action="lock-device-open" ${this.busy ? "disabled" : ""}>Unlock with this device</button>
                 <div class="divider"></div>`
              : ""
          }
          <form data-form="lock-open" autocomplete="off">
            <label for="lockPin">${this.lock?.device ? "Or your BitLogin PIN" : "Your BitLogin PIN"}</label>
            <input type="password" name="lockPin" id="lockPin" autocomplete="off" required />
            <button class="${this.lock?.device ? "secondary" : "primary"}" type="submit" ${this.busy ? "disabled" : ""}>
              ${this.busy ? '<span class="spinner"></span>Unlocking…' : "Unlock"}
            </button>
          </form>
          <p class="small">The PIN opens only what this browser kept. It is not your password, and it is never sent anywhere.</p>
          <button class="link" type="button" data-action="logout" ${this.signingOut ? "disabled" : ""}>${this.signingOut ? this.signingOutWords() : "Forgot it? Sign out of this browser, and sign in again"}</button>
          ${this.renderLeaveSaid("Unlock it to save them first. If you can't")}
        `;

      case "lock-settings": {
        const on = this.lock?.on === true;
        return `
          ${this.renderScreenHead(on ? "Lock settings" : "Set up a lock", "goto-dashboard")}
          ${this.lockNote ? `<div class="notice info">${escapeHtml(this.lockNote)}</div>` : ""}
          ${this.renderError()}
          <p class="sub">A lock keeps what this browser remembers sealed until you open it, with a PIN or with this device's own unlock. It is off unless you turn it on.</p>
          <div class="notice info">
            It stops someone who sits down at this browser. It does not stop malware on this device, or someone who copies this browser's data: a short PIN is quickly guessed.
            It is not your password or your recovery phrase, and opens nothing on any other device. Forgetting it costs one ordinary sign-in.
            While it is on, sites you allow are allowed for one visit at a time.
          </div>
          <form data-form="lock-enable" autocomplete="off">
            <label for="newLockPin">${on ? "A new PIN" : "Choose a PIN"} (six characters or more)</label>
            <input type="password" name="newLockPin" id="newLockPin" autocomplete="off" required minlength="6" maxlength="64" />
            <label for="newLockPinAgain">The same PIN again</label>
            <input type="password" name="newLockPinAgain" id="newLockPinAgain" autocomplete="off" required minlength="6" maxlength="64" />
            <button class="primary" type="submit" ${this.busy ? "disabled" : ""}>
              ${this.busy ? '<span class="spinner"></span>Sealing…' : on ? "Change the PIN" : "Turn the lock on"}
            </button>
          </form>
          ${
            on
              ? `<div class="divider"></div>
                 ${
                   this.lock?.device
                     ? `<button class="secondary" type="button" data-action="lock-device-remove">Stop using this device's unlock</button>`
                     : `<button class="secondary" type="button" data-action="lock-device-add">Also open it with this device's unlock</button>
                        <p class="small">A fingerprint, a face, or the device's own PIN, asked for by your browser. It is tried first; your BitLogin PIN stays as the other way in.</p>`
                 }
                 <button class="secondary" type="button" data-action="lock-off">Turn the lock off</button>`
              : ""
          }
        `;
      }

      case "vault-consent": {
        const request = this.vaultRequest;
        const candidate = this.vaultCandidate;
        if (!request || !candidate) return `<div class="notice error">No wallet request is in progress.</div>`;
        const connectedOn = new Date(candidate.createdAt * 1000).toLocaleDateString();
        return `
          <h2 class="approval-title">Share a wallet with ${escapeHtml(request.appName)}?</h2>
          <p class="wallet-origin" dir="ltr">${escapeHtml(request.origin)}</p>
          ${request.reason ? `<p class="sub">Reason given: ${escapeHtml(request.reason)}</p>` : ""}
          ${this.renderError()}
          <div class="credential-box">
            <strong>${escapeHtml(candidate.label)}</strong><br />
            Connected ${escapeHtml(connectedOn)} · wallet ${escapeHtml((candidate.walletPubkey ?? "").slice(0, 10))}…
          </div>
          <div class="notice warn"><strong>Spending access</strong><br />The app receives this connection and can spend within your wallet’s budget until you revoke it at the wallet.</div>
          <button class="primary" type="button" data-action="vault-approve" ${this.busy ? "disabled" : ""}>
            ${this.busy ? '<span class="spinner"></span>Sharing…' : "Use this wallet"}
          </button>
          <button class="secondary" type="button" data-action="vault-different">Use a different wallet</button>
          <button class="link" type="button" data-action="vault-cancel">Cancel</button>
        `;
      }

      case "vault-import": {
        const request = this.vaultRequest;
        if (!request) return `<div class="notice error">No wallet request is in progress.</div>`;
        const unsavedNotice = this.vaultUnsaved
          ? `<div class="notice warn">${
              this.vaultUnsavedReason === "no-vault"
                ? "This account predates the Connection Vault, so the connection will be handed to the app but not saved to your account. Enable the vault from your account manager (recovery phrase required) to make wallets portable."
                : "Sign in again to save connections to your account — until then the connection will be handed to the app but not saved."
            }</div>`
          : "";
        return `
          <h2 class="approval-title">Connect a wallet for ${escapeHtml(request.appName)}</h2>
          <p class="wallet-origin" dir="ltr">${escapeHtml(request.origin)}</p>
          ${request.reason ? `<p class="sub">Reason given: ${escapeHtml(request.reason)}</p>` : ""}
          ${unsavedNotice}
          ${this.renderError()}
          <div class="notice warn"><strong>Spending access</strong><br />Set a budget at your wallet. Only the wallet can enforce it.</div>
          <button class="primary" type="button" data-action="vault-bc" ${this.busy ? "disabled" : ""}>
            ${this.busy ? '<span class="spinner"></span>Waiting for your wallet…' : "Connect a wallet"}
          </button>
          <div class="divider"></div>
          <form data-form="vault-import">
            <label for="vaultUri">Or paste an NWC connection</label>
            <input type="password" name="vaultUri" id="vaultUri" autocomplete="off" placeholder="nostr+walletconnect://…" />
            <label for="vaultLabel">Name this connection</label>
            <input type="text" name="vaultLabel" id="vaultLabel" autocomplete="off" maxlength="120" value="${escapeHtml(`${request.appName} wallet`)}" />
            <button class="secondary" type="submit" ${this.busy ? "disabled" : ""}>
              ${this.vaultUnsaved ? "Share without saving" : "Save and share"}
            </button>
          </form>
          <button class="link" type="button" data-action="vault-cancel">Cancel</button>
        `;
      }

      case "vault-offer": {
        const offer = this.vaultOffer;
        if (!offer) return `<div class="notice error">No wallet offer is in progress.</div>`;
        return `
          <h2 class="approval-title">Save this wallet to BitLogin?</h2>
          <p class="sub">${escapeHtml(offer.appName)} connected a wallet on this device. Saving the connection makes it available on your other devices.</p>
          ${this.renderError()}
          <label for="vaultOfferLabel">Name this connection</label>
          <input type="text" name="vaultOfferLabel" id="vaultOfferLabel" autocomplete="off" maxlength="120" value="${escapeHtml(offer.label)}" />
          <button class="primary" type="button" data-action="vault-offer-save" ${this.busy ? "disabled" : ""}>
            ${this.busy ? '<span class="spinner"></span>Saving…' : "Save to BitLogin"}
          </button>
          <button class="link" type="button" data-action="vault-offer-decline" ${this.busy ? "disabled" : ""}>No thanks — keep it on this device only</button>
          <div class="notice info">Stored encrypted on your account; ${escapeHtml(offer.appName)} keeps working either way. Remove it any time from Wallet connections.</div>
        `;
      }

      case "vault-manage": {
        const list = this.vaultConnections;
        const rows =
          list === null
            ? `<p class="sub">Loading…</p>`
            : list.length === 0
              ? `<p class="sub">No connections stored yet. They're added when you connect a wallet inside an app.</p>`
              : list
                  .map(
                    (c) => `
          <div class="credential-box">
            <strong>${escapeHtml(c.label)}</strong> <span class="sub">(${escapeHtml(c.connectionType)})</span><br />
            ${c.origin ? `Linked to ${escapeHtml(c.origin)}` : "Not linked to an app"}
            <div>
              ${c.origin ? `<button class="link" type="button" data-action="vault-unbind" data-id="${escapeHtml(c.connectionId)}" ${this.busy ? "disabled" : ""}>Revoke app access</button>` : ""}
              <button class="link" type="button" data-action="vault-delete" data-id="${escapeHtml(c.connectionId)}" ${this.busy ? "disabled" : ""}>Remove from BitLogin</button>
            </div>
          </div>`
                  )
                  .join("");
        return `
          ${this.renderScreenHead("Wallet connections", "goto-dashboard")}
          <p class="sub">Connections your apps use, stored encrypted on your account and restored on any device you sign in to.</p>
          ${this.renderError()}
          ${this.vaultIntegrityWarnings.map((warning) => `<div class="notice warn">${escapeHtml(warning)}</div>`).join("")}
          ${rows}
          <div class="notice info">"Remove from BitLogin" deletes the stored copy only — the connection itself keeps working for any app that already has it. To revoke spending authority, delete the connection inside your wallet app.</div>
        `;
      }

      case "rollback-confirm":
        return `
          <h2 class="approval-title">This looks like a stale or revoked credential</h2>
          <div class="notice warn">${escapeHtml(this.rollbackMessage)}</div>
          <p class="sub">This usually means the password just entered was rotated away in an earlier session on this device, and a relay hasn't caught up with that change. If you rotated your password, use the new one instead. Only continue if you're confident this is relay lag, not a stale credential.</p>
          <button class="primary" type="button" data-action="rollback-retry">Try again</button>
          <button class="link" type="button" data-action="rollback-continue">I understand the risk — continue anyway</button>
          <button class="link" data-action="goto-welcome">Cancel</button>
        `;

      case "change-password":
        return `
          ${this.renderScreenHead("Rotate password", "goto-dashboard")}
          ${
            this.passkeySession
              ? `<div class="notice info">This takes over from passkey sign-in: your passkey stops unlocking this account, and from then on you sign in with the new password below — you hold it, nobody else. This is the graduation step.</div>`
              : ""
          }
          <p class="sub">Your old password's capsule will be tombstoned and a deletion request issued. This does not erase copies an attacker may already have downloaded, and a relay that hasn't processed the deletion may keep serving the old password's capsule until a device that has already seen the new generation refuses it.</p>
          ${this.renderNewCredential("change-password", this.changePasswordNewCredential, "Copy generated password")}
          ${this.renderError()}
          <form data-form="change-password" autocomplete="on">
            <label for="savedLoginName">Login name</label>
            <input type="text" name="username" id="savedLoginName" autocomplete="username" autocapitalize="none" spellcheck="false" value="${escapeHtml(this.changePasswordName)}" required />
            <label for="oldPassword">Current password</label>
            <input type="password" name="oldPassword" id="oldPassword" autocomplete="current-password" required />
            ${this.renderSavablePassword(this.changePasswordNewCredential)}
            <button class="primary" type="submit" ${this.busy || !this.changePasswordNewCredential ? "disabled" : ""}>
              ${this.busy ? '<span class="spinner"></span>Rotating…' : "Confirm rotation"}
            </button>
          </form>
        `;

      case "health":
        return this.renderReplicaHealth();

      case "export":
        return `
          ${this.renderScreenHead("Export identity", "goto-dashboard")}
          <p class="sub">Your public identity (npub) is safe to share. Your private key (nsec) is not.</p>
          <p class="small">${this.renderBackupAdvice()}</p>
          <label>Public key (npub)</label>
          <div class="credential-box">${escapeHtml(this.session?.npub ?? "")}</div>
          <button class="secondary" type="button" data-action="download-recovery-export">Download recovery export</button>
          <p class="small">To bring an account back with a file saved here: on the sign-in screen, open "More sign-in options" and choose "Restore from an export file". The recovery export needs your recovery phrase too; the key file does not.</p>
          ${this.renderError()}
          <button class="secondary" type="button" data-action="reveal-nsec">Reveal private key (nsec)</button>
          ${
            this.revealNeedsProof
              ? `<div class="notice warn" data-reveal-needs-proof>To show your private key here, prove it's you first: sign out, sign in again, and come back to this screen within five minutes. That way someone who finds this open can't read your key.</div>
                <button class="secondary" type="button" data-action="logout" ${this.signingOut ? "disabled" : ""}>${this.signingOut ? `<span class="spinner"></span>${this.signingOutWords()}` : "Sign out now"}</button>`
              : ""
          }
          ${
            this.exportedNsec
              ? `<div class="notice warn">Never share this. Anyone with it controls your identity.</div><div class="credential-box" id="credential-box">${escapeHtml(
                  this.exportedNsec
                )}</div>
                <button class="secondary" type="button" data-action="copy-credential">Copy</button>
                <button class="secondary" type="button" data-action="download-key-backup">Download key file</button>`
              : ""
          }
        `;

      default:
        return "";
    }
  }
}

/**
 * Picks `count` distinct indices in [0, max) for the write-it-down confirmation
 * quiz.
 *
 * This is not a secret and leaks no entropy — the recovery phrase itself comes
 * from randomEntropy128, and an attacker who cannot see the phrase gains
 * nothing from predicting which words get quizzed. It uses the CSPRNG anyway so
 * that `Math.random` can be banned outright in this package (see
 * .semgrep.yml). A ban with a standing exception is where the next real misuse
 * hides.
 */
function pickRandomIndices(max: number, count: number): number[] {
  const pool = Array.from({ length: max }, (_, i) => i);
  const chosen: number[] = [];
  for (let i = 0; i < count && pool.length > 0; i++) {
    chosen.push(pool.splice(randomUniformInt(pool.length), 1)[0]!);
  }
  return chosen.sort((a, b) => a - b);
}

function escapeHtml(input: string): string {
  return input.replace(/[&<>"']/gu, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
}

// Declaration merge: give BitLoginAuthElement typed addEventListener/
// removeEventListener overloads for its own bitlogin-* events, so a host gets
// `e.detail` typed without a cast. The string overload preserves the base
// signature for every other event. Merging an interface of the same name adds
// these to the class type; the runtime implementation stays HTMLElement's.
export interface BitLoginAuthElement {
  addEventListener<K extends keyof BitLoginEventMap>(
    type: K,
    listener: (this: BitLoginAuthElement, ev: BitLoginEventMap[K]) => void,
    options?: boolean | AddEventListenerOptions
  ): void;
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions
  ): void;
  removeEventListener<K extends keyof BitLoginEventMap>(
    type: K,
    listener: (this: BitLoginAuthElement, ev: BitLoginEventMap[K]) => void,
    options?: boolean | EventListenerOptions
  ): void;
  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | EventListenerOptions
  ): void;
}

declare global {
  interface HTMLElementTagNameMap {
    // So document.querySelector("bitlogin-auth") and
    // document.createElement("bitlogin-auth") are typed as the element.
    "bitlogin-auth": BitLoginAuthElement;
  }
}
