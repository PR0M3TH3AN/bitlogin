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
