/**
 * A receipt's short proof (BitUnlock's PLATFORM_SELLING_SHAPES section 6b, settled 2026-12-03; its
 * `test-vectors/proof-v1.json`). A room is never handed a receipt: the second form says too much for people standing
 * near. With each receipt the service signs a proof that says only "this key has this thing until then", bound to the
 * thing and the holder, carrying the receipt's mark on the cancelled list. The holder's own kit checks the receipt;
 * everyone else checks only the proof.
 *
 * The proof is a BIP-340 Schnorr signature by the service's key over SHA-256 of five UTF-8 lines joined by "\n", with
 * no newline at the end: `bitunlock:proof:v1`, the thing's coordinate, the holder's key, the end (decimal Unix seconds,
 * or `never`), the mark (32 hex). It travels as one word, `<end>.<mark>.<signature>`, lowercase hex, 167 to 172
 * characters. Read only in that form: nothing is normalised.
 *
 * No key and no network: this checks what it is given.
 */
import { hexToBytes, verify } from "@bitlogin/core/crypto";
import type { Receipt, UnlockService } from "./listing.js";

export const PROOF_V1 = "bitunlock:proof:v1";
const WORD = /^(never|[1-9][0-9]{0,15})\.([0-9a-f]{32})\.([0-9a-f]{128})$/u;
const HEX64 = /^[0-9a-f]{64}$/u;

/** A proof's word as it may be carried or kept, or "": its shape only. Whether it is a receipt's own is `proofFits`. */
export const proofWord = (word: unknown): string => (typeof word === "string" && WORD.test(word) ? word : "");

const sha256 = async (text: string): Promise<Uint8Array> => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

/** A receipt's mark on the cancelled list: the first 16 bytes of SHA-256 of `bitunlock:cancelled:v1:` and its fulfillment id. */
export async function receiptMark(fulfillmentId: string): Promise<string> {
  return hex((await sha256(`bitunlock:cancelled:v1:${fulfillmentId}`)).slice(0, 16));
}

/** The message a proof signs, from the thing and the holder the reader already knows, and the word's end and mark. */
export const proofMessage = (thing: string, holder: string, end: string, mark: string): string => [PROOF_V1, thing, holder, end, mark].join("\n");

export type ProofRead = { ok: true; end: number; mark: string } | { ok: false; why: "malformed" | "not-signed" | "run-out" | "cancelled" };

/**
 * Read a proof, for this thing and this holder, against a believed service key. `end` is 0 for one that never ends.
 * Malformed: not exactly three parts in canonical form. Not signed: another key, another thing or another holder
 * gives another message. Run out: now is at or past its end. Cancelled: its mark is on a current cancelled list.
 */
export async function readProof(word: unknown, o: { thing: string; holder: string; service: string; now: number; cancelled?: readonly string[] }): Promise<ProofRead> {
  const m = typeof word === "string" ? WORD.exec(word) : null;
  if (!m || !HEX64.test(o.holder) || !HEX64.test(o.service) || !o.thing) return { ok: false, why: "malformed" };
  const [, end, mark, signature] = m as unknown as [string, string, string, string];
  let good = false;
  try {
    good = verify(hexToBytes(signature), await sha256(proofMessage(o.thing, o.holder, end, mark)), hexToBytes(o.service));
  } catch {
    good = false;
  }
  if (!good) return { ok: false, why: "not-signed" };
  const ends = end === "never" ? 0 : Number(end);
  if (ends && o.now >= ends) return { ok: false, why: "run-out" };
  if (o.cancelled?.includes(mark)) return { ok: false, why: "cancelled" };
  return { ok: true, end: ends, mark };
}

/**
 * Whether a proof is the one for a receipt in hand, before it is kept or handed on (the orchestrator, 2026-12-03): the
 * message rebuilt from the receipt itself (its thing, its holder, its end, the mark from its fulfillment id), verified
 * against the service that signed the receipt, which must be one BitLogin pins. Its end must be the receipt's own, so a
 * proof can't say a thing is held longer than its receipt does.
 */
export async function proofFits(word: unknown, receipt: Receipt, services: readonly UnlockService[], now: number): Promise<boolean> {
  if (typeof word !== "string" || !services.some((s) => s.pubkey === receipt.service)) return false;
  const m = WORD.exec(word);
  if (!m) return false;
  const end = receipt.expiresAt ? String(receipt.expiresAt) : "never";
  if (m[1] !== end || m[2] !== (await receiptMark(receipt.fulfillment))) return false;
  const read = await readProof(word, { thing: receipt.listing, holder: receipt.buyer, service: receipt.service, now });
  return read.ok;
}
