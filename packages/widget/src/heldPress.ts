/**
 * A redraw replaces every button on the screen, and a press begun on a button that is replaced before it is let go of is
 * lost: no click is ever sent, and nothing says so. Someone who pressed "Sign out" then stays signed in. So a redraw the
 * person didn't ask for (a name that arrived, a note whose time is up) waits until a press in hand is over.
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
  root.addEventListener("pointerdown", down);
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
      page.removeEventListener("pointerup", up, true);
      page.removeEventListener("pointercancel", up, true);
    }
  };
}
