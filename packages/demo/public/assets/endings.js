// How every question in BitLogin's windows ends (docs/sign-in-window.md §SW22). One place: a question says what came of
// it, and this says what the person sees: a tick or not, which words, which buttons, and when it closes by itself.
//
// A yes that worked closes by itself. Anything else stays until the person has read it. "Try again" is there only where
// pressing it can't do the thing twice.

/**
 * How long a tick stands before the window closes, counted from when it is in sight: at a desk and on a phone, and in a
 * headset, where the eyes have further to go. A payment's stands longer. Judged, not measured.
 */
export const TICK_MS = { flat: 1200, headset: 2000 };
export const TICK_PAID_MS = { flat: 2500, headset: 3000 };
/** One with a second line worth reading. */
export const TICK_READ_MS = 4000;

const sats = (n) => `${n.toLocaleString()} sat${n === 1 ? "" : "s"}`;
/** What left the wallet, fees and all. */
const paidWords = ({ paid, fee }) => (paid ? `Paid ${sats(paid)}${fee > 0 ? `, and ${fee.toLocaleString()} in fees` : ""}.` : "Paid.");
const UNKNOWN_THERE = "This site doesn't know it yet.";
/** Where it went: the site's name as BitLogin knows it by its address, or that address. */
const sentWords = ({ to }) => (to ? `Sent to ${to}.` : "Sent.");
/** What money has gone for. These are never offered again here: the wallet's own screens say what may be tried. */
const MONEY = ["pay", "tip", "buy"];

/**
 * The words, by what was asked: `done`, a few words only, since the place they came from says the rest; `failed`, where it is certain that nothing happened; `unsure`, where it isn't;
 * and `unheard`, where it was sent and no relay has confirmed it, so the very same thing may be sent again.
 */
const WORDS = {
  signin: { done: ({ name }) => (name ? `Signed in as ${name}.` : "Signed in."), failed: "Signing in didn't work. The site didn't answer." },
  agents: { done: "Allowed.", failed: "Nothing was allowed.", unheard: "We sent your yes, but heard nothing back.", untold: `It's allowed. ${UNKNOWN_THERE}` },
  files: { done: "Allowed.", failed: "Nothing was allowed.", unheard: "We sent your yes, but heard nothing back.", untold: `It's allowed. ${UNKNOWN_THERE}` },
  // These the site sends out itself, once it has them signed: what came of them is the site's to say.
  follow: { done: sentWords, failed: "Nothing was changed.", unsure: "We can't tell whether you follow them now. Look at your list first.", untold: "Nothing was changed. Try again from the site." },
  unfollow: { done: sentWords, failed: "Nothing was changed.", unsure: "We can't tell whether you still follow them. Look at your list first.", untold: "Nothing was changed. Try again from the site." },
  post: { done: sentWords, failed: "It wasn't posted.", unsure: "We can't tell whether it was posted. Look at your posts first: it may be there.", untold: "It wasn't posted. Try again from the site." },
  remove: { done: sentWords, failed: "Nothing was deleted.", unsure: "We can't tell whether it was deleted. Look at your posts first: it may be gone.", untold: "Nothing was deleted. Try again from the site." },
  guests: { done: sentWords, failed: "Your list wasn't changed.", unsure: "We can't tell whether the world has your new list. Look at your list first.", untold: "Nothing was changed. Try again from the site." },
  sign: { done: "Signed.", failed: "It wasn't signed.", unsure: "We can't tell whether the site has it. Look there first.", untold: "The site didn't get it. Try again from the site." },
  // These BitLogin does itself: done is done, whether or not the site has heard.
  look: {
    done: "Your look is changed in every world.",
    failed: "Your look wasn't changed.",
    unsure: "We can't tell whether your look was changed. Look at yourself in a world first.",
    unheard: "We sent your look, but heard nothing back.",
    untold: `Your look is changed. ${UNKNOWN_THERE}`
  },
  item: {
    done: "Published.",
    failed: "Your item wasn't published.",
    unsure: "We can't tell whether your item was published. Look at your items first: it may be there.",
    unheard: "We sent your item, but heard nothing back.",
    untold: `Published. ${UNKNOWN_THERE}`
  },
  save: { done: "File saved.", failed: "It wasn't saved.", untold: "The file is in your files. This site didn't get it." },
  wallet: { done: "Wallet shared.", failed: "No wallet was shared.", untold: "No wallet was shared. Try again from the site." },
  unseal: { done: "Opened.", failed: "It wasn't opened.", untold: "It wasn't opened. Try again from the site." },
  pick: { done: "File sent.", failed: "The file wasn't sent.", untold: "The file wasn't sent. Try again from the site." },
  pay: { done: paidWords, failed: "Nothing was paid." },
  tip: { done: paidWords, failed: "Nothing was sent." },
  buy: { done: (facts) => (facts.paid ? `${paidWords(facts)} It's yours.` : "It's yours."), failed: "Nothing was paid." },
  backlog: { done: sentWords, failed: "That didn't work.", untold: "The site didn't get the answer. Look there first." },
  bring: { done: "Your account is at BitPortal now.", failed: "Nothing was brought." }
};
/** What is done here, and stays done where the site says nothing: known, however silent the site. */
const DONE_HERE = ["look", "item", "save", "agents", "files"];
/** How it ended, by what the site's signer said of the answer: yes, no, or nothing in time (null). */
export const heardAs = (what, ok) => (ok ? "done" : ok === false || MONEY.includes(what) || DONE_HERE.includes(what) ? "untold" : "unsure");

/**
 * What stands on screen. `how`:
 *   done      it worked: a tick, and it closes by itself, unless `stays` (there is still something for them to do);
 *   failed    it is certain that nothing happened;
 *   unheard   sent, and not confirmed: the same thing may be sent again;
 *   unsure    nobody knows: never offered again;
 *   untold    it was done, and the site couldn't be told.
 * `again`: whether the page can try again; back comes the button's words, or none. `longer`: there is a second line to read. `headset`: read from further away. `said` and `small`: words of its own.
 */
export function endingOf({ what, how, again = false, headset = false, stays = false, longer = false, said = "", small = "", ...facts }) {
  const known = WORDS[what] ?? {};
  const text = (words) => (typeof words === "function" ? words(facts) : (words ?? ""));
  if (how === "done")
    return {
      tick: true,
      said: said || text(known.done) || "Done.",
      small,
      again: "",
      closeMs: stays ? null : longer ? TICK_READ_MS : (MONEY.includes(what) ? TICK_PAID_MS : TICK_MS)[headset ? "headset" : "flat"]
    };
  if (how === "untold" && MONEY.includes(what))
    return { tick: false, said: "This was paid, but the site couldn't be told.", small: "Don't pay again: your wallet shows it.", again: "", closeMs: null };
  const words = said || text(known[how]) || (how === "unsure" ? "We can't tell whether that worked." : how === "untold" ? "The site didn't answer." : "That didn't work.");
  return { tick: false, said: words, small, again: !again || how === "unsure" || how === "untold" ? "" : how === "unheard" ? "Send again" : "Try again", closeMs: null };
}

/**
 * What the site hears where the person closes an ending that isn't a tick (§SW22): that it failed, where nothing was
 * done, or that nobody knows. Never the person's own "no": they said yes. Of money it hears neither from here: null.
 */
export const toldOf = (what, how = "failed") => (MONEY.includes(what) ? null : { ended: how === "failed" ? "failed" : "unsure" });

/** The wallet, at this address's own page: to look what became of a payment. It is handed nothing of the question. */
export const openWalletPage = () => void window.open(new URL("/connect/#wallet", location.origin).href, "_blank", "noopener");
/** What was bought, the same way. */
export const openPurchasesPage = () => void window.open(new URL("/connect/#purchases", location.origin).href, "_blank", "noopener");
