/**
 * The phone shows the code, the headset reads it (docs/phone-shows-the-code.md Q1–Q4): what the QR says, the tag an
 * answer is found by, and the number both screens show. Shared by the phone, BitLogin's scanning pages and the worker.
 */
import { cleanOrigin } from "./policy.js";

/** The tag an answer is found by (Q3). */
export const QR_TAG = "nswp:pairq";
/** The format's version, as the QR says it. */
export const QR_VERSION = "q1";
/** How long the phone listens for an answer to one QR, and how long an answer is good for, in seconds. */
export const QR_TTL_SEC = 180;
/** After the first answer, how long the phone waits for a second before it takes the first (Q3). */
export const QR_SETTLE_MS = 2000;

const HEX64 = /^[0-9a-f]{64}$/u;
const SECRET = /^[A-Za-z0-9_-]{22}$/u;

/** The QR's text: `<phone's BitLogin address>/headset/#q1.<P>.<s>`. */
export function qrText(phoneAt: string, phoneKey: string, secret: string): string {
  return `${phoneAt}/headset/#${QR_VERSION}.${phoneKey}.${secret}`;
}

/**
 * A scanned text, read as Q1's address and nothing else: the phone's address it names, the phone's throwaway key `P`
 * and the pairing's secret `s`. Null for anything else, which is said plainly and not acted on.
 */
export function readQrText(text: unknown): { phoneAt: string; phoneKey: string; secret: string } | null {
  if (typeof text !== "string" || text.length > 300) return null;
  const at = text.indexOf("/headset/#");
  if (at < 0) return null;
  const phoneAt = text.slice(0, at);
  if (!phoneAt || cleanOrigin(phoneAt) !== phoneAt) return null;
  const parts = text.slice(at + "/headset/#".length).split(".");
  if (parts.length !== 3 || parts[0] !== QR_VERSION || !HEX64.test(parts[1]!) || !SECRET.test(parts[2]!)) return null;
  return { phoneAt, phoneKey: parts[1]!, secret: parts[2]! };
}

const sha256 = async (text: string): Promise<Uint8Array> => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

/** The tag an answer carries (`nswp:pairq`), random to anyone without the QR: SHA-256("bitlogin-pairq" || s), 16 bytes. */
export async function qrTag(secret: string): Promise<string> {
  return hex((await sha256(`bitlogin-pairq${secret}`)).slice(0, 16));
}

/**
 * The number both screens show (Q4): SHA-256 over "bitlogin-pair-check", the secret, the phone's key, the headset's
 * key, the key the sign-in is sealed to, and the phone's `n`, as text, the first four bytes read as a whole number,
 * mod 10000. `n` is chosen by the phone after the keys are fixed, so no key can be tried until the number matches.
 */
export async function qrNumber(secret: string, phoneKey: string, headsetKey: string, to: string, n: string): Promise<number> {
  const d = await sha256(`bitlogin-pair-check${secret}${phoneKey}${headsetKey}${to}${n}`);
  return (((d[0]! << 24) >>> 0) + (d[1]! << 16) + (d[2]! << 8) + d[3]!) % 10_000;
}

/** A four-digit number as the screens show it. */
export const showQrNumber = (n: number): string => String(n).padStart(4, "0");

/** The three numbers the phone offers, from 0000 to 9999: the right one and two others, in no order that gives it away. */
export function qrNumberChoices(right: number): number[] {
  const pick = () => crypto.getRandomValues(new Uint32Array(1))[0]! % 10_000;
  const choices = new Set([right]);
  while (choices.size < 3) choices.add(pick());
  const list = [...choices];
  for (let i = list.length - 1; i > 0; i--) {
    const j = crypto.getRandomValues(new Uint32Array(1))[0]! % (i + 1);
    [list[i], list[j]] = [list[j]!, list[i]!];
  }
  return list;
}

/** A pairing's secret: 16 random bytes, base64url. */
export function makeQrSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/gu, "-").replace(/\//gu, "_").replace(/=+$/u, "");
}

/**
 * How long a page waits before it says so and offers the step again (2026-12-16, the owner, in the headset: "It just
 * says "generating code" and never actualy does it"). Every wait on the way to a code ends in words.
 * - SCAN_WAIT_MS: the browser's scan (`nswp.scanCode`), long enough to hold a phone up to the camera.
 * - MAKE_CODE_MS: making a code, or answering a scanned one, start to finish (the worker, Argon2id, the relays).
 */
export const SCAN_WAIT_MS = 120_000;
/**
 * A scan with nothing read after this long offers the typed code outright (2026-12-16, the orchestrator: two minutes is
 * too long for a person in a headset). It is in view from the start; after this, it is the first thing offered.
 */
export const SCAN_NUDGE_MS = 20_000;
export const MAKE_CODE_MS = 30_000;

/** Thrown by `within` when the time is up. */
export class TookTooLong extends Error {
  constructor() {
    super("That took too long.");
    this.name = "TookTooLong";
  }
}

/** The work's own answer, or TookTooLong after `ms`. What the work does later is let go. */
export function within<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new TookTooLong()), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}
