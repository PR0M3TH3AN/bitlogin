/**
 * BitLogin's own storage inside a framed page, through the browser's Storage Access API (docs/storage-access.md).
 *
 * A browser that splits a frame's storage by the top-level site gives BitLogin's frame an empty store in each world.
 * Where the browser allows it, the frame is given a handle to BitLogin's own unpartitioned storage, and its worker runs
 * on that handle (SA2). Asked with a press only on the panel; everywhere else only taken up where the browser already
 * says granted, so no frame ever prompts on arrival.
 *
 * Not on Safari (the owner, 2026-12-09: not now): its API gives no handle, and asking would prompt. Only a
 * Chromium-based browser (Chrome, Edge, BitBrowser, Wolvic's) is asked at all, told by `navigator.userAgentData`, which
 * only those have; Firefox's API gives no handle either.
 *
 * Where the browser gives it with no prompt (Chrome as it ships, which allows third-party storage), it is taken up
 * with no press: the owner, 2026-12-09, "No press". Where it doesn't (Brave, Safari's not asked, Chrome with
 * third-party storage blocked), the panel's "Stay signed in across worlds" is the one press.
 */

/** What the handle gives that BitLogin uses: a worker on BitLogin's own storage, and the channel beside it. */
export interface StorageHandle {
  /** A method of the handle, not a constructor: called on it, it starts a SharedWorker on BitLogin's own storage. */
  SharedWorker(url: string | URL, options?: WorkerOptions): SharedWorker;
  /** A method too: a channel to BitLogin's own pages and frames on that storage. */
  BroadcastChannel?(name: string): BroadcastChannel;
  indexedDB?: IDBFactory;
  /** BitLogin's own, as its pages read it: a framed page's plain one is kept apart for each world. */
  localStorage?: Storage;
}

type AccessDocument = Document & {
  hasStorageAccess?: () => Promise<boolean>;
  requestStorageAccess?: (types?: { all: true }) => Promise<unknown>;
};

/** Whether this page is framed by another page. A top-level page of BitLogin's own has its own storage already. */
export function framed(): boolean {
  try {
    return typeof window !== "undefined" && window.top !== window;
  } catch {
    return true;
  }
}

/** Whether this browser can give BitLogin's frame a handle to its own storage: framed, and a browser that has one. */
export function storageAccessOffered(): boolean {
  if (typeof document === "undefined" || !framed()) return false;
  const doc = document as AccessDocument;
  return typeof doc.requestStorageAccess === "function" && typeof (navigator as { userAgentData?: unknown }).userAgentData === "object" && (navigator as { userAgentData?: unknown }).userAgentData !== null;
}

function readHandle(handle: unknown): StorageHandle | null {
  const h = handle as Partial<StorageHandle> | null;
  return h && typeof h.SharedWorker === "function" ? (h as StorageHandle) : null;
}

/** Its localStorage, where the handle has one that can be read. */
function readOwn(handle: StorageHandle | null): Storage | null {
  try {
    return handle?.localStorage ?? null;
  } catch {
    return null;
  }
}

/** Whether the browser says this frame may have BitLogin's own storage now, without a press. */
async function granted(): Promise<boolean> {
  const doc = document as AccessDocument;
  try {
    if (await doc.hasStorageAccess?.()) return true;
  } catch {
    /* read below */
  }
  try {
    const status = await navigator.permissions?.query({ name: "storage-access" as PermissionName });
    return status?.state === "granted";
  } catch {
    return false;
  }
}

let taken: Promise<StorageHandle | null> | null = null;
/** BitLogin's own localStorage, once this frame was given the handle. */
let own: Storage | null = null;

/**
 * The localStorage BitLogin's own pages read. In a frame the browser gave a handle to, that is the handle's: the frame's
 * plain one is kept apart for each world, so a list written there (sites allowed, refusals, what was done in the Drive)
 * never reached the Sites page (2026-12-21). Anywhere else, the page's own. Null where there is none.
 */
export function ownLocalStorage(): Storage | null {
  if (own) return own;
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}


/**
 * The handle, where the browser already granted it for this frame: never a prompt. Null
 * otherwise, and on every failure, so the frame goes on with its own store as before. Asked once per page.
 */
export function grantedStorageHandle(): Promise<StorageHandle | null> {
  return (taken ??= (async () => {
    if (!storageAccessOffered()) return null;
    if (!(await granted())) return null;
    try {
      const handle = readHandle(await (document as AccessDocument).requestStorageAccess!({ all: true }));
      own = readOwn(handle);
      return handle;
    } catch {
      return null;
    }
  })());
}

/**
 * Ask for BitLogin's own storage, from the person's press on the panel (SA4). True where it was given. The page is
 * then loaded again, so its worker starts on the handle: one worker, never two, holding a session.
 */
export async function askStorageAccess(): Promise<boolean> {
  return (await askStorageHandle()) !== null;
}

/** The same press, answered with the handle itself: so the panel can carry its own sign-in onto it first (SA6). */
export async function askStorageHandle(): Promise<StorageHandle | null> {
  if (!storageAccessOffered()) return null;
  try {
    return readHandle(await (document as AccessDocument).requestStorageAccess!({ all: true }));
  } catch {
    return null;
  }
}

/** Whether this frame is on BitLogin's own storage, or the person could be asked for it (the panel's button). */
export async function storageAccessState(): Promise<"none" | "granted" | "ask"> {
  if (!storageAccessOffered()) return "none";
  return (await grantedStorageHandle()) ? "granted" : "ask";
}
