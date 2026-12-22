/** What the account pages share: a relay's own words made safe to show, and the private-key backup file. */

const RELAY_TEXT_MAX = 140;

/**
 * A relay's own words, made safe to put on screen as plain text. It is
 * untrusted input: control characters and runs of whitespace are flattened
 * and the length is capped, so a relay cannot reshape the panel or bury it.
 * The caller still HTML-escapes the result.
 */
export function cleanRelayText(text: string): string {
  const flat = text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/gu, " ").replace(/\s+/gu, " ").trim();
  return flat.length > RELAY_TEXT_MAX ? `${flat.slice(0, RELAY_TEXT_MAX - 1)}…` : flat;
}

/** Private-key backup file offered at registration and from Export identity. */
export function buildKeyBackupText(params: { npub: string; nsec: string; createdAt: Date }): string {
  return [
    "BitLogin private key backup",
    `Saved: ${params.createdAt.toISOString()}`,
    "",
    `Public key (npub): ${params.npub}`,
    `Private key (nsec): ${params.nsec}`,
    "",
    "Anyone with the private key controls this identity. Keep this file offline",
    "or in a password manager, and never send it to anyone.",
    "",
    "This key is the identity itself. If relays ever drop your BitLogin account,",
    "your recovery phrase alone cannot bring it back, but this key can: choose",
    '"Restore from an export file" under "More sign-in options" and pick this file,',
    'or paste the key under "Import a Nostr key", or use it in any Nostr app.',
    ""
  ].join("\n");
}
