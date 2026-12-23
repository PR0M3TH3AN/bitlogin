/**
 * Reading a file that BitLogin made, to bring an account back with it.
 *
 * There are three, and they are different things. "Export identity" makes two:
 *
 *   - The recovery export (`bitlogin-recovery-export.json`): the account's
 *     own sealed records, as relays hold them. It carries no key that can be
 *     read without the recovery phrase, so it is safe to store anywhere and
 *     useless alone. With the phrase it restores the whole account, saved
 *     wallet connections included, even when no relay holds it any more.
 *   - The key file (`bitlogin-private-key.txt`): the identity's private key,
 *     in the clear. It is the identity itself and nothing else of the
 *     account: with it a new account is made around the same identity.
 *
 * And sign-up offers the recovery phrase as a text file (`recoveryFile.ts`):
 * its words are put where they would be typed.
 *
 * This only reads a file and says which it is. Nothing here uses a key.
 */
import { phraseInFile, RECOVERY_FILE_TITLE } from "./recoveryFile.js";
import { parseRecoveryExport, type RecoveryExportFile } from "@bitlogin/core/account/light";

export const RESTORE_FILE_LIMITS = {
  /** A file larger than this is not read. An export is a few kilobytes. */
  bytes: 2_000_000
} as const;

export type RestoreFile =
  | { kind: "recovery-export"; file: RecoveryExportFile }
  | { kind: "key"; key: string }
  | { kind: "phrase"; phrase: string }
  | { kind: "unknown"; why: string };

/** The same file chosen where the 12 words are typed: its words, or one line on where another kind of file goes. */
export function readWordsFile(text: unknown): { phrase: string } | { why: string } {
  const read = readRestoreFile(text);
  if (read.kind === "phrase") return { phrase: read.phrase };
  if (read.kind === "recovery-export") return { why: "That is your recovery export file. Choose it further down this page, and type your 12 words here." };
  if (read.kind === "key") return { why: "That is your private key's file. Go back, open \"More sign-in options\", and choose it under \"Restore from an export file\"." };
  return typeof text === "string" && text.trimStart().startsWith(RECOVERY_FILE_TITLE)
    ? { why: "The 12 words in that file can't be read as they were written. Open it, and type them here." }
    : { why: "That isn't your recovery phrase's file. BitLogin saves it as bitlogin-recovery-phrase.txt." };
}

/** bech32's own alphabet, after "nsec1": so a key is never cut short or run on into the text beside it. */
const NSEC = /nsec1[023456789acdefghjklmnpqrstuvwxyz]{58}(?![023456789acdefghjklmnpqrstuvwxyz])/gu;

export function readRestoreFile(text: unknown): RestoreFile {
  if (typeof text !== "string" || text.length === 0) return { kind: "unknown", why: "The file is empty." };
  if (text.length > RESTORE_FILE_LIMITS.bytes) return { kind: "unknown", why: "The file is too large to be a BitLogin export." };
  const trimmed = text.trim();
  if (trimmed.startsWith("{")) {
    try {
      return { kind: "recovery-export", file: parseRecoveryExport(JSON.parse(trimmed)) };
    } catch (err) {
      return { kind: "unknown", why: `It looks like a recovery export, but it can't be read: ${err instanceof Error ? err.message : String(err)}` };
    }
  }
  if (trimmed.startsWith(RECOVERY_FILE_TITLE)) {
    const phrase = phraseInFile(trimmed);
    if (phrase) return { kind: "phrase", phrase };
    return { kind: "unknown", why: "This is your recovery phrase's file, but its 12 words can't be read as they were written. Open it, and type them under \"Forgot password?\"." };
  }
  const keys = [...new Set(trimmed.match(NSEC) ?? [])];
  if (keys.length === 1) return { kind: "key", key: keys[0]! };
  if (keys.length > 1) return { kind: "unknown", why: "The file holds more than one private key. Paste the one you mean under \"Import a Nostr key\"." };
  return { kind: "unknown", why: "This is not a file BitLogin's \"Export identity\" made: it holds neither a recovery export nor a private key." };
}
