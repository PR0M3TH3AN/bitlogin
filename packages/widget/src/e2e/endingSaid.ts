import type { Page } from "playwright";

/**
 * What BitLogin's window says at the end of a question (docs/sign-in-window.md §SW22), kept as it is said: a tick stands
 * for a second, and the window is gone before a test on a busy machine has read it.
 */
export async function endingSaid(win: Page): Promise<{ tick: boolean; said: string; small: string; at: number }[]> {
  const heard: { tick: boolean; said: string; small: string; at: number }[] = [];
  const MARK = "ending-said:";
  win.on("console", (m) => void (m.text().startsWith(MARK) && heard.push({ ...JSON.parse(m.text().slice(MARK.length)), at: Date.now() })));
  await win.evaluate((mark) => {
    const ended = document.getElementById("ended")!;
    const text = (id: string) => document.getElementById(id)!.textContent ?? "";
    let last = "";
    const look = () => {
      if (ended.hidden) return void (last = "");
      const now = JSON.stringify({ tick: !document.getElementById("ended-tick")!.hasAttribute("hidden"), said: text("ended-said"), small: text("ended-small") });
      if (now !== last) console.info(mark + (last = now));
    };
    new MutationObserver(look).observe(ended, { attributes: true, childList: true, characterData: true, subtree: true });
  }, MARK);
  return heard;
}
