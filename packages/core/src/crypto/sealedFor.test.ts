import { describe, expect, it } from "vitest";
import { generatePrivateKey, getPublicKeyHex, nip04Decrypt, nip44Decrypt, getConversationKey } from "./index.js";
import { nip04Encrypt, nip44Encrypt } from "./index.js";
import { sealFor, whoseSeal } from "./sealedFor.js";

const me = generatePrivateKey();
const ME = getPublicKeyHex(me);
const friend = generatePrivateKey();
const FRIEND = getPublicKeyHex(friend);
const A = "https://a.example";
const B = "https://b.example";

describe("a text sealed under a name", () => {
  it("opens as any other does, and is known again under that name alone", () => {
    for (const text of ["x", "héllo", "y".repeat(5000)]) {
      const now = sealFor(me, A, FRIEND, text, "nip44");
      const old = sealFor(me, A, FRIEND, text, "nip04");
      expect(nip44Decrypt(getConversationKey(friend, ME), now)).toBe(text);
      expect(nip04Decrypt(friend, ME, old)).toBe(text);
      for (const [sealed, scheme] of [[now, "nip44"], [old, "nip04"]] as const) {
        expect(whoseSeal(me, A, FRIEND, sealed, scheme)).toBe("its-own");
        expect(whoseSeal(me, B, FRIEND, sealed, scheme)).toBe("another's");
        expect(whoseSeal(me, null, FRIEND, sealed, scheme)).toBe("another's");
        // The reader can open it, and can't tell whom it was sealed for.
        expect(whoseSeal(friend, A, ME, sealed, scheme)).toBe("another's");
        expect(whoseSeal(generatePrivateKey(), A, ME, sealed, "nip44")).toBe("closed");
      }
    }
  });

  it("isn't known where it was sealed any other way, or isn't sealed", () => {
    expect(whoseSeal(me, A, ME, nip44Encrypt(getConversationKey(me, ME), "x"), "nip44")).toBe("another's");
    expect(whoseSeal(me, A, ME, nip04Encrypt(me, ME, "x"), "nip04")).toBe("another's");
    for (const text of ["", "hello", "{}", "A".repeat(200), "x?iv=y"]) for (const scheme of ["nip44", "nip04"] as const) expect(whoseSeal(me, A, ME, text, scheme)).toBe("closed");
    expect(whoseSeal(me, A, "not a key", sealFor(me, A, ME, "x", "nip44"), "nip44")).toBe("closed");
  });

  it("a mark taken from one text says nothing of another (the older scheme checks nothing itself)", () => {
    const mine = sealFor(me, A, ME, "mine", "nip04");
    const secret = nip04Encrypt(me, ME, "a secret of theirs, longer than one block of sixteen");
    expect(whoseSeal(me, A, ME, `${secret.split("?iv=")[0]}?iv=${mine.split("?iv=")[1]}`, "nip04")).not.toBe("its-own");
  });

  it("never seals the same text the same way twice", () => {
    for (const scheme of ["nip44", "nip04"] as const) expect(new Set(Array.from({ length: 50 }, () => sealFor(me, A, ME, "x", scheme))).size).toBe(50);
  });
});
