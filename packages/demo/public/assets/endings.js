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

const sats = (n) => `${n.toLocaleString()} sat${n === 1 ? "" : "s"}`;
/** What left the wallet, fees and all. */
const paidWords = ({ paid, fee }) => (paid ? `Paid ${sats(paid)}${fee > 0 ? `, and ${fee.toLocaleString()} in fees` : ""}.` : "Paid.");
/** What money has gone for. These are never offered again here: the wallet's own screens say what may be tried. */
const MONEY = ["pay", "tip", "buy"];

/**
 * The words, by what was asked: `done`, a few words only, since the place they came from says the rest; `failed`, where it is certain that nothing happened; `unsure`, where it isn't;
 * and `unheard`, where it was sent and no relay has confirmed it, so the very same thing may be sent again.
 */
const WORDS = {
  signin: { done: ({ name }) => (name ? `Signed in as ${name}.` : "Signed in."), failed: "You couldn't be signed in there. Try again?" },
  agents: { done: "Allowed." },
  files: { done: "Allowed." },
  follow: { done: ({ name }) => `You follow ${name || "them"} now.`, failed: "Nothing was changed.", unsure: "We can't tell whether you follow them now. Look before you try again." },
  unfollow: { done: ({ name }) => `You don't follow ${name || "them"} now.`, failed: "Nothing was changed.", unsure: "We can't tell whether you still follow them. Look before you try again." },
  // The site sends it to relays itself: this page knows only that it is signed, and the site says where it went.
  post: { done: "Signed.", failed: "It wasn't posted. Try again?", unsure: "We can't tell whether it was posted. Look before you post it again." },
  look: {
    done: "Your look is changed in every world.",
    failed: "Your look wasn't changed. Try again?",
    unsure: "We can't tell whether your look was changed. Look before you try again.",
    unheard: "Your new look isn't confirmed yet. Try again?"
  },
  item: {
    done: "Published.",
    failed: "Your item wasn't published. Try again?",
    unsure: "We can't tell whether your item was published. Look before you publish it again.",
    unheard: "Your item isn't confirmed yet. Try again?"
  },
  guests: { done: "Signed.", failed: "Your list wasn't changed. Try again?", unsure: "We can't tell whether the world has your new list. Look before you change it again." },
  sign: { done: "Signed.", failed: "It wasn't signed. Try again?", unsure: "We can't tell whether the site has it. Look there before you sign it again." },
  wallet: { done: "Wallet shared.", failed: "No wallet was shared. Try again?" },
  unseal: { done: "Opened.", failed: "It wasn't opened. Try again?" },
  save: { done: "File saved.", failed: "It wasn't saved. Try again?", unsure: "We can't tell whether the site knows it was saved. It's in your files." },
  pick: { done: "File sent.", failed: "The file wasn't sent. Try again?" },
  pay: { done: paidWords, failed: "Nothing was paid. Try again?" },
  tip: { done: paidWords, failed: "Nothing was sent. Try again?" },
  buy: { done: "It's yours.", failed: "Nothing was paid. Try again?" },
  backlog: { done: "The site has it.", failed: "That didn't work. Try again?" },
  bring: { done: "It's at BitPortal.", failed: "Nothing was brought. Try again?" }
};
const plain = (words) => words.replace(/ Try again\?$/u, "");

/**
 * What stands on screen. `how`:
 *   done      it worked: a tick, and it closes by itself, unless `stays` (there is still something for them to do);
 *   failed    it is certain that nothing happened;
 *   unheard   sent, and not confirmed: the same thing may be sent again;
 *   unsure    nobody knows: never offered again;
 *   untold    it was done, and the site couldn't be told.
 * `again`: whether the page can try again. `headset`: read from further away. `said` and `small`: words of its own.
 */
export function endingOf({ what, how, again = false, headset = false, stays = false, said = "", small = "", ...facts }) {
  const known = WORDS[what] ?? {};
  const text = (words) => (typeof words === "function" ? words(facts) : (words ?? ""));
  if (how === "done")
    return {
      tick: true,
      said: said || text(known.done) || "Done.",
      small,
      again: false,
      closeMs: stays ? null : (MONEY.includes(what) ? TICK_PAID_MS : TICK_MS)[headset ? "headset" : "flat"]
    };
  if (how === "untold" && MONEY.includes(what))
    return { tick: false, said: "This was paid, but the site couldn't be told.", small: "Don't pay again: your wallet shows it.", again: false, closeMs: null };
  const may = again && how !== "unsure" && how !== "untold";
  const words =
    said ||
    (how === "untold" ? "The site didn't take it. Ask again from the site." : text(known[how])) ||
    (how === "unsure" ? "We can't tell whether that worked. Look before you try again." : "That didn't work. Try again?");
  return { tick: false, said: may ? words : plain(words), small, again: may, closeMs: null };
}

/**
 * What the site hears where the person closes an ending that isn't a tick (§SW22): that it failed, where nothing was
 * done, or that nobody knows. Never the person's own "no": they said yes. Of money it hears neither from here: null.
 */
export const toldOf = (what, how = "failed") => (MONEY.includes(what) ? null : { ended: how === "failed" ? "failed" : "unsure" });
