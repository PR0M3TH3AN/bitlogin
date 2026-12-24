/**
 * What may be signed for a site where its text is sealed (docs/sign-in-window.md).
 *
 * A note is only opened for an application by what it says it is, so what it says must be true of the text in it. A
 * text that opens with the person's own key goes into a note for a site only where BitLogin sealed it for that site,
 * or where the same record already held it: a list whose public part is changed keeps its private one.
 */
import type { NostrSigner } from "@bitlogin/core/account";
import { verifyNostrEvent, type NostrEvent, type NostrFilter } from "@bitlogin/core/nostr";

interface Note {
  kind: number;
  tags: string[][];
  content: string;
}

const HEX64 = /^[0-9a-f]{64}$/u;
/** Kind 4 is the older scheme, and any other text says so by its ending. The same rule for opening and for signing. */
export const sealSchemeOf = (note: { kind: number; content: string }): "nip04" | "nip44" => (note.kind === 4 || /\?iv=[A-Za-z0-9+/=]+$/u.test(note.content) ? "nip04" : "nip44");
const firstP = (tags: string[][]): string | undefined => tags.find((t) => t[0] === "p" && typeof t[1] === "string")?.[1];

/** The one record a note replaces, by kind and "d". Null for a note that replaces nothing, or that names two. */
function recordOf({ kind, tags }: Note): { kind: number; d: string | null } | null {
  const ds = [...new Set(tags.filter((t) => t[0] === "d" && typeof t[1] === "string").map((t) => t[1]!))];
  if (kind === 0 || kind === 3 || (kind >= 10000 && kind < 20000)) return { kind, d: null };
  return kind >= 30000 && kind < 40000 && ds.length === 1 ? { kind, d: ds[0]! } : null;
}

export function createSealedText() {
  /** Texts known to be in a record of theirs already: the record, who its text is sealed to, and the text. */
  let held = new Set<string>();
  const keyOf = (note: Note, me: string, peer: string): string | null => {
    const record = recordOf(note);
    return record ? JSON.stringify([me, record.kind, record.d, peer, note.content]) : null;
  };
  const keep = (key: string): void => {
    if (held.size >= 200) held = new Set();
    held.add(key);
  };
  return {
    clear: (): void => held.clear(),
    /** A note of theirs that was just opened for an application: its text may stay in that record. */
    opened(event: NostrEvent, me: string, peer: string): void {
      const key = event.pubkey === me ? keyOf(event, me, peer) : null;
      if (key) keep(key);
    },
    /**
     * Whether this note may be signed for `site` (null where the site isn't known). `find` asks the person's relays,
     * and only for a record whose text isn't known here. Where they don't answer, it may not.
     */
    async may(signer: NostrSigner, site: string | null, note: Note, find: (filter: NostrFilter) => Promise<NostrEvent[]>): Promise<boolean> {
      if (!note.content) return true;
      const me = signer.getPublicKey();
      const p = firstP(note.tags);
      const scheme = sealSchemeOf(note);
      for (const peer of new Set([...(p && HEX64.test(p) ? [p] : []), me])) {
        if (signer.whoseSeal(site, peer, note.content, scheme) !== "another's") continue;
        const key = keyOf(note, me, peer);
        const record = recordOf(note);
        if (site === null || !key || !record) return false;
        if (held.has(key)) continue;
        const found = await find({ kinds: [record.kind], authors: [me], ...(record.d === null ? {} : { "#d": [record.d] }), limit: 4 }).catch(() => []);
        const same = found.some((event) => event.pubkey === me && event.content === note.content && (peer === me || firstP(event.tags) === peer) && keyOf(event, me, peer) === key && verifyNostrEvent(event));
        if (!same) return false;
        keep(key);
      }
      return true;
    }
  };
}
