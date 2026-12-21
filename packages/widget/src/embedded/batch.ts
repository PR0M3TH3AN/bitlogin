/**
 * Saving many files at one press (docs/files.md F6d; the owner, 2026-12-21: "to save a world and publish a door i have to
 * approve like 23 bitlogin signs. This is not good. It needs to be one approval and signing and pushing every blob").
 *
 * A world hands BitLogin every file of one save at once. BitLogin's own page shows one summary ("N files, X MB, to these
 * servers, then one post"), takes one press, saves them all with a progress bar, and answers with each file's hash and
 * link in the order given. Nothing stands after it: no grant to save more, and the one post it may cover must come
 * within BATCH_POST_MS of the yes. A file the Drive already holds, public, is answered without uploading it again.
 *
 * Public files only: a world is told where each is, and is never told the server, hash or key of a private file
 * (docs/files.md). A world saving a private file asks for it alone, with `file-save`.
 */
import { cleanFileName } from "../drive/tree.js";
import { FILE_LIMIT_BYTES } from "./policy.js";

export const BATCH_MOST_FILES = 200;
export const BATCH_MOST_BYTES = 200 * 1024 * 1024;
/** The one note a batch may cover is signed with no question only this long after the yes. */
export const BATCH_POST_MS = 10 * 60_000;

export interface BatchFile {
  name: string;
  type: string;
  bytes: Uint8Array;
}
export interface BatchSaved {
  /** Of the bytes the server holds, which are the bytes given. */
  sha256: string;
  url: string;
  size: number;
  /** The Drive held it already: nothing was uploaded. */
  already?: true;
}
export const BATCH_REASONS = ["server-refused", "payment-needed", "full", "too-big", "no-server", "window-closed"] as const;
export type BatchReason = (typeof BATCH_REASONS)[number];
export interface BatchResult {
  files: BatchSaved[];
  partial?: true;
  reason?: BatchReason;
}

const HEX64 = /^[0-9a-f]{64}$/u;
const TYPE = /^[\x21-\x7e]{3,120}$/u;

/** What the summary is called, as the world named it: plain text, one line, 120 characters at most. */
export function cleanBatchTitle(input: unknown): string {
  if (typeof input !== "string") return "";
  const one = input.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/gu, " ").replace(/\s+/gu, " ").trim();
  return one.slice(0, 120);
}

/** Every file read whole, or the batch is not one. */
export function readBatchFiles(input: unknown): BatchFile[] | null {
  if (!Array.isArray(input) || input.length === 0 || input.length > BATCH_MOST_FILES) return null;
  const out: BatchFile[] = [];
  let total = 0;
  for (const raw of input) {
    if (!raw || typeof raw !== "object") return null;
    const f = raw as { name?: unknown; type?: unknown; bytes?: unknown; private?: unknown };
    const name = cleanFileName(f.name);
    const bytes = f.bytes instanceof Uint8Array ? f.bytes : f.bytes instanceof ArrayBuffer ? new Uint8Array(f.bytes) : null;
    // A private file is never in a batch: said plainly, never taken as public.
    if (!name || !bytes || bytes.length === 0 || bytes.length > FILE_LIMIT_BYTES || (f.private !== undefined && f.private !== false)) return null;
    total += bytes.length;
    if (total > BATCH_MOST_BYTES) return null;
    out.push({ name, type: typeof f.type === "string" && TYPE.test(f.type) && f.type.includes("/") ? f.type.toLowerCase() : "application/octet-stream", bytes });
  }
  return out;
}

function readSaved(input: unknown, asked: BatchFile): BatchSaved | null {
  if (!input || typeof input !== "object") return null;
  const s = input as Record<string, unknown>;
  let url = "";
  try {
    const u = new URL(String(s.url));
    url = typeof s.url === "string" && s.url.length <= 400 && (u.protocol === "https:" || u.protocol === "http:") ? u.href : "";
  } catch {
    url = "";
  }
  if (typeof s.sha256 !== "string" || !HEX64.test(s.sha256) || !url || !url.endsWith(s.sha256)) return null;
  // Stored as given: its size is the size asked.
  if (s.size !== asked.bytes.length) return null;
  return { sha256: s.sha256, url, size: s.size, ...(s.already === true ? { already: true as const } : {}) };
}

/**
 * The page's answer, held to what was asked: in the same order, one entry per file saved, each the privacy asked.
 * A whole answer has every file; a partial one fewer, and says why.
 */
export function readBatchResult(input: unknown, asked: readonly BatchFile[]): BatchResult | null {
  if (!input || typeof input !== "object") return null;
  const r = input as { files?: unknown; partial?: unknown; reason?: unknown };
  if (!Array.isArray(r.files) || r.files.length > asked.length) return null;
  const files: BatchSaved[] = [];
  for (let i = 0; i < r.files.length; i++) {
    const saved = readSaved(r.files[i], asked[i]!);
    if (!saved) return null;
    files.push(saved);
  }
  if (files.length === asked.length) return r.partial === undefined && r.reason === undefined ? { files } : null;
  const reason = (BATCH_REASONS as readonly unknown[]).includes(r.reason) ? (r.reason as BatchReason) : null;
  return r.partial === true && reason ? { files, partial: true, reason } : null;
}

/**
 * The one note a whole batch's yes covers: signed with no question once, within BATCH_POST_MS, and only for the account
 * and the site that asked. Another account signed in here since has given none. A lock or a sign-out ends it (`clear`).
 */
export function createBatchPost() {
  let yes: { pubkey: string; site: string; until: number } | null = null;
  return {
    allow(pubkey: string, site: string, now: number): void {
      yes = { pubkey, site, until: now + BATCH_POST_MS };
    },
    clear(): void {
      yes = null;
    },
    /** For the next note, whatever became of it: asked once, it is spent. */
    use(pubkey: string | null, site: string, now: number): boolean {
      const had = yes;
      yes = null;
      return !!had && had.pubkey === pubkey && had.site === site && now < had.until;
    }
  };
}
