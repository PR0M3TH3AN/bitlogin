/**
 * What a passkey derives, for a page that asks for a proof of who is there and not for a sign-in. Called from a press: a
 * browser's prompt, or BitLogin's own passkey window where the browser needs one, opens in it. Null where it was closed, or
 * the passkey can't do this.
 */
import { base64urlToBytes } from "@bitlogin/core/crypto";
import { accountPasskeyPrf, deriveCredentialFromPrf } from "./passkey.js";
import { askPasskeyWindow, usePasskeyWindow } from "./passkeyWindowAsk.js";

export async function passkeyCredential(): Promise<{ loginName: string; password: string } | null> {
  try {
    if (usePasskeyWindow()) {
      const answer = await askPasskeyWindow("sign-in");
      return answer ? deriveCredentialFromPrf(base64urlToBytes(answer.prf)) : null;
    }
    const prf = await accountPasskeyPrf("get");
    return prf ? deriveCredentialFromPrf(prf) : null;
  } catch {
    return null;
  }
}
