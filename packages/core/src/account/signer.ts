/**
 * A NIP-07-shaped signer over an in-memory everyday private key (§26.2, §26.4).
 * This is the "foundation for application authentication" (§2): any static
 * site can hold one of these (typically inside a Web Worker, per §11.10,
 * §22.4) and expose it as a window.nostr-compatible provider.
 */
import { getPublicKeyHex } from "../crypto/secp256k1.js";
import { hkdfExtract, hmacSha256, labelSalt } from "../crypto/hkdf.js";
import { getConversationKey, nip44Decrypt, nip44Encrypt } from "../crypto/nip44.js";
import { nip04Decrypt, nip04Encrypt } from "../crypto/nip04.js";
import { sealedUnder, sealFor, type SealScheme } from "../crypto/sealedFor.js";
import { wipe } from "../crypto/memory.js";
import { bytesToHex, utf8ToBytes } from "../crypto/encoding.js";
import { signNostrEvent, type NostrEvent, type NostrTag } from "../nostr/event.js";

export interface UnsignedEventInput {
  kind: number;
  tags?: NostrTag[];
  content: string;
  created_at?: number;
}

export class NostrSigner {
  private readonly privateKey: Uint8Array;
  private readonly publicKeyHex: string;
  private destroyed = false;

  constructor(privateKey: Uint8Array) {
    this.privateKey = privateKey;
    this.publicKeyHex = getPublicKeyHex(privateKey);
  }

  private assertAlive(): void {
    if (this.destroyed) throw new Error("This signer has been destroyed (session locked or logged out).");
  }

  getPublicKey(): string {
    this.assertAlive();
    return this.publicKeyHex;
  }

  signEvent(input: UnsignedEventInput): NostrEvent {
    this.assertAlive();
    return signNostrEvent(
      {
        pubkey: this.publicKeyHex,
        created_at: input.created_at ?? Math.floor(Date.now() / 1000),
        kind: input.kind,
        tags: input.tags ?? [],
        content: input.content
      },
      this.privateKey
    );
  }

  nip44Encrypt(peerPublicKeyHex: string, plaintext: string): string {
    this.assertAlive();
    return nip44Encrypt(getConversationKey(this.privateKey, peerPublicKeyHex), plaintext);
  }

  nip44Decrypt(peerPublicKeyHex: string, payload: string): string {
    this.assertAlive();
    return nip44Decrypt(getConversationKey(this.privateKey, peerPublicKeyHex), payload);
  }

  /** Legacy relative to nip44Encrypt above, but still what a real NIP-07 extension exposes as
   * window.nostr.nip04.encrypt -- implemented for drop-in parity. */
  nip04Encrypt(peerPublicKeyHex: string, plaintext: string): string {
    this.assertAlive();
    return nip04Encrypt(this.privateKey, peerPublicKeyHex, plaintext);
  }

  nip04Decrypt(peerPublicKeyHex: string, payload: string): string {
    this.assertAlive();
    return nip04Decrypt(this.privateKey, peerPublicKeyHex, payload);
  }

  /** Seal a text so that `sealedUnder` can say later that it was sealed under this name (crypto/sealedFor.ts). */
  sealFor(name: string, peerPublicKeyHex: string, plaintext: string, scheme: SealScheme = "nip44"): string {
    this.assertAlive();
    return sealFor(this.privateKey, name, peerPublicKeyHex, plaintext, scheme);
  }

  /** Whether this text was sealed under this name, for this reader. Says nothing else of it. */
  sealedUnder(name: string, peerPublicKeyHex: string, payload: string, scheme: SealScheme = "nip44"): boolean {
    this.assertAlive();
    return sealedUnder(this.privateKey, name, peerPublicKeyHex, payload, scheme);
  }

  /**
   * A name for `text` that only this account can work out, the same on every device: 64 hex characters, for a record
   * whose name anybody can read. `label` says what it is for, and keeps it apart from everything else made from the key.
   */
  secretName(label: string, text: string): string {
    this.assertAlive();
    const key = hkdfExtract(labelSalt(label), this.privateKey);
    try {
      return bytesToHex(hmacSha256(key, utf8ToBytes(text)));
    } finally {
      wipe(key);
    }
  }

  /** Best-practical secret wipe (§11.10, §21.4): overwrites the private key buffer in place. */
  destroy(): void {
    wipe(this.privateKey);
    this.destroyed = true;
  }
}
