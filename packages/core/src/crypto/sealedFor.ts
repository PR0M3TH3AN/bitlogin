/**
 * Text sealed so that the same account can tell later whom it was sealed for (docs/sign-in-window.md).
 *
 * An encrypted text says nothing of who asked for it. Here the nonce (NIP-44) or the IV (NIP-04) is half fresh
 * randomness and half a keyed hash of that randomness, the name given, the reader and the text, under a key only this
 * account has. To anyone else it is random bytes, and the text opens anywhere as any other does. Nobody chooses a
 * nonce here either (§11.1): two texts share one only if their random halves do.
 */
import { cbc } from "@noble/ciphers/aes.js";
import { base64 } from "@scure/base";
import { concatBytes, constantTimeEqual, utf8ToBytes } from "./encoding.js";
import { hkdfExtract, hmacSha256, labelSalt } from "./hkdf.js";
import { wipe } from "./memory.js";
import { encryptWithIv, getSharedSecret } from "./nip04.js";
import { encryptWithNonce, getConversationKey, nip44Decrypt } from "./nip44.js";
import { randomBytes } from "./random.js";

export type SealScheme = "nip44" | "nip04";
/** How long the nonce is: half of it random, half the mark. */
const LENGTH = { nip44: 32, nip04: 16 } as const;

function markOf(privateKey: Uint8Array, scheme: SealScheme, name: string, peer: string, random: Uint8Array, padded: Uint8Array): Uint8Array {
  const key = hkdfExtract(labelSalt("bitlogin/sealed-for/v1"), privateKey);
  try {
    // Every part but the last has a length that is known or written down, so no two readings give the same bytes.
    const head = utf8ToBytes(JSON.stringify([scheme, name, peer]));
    return hmacSha256(key, concatBytes(utf8ToBytes(`${head.length}:`), head, random, padded)).slice(0, LENGTH[scheme] / 2);
  } finally {
    wipe(key);
  }
}

/** The text filled up to whole blocks, as AES-CBC does it (PKCS#7). */
function blocks(text: Uint8Array): Uint8Array {
  const more = 16 - (text.length % 16);
  return concatBytes(text, new Uint8Array(more).fill(more));
}

export function sealFor(privateKey: Uint8Array, name: string, peer: string, plaintext: string, scheme: SealScheme): string {
  const random = randomBytes(LENGTH[scheme] / 2);
  const text = utf8ToBytes(plaintext);
  const nonce = concatBytes(random, markOf(privateKey, scheme, name, peer, random, scheme === "nip04" ? blocks(text) : text));
  if (scheme === "nip04") return encryptWithIv(privateKey, peer, plaintext, nonce);
  const conversationKey = getConversationKey(privateKey, peer);
  try {
    return encryptWithNonce(conversationKey, plaintext, nonce);
  } finally {
    wipe(conversationKey);
  }
}

/** The two parts of a text in the older scheme's exact form, whatever is in it. Null for anything else, which never opens there. */
function nip04Parts(payload: string): { ciphertext: Uint8Array; iv: Uint8Array } | null {
  const at = payload.indexOf("?iv=");
  if (at < 1) return null;
  try {
    const [ciphertext, iv] = [base64.decode(payload.slice(0, at)), base64.decode(payload.slice(at + 4))];
    return iv.length === 16 && ciphertext.length > 0 && ciphertext.length % 16 === 0 ? { ciphertext, iv } : null;
  } catch {
    return null;
  }
}
export const isNip04Form = (payload: string): boolean => nip04Parts(payload) !== null;

/**
 * Whether a text was sealed by `sealFor` under this name, for this reader. Nothing else is said of it.
 *
 * The older scheme has nothing of its own against a changed text, so whether a changed one still opens must not show:
 * its blocks are deciphered as they are, their filling is never looked at, and the mark is worked out over all of it,
 * the same work whatever comes out. The newer scheme refuses a changed text by itself, before anything is deciphered.
 */
export function sealedUnder(privateKey: Uint8Array, name: string, peer: string, payload: string, scheme: SealScheme): boolean {
  const half = LENGTH[scheme] / 2;
  const holds = (nonce: Uint8Array, text: Uint8Array): boolean => constantTimeEqual(nonce.slice(half), markOf(privateKey, scheme, name, peer, nonce.slice(0, half), text));
  try {
    if (scheme === "nip04") {
      const parts = nip04Parts(payload);
      return !!parts && holds(parts.iv, cbc(getSharedSecret(privateKey, peer), parts.iv, { disablePadding: true }).decrypt(parts.ciphertext));
    }
    const conversationKey = getConversationKey(privateKey, peer);
    try {
      return holds(base64.decode(payload).slice(1, 33), utf8ToBytes(nip44Decrypt(conversationKey, payload)));
    } finally {
      wipe(conversationKey);
    }
  } catch {
    return false;
  }
}
