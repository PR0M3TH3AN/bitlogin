import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const GUARD = "../../../demo/public/assets/press-guard.js";

/** How long a button stands faded: exactly as long as a press on it doesn't count (assets/press-guard.js). */
describe("a press too soon, shown on the button", () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] }));
  afterEach(() => void vi.useRealTimers());
  const button = () => ({ dataset: {} as Record<string, string> });
  const guard = async (): Promise<{ TOO_SOON_MS: number; showHeld: (at: number, ...elements: object[]) => void }> => import(/* @vite-ignore */ GUARD);

  it("stands faded for the time a press is held, and not a moment less", async () => {
    const { showHeld, TOO_SOON_MS } = await guard();
    expect(TOO_SOON_MS).toBe(900);
    const [yes, more] = [button(), button()];
    const at = performance.now();
    showHeld(at, yes, more);
    vi.advanceTimersByTime(899);
    expect([yes.dataset, more.dataset]).toEqual([{ held: "" }, { held: "" }]);
    vi.advanceTimersByTime(1);
    expect(performance.now() - at).toBeGreaterThanOrEqual(TOO_SOON_MS);
    expect([yes.dataset, more.dataset]).toEqual([{}, {}]);
  });

  it("counts from the question's own moment, and starts again with the next question", async () => {
    const { showHeld } = await guard();
    const yes = button();
    // Half of it gone already.
    showHeld(performance.now() - 450, yes);
    vi.advanceTimersByTime(400);
    expect(yes.dataset).toEqual({ held: "" });
    // The next question in the same button: the earlier one's end doesn't end this one.
    showHeld(performance.now(), yes);
    vi.advanceTimersByTime(899);
    expect(yes.dataset).toEqual({ held: "" });
    vi.advanceTimersByTime(1);
    expect(yes.dataset).toEqual({});
    // Long over: never faded at all.
    showHeld(performance.now() - 5000, yes);
    expect(yes.dataset).toEqual({});
  });

  it("stands faded with no end until it is told one", async () => {
    const { showHeld } = await guard();
    const page = button();
    showHeld(Infinity, page);
    vi.advanceTimersByTime(60_000);
    expect(page.dataset).toEqual({ held: "" });
    showHeld(performance.now(), page);
    vi.advanceTimersByTime(900);
    expect(page.dataset).toEqual({});
  });
});

/** A press counts only where it also began late enough: one held from before was meant for what stood there before. */
describe("a press that began too soon", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    vi.resetModules();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  const page = async () => {
    const heard: Record<string, (e: unknown) => void> = {};
    vi.stubGlobal("addEventListener", (type: string, listener: (e: unknown) => void) => void (heard[type] = listener));
    const { pressCounts } = (await import(/* @vite-ignore */ `${GUARD}?${Math.floor(performance.now())}-${Object.keys(heard).length}-${++pages}`)) as { pressCounts: (at: number) => boolean };
    const button = { dataset: {} as Record<string, string>, closest: () => button };
    return {
      button,
      pressCounts,
      down: () => heard.pointerdown!({}),
      up: () => heard.pointerup!({}),
      click: (detail = 1) => heard.click!({ detail, composedPath: () => [button] })
    };
  };
  let pages = 0;

  it("down early and up late doesn't count, is seen not to, and is never carried out later", async () => {
    const { button, pressCounts, down, up, click } = await page();
    const at = performance.now();
    vi.advanceTimersByTime(100);
    down();
    vi.advanceTimersByTime(1500);
    up();
    click();
    expect(pressCounts(at)).toBe(false);
    expect(button.dataset).toEqual({ early: "" });
    vi.advanceTimersByTime(300);
    expect(button.dataset).toEqual({});
    // The next one, begun and ended late, does.
    down();
    up();
    click();
    expect(pressCounts(at)).toBe(true);
  });
  it("down and up early doesn't count", async () => {
    const { pressCounts, down, up, click } = await page();
    const at = performance.now();
    vi.advanceTimersByTime(500);
    down();
    up();
    click();
    expect(pressCounts(at)).toBe(false);
  });
  it("a press by keyboard or screen reader counts by its own time", async () => {
    const { pressCounts, down, click } = await page();
    const at = performance.now();
    // A finger that went down early and is still there says nothing about the keyboard.
    down();
    click(0);
    expect(pressCounts(at)).toBe(false);
    vi.advanceTimersByTime(900);
    click(0);
    expect(pressCounts(at)).toBe(true);
  });
  it("a tap whose press comes a moment after the finger is gone is held to when it went down", async () => {
    const { pressCounts, down, up, click } = await page();
    const at = performance.now();
    vi.advanceTimersByTime(100);
    down();
    vi.advanceTimersByTime(790);
    up();
    vi.advanceTimersByTime(300);
    click();
    expect(pressCounts(at)).toBe(false);
  });
  it("a finger let go beside the button isn't held against the press after it", async () => {
    const { pressCounts, down, up, click } = await page();
    const at = performance.now();
    down();
    up();
    vi.advanceTimersByTime(1000);
    click();
    expect(pressCounts(at)).toBe(true);
  });
});
