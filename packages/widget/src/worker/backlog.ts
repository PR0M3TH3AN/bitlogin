import type { NostrSigner } from "@bitlogin/core/account";
import { bytesToHex, nip44Encrypt, randomBytes, wipe } from "@bitlogin/core/crypto";
import { proposalTags, readBacklog, readersOf } from "../embedded/backlog.js";

/** Full account session only. No caller-selected item addresses or encrypted fields. */
export function signBacklog(signer: NostrSigner, input: unknown) {
  const req = readBacklog(input);
  if (!req || req.owner !== signer.getPublicKey() || (req.op !== "roster" && req.op !== "propose")) throw new Error("Invalid backlog review.");
  const created_at = Math.floor(Date.now() / 1000);
  if (req.op === "roster") return [signer.signEvent({ kind: 30441, tags: req.event.tags, content: "", created_at })];
  const readers = readersOf(req.roster);
  return req.items.map((item) => {
    const key = randomBytes(32);
    try {
      const hex = bytesToHex(key);
      const keys = Object.fromEntries(readers.map((r) => [r, signer.nip44Encrypt(r, hex)]));
      const body = nip44Encrypt(key, JSON.stringify(item));
      const tags = proposalTags(bytesToHex(randomBytes(6)), readers);
      return signer.signEvent({ kind: 30442, created_at, tags, content: JSON.stringify({ v: 1, keys, body }) });
    } finally {
      wipe(key);
    }
  });
}
