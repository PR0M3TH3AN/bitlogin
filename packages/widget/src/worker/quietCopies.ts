/**
 * An account's copies topped up by themselves, for someone who stays signed in and so never passes the re-send of a
 * password sign-in (2026-12-22). Once for each round below, at an opening of BitLogin's own page; and, until BitRelay
 * has shown it holds both copies, once a day for BitRelay alone. Nothing is said, and nothing waits on it.
 *
 * It can do harm in one way: a session a password change elsewhere left behind, sending the old password's copy back
 * to relays that had let it go. So it looks first, and sends nothing where any relay holds a newer record, or where
 * none holds this one any more. The page itself is where those are put right, by the person.
 */
import type { RebroadcastResult, ReplicaHealthResult } from "@bitlogin/core/account";

/** Raised by hand in a version that must send every account's copies again. 1: the lost second copies of 2026-12-22. */
export const COPIES_ROUND = 1;
const HOUR_S = 3600;
const DAY_S = 86_400;

export interface CopiesMark {
  round: number;
  /** When it was last tried, in seconds. */
  at: number;
  /** BitRelay was read back holding both. */
  bitrelay: boolean;
}
export const readCopiesMark = (value: string | undefined | null): CopiesMark => {
  try {
    const m = JSON.parse(value ?? "") as Partial<CopiesMark>;
    return { round: Number(m.round) || 0, at: Number(m.at) || 0, bitrelay: m.bitrelay === true };
  } catch {
    return { round: 0, at: 0, bitrelay: false };
  }
};

export interface QuietCopies {
  mark: CopiesMark;
  save: (mark: CopiesMark) => Promise<unknown>;
  /** The relays its copies go to, null where the person's choice couldn't be read; and which is BitRelay ("" where none). */
  relays: () => Promise<string[] | null>;
  bitrelay: string;
  look: (urls: string[]) => Promise<ReplicaHealthResult>;
  send: (urls: string[]) => Promise<RebroadcastResult>;
  /** Whether this account is still the one signed in here. */
  still: () => boolean;
  now: () => number;
}

export async function topUpCopies(o: QuietCopies): Promise<"not-due" | "stale" | "unsure" | "done"> {
  const everywhere = o.mark.round < COPIES_ROUND;
  const waited = o.now() - o.mark.at;
  if (everywhere ? waited < HOUR_S : o.mark.bitrelay || !o.bitrelay || waited < DAY_S) return "not-due";
  const mark = { ...o.mark, at: Math.floor(o.now()) };
  // Written before anything is asked: a page closed half way, or another tab, doesn't begin again at once.
  await o.save(mark);
  const urls = await o.relays();
  if (!urls) return "unsure";
  const look = await o.look(urls);
  if (look.relays.some((r) => r.credential === "newer" || r.recovery === "newer")) {
    await o.save({ ...mark, round: COPIES_ROUND });
    return "stale";
  }
  const answered = look.relays.filter((r) => r.credential !== "unreachable").length;
  if (look.credentialCurrentCount === 0 || answered < Math.ceil(urls.length / 2)) return "unsure";
  const lacking = look.relays.filter((r) => r.credential !== "current" || r.recovery !== "current").map((r) => r.relayUrl);
  const to = everywhere ? lacking : lacking.filter((url) => url === o.bitrelay);
  if (!o.still()) return "unsure";
  if (to.length > 0) await o.send(to);
  // A relay's "yes" is not a copy: only reading it back is.
  let bitrelay = o.bitrelay !== "" && urls.includes(o.bitrelay) && !lacking.includes(o.bitrelay);
  if (to.includes(o.bitrelay)) {
    const again = (await o.look([o.bitrelay])).relays[0];
    bitrelay = again?.credential === "current" && again.recovery === "current";
  }
  await o.save({ round: COPIES_ROUND, at: Math.floor(o.now()), bitrelay });
  return "done";
}

