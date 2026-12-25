/**
 * A person's files and folders (docs/files.md): what the file browser
 * shows, and what moving, copying and deleting do. Nothing here touches a
 * key, a relay or a server.
 *
 * Blossom, where the files themselves are kept, knows nothing of names or
 * folders: a server holds a blob under the hash of its bytes, and anyone who
 * knows the hash can fetch it. So the names, the folders, which server holds
 * what, and the key of every private file are kept here, in an index sealed
 * to the account. One record per folder.
 */
import { cleanOwn, cleanOwnFolder, OWN_TYPE, type OwnFolder, type OwnMark } from "./ownVersions.js";

export const ROOT = "root";
/** How many files one folder may hold, so that its record stays small enough for any relay to take. */
export const DRIVE_LIMITS = { filesPerFolder: 200, folders: 300, nameChars: 120, servers: 5, fileBytes: 50 * 1024 * 1024 } as const;

export interface DriveFile {
  id: string;
  name: string;
  /** The hash of the bytes a server holds: for a private file, of the sealed bytes. */
  sha256: string;
  /** How many bytes a server holds. */
  size: number;
  /** What the file is, as its owner sees it. A private file is `application/octet-stream` to its server. */
  type: string;
  /** The servers that hold it, by address. */
  servers: string[];
  /** A private file's key (AES-256-GCM), in hex. Absent for a public file. */
  key?: string;
  /** When it was added, in seconds. */
  at: number;
  /** A version of a site's own world (ownVersions.ts). */
  own?: OwnMark;
}

export interface DriveFolder {
  id: string;
  name: string;
  /** The folder it is in. "" for the root itself. */
  parent: string;
  /** The site whose folder this is, where BitLogin made it for one. */
  world?: string;
  /** The folder of one world of a site's own (ownVersions.ts). */
  own?: OwnFolder;
  files: DriveFile[];
  /** When it last changed, in seconds. */
  at: number;
}

const HEX64 = /^[0-9a-f]{64}$/u;
const ID = /^[0-9a-f]{16}$/u;
const newId = (): string => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");

/** A name as it may be kept and shown: one line, nothing invisible, no slashes, not "." or "..", and not too long. "" for none. */
export function cleanFileName(input: unknown): string {
  if (typeof input !== "string") return "";
  const hidden = (c: number): boolean => c < 32 || (c >= 127 && c <= 159) || (c >= 0x200b && c <= 0x200f) || (c >= 0x2028 && c <= 0x202e) || (c >= 0x2060 && c <= 0x2069) || c === 0xfeff;
  const tidy = Array.from(input, (ch) => (hidden(ch.codePointAt(0) ?? 0) || ch === "/" || ch === "\\" ? " " : ch)).join("").split(" ").filter(Boolean).join(" ");
  const cut = [...tidy].slice(0, DRIVE_LIMITS.nameChars).join("");
  return cut === "." || cut === ".." ? "" : cut;
}

/**
 * BitBlocks' own file server (BitRelay's Blossom), offered where a person has chosen none: in Files, and at a press that
 * saves files (an item, a look) when their server list is empty. Only ever added to their list with their yes.
 */
export const SUGGESTED_SERVER = "https://blossom.bitblocks.network";

/** A server's address as it is kept: https (http only on this machine, for a server under test), the origin alone. */
export function cleanServer(input: unknown): string {
  if (typeof input !== "string" || input.length > 200) return "";
  try {
    const u = new URL(input.trim());
    const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
    if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) return "";
    if (u.username || u.password) return "";
    return u.origin;
  } catch {
    return "";
  }
}

export const cleanType = (input: unknown): string => (typeof input === "string" && /^[a-z0-9!#$&^_.+-]{1,60}\/[a-z0-9!#$&^_.+-]{1,60}$/iu.test(input) ? input.toLowerCase() : "application/octet-stream");

export function cleanFile(input: unknown): DriveFile | null {
  if (!input || typeof input !== "object") return null;
  const f = input as Record<string, unknown>;
  const name = cleanFileName(f.name);
  const servers = [...new Set((Array.isArray(f.servers) ? f.servers : []).map(cleanServer).filter(Boolean))].slice(0, DRIVE_LIMITS.servers);
  if (typeof f.id !== "string" || !ID.test(f.id) || !name || typeof f.sha256 !== "string" || !HEX64.test(f.sha256)) return null;
  if (typeof f.size !== "number" || !Number.isSafeInteger(f.size) || f.size < 0 || servers.length === 0) return null;
  if (f.key !== undefined && (typeof f.key !== "string" || !HEX64.test(f.key))) return null;
  // A mark that doesn't read never costs the person the file, nor the folder: it is left out, and then nothing is deleted.
  const own = f.own === undefined ? null : cleanOwn(f.own);
  return { ...(own ? { own } : {}), id: f.id, name, sha256: f.sha256, size: f.size, type: cleanType(f.type), servers, ...(f.key ? { key: f.key as string } : {}), at: typeof f.at === "number" && Number.isFinite(f.at) ? Math.floor(f.at) : 0 };
}

/** A folder's record, read whole or not at all: one file that does not read means the record is not this drive's. */
export function cleanFolder(input: unknown): DriveFolder | null {
  if (!input || typeof input !== "object") return null;
  const f = input as Record<string, unknown>;
  const isRoot = f.id === ROOT;
  if (typeof f.id !== "string" || (!isRoot && !ID.test(f.id))) return null;
  const name = isRoot ? "Files" : cleanFileName(f.name);
  const parent = isRoot ? "" : typeof f.parent === "string" && (f.parent === ROOT || ID.test(f.parent)) ? f.parent : "";
  if (!name || (!isRoot && !parent) || !Array.isArray(f.files) || f.files.length > DRIVE_LIMITS.filesPerFolder) return null;
  const files: DriveFile[] = [];
  for (const item of f.files) {
    const file = cleanFile(item);
    if (!file) return null;
    files.push(file);
  }
  let world = "";
  if (typeof f.world === "string") {
    try {
      const u = new URL(f.world);
      if ((u.protocol === "https:" || u.protocol === "http:") && u.origin === f.world) world = u.origin;
    } catch {
      world = "";
    }
  }
  const own = cleanOwnFolder(f.own);
  return { id: f.id, name, parent, ...(world ? { world } : {}), ...(own ? { own } : {}), files, at: typeof f.at === "number" && Number.isFinite(f.at) ? Math.floor(f.at) : 0 };
}

export class DriveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DriveError";
  }
}

/**
 * The drive, in memory: every operation changes it and says which folders'
 * records must now be saved, and which blobs no file names any more.
 */
export function createDrive(folders: readonly DriveFolder[], now: () => number = () => Math.floor(Date.now() / 1000)) {
  const byId = new Map<string, DriveFolder>();
  for (const folder of folders) byId.set(folder.id, { ...folder, files: folder.files.map((file) => ({ ...file })) });
  if (!byId.has(ROOT)) byId.set(ROOT, { id: ROOT, name: "Files", parent: "", files: [], at: 0 });
  // A folder whose parent is gone is shown at the top, never lost.
  for (const folder of byId.values()) if (folder.id !== ROOT && !byId.has(folder.parent)) folder.parent = ROOT;

  const dirty = new Set<string>();
  const removed = new Set<string>();
  const touch = (folder: DriveFolder) => {
    folder.at = Math.max(now(), folder.at + 1);
    dirty.add(folder.id);
  };
  const folder = (id: string): DriveFolder => {
    const found = byId.get(id);
    if (!found) throw new DriveError("That folder is no longer there.");
    return found;
  };
  const children = (id: string): DriveFolder[] => [...byId.values()].filter((f) => f.parent === id).sort((a, b) => a.name.localeCompare(b.name));
  const find = (fileId: string): { in: DriveFolder; file: DriveFile } => {
    for (const f of byId.values()) {
      const file = f.files.find((item) => item.id === fileId);
      if (file) return { in: f, file };
    }
    throw new DriveError("That file is no longer there.");
  };
  /** A name not already taken where it is going: "report.pdf", then "report (2).pdf". */
  const freeName = (wanted: string, taken: readonly string[]): string => {
    if (!taken.includes(wanted)) return wanted;
    const dot = wanted.lastIndexOf(".");
    const [stem, ext] = dot > 0 ? [wanted.slice(0, dot), wanted.slice(dot)] : [wanted, ""];
    for (let n = 2; n < 1000; n++) if (!taken.includes(`${stem} (${n})${ext}`)) return `${stem} (${n})${ext}`;
    throw new DriveError("There are too many things with that name here.");
  };
  const namesIn = (id: string): string[] => [...children(id).map((f) => f.name), ...folder(id).files.map((f) => f.name)];
  const room = (f: DriveFolder) => {
    if (f.files.length >= DRIVE_LIMITS.filesPerFolder) throw new DriveError(`A folder holds ${DRIVE_LIMITS.filesPerFolder} files at most. Make another folder for more.`);
  };
  const isInside = (id: string, ancestor: string): boolean => {
    for (let at = id, hops = 0; at && hops < 400; at = byId.get(at)?.parent ?? "", hops++) if (at === ancestor) return true;
    return false;
  };
  /** The versions of a site's own worlds that need this one's bytes. One that made room needs nothing any more. */
  const neededBy = (file: DriveFile, among: Iterable<DriveFolder>): DriveFolder | undefined =>
    file.own && [...among].find((f) => f.files.some((g) => g !== file && g.own?.site === file.own!.site && !(g.own.gone && !g.own.removed) && g.own.uses.includes(file.id)));
  /** Whether any file anywhere still names this blob. */
  const stillNamed = (sha256: string): boolean => [...byId.values()].some((f) => f.files.some((file) => file.sha256 === sha256));

  /** Every blob counted once, however many names it has. */
  const bytesOf = (files: readonly DriveFile[]): number => [...new Map(files.map((file) => [file.sha256, file.size])).values()].reduce((a, b) => a + b, 0);
  const worldOf = (file: { own?: { site: string; key: string } }): string => JSON.stringify([file.own!.site, file.own!.key]);

  return {
    folder,
    children,
    /** The folders from the top down to this one, for the path a person sees. */
    path(id: string): DriveFolder[] {
      const out: DriveFolder[] = [];
      for (let at = id, hops = 0; at && hops < 400; at = byId.get(at)?.parent ?? "", hops++) out.unshift(folder(at));
      return out;
    },
    folders: (): DriveFolder[] => [...byId.values()],
    find,
    /** The files of a folder a person sees: not the versions of a world that are off its list, and kept for others. */
    shown: (id: string): DriveFile[] => folder(id).files.filter((file) => !file.own?.gone && !file.own?.removed),
    /**
     * What a folder and all in it takes, where a site's versions are in it; null for any other folder. The versions
     * kept off every list for others count here, where they lie. What was removed doesn't: it stands by itself, below.
     */
    ownSize(id: string): number | null {
      const files = [...byId.values()].filter((f) => isInside(f.id, id)).flatMap((f) => f.files);
      return files.some((file) => file.own) ? bytesOf(files.filter((file) => !file.own?.removed)) : null;
    },
    /** What the versions kept off every list in this one folder take: other versions need them, or did within the day. */
    hiddenSize: (id: string): number => bytesOf(folder(id).files.filter((file) => file.own?.gone && !file.own.removed)),
    /** What sites took off their own lists, by world: still kept, and the person's to bring back or delete. */
    removedWorlds(): RemovedWorld[] {
      const worlds = new Map<string, DriveFile[]>();
      for (const f of byId.values()) for (const file of f.files) if (file.own?.removed) (worlds.get(worldOf(file)) ?? worlds.set(worldOf(file), []).get(worldOf(file))!).push(file);
      return [...worlds.values()]
        .map((files) => {
          const { site, key } = files[0]!.own!;
          const named = [...byId.values()].find((f) => f.own?.site === site && f.own.key === key && !f.own.part);
          return { site, key, name: named?.name ?? files[0]!.name, versions: files.length, bytes: bytesOf(files) };
        })
        .sort((a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name));
    },
    /** Back on the site's list, all of a world that it took off. */
    restoreWorld(site: string, key: string): void {
      for (const f of byId.values()) {
        for (const file of f.files) {
          if (!file.own?.removed || worldOf(file) !== worldOf({ own: { site, key } })) continue;
          delete file.own.removed;
          touch(f);
        }
      }
    },
    /**
     * Delete what a site took off its list of one world, and the parts kept only for that. What a version still listed
     * needs stays, off every list. Returns the blobs to delete from servers.
     */
    deleteRemovedWorld(site: string, key: string): DriveFile[] {
      // A version whose mark was lost may need any of them.
      if ([...byId.values()].some((f) => f.files.some((file) => file.type === OWN_TYPE && !file.own))) throw new DriveError("Some versions can't be read right now, so nothing was deleted.");
      const mine = (which: (own: OwnMark) => boolean): DriveFile[] => [...byId.values()].flatMap((f) => f.files.filter((file) => file.own?.site === site && file.own.key === key && which(file.own)));
      const blobs: DriveFile[] = [];
      const take = (file: DriveFile): void => {
        const blob = this.deleteFile(file.id);
        if (blob) blobs.push(blob);
      };
      const drop = (which: (own: OwnMark) => boolean): void => {
        // The ones nothing needs first, which frees the ones they needed.
        for (let next; (next = mine(which).find((file) => !neededBy(file, byId.values()))); ) take(next);
      };
      drop((own) => !!own.removed);
      // Still needed by a listed one: only off every list, as any other version it needs.
      for (const file of mine((own) => !!own.removed)) take(file);
      // With nothing of the world left on a list, no save is made on its parts any more.
      if (mine((own) => !own.gone && !own.removed).length === 0) drop((own) => !!own.gone);
      return blobs;
    },
    createFolder(parent: string, name: string, world?: string): DriveFolder {
      const clean = cleanFileName(name);
      if (!clean) throw new DriveError("Give the folder a name.");
      if (byId.size >= DRIVE_LIMITS.folders) throw new DriveError("There are too many folders. Remove one you don't need.");
      folder(parent);
      const made: DriveFolder = { id: newId(), name: freeName(clean, namesIn(parent)), parent, ...(world ? { world } : {}), files: [], at: 0 };
      byId.set(made.id, made);
      removed.delete(made.id);
      touch(made);
      return made;
    },
    /**
     * The folder BitLogin keeps for one site: made the first time that site saves anything, under "Worlds", and
     * named by its address. Found by the address it was made for, never by its name, which a person may change.
     */
    worldFolder(origin: string): DriveFolder {
      const existing = [...byId.values()].find((f) => f.world === origin);
      if (existing) return existing;
      const worlds = children(ROOT).find((f) => f.name === "Worlds" && !f.world) ?? this.createFolder(ROOT, "Worlds");
      let host = origin;
      try {
        host = new URL(origin).host;
      } catch {
        /* kept as given */
      }
      return this.createFolder(worlds.id, host, origin);
    },
    renameFolder(id: string, name: string): void {
      const f = folder(id);
      const clean = cleanFileName(name);
      if (id === ROOT || !clean) throw new DriveError("Give the folder a name.");
      f.name = freeName(clean, namesIn(f.parent).filter((taken) => taken !== f.name));
      touch(f);
    },
    moveFolder(id: string, to: string): void {
      const f = folder(id);
      folder(to);
      if (id === ROOT || isInside(to, id)) throw new DriveError("A folder can't be moved into itself.");
      if (f.parent === to) return;
      f.name = freeName(f.name, namesIn(to));
      f.parent = to;
      touch(f);
    },
    /** Remove a folder and everything in it. Returns the blobs that nothing names any more: theirs to delete from servers. */
    deleteFolder(id: string): DriveFile[] {
      if (id === ROOT) throw new DriveError("The top folder can't be removed.");
      folder(id);
      const going = [...byId.values()].filter((f) => isInside(f.id, id));
      // A version somewhere else may need the bytes of one in here (a person moved it out to keep it): those stay, beside
      // it and off every list, for as long as it does.
      const staying = [...byId.values()].filter((f) => !going.includes(f));
      const needed = going.flatMap((f) => f.files.flatMap((file) => ((to) => (to ? [{ file, to }] : []))(neededBy(file, staying))));
      for (const to of new Set(needed.map((n) => n.to))) if (to.files.length + needed.filter((n) => n.to === to).length > DRIVE_LIMITS.filesPerFolder) throw new DriveError("Files elsewhere still need parts of this folder. Remove those first.");
      for (const { file, to } of needed) {
        file.own = { ...file.own!, gone: file.own!.gone ?? now() };
        delete file.own.removed;
        to.files.push(file);
        touch(to);
      }
      const kept = new Set(needed.map((n) => n.file));
      const files = going.flatMap((f) => f.files).filter((file) => !kept.has(file));
      for (const f of going) {
        byId.delete(f.id);
        dirty.delete(f.id);
        removed.add(f.id);
      }
      const seen = new Set<string>();
      return files.filter((file) => !stillNamed(file.sha256) && !seen.has(file.sha256) && !!seen.add(file.sha256));
    },
    /** The folder of one world of a site's own, found by its key, never by its name. Made where there is none. */
    ownFolder(site: string, key: string, name: string): DriveFolder {
      const all = [...byId.values()];
      let mine = all.find((f) => f.own?.site === site && f.own.key === key && !f.own.part);
      // Its mark may have been dropped by an older BitLogin in another tab: then it is where the site's versions are.
      mine ??= all.find((f) => !f.own && f.id !== ROOT && f.name !== "Checkpoints" && f.files.some((file) => file.own?.site === site && file.own.key === key && !file.own.kept));
      const clean = cleanFileName(name) || "World";
      if (!mine) {
        const worlds = children(ROOT).find((f) => f.name === "Worlds" && !f.world) ?? this.createFolder(ROOT, "Worlds");
        mine = this.createFolder(worlds.id, clean);
      }
      // A name the person gave the folder stays. One the site gave follows the site's.
      if (mine.own && mine.own.name !== clean && (mine.name === mine.own.name || mine.name.startsWith(`${mine.own.name} (`))) mine.name = freeName(clean, namesIn(mine.parent).filter((taken) => taken !== mine!.name));
      if (mine.own?.name !== clean) {
        mine.own = { site, key, name: clean };
        touch(mine);
      }
      return mine;
    },
    /** The folder in it for the versions that were given a name. */
    checkpoints(world: DriveFolder): DriveFolder {
      const found = children(world.id).find((f) => f.own?.part === "checkpoints") ?? children(world.id).find((f) => f.name === "Checkpoints");
      if (found) return found;
      const made = this.createFolder(world.id, "Checkpoints");
      made.own = { ...world.own!, part: "checkpoints" };
      return made;
    },
    /** Change a version's mark, and where BitLogin itself keeps it: unlike the person's own rename or move. */
    markOwn(fileId: string, change: Partial<OwnMark>, to?: { folder: string; name: string }): void {
      const { in: from, file } = find(fileId);
      if (!file.own) throw new DriveError("That file is no version of a world.");
      file.own = { ...file.own, ...change };
      for (const part of Object.keys(change) as (keyof OwnMark)[]) if (change[part] === undefined) delete file.own[part];
      if (to) {
        const target = folder(to.folder);
        if (target !== from) {
          room(target);
          from.files = from.files.filter((item) => item !== file);
          target.files.push(file);
          touch(target);
        }
        file.name = freeName(cleanFileName(to.name) || "file", namesIn(target.id).filter((taken) => taken !== file.name));
      }
      touch(from);
    },
    /** Whether any file here names these bytes. */
    names: (sha256: string): boolean => stillNamed(sha256),
    addFile(to: string, file: Omit<DriveFile, "id" | "at">): DriveFile {
      const f = folder(to);
      room(f);
      const added = cleanFile({ ...file, id: newId(), name: freeName(cleanFileName(file.name) || "file", namesIn(to)), at: now() });
      if (!added) throw new DriveError("That is not a file this drive can keep.");
      f.files.push(added);
      touch(f);
      return added;
    },
    renameFile(fileId: string, name: string): void {
      const { in: f, file } = find(fileId);
      const clean = cleanFileName(name);
      if (!clean) throw new DriveError("Give the file a name.");
      file.name = freeName(clean, namesIn(f.id).filter((taken) => taken !== file.name));
      if (file.own) file.own = { ...file.own, kept: true };
      touch(f);
    },
    moveFile(fileId: string, to: string): void {
      const { in: from, file } = find(fileId);
      const target = folder(to);
      if (from.id === to) return;
      room(target);
      file.name = freeName(file.name, namesIn(to));
      if (file.own) file.own = { ...file.own, kept: true };
      from.files = from.files.filter((item) => item.id !== fileId);
      target.files.push(file);
      touch(from);
      touch(target);
    },
    /** A second name for the same bytes: nothing is uploaded again. A private copy opens with the same key. */
    copyFile(fileId: string, to: string): DriveFile {
      const { file } = find(fileId);
      const target = folder(to);
      room(target);
      // A copy of a version is the person's own file, and no version.
      const { own, ...plain } = file;
      const copy: DriveFile = { ...plain, ...(own ? { type: cleanType(own.type) } : {}), servers: [...file.servers], id: newId(), name: freeName(file.name, namesIn(to)), at: now() };
      target.files.push(copy);
      touch(target);
      return copy;
    },
    /** Remove a file. Returns it if no other file names its bytes: then they can be deleted from its servers too. */
    deleteFile(fileId: string): DriveFile | null {
      const { in: f, file } = find(fileId);
      if (neededBy(file, byId.values())) {
        // Off every list now, and its bytes go once no version needs them.
        file.own = { ...file.own!, gone: now() };
        delete file.own.removed;
        touch(f);
        return null;
      }
      // The ones made from it keep their place after the ones before it.
      if (file.own) {
        const before = file.own.from ?? file.own.base;
        for (const other of byId.values()) {
          for (const g of other.files) {
            if (!before || !g.own || g.own.site !== file.own.site || (g.own.from ?? g.own.base) !== fileId) continue;
            g.own = { ...g.own, from: before };
            touch(other);
          }
        }
      }
      f.files = f.files.filter((item) => item.id !== fileId);
      touch(f);
      return stillNamed(file.sha256) ? null : file;
    },
    /** What each server holds for this drive: every blob counted once, however many names it has. */
    usage(): { server: string; bytes: number; files: number }[] {
      const per = new Map<string, Map<string, number>>();
      for (const f of byId.values()) for (const file of f.files) for (const server of file.servers) (per.get(server) ?? per.set(server, new Map()).get(server)!).set(file.sha256, file.size);
      return [...per].map(([server, blobs]) => ({ server, bytes: [...blobs.values()].reduce((a, b) => a + b, 0), files: blobs.size })).sort((a, b) => b.bytes - a.bytes);
    },
    /** What has changed since this was last asked: the folders to save, and the ones to remove. Asking clears it. */
    takeChanges(): { save: DriveFolder[]; remove: string[] } {
      const out = { save: [...dirty].flatMap((id) => (byId.has(id) ? [byId.get(id)!] : [])), remove: [...removed] };
      dirty.clear();
      removed.clear();
      return out;
    }
  };
}

/** What a site took off its list of one world. */
export interface RemovedWorld {
  site: string;
  key: string;
  name: string;
  versions: number;
  bytes: number;
}

export type Drive = ReturnType<typeof createDrive>;

/** A size as a person reads it. */
export function sizeWords(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  const units = ["kB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = -1;
  do {
    value /= 1000;
    unit++;
  } while (value >= 1000 && unit < units.length - 1);
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}
