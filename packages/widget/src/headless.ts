/**
 * Headless BitLogin signer — session restore + signing with NO custom element
 * and no DOM.
 *
 * The `<bitlogin-auth>` widget owns the interactive surface (create / recover /
 * password entry). This is the other half: a host that already has a session
 * established on this origin — set up once, via the widget — and wants to sign
 * programmatically without mounting anything. A background job, a framework that
 * renders its own account UI, a headless test. It spins up the same crypto Web
 * Worker the widget uses, restores the cached session, and exposes
 * getPublicKey / signEvent / nip44 — no `window.nostr`, no element, no styles.
 *
 * It deliberately cannot LOG IN (that needs the password UI): `restore()`
 * returns null when no session is cached, at which point the host should mount
 * `<bitlogin-auth>` once so the user can sign in. After that, this signer works
 * across reloads from the cached session.
 *
 * Deploy `cryptoWorker.js` and the shared chunks alongside the headless build,
 * exactly as for `bitlogin.js` — the worker is where the keys live.
 */
import type { OwnWorker } from "./embedded/ownFrame.js";
import type { RelaySent } from "./worker/worldSends.js";
import { afterPayments } from "./paymentGate.js";
import { isOwnBitLoginPage } from "./ownPage.js";
import type { AppPermissions } from "./embedded/permissions.js";
import type { Profile } from "./embedded/profile.js";
import { WorkerClient } from "./worker/workerClient.js";
import type { RankedMint } from "./ecash/mints.js";
import type { SeedWorker } from "./ecash/seededMint.js";
import type { BegunChange, EcashBegun } from "./worker/ecashBegun.js";
import type { EcashFunding, FundingChange } from "./worker/ecashFunding.js";
import type { PairOffer } from "./embedded/pair.js";
import type { DriveSave, DriveState, RankedServer } from "./worker/driveStore.js";
import type { HeardPurchase } from "./pay/closed.js";
import type { KeptReceipt, ReceiptsState } from "./worker/receiptStore.js";
import type { PaidPart, TriedPart } from "./pay/paidPart.js";
import type { OpenOrder, PaySettings } from "./worker/paySettings.js";
import type { EcashRoll, EcashState, KeptAccountInfo, LockStatusResult, SignedWhat, SignEventPayload, WorldBagAddResult } from "./worker/protocol.js";
import type { NostrEvent } from "@bitlogin/core/nostr";
import type { SessionsForWorld } from "./embedded/agents.js";
import type { FileAnswer } from "./drive/fileDoor.js";
import type { CommentState } from "./worker/agentsLine.js";
import type { AgentsRefusal } from "./worker/protocol.js";
import type { WorldMore } from "./embedded/follows.js";
import type { ReadMessage, WrittenMessage } from "./embedded/messages.js";
import type { OpenRefusal, SessionsMessage, SessionsRelaySetting } from "./worker/sessionsRelay.js";

import { publishBacklogBring } from "./embedded/backlogBring.js";
import { publishBacklogImport } from "./embedded/backlogImport.js";
import type { BringRequest, BringResult, ImportRequest, ImportResult, Proposal } from "./embedded/backlog.js";
import type { BringPreview } from "./worker/backlogBring.js";

export interface HeadlessSignerOptions {
  /**
   * False: this signer's worker runs on this frame's own store even where BitLogin's own storage was given to it. Only
   * for carrying a world's own store into BitLogin's own (docs/storage-access.md SA6).
   */
  ownStorage?: false;
  /** A storage-access handle just given at the person's press: this signer's worker runs on it (SA6). */
  storageHandle?: import("./storageAccess.js").StorageHandle;
  /** Relays for the Connection Vault (only needed for wallet features). */
  vaultRelays?: string[];
  /** Relays for account discovery (only needed for interactive login, which
   *  this signer doesn't do — safe to omit). */
  discoveryRelays?: string[];
  /** Way 2's switch, for tests only: the worker takes it only where BitLogin runs at a local address. */
  deviceKeys?: boolean;
  /** VR way's switch, for tests only: taken only where BitLogin runs at a local address. */
  vrWay?: boolean;
  /** Ends this signer's worker, also while it is still starting: a page that has waited long enough begins on a new one. */
  signal?: AbortSignal;
}

export interface HeadlessSigner {
  previewBacklogImport(request: ImportRequest): Promise<Proposal[]>;
  importBacklog(request: ImportRequest, pending: () => Promise<boolean>): Promise<{ results: ImportResult[] }>;
  /** Restore the cached session for this origin. Returns the identity, or null
   *  if nothing is cached (mount `<bitlogin-auth>` so the user can sign in).
   *  Idempotent. */
  restore(): Promise<{ pubkey: string } | null>;
  /**
   * Why the last `restore()` found nothing, where a cached session was there and couldn't be read: the error's name
   * ("InvalidStateError", say), and nothing else. Undefined where nothing was cached, or it was restored.
   */
  whyNotRestored(): string | undefined;
  /**
   * Told when this browser's BitLogin data was cleared under the page and the session was let go (2026-12-03). The
   * signer then holds no one; sats already in hand from a mint may still be kept, for a few minutes, to the account's
   * relays. One listener; a later call replaces it.
   */
  onSignedOut(listener: (why: "storage-cleared") => void): void;
  /** The embedded signer: its grant was taken back elsewhere, heard while listening (`watchTakenBack`). */
  onTakenBack(listener: () => void): void;
  /** What the world was told of the person's agents has changed (embedded/agents.ts). */
  onAgentsChanged(listener: () => void): void;
  /** The signer frame alone: it carries the worker's requests to the person's file servers (drive/fileDoor.ts). */
  carryFiles(door: (ask: unknown) => Promise<FileAnswer | null>): void;
  agentsSessions(): Promise<SessionsForWorld | { refused: AgentsRefusal }>;
  agentsComment(ask: { to: string; comment: unknown; points?: number; build?: unknown }): Promise<CommentState | { refused: AgentsRefusal }>;
  agentsComments(ids: string[]): Promise<{ comments: CommentState[] } | { refused: AgentsRefusal }>;
  /** Whether this site may send comments to the person's agents. Null where it couldn't be read. */
  agentsAllowed(fresh?: boolean, start?: boolean): Promise<boolean | null>;
  /** The site's own worlds in the person's files (embedded/ownFrame.ts). */
  ownAllowed: OwnWorker["ownAllowed"];
  ownPut: OwnWorker["ownPut"];
  ownWorlds: OwnWorker["ownWorlds"];
  ownVersions: OwnWorker["ownVersions"];
  ownGet: OwnWorker["ownGet"];
  ownName: OwnWorker["ownName"];
  ownRemove: OwnWorker["ownRemove"];
  /** BitLogin's own pages: which sites may, and saying so. Kept with the account. */
  siteYesList(kept?: boolean): Promise<{ read: boolean; computers: boolean | null; sites: { site: string; on: boolean; at: number }[]; files: { site: string; on: boolean; at: number }[] }>;
  siteYesSet(site: string, on: boolean, what?: "agents" | "files", bitrelay?: boolean, words?: number): Promise<{ ok: boolean; accepted: number; of: number; unsure?: true; servers?: "none" | "unread" }>;
  /** The embedded signer: listen for a take-back made elsewhere while its page is visible, or stop. */
  watchTakenBack(on: boolean): Promise<void>;
  /**
   * The accounts kept signed in on this device (docs/account-switching.md):
   * public keys, and what their own profiles call them. Nothing secret.
   */
  accounts(): Promise<KeptAccountInfo[]>;
  /**
   * Switch to one of them: no password, no relay. This signer then holds
   * its session. `locked` means the optional lock must be opened first
   * (`lockOpen`); null means it is no longer kept here.
   */
  switchAccount(pubkey: string, waiting?: () => void): Promise<{ pubkey: string } | { locked: true } | null>;
  /**
   * Make room to sign in as another account: nobody is signed in, and everyone kept stays kept. This and a switch wait
   * for a payment that is going, as a sign-out does; `waiting` is told when there is one.
   */
  addAccount(waiting?: () => void): Promise<void>;
  /** Whether a session is unlocked and ready to sign. */
  isUnlocked(): Promise<boolean>;
  /** The signed-in public key (hex). Rejects if no session is unlocked. */
  getPublicKey(): Promise<string>;
  /** For the sign-in address's review page only. Never available to a signer-only session. */
  /** The whole backlog in one review: what it comes to, before the press; and, after it, all of it signed and sent. */
  previewBacklogBring(request: BringRequest): Promise<BringPreview>;
  bringBacklog(request: BringRequest, ids: string[], pending: () => Promise<boolean>, progress: (done: number) => void): Promise<BringResult>;
  signBacklog(request: import("./embedded/backlog.js").BacklogRequest): Promise<NostrEvent[]>;
  signEvent(event: SignEventPayload): Promise<NostrEvent>;
  nip44Encrypt(peerPublicKey: string, plaintext: string): Promise<string>;
  nip44Decrypt(peerPublicKey: string, payload: string): Promise<string>;
  /**
   * Signer hand-off (docs/sign-in-window.md), receiving side, first step: a
   * throwaway public key for a window of this same origin to seal the
   * hand-off to. Use it once.
   */
  beginHandoff(): Promise<string>;
  /**
   * Sending side: seal this session's everyday key (and nothing else) to the
   * receiving worker's throwaway key. Rejects if no session is unlocked, or
   * if this session itself arrived by a hand-off. The caller must deliver the
   * result only to a frame of this origin.
   */
  exportHandoff(
    recipientPublicKey: string,
    app?: { site: string; permissions: unknown },
    /** The site the hand-off is for, as the signer reported it. Sealed with the key. */
    site?: string,
    /** The user left "remember" ticked in the window. Without it nothing is kept. */
    remember?: boolean,
    /** The user allowed every site of this family, `https://*.domain` (docs/site-family.md). Only with `remember`. */
    family?: string,
    /** What the user let this world do beyond a note and a reaction, by name ("follows"). Never with `app` or `family`. */
    more?: readonly string[],
    /** Handing over again what was allowed earlier: when that was, in seconds. The date is kept, never a later one. */
    at?: number
  ): Promise<{ senderPublicKey: string; payload: string }>;
  /**
   * Whether what was allowed at `at` for this site (and its family, where that is handed over too) is known to stand:
   * relays are asked now for a take-back. False where that couldn't be learned, and with the lock on.
   */
  allowedStands(what: { site: string; family?: string; at: number }): Promise<boolean>;
  /** The optional lock (docs/sign-in-window.md §SW12): whether it is on, and whether it is locked now. */
  /**
   * The person's own password, or what their passkey derives, checked against the account signed in here. For five minutes
   * after it a limit may be raised; before, raising one fails as `ProofNeededError`.
   */
  proveSelf(credential: { loginName: string; password: string }): Promise<void>;
  lockStatus(): Promise<LockStatusResult>;
  /**
   * Open the lock, with the PIN or with the device's PRF output (base64url).
   * On success this signer holds the session. A wrong try is counted; one
   * too many removes the lock and what was cached.
   */
  lockOpen(with_: { pin?: string; prfOutput?: string }): Promise<{ ok: boolean; left: number; removed: boolean; wordsUnsaved?: true }>;
  /**
   * At the sign-in address, before a hand-off: fetch this account's own
   * signed profile (kind 0) and check it. What is found is sealed into the
   * next hand-off by the worker. Resolves null when there is none, or no
   * relay answered. Refused in a session that arrived by a hand-off.
   */
  loadProfile(options?: { profile?: boolean }): Promise<Profile | null>;
  /**
   * At the sign-in address: take a site back, or every site
   * (docs/take-back.md). Publishes the record every embedded signer obeys.
   * `ok` false means nothing was taken back.
   */
  takeBack(what: { site: string; /** VR way only: the sign-in stays. */ vr?: true } | { all: true } | { device: string }): Promise<{ ok: boolean; accepted: number; of: number }>;
  /**
   * The account's files (docs/files.md), for BitLogin's own pages: the index of folders, a permission note for
   * one file at one server, and the list of servers. A full session only. A page that asks must be BitLogin's own.
   */
  drive: {
    load(): Promise<DriveState>;
    save(changes: DriveSave): Promise<DriveState>;
    auth(verb: "upload" | "delete" | "get", server: string, sha256: string): Promise<string>;
    /** The account's own server list; with `ranked`, also the servers people use (asked only where one is chosen). */
    servers(ranked?: boolean, surely?: boolean): Promise<{ mine: string[]; ranked: RankedServer[]; sure: boolean }>;
    /** The browser's own copy of the folders, asking no relay: to show at once, marked as being checked. */
    peek(): Promise<DriveState>;
    /** Whose Drive it is. */
    pubkey(): Promise<string>;
    setServers(servers: string[]): Promise<string[]>;
  };
  /** The words of the account's newest profile note on relays, or null; and whether any relay answered. */
  publicProfileRead(): Promise<import("./worker/profileEdit.js").ProfileDraft>;
  publicProfileSave(draft: import("./worker/profileEdit.js").ProfileDraft): Promise<{ accepted: number; profile?: import("./embedded/profile.js").Profile }>;
  profileContent(): Promise<{ content: string | null; answered: boolean }>;
  /** Carrying a guest to BitPortal's new address (embedded/carry.ts): the new side's one-time key, for `site`. */
  carryReady(site: string): Promise<string>;
  /** The old side: the guest's phrase sealed to that key. */
  carrySeal(site: string, to: string): Promise<{ senderPublicKey: string; payload: string }>;
  /** The new side: open it with the one-time key and keep the guest. Its public key. */
  carryOpen(site: string, sealed: { senderPublicKey: string; payload: string }): Promise<string>;
  /**
   * BitLogin's own window, opened by a world whose visitor is its family's guest (docs/guest-accounts.md G6a): a
   * one-time key for the world's BitLogin frame to seal the guest to.
   */
  windowGuestReady(): Promise<string>;
  /** That guest, opened here and kept for the sign-up that secures it (the widget's `securePaired`). Its public key. */
  windowGuestOpen(sealed: { senderPublicKey: string; payload: string }): Promise<string>;
  /** BitLogin's own page only: the account's newest look, as relays hold it (docs/look-signed-once.md). */
  lookCurrent(): Promise<{ event: NostrEvent | null; answered: boolean }>;
  /** BitLogin's own page only: sign a look note exactly as BitLogin built it, and publish it. */
  lookSave(event: { kind: number; tags: string[][]; content: string; created_at: number }): Promise<{ event: NostrEvent; accepted: number }>;
  /** The person's own item with this name (kind 37303), where relays have one: what a new one would replace. */
  itemCurrent(d: string): Promise<{ event: NostrEvent | null; answered: boolean }>;
  /** An item, signed and published to the person's relays: only one BitLogin's page built, with every file saved. */
  itemSave(event: { kind: number; tags: string[][]; content: string; created_at: number }): Promise<{ event: NostrEvent; accepted: number }>;
  /**
   * Paying and buying (docs/paying.md), for BitLogin's own sign-in page and panel, and refused anywhere else:
   * whom a tip is for, a listing as relays hold it, a buyer's permission note for one request to a selling
   * service BitLogin knows, and the receipts kept with the account.
   */
  /**
   * A world owner's lists (embedded/guests.ts), for BitLogin's own sign-in page and panel, and refused anywhere else:
   * the newest of this account's lists for a world on relays, and a new one signed, built in the worker.
   */
  guests: {
    find(subject: string, scope: "user-allow" | "user-deny"): Promise<{ event: NostrEvent | null; answered: boolean }>;
    /** `replaces` is the list the change was made to, or null. Fails as `ListChangedError` where relays hold a newer one. */
    sign(subject: string, scope: "user-allow" | "user-deny", people: string[], replaces: { id: string; created_at: number } | null): Promise<NostrEvent>;
  };
  pay: {
    profile(pubkey: string): Promise<{ name: string; address: string; answered: boolean }>;
    listing(coordinate: string, relays: string[]): Promise<{ event: NostrEvent | null; answered: boolean }>;
    auth(request: { url: string; method: "GET" | "POST"; payload?: string }): Promise<string>;
    receipts(): Promise<ReceiptsState>;
    /** The browser's own copy of the receipts, asking no relay: to show at once, marked as being checked. */
    receiptsPeek(): Promise<ReceiptsState>;
    /** `heard`: what a selling service just said of purchases that are closed, or no longer are. */
    keep(receipts: KeptReceipt[], heard?: HeardPurchase[]): Promise<ReceiptsState>;
    /** The most a site may ask for at once with no receipt, in sats (0: no limit), kept with the account. */
    settings(): Promise<PaySettings>;
    setLimit(limitSats: number): Promise<PaySettings>;
    /** Remember a purchase begun, before its first payment; and let one go, once it is finished or can't be. */
    keepOrder(order: Omit<OpenOrder, "at">): Promise<PaySettings>;
    dropOrder(order: string): Promise<PaySettings>;
    /** A part of a kept order was paid: its proof goes with every later check, and it is never paid again. */
    notePaid(order: string, part: PaidPart): Promise<PaySettings>;
    /** Before a mint is asked to pay a part of a kept order: which mint, and its id for the payment. Throws: then it isn't paid. */
    noteTried(order: string, part: TriedPart): Promise<PaySettings>;
  };
  /**
   * The account's ecash wallet (docs/ecash.md), for BitLogin's own pages: what it holds, its mints, and the
   * roll-over that replaces spent records. A full session only. The tokens returned are bearer money: a page
   * that asks for them must be BitLogin's own, and must never pass them to a site.
   */
  ecash: {
    load(): Promise<EcashState>;
    setMints(mints: string[]): Promise<EcashState>;
    /** `sealed` is called once the new proofs are sealed in this browser, before any relay is asked. */
    roll(roll: EcashRoll, sealed?: () => void): Promise<EcashState>;
    /** Whether what a mint is about to issue can be kept now: no, after a sign-out by clearing, past its grace. */
    canKeep(of?: string): Promise<boolean | "cleared" | "other">;
    /** The mints people recommend (NIP-87), the user's own follows first. */
    recommended(): Promise<RankedMint[]>;
    /** The browser's own copy of the wallet, asking no relay: to show at once, marked as being checked. */
    peek(): Promise<EcashState>;
    /** What a payment is about to ask a mint to make, written down first (worker/ecashBegun.ts). */
    begun(change: BegunChange): Promise<EcashBegun[]>;
    /** Invoices made to add sats, written down before they are shown (worker/ecashFunding.ts). */
    funding(change: FundingChange): Promise<EcashFunding[]>;
    /**
     * The seed's actions in the worker (docs/ecash-seed-counter.md): the worker keeps the seed and the counters, and
     * none of these hands out what unblinds a counter the page names.
     */
    seed: SeedWorker;
    /** Keep a mint keyset's trial with the wallet record, for every device. */
    /** Write down which keysets the wallet's mints list, for a later restore. */
    noteLists(seen: { mint: string; ids: string[] }[]): Promise<EcashState>;
    keepTrial(trial: { mint: string; keysetId: string; outcome: "passed" | "failed" }): Promise<EcashState>;
  };
  /**
   * In the embedded signer: ask the user's relays whether this site was
   * taken back, if it is time to. "ended" means the grant is gone.
   */
  checkTakenBack(site: string, fresh?: boolean): Promise<"ok" | "ended" | "stale" | "vr-off">;
  /** VR way turned off in the world itself: at once, and kept. */
  vrOff(): Promise<void>;
  /** Allow in VR (docs/vr-way.md): this family site let do more, at the press on BitLogin's card. What it may do now. */
  vrAllowMore(more: WorldMore[]): Promise<WorldMore[]>;
  /** Allow in VR for an application's own client (docs/vr-way.md): its set kept as its own grant, at the press. */
  vrAllowApp(permissions: AppPermissions): Promise<boolean>;
  /** VR way: tell the phone of a payment made in VR here (the account's own message to itself). */
  vrNotice(paid: number): Promise<{ sent: number }>;
  /** VR way: tell the phone that this world was shown a receipt for something bought elsewhere. */
  vrNoticeShown(title: string): Promise<{ sent: number }>;
  /** VR way: whether a profile or relay list a world proposes would be signed here. Throws, in words, where not. */
  vrProposeCheck(event: { kind: number; content: string; tags: string[][] }): Promise<void>;
  /** VR way: a deletion of notes posted through this world. `dry` says what would go, and signs nothing. */
  vrDelete(ids: string[], reason: string, dry?: boolean): Promise<{ lines: string[]; event?: NostrEvent }>;
  /** "Payments made in VR", from the wallet's own history: for BitLogin's own pages. */
  vrPayments(): Promise<{ sats: number; site: string; at: number }[]>;
  /** The apps signed in to with the widget inside them, and when each was last taken back: for BitLogin's own /sites/. */
  signedInList(): Promise<{ site: string; at: number; takenBackAt?: number }[]>;
  /**
   * In a session that arrived by a hand-off for a site that declared no
   * permissions: a room pass (NSWP kind 27300) for that site, naming the
   * given session key. Everything else in it is the worker's own.
   */
  roomPass(session: string): Promise<NostrEvent>;
  /**
   * In the same kind of session: what the world keeps for its visitor
   * (NSWP-12). A save for the site the session serves, signed; where that
   * site's save in a slot is kept; and a save opened, only if it is that
   * site's. Each is refused for anything else.
   */
  worldSave(slot: string, data: string): Promise<NostrEvent>;
  worldFind(slot: string): Promise<string>;
  worldOpen(event: unknown): Promise<{ slot: string; data: string; at: number }>;
  /** In the same kind of session: a record signed for that world a moment ago, sent to BitRelay, signed in there as the person. */
  relayPublish(event: unknown, earlier?: boolean): Promise<RelaySent>;
  /**
   * In the same kind of session, for a world the user let change who they
   * follow (NSWP-14): their follow list with one person added or taken out,
   * signed. `list` is their newest as the world found it, or null.
   */
  worldFollow(list: unknown, change: { add?: string; remove?: string }): Promise<NostrEvent>;
  /**
   * In the same kind of session, for a guest or for a world the user let put things in their bag (docs/bag-add.md):
   * their newest bag with that one item put last, signed; or why not.
   */
  worldBagAdd(item: string, bag?: unknown, hints?: readonly string[]): Promise<WorldBagAddResult>;
  /** In the same kind of session: a score on one of a world's boards (NSWP-15), built whole in the worker and marked with the site the session serves. */
  worldScore(world: string, board: string, score: number, more?: { title?: string; format?: "time" }): Promise<NostrEvent>;
  /** In the same kind of session: an achievement held in a world (NSWP-16), built whole in the worker and marked with the site the session serves. */
  worldAchieve(world: string, achievement: string, title: string): Promise<NostrEvent>;
  /**
   * In the same kind of session, for a world the user let send and read
   * their private messages (NSWP-14): a message written and sealed twice; a
   * wrap opened; and the list of where their messages reach them, signed.
   */
  worldSeal(to: string, text: string): Promise<{ message: WrittenMessage; seals: [NostrEvent, NostrEvent] }>;
  worldUnwrap(event: unknown): Promise<ReadMessage>;
  worldReach(relays: string[]): Promise<NostrEvent>;
  /**
   * Your sessions relay (docs/sessions-relay.md), for a world served from the relay's own address: its sign-in, built
   * whole; a message to a session heard, sealed twice; a wrap opened where it is of the threads.
   */
  sessionsAuth(relay: string, challenge: string): Promise<NostrEvent>;
  /** A world's Messages signing in to a relay that asked (docs/message-relay-sign-in.md). */
  messagesAuth(relay: string, challenge: string): Promise<NostrEvent>;
  sessionsSeal(to: string, text: string, replyTo?: string): Promise<{ message: SessionsMessage; seals: [NostrEvent, NostrEvent] }>;
  sessionsOpen(event: unknown): Promise<{ message: SessionsMessage } | { refused: OpenRefusal }>;
  /** BitLogin's own account page: the sessions relay set, and setting or turning it off. */
  sessionsRelayLoad(): Promise<SessionsRelaySetting>;
  sessionsRelaySave(change: { relay?: string; on?: boolean }): Promise<SessionsRelaySetting & { saved: boolean }>;
  /**
   * Receiving side, last step: open the hand-off. This signer then holds a
   * signer-only session, in memory: it can sign and say who it is, and
   * nothing else, and nothing is cached.
   */
  acceptHandoff(
    sealed: { senderPublicKey: string; payload: string }
  ): Promise<{ pubkey: string; app?: { site: string; permissions: AppPermissions }; site?: string; profile?: Profile; remember?: boolean; family?: string; more?: WorldMore[]; /** Way 2: the headset's own key; `pubkey` is then the account's, and this the grant. */ deviceGrant?: NostrEvent; devicePubkey?: string; /** VR way, chosen at the pairing. */ vr?: true; /** It carried an application's set too, for a grant of its own. */ beside?: true }>;
  /**
   * For a session an application was approved for (docs/sign-in-window.md
   * §SW9.5). Each rejects unless the session carries a permission set that
   * covers it: the worker decides, not the caller.
   */
  appEncrypt(peerPublicKey: string, text: string, scheme?: "nip44" | "nip04"): Promise<string>;
  /** Only against a key in the set's `peers`. */
  appDecrypt(peerPublicKey: string, text: string, scheme?: "nip44" | "nip04"): Promise<string>;
  /** The content of a whole signed event of a kind the set may read. */
  appDecryptEvent(event: unknown): Promise<string>;
  /** Whether a note has a text in it that is sealed to this account. */
  sealedInside(note: { kind: number; tags: string[][]; content: string }): Promise<boolean>;
  /** Whether the unlocked session arrived by a hand-off and can only sign. */
  isSignerOnly(): Promise<boolean>;
  /**
   * For the embedded signer (docs/sign-in-window.md §SW11): keep this
   * hand-off for one asking site, encrypted at rest, until `until`
   * (seconds; no end of its own since 2026-12-04, except seven days for a site let read messages), so the user is not asked again on
   * that site's next page load. Only a signer-only session can be kept.
   * Resolves false where it could not be kept.
   */
  keepSignerGrant(grant: { site: string; until: number; name?: string; /** A world's signer: a set the hand-off carries is let go of here. */ asWorld?: boolean }): Promise<boolean>;
  /**
   * Take up what was kept for a site, if it is still in date: this signer
   * then holds a signer-only session. Null when nothing is kept for it.
   */
  restoreSignerGrant(
    site: string,
    /** The family the site is in (publicSuffix.ts): its grant is taken up where the site has none of its own. */
    family?: string,
    /** Make the family's guest account where nobody is signed in here and none is kept (docs/guest-accounts.md). */
    guest?: boolean,
    /** The frame's page declared an application's set: only then is an own grant that carries one taken up. */
    asApplication?: boolean,
    /** Where nothing is kept, the account signed in to BitLogin itself, on its own storage (docs/no-allow.md). */
    visitor?: boolean,
    /** With `asApplication`: the set the page declared, held with no Allow by BitBlocks' own apps only (NA9). */
    permissions?: AppPermissions,
    /** The family's guest and nothing else: after a sign-out. */
    onlyGuest?: boolean
  ): Promise<{ pubkey: string; /** The account signed in to BitLogin itself (docs/no-allow.md). */ visitor?: true; /** With it: their lock is on. */ lockOn?: true; /** "Don't ask again in this world" was said, as this account. */ noAsk?: true; until: number; name?: string; profile?: Profile; check?: "fresh" | "due" | "overdue"; family?: string; memberOf?: string; more?: WorldMore[]; permissions?: AppPermissions; guest?: boolean; /** Way 2: kept with the headset's own key. */ deviceGrant?: NostrEvent; devicePubkey?: string; /** VR way, kept with the grant. */ vr?: true } | null>;
  /** Count one signature for a site before it is made, where loading its page again can't lose it (keptCounts.ts). */
  countSigned(site: string, what: SignedWhat): Promise<"ok" | "slow" | "unsaved">;
  /** Forget a site. */
  forgetSignerGrant(site: string, /** Its family: the family's grant of the same account goes too. */ family?: string, /** Signed out by the person's own press: remembered here (`signedOutOf`). */ byPress?: boolean): Promise<void>;
  /** Whether the person signed out of this site or its family here, with no sign-in kept here since. */
  signedOutOf(site: string, family?: string): Promise<boolean>;
  /** Whether a guest account is kept here for a family: its public key, or null (docs/guest-accounts.md). */
  guestStatus(family: string): Promise<string | null>;
  /** Who is signed in to BitLogin (public key and name only), where this frame runs on BitLogin's own storage. */
  knownVisitor(): Promise<{ pubkey: string; name?: string; picture?: string } | null>;
  /** "Don't ask again in this world" (docs/no-allow.md NA2), as the account this signer holds for its world. */
  noAskSet(): Promise<boolean>;
  /** The worlds that don't ask, for BitLogin's own /sites/ page. */
  noAskList(): Promise<{ site: string; pubkey: string; at: number }[]>;
  /** A world asks again. */
  noAskForget(site: string, pubkey?: string): Promise<void>;
  /** Whether this signer's worker runs on BitLogin's own storage, in a frame (docs/storage-access.md). */
  onOwnStorage(): Promise<boolean>;
  /** Carrying a world's own store into BitLogin's own, once (SA6): each step as the worker has it. */
  liftReady(site: string, family?: string): Promise<{ to: string | null; grant: boolean; familyGrant: boolean; guest: boolean }>;
  liftSeal(payload: { site: string; family?: string; to: string; grant: boolean; familyGrant: boolean; guest: boolean }): Promise<{ senderPublicKey: string; payload: string } | null>;
  liftOpen(payload: { site: string; family?: string; sealed: { senderPublicKey: string; payload: string } }): Promise<{ kept: string[]; guest: "kept" | "apart" | "same" | null }>;
  liftDone(payload: { site: string; family?: string; kept: string[]; guest: boolean }): Promise<void>;
  /** The panel's own sign-in, carried at the press (SA6). */
  liftSessionReady(): Promise<{ to: string | null; why?: "locked" }>;
  liftSessionSeal(to: string): Promise<{ senderPublicKey: string; payload: string } | null>;
  liftSessionOpen(sealed: { senderPublicKey: string; payload: string }): Promise<"kept" | "beside" | "locked">;
  /** Bringing BitLogin's sign-ins to login.bitportal.network, once (docs/one-site-login.md): the new address's key. */
  moveReady(): Promise<string | null>;
  /** At bitlogin.network: what it keeps, sealed for `forAddress` only; "locked" where the lock is to be opened first. */
  moveSeal(to: string, forAddress: string): Promise<{ senderPublicKey: string; payload: string } | "locked" | null>;
  /** At the new address: kept, as it was there. */
  moveOpen(sealed: { senderPublicKey: string; payload: string }): Promise<{ accounts: number; guest: boolean; grants: number; locked: boolean }>;
  /**
   * A headset signed in from a phone (docs/pair-a-headset.md). In the embedded signer: begin (a code to show), and
   * ask how it stands; once paired, what arrived is as `acceptHandoff` gives it. On BitLogin's own /pair: find the
   * offer by its code, send the number to match, end it, or answer it.
   */
  pairBegin(site: string, device: string): Promise<{ code: string; expires: number }>;
  pairPoll(): Promise<{ status: "waiting" | "found" | "paired" | "ended" | "expired"; number?: number; got?: Awaited<ReturnType<HeadlessSigner["acceptHandoff"]>> }>;
  pairCancel(): Promise<void>;
  /**
   * Way 1, on BitLogin's own /headset/ page: offer a code for the world's signer (`to`, its one-time hand-off key, from
   * its "frame"), and ask how it stands. What a phone sends is handed back sealed, for that signer: never opened here.
   */
  headsetBegin(site: string, device: string, to: string | undefined, /** The headset's guest is to be secured on the phone. */ create?: boolean, /** What the world's application asks for, for the phone to show and allow (2026-12-07). */ wants?: unknown, /** The whole account too, sealed to this page's own key from `beginHandoff` (docs/phone-shows-the-code.md W2). */ account?: string, /** The phone's QR, as the browser's scan read it: answered instead of a code offered (Q2, Q3). */ scanned?: string, /** The world asks for a folder of its own in the person's files: said on the phone, in the same Allow. */ own?: boolean): Promise<{ code: string; expires: number }>;
  headsetPoll(): Promise<{ status: "waiting" | "found" | "picked" | "paired" | "ended" | "expired"; number?: number; /** Ended by a phone that couldn't finish. */ failed?: boolean; sealed?: { senderPublicKey: string; payload: string }; account?: { senderPublicKey: string; payload: string }; phone?: string }>;
  /** The whole account from a phone, opened by this page's own worker and kept as a password sign-in is (W5). */
  acceptAccount(sealed: { senderPublicKey: string; payload: string }): Promise<{ session: "kept" | "beside" | "here" | "locked"; everydayPublicKey?: string }>;
  /** Way 1, once paired: tell the phone whether the world took it, once. */
  headsetTell(signedIn: boolean): Promise<void>;
  /** The guest's phrase, as the world's signer sealed it, to the phone that typed this headset's number. */
  headsetSend(sealed: { senderPublicKey: string; payload: string }): Promise<void>;
  /** In a signer frame signed in as a guest: its phrase, sealed to a phone's throwaway key. */
  sealGuest(to: string): Promise<{ senderPublicKey: string; payload: string }>;
  /** On the phone: the number the person typed. Resolves once the headset's guest is here to be secured; throws otherwise. */
  pairPick(offer: string, number: number): Promise<void>;
  headsetCancel(): Promise<void>;
  pairFind(code: string): Promise<PairOffer[]>;
  /** On the phone: show a QR for devices to scan (docs/phone-shows-the-code.md Q1). */
  pairQrShow(): Promise<{ text: string; expires: number } | { unreachable: true }>;
  /** What answered it: one device (its offer), two or more (all refused), or nothing yet, or in time. */
  pairQrPoll(): Promise<{ status: "waiting" | "found" | "two" | "expired"; offers?: PairOffer[] }>;
  pairFound(offer: string): Promise<number>;
  /** `failed`: the person said yes, and this phone couldn't do it, so the headset can say so. */
  pairEnd(offer: string, failed?: boolean): Promise<void>;
  pairAnswer(offer: string, number: number, family?: string, /** VR way, chosen on the phone. */ vr?: boolean): Promise<{ device: string; /** Way 2: the headset's own key, public half. */ deviceKey?: string; /** The whole account, where the offer asked for it: whether it was sent. */ account?: boolean }>;
  /** Way 1, on the phone after the answer: what the headset said. true: signed in there; false: the world didn't take it; null: no word. */
  pairOutcome(): Promise<boolean | null>;
  /** Way 2, on the phone: sign a headset's own key out, on the account's list of devices signed out. */
  signOutDevice(deviceKey: string): Promise<{ ok: boolean; accepted: number; of: number }>;
  /** In the embedded signer: keep, and read back, the receipts BitLogin's own page handed it for this site (docs/paying.md). */
  holdReceipts(site: string, receipts: NostrEvent[]): Promise<void>;
  heldReceipts(site: string): Promise<NostrEvent[]>;
  /** Clear the cached session for this origin. */
  logout(): Promise<void>;
  /** Tear down the crypto worker. The signer is unusable afterward; create a
   *  new one to sign again. */
  destroy(): void;
}

const NO_SESSION =
  "BitLogin: no session is unlocked. Call restore() first, or have the user sign in once via <bitlogin-auth>.";

/**
 * Create a headless signer and configure its worker. Call `restore()` next to
 * pick up an existing session.
 */
export async function createHeadlessSigner(options: HeadlessSignerOptions = {}): Promise<HeadlessSigner> {
  const client = new WorkerClient(options.storageHandle ? { handle: options.storageHandle } : options.ownStorage === false ? { ownStorage: false } : {});
  const { signal } = options;
  if (signal?.aborted) client.terminate();
  else signal?.addEventListener("abort", () => client.terminate(), { once: true });
  await client.configure({
    vaultRelayUrls: options.vaultRelays ?? [],
    discoveryRelayUrls: options.discoveryRelays ?? [],
    ...(options.deviceKeys === true ? { deviceKeys: true } : {}),
    ...(options.vrWay === true ? { vrWay: true } : {}),
    ...(isOwnBitLoginPage() ? { ownPage: true } : {})
  });

  let pubkey: string | null = null;
  /** Why the last restore found nothing, where a cached session couldn't be read: an error's name only. */
  let notRestored: string | undefined;

  const requirePubkey = async (): Promise<string> => {
    if (pubkey) return pubkey;
    const status = await client.getSessionStatus();
    if (!status.unlocked || !status.everydayPublicKey) throw new Error(NO_SESSION);
    pubkey = status.everydayPublicKey;
    return pubkey;
  };

  /** The wallet's seed in the worker: of one account alone where it is named, and refused where another is signed in. */
  const seedOf = (of?: string): SeedWorker => ({
    async lane(keysetId) {
      await requirePubkey();
      return (await client.ecashLaneGet(keysetId, of)).state;
    },
    async shared(keysetId) {
      await requirePubkey();
      return (await client.ecashLaneGet(keysetId, of)).shared;
    },
    async draw(keysetId, lane) {
      await requirePubkey();
      return (await client.ecashDraw(keysetId, lane, of)).state;
    },
    async reserve(keysetId, amounts, keyset) {
      await requirePubkey();
      return client.ecashReserve(keysetId, amounts, keyset, of);
    },
    async forward(keysetId, next) {
      await requirePubkey();
      return (await client.ecashForward(keysetId, next, of)).state;
    },
    async blinded(keysetId, from, count) {
      await requirePubkey();
      return (await client.ecashBlinded(keysetId, from, count, of)).blinded;
    },
    async unblind(keysetId, keyset, found) {
      await requirePubkey();
      return (await client.ecashUnblind(keysetId, keyset, found, of)).proofs as never;
    },
    async trialOutput(keysetId, keyset) {
      await requirePubkey();
      return (await client.ecashTrialOutput(keysetId, keyset, of)).output;
    },
    async repin(keysetId, keyset) {
      await requirePubkey();
      await client.ecashRepin(keysetId, keyset, of);
    }
  });

  return {
    async restore() {
      const res = await client.restoreSession();
      // Its 12 words aren't saved yet: the widget shows that step first, and nothing here goes on before it.
      pubkey = res.restored && res.everydayPublicKey && !res.wordsUnsaved ? res.everydayPublicKey : null;
      notRestored = pubkey ? undefined : res.wordsUnsaved ? "WordsUnsaved" : res.why;
      return pubkey ? { pubkey } : null;
    },
    whyNotRestored() {
      return notRestored;
    },
    onSignedOut(listener) {
      client.onSignedOut = (why) => {
        pubkey = null;
        listener(why);
      };
    },
    carryFiles(door) {
      client.onFileAsk = door;
    },
    onAgentsChanged(listener) {
      client.onAgentsChanged = listener;
    },
    async agentsSessions() {
      return client.agentsSessions();
    },
    async agentsComment(ask) {
      return client.agentsComment(ask);
    },
    async agentsComments(ids) {
      return client.agentsComments(ids);
    },
    async agentsAllowed(fresh, start) {
      return (await client.agentsAllowed(fresh, start)).allowed;
    },
    async ownAllowed(fresh) {
      return (await client.ownAllowed(fresh)).allowed;
    },
    ownPut: (ask, step) => client.ownPut(ask, step),
    ownWorlds: () => client.ownWorlds(),
    ownVersions: (key) => client.ownVersions(key),
    ownGet: (file) => client.ownGet(file),
    ownName: (file, name) => client.ownName(file, name),
    ownRemove: (file) => client.ownRemove(file),
    async siteYesList(kept) {
      await requirePubkey();
      return client.siteYesList(kept);
    },
    async siteYesSet(site, on, what, bitrelay, words) {
      await requirePubkey();
      return client.siteYesSet(site, on, what, bitrelay, words);
    },
    onTakenBack(listener) {
      client.onTakenBack = () => {
        pubkey = null;
        listener();
      };
    },
    async watchTakenBack(on) {
      await client.signerWatch(on);
    },
    async accounts() {
      return (await client.accountsList()).accounts;
    },
    async switchAccount(to, waiting) {
      const res = await afterPayments(() => client.accountsSwitch(to), { waiting, save: () => client.paySettingsLoad() });
      if (res.locked) return { locked: true };
      pubkey = res.restored && res.everydayPublicKey ? res.everydayPublicKey : null;
      return pubkey ? { pubkey } : null;
    },
    async addAccount(waiting) {
      await afterPayments(() => client.accountsAdd(), { waiting, save: () => client.paySettingsLoad() });
      pubkey = null;
    },
    async isUnlocked() {
      if (pubkey) return true;
      const status = await client.getSessionStatus();
      if (status.unlocked && status.everydayPublicKey) pubkey = status.everydayPublicKey;
      return Boolean(status.unlocked);
    },
    getPublicKey() {
      return requirePubkey();
    },
    async previewBacklogImport(request) {
      await requirePubkey();
      return client.previewBacklogImport(request);
    },
    async importBacklog(request, pending) {
      await requirePubkey();
      return publishBacklogImport(request, pending, batch => client.postBacklogImport(batch));
    },
    async previewBacklogBring(request) {
      await requirePubkey();
      return client.previewBacklogBring(request);
    },
    async bringBacklog(request, ids, pending, progress) {
      await requirePubkey();
      return publishBacklogBring(request, ids, pending, (batch) => client.postBacklogBring(batch), progress);
    },
    async signBacklog(request) {
      await requirePubkey();
      return client.signBacklog(request);
    },
    async signEvent(event) {
      await requirePubkey();
      return client.signEvent(event);
    },
    async nip44Encrypt(peerPublicKey, plaintext) {
      await requirePubkey();
      return (await client.nip44Encrypt({ peerPublicKey, plaintext })).ciphertext;
    },
    async nip44Decrypt(peerPublicKey, payload) {
      await requirePubkey();
      return (await client.nip44Decrypt({ peerPublicKey, payload })).plaintext;
    },
    async beginHandoff() {
      return (await client.handoffBegin()).recipientPublicKey;
    },
    async exportHandoff(recipientPublicKey, app, site, remember, family, more, at) {
      await requirePubkey();
      return client.handoffExport({ recipientPublicKey, ...(app ? { app } : {}), ...(site ? { site } : {}), ...(remember ? { remember: true } : {}), ...(family ? { family } : {}), ...(more?.length ? { more: [...more] } : {}), ...(at ? { at } : {}) });
    },
    async allowedStands(what) {
      await requirePubkey();
      return (await client.allowedStands(what)).stands;
    },
    async proveSelf(credential) {
      await requirePubkey();
      await client.proveSelf(credential);
    },
    async lockStatus() {
      return client.lockStatus();
    },
    async lockOpen(with_) {
      const res = await client.lockOpen(with_);
      pubkey = res.ok && res.everydayPublicKey && !res.wordsUnsaved ? res.everydayPublicKey : null;
      return { ok: res.ok, left: res.left, removed: res.removed, ...(res.wordsUnsaved ? { wordsUnsaved: true as const } : {}) };
    },
    async loadProfile(options = {}) {
      await requirePubkey();
      return (await client.loadProfile(options)).profile ?? null;
    },
    async publicProfileRead() {
      await requirePubkey();
      return client.publicProfileRead();
    },
    async publicProfileSave(draft) {
      await requirePubkey();
      return client.publicProfileSave(draft);
    },
    async profileContent() {
      await requirePubkey();
      return client.profileContent();
    },
    async carryReady(site) {
      return (await client.carryReady(site)).to;
    },
    async carrySeal(site, to) {
      return (await client.carrySeal(site, to)).sealed;
    },
    async carryOpen(site, sealed) {
      return (await client.carryOpen(site, sealed)).pubkey;
    },
    async windowGuestReady() {
      return (await client.windowGuestReady()).to;
    },
    async windowGuestOpen(sealed) {
      return (await client.windowGuestOpen(sealed)).pubkey;
    },
    async lookCurrent() {
      await requirePubkey();
      return client.lookCurrent();
    },
    async lookSave(event) {
      await requirePubkey();
      return client.lookSave(event);
    },
    async itemCurrent(d) {
      await requirePubkey();
      return client.itemCurrent(d);
    },
    async itemSave(event) {
      await requirePubkey();
      return client.itemSave(event);
    },
    guests: {
      async find(subject, scope) {
        await requirePubkey();
        return client.guestListFind({ subject, scope });
      },
      async sign(subject, scope, people, replaces) {
        await requirePubkey();
        return (await client.guestListSign({ subject, scope, people, replaces })).event;
      }
    },
    pay: {
      async profile(who) {
        await requirePubkey();
        return client.payProfile(who);
      },
      async listing(coordinate, relays) {
        await requirePubkey();
        return client.payListing({ coordinate, relays });
      },
      async auth(request) {
        await requirePubkey();
        return (await client.unlockAuth(request)).token;
      },
      async receipts() {
        await requirePubkey();
        return client.receiptsLoad();
      },
      async receiptsPeek() {
        await requirePubkey();
        return client.receiptsPeek();
      },
      async keep(receipts, heard) {
        await requirePubkey();
        return client.receiptsKeep(receipts, heard);
      },
      async settings() {
        await requirePubkey();
        return client.paySettingsLoad();
      },
      async setLimit(limitSats) {
        await requirePubkey();
        return client.paySettingsSave({ limitSats });
      },
      async keepOrder(order) {
        await requirePubkey();
        return client.paySettingsSave({ addOrder: order });
      },
      async dropOrder(order) {
        await requirePubkey();
        return client.paySettingsSave({ removeOrder: order });
      },
      async notePaid(order, part) {
        await requirePubkey();
        return client.paySettingsSave({ paidPart: { order, part } });
      },
      async noteTried(order, part) {
        await requirePubkey();
        return client.paySettingsSave({ triedPart: { order, part } });
      }
    },
    drive: {
      pubkey: () => requirePubkey(),
      async load() {
        await requirePubkey();
        return client.driveLoad();
      },
      async save(changes) {
        await requirePubkey();
        return client.driveSave(changes);
      },
      async auth(verb, server, sha256) {
        await requirePubkey();
        return (await client.blossomAuth({ verb, server, sha256 })).token;
      },
      async servers(ranked, surely) {
        await requirePubkey();
        return client.blossomServers(ranked === true, surely === true);
      },
      async peek() {
        await requirePubkey();
        return client.drivePeek();
      },
      async setServers(servers) {
        await requirePubkey();
        return (await client.blossomSetServers(servers)).mine;
      }
    },
    ecash: {
      async load() {
        await requirePubkey();
        return client.ecashLoad();
      },
      async setMints(mints) {
        await requirePubkey();
        return client.ecashSetMints(mints);
      },
      async canKeep(of) {
        const may = await client.ecashCanKeep(of);
        return may.cleared ? "cleared" : may.other ? "other" : may.keep;
      },
      async roll(roll, sealed) {
        // The worker decides, not this page's note of who is signed in: after a sign-out by clearing it still keeps
        // sats already in hand from a mint (2026-12-03), and with no one signed in it refuses, as before.
        return client.ecashRoll(roll, sealed);
      },
      async recommended() {
        await requirePubkey();
        return (await client.ecashMints()).mints;
      },
      async peek() {
        await requirePubkey();
        return client.ecashPeek();
      },
      async begun(change) {
        return (await client.ecashBegun(change)).begun;
      },
      async funding(change) {
        return (await client.ecashFunding(change)).funding;
      },
      seed: { ...seedOf(), as: (of) => seedOf(of) },
      async noteLists(seen) {
        await requirePubkey();
        return client.ecashNoteLists(seen);
      },
      async keepTrial(trial) {
        await requirePubkey();
        return client.ecashKeepTrial(trial);
      }
    },
    async takeBack(what) {
      await requirePubkey();
      return client.takeBack(what);
    },
    async checkTakenBack(site, fresh) {
      return (await client.signerCheck({ site, ...(fresh ? { fresh: true } : {}) })).state;
    },
    async roomPass(sessionKey) {
      return client.roomPass({ session: sessionKey });
    },
    async worldSave(slot, data) {
      return client.worldSave({ slot, data });
    },
    async worldFind(slot) {
      return (await client.worldFind({ slot })).d;
    },
    async worldOpen(event) {
      return client.worldOpen({ event });
    },
    async relayPublish(event, earlier) {
      return client.relayPublish({ event, ...(earlier ? { earlier } : {}) });
    },
    async worldFollow(list, change) {
      return client.worldFollow({ list, ...change });
    },
    async worldBagAdd(item, bag, hints) {
      return client.worldBagAdd({ item, ...(bag ? { bag } : {}), ...(hints?.length ? { hints: [...hints] } : {}) });
    },
    async worldSeal(to, text) {
      return client.worldSeal({ to, text });
    },
    async worldUnwrap(event) {
      return (await client.worldUnwrap({ event })).message;
    },
    async worldReach(relays) {
      return client.worldReach({ relays });
    },
    async messagesAuth(relay, challenge) {
      return client.messagesAuth({ relay, challenge });
    },
    async sessionsAuth(relay, challenge) {
      return client.sessionsAuth({ relay, challenge });
    },
    async sessionsSeal(to, text, replyTo) {
      return client.sessionsSeal({ to, text, ...(replyTo ? { replyTo } : {}) });
    },
    async sessionsOpen(event) {
      return client.sessionsOpen({ event });
    },
    async sessionsRelayLoad() {
      await requirePubkey();
      return client.sessionsRelayLoad();
    },
    async sessionsRelaySave(change) {
      await requirePubkey();
      return client.sessionsRelaySave(change);
    },
    async worldScore(world, board, score, more = {}) {
      return client.worldScore({ world, board, score, ...(more.title ? { title: more.title } : {}), ...(more.format === "time" ? { format: "time" as const } : {}) });
    },
    async worldAchieve(world, achievement, title) {
      return client.worldAchieve({ world, achievement, title });
    },
    async acceptHandoff(sealed) {
      const res = await client.handoffAccept(sealed);
      // Way 2: the session holds the headset's own key; who is signed in is the account the grant is from.
      pubkey = res.identity ?? res.everydayPublicKey;
      return { pubkey, ...(res.deviceGrant ? { deviceGrant: res.deviceGrant, devicePubkey: res.everydayPublicKey } : {}), ...(res.vr ? { vr: true as const } : {}), ...(res.beside ? { beside: true as const } : {}), ...(res.app ? { app: res.app } : {}), ...(res.site ? { site: res.site } : {}), ...(res.profile ? { profile: res.profile } : {}), ...(res.remember ? { remember: true } : {}), ...(res.family ? { family: res.family } : {}), ...(res.more?.length ? { more: res.more } : {}) };
    },
    async appEncrypt(peerPublicKey, text, scheme = "nip44") {
      return (await client.appEncrypt({ peerPublicKey, text, scheme })).text;
    },
    async appDecrypt(peerPublicKey, text, scheme = "nip44") {
      return (await client.appDecrypt({ peerPublicKey, text, scheme })).text;
    },
    async sealedInside(note) {
      return (await client.sealedInside(note)).sealed;
    },
    async appDecryptEvent(event) {
      return (await client.appDecryptEvent({ event })).text;
    },
    async isSignerOnly() {
      return Boolean((await client.getSessionStatus()).signerOnly);
    },
    async keepSignerGrant(grant) {
      return (await client.signerKeep(grant)).kept;
    },
    async restoreSignerGrant(site, family, guest, asApplication, visitor, permissions, onlyGuest) {
      const res = await client.signerRestore({ site, ...(family ? { family } : {}), ...(guest ? { guest: true } : {}), ...(asApplication ? { asApplication: true } : {}), ...(visitor ? { visitor: true } : {}), ...(asApplication && permissions ? { permissions } : {}), ...(onlyGuest ? { onlyGuest: true } : {}) });
      if (!res.restored || !res.everydayPublicKey || typeof res.until !== "number") return null;
      pubkey = res.identity ?? res.everydayPublicKey;
      return {
        pubkey,
        ...(res.deviceGrant ? { deviceGrant: res.deviceGrant, devicePubkey: res.everydayPublicKey } : {}),
        ...(res.vr ? { vr: true as const } : {}),
        until: res.until,
        ...(res.name ? { name: res.name } : {}),
        ...(res.profile ? { profile: res.profile } : {}),
        ...(res.check ? { check: res.check } : {}),
        ...(res.family ? { family: res.family } : {}),
        ...(res.memberOf ? { memberOf: res.memberOf } : {}),
        ...(res.more?.length ? { more: res.more } : {}),
        ...(res.permissions ? { permissions: res.permissions } : {}),
        ...(res.guest ? { guest: true } : {}),
        ...(res.visitor ? { visitor: true as const } : {}),
        ...(res.lockOn ? { lockOn: true as const } : {}),
        ...(res.noAsk ? { noAsk: true as const } : {})
      };
    },
    async countSigned(site, what) {
      return (await client.signerCount({ site, what })).answer;
    },
    async holdReceipts(site, receipts) {
      await client.signerHold({ site, receipts });
    },
    async heldReceipts(site) {
      return (await client.signerHeld(site)).receipts;
    },
    async forgetSignerGrant(site, family, byPress) {
      await client.signerForget({ site, ...(family ? { family } : {}), ...(byPress ? { byPress: true } : {}) });
    },
    async signedOutOf(site, family) {
      return (await client.signedOutOf({ site, ...(family ? { family } : {}) })).out;
    },
    onOwnStorage() {
      return client.onOwnStorage;
    },
    liftReady(site, family) {
      return client.liftReady(site, family);
    },
    async liftSeal(payload) {
      return (await client.liftSeal(payload)).sealed;
    },
    liftOpen(payload) {
      return client.liftOpen(payload);
    },
    async liftDone(payload) {
      await client.liftDone(payload);
    },
    liftSessionReady() {
      return client.liftSessionReady();
    },
    async liftSessionSeal(to) {
      return (await client.liftSessionSeal(to)).sealed;
    },
    async liftSessionOpen(sealed) {
      return (await client.liftSessionOpen(sealed)).session;
    },
    async moveReady() {
      return (await client.moveReady()).to;
    },
    async moveSeal(to, forAddress) {
      const r = await client.moveSeal(to, forAddress);
      return r.locked ? "locked" : r.sealed;
    },
    moveOpen(sealed) {
      return client.moveOpen(sealed);
    },
    async noAskSet() {
      return (await client.noAskSet()).kept;
    },
    async noAskList() {
      return (await client.noAskList()).list;
    },
    async noAskForget(site, pubkey) {
      await client.noAskForget(site, pubkey);
    },
    async knownVisitor() {
      const who = await client.knownVisitor();
      return who.pubkey ? { pubkey: who.pubkey, ...(who.name ? { name: who.name } : {}), ...(who.picture ? { picture: who.picture } : {}) } : null;
    },
    async guestStatus(family) {
      return (await client.guestStatus(family)).pubkey ?? null;
    },
    async pairBegin(site, device) {
      return client.pairBegin(site, device);
    },
    async pairPoll() {
      const res = await client.pairPoll();
      if (res.status !== "paired" || !res.everydayPublicKey) return { status: res.status, ...(res.number !== undefined ? { number: res.number } : {}) };
      pubkey = res.everydayPublicKey;
      return { status: "paired", got: { pubkey, ...(res.site ? { site: res.site } : {}), ...(res.profile ? { profile: res.profile } : {}), ...(res.remember ? { remember: true } : {}), ...(res.family ? { family: res.family } : {}) } };
    },
    async pairCancel() {
      await client.pairCancel();
    },
    async headsetBegin(site, device, to, create, wants, account, scanned, own) {
      return client.headsetBegin(site, device, to, create, wants, account, scanned, own);
    },
    async acceptAccount(sealed) {
      return client.accountAccept(sealed);
    },
    async headsetSend(sealed) {
      await client.headsetSend(sealed);
    },
    async sealGuest(to) {
      return (await client.guestSeal(to)).sealed;
    },
    async pairPick(offer, number) {
      await client.pairPick(offer, number);
    },
    async headsetPoll() {
      return client.headsetPoll();
    },
    async headsetTell(signedIn) {
      await client.headsetTell(signedIn === true);
    },
    async headsetCancel() {
      await client.headsetCancel();
    },
    // Found, numbered and ended with nobody signed in too: a guest is secured from a phone that has no account yet.
    // The answer itself needs the account (the worker's own rule).
    async pairQrShow() {
      return client.pairQrShow();
    },
    async pairQrPoll() {
      return client.pairQrPoll();
    },
    async pairFind(code) {
      return (await client.pairFind(code)).offers;
    },
    async pairFound(offer) {
      return (await client.pairFound(offer)).number;
    },
    async pairEnd(offer, failed) {
      await client.pairEnd(offer, failed);
    },
    async vrNotice(paid) {
      return client.vrNotice(paid);
    },
    async vrNoticeShown(title) {
      return client.vrNoticeShown(title);
    },
    async vrProposeCheck(event) {
      await client.vrProposeCheck(event);
    },
    async vrDelete(ids, reason, dry) {
      return client.vrDelete(ids, reason, dry === true);
    },
    async signedInList() {
      await requirePubkey();
      return (await client.signedInList()).apps;
    },
    async vrPayments() {
      await requirePubkey();
      return (await client.vrPayments()).payments;
    },
    async vrOff() {
      await client.vrOff();
    },
    async vrAllowMore(more) {
      return (await client.vrAllowMore(more)).more;
    },
    async vrAllowApp(permissions) {
      return (await client.vrAllowApp(permissions)).kept;
    },
    async signOutDevice(deviceKey) {
      await requirePubkey();
      return client.devicesOut(deviceKey);
    },
    async pairAnswer(offer, number, family, vr) {
      await requirePubkey();
      return client.pairAnswer(offer, number, family, vr);
    },
    async pairOutcome() {
      return (await client.pairOutcome()).signedIn;
    },
    async logout() {
      await client.logout();
      pubkey = null;
    },
    destroy() {
      client.terminate("BitLogin headless signer was destroyed.");
      pubkey = null;
    }
  };
}
