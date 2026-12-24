import { describe, expect, it } from "vitest";
import { generatePrivateKey, getPublicKeyHex, nip04Decrypt, nip44Decrypt, getConversationKey } from "./index.js";
import { nip04Encrypt, nip44Encrypt } from "./index.js";
import { isNip04Form, sealedUnder, sealFor } from "./sealedFor.js";

const me = generatePrivateKey();
const ME = getPublicKeyHex(me);
const friend = generatePrivateKey();
const FRIEND = getPublicKeyHex(friend);
const A = "https://a.example";
const B = "https://b.example";

const flip = (payload: string, at: number) => {
  const [text, iv] = payload.split("?iv=") as [string, string];
  const bytes = Buffer.from(iv, "base64");
  bytes[at]! ^= 1;
  return `${text}?iv=${bytes.toString("base64")}`;
};

describe("a text sealed under a name", () => {
  it("opens as any other does, and is known again under that name alone", () => {
    for (const text of ["x", "h\u00e9llo", "sixteen letters!", "y".repeat(5000)]) {
      const now = sealFor(me, A, FRIEND, text, "nip44");
      const old = sealFor(me, A, FRIEND, text, "nip04");
      expect(nip44Decrypt(getConversationKey(friend, ME), now)).toBe(text);
      expect(nip04Decrypt(friend, ME, old)).toBe(text);
      for (const [sealed, scheme] of [[now, "nip44"], [old, "nip04"]] as const) {
        expect(sealedUnder(me, A, FRIEND, sealed, scheme)).toBe(true);
        expect(sealedUnder(me, B, FRIEND, sealed, scheme)).toBe(false);
        expect(sealedUnder(me, A, ME, sealed, scheme)).toBe(false);
        // The reader can open it, and can't tell whom it was sealed for.
        expect(sealedUnder(friend, A, ME, sealed, scheme)).toBe(false);
      }
    }
  });

  it("isn't known where it was sealed any other way, was changed, or isn't sealed", () => {
    expect(sealedUnder(me, A, ME, nip44Encrypt(getConversationKey(me, ME), "x"), "nip44")).toBe(false);
    expect(sealedUnder(me, A, ME, nip04Encrypt(me, ME, "x"), "nip04")).toBe(false);
    for (const text of ["", "hello", "{}", "A".repeat(200), "x?iv=y"]) for (const scheme of ["nip44", "nip04"] as const) expect(sealedUnder(me, A, ME, text, scheme)).toBe(false);
    expect(sealedUnder(me, A, "not a key", sealFor(me, A, ME, "x", "nip44"), "nip44")).toBe(false);
    const mine = sealFor(me, A, ME, "mine", "nip04");
    for (let at = 0; at < 16; at++) expect(sealedUnder(me, A, ME, flip(mine, at), "nip04")).toBe(false);
    // A mark taken from one text says nothing of another.
    const secret = nip04Encrypt(me, ME, "a secret of theirs, longer than one block of sixteen");
    expect(sealedUnder(me, A, ME, `${secret.split("?iv=")[0]}?iv=${mine.split("?iv=")[1]}`, "nip04")).toBe(false);
  });

  it("the older scheme's form is told without a key: exact, whatever is in it", () => {
    const old = nip04Encrypt(me, FRIEND, "x");
    for (const text of [old, flip(old, 15), `${Buffer.alloc(32, 7).toString("base64")}?iv=${Buffer.alloc(16, 9).toString("base64")}`]) expect(isNip04Form(text)).toBe(true);
    const iv = Buffer.alloc(16).toString("base64");
    for (const text of ["", "hello", "Look: https://example.org/a?iv=abc", `AAAA?iv=${iv}`, `?iv=${iv}`, ` ${old}`, `${old} `, `${old}\n`, old.replace(/=+$/u, ""), old.replace("?iv=", "?IV=")]) expect(isNip04Form(text), text).toBe(false);
  });

  it("never seals the same text the same way twice", () => {
    for (const scheme of ["nip44", "nip04"] as const) expect(new Set(Array.from({ length: 50 }, () => sealFor(me, A, ME, "x", scheme))).size).toBe(50);
  });
});
