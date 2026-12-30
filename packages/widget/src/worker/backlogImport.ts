import type { NostrSigner } from "@bitlogin/core/account";
import { bytesToHex, hexToBytes, nip44Decrypt, randomBytes, wipe } from "@bitlogin/core/crypto";
import type { NostrEvent } from "@bitlogin/core/nostr";
import { BITRELAY } from "../bitrelayEnroll.js";
import { importResults, readBacklog, type ImportRequest, type ImportResult, type Proposal } from "../embedded/backlog.js";

const target = BITRELAY + "/v1/me/import";
const utf8 = new TextEncoder();

/** Open only this account's own signed proposals for its review page. Never trust an app's description. */
function inspect(signer: NostrSigner, input: unknown) {
  const req = readBacklog(input);
  if (req?.op !== "import" || req.owner !== signer.getPublicKey()) throw new Error("Invalid backlog import.");
  const items = req.events.map((event) => {
    const { keys, body } = JSON.parse(event.content);
    const hex = signer.nip44Decrypt(req.owner, keys[req.owner]);
    if (!/^[0-9a-f]{64}$/u.test(hex)) throw new Error("Invalid proposal key.");
    const key = hexToBytes(hex);
    try {
      const clear = nip44Decrypt(key, body);
      const item = JSON.parse(clear);
      if (JSON.stringify(item) !== clear) throw new Error("Invalid proposal content.");
      return item;
    } finally {
      wipe(key);
    }
  });
  const reviewed = readBacklog({ op: "propose", owner: req.owner, roster: req.roster, items });
  if (reviewed?.op !== "propose") throw new Error("Only new proposals can be imported.");
  return { req, items: reviewed.items };
}

export function previewBacklogImport(signer: NostrSigner, input: ImportRequest): Proposal[] {
  return inspect(signer, input).items;
}

/** These signed records to BitRelay's import, with a fresh proof for this one request. */
export async function sendToImport(signer: NostrSigner, events: NostrEvent[]): Promise<Response> {
  const body = JSON.stringify({ events });
  const bytes = utf8.encode(body);
  if (events.length > 20 || bytes.length > 1024 * 1024) throw new Error("Import batch too large.");
  const hash = bytesToHex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
  const proof = signer.signEvent({
    kind: 27235,
    created_at: Math.floor(Date.now() / 1000),
    content: "",
    tags: [
      ["u", target],
      ["method", "POST"],
      ["payload", hash],
      ["nonce", bytesToHex(randomBytes(16))]
    ]
  });
  // All proof fields are ASCII. No token or HTTP response is handed to the caller.
  return fetch(target, {
    method: "POST",
    body,
    headers: { Authorization: "Nostr " + btoa(JSON.stringify(proof)), "Content-Type": "application/json" },
    credentials: "omit",
    cache: "no-store",
    referrerPolicy: "no-referrer",
    redirect: "error",
    signal: AbortSignal.timeout(20_000)
  });
}

/** One exact batch only. The BitLogin window rechecks liveness before each call. */
export async function postBacklogImport(signer: NostrSigner, input: ImportRequest): Promise<ImportResult[]> {
  const { req } = inspect(signer, input);
  const response = await sendToImport(signer, req.events);
  if (response.status !== 200 || response.redirected) throw new Error("Import unconfirmed.");
  const data = await response.json();
  const results = importResults(req.events, data?.results, true);
  if (!results) throw new Error("Import unconfirmed.");
  return results;
}
