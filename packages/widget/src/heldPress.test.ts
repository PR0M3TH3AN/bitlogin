import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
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

  it("waits for the space bar, whose click comes as it is let go of, and for no other key", () => {
    const key = (target: EventTarget, type: string, name: string, repeat = false) => target.dispatchEvent(Object.assign(new Event(type), { key: name, repeat }));
    key(root, "keydown", " ");
    draw("a");
    vi.advanceTimersByTime(1500);
    key(root, "keydown", " ", true); // held down: not a new press
    expect(drawn).toEqual([]);
    key(page, "keyup", " ");
    vi.advanceTimersByTime(50);
    expect(drawn).toEqual(["a"]);
    key(root, "keydown", "Enter");
    draw("b");
    expect(drawn).toEqual(["a", "b"]);
  });

  /**
   * A press must only ever answer what the person sees. On a screen that asks for a yes (an approval, a payment, a
   * sign-in for a site) a redraw never waits: those are the pages' own, and none of them uses this. Adding a screen or
   * a page here is a decision, not a convenience.
   */
  it("is used by the sign-in widget's own screens only, and by none that approves or pays", () => {
    const element = readFileSync(new URL("./element.ts", import.meta.url), "utf8");
    const calls = [...element.matchAll(/this\.renderBehind\(([^)]*)\)/g)].map((m) => m[1]);
    const screens = new Set(calls.flatMap((c) => [...c!.matchAll(/"([^"]+)"/g)].map((m) => m[1])));
    expect([...screens].sort()).toEqual(["accounts", "dashboard", "health", "login", "welcome"]);
    expect(element.match(/this\.presses\.redraw\(/g)).toHaveLength(1);
    const uses = (dir: URL): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((f) => {
        if (f.isDirectory()) return uses(new URL(`${f.name}/`, dir));
        if (!/\.(ts|js|html)$/.test(f.name) || /\.test\.ts$/.test(f.name) || f.name.startsWith("heldPress")) return [];
        return /heldPress|watchPresses/.test(readFileSync(new URL(f.name, dir), "utf8")) ? [f.name] : [];
      });
    expect([...uses(new URL("./", import.meta.url)), ...uses(new URL("../../demo/public/", import.meta.url))]).toEqual(["element.ts"]);
  });

  it("draws nothing once stopped", () => {
    tell(root, "pointerdown");
    draw("a");
    presses.stop();
    vi.advanceTimersByTime(5000);
    expect(drawn).toEqual([]);
  });
});
