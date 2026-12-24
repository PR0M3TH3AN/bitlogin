// What closing or reloading this page now would lose. BitBrowser asks before it closes a page of its menu
// (`agents-holds/1`), and a new release asks before it loads this page anew (release.js). One word, or nothing: never an
// amount, a name or a file.
//   paying   money may be on its way
//   sending  a file, or a change to the files, is being fetched or saved
//   words    something is typed that was not saved
const MENU = "https://menu.bitbrowser.invalid";
const work = new Set();
let paying = () => false;
let typed = () => false;

/** Asked at every question: whether money is on its way from this page. */
export const paysWhile = (say) => void (paying = say);
/** Asked at every question: whether something typed would be lost. */
export const typedWhile = (say) => void (typed = say);
/** Follow one piece of work until it is over, however it ends. Gives the same promise back. */
export const sendingUntil = (promise) => {
  const one = {};
  work.add(one);
  const over = () => work.delete(one);
  promise.then(over, over);
  return promise;
};
export const holds = () => (paying() ? "paying" : work.size ? "sending" : typed() ? "words" : "");

/**
 * Answer BitBrowser, also while this page is hidden: that is when it asks. Only the browser itself can send a message
 * with no page as its source. A page that opened this one is never answered.
 */
export function answerHolds() {
  addEventListener("message", (event) => {
    if (event.origin !== MENU || event.source !== null || !event.isTrusted || window.top !== window || window.opener) return;
    if (event.data !== "agents-holds/1" || event.ports.length !== 1) return;
    event.ports[0].postMessage(holds());
  });
}
