/**
 * What the selling services last said of purchases that were closed (pay/closed.ts): in this browser first, then on the
 * account's relays, one sealed record a purchase, so that one still stands under Purchases with the service away. Of two
 * answers the newer stands, by when the service gave it: an old "closed" never covers a newer "open", or the other way.
 *
 * Runs in the crypto worker, with a full session.
 */
import { countAcknowledgements, verifyNostrEvent, type NostrEvent } from "@bitlogin/core/nostr";
import type { NostrSigner } from "@bitlogin/core/account";
import type { KeyValueStore } from "@bitlogin/core/storage";
import { cleanHeard, type HeardPurchase } from "../pay/closed.js";
import { oneAtATime } from "./keptHere.js";
import type { ReceiptRelays } from "./receiptStore.js";

export const CLOSED_RECORD_KIND = 30078;
export const CLOSED_RECORD_D = "bitlogin-closed:";
/** The most kept for one account. Past it, the one heard of longest ago goes. */
export const CLOSED_MOST = 100;
const LOCAL = "bitlogin:closed:v1:";

type Entry = HeardPurchase & { saved: boolean };
type Here = { signer: NostrSigner; store: KeyValueStore };

async function read({ signer, store }: Here): Promise<Map<string, Entry>> {
  const me = signer.getPublicKey();
  const out = new Map<string, Entry>();
  try {
    const sealed = await store.get(LOCAL + me);
    const list: unknown = sealed ? JSON.parse(signer.nip44Decrypt(me, sealed)) : [];
    for (const one of Array.isArray(list) ? list.slice(0, CLOSED_MOST) : []) {
      const heard = cleanHeard(one);
      if (heard) out.set(heard.order, { ...heard, saved: (one as { saved?: unknown }).saved === true });
    }
  } catch {
    // It can be heard again of the service, and of relays.
  }
  return out;
}
async function write({ signer, store }: Here, entries: Map<string, Entry>): Promise<void> {
  const me = signer.getPublicKey();
  const kept = [...entries.values()].sort((a, b) => b.heard - a.heard).slice(0, CLOSED_MOST);
  await store.set(LOCAL + me, signer.nip44Encrypt(me, JSON.stringify(kept)));
}
/** One change to this browser's copy at a time, across tabs. Nothing is written where `change` says that nothing did. */
const changing = (here: Here, change: (entries: Map<string, Entry>) => boolean): Promise<Map<string, Entry>> =>
  oneAtATime(`bitlogin:closed:${here.signer.getPublicKey()}`, async () => {
    const entries = await read(here);
    if (change(entries)) await write(here, entries);
    return entries;
  });

const plain = ({ order, listing, title, closed, heard }: HeardPurchase): HeardPurchase => ({ order, listing, title, closed, heard });
const listed = (entries: Map<string, Entry>): HeardPurchase[] => [...entries.values()].map(plain).sort((a, b) => b.heard - a.heard);

/** What this browser holds, asking no relay. */
export const peekClosed = async (here: Here): Promise<HeardPurchase[]> => listed(await read(here));

/** Send what no relay has. One changed meanwhile isn't noted as sent. */
async function send(deps: Here & { relays: ReceiptRelays }, entries: Map<string, Entry>): Promise<void> {
  const me = deps.signer.getPublicKey();
  const went: HeardPurchase[] = [];
  for (const entry of entries.values()) {
    if (entry.saved) continue;
    const record = deps.signer.signEvent({ kind: CLOSED_RECORD_KIND, created_at: entry.heard, tags: [["d", CLOSED_RECORD_D + entry.order]], content: deps.signer.nip44Encrypt(me, JSON.stringify({ v: 1, ...plain(entry) })) });
    if (countAcknowledgements(await deps.relays.publishAll(record, 6000).catch(() => [])) >= Math.min(2, deps.relays.relayUrls.length)) went.push(entry);
  }
  if (went.length === 0) return;
  await changing(deps, (now) => {
    for (const { order, heard } of went) if (now.get(order)?.heard === heard) now.get(order)!.saved = true;
    return true;
  });
}

/** Join what relays hold (`events`, of this account's) with what this browser holds, and send them what they lack. */
export async function joinClosed(deps: Here & { relays: ReceiptRelays }, events: readonly NostrEvent[]): Promise<HeardPurchase[]> {
  const me = deps.signer.getPublicKey();
  const theirs = new Map<string, HeardPurchase>();
  for (const event of events) {
    const d = event.tags.find((tag) => tag[0] === "d")?.[1];
    if (event.kind !== CLOSED_RECORD_KIND || event.pubkey !== me || typeof d !== "string" || !d.startsWith(CLOSED_RECORD_D) || !verifyNostrEvent(event)) continue;
    try {
      const heard = cleanHeard(JSON.parse(deps.signer.nip44Decrypt(me, event.content)));
      if (heard && heard.order === d.slice(CLOSED_RECORD_D.length) && heard.heard > (theirs.get(heard.order)?.heard ?? 0)) theirs.set(heard.order, heard);
    } catch {
      // Not one of ours.
    }
  }
  const entries = await changing(deps, (now) => {
    let changed = false;
    for (const heard of theirs.values()) {
      if (heard.heard <= (now.get(heard.order)?.heard ?? 0)) continue;
      now.set(heard.order, { ...heard, saved: true });
      changed = true;
    }
    for (const entry of now.values()) {
      const saved = theirs.get(entry.order)?.heard === entry.heard;
      if (saved !== entry.saved) (entry.saved = saved), (changed = true);
    }
    return changed;
  });
  await send(deps, entries).catch(() => {});
  return listed(entries);
}

/**
 * Keep what a service just said. "Closed" is kept where it is new, or says something else than before. "Not closed" is
 * kept only of one that was: of any other there is nothing to say.
 */
export async function hearClosed(deps: Here & { relays: ReceiptRelays }, input: unknown): Promise<HeardPurchase[]> {
  const said = (Array.isArray(input) ? input.slice(0, 500) : []).map(cleanHeard).filter((one): one is HeardPurchase => !!one);
  let any = false;
  const entries = await changing(deps, (now) => {
    for (const one of said) {
      const had = now.get(one.order);
      if (had ? one.heard <= had.heard || JSON.stringify(one.closed) === JSON.stringify(had.closed) : !one.closed) continue;
      now.set(one.order, { ...one, title: one.title || had?.title || "", saved: false });
      any = true;
    }
    return any;
  });
  if (any) await send(deps, entries).catch(() => {});
  return listed(entries);
}
