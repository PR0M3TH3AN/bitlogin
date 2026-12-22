/**
 * A redraw replaces every button on the screen, and a press begun on a button that is replaced before it is let go of is
 * lost: no click is ever sent, and nothing says so. Someone who pressed "Sign out" then stays signed in. So a redraw the
 * person didn't ask for (a name that arrived) waits until a press in hand is over: a finger, a mouse, or the space bar,
 * whose click comes as it is let go of. Enter's comes at once.
 */
export interface HeldPress {
  /** Draw now, or as soon as the press in hand is over. Only the latest waiting redraw is kept: each draws it all. */
  redraw(draw: () => void): void;
  stop(): void;
}

/** From letting go to the click: a touch screen may send it a moment later. */
const SETTLE_MS = 50;
/** A press whose end is never heard of (let go of outside the window) holds nothing up for longer than this. */
const LONGEST_MS = 2000;

export function watchPresses(root: EventTarget, page: EventTarget): HeldPress {
  let holding = false;
  let waiting: (() => void) | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const over = () => {
    holding = false;
    const draw = waiting;
    waiting = null;
    draw?.();
  };
  const freeIn = (ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(over, ms);
  };
  const down = () => {
    holding = true;
    freeIn(LONGEST_MS);
  };
  const up = () => {
    if (holding) freeIn(SETTLE_MS);
  };
  const space = (e: Event) => (e as KeyboardEvent).key === " " && !(e as KeyboardEvent).repeat;
  const keyDown = (e: Event) => {
    if (space(e)) down();
  };
  const keyUp = (e: Event) => {
    if (space(e)) up();
  };
  root.addEventListener("pointerdown", down);
  root.addEventListener("keydown", keyDown);
  page.addEventListener("keyup", keyUp, true);
  // On the page, not the widget: the finger may have moved off it.
  page.addEventListener("pointerup", up, true);
  page.addEventListener("pointercancel", up, true);
  return {
    redraw: (draw) => {
      if (holding) waiting = draw;
      else draw();
    },
    stop: () => {
      clearTimeout(timer);
      holding = false;
      waiting = null;
      root.removeEventListener("pointerdown", down);
      root.removeEventListener("keydown", keyDown);
      page.removeEventListener("keyup", keyUp, true);
      page.removeEventListener("pointerup", up, true);
      page.removeEventListener("pointercancel", up, true);
    }
  };
}

/** The button in focus, found again after everything in `root` was replaced: a keyboard stays where it was. */
export function keepFocus(root: ShadowRoot, draw: () => void): void {
  const held = root.activeElement as HTMLElement | null;
  const { action, pubkey } = held?.dataset ?? {};
  draw();
  if (!action) return;
  const same = Array.from(root.querySelectorAll<HTMLElement>("[data-action]")).find((el) => el.dataset.action === action && el.dataset.pubkey === pubkey);
  same?.focus({ preventScroll: true });
}
