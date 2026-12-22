import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type HeldPress, watchPresses } from "./heldPress.js";

describe("a redraw nobody pressed for waits until a press in hand is over", () => {
  let root: EventTarget;
  let page: EventTarget;
  let presses: HeldPress;
  let drawn: string[];
  const draw = (what: string) => presses.redraw(() => drawn.push(what));
  const tell = (target: EventTarget, type: string) => target.dispatchEvent(new Event(type));

  beforeEach(() => {
    vi.useFakeTimers();
    root = new EventTarget();
    page = new EventTarget();
    presses = watchPresses(root, page);
    drawn = [];
  });
  afterEach(() => {
    presses.stop();
    vi.useRealTimers();
  });

  it("draws at once when nothing is being pressed", () => {
    draw("a");
    expect(drawn).toEqual(["a"]);
  });

  it("draws once, the latest, and only after the click has been sent", () => {
    tell(root, "pointerdown");
    draw("a");
    vi.advanceTimersByTime(300);
    draw("b");
    tell(page, "pointerup");
    draw("c");
    expect(drawn).toEqual([]);
    vi.advanceTimersByTime(50);
    expect(drawn).toEqual(["c"]);
    draw("d");
    expect(drawn).toEqual(["c", "d"]);
  });

  it("draws after a press that was given up", () => {
    tell(root, "pointerdown");
    draw("a");
    tell(page, "pointercancel");
    vi.advanceTimersByTime(50);
    expect(drawn).toEqual(["a"]);
  });

  it("isn't held up for ever by a press whose end is never heard of", () => {
    tell(root, "pointerdown");
    draw("a");
    vi.advanceTimersByTime(1999);
    expect(drawn).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(drawn).toEqual(["a"]);
  });

  it("starts again for a second press made at once", () => {
    tell(root, "pointerdown");
    draw("a");
    tell(page, "pointerup");
    tell(root, "pointerdown");
    vi.advanceTimersByTime(200);
    expect(drawn).toEqual([]);
    tell(page, "pointerup");
    vi.advanceTimersByTime(50);
    expect(drawn).toEqual(["a"]);
  });

  it("draws nothing once stopped", () => {
    tell(root, "pointerdown");
    draw("a");
    presses.stop();
    vi.advanceTimersByTime(5000);
    expect(drawn).toEqual([]);
  });
});
