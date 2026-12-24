import type { DriveFile, DriveFolder } from "./tree.js";

/**
 * A site's own worlds in the person's files (docs/own-files.md): what is a version, which is the newest, whether a new
 * one may be taken, and what may be deleted. Pure: no server, no relay, no clock of its own.
 *
 * A version is one file. It holds the parts that changed, and names every earlier file it still needs (`uses`) and the
 * version it was made from (`base`). BitLogin never reads what is inside.
 */

/** What BitLogin keeps beside a version, in the folder's sealed record. */
export interface OwnMark {
  /** The site it is for: a file the person moved to another folder is still its. */
  site: string;
  /** The world: 24 hex, the site's own id for it. */
  key: string;
  /** Hash and size of the bytes the site gave, never of the sealed ones. */
  sha256: string;
  size: number;
  /** What the site said the bytes are. The file's own type is OWN_TYPE. */
  type: string;
  uses: string[];
  base?: string;
  /** The name the person gave this version: then it never makes room by itself. */
  checkpoint?: string;
  /** Made room for newer ones, since when. Kept while another version needs its bytes. */
  gone?: number;
  /** Removed by the person or at their word, since when. Never deleted by itself here. */
  removed?: number;
}

/**
 * The type a version's file carries. An older BitLogin, still open in some tab, drops marks it doesn't know when it saves
 * a folder, and keeps a type: so a version whose mark was lost can be told from an ordinary file, and then nothing is deleted.
 */
export const OWN_TYPE = "application/vnd.bitlogin.own";
export const OWN_LIMITS = {
  /** Earlier files one version may need. */
  uses: 40,
  /** Versions without a name that stay listed, for one world. */
  unnamed: 20,
  /** Nothing goes that was needed within this long: a device may still be saving on it. */
  graceSec: 86_400
} as const;

const HEX64 = /^[0-9a-f]{64}$/u;
export const WORLD_KEY = /^[0-9a-f]{24}$/u;
export const FILE_ID = /^[0-9a-f]{16}$/u;
const TYPE = /^[a-z0-9!#$&^_.+-]{1,60}\/[a-z0-9!#$&^_.+-]{1,60}$/u;
const when = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;

/** A mark as it was kept, or null where it can't be read whole. The caller keeps the file, and then deletes nothing. */
export function cleanOwn(input: unknown): OwnMark | null {
  if (!input || typeof input !== "object") return null;
  const o = input as Record<string, unknown>;
  if (typeof o.site !== "string" || typeof o.key !== "string" || !WORLD_KEY.test(o.key) || typeof o.sha256 !== "string" || !HEX64.test(o.sha256)) return null;
  try {
    if (new URL(o.site).origin !== o.site) return null;
  } catch {
    return null;
  }
  if (typeof o.size !== "number" || !Number.isSafeInteger(o.size) || o.size < 0 || typeof o.type !== "string" || !TYPE.test(o.type)) return null;
  if (!Array.isArray(o.uses) || o.uses.length > OWN_LIMITS.uses || !o.uses.every((id) => typeof id === "string" && FILE_ID.test(id))) return null;
  if (o.base !== undefined && (typeof o.base !== "string" || !FILE_ID.test(o.base))) return null;
  if (o.checkpoint !== undefined && (typeof o.checkpoint !== "string" || !o.checkpoint || o.checkpoint.length > 240)) return null;
  if ((o.gone !== undefined && !when(o.gone)) || (o.removed !== undefined && !when(o.removed))) return null;
  return {
    site: o.site, key: o.key, sha256: o.sha256, size: o.size, type: o.type, uses: [...new Set(o.uses as string[])],
    ...(o.base ? { base: o.base as string } : {}), ...(o.checkpoint ? { checkpoint: o.checkpoint as string } : {}), ...(o.gone ? { gone: o.gone as number } : {}), ...(o.removed ? { removed: o.removed as number } : {})
  };
}

export type OwnFile = DriveFile & { own: OwnMark };
const later = (a: DriveFile, b: DriveFile): number => b.at - a.at || (a.id < b.id ? 1 : -1);

/** Every file kept for a site, wherever the person moved it. */
export const ownFiles = (folders: readonly DriveFolder[], site: string): OwnFile[] => folders.flatMap((f) => f.files.filter((file): file is OwnFile => file.own?.site === site));
export const isListed = (file: OwnFile): boolean => !file.own.gone && !file.own.removed;

/** One world's versions, the newest first. */
export const versionsOf = (files: readonly OwnFile[], key: string): OwnFile[] => {
  const listed = files.filter((f) => f.own.key === key && isListed(f)).sort(later);
  const head = newestOf(files, key);
  return head ? [head, ...listed.filter((f) => f !== head)] : listed;
};

/** Whether `id` is `of`, or one that `of` was made from. By the marks alone, also of versions that aren't listed any more. */
function cameFrom(byId: ReadonlyMap<string, OwnFile>, of: string, id: string): boolean {
  const seen = new Set<string>();
  for (let at: string | undefined = of; at && !seen.has(at); at = byId.get(at)?.own.base) {
    if (at === id) return true;
    seen.add(at);
  }
  return false;
}

/**
 * The newest listed version, by what was made from what and never by time, as two devices' clocks differ. Only where two
 * were made side by side (a device was offline) does the later date decide between them.
 */
export function newestOf(files: readonly OwnFile[], key: string): OwnFile | null {
  const world = files.filter((f) => f.own.key === key);
  const byId = new Map(world.map((f) => [f.id, f]));
  const listed = world.filter(isListed);
  const heads = listed.filter((f) => !listed.some((g) => g !== f && cameFrom(byId, g.id, f.id)));
  return [...heads].sort(later)[0] ?? null;
}

export interface OwnAsk {
  key: string;
  sha256: string;
  uses: readonly string[];
  base?: string;
}
export type OwnVerdict = { take: true } | { already: OwnFile } | { why: "newer"; files: string[] } | { why: "missing"; files: string[] };

/**
 * Whether a save may be made a version. The same save handed over again comes first, so that it is never called older
 * than itself: the same bytes made from the same version, whatever was saved since, or the newest one's own bytes. Then a
 * newer version than the one it was made from. Then the earlier files it needs, of this site and still kept.
 */
export function judge(files: readonly OwnFile[], ask: OwnAsk): OwnVerdict {
  const listed = files.filter((f) => f.own.key === ask.key && isListed(f));
  const newest = newestOf(files, ask.key);
  if (newest?.own.sha256 === ask.sha256) return { already: newest };
  const same = listed.filter((f) => f.own.sha256 === ask.sha256 && f.own.base === ask.base).sort(later)[0];
  if (same) return { already: same };
  const byId = new Map(files.filter((f) => f.own.key === ask.key).map((f) => [f.id, f]));
  // A `base` nothing is known about can't be placed: newer, and the person is asked. Nothing is lost by it.
  if (newest && !(ask.base && cameFrom(byId, ask.base, newest.id))) return { why: "newer", files: [newest.id] };
  const kept = new Set(files.map((f) => f.id));
  const missing = ask.uses.filter((id) => !kept.has(id));
  return missing.length ? { why: "missing", files: missing } : { take: true };
}

/** The unnamed versions of a world that make room now: the oldest beyond the limit. Never the newest one, nor `open`. */
export function makeRoom(files: readonly OwnFile[], key: string, open: readonly string[] = [], keep: number = OWN_LIMITS.unnamed): string[] {
  return versionsOf(files, key)
    .slice(1)
    .filter((f) => !f.own.checkpoint)
    .slice(Math.max(0, keep - 1))
    .filter((f) => !open.includes(f.id))
    .map((f) => f.id);
}

/**
 * What may be deleted for good, among a site's files that made room. A file stays while any version of any of the site's
 * worlds needs it, one the person removed included, and for a day after the last that did. One mark that can't be read, or
 * folders not read whole just now, and nothing goes: what is needed isn't known then.
 */
export function mayDelete(folders: readonly DriveFolder[], site: string, nowSec: number, readWhole: boolean): OwnFile[] {
  if (!readWhole) return [];
  if (folders.some((f) => f.files.some((file) => file.type === OWN_TYPE && !file.own))) return [];
  const files = ownFiles(folders, site);
  const past = (f: OwnFile): boolean => !!f.own.gone && !f.own.removed && f.own.gone <= nowSec - OWN_LIMITS.graceSec;
  return files.filter((f) => past(f) && files.every((g) => g === f || !g.own.uses.includes(f.id) || past(g)));
}
