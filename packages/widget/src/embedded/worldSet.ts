/**
 * The set a headset's offer carries, from what a world's signers answered (docs/pair-a-headset.md P1, 2026-12-11).
 *
 * A world may hold two signers at BitLogin's address: its application's client, which says the application's set, and
 * the kit's world signer beside it, which says none. The set is the application's, for the site, whichever frame the
 * grant goes to. A frame just made may not have heard its world yet: it answers having said nothing at all. Only then
 * is it worth asking again before the offer goes out; a page whose signers have each said what they are (a family, its
 * what more it may do) and no set has none coming, and is not kept waiting.
 */
import { mayHold, type AppPermissions } from "./permissions.js";

/** What a signer frame answered, as `readHandoffMessage` gives it: only what this reads. */
export interface FrameSaid {
  readonly world: string;
  readonly wants?: AppPermissions;
  readonly guest?: true;
  readonly family?: true;
  readonly more?: readonly unknown[];
  readonly has?: readonly unknown[];
  readonly turnedDown?: boolean;
}

/**
 * "set": one of this world's signers said a set this site may hold (the first such). "wait": none has, but one of them
 * has said nothing yet, so its world may still say one. "none": nothing is coming.
 */
export type WorldSetNow = { readonly t: "set"; readonly set: AppPermissions } | { readonly t: "wait" } | { readonly t: "none" };

/**
 * `unheard`: how many of the page's frames have not answered at all yet. A signer just made may not have (2026-12-14,
 * the forced order: a client whose answers came late was not counted, and nothing was waited for). Another site's frame
 * never answers, so a page with one waits the time given, and no longer.
 */
export function worldSetNow(world: string, answers: readonly FrameSaid[], unheard = 0): WorldSetNow {
  const ours = answers.filter((a) => a.world === world);
  for (const a of ours) if (a.wants && mayHold(world, a.wants)) return { t: "set", set: a.wants };
  // A guest is not a word from the world: every frame at this address takes up the site's guest kept here, whether or
  // not its world has spoken to it. What the world said is its family, what more it may do, or a set.
  const silent = ours.some((a) => !a.wants && !a.family && !a.turnedDown && !(a.more?.length) && !(a.has?.length));
  return silent || unheard > 0 ? { t: "wait" } : { t: "none" };
}
