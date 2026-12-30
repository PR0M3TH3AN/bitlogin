/** D348. Only a complete roster, new proposals or a private file can be reviewed. */
import { isNostrPublicKey } from "@bitlogin/core/crypto";
import { verifyNostrEvent, type NostrEvent } from "@bitlogin/core/nostr";

export interface Proposal {
  title: string;
  area?: string;
  priority?: number;
  body?: string;
  checks?: string[];
}
type Template = Pick<NostrEvent, "kind" | "created_at" | "tags" | "content">;
export type ImportRequest = { op: "import"; owner: string; roster: NostrEvent; events: NostrEvent[] };
export const IMPORT_STATUSES = ["stored", "duplicate", "superseded", "rejected", "not-tried", "unknown"] as const;
export type ImportResult = { id: string; status: (typeof IMPORT_STATUSES)[number] };
/** The whole backlog in one review (docs/agents-backlog.md, "The whole backlog at once"). */
export type BringRequest = { op: "bring"; owner: string; roster: NostrEvent; run: string; at: number; items: Proposal[] };
export const BRING_STATUSES = ["stored", "there", "removed", "rejected", "not-tried", "unknown"] as const;
export type BringStatus = (typeof BRING_STATUSES)[number];
export const BRING_STOPS = ["room", "today", "unsure", "closed", "refused", "roster"] as const;
export type BringStop = (typeof BRING_STOPS)[number];
export type BringResult = { results: { id: string; status: BringStatus }[]; stopped?: BringStop };
/** Of `bring` alone: `propose` and `import` stay at a hundred. */
export const BRING_MOST = 2000;
export const BRING_BYTES = 6_000_000;
/** How long a run's own time may lie back, so that what stopped can be gone on with. */
export const BRING_DAYS = 7;
/**
 * The cards are dated over the minute up to `at`, each by its address: relays give at most some hundred records at once,
 * and a reader asks on by time, so 2,000 of one second could never all be read.
 */
export const BRING_SPREAD = 60;
export const cardTime = (at: number, id: string): number => at - (parseInt(id.slice(0, 8), 16) % BRING_SPREAD);
/** Whether `bring` is asked before its roster is a minute old: the one thing the page is told without a question. */
export const rosterTooNew = (v: unknown): boolean => {
  const { op, at, roster } = (record(v) ? v : {}) as { op?: unknown; at?: unknown; roster?: { created_at?: unknown } };
  return op === "bring" && typeof at === "number" && typeof roster?.created_at === "number" && at <= Date.now() / 1000 && at - roster.created_at < BRING_SPREAD;
};
export type BacklogRequest =
  | ImportRequest
  | BringRequest
  | { op: "roster"; owner: string; event: Template }
  | { op: "propose"; owner: string; roster: NostrEvent; items: Proposal[] }
  | { op: "export"; owner: string; name: "backlog.json" | "BACKLOG.md"; bytes: Uint8Array };
export type BacklogResult =
  { results: ImportResult[] } | BringResult | { events: NostrEvent[] } | { saved: { name: string; size: number; private: true } };
export const BACKLOG_LABEL = "bitblocks.backlog";
const bitRelay = "wss://relay.bitblocks.network";
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const only = (r: Record<string, unknown>, keys: string[]) => Object.keys(r).every((k) => keys.includes(k));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const line = (s: unknown, max: number): s is string =>
  typeof s === "string" && s.length > 0 && s.length <= max && s === s.trim().replace(/\s+/gu, " ") && !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(s);
const list = (v: unknown, max: number) => Array.isArray(v) && v.length <= max && v.length === Object.keys(v).length;

/** BitRelay permits the production BitLogin addresses. Loopback is for the isolated test harness. */
export const importOrigin = (origin: string) =>
  origin === "https://bitlogin.network" || origin === "https://login.bitportal.network" || /^http:\/\/localhost:\d+$/u.test(origin);

export function backlogSite(site: string): boolean {
  return ["https://bitportal.network", "https://www.bitportal.network", "https://portal.bitblocks.network"].includes(site);
}

function validRoster(e: unknown, owner: string): e is Template {
  if (
    !record(e) ||
    e.kind !== 30441 ||
    e.content !== "" ||
    !Number.isSafeInteger(e.created_at) ||
    !Array.isArray(e.tags) ||
    !list(e.tags, 79)
  )
    return false;
  const tags = e.tags;
  for (const t of tags) {
    if (!Array.isArray(t) || !list(t, 4) || !t.length) return false;
    for (const v of t) if (typeof v !== "string" || v.length > 300) return false;
  }
  if (
    !same(tags.slice(0, 3), [
      ["d", BACKLOG_LABEL + ".roster"],
      ["L", BACKLOG_LABEL],
      ["l", "roster", BACKLOG_LABEL]
    ])
  )
    return false;
  const readers = new Set([owner]);
  let i = 3,
    runners = 0;
  while (tags[i]?.[0] === "p") {
    const t = tags[i++];
    if (!isNostrPublicKey(t[1]) || readers.has(t[1])) return false;
    if (t[2] === "runner" && t.length === 3 && readers.size === runners + 1) runners++;
    else if (t[2] !== "agent" || t.length !== 4 || !line(t[3], 40)) return false;
    readers.add(t[1]);
  }
  if (!runners || readers.size > 64) return false;
  const relays = new Set<string>();
  while (tags[i]?.[0] === "relay") {
    const t = tags[i++];
    try {
      const u = new URL(t[1]);
      if (
        t.length !== 2 ||
        u.protocol !== "wss:" ||
        u.username ||
        u.password ||
        /[?#]/u.test(t[1]) ||
        u.href.replace(/\/$/u, "") !== t[1] ||
        relays.has(t[1])
      )
        return false;
      relays.add(t[1]);
    } catch {
      return false;
    }
  }
  if (!relays.size || relays.size > 9 || !same(tags[i++], ["decider", relays.has(bitRelay) ? bitRelay : [...relays][0]])) return false;
  for (const [name, min, max] of [
    ["lease", 5, 240],
    ["settle", 1, 120],
    ["claims", 1, 5]
  ] as const) {
    const t = tags[i++];
    if (!t || t.length !== 2 || t[0] !== name || !/^[1-9]\d{0,2}$/u.test(t[1]) || +t[1] < min || +t[1] > max) return false;
  }
  return i === tags.length;
}

const decidedByBitRelay = (roster: Template) => roster.tags.some((t) => t[0] === "decider" && t[1] === bitRelay);

function validItem(v: unknown): v is Proposal {
  if (!record(v) || !only(v, ["title", "area", "priority", "body", "checks"]) || !line(v.title, 160)) return false;
  if (v.area !== undefined && (!line(v.area, 40) || !/^[A-Za-z0-9][\w .+-]*$/u.test(v.area))) return false;
  if (v.priority !== undefined && ![0, 1, 2, 3].some((n) => n === v.priority)) return false;
  if (
    v.body !== undefined &&
    (typeof v.body !== "string" || v.body.length > 4000 || /[\p{Cc}\p{Cf}\p{Cs}]/u.test(v.body.replace(/[\n\r\t]/gu, "")))
  )
    return false;
  if (v.checks !== undefined) {
    if (!Array.isArray(v.checks) || !list(v.checks, 12)) return false;
    for (const c of v.checks) if (!line(c, 300)) return false;
  }
  return true;
}

/** Its known fields, in one order: the same card is the same text, however the page wrote it. */
export const plainItem = (item: Proposal): Proposal => ({
  title: item.title,
  ...(item.area !== undefined ? { area: item.area } : {}),
  ...(item.priority !== undefined ? { priority: item.priority } : {}),
  ...(item.body !== undefined ? { body: item.body } : {}),
  ...(item.checks !== undefined ? { checks: item.checks } : {})
});

/** Null where one can't be read, or a title stands twice within an area. */
function readItems(v: unknown, most: number): Proposal[] | null {
  if (!Array.isArray(v) || !list(v, most) || !v.length) return null;
  const seen = new Set<string>();
  for (const item of v) {
    if (!validItem(item)) return null;
    const key = (item.area ?? "general") + "\n" + item.title.toLowerCase();
    if (seen.has(key)) return null;
    seen.add(key);
  }
  return v;
}

export function readBacklog(v: unknown): BacklogRequest | null {
  if (!record(v) || !isNostrPublicKey(v.owner)) return null;
  const owner = v.owner;
  if (
    v.op === "export" &&
    only(v, ["op", "owner", "name", "bytes"]) &&
    (v.name === "backlog.json" || v.name === "BACKLOG.md") &&
    v.bytes instanceof Uint8Array &&
    v.bytes.buffer instanceof ArrayBuffer &&
    v.bytes.length &&
    v.bytes.length <= 25 * 1024 * 1024
  )
    return { op: v.op, owner, name: v.name, bytes: v.bytes };
  if (
    v.op === "roster" &&
    only(v, ["op", "owner", "event"]) &&
    validRoster(v.event, owner) &&
    only(v.event, ["kind", "created_at", "tags", "content"])
  )
    return { op: v.op, owner, event: v.event };
  if (
    (v.op !== "propose" && v.op !== "import" && v.op !== "bring") ||
    !validRoster(v.roster, owner) ||
    !only(v.roster, ["kind", "created_at", "tags", "content", "sig", "id", "pubkey"]) ||
    !verifyNostrEvent(v.roster) ||
    v.roster.pubkey !== owner ||
    v.roster.created_at > Date.now() / 1000 + 60
  )
    return null;
  if (v.op === "import") {
    if (
      !only(v, ["op", "owner", "roster", "events"]) ||
      !Array.isArray(v.events) ||
      !list(v.events, 100) ||
      !v.events.length ||
      !decidedByBitRelay(v.roster)
    )
      return null;
    const ids = new Set<string>();
    for (const e of v.events) {
      if (
        !record(e) ||
        !only(e, ["kind", "created_at", "tags", "content", "sig", "id", "pubkey"]) ||
        typeof e.content !== "string" ||
        e.content.length > 100_000 ||
        !Array.isArray(e.tags) ||
        e.tags.length > 67 ||
        !verifyNostrEvent(e) ||
        e.pubkey !== owner ||
        e.created_at < v.roster.created_at ||
        e.created_at > Date.now() / 1000 + 60 ||
        !checkedProposal(v.roster, e, ids)
      )
        return null;
    }
    return { op: v.op, owner, roster: v.roster, events: v.events };
  }
  if (v.op === "bring") {
    const { run, at } = v;
    const now = Math.floor(Date.now() / 1000);
    if (
      !only(v, ["op", "owner", "roster", "run", "at", "items"]) ||
      typeof run !== "string" ||
      !/^[0-9a-f]{32}$/u.test(run) ||
      typeof at !== "number" ||
      !Number.isSafeInteger(at) ||
      at - v.roster.created_at < BRING_SPREAD ||
      at > now ||
      at < now - BRING_DAYS * 86_400 ||
      !decidedByBitRelay(v.roster)
    )
      return null;
    const items = readItems(v.items, BRING_MOST);
    if (!items || new TextEncoder().encode(JSON.stringify(items)).length > BRING_BYTES) return null;
    return { op: v.op, owner, roster: v.roster, run, at, items: items.map(plainItem) };
  }
  if (!only(v, ["op", "owner", "roster", "items"])) return null;
  const items = readItems(v.items, 100);
  return items && { op: v.op, owner, roster: v.roster, items };
}

export const readersOf = (roster: NostrEvent) => [roster.pubkey, ...roster.tags.filter((t) => t[0] === "p").map((t) => t[1]!)];
export const proposalTags = (id: string, readers: string[]) => [
  ["d", id],
  ["L", BACKLOG_LABEL],
  ...readers.map((key) => ["p", key]),
  ["l", "item", BACKLOG_LABEL]
];

function checkedProposal(roster: NostrEvent, e: NostrEvent, ids: Set<string>) {
  const id = e.tags[0]?.[1];
  const readers = readersOf(roster);
  if (e.kind !== 30442 || !id || !/^[0-9a-f]{12}$/u.test(id) || ids.has(id) || !same(e.tags, proposalTags(id, readers))) return false;
  ids.add(id);
  try {
    const c = JSON.parse(e.content);
    return (
      c.v === 1 &&
      typeof c.body === "string" &&
      !!c.body &&
      record(c.keys) &&
      same(Object.keys(c.keys), readers) &&
      readers.every((k) => typeof c.keys[k] === "string" && c.keys[k]) &&
      JSON.stringify({ v: 1, keys: c.keys, body: c.body }) === e.content
    );
  } catch {
    return false;
  }
}

/** Discard server messages and never infer success from HTTP status alone. */
export function importResults(events: NostrEvent[], raw: unknown, fromRelay = false): ImportResult[] | null {
  if (!Array.isArray(raw) || raw.length !== events.length) return null;
  const results: ImportResult[] = [];
  for (const [i, e] of events.entries()) {
    const r = raw[i];
    if (!r || r.id !== e.id || !IMPORT_STATUSES.includes(r.status) || (fromRelay && r.status === "unknown")) return null;
    results.push({ id: e.id, status: r.status });
  }
  return results;
}

/** A card's address, as `bring` and `propose` make them. */
export const isCardId = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{12}$/u.test(v);

/** One result for each item, in order, each with an address of its own. */
export function bringResult(count: number, value: unknown): BringResult | null {
  if (!record(value) || !only(value, ["results", "stopped"]) || !Array.isArray(value.results) || value.results.length !== count) return null;
  const { stopped } = value;
  if (stopped !== undefined && !BRING_STOPS.some((s) => s === stopped)) return null;
  const ids = new Set<string>();
  const results: BringResult["results"] = [];
  for (const r of value.results) {
    if (!record(r) || !only(r, ["id", "status"]) || !isCardId(r.id) || ids.has(r.id) || !BRING_STATUSES.some((s) => s === r.status)) return null;
    ids.add(r.id);
    results.push({ id: r.id, status: r.status as BringStatus });
  }
  return { results, ...(stopped !== undefined ? { stopped: stopped as BringStop } : {}) };
}

/** Exact tags and author. The approved plaintext is sealed inside the account worker. */
export function checkedBacklogResult(req: BacklogRequest, value: unknown): BacklogResult | null {
  if (!record(value)) return null;
  if (req.op === "import") {
    const results = only(value, ["results"]) && importResults(req.events, value.results);
    return results ? { results } : null;
  }
  if (req.op === "bring") return bringResult(req.items.length, value);
  if (req.op === "export") {
    const s = value.saved;
    return only(value, ["saved"]) &&
      record(s) &&
      only(s, ["name", "size", "private"]) &&
      s.private === true &&
      s.size === req.bytes.length &&
      line(s.name, 120)
      ? { saved: { name: s.name, size: req.bytes.length, private: true } }
      : null;
  }
  const events = value.events;
  if (!only(value, ["events"]) || !Array.isArray(events) || events.length !== (req.op === "roster" ? 1 : req.items.length)) return null;
  const ids = new Set<string>();
  for (const e of events) {
    if (!verifyNostrEvent(e) || e.pubkey !== req.owner || Math.abs(e.created_at - Date.now() / 1000) > 600) return null;
    if (req.op === "roster") {
      if (e.kind !== 30441 || e.content !== "" || !same(e.tags, req.event.tags)) return null;
    } else if (!checkedProposal(req.roster, e, ids)) return null;
  }
  return { events };
}
