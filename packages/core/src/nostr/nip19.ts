/** NIP-19 bech32-encoded entity references: nsec/npub (§3.4, §28.1), and naddr, read only. */
import { bech32 } from "@scure/base";
import { hexToBytes, bytesToHex } from "../crypto/encoding.js";

export function encodeNpub(publicKeyHex: string): string {
  return bech32.encodeFromBytes("npub", hexToBytes(publicKeyHex));
}

export function encodeNsec(privateKey: Uint8Array): string {
  return bech32.encodeFromBytes("nsec", privateKey);
}

export function decodeNpub(npub: string): string {
  const { prefix, bytes } = bech32.decodeToBytes(npub);
  if (prefix !== "npub" || bytes.length !== 32) throw new Error("Not a valid npub.");
  return bytesToHex(bytes);
}

export function decodeNsec(nsec: string): Uint8Array {
  const { prefix, bytes } = bech32.decodeToBytes(nsec);
  if (prefix !== "nsec" || bytes.length !== 32) throw new Error("Not a valid nsec.");
  return bytes;
}

/** What an `naddr` names: an addressable note by kind, author and name, and where it may be found. */
export interface AddressPointer {
  kind: number;
  pubkey: string;
  identifier: string;
  relays: string[];
}

const NADDR_CHARS = 2000;

/** An `naddr` written out (TLV over bech32). For tests and tools: nothing shipped makes one. */
export function encodeNaddr(p: { kind: number; pubkey: string; identifier: string; relays?: readonly string[] }): string {
  const text = new TextEncoder();
  const parts: number[] = [];
  const tlv = (type: number, value: Uint8Array) => {
    if (value.length > 255) throw new Error("Too long for an naddr.");
    parts.push(type, value.length, ...value);
  };
  tlv(0, text.encode(p.identifier));
  for (const relay of p.relays ?? []) tlv(1, text.encode(relay));
  tlv(2, hexToBytes(p.pubkey));
  tlv(3, Uint8Array.of((p.kind >>> 24) & 255, (p.kind >>> 16) & 255, (p.kind >>> 8) & 255, p.kind & 255));
  return bech32.encode("naddr", bech32.toWords(Uint8Array.from(parts)), NADDR_CHARS);
}

/** An `naddr` read. Null for anything that isn't one whole: no throw, since it is read from what a site wrote. */
export function decodeNaddr(input: unknown): AddressPointer | null {
  if (typeof input !== "string" || input.length > NADDR_CHARS || !input.startsWith("naddr1")) return null;
  let bytes: Uint8Array;
  try {
    const decoded = bech32.decode(input as `${string}1${string}`, NADDR_CHARS);
    if (decoded.prefix !== "naddr") return null;
    bytes = bech32.fromWords(decoded.words);
  } catch {
    return null;
  }
  const text = new TextDecoder("utf-8", { fatal: true });
  let identifier: string | undefined;
  let pubkey: string | undefined;
  let kind: number | undefined;
  const relays: string[] = [];
  try {
    for (let i = 0; i < bytes.length; ) {
      const type = bytes[i]!;
      const length = bytes[i + 1];
      if (length === undefined || i + 2 + length > bytes.length) return null;
      const value = bytes.slice(i + 2, i + 2 + length);
      if (type === 0) identifier = text.decode(value);
      else if (type === 1) relays.push(text.decode(value));
      else if (type === 2 && length === 32) pubkey = bytesToHex(value);
      else if (type === 3 && length === 4) kind = ((value[0]! << 24) | (value[1]! << 16) | (value[2]! << 8) | value[3]!) >>> 0;
      i += 2 + length;
    }
  } catch {
    return null;
  }
  return identifier !== undefined && pubkey !== undefined && kind !== undefined ? { kind, pubkey, identifier, relays } : null;
}
