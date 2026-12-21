/**
 * The Drive API (docs/files.md F6c): the person's Drive, read and changed by a site's own page, for the one site the
 * owner chose to let hold it ("Yes bitrelay can hold them. Go native", 2026-12-21). BitRelay's Files page draws it in
 * its own UI; BitLogin's frame is no longer shown there.
 *
 * What stays BitLogin's own: which servers the files go to, and every payment for storage (no payer is given here, so
 * a server that charges is refused). Deleting and making public are held to DRIVE_DANGER_LIMITS, and each is noted in
 * BitLogin's own storage for the person's /sites/ page, so a page gone wrong can't empty a Drive unseen.
 */
import { ownLocalStorage } from "../storageAccess.js";
import { BlossomError } from "../drive/blossom.js";
import { cleanFileName, cleanServer, DRIVE_LIMITS, DriveError, ROOT, type DriveFile } from "../drive/tree.js";
import type { createFiles, OtherFile } from "../drive/files.js";
import { isLocalAddress } from "./permissions.js";
import { cleanOrigin } from "./policy.js";

type Files = ReturnType<typeof createFiles>;

/** The sites that may use the Drive API: production only. Staging addresses never. */
export const DRIVE_API_SITES: readonly string[] = ["https://relay.bitblocks.network"];

/** A site may use it where it is listed; on a local copy of BitLogin, a local page only (as panelClientAllowed). */
export function driveApiAllowed(site: string, me: string): boolean {
  const s = cleanOrigin(site);
  if (!s) return false;
  if (isLocalAddress(me)) return isLocalAddress(s);
  return DRIVE_API_SITES.includes(s);
}

/** Deleting, and making a file public: 20 a minute (the owner's orchestrator, 2026-12-21). A folder counts once. */
export const DRIVE_DANGER_LIMITS = { burst: 20, perMs: 60_000, hourly: 1_200 } as const;

export type DriveTarget = { file: string } | { folder: string };
export type DriveOther = Pick<OtherFile, "sha256" | "server">;
export type DriveAsk =
  | { op: "list"; folder: string }
  | { op: "usage" }
  | { op: "version" }
  | { op: "newFolder"; parent: string; name: string }
  | { op: "rename"; target: DriveTarget; name: string }
  | { op: "move"; target: DriveTarget; to: string }
  | { op: "copy"; file: string; to: string }
  | { op: "put"; folder: string; name: string; type: string; bytes: Uint8Array; private: boolean }
  | { op: "get"; file: string }
  | { op: "link"; file: string }
  | { op: "share"; file: string }
  | { op: "unshare"; file: string }
  | { op: "remove"; target: DriveTarget }
  | { op: "find"; sha256: string }
  | { op: "others" }
  | { op: "adopt"; other: DriveOther; folder: string; name: string }
  | { op: "sealCopy"; other: DriveOther; folder: string; name: string }
  | { op: "removeOther"; other: DriveOther };

export type DriveErrorCode = "too-big" | "full" | "server-refused" | "payment-needed" | "not-found" | "too-fast" | "invalid" | "refused";

/** The ops that delete or publish: held to DRIVE_DANGER_LIMITS, and noted for the person. */
export const DANGER_OPS: readonly DriveAsk["op"][] = ["remove", "removeOther", "share"];
/** The ops that only read: at the read pace. Every other op changes the Drive: at the sign pace. */
export const READ_OPS: readonly DriveAsk["op"][] = ["list", "usage", "version", "get", "link", "find", "others"];

const FILE_ID = /^[0-9a-f]{16}$/u;
const HEX64 = /^[0-9a-f]{64}$/u;
const folderId = (v: unknown): string | null => (v === ROOT || (typeof v === "string" && FILE_ID.test(v)) ? (v as string) : null);
const fileId = (v: unknown): string | null => (typeof v === "string" && FILE_ID.test(v) ? v : null);
const name = (v: unknown): string | null => cleanFileName(v) || null;
function target(v: unknown): DriveTarget | null {
  if (!v || typeof v !== "object") return null;
  const t = v as Record<string, unknown>;
  const keys = Object.keys(t);
  if (keys.length !== 1) return null;
  if (keys[0] === "file") return fileId(t.file) ? { file: t.file as string } : null;
  if (keys[0] === "folder") return folderId(t.folder) && t.folder !== ROOT ? { folder: t.folder as string } : null;
  return null;
}
function other(v: unknown): DriveOther | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const server = cleanServer(o.server);
  return typeof o.sha256 === "string" && HEX64.test(o.sha256) && server ? { sha256: o.sha256, server } : null;
}

/** A request read whole, or not at all. */
export function readDriveAsk(input: unknown): DriveAsk | null {
  if (!input || typeof input !== "object") return null;
  const a = input as Record<string, unknown>;
  switch (a.op) {
    case "list": {
      const folder = a.folder === undefined ? ROOT : folderId(a.folder);
      return folder ? { op: "list", folder } : null;
    }
    case "usage":
    case "version":
    case "others":
      return { op: a.op };
    case "newFolder": {
      const parent = folderId(a.parent), n = name(a.name);
      return parent && n ? { op: "newFolder", parent, name: n } : null;
    }
    case "rename": {
      const t = target(a.target), n = name(a.name);
      return t && n ? { op: "rename", target: t, name: n } : null;
    }
    case "move": {
      const t = target(a.target), to = folderId(a.to);
      return t && to ? { op: "move", target: t, to } : null;
    }
    case "copy": {
      const f = fileId(a.file), to = folderId(a.to);
      return f && to ? { op: "copy", file: f, to } : null;
    }
    case "put": {
      const folder = folderId(a.folder), n = name(a.name);
      if (!folder || !n || !(a.bytes instanceof Uint8Array) || a.bytes.length > DRIVE_LIMITS.fileBytes || typeof a.private !== "boolean") return null;
      const type = typeof a.type === "string" && a.type.length <= 200 && /^[\w.+-]+\/[\w.+-]+$/u.test(a.type) ? a.type : "application/octet-stream";
      return { op: "put", folder, name: n, type, bytes: a.bytes, private: a.private };
    }
    case "get":
    case "link":
    case "share":
    case "unshare": {
      const f = fileId(a.file);
      return f ? { op: a.op, file: f } : null;
    }
    case "remove": {
      const t = target(a.target);
      return t ? { op: "remove", target: t } : null;
    }
    case "find":
      return typeof a.sha256 === "string" && HEX64.test(a.sha256) ? { op: "find", sha256: a.sha256 } : null;
    case "adopt":
    case "sealCopy": {
      const o = other(a.other), folder = folderId(a.folder), n = name(a.name);
      return o && folder && n ? { op: a.op, other: o, folder, name: n } : null;
    }
    case "removeOther": {
      const o = other(a.other);
      return o ? { op: "removeOther", other: o } : null;
    }
    default:
      return null;
  }
}

/** What a site is told of a file. A private file's key never leaves BitLogin. */
export function fileOut(file: DriveFile) {
  return {
    id: file.id,
    name: file.name,
    type: file.type,
    size: file.size,
    sha256: file.sha256,
    private: !!file.key,
    servers: [...file.servers],
    added: file.at,
    ...(file.key ? {} : { url: `${file.servers[0]}/${file.sha256}` })
  };
}

/** A failure, as a code a site can show. A DriveError's words are BitLogin's own, about the Drive: they go too. */
export function driveErrorCode(err: unknown): { code: DriveErrorCode; message?: string } {
  if (err instanceof BlossomError) {
    const code = ({ "too-large": "too-big", quota: "full", payment: "payment-needed", "not-found": "not-found" } as const)[err.code as "too-large"];
    // BitLogin's own words for what went wrong, never the server's (`reason`): a site shows them to the person.
    return { code: code ?? "server-refused", message: err.message };
  }
  if (err instanceof DriveError) return { code: /no longer there/u.test(err.message) ? "not-found" : "invalid", message: err.message };
  return { code: "refused" };
}

/**
 * Runs one request on the person's Drive, opened by the caller. `fresh` re-reads it first, for a read that must see
 * changes made elsewhere. A file from another app is only ever one on the person's own servers.
 */
export async function runDrive(files: Files, ask: DriveAsk): Promise<unknown> {
  const tree = () => files.drive();
  // The Drive stays open between requests, so a server list chosen elsewhere since (on BitLogin's own Files page, say,
  // from the site's "Open your Files in BitLogin" link) is read again before anything that needs one: where none is known, or the list is over a minute old.
  if (SERVER_OPS.includes(ask.op)) await files.freshServers(SERVERS_FRESH_MS);
  const mine = (o: DriveOther): OtherFile => {
    if (!files.servers().includes(o.server)) throw new DriveError("That server is not one of yours.");
    return { sha256: o.sha256, server: o.server, size: 0, type: "", url: `${o.server}/${o.sha256}`, uploaded: 0 };
  };
  switch (ask.op) {
    case "list": {
      await files.open({ servers: false });
      const folder = tree().folder(ask.folder);
      return {
        folder: { id: folder.id, name: folder.name, parent: folder.parent },
        path: tree().path(folder.id).map((f) => ({ id: f.id, name: f.name })),
        folders: tree().children(folder.id).map((f) => ({ id: f.id, name: f.name, files: f.files.length, size: f.files.reduce((n, file) => n + file.size, 0) })),
        files: folder.files.map(fileOut)
      };
    }
    case "usage":
      return files.usage();
    case "version": {
      const state = await files.open({ servers: false });
      return state.folders.reduce((n, f) => Math.max(n, f.at), 0) * 1000 + state.folders.length;
    }
    case "newFolder": {
      const f = await files.newFolder(ask.parent, ask.name);
      return { id: f.id, name: f.name, parent: f.parent };
    }
    case "rename":
      return void (await files.rename(ask.target, ask.name));
    case "move":
      return void (await files.move(ask.target, ask.to));
    case "copy":
      return fileOut(await files.copy(ask.file, ask.to));
    case "put":
      return fileOut(await files.put(ask.folder, { name: ask.name, type: ask.type, bytes: ask.bytes }, { private: ask.private }));
    case "get":
      return files.get(ask.file);
    case "link":
      return files.link(ask.file);
    case "share":
      return files.share(ask.file);
    case "unshare":
      return void (await files.unshare(ask.file));
    case "remove":
      return void (await files.remove(ask.target));
    case "find": {
      const found = files.find(ask.sha256);
      return found ? { fileId: found.file.id, path: found.path.map((f) => ({ id: f.id, name: f.name })) } : null;
    }
    case "others":
      return files.others();
    case "adopt":
      return fileOut(await files.adopt({ ...mine(ask.other), ...(await sizeOf(files, ask.other)) }, ask.folder, ask.name));
    case "sealCopy":
      return fileOut(await files.sealCopy(mine(ask.other), ask.folder, ask.name));
    case "removeOther":
      return files.removeOther(mine(ask.other));
  }
}

/** How long a server list read from relays is taken as it is, before a request that needs one reads it again. */
export const SERVERS_FRESH_MS = 60_000;
/** The requests that need the person's own server list. */
export const SERVER_OPS: readonly DriveAsk["op"][] = ["put", "share", "others", "adopt", "sealCopy", "removeOther"];

/** A file taken in keeps what its server says it is: read from the server's own list, never from the site. */
async function sizeOf(files: Files, o: DriveOther): Promise<{ size: number; type: string; uploaded: number }> {
  const listed = (await files.others()).files.find((f) => f.sha256 === o.sha256 && f.server === o.server);
  if (!listed) throw new DriveError("That file is no longer there.");
  return { size: listed.size, type: listed.type, uploaded: listed.uploaded };
}

/* What a site did in the Drive, for the person's /sites/ page: kept in BitLogin's own storage, newest first. */

export interface DriveAct {
  site: string;
  what: "remove" | "removeOther" | "share";
  /** The file's or folder's name, or the start of another app's file's hash. */
  name: string;
  /** For a folder: how many files went with it. */
  files?: number;
  at: number;
}

const ACTS_KEY = "bitlogin:drive-acts";
export const DRIVE_ACTS_KEPT = 50;
export const DRIVE_ACTS_FOR_MS = 7 * 24 * 60 * 60 * 1000;

function readActs(store: Pick<Storage, "getItem"> | null, now: number): DriveAct[] {
  try {
    const list: unknown = JSON.parse(store?.getItem(ACTS_KEY) ?? "[]");
    if (!Array.isArray(list)) return [];
    return list
      .filter((a): a is DriveAct => !!a && typeof a === "object" && typeof a.site === "string" && (DANGER_OPS as readonly string[]).includes(a.what) && typeof a.name === "string" && a.name.length <= 200 && (a.files === undefined || Number.isSafeInteger(a.files)) && typeof a.at === "number" && now - a.at >= 0 && now - a.at < DRIVE_ACTS_FOR_MS)
      .slice(0, DRIVE_ACTS_KEPT);
  } catch {
    return [];
  }
}

export function loadDriveActs(store: Pick<Storage, "getItem"> | null = ownLocalStorage(), now = Date.now()): DriveAct[] {
  return readActs(store, now);
}

export function noteDriveAct(act: Omit<DriveAct, "at">, store: Pick<Storage, "getItem" | "setItem"> | null = ownLocalStorage(), now = Date.now()): void {
  try {
    store?.setItem(ACTS_KEY, JSON.stringify([{ ...act, at: now }, ...readActs(store, now)].slice(0, DRIVE_ACTS_KEPT)));
  } catch {
    /* no storage here */
  }
}

export function forgetDriveActs(store: Pick<Storage, "removeItem"> | null = ownLocalStorage()): void {
  try {
    store?.removeItem(ACTS_KEY);
  } catch {
    /* no storage here */
  }
}

/** The name an act is noted under, read before it is done (afterwards the file is gone). */
export function actName(files: Files, ask: DriveAsk): { name: string; files?: number } {
  try {
    if (ask.op === "removeOther") return { name: `${ask.other.sha256.slice(0, 8)} on ${new URL(ask.other.server).host}` };
    if (ask.op === "share") return { name: files.drive().find(ask.file).file.name };
    if (ask.op === "remove") {
      if ("file" in ask.target) return { name: files.drive().find(ask.target.file).file.name };
      const top = files.drive().folder(ask.target.folder);
      const inside = files.drive().folders().filter((f) => within(files, f.id, top.id));
      return { name: top.name, files: inside.reduce((n, f) => n + f.files.length, 0) };
    }
  } catch {
    /* gone already: the op itself will say so */
  }
  return { name: "" };
}

function within(files: Files, id: string, ancestor: string): boolean {
  for (let at = id, hops = 0; at && hops < 400; at = files.drive().folder(at).parent, hops++) {
    if (at === ancestor) return true;
    if (at === ROOT) return false;
  }
  return false;
}
