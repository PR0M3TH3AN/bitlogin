/**
 * Each event's signature checked once in a page (2026-12-09). Relays return the same events again and again: one
 * copy from each relay, and every one again at every read, so a wallet on relays that keep deleted records paid a
 * signature check for each copy of its whole history at every opening (`docs/locked-tokens.md` LT0).
 *
 * - The id is always recomputed from the event's content and compared with the event's id. Only the signature check
 *   is skipped, and only for an id that has passed one in this page.
 * - What is handed on is the first copy that passed, never a later copy. A later copy with another signature is
 *   dropped: nothing stored or sent on carries a signature that wasn't checked.
 * - Kept in memory only, per page (or worker), bounded, the oldest forgotten first.
 * - Frozen when kept, its tags too (2026-12-09): every caller is handed the same object, so a caller that changed it
 *   would change what the next is handed, unchecked.
 */
import { nostrEventIdMatches, nostrSignatureValid, type NostrEvent } from "./event.js";

/** How many checked events a page keeps: well past one wallet's or account's reading, and small in memory. */
export const CHECKED_KEPT = 5000;

export interface CheckedOnce {
  /** The event as first checked, or null where it isn't a valid event, or its id was checked with another signature. */
  check(event: unknown): NostrEvent | null;
  /** How many are kept now. */
  size(): number;
}

export function createCheckedOnce(opts: { kept?: number; signatureValid?: (event: NostrEvent) => boolean } = {}): CheckedOnce {
  const most = opts.kept ?? CHECKED_KEPT;
  const signatureValid = opts.signatureValid ?? nostrSignatureValid;
  const checked = new Map<string, NostrEvent>();
  return {
    check(event: unknown): NostrEvent | null {
      if (!nostrEventIdMatches(event)) return null;
      const first = checked.get(event.id);
      if (first) return first.sig === event.sig ? first : null;
      if (!signatureValid(event)) return null;
      // A copy of its own, frozen: what the relay sent may still be held, and changed, by whoever passed it here.
      const kept = Object.freeze({ ...event, tags: Object.freeze(event.tags.map((tag) => Object.freeze([...tag]))) }) as NostrEvent;
      checked.set(event.id, kept);
      // A Map keeps the order things were put in: the first is the oldest.
      while (checked.size > most) checked.delete(checked.keys().next().value!);
      return kept;
    },
    size: () => checked.size
  };
}

/** This page's own. */
export const checkedOnce: CheckedOnce = createCheckedOnce();
