/**
 * A comment made in a place (NSWP-19, protocol/19-spatial-comments.md): a spot or lines drawn in a world, and a few
 * words, on their way to an agent of the visitor's.
 *
 * Only the strict reader, as NSWP's own `readSpatialComment` is, and checked against its vectors: BitLogin sends no
 * comment it couldn't read whole, and nothing a reader wouldn't be shown.
 */
import { cleanMessage } from "./messages.js";

/** Whole millimetres, y up, right-handed. */
export type Mm = [number, number, number];
export type CommentMarkMode = "surface" | "tip" | "plane";
export interface CommentMark {
  mode: CommentMarkMode;
  pointsMm: Mm[];
}

export interface SpatialComment {
  type: "spatial-comment";
  version: 1;
  /** 24 hex. The same comment sent twice has the same id; a changed one has a new id. */
  id: string;
  /** When it was made, in seconds. */
  created: number;
  /** The site it says it is from, as an origin. Proved only where a browser gave the same origin with it. */
  site: string;
  world: { name: string; id?: string; address?: string; revision?: string };
  /** What zero is: "recipe-mm-y-up" in the Forge, "world-mm-y-up" elsewhere. */
  frame: string;
  /** The first point of the first mark. */
  anchorMm: Mm;
  /** Where it was seen from: `projection` is the camera's matrix, sixteen numbers, column by column. */
  view: { positionMm: Mm; xyzw: [number, number, number, number]; projection: number[]; scale: number; xr: boolean };
  marks: CommentMark[];
  /** "#ffbb32" */
  color: string;
  weight: 1 | 2;
  /** Plain words. May be empty where a line was drawn; a spot alone needs words. */
  text: string;
  /** What was pointed at, only where the world really knows. */
  object?: { name: string; id?: string };
}

/** The world a comment was made in, told apart from it: its site, and the name, id and address a comment has them by. */
export interface CommentedWorld {
  site: string;
  name: string;
  id?: string;
  address?: string;
}

export const COMMENT_LIMITS = {
  /** The most characters of the words. */
  text: 500,
  /** The most characters of a name: the world's, or the thing's. */
  name: 100,
  /** The most characters of an id, an address or a revision. */
  token: 300,
  marks: 12,
  /** The most points in one mark. */
  points: 384,
  /** No coordinate is further from zero than this, in millimetres. */
  mm: 1_000_000_000,
  /** The most characters of a comment written out. A full one is under it. */
  chars: 240_000,
  /** The most private messages one comment goes in. */
  parts: 4,
  /** The most characters of packed data in one of them. */
  partChars: 1880,
  /** How many days a relay is asked to keep one. */
  keptDays: 7,
} as const;

const MODES: readonly unknown[] = ["surface", "tip", "plane"];
const ID = /^[0-9a-f]{24}$/;
const FRAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** An id, an address or a revision: visible ASCII, no spaces. */
const TOKEN = /^[\x21-\x7e]+$/;
/** Later than the year 5000: milliseconds, taken for seconds. */
const LATEST = 100_000_000_000;

type Bag = Record<string, unknown>;
const isBag = (v: unknown): v is Bag => typeof v === "object" && v !== null && !Array.isArray(v);
/** Only what the object itself holds: nothing a prototype lends it. */
const own = (o: Bag, key: string): unknown => (Object.hasOwn(o, key) ? o[key] : undefined);

/**
 * Words with nothing hidden in them: what is shown is all there is. A message's own cleaning (`cleanMessage`), and
 * before it every character that is never drawn, which a reader wouldn't see and an agent would read. Those that
 * make one emoji of several are kept, in their place only. Null where there are more than `most`: never cut.
 */
const seen = (text: string, most: number): string | null => {
  if (text.length > most * 8) return null;
  const bare = text.replace(/([\p{Extended_Pictographic}\p{Emoji_Modifier}0-9#*]\uFE0F?(?:\u200D(?=\p{Extended_Pictographic}))?)|[\p{Default_Ignorable_Code_Point}\p{Surrogate}]/gu, (_all, keep?: string) => keep ?? "");
  const clean = cleanMessage(bare);
  return [...clean].length <= most ? clean : null;
};

const name = (v: unknown): string | null => (typeof v === "string" && seen(v, COMMENT_LIMITS.name)?.replace(/\n+/g, " ")) || null;
const token = (v: unknown): string | null => (typeof v === "string" && v.length <= COMMENT_LIMITS.token && TOKEN.test(v) ? v : null);

/** A secure site's origin, written exactly as a browser writes it. */
const siteOf = (v: unknown): string | null => {
  if (typeof v !== "string" || v.length > 260 || !v.startsWith("https://")) return null;
  try {
    return new URL(v).origin === v ? v : null;
  } catch {
    return null;
  }
};

const point = (v: unknown): Mm | null => {
  if (!Array.isArray(v) || v.length !== 3) return null;
  const p: Mm = [v[0], v[1], v[2]];
  // Adding zero makes a -0 a 0.
  return p.every((n) => Number.isInteger(n) && Math.abs(n) <= COMMENT_LIMITS.mm) ? [p[0] + 0, p[1] + 0, p[2] + 0] : null;
};

const numbers = (v: unknown, length: number, most: number): number[] | null => {
  if (!Array.isArray(v) || v.length !== length) return null;
  const out: number[] = [];
  for (let i = 0; i < length; i++) {
    const n: unknown = v[i];
    if (typeof n !== "number" || !Number.isFinite(n) || Math.abs(n) > most) return null;
    out.push(n + 0);
  }
  return out;
};

/** Those of `keys` that `from` has. Null where one is there and can't be read. */
const tokens = <K extends string>(from: Bag, keys: readonly K[]): Partial<Record<K, string>> | null => {
  const out: Partial<Record<K, string>> = {};
  for (const key of keys) {
    const v = own(from, key);
    if (v === undefined) continue;
    const t = token(v);
    if (!t) return null;
    out[key] = t;
  }
  return out;
};

const readMark = (v: unknown): CommentMark | null => {
  if (!isBag(v)) return null;
  const mode = own(v, "mode");
  const points = own(v, "pointsMm");
  if (!MODES.includes(mode) || !Array.isArray(points) || points.length < 1 || points.length > COMMENT_LIMITS.points) return null;
  const pointsMm: Mm[] = [];
  for (let i = 0; i < points.length; i++) {
    const p = point(points[i]);
    if (!p) return null;
    pointsMm.push(p);
  }
  return { mode: mode as CommentMarkMode, pointsMm };
};

const readView = (v: unknown): SpatialComment["view"] | null => {
  if (!isBag(v)) return null;
  const positionMm = point(own(v, "positionMm"));
  const xyzw = numbers(own(v, "xyzw"), 4, 1.001);
  const projection = numbers(own(v, "projection"), 16, 1e9);
  const scale = own(v, "scale");
  const xr = own(v, "xr");
  if (!positionMm || !xyzw || !projection || typeof xr !== "boolean") return null;
  if (typeof scale !== "number" || !(scale >= 1e-6 && scale <= 1e6)) return null;
  if (Math.abs(Math.sqrt(xyzw.reduce((sum, n) => sum + n * n, 0)) - 1) > 1e-4) return null;
  return { positionMm, xyzw: xyzw as [number, number, number, number], projection, scale, xr };
};

/** Such a world as another program gives it, read as in a comment; null for anything else. NSWP's own reader. */
export function readCommentedWorld(raw: unknown): CommentedWorld | null {
  if (!isBag(raw)) return null;
  const site = siteOf(own(raw, "site"));
  const called = name(own(raw, "name"));
  const rest = tokens(raw, ["id", "address"]);
  return site && called && rest ? { site, name: called, ...rest } : null;
}

/**
 * Read a comment from anyone: the object, or what `writeSpatialComment` wrote. Null unless every part of it is
 * there, of its kind and within its limits. What comes back is made new: nothing it doesn't know is kept, and the
 * words and names have nothing hidden left in them, so what is shown is what there is. Reading what it gave back
 * gives the same again. Never throws.
 */
export function readSpatialComment(raw: unknown): SpatialComment | null {
  try {
    if (typeof raw === "string") {
      if (raw.length > COMMENT_LIMITS.chars) return null;
      raw = JSON.parse(raw);
    }
    if (!isBag(raw) || own(raw, "type") !== "spatial-comment" || own(raw, "version") !== 1) return null;
    const id = own(raw, "id");
    const created = own(raw, "created");
    const site = siteOf(own(raw, "site"));
    const frame = own(raw, "frame");
    const color = own(raw, "color");
    const weight = own(raw, "weight");
    const words = own(raw, "text");
    if (typeof id !== "string" || !ID.test(id) || !site) return null;
    if (typeof created !== "number" || !Number.isInteger(created) || created <= 0 || created > LATEST) return null;
    if (typeof frame !== "string" || !FRAME.test(frame)) return null;
    if (typeof color !== "string" || !/^#[0-9a-f]{6}$/i.test(color) || (weight !== 1 && weight !== 2)) return null;

    const w = own(raw, "world");
    if (!isBag(w)) return null;
    const worldName = name(own(w, "name"));
    const worldRest = tokens(w, ["id", "address", "revision"]);
    if (!worldName || !worldRest) return null;

    const view = readView(own(raw, "view"));
    const drawn = own(raw, "marks");
    if (!view || !Array.isArray(drawn) || drawn.length < 1 || drawn.length > COMMENT_LIMITS.marks) return null;
    const marks: CommentMark[] = [];
    for (let i = 0; i < drawn.length; i++) {
      const mark = readMark(drawn[i]);
      if (!mark) return null;
      marks.push(mark);
    }
    const anchorMm = point(own(raw, "anchorMm"));
    if (!anchorMm || !anchorMm.every((n, i) => n === marks[0]!.pointsMm[0]![i])) return null;

    const text = typeof words === "string" ? seen(words, COMMENT_LIMITS.text) : null;
    if (text === null || (!text && !marks.some((m) => m.pointsMm.length > 1))) return null;

    const thing = own(raw, "object");
    let object: SpatialComment["object"];
    if (thing !== undefined) {
      if (!isBag(thing)) return null;
      const objectName = name(own(thing, "name"));
      const objectRest = tokens(thing, ["id"]);
      if (!objectName || !objectRest) return null;
      object = { name: objectName, ...objectRest };
    }
    return {
      type: "spatial-comment",
      version: 1,
      id,
      created,
      site,
      world: { name: worldName, ...worldRest },
      frame,
      anchorMm,
      view,
      marks,
      color: color.toLowerCase(),
      weight,
      text,
      ...(object ? { object } : {}),
    };
  } catch {
    return null;
  }
}

/** A comment written out, always in the one order. Throws for one that its reader wouldn't take. */
export function writeSpatialComment(c: SpatialComment): string {
  const clean = readSpatialComment(c);
  if (!clean) throw new Error("This comment can't be read.");
  return JSON.stringify(clean);
}
