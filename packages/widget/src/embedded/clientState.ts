/** What the client makes of two of the signer's answers (client.ts, `BitLoginClientState`): how long, and whether more is to be asked. */

/**
 * Whether the page, loaded again, is signed in again. `stays` is said only of someone signed in with no Allow, for whom
 * nothing is written, so `remembered` alone would read as "this visit": true, or false where it isn't known (their lock is
 * on). Then nothing is said, as from a signer too old to say.
 */
export const howLong = (d: { remembered?: unknown; stays?: unknown }): { remembered?: boolean } =>
  typeof d.stays === "boolean" ? (d.stays ? { remembered: true } : {}) : typeof d.remembered === "boolean" ? { remembered: d.remembered } : {};

/** Allowed here before, but for less than is wanted now. Never of a guest, who allowed nothing and only isn't signed in. */
export const heldForLess = (unlocked: boolean, enough: boolean, d: { guest?: unknown }): { needsMore?: true } =>
  unlocked && !enough && d.guest !== true ? { needsMore: true } : {};
