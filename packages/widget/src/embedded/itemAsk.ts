/**
 * A world's `item` ask, and a `look` ask that carries its files' bytes (the Forge, the owner 2026-12-16): read by the
 * world's BitLogin frame, saved and signed on BitLogin's own page at one press.
 *
 * A file the world hands over as bytes is hashed here, in the frame, and the note is built with a stand-in address
 * that names that hash (`UPLOAD_STANDIN`). BitLogin's page saves the bytes to the person's own file servers and signs
 * the note with the addresses they were given. The frame passes the signed note on only if every tag is exactly the
 * one it built, but for each stand-in, which must now be a public https address that names the same hash. So a page
 * can't change what was put to the person, and no note is signed that names a file nobody saved.
 *
 * An item's `script` is one more file (the owner, 2026-12-16): JavaScript, run by a world only for whoever carries the
 * item, shut away (NSWP-17, "The box"), and said on the page. Never taken here, for now: an item for sale (the very next
 * step, on words of its own). It is refused as `item`.
 */
import { buildItem, ITEM_BEHAVIORS, ITEM_FITS, ITEM_LIMITS, type ItemInput } from "./item.js";
import { buildLookNote, readLookAsk, type LookModel, type LookNote, type LookParts } from "./look.js";
import { cleanServer } from "../drive/tree.js";
import { FILE_LIMIT_BYTES } from "./policy.js";

/** Where a file not yet saved is named, by its hash, until BitLogin's page saves it: never in a signed note. */
export const UPLOAD_STANDIN = "https://upload.bitlogin.network/";
const STANDIN_HOST = new URL(UPLOAD_STANDIN).hostname;

/** Why an `item` is refused, where a world can say something true. */
export type ItemRefusal = "guest" | "item" | "files" | "host" | "slow" | "no";

/** A file to be saved at the press: what it is, its bytes, and their hash. */
export interface FileToSave {
  /** Where it goes in the note, in words for the page: "model", "thumb", "sound boom", "send dart". */
  slot: string;
  name: string;
  type: string;
  bytes: Uint8Array;
  sha256: string;
}

const HEX64 = /^[0-9a-f]{64}$/u;
const hex = (bytes: ArrayBuffer): string => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
const sha256Of = async (bytes: Uint8Array): Promise<string> => hex(await crypto.subtle.digest("SHA-256", bytes as unknown as BufferSource));

/** A GLB (binary glTF: VRM is one too): "glTF", version 2. */
const isGlb = (b: Uint8Array): boolean => b.length >= 12 && b[0] === 0x67 && b[1] === 0x6c && b[2] === 0x54 && b[3] === 0x46 && b[4] === 2 && b[5] === 0 && b[6] === 0 && b[7] === 0;
const isPng = (b: Uint8Array): boolean => b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
const isWebp = (b: Uint8Array): boolean => b.length >= 12 && String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP";
/** A sound an item names: Ogg, MP3, WAV or WebM, as a world's engine plays them. */
const isSound = (b: Uint8Array): boolean => {
  if (b.length < 12) return false;
  const head = String.fromCharCode(...b.slice(0, 4));
  return head === "OggS" || head === "ID3\u0003" || head === "ID3\u0004" || (b[0] === 0xff && (b[1]! & 0xe0) === 0xe0) || (head === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WAVE") || (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3);
};

const bytesOf = (v: unknown): Uint8Array | null => (v instanceof Uint8Array ? v : v instanceof ArrayBuffer ? new Uint8Array(v) : null);
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

type Slot = { kind: "glb" | "picture" | "sound" | "script"; slot: string; name: string };

/**
 * The longest script a world's box will run: NSWP core's `SCRIPT_LIMITS.bytes` (packages/core/src/play.ts, the same at
 * 65320b4 and at main 4dad8ee), measured as the box measures it, by the script's text length. A copy, since BitLogin
 * doesn't depend on NSWP's core: `itemAsk.test.ts` pins it. A longer script is refused, so no page signs one that no
 * world will run.
 */
export const SCRIPT_MOST = 64_000;

/** A script as NSWP-17 runs it: JavaScript, so text, whole UTF-8, with no NUL in it, and no longer than a box runs. */
const isScript = (b: Uint8Array): boolean => {
  if (b.includes(0)) return false;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(b).length <= SCRIPT_MOST;
  } catch {
    return false;
  }
};

/**
 * One file the world named: as an address with its hash (kept as it is), or as bytes (hashed, checked for what it
 * is, and named by the stand-in). Null where it is neither, or the bytes aren't what that place takes.
 */
async function readFile(input: unknown, s: Slot, files: FileToSave[]): Promise<{ url: string; sha256: string } | null> {
  if (!isObject(input)) return null;
  if (input.bytes === undefined) {
    // Never the stand-in itself: only a file saved at the press is named there.
    return typeof input.url === "string" && !input.url.startsWith(UPLOAD_STANDIN) && typeof input.sha256 === "string" && HEX64.test(input.sha256) ? { url: input.url, sha256: input.sha256 } : null;
  }
  const bytes = bytesOf(input.bytes);
  if (!bytes || bytes.length === 0 || bytes.length > FILE_LIMIT_BYTES) return null;
  let type: string;
  if (s.kind === "glb") {
    if (!isGlb(bytes)) return null;
    type = "model/gltf-binary";
  } else if (s.kind === "picture") {
    type = isPng(bytes) ? "image/png" : isWebp(bytes) ? "image/webp" : "";
    if (!type) return null;
  } else if (s.kind === "script") {
    if (!isScript(bytes)) return null;
    type = "text/javascript";
  } else {
    if (!isSound(bytes)) return null;
    type = typeof input.type === "string" && /^audio\/[a-z0-9.+-]{1,40}$/u.test(input.type) ? input.type : "application/octet-stream";
  }
  const sha256 = await sha256Of(bytes);
  files.push({ slot: s.slot, name: s.name, type, bytes, sha256 });
  return { url: `${UPLOAD_STANDIN}${sha256}`, sha256 };
}

/**
 * A world's `item`, read: the note BitLogin builds (stand-ins for the files to save), and those files. Or why not.
 * `item` is NSWP's ItemInput without `model` and `thumb`, which come beside it; a sound, and a thing it sends, may each
 * name its file as bytes too.
 */
export async function readItemAsk(item: unknown, model: unknown, thumb: unknown, now: number): Promise<{ event: ReturnType<typeof buildItem> & object; files: FileToSave[] } | { why: "item" | "files" }> {
  if (!isObject(item)) return { why: "item" };
  // Never a sale, for now: refused, not dropped, so the person is never shown less than the world asked.
  if (item.sale !== undefined || item.model !== undefined || item.thumb !== undefined) return { why: "item" };
  // A behaviour or a place NSWP doesn't know is refused here: its builder would drop it unseen.
  const known = (list: unknown, of: readonly string[]) => list === undefined || (Array.isArray(list) && list.every((v) => of.includes(v as string)));
  if (!known(item.behaviors, ITEM_BEHAVIORS) || !known(item.fits, ITEM_FITS)) return { why: "item" };
  const files: FileToSave[] = [];
  const d = typeof item.d === "string" ? item.d : "item";
  const draft: Record<string, unknown> = { ...item };
  const m = await readFile(model, { kind: "glb", slot: "model", name: `${d}.glb` }, files);
  if (!m) return { why: "files" };
  draft.model = m;
  if (thumb !== undefined) {
    const t = await readFile(thumb, { kind: "picture", slot: "thumb", name: `${d}-picture` }, files);
    if (!t) return { why: "files" };
    draft.thumb = t;
  }
  if (item.script !== undefined) {
    const sc = await readFile(item.script, { kind: "script", slot: "script", name: `${d}.js` }, files);
    if (!sc) return { why: "files" };
    draft.script = sc;
  }
  if (item.sounds !== undefined) {
    if (!isObject(item.sounds) || Object.keys(item.sounds).length > ITEM_LIMITS.sounds) return { why: "item" };
    const sounds: Record<string, unknown> = {};
    for (const [name, file] of Object.entries(item.sounds)) {
      const s = await readFile(file, { kind: "sound", slot: `sound ${name}`, name: `${d}-${name}` }, files);
      if (!s) return { why: "files" };
      sounds[name] = s;
    }
    draft.sounds = sounds;
  }
  if (item.sends !== undefined) {
    if (!Array.isArray(item.sends) || item.sends.length > ITEM_LIMITS.sends) return { why: "item" };
    const sends: unknown[] = [];
    for (const send of item.sends) {
      if (!isObject(send)) return { why: "item" };
      const name = typeof send.name === "string" ? send.name : "send";
      const sm = await readFile(send.model, { kind: "glb", slot: `send ${name}`, name: `${d}-${name}.glb` }, files);
      if (!sm) return { why: "files" };
      sends.push({ ...send, model: sm });
    }
    draft.sends = sends;
  }
  // The same bytes named twice are saved once.
  const once = files.filter((f, i) => files.findIndex((g) => g.sha256 === f.sha256) === i);
  const event = buildItem({ ...(draft as unknown as ItemInput), now });
  return event ? { event, files: once } : { why: "item" };
}

/**
 * A `look` whose model comes as bytes: `{ bytes, format, height?, thumb?: { bytes } }`. Its note, with stand-ins for
 * the model and its picture, and those files. A model as an address goes the way it always did (`readLookAsk`).
 */
export async function readLookBytes(look: unknown, model: unknown, now: number): Promise<{ event: LookNote; files: FileToSave[] } | { why: "parts" | "model" | "files" }> {
  if (!isObject(model) || model.bytes === undefined) return { why: "model" };
  const files: FileToSave[] = [];
  const format = model.format === "vrm" || model.format === "glb" ? model.format : null;
  if (!format) return { why: "model" };
  const m = await readFile(model, { kind: "glb", slot: "model", name: `look.${format}` }, files);
  if (!m) return { why: "files" };
  let thumb: { url: string; sha256: string } | undefined;
  if (model.thumb !== undefined) {
    const t = await readFile(model.thumb, { kind: "picture", slot: "thumb", name: "look-picture" }, files);
    if (!t) return { why: "files" };
    thumb = t;
  }
  const read = readLookAsk(look ?? {}, { url: m.url, format, sha256: m.sha256, ...(model.height !== undefined ? { height: model.height } : {}), ...(thumb ? { thumb } : {}) });
  if ("why" in read) return read;
  return { event: buildLookNote(read.parts as LookParts, read.model as LookModel, now), files };
}

/**
 * A file's address as it may be signed in place of its stand-in: on a server as Files keeps one (https; http only on
 * this machine, for a server under test: `cleanServer`), never the stand-in's, and named by its hash.
 */
export function savedUrlFor(url: unknown, sha256: string): boolean {
  if (typeof url !== "string" || url.length > 300) return false;
  try {
    const u = new URL(url);
    if (!cleanServer(u.origin) || u.username || u.password || u.search || u.hash || u.hostname === STANDIN_HOST) return false;
    // Blossom names a file by its hash: the last part of the path is the hash, with or without an extension.
    const last = u.pathname.split("/").pop() ?? "";
    return last === sha256 || last.startsWith(`${sha256}.`);
  } catch {
    return false;
  }
}

/**
 * Whether a signed note's tags are exactly the ones built, but for each stand-in, which is now an address that names
 * the same hash. Every stand-in must have been replaced: none is ever signed.
 */
export function standinsFilled(built: readonly (readonly string[])[], signed: unknown): boolean {
  if (!Array.isArray(signed) || signed.length !== built.length) return false;
  return built.every((tag, i) => {
    const got = signed[i];
    if (!Array.isArray(got) || got.length !== tag.length) return false;
    return tag.every((value, j) => {
      if (value.startsWith(UPLOAD_STANDIN)) return savedUrlFor(got[j], value.slice(UPLOAD_STANDIN.length));
      return got[j] === value;
    });
  });
}

/** Where each file was saved, by what it is in the note: read from the signed tags, at each stand-in's place. */
export function savedFiles(files: readonly FileToSave[], built: readonly (readonly string[])[], signed: readonly (readonly string[])[]): Record<string, { url: string; sha256: string }> {
  const out: Record<string, { url: string; sha256: string }> = {};
  for (const f of files) {
    built.forEach((tag, i) =>
      tag.forEach((value, j) => {
        const url = signed[i]?.[j];
        if (value === `${UPLOAD_STANDIN}${f.sha256}` && typeof url === "string") out[f.slot] = { url, sha256: f.sha256 };
      })
    );
  }
  return out;
}

/** The built tags with each stand-in replaced by the address its file was saved at (by hash), for BitLogin's page. */
export function fillStandins(built: readonly (readonly string[])[], saved: Readonly<Record<string, string>>): string[][] | null {
  const out: string[][] = [];
  for (const tag of built) {
    const next: string[] = [];
    for (const value of tag) {
      if (!value.startsWith(UPLOAD_STANDIN)) {
        next.push(value);
        continue;
      }
      const url = saved[value.slice(UPLOAD_STANDIN.length)];
      if (!url || !savedUrlFor(url, value.slice(UPLOAD_STANDIN.length))) return null;
      next.push(url);
    }
    out.push(next);
  }
  return out;
}

/** An item, in words for BitLogin's page: what it is, how it is held or worn, what it does, and its files. */
export function describeItem(tags: readonly (readonly string[])[], files: readonly FileToSave[]): { title: string; lines: string[] } {
  const all = (name: string) => tags.filter((t) => t[0] === name);
  const one = (name: string) => all(name)[0];
  const title = one("title")?.[1] ?? "An item";
  const mb = (n: number) => (n >= 1024 * 1024 ? `${(n / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
  const lines: string[] = [];
  const summary = one("summary")?.[1];
  if (summary) lines.push(`"${summary}"`);
  const size = one("size")?.[1];
  if (size) lines.push(`Size: ${size.split(" ").join(" × ")} metres.`);
  const behaviors = all("behavior").map((t) => t[1]);
  if (behaviors.length) lines.push(`It can be: ${behaviors.join(", ")}.`);
  const fits = one("fits")?.slice(1) ?? [];
  const FIT_WORDS: Record<string, string> = { place: "placed in a room", head: "on the head", back: "on the back", "hand-left": "in the left hand", "hand-right": "in the right hand", side: "at the side" };
  if (fits.length) lines.push(`It goes: ${fits.map((f) => FIT_WORDS[f] ?? f).join(", ")}.`);
  if (one("use")?.[1] === "granted") lines.push("Only someone you grant it to may use it.");
  const sends = all("sends").map((t) => t[1]);
  if (sends.length) lines.push(`It sends out: ${sends.join(", ")}.`);
  for (const e of all("effect")) lines.push(`Its ${e[1]} takes ${String(-Number(e[3]))} from a person's ${e[2]} where the world allows it.`);
  const rounds = all("rounds");
  for (const r of rounds) lines.push(`It holds ${r[2]} ${r[1]}.`);
  const does = all("does").map((t) => `"${t[2]}"`);
  if (does.length) lines.push(`Its buttons say: ${does.join(" and ")}.`);
  if (one("aim")) lines.push("It has a sight to aim by.");
  const tints = all("tint").map((t) => t[2]);
  if (tints.length) lines.push(`Colours its holder may choose: ${tints.join(", ")}.`);
  const sounds = all("sound").map((t) => t[1]);
  if (sounds.length) lines.push(`Its sounds: ${sounds.join(", ")}.`);
  if (one("script")) {
    const file = files.find((f) => f.slot === "script");
    lines.push(`It has its own script${file ? ` (${mb(file.bytes.length)})` : ""}. It runs only for whoever carries it, shut away: no network, no storage, nothing of yours or the world's. Each world chooses whether scripted items run there, and each person is asked the first time they use it.`);
  }
  const license = one("license")?.[1];
  if (license) lines.push(`Licence: ${license}.`);
  if (files.length) lines.push(`Saved to your file servers, in public: ${files.map((f) => `${f.slot} (${mb(f.bytes.length)})`).join(", ")}.`);
  return { title, lines };
}
