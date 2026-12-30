import type { NostrSigner } from "@bitlogin/core/account";
import { cardTime, proposalTags, readBacklog, readersOf, type BringRequest, type BringStatus, type BringStop, type Proposal } from "../embedded/backlog.js";
import { sealProposal } from "./backlog.js";
import { sendToImport } from "./backlogImport.js";

/** Left free at BitRelay for what BitLogin keeps for the account itself, as for worlds' saves. */
export const LEFT_FREE = 1_000_000;

export interface BringPreview {
  /** Each card's address, in order. */
  ids: string[];
  /** What the cards take at BitRelay, to the byte. */
  bytes: number;
  /** What BitRelay has free for them, and how many it still takes today. Null: it didn't say. */
  room: { bytes: number; today: number } | null;
}
export interface BringBatch {
  statuses: BringStatus[];
  stopped?: BringStop;
}

function read(signer: NostrSigner, input: unknown): BringRequest {
  const req = readBacklog(input);
  if (req?.op !== "bring" || req.owner !== signer.getPublicKey()) throw new Error("Invalid backlog.");
  return req;
}

/**
 * A card's address. The page can't pick one, so it can't aim at a card that exists. The same item of the same run has
 * the same address and the same time on every try, so a second try makes no second card, and whatever was written there
 * since is newer and stays.
 */
const cardId = (signer: NostrSigner, req: BringRequest, item: Proposal): string =>
  signer.secretName("bitlogin/backlog-card/v1", JSON.stringify([req.run, req.at, item])).slice(0, 12);

const utf8 = new TextEncoder();
/** NIP-44's length for so many bytes, in base64. */
const sealedLength = (n: number): number => {
  const step = n <= 256 ? 32 : 2 ** Math.floor(Math.log2(n - 1) + 1) / 8;
  const padded = n <= 32 ? 32 : step * (Math.floor((n - 1) / step) + 1);
  return 4 * Math.ceil((1 + 32 + 2 + padded + 32) / 3);
};
/** How long the signed card is, before it is sealed: every length in it is known. */
export function cardBytes(owner: string, readers: string[], item: Proposal, at: number): number {
  const keys = Object.fromEntries(readers.map((r) => [r, "x".repeat(sealedLength(64))]));
  const content = JSON.stringify({ v: 1, keys, body: "" });
  const event = { kind: 30442, created_at: at, tags: proposalTags("0".repeat(12), readers), content, pubkey: owner, id: "0".repeat(64), sig: "0".repeat(128) };
  return JSON.stringify(event).length + sealedLength(utf8.encode(JSON.stringify(item)).length);
}

function roomIn(usage: unknown): BringPreview["room"] {
  const u = (usage && typeof usage === "object" ? usage : {}) as { live?: Record<string, unknown>; daily?: Record<string, unknown> };
  const [used, most, brought, limit] = [u.live?.bytes, u.live?.limitBytes, u.daily?.imports, u.daily?.importLimit];
  if (![used, most, brought, limit].every((n) => typeof n === "number" && Number.isFinite(n))) return null;
  return { bytes: Math.max(0, (most as number) - (used as number) - LEFT_FREE), today: Math.max(0, (limit as number) - (brought as number)) };
}

/** Before the press: nothing is signed but BitRelay's own question of who asks. */
export async function previewBacklogBring(signer: NostrSigner, input: BringRequest, usage: () => Promise<unknown>): Promise<BringPreview> {
  const req = read(signer, input);
  const ids = req.items.map((item) => cardId(signer, req, item));
  if (new Set(ids).size !== ids.length) throw new Error("Two cards with one address.");
  const readers = readersOf(req.roster);
  const bytes = req.items.reduce((sum, item) => sum + cardBytes(req.owner, readers, item, req.at), 0);
  return { ids, bytes, room: roomIn(await usage().catch(() => null)) };
}

/** BitRelay's words, as docs/api.md and its refusals.ts fix them. Null: nobody can say what became of it. */
function statusOf(raw: unknown): { status: BringStatus; stopped?: BringStop } | null {
  const { status, message } = (raw && typeof raw === "object" ? raw : {}) as { status?: unknown; message?: unknown };
  if (status === "stored") return { status: "stored" };
  if (status === "duplicate" || status === "superseded") return { status: "there" };
  if (status !== "rejected" && status !== "not-tried") return null;
  const why = typeof message === "string" ? message : "";
  if (status === "rejected" && why.startsWith("blocked: deleted by its author")) return { status: "removed" };
  if (why.startsWith("error:")) return null;
  // Only the person's own room is theirs to make bigger: the relay itself can be full too, for today or longer.
  const stopped = /^restricted: your .*\bfull\b/u.test(why) ? "room" : /^(?:rate-limited|restricted):.*\b(?:today|daily)\b/u.test(why) ? "today" : "refused";
  return { status, stopped };
}

/** At most twenty cards: sealed, signed and sent. It throws where nobody knows what became of them; the same call again is safe. */
export async function postBacklogBring(signer: NostrSigner, input: BringRequest): Promise<BringBatch> {
  const req = read(signer, input);
  if (req.items.length > 20) throw new Error("Batch too large.");
  const readers = readersOf(req.roster);
  const events = req.items.map((item) => {
    const id = cardId(signer, req, item);
    return sealProposal(signer, readers, item, id, cardTime(req.at, id));
  });
  const response = await sendToImport(signer, events);
  // Refused before anything was read: nothing was written.
  if ([400, 401, 403, 413].includes(response.status)) return { statuses: events.map(() => "not-tried"), stopped: "refused" };
  if (response.status !== 200 || response.redirected) throw new Error("Unconfirmed.");
  const raw = (await response.json())?.results;
  if (!Array.isArray(raw) || raw.length !== events.length || raw.some((r, i) => r?.id !== events[i]!.id)) throw new Error("Unconfirmed.");
  const said = raw.map(statusOf);
  if (said.some((s) => s === null)) throw new Error("Unconfirmed.");
  const stopped = said.find((s) => s!.stopped)?.stopped;
  return { statuses: said.map((s) => s!.status), ...(stopped ? { stopped } : {}) };
}
