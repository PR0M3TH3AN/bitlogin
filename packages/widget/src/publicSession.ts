/**
 * Cleartext, public-only session identity — the companion to the AES-GCM
 * secret session in `worker/sessionCache.ts`.
 *
 * It holds ONLY data that is already public: the account's Nostr public key
 * (x-only hex), its npub, and an optional display name. None of it is secret —
 * the same pubkey appears on every event the user signs and on every relay —
 * so it is stored unencrypted, on purpose. That lets a read-only page answer
 * "who, if anyone, is signed in?" WITHOUT loading the crypto worker, wasm, or
 * the full widget (see `session.ts` for the lightweight reader).
 *
 * The everyday private key is NOT here and never will be: it stays in the
 * encrypted record in `sessionCache.ts`, exactly as protected as before. This
 * record is written and cleared in lockstep with that one (crypto worker), so
 * "signed in" here can never outlive the real session.
 */
import type { KeyValueStore } from "@bitlogin/core/storage";

/** IndexedDB key for the cleartext public-session record (sibling of
 *  `bitlogin:session:v1`, which stays encrypted). */
export const PUBLIC_SESSION_KEY = "bitlogin:session-public:v1";

export interface PublicSessionInfo {
  /** The account's Nostr public key, x-only, lowercase hex. */
  pubkey: string;
  /** NIP-19 npub encoding of the same key. */
  npub: string;
  /** Display name, when the widget knows one. Absent otherwise. */
  name?: string;
  /** Made here, and the person hasn't said they saved its 12 words: BitLogin's own pages show them that step first. */
  wordsUnsaved?: true;
}

/** Validates and narrows a raw stored string. Returns null for anything that
 *  isn't a well-formed record, so a corrupt entry reads as "no session," never
 *  an error. Shared by the store reader and the standalone reader so both agree
 *  on the shape. */
export function parsePublicSession(raw: string | null | undefined): PublicSessionInfo | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PublicSessionInfo>;
    if (typeof parsed.pubkey !== "string" || typeof parsed.npub !== "string") return null;
    return {
      pubkey: parsed.pubkey,
      npub: parsed.npub,
      ...(typeof parsed.name === "string" && parsed.name ? { name: parsed.name } : {}),
      ...(parsed.wordsUnsaved === true ? { wordsUnsaved: true as const } : {})
    };
  } catch {
    return null;
  }
}

/** Best-effort write, mirroring `saveCachedSession`: a full disk or a browser
 *  blocking IndexedDB must never break the login/rotate call that triggered it. */
/**
 * The channel BitLogin's signer frames share (embedded/signer.ts): `{ site }` when what is kept for a site changed,
 * `{ account: true }` when who is signed in to BitLogin changed (the crypto worker, docs/no-allow.md NA8).
 */
export const SIGNER_CHANNEL = "bitlogin-signer:v1";

export async function savePublicSession(store: KeyValueStore, info: PublicSessionInfo): Promise<void> {
  try {
    const record: PublicSessionInfo = {
      pubkey: info.pubkey,
      npub: info.npub,
      ...(info.name ? { name: info.name } : {}),
      ...(info.wordsUnsaved ? { wordsUnsaved: true as const } : {})
    };
    await store.set(PUBLIC_SESSION_KEY, JSON.stringify(record));
  } catch {
    // ignore
  }
}

export async function loadPublicSession(store: KeyValueStore): Promise<PublicSessionInfo | null> {
  try {
    return parsePublicSession(await store.get(PUBLIC_SESSION_KEY));
  } catch {
    return null;
  }
}

export async function clearPublicSession(store: KeyValueStore): Promise<void> {
  try {
    await store.delete(PUBLIC_SESSION_KEY);
  } catch {
    // ignore
  }
}
