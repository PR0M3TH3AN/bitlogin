/**
 * One question of a page at a time, where money or a note is at stake (docs/sign-in-window.md §SW20): it is finished in
 * BitLogin's window before the next is put. A second one is refused as "open" for as long as the first stands there.
 */
import { ASK_WAIT_MS, type Asked, type HowItStands, type PutAway } from "./policy.js";

/** What a second question may not end. Anything else is ended by the next, as before: nothing of it is lost. */
const KEPT: readonly Asked["what"][] = ["pay", "tip", "buy", "sign", "post"];
/** The latest a payment may begin, after the question: a page's client stops waiting soon after ASK_WAIT_MS. */
export const BEGIN_WITHIN_MS = ASK_WAIT_MS - 30_000;

export interface Standing {
  what: Asked["what"];
  /** When it was asked, in milliseconds. */
  at: number;
  /** BitLogin's window or panel that was told of it. A browser says of any window whether it is closed. */
  shownIn?: { readonly closed?: boolean } | null;
  /** That window read as open when it was shown the question. One that a browser shows some other way may never do so. */
  seenOpen?: boolean;
  /** That is a window of its own, and not a panel: a client may take its panel out of the page and put it back. */
  ownWindow?: boolean;
  /** The person pressed, and money may be on its way. */
  begun?: boolean;
}
const isShown = (q: Standing): boolean => !!q.shownIn && q.shownIn.closed !== true;

/** How long a press waits for the page's signer. Long, for a slow phone: it has answered this window once already. */
export const BEGIN_WAIT_MS = 15_000;
/** How long BitLogin's window has to say it is there. A press on a page opens a window for only a moment after it. */
export const THERE_MS = 700;
/**
 * How often it is asked before it counts as gone. Once pressed, money may be on its way in a window that is only slow:
 * it is asked four times. One after another, each with its own THERE_MS: a page held up once uses up only one.
 */
export const asksOf = (q: Standing | null): number => (q?.begun ? 4 : 1);
/** The first answer of up to `times` tries, or null. Counted anew after each: it may be pressed during the first. */
export const firstOf = async <T>(times: () => number, ask: () => Promise<T | null>): Promise<T | null> => {
  let said: T | null;
  let tries = 0;
  do said = await ask();
  while (said === null && ++tries < times());
  return said;
};
/** For a page whose client doesn't know these reasons, and shows words where it is given some. */
export const OPEN_WORDS = "Finish what's open in BitLogin first.";
/** The panel was put away while it pays: there is nothing on screen to finish. */
export const PAYING_WORDS = "A payment is still on its way. Try again in a moment.";
export const UNCLEAR_WORDS = "This may have been paid. Check your wallet before you try again.";
const MONEY: readonly Asked["what"][] = ["pay", "tip", "buy"];
/** What the page is told of a question that was pressed, where how it ended isn't known. */
export const unclear = (what: Asked["what"]) => ({ why: "unclear" as const, ...(MONEY.includes(what) ? { words: UNCLEAR_WORDS } : {}) });
/** What the page is told where they said yes and it didn't come to that (§SW22). Of money, nothing: only what is certain is said of it. */
export const endedAs = (what: Asked["what"], ended?: "failed" | "unsure") => (!ended || MONEY.includes(what) ? {} : { why: ended === "failed" ? ("failed" as const) : ("unclear" as const) });
/**
 * What the page is told of a question that came too soon after its earlier ones (ASK_LIMITS). The person was never
 * asked, so it is certain that nothing was paid. `waitMs`: until it may ask again.
 */
export const askedTooOften = (what: string, waitMs: number) => {
  const minutes = Math.ceil(waitMs / 60_000);
  const paid = [...MONEY, "walletSend"].includes(what);
  return { why: "slow" as const, ...(paid ? { words: `This was asked too often just now. Nothing was paid. Try again in ${minutes > 1 ? `${minutes} minutes` : "a minute"}.` } : {}) };
};

/** Whether this question holds up the next one. One nobody was shown, or whose window was closed, doesn't. */
export const holdsUp = (q: Standing | null): boolean => !!q && KEPT.includes(q.what) && isShown(q);

/** Until when a payment for it may begin, by this computer's clock: its window is told, so that it offers none after. */
export const payBy = (q: Standing | null): number | null => (q && MONEY.includes(q.what) ? q.at + BEGIN_WITHIN_MS : null);

/** Whether a payment for it may begin now: only from the window it was shown in, and while the page still waits. */
export const mayBegin = (q: Standing | null, from: unknown, now: number): boolean => !!q && q.shownIn === from && now - q.at <= BEGIN_WITHIN_MS;

/** Its time is up, but it was pressed and its window is still there: how it ends is still to be heard. */
export const waitsOn = (q: Standing | null): boolean => !!q?.begun && isShown(q);

/** How often a page's signer looks whether the window its question is shown in was closed. */
export const CLOSED_LOOK_MS = 400;
/**
 * The window was closed on its question, and nothing had been pressed that may move money: the person's "not now", said
 * to the page at once. Never for a panel, nor for a window that never
 * read as open: that says nothing of the person. Nor for a site's own folder: the site is told of that by its state, and
 * the question stands, so that the next press puts the same one and not another (ASK_LIMITS). Seen closed twice, one look apart: an answer given just before it closed is heard first.
 */
export const closedOn = (q: Standing | null, seenBefore: boolean): "no" | "look again" | null => (!q || q.begun || q.what === "files" || !q.ownWindow || !q.seenOpen || q.shownIn?.closed !== true ? null : seenBefore ? "no" : "look again");

/**
 * The page asked for its question to be put away. Its window decides, since only it knows whether Pay was just pressed:
 * `how` is what it said, and null where it said nothing in time. `drop`: what is left to do here, where the window hasn't
 * answered the question itself. A no only where nothing can have been pressed: it was never shown, or its window was
 * seen open and then closed. Either way no payment begins for it any more (`mayBegin`), however late the window wakes.
 */
export const putAwayOn = (q: Standing | null, how: HowItStands | null): { how: PutAway; drop: "no" | "unclear" | null } => {
  if (!q) return { how: "none", drop: null };
  if (how === "paying" || q.begun) return { how: "paying", drop: null };
  return { how: "closed", drop: !q.shownIn || (q.ownWindow && q.seenOpen && q.shownIn.closed === true) ? "no" : "unclear" };
};

/** What the next question's page is told, by how the earlier one stands in its window. Null: it holds nothing up. */
export const heldUpWords = (how: HowItStands | null): string | null => (how === "shown" ? OPEN_WORDS : how === "paying" ? PAYING_WORDS : null);
