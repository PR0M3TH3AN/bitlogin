/** The recovery phrase as a text file, offered at sign-up beside writing it down (the owner, 2026-12-23). */

export const RECOVERY_FILE = "bitlogin-recovery-phrase.txt";
/** Its first line, by which "Restore from an export file" knows it. */
export const RECOVERY_FILE_TITLE = "BITLOGIN RECOVERY PHRASE";
const WORDS_TITLE = "YOUR 12 WORDS, IN THIS ORDER";

/**
 * The phrase as somebody typed it, or pasted the file's numbered lines into a one-line field, which drops the line ends
 * ("9. absurd10. abuse"): words only. They are plain a to z, so everything else stands between two of them.
 */
export const phraseTyped = (text: string): string => text.normalize("NFKD").replace(/[^a-z]+/giu, " ").trim();

/** The file's own 12 words, its lines numbered 1 to 12 in order; null where they aren't all there as they were written. */
export function phraseInFile(text: string): string | null {
  const from = text.indexOf(WORDS_TITLE);
  if (!text.trimStart().startsWith(RECOVERY_FILE_TITLE) || from < 0) return null;
  const lines = [...text.slice(from).matchAll(/^[ \t]*(\d{1,2})\.[ \t]+([a-z]+)[ \t]*\r?$/gimu)].slice(0, 12);
  return lines.length === 12 && lines.every((line, i) => Number(line[1]) === i + 1) ? lines.map((line) => line[2]!.toLowerCase()).join(" ") : null;
}

export interface RecoveryFileParams {
  phrase: string;
  npub: string;
  /** "" where a passkey signs in: its login name is worked out from the passkey, and nobody types it. */
  loginName: string;
  /** The account's key was brought along, so the phrase doesn't contain it (spec §15.7). */
  imported: boolean;
  savedOn: Date;
}

/**
 * Plain characters, short lines and Windows line ends: read the same in Notepad and on a phone. The words of the
 * person's screens, so that what it says to press is there to be pressed.
 */
export function buildRecoveryPhraseText({ phrase, npub, loginName, imported, savedOn }: RecoveryFileParams): string {
  const two = (n: number) => String(n).padStart(2, "0");
  const lost = loginName ? "if you forget your login name or password" : "if you lose your passkey";
  const why = imported
    ? [
        "Keep this file safe. These 12 words get you back into your",
        `BitLogin account ${lost}.`,
        "Nobody can get them back for you, BitLogin included.",
        "",
        "You brought your own private key, and these words don't contain",
        "it. If every relay loses your account, only that private key",
        "brings it back. Keep it safe too."
      ]
    : [
        "Keep this file safe. These 12 words are the only way back into",
        `your BitLogin account ${lost},`,
        "or if every relay loses your account. Nobody can get them back",
        "for you, BitLogin included."
      ];
  return [
    `${RECOVERY_FILE_TITLE} (your recovery seed)`,
    "",
    ...why,
    "",
    loginName ? `Login name:  ${loginName}` : "You sign in with:  a passkey",
    `Saved on:  ${savedOn.getFullYear()}-${two(savedOn.getMonth() + 1)}-${two(savedOn.getDate())}`,
    "Public key:",
    npub,
    "",
    "",
    WORDS_TITLE,
    "",
    ...phrase.split(" ").map((word, i) => `${String(i + 1).padStart(2)}. ${word}`),
    "",
    "",
    "TO GET YOUR ACCOUNT BACK",
    "",
    "1. Open https://bitlogin.network and press \"My account\".",
    "2. Press \"Sign in\", then \"Forgot password?\".",
    "3. Type or paste the 12 words in order.",
    "4. Choose a login name, and save the new password you are given.",
    "",
    "If every relay has lost your account, saved wallet connections",
    "don't come back. Sats in your BitLogin wallet come back only",
    "where relays still have their records, or where the mint that",
    "holds them can restore them.",
    "",
    "",
    "KEEP IT SAFE",
    "",
    "- Anyone who reads these words can take over your account.",
    "- Print this file, or keep it in a password manager or on a USB",
    "  stick. Don't leave the only copy in your Downloads folder.",
    "- Don't email it, and don't put it in a chat or a shared folder.",
    "- BitLogin will never ask you to send it to anyone.",
    "- This isn't a Bitcoin wallet's phrase. Don't type it into a",
    "  wallet app.",
    ""
  ].join("\r\n");
}
