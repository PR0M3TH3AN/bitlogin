/**
 * What may be signed for a site where its text is sealed, and what may be opened for it (docs/sign-in-window.md).
 *
 * A note is only opened for an application by what it says it is, so what it says must be true of the text in it. A
 * sealed text goes into a note for a site only where BitLogin sealed it for that site, or where the same record already
 * held it: a list whose public part is changed keeps its private one.
 *
 * What is looked for is exactly what `appDecryptEvent` would open, by the same two functions: the whole content of a
 * note, in one of the two schemes. A sealed text with anything around it, in pieces, in a tag or inside other words is
 * opened by nothing here, so it is the words it is.
 */
import type { NostrSigner } from "@bitlogin/core/account";
import { isNip04Form } from "@bitlogin/core/crypto";
import { verifyNostrEvent, type NostrEvent, type NostrFilter } from "@bitlogin/core/nostr";

interface Note {
  kind: number;
  tags: string[][];
  content: string;
}
type Scheme = "nip04" | "nip44";

const HEX64 = /^[0-9a-f]{64}$/u;
/** The most people of a note's "p" tags whose key a text is tried with, to know it as the site's own. */
const PEOPLE = 8;
/** Kind 4 is the older scheme, and any other text says so by its ending. The same rule for opening and for signing. */
export const sealSchemeOf = (note: { kind: number; content: string }): Scheme => (note.kind === 4 || /\?iv=[A-Za-z0-9+/=]+$/u.test(note.content) ? "nip04" : "nip44");
const people = (tags: string[][]): string[] => tags.filter((t) => t[0] === "p" && typeof t[1] === "string").map((t) => t[1]!);
/** Who `readPeersFor` opens a note of their own against, before their own key. */
const firstPerson = (tags: string[][]): string => ((p) => (p !== undefined && HEX64.test(p) ? p : ""))(people(tags)[0]);

const opens = (signer: NostrSigner, peer: string, content: string, scheme: Scheme): boolean => {
  try {
    void (scheme === "nip04" ? signer.nip04Decrypt(peer, content) : signer.nip44Decrypt(peer, content));
    return true;
  } catch {
    return false;
  }
};

/** The one record a note replaces, by kind and "d". Null for a note that replaces nothing, or that names two. */
function recordOf({ kind, tags }: Note): { kind: number; d: string | null } | null {
  const ds = [...new Set(tags.filter((t) => t[0] === "d" && typeof t[1] === "string").map((t) => t[1]!))];
  if (kind === 0 || kind === 3 || (kind >= 10000 && kind < 20000)) return { kind, d: null };
  return kind >= 30000 && kind < 40000 && ds.length === 1 ? { kind, d: ds[0]! } : null;
}

/** The records of an ecash wallet (NIP-60). An application shown "read the money in your wallet" reads them there. */
const WALLET_KINDS: readonly number[] = [7374, 7375, 7376, 17375];

/**
 * Whether an opened text is one of BitLogin's own records: the wallet's keys, money and history, sats being added, the folders and the
 * keys of private files, receipts, settings, what was taken back, a world's saves. By what each is written with.
 */
export function isOwnRecord(text: string): boolean {
  let read: unknown;
  try {
    read = JSON.parse(text);
  } catch {
    return false;
  }
  if (Array.isArray(read)) {
    const rows = new Set(read.filter(Array.isArray).map((row: unknown[]) => row[0]));
    return rows.has("privkey") || (rows.has("direction") && rows.has("amount")) || (rows.has("mint") && rows.size === 1);
  }
  if (!read || typeof read !== "object") return false;
  const r = read as Record<string, unknown>;
  const inside = (value: unknown): Record<string, unknown> => (value && typeof value === "object" ? (value as Record<string, unknown>) : {});
  const only = (...names: string[]): boolean => names.every((name) => name in r) && Object.keys(r).every((name) => name === "v" || names.includes(name));
  return (
    ("mint" in r && (Array.isArray(r.proofs) || Array.isArray(r.outputs) || ("quote" in r && "invoice" in r))) ||
    Array.isArray(inside(r.folder).files) ||
    "autoPaySats" in inside(r.settings) ||
    ("limitSats" in r && "orders" in r) ||
    only("event", "title", "via") ||
    only("relay", "on", "at") ||
    only("stopped", "added", "left", "at") ||
    only("world", "slot", "data") ||
    ("all_before" in r && "sites" in r) ||
    (only("apps") && Array.isArray(r.apps) && r.apps.every((app) => "site" in inside(app) && "at" in inside(app))) ||
    // What was allowed by site (siteYes.ts), whatever a later BitLogin keeps beside it.
    ["agents", "files"].some((part) => Object.entries(inside(r[part])).some(([site, said]) => /^https?:\/\//u.test(site) && "on" in inside(said) && "at" in inside(said)))
  );
}

export function createSealedText() {
  /** Texts sealed here for a site a moment ago: signed for it without another look. */
  let made = new Set<string>();
  /** Texts known to be in a record of theirs already: whose record, which, and the text. And who it named first. */
  let held = new Map<string, Set<string>>();
  const keyOf = (note: Note, me: string): string | null => {
    const record = recordOf(note);
    return record ? JSON.stringify([me, record.kind, record.d, note.content]) : null;
  };
  const keep = (key: string, person: string): void => {
    if (held.size >= 200) held = new Map();
    held.set(key, (held.get(key) ?? new Set()).add(person));
  };
  return {
    clear(): void {
      made.clear();
      held.clear();
    },
    sealed(site: string, content: string): void {
      if (made.size >= 200) made = new Set();
      made.add(JSON.stringify([site, content]));
    },
    /**
     * Whether what was just opened may be handed to `site`. One of BitLogin's own records never is, whatever note it
     * lies in and whoever signed that when: only the wallet's own kinds, for a set that names them, or a text the site
     * had sealed itself. `peer` is whose key opened it: what somebody else sealed to them is no record of BitLogin's.
     */
    mayRead(signer: NostrSigner, site: string, event: NostrEvent, peer: string, text: string): boolean {
      const me = signer.getPublicKey();
      if (peer === me && isOwnRecord(text) && !WALLET_KINDS.includes(event.kind) && !signer.sealedUnder(site, me, event.content, sealSchemeOf(event))) return false;
      // Its text may stay in that record.
      const key = event.pubkey === me ? keyOf(event, me) : null;
      if (key) keep(key, firstPerson(event.tags));
      return true;
    },
    /**
     * Whether this note may be signed for `site` (null for a site that isn't an application: nothing is sealed for
     * one). `find` asks the person's relays for the record it replaces. Where they don't answer, it may not.
     *
     * A text in the older scheme is judged by its form alone, never by whether it opens: a site could change a text it
     * found and learn from the answers what is in it. So one it didn't have sealed is always looked for on relays.
     */
    async may(signer: NostrSigner, site: string | null, note: Note, peers: readonly string[], find: (filter: NostrFilter) => Promise<NostrEvent[]>): Promise<boolean> {
      const { content, tags } = note;
      if (typeof content !== "string") return false;
      if (!content) return true;
      const scheme = sealSchemeOf(note);
      const older = scheme === "nip04";
      // Most notes are plain words, told apart before any key is worked out.
      if (older ? !isNip04Form(content) : !/^[A-Za-z0-9+/]+=*$/u.test(content)) return true;
      if (older && site === null) return false;
      const me = signer.getPublicKey();
      const person = firstPerson(tags);
      if (!older && ![...(person ? [person] : []), me].some((peer) => opens(signer, peer, content, scheme))) return true;
      if (site === null) return false;
      if (made.has(JSON.stringify([site, content]))) return true;
      const readers = new Set([me, ...people(tags).filter((p) => HEX64.test(p)).slice(0, PEOPLE), ...peers]);
      if ([...readers].map((peer) => signer.sealedUnder(site, peer, content, scheme)).some(Boolean)) return true;

      const [record, key] = [recordOf(note), keyOf(note, me)];
      if (!record || !key) return false;
      if (!held.has(key)) {
        const found = await find({ kinds: [record.kind], authors: [me], ...(record.d === null ? {} : { "#d": [record.d] }), limit: 4 }).catch(() => []);
        for (const event of found) if (event.pubkey === me && keyOf(event, me) === key && verifyNostrEvent(event)) keep(key, firstPerson(event.tags));
      }
      const named = held.get(key);
      if (!named) return false;
      // The very text is in that record. Named after somebody else now, it could be opened with a key it wasn't there:
      // so only where it stays with the same person, or is theirs alone.
      return !person || named.has(person) || opens(signer, me, content, scheme);
    }
  };
}
