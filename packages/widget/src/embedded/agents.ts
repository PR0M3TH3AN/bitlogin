/**
 * A comment straight to an agent (NSWP-19): the pure parts. A person marks a spot in a world, chooses one of their own
 * sessions, and BitLogin writes, seals and sends the comment to that session's computer. No other page has to be open.
 *
 * A world never gets a key, a computer's key, a session's id or anything a computer said beyond what `forWorld` lists.
 * It names a session by BitLogin's own handle, and what is sent can only ever be a comment: the verb is fixed here.
 */
import { computeEventId, verifyNostrEvent, type NostrEvent } from "@bitlogin/core/nostr";
import { cleanMessageRelay, type MessageKey } from "./messages.js";
import { readCommentedWorld, readSpatialComment, type CommentedWorld, type SpatialComment } from "./spatialComment.js";

export const AGENTS_KIND = 24140;
const SEAL_KIND = 13;
export const AGENTS_WRAP_KIND = 1059;
export const AGENTS_LABEL = "bitblocks.agents";
/** The person's own computers, sealed to themselves by BitPortal. */
export const COMPUTERS_KIND = 30078;
export const COMPUTERS_D = "bitportal/agents-computers";

/** The worlds that may ask, by exact address: each is added here by a release, never by asking. */
export const AGENT_COMMENT_SITES: readonly string[] = ["https://forge.bitblocks.network"];
export const mayCommentToAgents = (site: string): boolean => AGENT_COMMENT_SITES.includes(site);
/** Those of them that may let an agent build there: a list of its own, so that a world added above can't by itself. */
export const AGENT_BUILD_SITES: readonly string[] = ["https://forge.bitblocks.network"];
export const mayLetAgentsBuild = (site: string): boolean => AGENT_BUILD_SITES.includes(site);

/** And those that may start a new chat with an agent, which builds in that world and does nothing else. */
export const AGENT_START_SITES: readonly string[] = ["https://forge.bitblocks.network"];
export const mayStartAgents = (site: string): boolean => AGENT_START_SITES.includes(site);

const FIRST_LINE = "It sees the names of your computers and sessions, but not your chats. An agent can act on what you send, and can build in your world when you let it.";
/** The one permission, in BitLogin's own words: everywhere it is asked, listed or taken back. */
export const AGENTS_WORDS = {
  line: "Send your comments to your agents",
  small: `${FIRST_LINE} It can also start a new chat with an agent, which uses your allowance.`,
  /** For a yes given to the line as it was first: that one, and what it doesn't cover. */
  first: FIRST_LINE,
  notYet: "Not allowed yet: starting a new chat with an agent, which uses your allowance.",
  /** Which line this is. A yes is kept with the number of the one the person read, and goes on for what that one named: starting a new chat needs this one. */
  version: 2
} as const;

export const AGENTS_LIMITS = {
  computers: 12,
  relays: 8,
  sessions: 60,
  /** Bytes, as they go: the comment, all of the content with it, and the finished envelope. */
  commentBytes: 22_000,
  contentBytes: 24_000,
  wrapBytes: 64_000,
  /** A comment waits this long for a computer that is off. Anything else is good for minutes only. */
  commentSec: 7 * 86_400,
  /** One that starts a new chat doesn't: nothing begins long after the press. */
  startSec: 600,
  askSec: 300,
  /** An envelope is dated back by up to this much, so that its date says nothing. */
  backdateSec: 2 * 86_400,
  /** An answer is not read past this many characters. */
  answerChars: 120_000,
  asked: 20
} as const;
/** An invitation to build that goes along with a comment: how long it can be, how far ahead it can end, and how lately its computer must have answered. */
export const BUILD_LIMITS = { chars: 1000, relays: 3, worldChars: 80, aheadSec: 61 * 60, answeredSec: 60 } as const;
/** Comments sent, for one world: the pace of a person. The helper holds to the same. */
export const AGENTS_SEND_LIMITS = { burst: 6, perMs: 60_000, hourly: 60 } as const;
/** New chats started, for one world. The helper holds to the same. */
export const AGENTS_START_LIMITS = { burst: 2, perMs: 60_000, hourly: 10 } as const;
/** Looks at the list, for one world. */
export const AGENTS_LOOK_LIMITS = { burst: 20, perMs: 60_000, hourly: 240 } as const;

const HEX64 = /^[0-9a-f]{64}$/u;
const HEX32 = /^[0-9a-f]{32}$/u;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
export const COMMENT_ID = /^[0-9a-f]{24}$/u;
export const HANDLE = /^[0-9a-f]{32}$/u;
const bytes = (text: string): number => new TextEncoder().encode(text).length;
type Bag = Record<string, unknown>;
const isBag = (v: unknown): v is Bag => typeof v === "object" && v !== null && !Array.isArray(v);
const when = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

/** A computer's words on one line, with nothing invisible in them, and an ellipsis where they were cut. */
export function plainLine(v: unknown, chars: number): string {
  if (typeof v !== "string") return "";
  const flat = [...v.slice(0, 4000).replace(/[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/gu, " ").replace(/\s+/gu, " ").trim()];
  return flat.length > chars ? `${flat.slice(0, chars - 1).join("").trimEnd()}…` : flat.join("");
}

export interface Computer {
  pubkey: string;
  name: string;
  relays: string[];
}

/**
 * The person's list of computers, as opened. Null where it isn't one: that is "couldn't be read", never "none". One
 * let go after it was last added or changed is left out, as is one that names no relay it can be reached at.
 */
export function readComputers(raw: unknown, cleanRelay: (url: unknown) => string = cleanMessageRelay): Computer[] | null {
  if (!isBag(raw) || raw.v !== 1 || !Array.isArray(raw.computers)) return null;
  const gone = new Map<string, number>();
  for (const f of Array.isArray(raw.forgotten) ? raw.forgotten.slice(0, 100) : []) if (isBag(f) && typeof f.pubkey === "string") gone.set(f.pubkey, Math.max(when(f.at), gone.get(f.pubkey) ?? 0));
  const out: Computer[] = [];
  for (const c of raw.computers) {
    if (out.length >= AGENTS_LIMITS.computers) break;
    if (!isBag(c) || typeof c.pubkey !== "string" || !HEX64.test(c.pubkey) || out.some((o) => o.pubkey === c.pubkey)) continue;
    if ((gone.get(c.pubkey) ?? 0) > Math.max(when(c.addedAt), when(c.changedAt))) continue;
    const relays = [...new Set((Array.isArray(c.relays) ? c.relays : []).slice(0, 32).map(cleanRelay).filter(Boolean))].slice(0, AGENTS_LIMITS.relays);
    if (relays.length) out.push({ pubkey: c.pubkey, name: plainLine(c.name, 40), relays });
  }
  return out;
}

export interface AgentSession {
  id: string;
  name: string;
  kind: "claude" | "codex";
  state: "working" | "idle" | "waiting";
  lastUsed: number;
  /** Whether it has the tools to build in a world, where its computer can tell. */
  builds?: "yes" | "no";
  /** The world it was started to build in. Told only to that world's own site. */
  buildsIn?: CommentedWorld;
}
/** The kinds of agent a computer can start as a new chat, one that has the tools to build in a world and no others. */
export type StartKind = "claude";
/** A computer's list of its sessions, when it wrote it: only those that take words now. */
export interface ComputerState {
  name: string;
  at: number;
  starts: StartKind[];
  sessions: AgentSession[];
}

/** Null for anything but a computer's newest list: a page of its older sessions isn't one. */
export function readComputerState(content: unknown): ComputerState | null {
  if (!isBag(content) || !Array.isArray(content.sessions) || content.history === true) return null;
  const sessions: AgentSession[] = [];
  for (const s of content.sessions.slice(0, AGENTS_LIMITS.sessions)) {
    if (!isBag(s) || typeof s.id !== "string" || !UUID.test(s.id) || (s.kind !== "claude" && s.kind !== "codex") || sessions.some((o) => o.id === s.id)) continue;
    if (s.unavailable === true || !Array.isArray(s.can) || !s.can.includes("send")) continue;
    const state = s.state === "working" ? "working" : s.state === "asks" ? "waiting" : s.state === "idle" || s.state === "stopped" ? "idle" : null;
    // One whose state can't be told takes nothing; and Codex would take a comment as the answer to what it asks.
    if (!state || (state === "waiting" && s.kind === "codex")) continue;
    const buildsIn = readCommentedWorld(s.buildsIn);
    sessions.push({ id: s.id, name: plainLine(s.title, 40), kind: s.kind, state, lastUsed: when(s.sent) || when(s.updated), ...(s.builds === "yes" || s.builds === "no" ? { builds: s.builds } : {}), ...(buildsIn ? { buildsIn } : {}) });
  }
  return { name: plainLine(content.host, 40), at: when(content.at), starts: Array.isArray(content.starts) && content.starts.includes("claude") ? ["claude"] : [], sessions };
}

/** What becomes of a comment. The first three are BitLogin's own words, the others the helper's. */
export const COMMENT_STEPS = ["sent", "unreached", "old", "waiting", "given", "unsure", "gone", "late", "limited", "field"] as const;
export type CommentStep = (typeof COMMENT_STEPS)[number];
const HELPER_STEPS: readonly CommentStep[] = ["waiting", "given", "unsure", "gone", "late", "limited", "field"];
/**
 * Why a computer takes no more for now, where a person can do something about it: two new chats are at work there, too
 * many came lately, or an earlier leave to build for the same comment is still good.
 */
export const LIMITED_WHY = ["building", "many", "seat"] as const;
export type LimitedWhy = (typeof LIMITED_WHY)[number];
/** Nothing went, and nothing will: the same comment may be sent again. */
export const NOT_GONE: readonly CommentStep[] = ["unreached", "old", "gone", "late", "limited", "field"];

/**
 * Leave to build in a world, as its page makes it at a press of its own: the page's one-time key and relays, a secret
 * for one seat, the spot, and when it ends. `of` is the comment this one repeats, sent before without it.
 */
export interface BuildInvitation {
  v: 1;
  page: string;
  relays: string[];
  seat: string;
  place: { x: number; z: number };
  world: string;
  until: number;
  of?: string;
}
const only = (bag: Bag, names: readonly string[]): boolean => Object.keys(bag).every((k) => names.includes(k));

/** An invitation, read whole and never mended: null where any part isn't as it has to be, or where its time is over. */
export function readBuild(raw: unknown, nowSeconds: number): BuildInvitation | null {
  if (!isBag(raw) || !only(raw, ["v", "page", "relays", "seat", "place", "world", "until", "of"]) || raw.v !== 1) return null;
  const { page, relays, seat, place, world, until, of } = raw;
  if (typeof page !== "string" || !HEX64.test(page) || typeof seat !== "string" || !HEX32.test(seat)) return null;
  if (!Array.isArray(relays) || relays.length < 1 || relays.length > BUILD_LIMITS.relays || !relays.every((r): r is string => typeof r === "string" && r.startsWith("wss://") && !!cleanMessageRelay(r))) return null;
  if (!isBag(place) || !only(place, ["x", "z"]) || !Number.isFinite(place.x) || !Number.isFinite(place.z)) return null;
  if (typeof world !== "string" || world.length > BUILD_LIMITS.worldChars || /[\p{Cc}\u2028\u2029]/u.test(world)) return null;
  if (typeof until !== "number" || !Number.isSafeInteger(until) || until <= nowSeconds || until > nowSeconds + BUILD_LIMITS.aheadSec) return null;
  if (of !== undefined && (typeof of !== "string" || !COMMENT_ID.test(of))) return null;
  const build: BuildInvitation = { v: 1, page, relays: [...relays], seat, place: { x: place.x as number, z: place.z as number }, world, until, ...(of !== undefined ? { of } : {}) };
  return JSON.stringify(build).length <= BUILD_LIMITS.chars ? build : null;
}

/** A helper's word on a comment. `unknown verb` is a helper from before comments. Null for any other answer. */
export function readCommentStep(content: unknown): { comment: string; step: CommentStep; again?: true; /** Where an invitation came along: whether it took. */ build?: boolean; /** The chat it started, by the computer's own id. */ session?: string; /** Only with `limited`. */ why?: LimitedWhy } | { old: true } | null {
  if (!isBag(content)) return null;
  if (content.ok === false && typeof content.why === "string" && content.why.startsWith("unknown verb")) return { old: true };
  if (typeof content.comment !== "string" || !COMMENT_ID.test(content.comment)) return null;
  const step = HELPER_STEPS.find((s) => s === content.step);
  const why = step === "limited" ? LIMITED_WHY.find((w) => w === content.why) : undefined;
  return step ? { comment: content.comment, step, ...(why ? { why } : {}), ...(content.again === true ? { again: true as const } : {}), ...(typeof content.build === "boolean" ? { build: content.build } : {}), ...(typeof content.session === "string" && UUID.test(content.session) ? { session: content.session } : {}) } : null;
}

export interface AgentMessage {
  id: string;
  kind: number;
  pubkey: string;
  created_at: number;
  tags: string[][];
  content: string;
}

/** A command to one of the person's computers, written and never signed. Only the two this file has a use for. */
function writeCommand(o: { from: string; to: string; verb: "list" | "comment"; content: string; nonce: string; tags?: string[][]; nowSeconds: number }): AgentMessage | null {
  if (!HEX64.test(o.from) || !HEX64.test(o.to) || o.from === o.to || !HEX32.test(o.nonce)) return null;
  const tags = [["p", o.to], ["v", "1"], ["verb", o.verb], ["nonce", o.nonce], ...(o.tags ?? [])];
  const written = { kind: AGENTS_KIND, pubkey: o.from, created_at: Math.floor(o.nowSeconds), tags, content: o.content };
  return { ...written, id: computeEventId(written) };
}

export const listCommand = (o: { from: string; to: string; nonce: string; nowSeconds: number }): AgentMessage | null => writeCommand({ ...o, verb: "list", content: "{}" });

/** A world's comment, read whole: only one that says it is from the very site the browser named, and that fits. */
export function commentFrom(site: string, raw: unknown): SpatialComment | null {
  const comment = readSpatialComment(raw);
  return comment && comment.site === site && bytes(JSON.stringify(comment)) <= AGENTS_LIMITS.commentBytes ? comment : null;
}

/** How many points a drawing had before the kit thinned it, where it says so. */
const pointsOf = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v > 0 && v <= 12 * 384 ? v : null);

/**
 * The comment as its session's computer takes it. `site` is what the browser said, and `by` is who sealed it: neither
 * is ever the page's word. Null where any part isn't as it has to be: nothing is dropped or cut without a word.
 */
export function commentCommand(o: { from: string; to: string; /** A session's id, or the kind of a new chat. */ session: string | { start: StartKind }; site: string; comment: SpatialComment; points?: unknown; /** Read by `readBuild`. */ build?: BuildInvitation; nonce: string; nowSeconds: number }): AgentMessage | null {
  if ((typeof o.session === "string" && !UUID.test(o.session)) || o.comment.site !== o.site) return null;
  const points = o.points === undefined ? null : pointsOf(o.points);
  if (o.points !== undefined && points === null) return null;
  const content = JSON.stringify({ ...(typeof o.session === "string" ? { session: o.session } : { session: "new", kind: o.session.start }), comment: o.comment, ...(points !== null ? { points } : {}), ...(o.build ? { build: o.build } : {}) });
  if (bytes(content) > AGENTS_LIMITS.contentBytes) return null;
  return writeCommand({ from: o.from, to: o.to, verb: "comment", content, nonce: o.nonce, tags: [["site", o.site], ["by", "bitlogin"]], nowSeconds: o.nowSeconds });
}

/**
 * Sealed by the person and put in an envelope by a key used once: outside it says whom it is for, that it is agents'
 * traffic, and when it ends. Null where it is larger than relays take.
 */
export function sealCommand(key: MessageKey, once: MessageKey, message: AgentMessage, o: { nowSeconds: number; untilSeconds: number; back: number; words: boolean }): NostrEvent | null {
  const to = message.tags[0]![1]!;
  const now = Math.floor(o.nowSeconds);
  // A seal has no tags, so nothing on it says who it is for.
  const seal = key.signEvent({ kind: SEAL_KIND, created_at: now, tags: [], content: key.nip44Encrypt(to, JSON.stringify(message)) });
  const wrap = once.signEvent({
    kind: AGENTS_WRAP_KIND,
    created_at: now - Math.min(Math.max(0, Math.floor(o.back)), AGENTS_LIMITS.backdateSec),
    tags: [["p", to], ["expiration", String(Math.floor(o.untilSeconds))], ["L", AGENTS_LABEL], ["l", o.words ? "message" : "status", AGENTS_LABEL]],
    content: once.nip44Encrypt(to, JSON.stringify(seal))
  });
  return bytes(JSON.stringify(wrap)) <= AGENTS_LIMITS.wrapBytes ? wrap : null;
}

export interface AgentAnswer {
  id: string;
  from: string;
  verb: "state" | "result";
  content: Bag;
  /** The command it answers, by its id. */
  answers: string;
  at: number;
}

/** Whether an envelope is worth opening: agents' traffic, for this person. Any other private message stays shut. */
export const isAgentsWrap = (wrap: NostrEvent, me: string): boolean =>
  wrap.kind === AGENTS_WRAP_KIND && wrap.content.length <= AGENTS_LIMITS.answerChars && wrap.tags.some((t) => t[0] === "p" && t[1] === me) && wrap.tags.some((t) => t[0] === "L" && t[1] === AGENTS_LABEL);

/** Open what one of the person's own computers answered. Null for anything else: another writer, kind, reader or verb. */
export function openAnswer(key: MessageKey, computers: readonly string[], wrap: unknown): AgentAnswer | null {
  const me = key.getPublicKey();
  if (!verifyNostrEvent(wrap) || !isAgentsWrap(wrap, me)) return null;
  try {
    const seal: unknown = JSON.parse(key.nip44Decrypt(wrap.pubkey, wrap.content));
    if (!verifyNostrEvent(seal) || seal.kind !== SEAL_KIND || seal.tags.length !== 0 || !computers.includes(seal.pubkey)) return null;
    const m: unknown = JSON.parse(key.nip44Decrypt(seal.pubkey, seal.content));
    if (!isBag(m) || m.kind !== AGENTS_KIND || m.pubkey !== seal.pubkey || typeof m.content !== "string" || !when(m.created_at) || !Array.isArray(m.tags)) return null;
    if (!m.tags.every((t): t is string[] => Array.isArray(t) && t.every((x) => typeof x === "string"))) return null;
    const tags = m.tags as string[][];
    const tag = (name: string): string => tags.find((t) => t[0] === name)?.[1] ?? "";
    const id = computeEventId({ kind: AGENTS_KIND, pubkey: seal.pubkey, created_at: m.created_at as number, tags, content: m.content });
    const verb = tag("verb");
    if (id !== m.id || !tags.some((t) => t[0] === "p" && t[1] === me) || (verb !== "state" && verb !== "result")) return null;
    const content: unknown = JSON.parse(m.content);
    return isBag(content) ? { id, from: seal.pubkey, verb, content, answers: tag("e"), at: m.created_at as number } : null;
  } catch {
    return null;
  }
}

/** What a world is told: names and handles, and whether each takes words. Nothing else a computer said. */
export interface SessionsForWorld {
  asOf: number;
  count: number;
  computers: { name: string; /** When it last answered, in seconds; 0 where it never has. */ heard: number; /** New chats it can start, each sent to like a session. */ starts?: { id: string; kind: StartKind; /** Only once the person has allowed that too: ask first, from the press that starts one. */ ask?: true }[]; sessions: { id: string; name: string; kind: "claude" | "codex"; state: AgentSession["state"]; lastUsed: number; /** Only for a world that may let agents build; absent where it isn't known. */ builds?: "yes" | "no"; /** The world it was started to build in, only where that is on the very site that asks. */ buildsIn?: CommentedWorld }[] }[];
}

/** What a new chat's handle is made from: never a session's id, which is a UUID. */
export const startName = (kind: StartKind): string => `new:${kind}`;

/** What BitPortal keeps as the name of a computer added without one (its src/shared/agent-hosts.ts): nobody chose it. */
const UNNAMED = "A computer";

/** The newest-used first, each by its handle. A computer that is off stays, with what it last said. */
export function forWorld(computers: readonly Computer[], states: ReadonlyMap<string, ComputerState>, handle: (computer: string, session: string) => string, nowSeconds: number, /** The site that asks, where it may let agents build. */ builder = "", /** Whether it may start new chats, and whether the person has allowed it. */ starting: "" | "ask" | "allowed" = ""): SessionsForWorld {
  const out = computers.map((c) => {
    const state = states.get(c.pubkey);
    const sessions = (state?.sessions ?? []).map(({ id, builds, buildsIn, ...rest }) => ({ id: handle(c.pubkey, id), ...rest, ...(builder && builds ? { builds } : {}), ...(builder && buildsIn?.site === builder ? { buildsIn } : {}) })).sort((a, b) => b.lastUsed - a.lastUsed);
    const starts = starting ? (state?.starts ?? []).map((kind) => ({ id: handle(c.pubkey, startName(kind)), kind, ...(starting === "ask" ? { ask: true as const } : {}) })) : [];
    return { name: (c.name === UNNAMED ? "" : c.name) || state?.name || c.name || "Computer", heard: Math.min(state?.at ?? 0, Math.floor(nowSeconds)), ...(starts.length ? { starts } : {}), sessions };
  });
  return { asOf: Math.floor(nowSeconds), count: out.reduce((n, c) => n + c.sessions.length, 0), computers: out };
}
