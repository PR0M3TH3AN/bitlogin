/**
 * A look signed once, known in every world (docs/look-signed-once.md, 2026-12-03; built 2026-12-04, the orchestrator's
 * (a): BitLogin's side first, to the agreed names, used once the kit sends `look`).
 *
 * The pure parts: what a world may pass (NSWP-05's parts, each on its closed list, and a model of their own within its
 * rules), the note BitLogin builds from it (kind 37301, `d` `default`, every tag BitLogin's own, no site mark), the
 * floor that a note to be signed is exactly such a note, and the words the person reads. The lists are BitLogin's own
 * copy of NSWP-05's, pinned against NSWP's `vectors/looks.json` by a test, so a newer list in NSWP is a change here,
 * never a world's word.
 */
export const LOOK_KIND = 37301;
export const LOOK_D = "default";
export const LOOK_ALT = "Avatar preference";

/** NSWP-05's simple parts, in its order: the order the note's tags are written in. */
export const LOOK_PARTS = ["color", "accent", "light", "build", "head", "face", "accessory", "body", "shoulders", "pattern", "finish", "eye", "chest"] as const;
export type LookPart = (typeof LOOK_PARTS)[number];
export type LookParts = Partial<Record<LookPart, string>>;

/** Each listed part's values (NSWP-05 at NSWP main 04788a12). Colours are `#rrggbb`; eye and chest may also be one emoji. */
export const LOOK_LISTS: Readonly<Record<Exclude<LookPart, "color" | "accent" | "light">, readonly string[]>> = {
  build: ["medium", "slight", "broad"],
  head: ["round", "square", "tall", "wedge", "flat", "faceted"],
  face: ["band", "split", "dots", "tee", "slit", "wide"],
  accessory: ["none", "antenna", "halo", "hat", "crest", "fins"],
  body: ["cloak", "coat", "plate", "robe"],
  shoulders: ["none", "pads", "mantle", "collar"],
  pattern: ["plain", "halves", "stripe", "bands", "yoke"],
  finish: ["matte", "gloss", "sheen"],
  eye: ["picture", "mark"],
  chest: ["banner", "picture", "mark"]
};
const COLOUR = /^#[0-9a-f]{6}$/u;
const HEX64 = /^[0-9a-f]{64}$/u;

/**
 * One emoji, alone (NSWP-05, "The eye and the chest"): a pictograph drawn as an emoji, a flag, or a keycap, with its
 * joiners and skin tone, at most 32 bytes as UTF-8.
 */
export function isOneEmoji(input: unknown): input is string {
  if (typeof input !== "string" || input.length === 0 || new TextEncoder().encode(input).length > 32) return false;
  const pictograph = "\\p{Extended_Pictographic}(?:\\uFE0F|\\p{Emoji_Modifier})?";
  const one = new RegExp(
    `^(?:\\p{Regional_Indicator}{2}|[0-9#*]\\uFE0F?\\u20E3|\\u{1F3F4}[\\u{E0020}-\\u{E007E}]+\\u{E007F}|${pictograph}(?:\\u200D${pictograph})*)$`,
    "u"
  );
  return one.test(input);
}

/** Whether a value is on a part's list (or, for eye and chest, one emoji). */
export function partAllowed(part: LookPart, value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (part === "color" || part === "accent" || part === "light") return COLOUR.test(value);
  if ((part === "eye" || part === "chest") && isOneEmoji(value)) return true;
  return LOOK_LISTS[part].includes(value);
}

export interface LookModel {
  url: string;
  format: "vrm" | "glb";
  sha256: string;
  /** Metres, two decimals, from 0.85 to 2.55. */
  height?: number;
  thumb?: { url: string; sha256: string };
}
export const LOOK_HEIGHT = { least: 0.85, most: 2.55 } as const;

/** A model's address as a world may pass it: https, no credentials, a public host name, 300 characters at most. */
function modelUrl(input: unknown): string {
  if (typeof input !== "string" || input.length > 300) return "";
  try {
    const u = new URL(input);
    if (u.protocol !== "https:" || u.username || u.password || u.port) return "";
    const host = u.hostname;
    // A public name: dotted, not an address, not a name only a local network knows.
    if (!host.includes(".") || /^[\d.]+$/u.test(host) || host.includes(":") || /(^|\.)(localhost|local|internal|lan|home|test|invalid|example)$/u.test(host)) return "";
    return u.href;
  } catch {
    return "";
  }
}

/**
 * NSWP-05's model tier as a world passes it, or null where it breaks a rule. `undefined` is "no model".
 * `allowExample`: a test may name files.example, as NSWP's vectors do; nothing outside tests passes it.
 */
export function readLookModel(input: unknown, allowExample = false): LookModel | null {
  if (!input || typeof input !== "object") return null;
  const m = input as { url?: unknown; format?: unknown; sha256?: unknown; height?: unknown; thumb?: unknown };
  const url = allowExample ? exampleUrl(m.url) : modelUrl(m.url);
  if (!url || (m.format !== "vrm" && m.format !== "glb") || typeof m.sha256 !== "string" || !HEX64.test(m.sha256)) return null;
  let height: number | undefined;
  if (m.height !== undefined) {
    if (typeof m.height !== "number" || !Number.isFinite(m.height) || m.height < LOOK_HEIGHT.least || m.height > LOOK_HEIGHT.most || Math.round(m.height * 100) !== m.height * 100) return null;
    height = m.height;
  }
  let thumb: LookModel["thumb"];
  if (m.thumb !== undefined) {
    const t = m.thumb as { url?: unknown; sha256?: unknown } | null;
    const turl = t && (allowExample ? exampleUrl(t.url) : modelUrl(t.url));
    if (!t || !turl || typeof t.sha256 !== "string" || !HEX64.test(t.sha256)) return null;
    thumb = { url: turl, sha256: t.sha256 };
  }
  return { url, format: m.format, sha256: m.sha256, ...(height !== undefined ? { height } : {}), ...(thumb ? { thumb } : {}) };
}
const exampleUrl = (input: unknown): string => {
  if (typeof input !== "string" || input.length > 300) return "";
  try {
    const u = new URL(input);
    return u.protocol === "https:" && !u.username && !u.password ? u.href : "";
  } catch {
    return "";
  }
};

/** What a world's `look` asked, read: the parts and a model, or why it is refused. Unknown keys are dropped unseen. */
export function readLookAsk(look: unknown, model?: unknown): { parts: LookParts; model?: LookModel } | { why: "parts" | "model" } {
  if (!look || typeof look !== "object" || Array.isArray(look)) return { why: "parts" };
  const parts: LookParts = {};
  for (const part of LOOK_PARTS) {
    const value = (look as Record<string, unknown>)[part];
    if (value === undefined) continue;
    // A known part with a value off its list is a refusal, never a silent drop: the person is never shown a look that
    // differs from what the world's editor showed them.
    if (!partAllowed(part, value)) return { why: "parts" };
    parts[part] = value;
  }
  let read: LookModel | undefined;
  if (model !== undefined) {
    const m = readLookModel(model);
    if (!m) return { why: "model" };
    read = m;
  }
  if (Object.keys(parts).length === 0 && !read) return { why: "parts" };
  return { parts, ...(read ? { model: read } : {}) };
}

export interface LookNote {
  kind: typeof LOOK_KIND;
  created_at: number;
  tags: string[][];
  content: "";
}

/**
 * The note BitLogin builds: `d`, the parts in NSWP-05's order, then `model`, `height`, `thumb`, then `alt`; content
 * empty. No site mark: a look travels to every world, and a mark would tell each which world it was last changed in.
 */
export function buildLookNote(parts: LookParts, model: LookModel | undefined, createdAt: number): LookNote {
  const tags: string[][] = [["d", LOOK_D]];
  for (const part of LOOK_PARTS) if (parts[part] !== undefined) tags.push(["simple", part, parts[part]!]);
  if (model) {
    tags.push(["model", model.url, model.format, model.sha256]);
    if (model.height !== undefined) tags.push(["height", model.height.toFixed(2)]);
    if (model.thumb) tags.push(["thumb", model.thumb.url, model.thumb.sha256]);
  }
  tags.push(["alt", LOOK_ALT]);
  return { kind: LOOK_KIND, created_at: Math.floor(createdAt), tags, content: "" };
}

/**
 * The parts and model a look note holds, read leniently (as from relays): a value off its list is left out, a
 * model that breaks a rule is left out. Null for anything that is not a look note.
 */
export function readLookNote(event: unknown): { parts: LookParts; model?: LookModel } | null {
  const e = event as { kind?: unknown; tags?: unknown } | null;
  if (!e || e.kind !== LOOK_KIND || !Array.isArray(e.tags)) return null;
  const tags = e.tags as unknown[];
  if (!tags.some((t) => Array.isArray(t) && t[0] === "d" && t[1] === LOOK_D)) return null;
  const parts: LookParts = {};
  let model: Partial<LookModel> & { heightText?: string } = {};
  for (const t of tags) {
    if (!Array.isArray(t) || typeof t[0] !== "string") continue;
    if (t[0] === "simple" && (LOOK_PARTS as readonly string[]).includes(t[1]) && partAllowed(t[1] as LookPart, t[2])) parts[t[1] as LookPart] = t[2];
    if (t[0] === "model") model = { ...model, url: t[1], format: t[2], sha256: t[3] };
    if (t[0] === "height" && typeof t[1] === "string") model.heightText = t[1];
    if (t[0] === "thumb") model.thumb = { url: t[1], sha256: t[2] };
  }
  const height = model.heightText !== undefined ? Number(model.heightText) : undefined;
  const read = model.url !== undefined ? readLookModel({ url: model.url, format: model.format, sha256: model.sha256, ...(height !== undefined ? { height } : {}), ...(model.thumb ? { thumb: model.thumb } : {}) }) : null;
  return { parts, ...(read ? { model: read } : {}) };
}

/**
 * The floor (the worker's, and the signer's on the way back): a note is signed only where it is exactly the note
 * BitLogin builds from what it holds. Nothing in it the window didn't say in words.
 */
export function isLookNote(event: { kind: number; tags: string[][]; content: string; created_at: number }): boolean {
  if (event.kind !== LOOK_KIND || event.content !== "") return false;
  const read = readLookNote(event);
  if (!read) return false;
  return JSON.stringify(buildLookNote(read.parts, read.model, event.created_at).tags) === JSON.stringify(event.tags);
}

const PART_WORDS: Record<LookPart, string> = {
  color: "Colour",
  accent: "Trim",
  light: "Light",
  build: "Build",
  head: "Head",
  face: "Face",
  accessory: "On the head",
  body: "Body",
  shoulders: "Shoulders",
  pattern: "Pattern",
  finish: "Finish",
  eye: "Eye",
  chest: "Chest"
};

/**
 * The look in words, a line a part, against the newest look of theirs (null: it couldn't be read, so the whole new
 * look is shown and a line says so; `{}` parts: they have none yet). Every colour is shown exactly as its six hex
 * digits. A model said plainly: its kind, its host, its height.
 */
export function lookLines(current: { parts: LookParts; model?: LookModel } | null, next: { parts: LookParts; model?: LookModel }): { lines: string[]; first: boolean } {
  const lines: string[] = [];
  if (current === null) lines.push("Your look as it is now couldn't be read, so the whole new look is shown.");
  let same = 0;
  for (const part of LOOK_PARTS) {
    const to = next.parts[part];
    if (to === undefined) continue;
    const from = current?.parts[part];
    if (from === to) {
      same += 1;
      continue;
    }
    // An emoji is shown as itself and as its code points, as a colour is shown as its digits: nothing hides in it.
    const shown = (value: string) => (isOneEmoji(value) ? `${value} (${[...value].map((c) => `U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`).join(" ")})` : value);
    lines.push(from !== undefined ? `${PART_WORDS[part]}: ${shown(from)} → ${shown(to)}` : `${PART_WORDS[part]}: ${shown(to)}`);
  }
  if (same) lines.push(`${same} ${same === 1 ? "part stays" : "parts stay"} as ${same === 1 ? "it is" : "they are"}.`);
  if (next.model) {
    const m = next.model;
    lines.push(`Wear a 3D model (${m.format.toUpperCase()}) in worlds that draw them, kept at ${new URL(m.url).hostname}${m.height !== undefined ? `, ${m.height.toFixed(2)} m tall` : ""}.`);
    lines.push("Each person who sees you fetches it only from file hosts on their own list. This page fetches nothing of it.");
  }
  const first = current !== null && Object.keys(current.parts).length === 0 && !current.model;
  return { lines, first };
}

export const LOOK_WORDS = {
  title: "Change how you look in every world?",
  yes: "Use this look everywhere",
  no: "Not now",
  first: "Your look will be the same in every world that draws people, so anyone there can tell it's you. You can still go plain for any trip.",
  inVr: "Change your look on BitLogin's page."
} as const;
