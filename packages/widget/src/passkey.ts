/** Passkey sign-in (docs/passkey-login.md) — pure logic.
 *
 * The zero-registration on-ramp: no OAuth client, no console, no server, no
 * stored credential file anywhere. A passkey with the WebAuthn PRF extension
 * deterministically derives this site's BitLogin credential client-side; the
 * platform (Google Password Manager, iCloud Keychain, a hardware key, …)
 * syncs and guards the passkey, and the ordinary password flows do the rest.
 *
 * ── COMPATIBILITY CONTRACT ──────────────────────────────────────────────
 * deriveCredentialFromPrf is one-way and FROZEN: the same PRF output must
 * derive the same login name and password forever, or every passkey account
 * is orphaned. Treat a failure in passkey.test.ts's known-answer pin exactly
 * like a knownAnswer.test.ts failure: the change is account-breaking and
 * needs a migration plan or rejection — never "update the expected value".
 * ────────────────────────────────────────────────────────────────────────
 */
import { hkdfExtract, hkdfExpand, bytesToHex, bytesToBase64url, utf8ToBytes, randomBytes } from "@bitlogin/core/crypto";

/** PRF evaluation input, domain-separated so no other application evaluating
 *  the same passkey's PRF can arrive at BitLogin's secret. Fixed forever. */
export const PASSKEY_PRF_SALT = utf8ToBytes("bitlogin:passkey-credential:v1");

const HKDF_SALT = utf8ToBytes("bitlogin:passkey-derive:v1");
const INFO_LOGIN_NAME = "bitlogin passkey login-name v1";
const INFO_PASSWORD = "bitlogin passkey password v1";

export interface PasskeyCredentialParts {
  loginName: string;
  password: string;
}

/** Copies into a plain ArrayBuffer-backed view: WebAuthn's BufferSource typing
 *  rejects views that could sit on a SharedArrayBuffer. */
function asBufferSource(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(bytes);
}

/**
 * PRF output (32 bytes from the authenticator) -> login name + password for
 * the standard flows. The login name is recognizably passkey-flavored
 * ("pk-<12 hex>") so support conversations can tell the rails apart; the
 * password carries the full 256 bits.
 */
export function deriveCredentialFromPrf(prfOutput: Uint8Array): PasskeyCredentialParts {
  if (prfOutput.length !== 32) {
    throw new Error(`Passkey PRF output must be 32 bytes, got ${prfOutput.length}.`);
  }
  const prk = hkdfExtract(HKDF_SALT, prfOutput);
  const loginName = `pk-${bytesToHex(hkdfExpand(prk, INFO_LOGIN_NAME, 6))}`;
  const password = bytesToBase64url(hkdfExpand(prk, INFO_PASSWORD, 32));
  return { loginName, password };
}

/** Whether this browser can even attempt passkey sign-in. PRF support cannot
 *  be feature-detected without a ceremony; absence surfaces as a clear error
 *  at that point instead. */
export function passkeySupported(w: { PublicKeyCredential?: unknown } = window): boolean {
  return typeof w.PublicKeyCredential === "function";
}

interface PasskeyCapabilityQueries {
  getClientCapabilities?: () => Promise<Record<string, boolean | undefined>>;
  isUserVerifyingPlatformAuthenticatorAvailable?: () => Promise<boolean>;
}

/**
 * Whether the platform says a passkey can be used here at all (2026-12-10, a headset): a passkey of this device, or one
 * on a phone nearby. A Quest has no Google Play services, so a passkey prompt there finds nothing, and a visitor who
 * pressed it would wait for nothing. Asked of the browser without a ceremony, so nothing is shown. False where the
 * browser can't say, or says no. Where it says yes, the passkey may still lack PRF; that surfaces at the ceremony.
 */
export async function passkeyAvailable(w: { PublicKeyCredential?: unknown } = window): Promise<boolean> {
  if (!passkeySupported(w)) return false;
  const credential = w.PublicKeyCredential as PasskeyCapabilityQueries;
  try {
    if (typeof credential.getClientCapabilities === "function") {
      const capabilities = await credential.getClientCapabilities();
      return capabilities.passkeyPlatformAuthenticator === true || capabilities.hybridTransport === true;
    }
    if (typeof credential.isUserVerifyingPlatformAuthenticatorAvailable === "function") {
      return (await credential.isUserVerifyingPlatformAuthenticatorAvailable()) === true;
    }
  } catch {
    return false;
  }
  return false;
}

/** Options for the sign-in ceremony: discoverable credential, user
 *  verification required, PRF evaluated in the same step.
 *
 *  `allowCredentialId` pins the assertion to ONE specific credential. It is
 *  required for the post-creation PRF fallback: an unrestricted discovery
 *  there would let the browser's account sheet offer OLDER passkeys, and a
 *  user picking one would silently bind a different account than the passkey
 *  they just created (audit BL-17). */
/**
 * Passkeys are bitlogin.network's, at both of BitLogin's real addresses: named explicitly, so one made at either works
 * at both. login.bitportal.network may ask for them by bitlogin.network's related-origins list
 * (/.well-known/webauthn, docs/one-site-login.md). Elsewhere (a local copy, the beta address), the page's own host.
 */
export const PASSKEY_RP_ID = "bitlogin.network";
export const RP_ID_ORIGINS: readonly string[] = ["https://bitlogin.network", "https://login.bitportal.network"];
export function rpIdFor(origin: unknown): string | undefined {
  return typeof origin === "string" && RP_ID_ORIGINS.includes(origin) ? PASSKEY_RP_ID : undefined;
}
export const rpIdHere = (): string | undefined => (typeof location === "undefined" ? undefined : rpIdFor(location.origin));

export function buildPasskeyGetOptions(rpId?: string, allowCredentialId?: ArrayBuffer): CredentialRequestOptions {
  return {
    publicKey: {
      // The challenge protects sign-count/liveness in server-verified
      // WebAuthn; here the PRF OUTPUT is the secret and the "verification"
      // is whether the derived credential opens the capsule. Random anyway.
      challenge: asBufferSource(randomBytes(32)),
      ...(rpId ? { rpId } : {}),
      ...(allowCredentialId
        ? { allowCredentials: [{ type: "public-key" as const, id: allowCredentialId }] }
        : {}),
      userVerification: "required",
      extensions: { prf: { eval: { first: PASSKEY_PRF_SALT } } } as AuthenticationExtensionsClientInputs
    }
  };
}

/** Options for creating the passkey. Discoverable + user-verified, so later
 *  sign-ins need no username at all. */
export function buildPasskeyCreateOptions(rpName: string, rpId?: string): CredentialCreationOptions {
  // A short suffix so several BitLogin passkeys in one password manager are
  // tellable apart (audit follow-up: identical names made multiple
  // passkey-derived accounts indistinguishable in the credential sheet).
  const label = `${rpName} (${bytesToHex(randomBytes(2))})`;
  return {
    publicKey: {
      challenge: asBufferSource(randomBytes(32)),
      rp: { name: rpName, ...(rpId ? { id: rpId } : {}) },
      user: {
        // Opaque handle; the account identity is DERIVED from the PRF, not
        // from this. Random so re-creates don't silently overwrite.
        id: asBufferSource(randomBytes(16)),
        name: label,
        displayName: label
      },
      pubKeyCredParams: [
        { type: "public-key", alg: -7 }, // ES256
        { type: "public-key", alg: -257 } // RS256
      ],
      authenticatorSelection: {
        residentKey: "required",
        userVerification: "required"
      },
      extensions: { prf: { eval: { first: PASSKEY_PRF_SALT } } } as AuthenticationExtensionsClientInputs
    }
  };
}

/**
 * Pulls the PRF result out of a completed ceremony. Null when the
 * authenticator or browser doesn't do PRF — the caller shows the honest
 * "this passkey can't be used here yet" message.
 */
export function extractPrfOutput(credential: {
  getClientExtensionResults(): AuthenticationExtensionsClientOutputs;
}): Uint8Array | null {
  const extensions = credential.getClientExtensionResults() as {
    prf?: { results?: { first?: ArrayBuffer | Uint8Array } };
  };
  const first = extensions.prf?.results?.first;
  if (!first) return null;
  const bytes = first instanceof Uint8Array ? first : new Uint8Array(first);
  return bytes.length === 32 ? bytes : null;
}

/**
 * The account passkey's prompt, as BitLogin runs it at its own address: its PRF output, or null where the passkey or
 * browser gives none. Throws as the browser does (cancelled: a NotAllowedError). Used by the widget, and by BitLogin's
 * passkey window for login.bitportal.network (passkeyWindowAnswer.ts).
 */
export async function accountPasskeyPrf(kind: "get" | "create"): Promise<Uint8Array | null> {
  const credential = (kind === "get"
    ? await navigator.credentials.get(buildPasskeyGetOptions(rpIdHere()))
    : await navigator.credentials.create(buildPasskeyCreateOptions("BitLogin", rpIdHere()))) as PublicKeyCredential | null;
  if (!credential) throw new Error("The passkey ceremony returned nothing.");
  const prf = extractPrfOutput(credential);
  if (prf || kind !== "create") return prf;
  // Some authenticators only reveal PRF results during assertion; ask for one immediately, pinned via
  // allowCredentials to EXACTLY the passkey that was just created -- an unrestricted discovery here would let the
  // sheet offer an older passkey and silently bind a different account (audit BL-17).
  const assertion = (await navigator.credentials.get(buildPasskeyGetOptions(rpIdHere(), credential.rawId))) as PublicKeyCredential | null;
  return assertion ? extractPrfOutput(assertion) : null;
}

/**
 * Which passkey stores work, said where a passkey wasn't found or couldn't be used: on a Linux desktop, where the browser
 * keeps none of its own (docs/passkey-login.md, the provider table). Elsewhere nothing: there the browser's own store works.
 */
export function passkeyStoresLine(userAgent: string): string {
  if (!/Linux/u.test(userAgent) || /Android/u.test(userAgent)) return "";
  return "On Linux, a passkey kept by the Bitwarden browser extension, or a security key such as a YubiKey, works here. KeePassXC's passkeys can't be used yet.";
}

