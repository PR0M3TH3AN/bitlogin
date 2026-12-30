/** Main-thread proxy for the crypto Web Worker. Every method returns a Promise resolving to public data only. */
import type { FileAnswer } from "../drive/fileDoor.js";
import type { OwnPut, OwnStep } from "../drive/ownFiles.js";
import { grantedStorageHandle, storageAccessOffered, type StorageHandle } from "../storageAccess.js";
import type { WorldMore } from "../embedded/follows.js";
import type { AppPermissions } from "../embedded/permissions.js";
import type {
  WorkerActionMap,
  WorkerAction,
  WorkerRequest,
  WorkerResponse,
  ConfigurePayload,
  RegisterPayload,
  PreviewImportKeyPayload,
  LoginPayload,
  RecoverPayload,
  CompleteRecoveryPayload,
  PhraseRebuildPayload,
  ChangePasswordPayload,
  PublishProfilePayload,
  SignEventPayload,
  Nip44EncryptPayload,
  Nip44DecryptPayload,
  Nip04EncryptPayload,
  Nip04DecryptPayload,
  VaultSaveNwcPayload,
  VaultFindForOriginPayload,
  VaultRevealNwcPayload,
  VaultSetBindingPayload,
  VaultDeletePayload,
  VaultOfferCheckPayload,
  Nip46ConnectPayload,
  Nip46NostrconnectStartPayload,
  WorkerNotification,
  AllowedStandsPayload,
  HandoffExportPayload,
  HandoffSealed,
  LoadProfilePayload,
  LockDevicePayload,
  LockOpenPayload,
  LockPinPayload,
  RoomPassPayload,
  WorldSavePayload,
  WorldFindPayload,
  WorldOpenPayload,
  RelayPublishPayload,
  WorldFollowPayload,
  WorldBagAddPayload,
  WorldScorePayload,
  WorldAchievePayload,
  WorldSealPayload,
  WorldUnwrapPayload,
  WorldReachPayload, SessionsAuthPayload, SessionsSealPayload, SessionsOpenPayload,
  SignerKeepPayload,
  TakeBackPayload,
  SignerSitePayload,
  AppCryptPayload,
  AppDecryptEventPayload,
  SignerCountPayload
} from "./protocol.js";

/**
 * How long a single worker call may take before the caller is told, rather
 * than left hanging. Argon2id at 64 MiB plus a relay quorum round trip is the
 * slow case; a minute is far past it and still finite.
 */
const CALL_TIMEOUT_MS = 60_000;

/**
 * NIP-46 calls wait on a HUMAN approving a prompt on another device, on top of
 * relay round trips -- the worker-side deadlines (120s per signer request,
 * 180s for the nostrconnect listen) are the real limits; these exist only so
 * a dead worker still rejects. Kept above the worst worker-side sum so the
 * worker's own, better-worded timeout error is the one callers see.
 */
const NIP46_CALL_TIMEOUT_MS = 260_000;
const NIP46_AWAIT_TIMEOUT_MS = 320_000;
/** A world saved or opened: a file sent or fetched on a slow line, and relays asked before and after. */
const OWN_CALL_TIMEOUT_MS = 600_000;

/**
 * Reads that open a screen. The same one asked again while it is still running gets the same answer: each is a whole
 * read of the account's copy (and the putting right of anything not yet on a relay), so a second in line would only
 * repeat it, after the first.
 */
const SHARED_LOADS = new Set<WorkerAction>(["ecashLoad", "driveLoad", "receiptsLoad", "paySettingsLoad", "blossomServers", "ecashMints"]);
/** Actions that change nothing at all, so a load already on its way is still the right answer after them. */
const LOOKS_ONLY = new Set<WorkerAction>(["ecashPeek", "drivePeek", "receiptsPeek", "lockStatus"]);

/**
 * What the client talks to: a dedicated worker, or, in a frame the browser gave BitLogin's own storage
 * (docs/storage-access.md, SA2), a SharedWorker started from that handle, by a name no other frame uses, so it is this
 * frame's alone, exactly as a dedicated one is (SA3, step 1).
 */
export interface Channel {
  post(message: unknown): void;
  listen(on: (event: MessageEvent) => void): void;
  failed(on: () => void, unreadable: () => void): void;
  end(): void;
}

/** The frame that asks a worker on BitLogin's own storage to let its session go and close (cryptoWorker.ts). */
export { CLOSE_WORKER } from "./workerPort.js";
import { CLOSE_WORKER, FILE_CARRIED } from "./workerPort.js";
import { KEEPER_FILE, KEEPER_GONE, KEEPER_PORT, LOCK_KEEPER_NAME } from "./lockKeeper.js";
import { isSignInAddress } from "../embedded/permissions.js";
import { PAGE_STORE, servePageStore, storeByPage } from "../storage/pageStore.js";

/**
 * The lock-keeper (lockKeeper.ts), started only by BitLogin's own pages: on a frame's handle, or at one of BitLogin's
 * own addresses, at the top or framed. A SharedWorker is kept per storage, so a frame the browser keeps apart has a
 * keeper of its own, for the lock kept there. Its port goes straight to this page's crypto worker; the page keeps
 * nothing of it.
 */
function keeperPort(start: (url: URL, options: WorkerOptions) => SharedWorker, workerUrl: URL, gone: () => void): MessagePort | null {
  try {
    // Its own classic script beside the crypto worker (keeperWorker.ts, K1.2): no module, no imports to fetch.
    const keeper = start(new URL(KEEPER_FILE, workerUrl), { name: LOCK_KEEPER_NAME, extendedLifetime: true } as WorkerOptions);
    // Never loaded (BitBrowser, until K1.2; a file left out of a vendored set): dropped, and the worker told, so
    // nothing more is sent to it. The browser's own console line about it is the browser's; no page can quiet it.
    keeper.addEventListener("error", gone, { once: true });
    return keeper.port;
  } catch {
    return null;
  }
}
const ownPage = (): boolean => typeof SharedWorker === "function" && typeof location !== "undefined" && isSignInAddress(location.origin);

function dedicated(url: URL): Channel {
  const worker = new Worker(url, { type: "module" });
  // Its first word, before any question: where it finds its store, in Safari (storage/pageStore.ts).
  let endStore: (() => void) | null = null;
  if (storeByPage()) {
    const { port1, port2 } = new MessageChannel();
    endStore = servePageStore(port1);
    worker.postMessage({ t: PAGE_STORE }, [port2]);
  }
  const keeper = ownPage() ? keeperPort((u, o) => new SharedWorker(u, o), url, () => worker.postMessage({ t: KEEPER_GONE })) : null;
  if (keeper) worker.postMessage({ t: KEEPER_PORT }, [keeper]);
  return {
    post: (message) => worker.postMessage(message),
    listen: (on) => worker.addEventListener("message", on),
    failed: (on, unreadable) => {
      worker.addEventListener("error", on);
      worker.addEventListener("messageerror", unreadable);
    },
    end: () => {
      worker.terminate();
      endStore?.();
    }
  };
}

function onHandle(handle: StorageHandle, url: URL): Channel {
  const name = `bitlogin-frame-${crypto.randomUUID()}`;
  const shared = handle.SharedWorker(url, { type: "module", name });
  const port = shared.port;
  const keeper = keeperPort((u, o) => handle.SharedWorker(u, o), url, () => port.postMessage({ t: KEEPER_GONE }));
  if (keeper) port.postMessage({ t: KEEPER_PORT }, [keeper]);
  return {
    post: (message) => port.postMessage(message),
    listen: (on) => {
      port.addEventListener("message", on);
      port.start();
    },
    failed: (on, unreadable) => {
      shared.addEventListener("error", on);
      port.addEventListener("messageerror", unreadable);
    },
    // A SharedWorker can't be ended from outside: it is asked to let its session go and close, and the port closed.
    end: () => {
      port.postMessage(CLOSE_WORKER);
      port.close();
    }
  };
}

/**
 * A worker on the handle, or, if it never starts, a dedicated one (2026-12-11). In Chrome with third-party cookies
 * allowed, a frame is given the handle with no press; where the handle's SharedWorker then failed to load (in the
 * NSWP builder's trial, a fetch its test routing didn't serve), the frame kept the dead worker and never answered a
 * hello: "No BitLogin signer was found". Now the first worker is asked at once whether it started (an unknown action,
 * which a worker answers at once, outside its queue). Some browsers report neither a reply nor an error.
 * Keep actual calls here until the probe answers so a late start can never execute a call twice. Once proven, a
 * worker is never swapped. Leave time inside the embedding client's 20-second wait for a dedicated worker to load.
 */
export const STARTED_PROBE = { id: "bitlogin-worker-started", action: "bitlogin-worker-started" } as const;
const STARTUP_MS = 8_000;
export function orElse(first: Channel, then: () => Channel, settled: (kept: boolean) => void): Channel {
  let now = first;
  let proven = false;
  let ended = false;
  const waiting: unknown[] = [];
  let on: ((event: MessageEvent) => void) | null = null;
  let failOn: (() => void) | null = null;
  let unreadableOn: (() => void) | null = null;
  const flush = () => {
    for (const message of waiting.splice(0)) now.post(message);
  };
  const swap = () => {
    if (ended || proven || now !== first) return;
    clearTimeout(timer);
    first.end();
    settled(false);
    try {
      now = then();
    } catch {
      ended = true;
      waiting.length = 0;
      failOn?.();
      return;
    }
    if (on) now.listen(on);
    if (failOn && unreadableOn) now.failed(failOn, unreadableOn);
    flush();
  };
  const timer = setTimeout(swap, STARTUP_MS);
  first.failed(
    () => {
      if (!ended && now === first) return proven ? failOn?.() : swap();
    },
    () => {
      if (!ended && now === first) return proven ? unreadableOn?.() : swap();
    }
  );
  first.listen((event) => {
    if (ended || now !== first) return;
    if (proven) return on?.(event);
    if (event.data?.id !== STARTED_PROBE.id) return;
    clearTimeout(timer);
    proven = true;
    settled(true);
    flush();
  });
  try {
    first.post(STARTED_PROBE);
  } catch {
    swap();
  }
  return {
    post: (message) => {
      if (ended) return failOn?.();
      if (!proven && now === first) waiting.push(message);
      else now.post(message);
    },
    listen: (listener) => {
      on = listener;
      if (now !== first) now.listen(listener);
    },
    failed: (failure, unreadable) => {
      failOn = failure;
      unreadableOn = unreadable;
      if (ended) failure();
      else if (now !== first) now.failed(failure, unreadable);
    },
    end: () => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      waiting.length = 0;
      if (!proven && now === first) settled(false);
      now.end();
    }
  };
}

export class WorkerClient {
  /**
   * The worker, once it is known whether this frame has BitLogin's own storage: at once where that can't apply (not
   * framed, or not a browser that gives a handle); otherwise after the browser has said. Messages wait for it, in order.
   */
  private channel: Channel | null = null;
  private readonly early: unknown[] = [];
  /** Whether this client's worker runs on BitLogin's own storage, in a frame (docs/storage-access.md). */
  readonly onOwnStorage: Promise<boolean>;
  private readonly pending = new Map<
    string,
    { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }
  >();
  private counter = 0;
  private dead = false;
  /** Why the worker is gone, surfaced on every post-teardown rejection so a
   *  developer sees the CAUSE (usually an unmounted element), not just a bare
   *  failure. Overridable via terminate(reason). */
  private deadReason = "This BitLogin session was torn down; reload the page to sign in again.";
  /** Set by the element to receive unsolicited worker frames (auth_url). */
  onNotification: ((notification: WorkerNotification) => void) | null = null;
  /** The session this worker held was let go because this browser's BitLogin data was cleared (2026-12-03). */
  onSignedOut: ((why: "storage-cleared") => void) | null = null;
  /** The grant was taken back elsewhere, heard while the page was visible: the worker ended it. */
  onTakenBack: (() => void) | null = null;
  onAgentsChanged: (() => void) | null = null;
  /** The signer frame's door to file servers, for a site's own folder. Nobody else sets one, and then nothing is sent. */
  onFileAsk: ((ask: unknown) => Promise<FileAnswer | null>) | null = null;
  /** Saves of a site's own worlds under way, and who is told how far each has got. */
  private readonly ownSteps = new Map<string, (step: OwnStep) => void>();
  /** Locked in another frame, through the lock-keeper: locked here too. */
  onLocked: (() => void) | null = null;

  /** `ownStorage: false`: on this frame's own store whatever it was given (the world's side of a carry-over, SA6). */
  constructor(options: { ownStorage?: false; handle?: StorageHandle } = {}) {
    // Deliberately NOT the literal `new Worker(new URL("./x.js", import.meta.url))` shape: Vite
    // statically pattern-matches that exact expression (string-literal first argument) and
    // rewrites/inlines it at build time, which breaks when this widget is served from a
    // subdirectory rather than the site root. Building the path in a variable defeats the
    // static match, leaving plain runtime URL resolution -- relative to *this* module's actual
    // URL, exactly like any other web platform relative import -- untouched by the bundler.
    const workerFileName = ["cryptoWorker", ".js"].join("");
    const workerUrl = new URL(workerFileName, import.meta.url);
    // Only a frame takes up a handle, and only where the browser granted it already: never a prompt here.
    // A handle just given at the person's press (the panel carrying its sign-in, SA6): on it at once.
    if (options.handle) {
      this.onOwnStorage = Promise.resolve(true);
      this.attach(onHandle(options.handle, workerUrl));
      return;
    }
    if (options.ownStorage === false || !storageAccessOffered()) {
      this.onOwnStorage = Promise.resolve(false);
      this.attach(dedicated(workerUrl));
      return;
    }
    const handled = grantedStorageHandle().catch(() => null);
    let ownStorage!: (kept: boolean) => void;
    this.onOwnStorage = new Promise<boolean>((done) => (ownStorage = done));
    void handled.then((handle) => {
      let channel: Channel | null = null;
      if (handle) {
        try {
          channel = orElse(onHandle(handle, workerUrl), () => dedicated(workerUrl), ownStorage);
        } catch {
          /* a dedicated worker, as before */
        }
      }
      if (!channel) ownStorage(false);
      this.attach(channel ?? dedicated(workerUrl));
    });
  }

  private attach(channel: Channel): void {
    if (this.dead) return channel.end();
    this.channel = channel;
    for (const message of this.early.splice(0)) channel.post(message);
    channel.listen((event: MessageEvent<WorkerResponse>) => {
      const msg = event.data;
      // Shape-check before trusting: a malformed frame used to throw inside
      // this listener, which posts no response and hangs the caller forever.
      if (!msg || typeof msg !== "object") return;
      // Unsolicited notification frames (no id) -- currently only the NIP-46
      // auth_url, which arrives mid-call and cannot ride a response.
      const maybeNotification = msg as unknown as Partial<WorkerNotification>;
      if (maybeNotification.notify === "nip46-auth-url" && typeof (maybeNotification as { url?: unknown }).url === "string") {
        this.onNotification?.(maybeNotification as WorkerNotification);
        return;
      }
      if (maybeNotification.notify === "signed-out") {
        this.onSignedOut?.("storage-cleared");
        return;
      }
      if (maybeNotification.notify === "locked") {
        this.onLocked?.();
        return;
      }
      if (maybeNotification.notify === "taken-back") {
        this.onTakenBack?.();
        return;
      }
      if (maybeNotification.notify === "agents-changed") {
        this.onAgentsChanged?.();
        return;
      }
      if (maybeNotification.notify === "file-ask") {
        const { id, ask } = maybeNotification as { id?: unknown; ask?: unknown };
        const answered = (answer: FileAnswer | null) => channel.post({ t: FILE_CARRIED, id, answer });
        void (this.onFileAsk?.(ask) ?? Promise.resolve(null)).then(answered, () => answered(null));
        return;
      }
      if (maybeNotification.notify === "own-step") {
        const { put, step } = maybeNotification as { put?: unknown; step?: unknown };
        if (typeof put === "string" && (step === "sending" || step === "checking" || step === "listing")) this.ownSteps.get(put)?.(step);
        return;
      }
      if (maybeNotification.notify === "ecash-sealed") {
        const id = (maybeNotification as { id?: unknown }).id;
        if (typeof id === "string") this.sealed.get(id)?.();
        return;
      }
      if (typeof (msg as WorkerResponse).id !== "string") return;
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      this.pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.ok) {
        entry.resolve(msg.result);
      } else {
        const error = new Error(msg.error);
        error.name = msg.errorName ?? "Error";
        // Its code too, where the worker gave one: what the caller decides by.
        if (typeof msg.errorCode === "string") (error as Error & { code?: string }).code = msg.errorCode;
        entry.reject(error);
      }
    });

    // A worker that dies -- failed script load, an uncaught throw, the
    // documented innerHTML-remount hazard -- must REJECT its callers, not
    // strand them. Every hang reported against this widget traced back to a
    // promise with nobody left to settle it.
    const fail = (reason: string) => () => this.failAll(reason);
    channel.failed(fail("The BitLogin crypto worker stopped unexpectedly."), fail("The BitLogin crypto worker sent an unreadable message."));
  }

  /** Settles every outstanding call with an error. Idempotent. */
  private failAll(reason: string): void {
    const entries = [...this.pending.values()];
    this.pending.clear();
    for (const entry of entries) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
    }
  }

  /** Loads asked again while the same one is still on its way: the panel shown twice shares one answer, not two in line. */
  private readonly inFlight = new Map<string, Promise<unknown>>();
  /** Calls to be told when their ecash is sealed in this browser, by call id. */
  private readonly sealed = new Map<string, () => void>();

  private call<A extends WorkerAction>(
    action: A,
    payload: WorkerActionMap[A][0],
    timeoutMs = CALL_TIMEOUT_MS
  ): Promise<WorkerActionMap[A][1]> {
    if (!SHARED_LOADS.has(action)) {
      if (LOOKS_ONLY.has(action)) return this.send(action, payload, timeoutMs);
      // Anything else may change what a load would find: a load asked after it is asked anew, never handed the older one.
      this.inFlight.clear();
      return this.send(action, payload, timeoutMs);
    }
    const key = `${action}:${JSON.stringify(payload ?? null)}`;
    const already = this.inFlight.get(key);
    if (already) return already as Promise<WorkerActionMap[A][1]>;
    const sent = this.send(action, payload, timeoutMs);
    this.inFlight.set(key, sent);
    const done = () => this.inFlight.delete(key);
    sent.then(done, done);
    return sent;
  }

  private send<A extends WorkerAction>(
    action: A,
    payload: WorkerActionMap[A][0],
    timeoutMs: number,
    sealed?: () => void
  ): Promise<WorkerActionMap[A][1]> {
    if (this.dead) {
      return Promise.reject(new Error(this.deadReason));
    }
    const id = `${Date.now().toString(36)}-${(this.counter++).toString(36)}`;
    if (sealed) this.sealed.set(id, sealed);
    const sent = new Promise<WorkerActionMap[A][1]>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`BitLogin's ${action} call timed out.`));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject, timer });
      const request: WorkerRequest = { id, action, payload };
      if (this.channel) this.channel.post(request);
      else this.early.push(request);
    });
    if (!sealed) return sent;
    const done = () => this.sealed.delete(id);
    sent.then(done, done);
    return sent;
  }

  configure(payload: ConfigurePayload) {
    return this.call("configure", payload);
  }
  register(payload: RegisterPayload) {
    return this.call("register", payload);
  }
  previewImportKey(payload: PreviewImportKeyPayload) {
    return this.call("previewImportKey", payload);
  }
  login(payload: LoginPayload) {
    return this.call("login", payload);
  }
  recover(payload: RecoverPayload) {
    return this.call("recover", payload);
  }
  completeRecovery(payload: CompleteRecoveryPayload) {
    return this.call("completeRecovery", payload);
  }
  changePassword(payload: ChangePasswordPayload) {
    return this.call("changePassword", payload);
  }
  publishProfileAndRelayLists(payload: PublishProfilePayload) {
    return this.call("publishProfileAndRelayLists", payload);
  }
  getPublicKey() {
    return this.call("getPublicKey", {});
  }
  previewBacklogImport(payload: WorkerActionMap["previewBacklogImport"][0]) {
    return this.call("previewBacklogImport", payload);
  }
  postBacklogImport(payload: WorkerActionMap["postBacklogImport"][0]) {
    return this.call("postBacklogImport", payload);
  }
  previewBacklogBring(payload: WorkerActionMap["previewBacklogBring"][0]) {
    return this.call("previewBacklogBring", payload);
  }
  postBacklogBring(payload: WorkerActionMap["postBacklogBring"][0]) {
    return this.call("postBacklogBring", payload);
  }
  signBacklog(payload: WorkerActionMap["signBacklog"][0]) {
    return this.call("signBacklog", payload);
  }
  signEvent(payload: SignEventPayload) {
    return this.call("signEvent", payload);
  }
  nip44Encrypt(payload: Nip44EncryptPayload) {
    return this.call("nip44Encrypt", payload);
  }
  nip44Decrypt(payload: Nip44DecryptPayload) {
    return this.call("nip44Decrypt", payload);
  }
  nip04Encrypt(payload: Nip04EncryptPayload) {
    return this.call("nip04Encrypt", payload);
  }
  nip04Decrypt(payload: Nip04DecryptPayload) {
    return this.call("nip04Decrypt", payload);
  }
  exportIdentity() {
    return this.call("exportIdentity", {});
  }
  buildRecoveryExport() {
    return this.call("buildRecoveryExport", {});
  }
  repairReplicas(to?: string[]) {
    return this.call("repairReplicas", to ? { to } : {});
  }
  relaysChange(change: { stop?: string[]; use?: string[] }) {
    return this.call("relaysChange", change);
  }
  relaysAdd(url: string) {
    return this.call("relaysAdd", { url });
  }
  publicRelays() {
    return this.call("publicRelays", {});
  }
  publicRelaysSave(id: string) {
    return this.call("publicRelaysSave", { id });
  }
  previewPhraseRebuild(payload: PhraseRebuildPayload) {
    return this.call("previewPhraseRebuild", payload);
  }
  rebuildFromPhrase(payload: PhraseRebuildPayload) {
    return this.call("rebuildFromPhrase", payload);
  }
  checkReplicaHealth() {
    return this.call("checkReplicaHealth", {});
  }
  getSessionStatus() {
    return this.call("getSessionStatus", {});
  }
  wordsWaiting() {
    return this.call("wordsWaiting", {});
  }
  wordsSaved() {
    return this.call("wordsSaved", {});
  }
  restoreSession() {
    return this.call("restoreSession", {});
  }
  handoffBegin() {
    return this.call("handoffBegin", {});
  }
  allowedStands(payload: AllowedStandsPayload) {
    return this.call("allowedStands", payload);
  }
  handoffExport(payload: HandoffExportPayload) {
    return this.call("handoffExport", payload);
  }
  handoffAccept(payload: HandoffSealed) {
    return this.call("handoffAccept", payload);
  }
  loadProfile(payload: LoadProfilePayload = {}) {
    return this.call("loadProfile", payload);
  }
  accountsList() {
    return this.call("accountsList", {});
  }
  accountsSwitch(pubkey: string) {
    return this.call("accountsSwitch", { pubkey });
  }
  accountsAdd() {
    return this.call("accountsAdd", {});
  }
  accountsRemove(pubkey: string) {
    return this.call("accountsRemove", { pubkey });
  }
  takeBack(payload: TakeBackPayload) {
    return this.call("takeBack", payload);
  }
  signerCheck(payload: SignerSitePayload) {
    return this.call("signerCheck", payload);
  }
  lockStatus() {
    return this.call("lockStatus", {});
  }
  lockEnable(payload: LockPinPayload) {
    return this.call("lockEnable", payload);
  }
  lockSetDevice(payload: LockDevicePayload) {
    return this.call("lockSetDevice", payload);
  }
  lockRemoveDevice() {
    return this.call("lockRemoveDevice", {});
  }
  lockDisable() {
    return this.call("lockDisable", {});
  }
  lockNow() {
    return this.call("lockNow", {});
  }
  lockOpen(payload: LockOpenPayload) {
    return this.call("lockOpen", payload);
  }
  roomPass(payload: RoomPassPayload) {
    return this.call("roomPass", payload);
  }
  worldSave(payload: WorldSavePayload) {
    return this.call("worldSave", payload);
  }
  worldFind(payload: WorldFindPayload) {
    return this.call("worldFind", payload);
  }
  worldOpen(payload: WorldOpenPayload) {
    return this.call("worldOpen", payload);
  }
  relayPublish(payload: RelayPublishPayload) {
    return this.call("relayPublish", payload);
  }
  worldFollow(payload: WorldFollowPayload) {
    return this.call("worldFollow", payload);
  }
  worldBagAdd(payload: WorldBagAddPayload) {
    return this.call("worldBagAdd", payload);
  }
  worldSeal(payload: WorldSealPayload) {
    return this.call("worldSeal", payload);
  }
  worldUnwrap(payload: WorldUnwrapPayload) {
    return this.call("worldUnwrap", payload);
  }
  messagesAuth(payload: SessionsAuthPayload) {
    return this.call("messagesAuth", payload);
  }
  sessionsAuth(payload: SessionsAuthPayload) {
    return this.call("sessionsAuth", payload);
  }
  sessionsSeal(payload: SessionsSealPayload) {
    return this.call("sessionsSeal", payload);
  }
  sessionsOpen(payload: SessionsOpenPayload) {
    return this.call("sessionsOpen", payload);
  }
  agentsSessions() {
    return this.call("agentsSessions", {});
  }
  agentsComment(payload: { to: string; comment: unknown; points?: number; build?: unknown }) {
    return this.call("agentsComment", payload);
  }
  agentsComments(ids: string[]) {
    return this.call("agentsComments", { ids });
  }
  agentsAllowed(fresh?: boolean, start?: boolean) {
    return this.call("agentsAllowed", { ...(fresh ? { fresh } : {}), ...(start ? { start } : {}) });
  }
  siteYesList(kept?: boolean) {
    return this.call("siteYesList", kept ? { kept: true } : {});
  }
  ownAllowed(fresh?: boolean) {
    return this.call("ownAllowed", fresh ? { fresh } : {});
  }
  async ownPut(ask: OwnPut, step: (at: OwnStep) => void) {
    const put = crypto.randomUUID();
    this.ownSteps.set(put, step);
    try {
      return await this.call("ownPut", { ...ask, put }, OWN_CALL_TIMEOUT_MS);
    } finally {
      this.ownSteps.delete(put);
    }
  }
  ownWorlds() {
    return this.call("ownWorlds", {});
  }
  ownVersions(key: string) {
    return this.call("ownVersions", { key });
  }
  ownGet(file: string) {
    return this.call("ownGet", { file }, OWN_CALL_TIMEOUT_MS);
  }
  ownName(file: string, name: string) {
    return this.call("ownName", { file, name });
  }
  ownRemove(file: string) {
    return this.call("ownRemove", { file });
  }
  siteYesSet(site: string, on: boolean, what?: "agents" | "files", bitrelay = false, words?: number) {
    return this.call("siteYesSet", { site, on, ...(what ? { what } : {}), ...(bitrelay ? { bitrelay } : {}), ...(words ? { words } : {}) });
  }
  sessionsRelayLoad() {
    return this.call("sessionsRelayLoad", {});
  }
  sessionsRelaySave(payload: { relay?: string; on?: boolean }) {
    return this.call("sessionsRelaySave", payload);
  }
  worldReach(payload: WorldReachPayload) {
    return this.call("worldReach", payload);
  }
  worldScore(payload: WorldScorePayload) {
    return this.call("worldScore", payload);
  }
  worldAchieve(payload: WorldAchievePayload) {
    return this.call("worldAchieve", payload);
  }
  signerKeep(payload: SignerKeepPayload) {
    return this.call("signerKeep", payload);
  }
  signerRestore(payload: SignerSitePayload) {
    return this.call("signerRestore", payload);
  }
  liftReady(site: string, family?: string) {
    return this.call("liftReady", { site, ...(family ? { family } : {}) });
  }
  liftSeal(payload: WorkerActionMap["liftSeal"][0]) {
    return this.call("liftSeal", payload);
  }
  liftOpen(payload: WorkerActionMap["liftOpen"][0]) {
    return this.call("liftOpen", payload);
  }
  liftDone(payload: WorkerActionMap["liftDone"][0]) {
    return this.call("liftDone", payload);
  }
  liftSessionReady() {
    return this.call("liftSessionReady", {});
  }
  liftSessionSeal(to: string) {
    return this.call("liftSessionSeal", { to });
  }
  liftSessionOpen(sealed: { senderPublicKey: string; payload: string }) {
    return this.call("liftSessionOpen", { sealed });
  }
  moveReady() {
    return this.call("moveReady", {});
  }
  moveSeal(to: string, forAddress: string) {
    return this.call("moveSeal", { to, for: forAddress });
  }
  moveOpen(sealed: { senderPublicKey: string; payload: string }) {
    return this.call("moveOpen", { sealed });
  }
  knownVisitor() {
    return this.call("knownVisitor", {});
  }
  noAskSet() {
    return this.call("noAskSet", {});
  }
  noAskList() {
    return this.call("noAskList", {});
  }
  noAskForget(site: string, pubkey?: string) {
    return this.call("noAskForget", { site, ...(pubkey ? { pubkey } : {}) });
  }
  guestStatus(family: string) {
    return this.call("guestStatus", { family });
  }
  pairBegin(site: string, device: string) {
    return this.call("pairBegin", { site, device });
  }
  pairPoll() {
    return this.call("pairPoll", {});
  }
  pairCancel() {
    return this.call("pairCancel", {});
  }
  headsetBegin(site: string, device: string, to: string | undefined, create?: boolean, wants?: unknown, account?: string, scanned?: string, own?: boolean) {
    return this.call("headsetBegin", { site, device, ...(to ? { to } : {}), ...(create ? { create: true } : {}), ...(wants !== undefined && wants !== null ? { wants } : {}), ...(account ? { account } : {}), ...(scanned !== undefined ? { scanned } : {}), ...(own ? { own: true } : {}) });
  }
  accountAccept(sealed: { senderPublicKey: string; payload: string }) {
    return this.call("accountAccept", { sealed });
  }
  headsetSend(sealed: { senderPublicKey: string; payload: string }) {
    return this.call("headsetSend", { sealed });
  }
  guestSeal(to: string) {
    return this.call("guestSeal", { to });
  }
  pairPick(offer: string, number: number) {
    return this.call("pairPick", { offer, number });
  }
  headsetPoll() {
    return this.call("headsetPoll", {});
  }
  headsetTell(signedIn: boolean) {
    return this.call("headsetTell", { signedIn });
  }
  vrNotice(paid: number) {
    return this.call("vrNotice", { paid });
  }
  vrNoticeShown(title: string) {
    return this.call("vrNotice", { shown: title });
  }
  vrProposeCheck(event: { kind: number; content: string; tags: string[][] }) {
    return this.call("vrProposeCheck", { event });
  }
  vrDelete(ids: string[], reason: string, dry: boolean) {
    return this.call("vrDelete", { ids, reason, ...(dry ? { dry: true } : {}) });
  }
  signedInList() {
    return this.call("signedInList", {});
  }

  vrPayments() {
    return this.call("vrPayments", {});
  }
  vrOff() {
    return this.call("vrOff", {});
  }
  vrAllowMore(more: WorldMore[]) {
    return this.call("vrAllowMore", { more });
  }
  vrAllowApp(permissions: AppPermissions) {
    return this.call("vrAllowApp", { permissions });
  }
  devicesOut(deviceKey: string) {
    return this.call("devicesOut", { deviceKey });
  }
  headsetCancel() {
    return this.call("headsetCancel", {});
  }
  pairQrShow() {
    return this.call("pairQrShow", {});
  }
  pairQrPoll() {
    return this.call("pairQrPoll", {});
  }
  pairFind(code: string) {
    return this.call("pairFind", { code });
  }
  pairFound(offer: string) {
    return this.call("pairFound", { offer });
  }
  pairEnd(offer: string, failed = false) {
    return this.call("pairEnd", { offer, ...(failed ? { failed: true } : {}) });
  }
  pairAnswer(offer: string, number: number, family?: string, vr?: boolean) {
    return this.call("pairAnswer", { offer, number, ...(family ? { family } : {}), ...(vr ? { vr: true } : {}) });
  }  pairOutcome() {
    return this.call("pairOutcome", {});
  }

  signerCount(payload: SignerCountPayload) {
    return this.call("signerCount", payload);
  }
  signedOutOf(payload: SignerSitePayload) {
    return this.call("signedOutOf", payload);
  }
  signerForget(payload: SignerSitePayload) {
    return this.call("signerForget", payload);
  }
  signerHold(payload: WorkerActionMap["signerHold"][0]) {
    return this.call("signerHold", payload);
  }
  signerHeld(site: string) {
    return this.call("signerHeld", { site });
  }
  appEncrypt(payload: AppCryptPayload) {
    return this.call("appEncrypt", payload);
  }
  appDecrypt(payload: AppCryptPayload) {
    return this.call("appDecrypt", payload);
  }
  sealedInside(note: { kind: number; tags: string[][]; content: string }) {
    return this.call("sealedInside", note);
  }
  appDecryptEvent(payload: AppDecryptEventPayload) {
    return this.call("appDecryptEvent", payload);
  }
  vaultStatus() {
    return this.call("vaultStatus", {});
  }
  vaultList() {
    return this.call("vaultList", {});
  }
  vaultSaveNwc(payload: VaultSaveNwcPayload) {
    return this.call("vaultSaveNwc", payload);
  }
  driveLoad() {
    return this.call("driveLoad", {});
  }
  driveSave(changes: WorkerActionMap["driveSave"][0]) {
    return this.call("driveSave", changes);
  }
  bitrelayCall(payload: WorkerActionMap["bitrelayCall"][0]) {
    return this.call("bitrelayCall", payload);
  }
  bitrelayMemory(payload: WorkerActionMap["bitrelayMemory"][0]) {
    return this.call("bitrelayMemory", payload);
  }
  blossomAuth(payload: WorkerActionMap["blossomAuth"][0]) {
    return this.call("blossomAuth", payload);
  }
  blossomServers(ranked = false, surely = false) {
    return this.call("blossomServers", { ...(ranked ? { ranked } : {}), ...(surely ? { surely } : {}) });
  }
  ecashBegun(change: WorkerActionMap["ecashBegun"][0]) {
    return this.call("ecashBegun", change);
  }
  ecashFunding(change: WorkerActionMap["ecashFunding"][0]) {
    return this.call("ecashFunding", change);
  }
  ecashPeek() {
    return this.call("ecashPeek", {});
  }
  ecashCanKeep(of?: string) {
    return this.call("ecashCanKeep", of ? { of } : {});
  }
  drivePeek() {
    return this.call("drivePeek", {});
  }
  receiptsPeek() {
    return this.call("receiptsPeek", {});
  }
  blossomSetServers(servers: string[]) {
    return this.call("blossomSetServers", { servers });
  }
  publicProfileRead() { return this.call("publicProfileRead", {}); }
  publicProfileSave(draft: import("./profileEdit.js").ProfileDraft) {
    return this.call("publicProfileSave", draft);
  }
  profileContent() {
    return this.call("profileContent", {});
  }
  signerWatch(on: boolean, widget?: boolean) {
    return this.call("signerWatch", widget ? { on, widget: true } : { on });
  }

  /** The widget inside an application: whether its own session was taken back (docs/take-back.md TB11). */
  widgetCheck(fresh?: boolean) {
    return this.call("widgetCheck", fresh ? { fresh: true } : {});
  }
  windowGuestReady() {
    return this.call("windowGuestReady", {});
  }
  windowGuestOpen(sealed: { senderPublicKey: string; payload: string }) {
    return this.call("windowGuestOpen", { sealed });
  }
    carryReady(site: string) {
    return this.call("carryReady", { site });
  }
  carrySeal(site: string, to: string) {
    return this.call("carrySeal", { site, to });
  }
  carryOpen(site: string, sealed: { senderPublicKey: string; payload: string }) {
    return this.call("carryOpen", { site, sealed });
  }
  lookCurrent() {
    return this.call("lookCurrent", {});
  }
  itemCurrent(d: string) {
    return this.call("itemCurrent", { d });
  }
  itemSave(event: { kind: number; tags: string[][]; content: string; created_at: number }) {
    return this.call("itemSave", { event });
  }
  lookSave(event: { kind: number; tags: string[][]; content: string; created_at: number }) {
    return this.call("lookSave", { event });
  }
  payProfile(pubkey: string) {
    return this.call("payProfile", { pubkey });
  }
  payListing(payload: WorkerActionMap["payListing"][0]) {
    return this.call("payListing", payload);
  }
  unlockAuth(payload: WorkerActionMap["unlockAuth"][0]) {
    return this.call("unlockAuth", payload);
  }
  paySettingsLoad(unsentOnly = false) {
    return this.call("paySettingsLoad", unsentOnly ? { unsentOnly: true } : {});
  }
  paySettingsSave(change: WorkerActionMap["paySettingsSave"][0]) {
    return this.call("paySettingsSave", change);
  }
  guestListFind(payload: WorkerActionMap["guestListFind"][0]) {
    return this.call("guestListFind", payload);
  }
  guestListSign(payload: WorkerActionMap["guestListSign"][0]) {
    return this.call("guestListSign", payload);
  }
  receiptsLoad() {
    return this.call("receiptsLoad", {});
  }
  receiptsKeep(receipts: WorkerActionMap["receiptsKeep"][0]["receipts"], heard?: WorkerActionMap["receiptsKeep"][0]["heard"]) {
    return this.call("receiptsKeep", { receipts, ...(heard ? { heard } : {}) });
  }
  ecashMints() {
    return this.call("ecashMints", {});
  }
  ecashLoad() {
    return this.call("ecashLoad", {});
  }
  ecashNoteLists(seen: { mint: string; ids: string[] }[]) {
    return this.call("ecashNoteLists", { seen });
  }
  ecashKeepTrial(trial: WorkerActionMap["ecashKeepTrial"][0]["trial"]) {
    return this.call("ecashKeepTrial", { trial });
  }
  ecashLaneGet(keysetId: string, of?: string) {
    return this.call("ecashLaneGet", { keysetId, ...(of ? { of } : {}) });
  }
  ecashDraw(keysetId: string, lane: number, of?: string) {
    return this.call("ecashDraw", { keysetId, lane, ...(of ? { of } : {}) });
  }
  ecashReserve(keysetId: string, amounts: number[], keyset: WorkerActionMap["ecashUnblind"][0]["keyset"], of?: string) {
    return this.call("ecashReserve", { keysetId, amounts, keyset, ...(of ? { of } : {}) });
  }
  ecashForward(keysetId: string, next: number, of?: string) {
    return this.call("ecashForward", { keysetId, next, ...(of ? { of } : {}) });
  }
  ecashBlinded(keysetId: string, from: number, count: number, of?: string) {
    return this.call("ecashBlinded", { keysetId, from, count, ...(of ? { of } : {}) });
  }
  ecashUnblind(keysetId: string, keyset: WorkerActionMap["ecashUnblind"][0]["keyset"], found: WorkerActionMap["ecashUnblind"][0]["found"], of?: string) {
    return this.call("ecashUnblind", { keysetId, keyset, found, ...(of ? { of } : {}) });
  }
  ecashTrialOutput(keysetId: string, keyset: WorkerActionMap["ecashUnblind"][0]["keyset"], of?: string) {
    return this.call("ecashTrialOutput", { keysetId, keyset, ...(of ? { of } : {}) });
  }
  ecashRepin(keysetId: string, keyset: WorkerActionMap["ecashUnblind"][0]["keyset"], of?: string) {
    return this.call("ecashRepin", { keysetId, keyset, ...(of ? { of } : {}) });
  }
  ecashSetMints(mints: string[]) {
    return this.call("ecashSetMints", { mints });
  }
  /** `sealed` is called when the new proofs are sealed in this browser, before relays are asked. */
  ecashRoll(roll: WorkerActionMap["ecashRoll"][0], sealed?: () => void) {
    this.inFlight.clear();
    return this.send("ecashRoll", roll, CALL_TIMEOUT_MS, sealed);
  }
  vaultFindForOrigin(payload: VaultFindForOriginPayload = {}) {
    return this.call("vaultFindForOrigin", payload);
  }
  vaultRevealNwc(payload: VaultRevealNwcPayload) {
    return this.call("vaultRevealNwc", payload);
  }
  vaultSetBinding(payload: VaultSetBindingPayload) {
    return this.call("vaultSetBinding", payload);
  }
  vaultDelete(payload: VaultDeletePayload) {
    return this.call("vaultDelete", payload);
  }
  vaultOfferCheck(payload: VaultOfferCheckPayload) {
    return this.call("vaultOfferCheck", payload);
  }

  // ---- NIP-46 remote-signer session (§LM5) ----
  nip46Connect(payload: Nip46ConnectPayload) {
    return this.call("nip46Connect", payload, NIP46_CALL_TIMEOUT_MS);
  }
  nip46NostrconnectStart(payload: Nip46NostrconnectStartPayload) {
    return this.call("nip46NostrconnectStart", payload);
  }
  nip46NostrconnectAwait() {
    return this.call("nip46NostrconnectAwait", {}, NIP46_AWAIT_TIMEOUT_MS);
  }
  nip46SignEvent(payload: SignEventPayload) {
    return this.call("nip46SignEvent", payload, NIP46_CALL_TIMEOUT_MS);
  }
  nip46Nip44Encrypt(payload: Nip44EncryptPayload) {
    return this.call("nip46Nip44Encrypt", payload, NIP46_CALL_TIMEOUT_MS);
  }
  nip46Nip44Decrypt(payload: Nip44DecryptPayload) {
    return this.call("nip46Nip44Decrypt", payload, NIP46_CALL_TIMEOUT_MS);
  }
  nip46Nip04Encrypt(payload: Nip04EncryptPayload) {
    return this.call("nip46Nip04Encrypt", payload, NIP46_CALL_TIMEOUT_MS);
  }
  nip46Nip04Decrypt(payload: Nip04DecryptPayload) {
    return this.call("nip46Nip04Decrypt", payload, NIP46_CALL_TIMEOUT_MS);
  }
  nip46Disconnect() {
    return this.call("nip46Disconnect", {});
  }
  proveSelf(payload: LoginPayload) {
    return this.call("proveSelf", payload);
  }
  signOutAsk(sites: string[]) {
    return this.call("signOutAsk", { sites });
  }
  signOutTold() {
    return this.call("signOutTold", {});
  }
  logout(tell: string[] = []) {
    return this.call("logout", tell.length ? { tell } : {});
  }

  terminate(reason?: string): void {
    this.dead = true;
    if (reason) this.deadReason = reason;
    this.channel?.end();
    this.early.length = 0;
    // terminate() silently kills in-flight work; without this every caller
    // waits forever on a worker that no longer exists. Reject with the same
    // reason later calls get, so an in-flight signEvent and a subsequent one
    // fail identically and legibly.
    this.failAll(this.deadReason);
  }
}
