import type { NostrSigner } from "@bitlogin/core/account";
import { bytesToHex, nip44Encrypt, randomBytes, wipe } from "@bitlogin/core/crypto";
import { proposalTags, readBacklog, readersOf, type Proposal } from "../embedded/backlog.js";

/** One card: its words under a key of its own, and that key sealed to each reader. */
export function sealProposal(signer: NostrSigner, readers: string[], item: Proposal, id: string, created_at: number) {
  const key = randomBytes(32);
  try {
    const hex = bytesToHex(key);
    const keys = Object.fromEntries(readers.map((r) => [r, signer.nip44Encrypt(r, hex)]));
    const body = nip44Encrypt(key, JSON.stringify(item));
    return signer.signEvent({ kind: 30442, created_at, tags: proposalTags(id, readers), content: JSON.stringify({ v: 1, keys, body }) });
  } finally {
    wipe(key);
  }
}

/** Full account session only. No caller-selected item addresses or encrypted fields. */
export function signBacklog(signer: NostrSigner, input: unknown) {
  const req = readBacklog(input);
  if (!req || req.owner !== signer.getPublicKey() || (req.op !== "roster" && req.op !== "propose")) throw new Error("Invalid backlog review.");
  const created_at = Math.floor(Date.now() / 1000);
  if (req.op === "roster") return [signer.signEvent({ kind: 30441, tags: req.event.tags, content: "", created_at })];
  const readers = readersOf(req.roster);
  return req.items.map((item) => sealProposal(signer, readers, item, bytesToHex(randomBytes(6)), created_at));
}
