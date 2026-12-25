// A press sooner than a person could have read a question was meant for the page behind it, and doesn't count
// (docs/sign-in-window.md). Until it does, the buttons it is about stand slightly faded (connect.css): a press that
// comes too early is seen to be early, and is never kept and carried out later.
export const TOO_SOON_MS = 900;

/** When the finger, the mouse or the trigger last went down, and when it was let go: a press follows that at once. */
let downAt = null;
let upAt = Infinity;
/** A tap's press may come a moment after the finger is gone. Later than this it began by itself. */
const FOLLOWS_MS = 700;
/** The press being answered: when it began, and what was pressed. */
let press = null;
if (typeof addEventListener === "function") {
  addEventListener("pointerdown", () => ((downAt = performance.now()), (upAt = Infinity)), true);
  // Let go beside it, or taken over by a scroll: whatever comes next began by itself.
  addEventListener("pointercancel", () => (downAt = null), true);
  addEventListener("pointerup", () => (upAt = performance.now()), true);
  addEventListener(
    "click",
    (e) => {
      // By keyboard or a screen reader nothing goes down first: such a press counts by its own time.
      const now = performance.now();
      const mine = { began: e.detail === 0 || downAt === null || now - upAt > FOLLOWS_MS ? now : downAt, on: e.composedPath()[0] };
      if (e.detail !== 0) downAt = null;
      press = mine;
      setTimeout(() => press === mine && (press = null), 0);
    },
    true
  );
}
/**
 * Whether the press being answered counts, for what was shown at `at`: it began, and so ended, long enough after. One
 * held from before, and let go later, was meant for what stood there before. One that doesn't count is seen not to, on
 * the button itself, and is forgotten.
 */
export function pressCounts(at) {
  if ((press?.began ?? performance.now()) - at >= TOO_SOON_MS) return true;
  const button = press?.on?.closest?.("button");
  if (button && button.dataset.early === undefined) {
    button.dataset.early = "";
    setTimeout(() => delete button.dataset.early, 260);
  }
  return false;
}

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
