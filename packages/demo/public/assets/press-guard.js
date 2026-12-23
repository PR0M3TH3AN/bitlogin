// A press sooner than a person could have read a question was meant for the page behind it, and doesn't count
// (docs/sign-in-window.md). Until it does, the buttons it is about stand slightly faded (connect.css): a press that
// comes too early is seen to be early, and is never kept and carried out later.
export const TOO_SOON_MS = 900;

/** The latest showing of each element: an earlier one's end leaves it alone. */
const turns = new WeakMap();
/**
 * These stand faded until a press on them counts: TOO_SOON_MS from `at`, the very moment their own handler counts from.
 * With `at` Infinity they stand so until this is called again.
 * For the eye alone. Nothing is disabled and no attribute a screen reader reads is set: a press is still theirs to try.
 */
export function showHeld(at, ...elements) {
  for (const element of elements) {
    const turn = {};
    turns.set(element, turn);
    element.dataset.held = "";
    const look = () => {
      if (turns.get(element) !== turn) return;
      const left = at + TOO_SOON_MS - performance.now();
      // Never at full before its press counts: a timer may come a little early.
      if (left === Infinity) return;
      if (left > 0) return void setTimeout(look, Math.ceil(left));
      delete element.dataset.held;
    };
    look();
  }
}
