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
  /** Where the version it was made from is no longer kept: the one that was made from. Says which is newest, and nothing else. */
  from?: string;
  /** The name the person gave this version: then it never makes room by itself. */
  checkpoint?: string;
  /** Made room for newer ones, since when. Kept while another version needs its bytes. */
  gone?: number;
  /** Removed at the site's word, since when: off its list, and nothing else. Never deleted by itself here. */
  removed?: number;
  /** The person renamed or moved it in their files: theirs from then on, and it never makes room by itself. */
  kept?: true;
}

/**
 * The type a version's file carries. An older BitLogin, still open in some tab, drops marks it doesn't know when it saves
 * a folder, and keeps a type: so a version whose mark was lost can be told from an ordinary file, and then nothing is deleted.
 */
export const OWN_TYPE = "application/vnd.bitlogin.own";
/** What BitLogin keeps beside a folder it made for a site's world, or for the named versions in it. */
export interface OwnFolder {
  site: string;
  key: string;
  /** The world's name as the site last gave it: while the folder has it, a new name from the site is taken over. */
  name: string;
  part?: "checkpoints";
}

export const OWN_LIMITS = {
  /** Earlier files one version may need. */
  uses: 40,
  /** Versions nobody named that stay listed, for one world: the newest ones, and the last of each of so many earlier days. */
  newest: 10,
  days: 10,
  /** Where the server is full: this many of the newest stay whatever happens. */
  whenFull: 5,
  /** Nothing goes that was needed within this long: a device may still be saving on it. */
  graceSec: 86_400,
  /** Past this many files for one world, those that made room first go without waiting: a folder is one record, and relays take one of 128 KB. */
  entries: 80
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
  if (o.from !== undefined && (typeof o.from !== "string" || !FILE_ID.test(o.from))) return null;
  if (o.checkpoint !== undefined && (typeof o.checkpoint !== "string" || !o.checkpoint || o.checkpoint.length > 240)) return null;
  if (o.kept !== undefined && o.kept !== true) return null;
  if ((o.gone !== undefined && !when(o.gone)) || (o.removed !== undefined && !when(o.removed))) return null;
  return {
    site: o.site, key: o.key, sha256: o.sha256, size: o.size, type: o.type, uses: [...new Set(o.uses as string[])],
    ...(o.base ? { base: o.base as string } : {}), ...(o.from ? { from: o.from as string } : {}), ...(o.checkpoint ? { checkpoint: o.checkpoint as string } : {}), ...(o.gone ? { gone: o.gone as number } : {}), ...(o.removed ? { removed: o.removed as number } : {}), ...(o.kept ? { kept: true as const } : {})
  };
}

/** A folder's mark, or null. A folder without one is still found by the versions in it. */
export function cleanOwnFolder(input: unknown): OwnFolder | null {
  if (!input || typeof input !== "object") return null;
  const o = input as Record<string, unknown>;
  if (typeof o.site !== "string" || o.site.length > 300 || typeof o.key !== "string" || !WORLD_KEY.test(o.key) || typeof o.name !== "string" || o.name.length > 240 || (o.part !== undefined && o.part !== "checkpoints")) return null;
  return { site: o.site, key: o.key, name: o.name, ...(o.part ? { part: "checkpoints" as const } : {}) };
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
  for (let at: string | undefined = of; at && !seen.has(at); at = ((f) => f?.own.from ?? f?.own.base)(byId.get(at))) {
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

/** The person's own day, by this device: where a day ends is theirs to say, not a server's. */
export const deviceDay = (atSec: number): string => {
  const d = new Date(atSec * 1000);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};
/** The versions of a world nobody named, renamed or moved, the newest first. Only these ever make room. */
const unnamed = (files: readonly OwnFile[], key: string): OwnFile[] => versionsOf(files, key).filter((f) => !f.own.checkpoint && !f.own.kept);

/**
 * The versions of a world that make room now. Of those nobody named, the newest ten stay, and the last one of each of
 * the ten latest days that have none among those. Never the newest version, nor one that is open.
 */
export function makeRoom(files: readonly OwnFile[], key: string, open: readonly string[] = [], dayOf: (atSec: number) => string = deviceDay): string[] {
  const all = unnamed(files, key);
  const stay = new Set(all.slice(0, OWN_LIMITS.newest));
  const days = new Set([...stay].map((f) => dayOf(f.at)));
  let earlier = 0;
  // By their dates here: the last one of a day is the last one made on it.
  for (const f of all.slice(OWN_LIMITS.newest).sort(later)) {
    if (earlier >= OWN_LIMITS.days) break;
    if (days.has(dayOf(f.at))) continue;
    days.add(dayOf(f.at));
    stay.add(f);
    earlier++;
  }
  const newest = newestOf(files, key);
  return all.filter((f) => !stay.has(f) && f !== newest && !open.includes(f.id)).map((f) => f.id);
}

/** Whether any mark in these folders was lost or can't be read. What is needed isn't known then, and nothing is deleted. */
const marksLost = (folders: readonly DriveFolder[]): boolean => folders.some((f) => f.files.some((file) => file.type === OWN_TYPE && !file.own));

/**
 * The next file to delete where the server is full, or null: first one that made room already, then the oldest version
 * of this world nobody named, down to the newest five. Only one whose bytes nothing else needs, or nothing would be won.
 */
export function nextToFree(folders: readonly DriveFolder[], site: string, key: string, open: readonly string[] = []): OwnFile | null {
  if (marksLost(folders)) return null;
  const files = ownFiles(folders, site);
  const needed = (f: OwnFile): boolean => files.some((g) => g !== f && !(g.own.gone && !g.own.removed) && g.own.uses.includes(f.id));
  const newest = newestOf(files, key);
  const waiting = files.filter((f) => f.own.gone && !f.own.removed && !open.includes(f.id)).sort((a, b) => later(b, a));
  const oldest = unnamed(files, key).slice(OWN_LIMITS.whenFull).reverse().filter((f) => f !== newest && !open.includes(f.id));
  return [...waiting, ...oldest].find((f) => !needed(f)) ?? null;
}

/**
 * What may be deleted for good, among a site's files that made room. A file stays while any version of any of the site's
 * worlds needs it, one the person removed included, and for a day after the last that did. One mark that can't be read, or
 * folders not read whole just now, and nothing goes: what is needed isn't known then.
 */
export function mayDelete(folders: readonly DriveFolder[], site: string, nowSec: number, readWhole: boolean): OwnFile[] {
  if (!readWhole) return [];
  if (marksLost(folders)) return [];
  const files = ownFiles(folders, site);
  const early = new Set<OwnFile>();
  for (const key of new Set(files.map((f) => f.own.key))) {
    const world = files.filter((f) => f.own.key === key);
    const waiting = world.filter((f) => f.own.gone && !f.own.removed).sort((a, b) => a.own.gone! - b.own.gone! || later(b, a));
    for (const f of waiting.slice(0, Math.max(0, world.length - OWN_LIMITS.entries))) early.add(f);
  }
  const past = (f: OwnFile): boolean => !!f.own.gone && !f.own.removed && (f.own.gone <= nowSec - OWN_LIMITS.graceSec || early.has(f));
  return files.filter((f) => past(f) && files.every((g) => g === f || !g.own.uses.includes(f.id) || past(g)));
}
