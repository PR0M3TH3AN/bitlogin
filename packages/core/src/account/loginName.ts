/**
 * Login name rules (§8.2), apart from the password hierarchy in normalize.ts: a page that only checks a name brings
 * no key derivation with it (2026-12-08).
 */
export class LoginNameError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LoginNameError";
  }
}

const LOGIN_NAME_MIN = 3;
const LOGIN_NAME_MAX = 32;
const ASCII_ONLY = /^[\x00-\x7F]*$/u;
const ALLOWED_CHARS = /^[a-z0-9._-]+$/u;
const CONSECUTIVE_PUNCTUATION = /[._-]{2,}/u;
const ALNUM = /[a-z0-9]/u;

/** Login name is a derivation input and usability aid only; it contributes no security (§4.4, §8.1, §11.3). */
export function normalizeLoginName(raw: string): string {
  const normalized = raw.trim().toLowerCase();
  if (!ASCII_ONLY.test(normalized)) throw new LoginNameError("Login name must contain ASCII characters only.");
  if (normalized.length < LOGIN_NAME_MIN || normalized.length > LOGIN_NAME_MAX) {
    throw new LoginNameError(`Login name must be between ${LOGIN_NAME_MIN} and ${LOGIN_NAME_MAX} characters.`);
  }
  if (!ALLOWED_CHARS.test(normalized)) {
    throw new LoginNameError("Login name may only contain a-z, 0-9, '.', '_', and '-'.");
  }
  const first = normalized[0]!;
  const last = normalized[normalized.length - 1]!;
  if (!ALNUM.test(first) || !ALNUM.test(last)) {
    throw new LoginNameError("Login name must not begin or end with punctuation.");
  }
  if (CONSECUTIVE_PUNCTUATION.test(normalized)) {
    throw new LoginNameError("Login name must not contain consecutive punctuation.");
  }
  return normalized;
}

export function isValidLoginName(raw: string): boolean {
  try {
    normalizeLoginName(raw);
    return true;
  } catch {
    return false;
  }
}
