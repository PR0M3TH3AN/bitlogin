import type { FrameLocator, Locator, Page } from "playwright";

/**
 * The purchase window's Pay button once it asks for something: "Pay 50 sats", "Pay the 20 sats that is left", "Finish…".
 * The page holds that button from the start, reading "Pay" alone, and it counts as visible until the page's style has
 * loaded. A test that waited for the button by itself could begin its count of the 0.9 s in which a press doesn't count
 * before there was a question at all (2026-12-24).
 */
export const askedToPay = (at: Page | FrameLocator): Locator => at.locator("#shop-yes", { hasText: /^\s*(?:Pay \S|Finish)/u });
