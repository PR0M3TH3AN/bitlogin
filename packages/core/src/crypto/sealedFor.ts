/**
 * Text sealed so that the same account can tell later whom it was sealed for (docs/sign-in-window.md).
 *
 * An encrypted text says nothing of who asked for it. Here the nonce (NIP-44) or the IV (NIP-04) is half fresh
 * randomness and half a keyed hash of that randomness, the name given, the reader and the text, under a key only this
 * account has. To anyone else it is random bytes, and the text opens anywhere as any other does. Nobody chooses a
 * nonce here either (§11.1): two texts share one only if their random halves do.
 */
import { base64 } from "@scure/base";
import { concatBytes, constantTimeEqual, utf8ToBytes } from "./encoding.js";
import { hkdfExtract, hmacSha256, labelSalt } from "./hkdf.js";
import { wipe } from "./memory.js";
import { encryptWithIv, nip04Decrypt } from "./nip04.js";
import { encryptWithNonce, getConversationKey, nip44Decrypt } from "./nip44.js";
import { randomBytes } from "./random.js";

export type SealScheme = "nip44" | "nip04";
/** How long the nonce is: half of it random, half the mark. */
const LENGTH = { nip44: 32, nip04: 16 } as const;

function markOf(privateKey: Uint8Array, scheme: SealScheme, name: string, peer: string, random: Uint8Array, plaintext: string): Uint8Array {
  const key = hkdfExtract(labelSalt("bitlogin/sealed-for/v1"), privateKey);
  try {
    // Every part but the last has a length that is known or written down, so no two readings give the same bytes.
    const head = utf8ToBytes(JSON.stringify([scheme, name, peer]));
    return hmacSha256(key, concatBytes(utf8ToBytes(`${head.length}:`), head, random, utf8ToBytes(plaintext))).slice(0, LENGTH[scheme] / 2);
  } finally {
    wipe(key);
  }
}

export function sealFor(privateKey: Uint8Array, name: string, peer: string, plaintext: string, scheme: SealScheme): string {
  const random = randomBytes(LENGTH[scheme] / 2);
  const nonce = concatBytes(random, markOf(privateKey, scheme, name, peer, random, plaintext));
  if (scheme === "nip04") return encryptWithIv(privateKey, peer, plaintext, nonce);
  const conversationKey = getConversationKey(privateKey, peer);
  try {
    return encryptWithNonce(conversationKey, plaintext, nonce);
  } finally {
    wipe(conversationKey);
  }
}

/**
 * Whether a text opens with this reader's key, and was sealed by `sealFor` under this name. "closed" where it doesn't
 * open at all: then it is no sealed text of theirs.
 */
export function whoseSeal(privateKey: Uint8Array, name: string | null, peer: string, payload: string, scheme: SealScheme): "closed" | "its-own" | "another's" {
  // Most notes are plain words: told apart by their letters, before any key is worked out.
  if (scheme === "nip44" && !/^[A-Za-z0-9+/]+=*$/u.test(payload)) return "closed";
  let plaintext: string;
  let nonce: Uint8Array;
  try {
    if (scheme === "nip04") {
      plaintext = nip04Decrypt(privateKey, peer, payload);
      nonce = base64.decode(payload.slice(payload.indexOf("?iv=") + 4));
    } else {
      const conversationKey = getConversationKey(privateKey, peer);
      try {
        plaintext = nip44Decrypt(conversationKey, payload);
      } finally {
        wipe(conversationKey);
      }
      nonce = base64.decode(payload).slice(1, 33);
    }
  } catch {
    return "closed";
  }
  const half = LENGTH[scheme] / 2;
  if (name === null || nonce.length !== half * 2) return "another's";
  return constantTimeEqual(nonce.slice(half), markOf(privateKey, scheme, name, peer, nonce.slice(0, half), plaintext)) ? "its-own" : "another's";
}
