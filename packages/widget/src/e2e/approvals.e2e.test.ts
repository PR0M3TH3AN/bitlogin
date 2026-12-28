/** Layout only. Serve the actual review page and styles with synthetic permissions, no signer or account. */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { expect, it } from "vitest";
import { describePermissions, readPermissions } from "../embedded/permissions.js";
import { VR_CHOICES, VR_LIMIT_LINE, VR_LISTED, VR_WITH_SET } from "../embedded/vrWay.js";

const root = join(import.meta.dirname, "../../../demo/public");
const site = "https://portal.bitblocks.network";
const words = describePermissions(readPermissions({
  sign: [1, 13, 10050, 22242, 27300, 27302, 27303, 30004, 30078, 37300, 37305],
  read: [13, 30078], appData: ["bitportal/"]
})!, site);

it.skipIf(!existsSync(chromium.executablePath()))("keeps the review readable from a small phone to a wide headset", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ colorScheme: "dark" });
    await page.route("**/*", (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname === "/connect/" || pathname === "/pair/") {
        const html = readFileSync(join(root, pathname, "index.html"), "utf8");
        return route.fulfill({ contentType: "text/html", body: html.replace(/<script\b[^>]*><\/script>/gu, "") });
      }
      if (pathname.startsWith("/assets/")) return route.fulfill({ path: join(root, pathname) });
      return route.abort();
    });
    const loadRenderer = () => page.evaluate('import("/assets/approval.js").then(({showPermissions, followReviewDetails}) => { window.showPermissions = showPermissions; followReviewDetails(document); })');
    await page.goto("https://review.test/connect/");
    await loadRenderer();
    await page.evaluate(async ({ site, words }) => {
      const { showPermissions } = window as any;
      const el = (id: string) => document.getElementById(id)!;
      el("status").textContent = "";
      el("ask-app").hidden = el("remember-app-row").hidden = false;
      el("ask-app").classList.add("is-portal");
      el("app-title-name").textContent = "BitPortal";
      el("app-access").textContent = "What BitPortal can do without asking again";
      el("app-site").textContent = site;
      el("app-site").classList.add("recognized");
      el("app-known").hidden = false;
      el("app-known-name").textContent = "BitPortal";
      el("app-who").textContent = "Alex Rivera";
      el("app-who-pic").textContent = "A";
      el("app-who-full").textContent = el("app-who-key").textContent = "npub1" + "s".repeat(58);
      el("remember-app-label").textContent = "Remember on this device";
      showPermissions(el("ask-app"), words);
      await document.fonts.ready;
    }, { site, words });
    const card = page.locator("#ask-app");
    expect(await card.locator("[data-count]").textContent()).toBe("(13 permissions)");
    expect(await card.locator("[data-summary=sensitive]").innerText()).toMatch(/private messages.*terminal/u);
    expect(await card.locator("li:visible").count()).toBe(0);
    for (const [width, height, headset] of [[480,760,false], [390,844,false], [320,640,false], [480,760,true], [1140,760,true]] as const) {
      await page.setViewportSize({ width, height });
      await page.evaluate((vr) => document.documentElement.classList.toggle("headset", vr), headset);
      const switchLines = await page.locator("#switch-app").evaluate((button) => {
        const range = document.createRange();
        range.selectNodeContents(button);
        return range.getClientRects().length;
      });
      expect(switchLines).toBe(1);
      const siteBox = (await page.locator("#app-site").boundingBox())!;
      const review = (await page.locator("#app-access").boundingBox())!;
      const allow = (await page.locator("#allow-app").boundingBox())!;
      expect(allow.height).toBeGreaterThanOrEqual(headset ? 60 : 44);
      if (width > 800) expect(review.x).toBeGreaterThan(siteBox.x + siteBox.width);
      else expect(review.y).toBeGreaterThan(siteBox.y);
      if (process.env.BITLOGIN_SHOTS) await page.screenshot({
        fullPage: true, path: join(process.env.BITLOGIN_SHOTS, `review-${headset ? "vr" : "window"}-${width}.png`)
      });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      if (width >= 390) expect(allow.y + allow.height, `${width}px, headset=${headset}`).toBeLessThanOrEqual(height);
    }
    await card.locator("summary").click();
    await page.waitForFunction(() => document.querySelector("#ask-app .approval-summary")!.scrollTop > 0, null, { timeout: 3000 });
    expect(await card.locator("#app-ordinary li").allTextContents()).toEqual(words.ordinary);
    expect(await card.locator("#app-sensitive li").allTextContents()).toEqual(words.sensitive);
    await card.locator("li").last().scrollIntoViewIfNeeded();
    await page.locator("#remember-app").uncheck();
    expect(await page.locator("#remember-app").isChecked()).toBe(false);
    await page.evaluate(async () => {
      const { showPermissions } = window as any;
      showPermissions(document.querySelector("#ask-app"), { ordinary: ["sign unknown kind 999 <img>"], sensitive: [] });
    });
    expect(await card.locator("details[open]").count()).toBe(0);
    expect(await card.locator("[data-sensitive]").isVisible()).toBe(false);
    expect(await card.locator("[data-summary=ordinary]").innerText()).toContain("999 <img>");
    expect(await card.locator("li").count()).toBe(1);
    // Keep the exact origin, decision and any warning readable even in a constrained host.
    for (const id of ["ask", "confirm", "guests", "item", "look", "wallet", "ecash", "shop", "files"]) {
      await page.evaluate((id) => {
        const section = document.getElementById(id)!;
        for (const other of document.querySelectorAll<HTMLElement>("section.connect-card")) other.hidden = other !== section;
        const site = section.querySelector(".connect-site")!;
        site.textContent = "https://" + "long-host.".repeat(12) + "example.test";
        const asker = document.getElementById(id + "-for");
        if (asker) asker.hidden = false;
        for (const view of section.querySelectorAll<HTMLElement>("[data-files], [data-ecash], [data-shop]")) {
          view.hidden = (view.dataset.files ?? view.dataset.shop ?? view.dataset.ecash) !== (id === "files" ? "browse" : "confirm");
        }
        if (id === "files") document.getElementById("files-save")!.hidden = false;
        if (id === "ask") document.getElementById("remember-row")!.hidden = false;
        if (id === "confirm") document.getElementById("confirm-warning")!.textContent = "Anyone can see this change.";
      }, id);
      for (const width of [320, 1140]) {
        await page.setViewportSize({ width, height: 760 });
        await page.evaluate((wide) => document.documentElement.classList.toggle("headset", wide), width === 1140);
        expect(await page.locator(`#${id} .connect-site`).isVisible(), id).toBe(true);
        expect(await page.evaluate(() => document.documentElement.scrollWidth), id).toBe(width);
      }
    }
    await page.goto("https://review.test/pair/");
    await loadRenderer();
    await page.evaluate(async (words) => {
      const { showPermissions } = window as any;
      document.getElementById("step-ask")!.hidden = document.getElementById("ask-app")!.hidden = false;
      showPermissions(document.querySelector("#ask-app"), words);
    }, words);
    expect(await page.locator("#ask-app-sensitive-block").isVisible()).toBe(true);
    expect(await page.locator("#ask-app-sensitive li").allTextContents()).toEqual(words.sensitive);
    // One press for both (docs/vr-way.md, 2026-12-23): BitPortal's usual list is read on a small phone without a scroll,
    // and the part about VR in one view of its own. What can delete, or move money, is named and never folded away.
    const usual = { sign: [1, 27300, 27302, 27303, 30004, 30078, 37300, 37305], read: [30078], appData: ["bitportal/"] };
    const said = (more: number[] = []) => describePermissions(readPermissions({ ...usual, sign: [...usual.sign, ...more] })!, site);
    const draw = (words: { ordinary: string[]; sensitive: string[] }) =>
      page.evaluate(({ words, inside, out, adds, limits, both }) => {
        const el = (id: string) => document.getElementById(id)!;
        el("title").textContent = "";
        el("ask-device").textContent = "A device (Quest)";
        el("ask-site").textContent = "at https://portal.bitblocks.network";
        el("ask-code").textContent = "Code ABCD-2345";
        el("ask-lasts").textContent = "BitLogin knows this address: it is BitPortal.";
        el("ask-app-title").textContent = "What BitPortal can do without asking again";
        (window as any).showPermissions(el("ask-app"), words);
        el("ask-vr").hidden = el("vr-adds").hidden = el("vr-limits").hidden = el("vr-apps").hidden = el("ask-family").hidden = false;
        el("vr-where").textContent = "For every bitblocks.network world, on this device.";
        el("vr-inside").textContent = inside;
        el("vr-out").textContent = out;
        el("vr-inside").setAttribute("aria-pressed", "true");
        el("vr-out").setAttribute("aria-pressed", "false");
        (el("ask-site-only") as HTMLButtonElement).disabled = true;
        el("vr-line").textContent = "Inside VR is convenient, but a world you're in could show you anything. It could also:";
        el("vr-adds").replaceChildren(...adds.map((textContent) => Object.assign(document.createElement("li"), { textContent })));
        el("vr-limits").textContent = limits;
        el("vr-apps").textContent = both;
        el("ask-family").textContent = "Stay signed in at every bitblocks.network site";
        el("ask-site-only").textContent = "Just this site";
        el("ask-first").hidden = false;
        el("ask-first").textContent = "“Just this site” isn't possible with BitLogin inside VR.";
        scrollTo(0, 0);
      }, { words, inside: VR_CHOICES.inside.label, out: VR_CHOICES.out.label, adds: [...VR_LISTED], limits: VR_LIMIT_LINE, both: VR_WITH_SET.phone("BitPortal", ["Tessera"]) });
    await page.setViewportSize({ width: 375, height: 650 });
    await draw(said());
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      if (process.env.BITLOGIN_SHOTS) await page.screenshot({ fullPage: true, animations: "disabled", path: join(process.env.BITLOGIN_SHOTS, `phone-both-375-${colorScheme}.png`) });
    }
    const list = (await page.locator("#ask-app-sensitive-block").boundingBox())!;
    const vr = (await page.locator("#ask-vr").boundingBox())!;
    console.log(`phone, 375x650: the list ends at ${list.y + list.height}, the part about VR is ${vr.height} tall`);
    expect.soft(list.y + list.height, "the usual list, with no scroll").toBeLessThanOrEqual(650);
    expect.soft(vr.height, "the part about VR, in one view").toBeLessThanOrEqual(650);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
    for (const text of ["act on your wallet", "delete what you've published"]) {
      const line = page.locator("#vr-adds li", { hasText: text });
      expect(await line.isVisible(), text).toBe(true);
      expect(await line.evaluate((e) => !!e.closest("details")), text).toBe(false);
    }
    await draw(said([5, 24242]));
    const named = await page.locator("#ask-app-sensitive-block").innerText();
    expect(named).toMatch(/upload, list and delete your files/iu);
    expect(named).toMatch(/delete what you have posted/iu);
    // An address on a button, and BitLogin's own in the panel's bar, is read whole: never cut, never broken in the middle.
    const lines = (selector: string, address: string) =>
      page.locator(selector).evaluate((e, address) => {
        const text = e.firstChild as Text;
        const at = text.data.indexOf(address);
        const range = document.createRange();
        range.setStart(text, at);
        range.setEnd(text, at + address.length);
        return { lines: new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size, cut: e.scrollWidth > e.clientWidth + 1 };
      }, address);
    for (const width of [320, 375, 1280]) {
      await page.setViewportSize({ width, height: 760 });
      expect.soft(await lines("#ask-family", "bitblocks.network"), `the phone's button, ${width}`).toEqual({ lines: 1, cut: false });
    }
    await page.goto("https://review.test/connect/");
    // The panel as BitLogin's frame draws it: the bar stays one line high, as the price, the seller and Pay need the room
    // (priceInView), and the name makes way for the address. The same at every height: the page says how tall it is, and
    // a bar that went by the frame's height would change what was said.
    for (const [width, height, text, most] of [
      [295, 200, 16, 52], [295, 440, 16, 52], [340, 440, 16, 52], [340, 700, 16, 52], [372, 480, 16, 52], [375, 650, 16, 52], [480, 600, 16, 52],
      [295, 440, 20, 66], [372, 480, 20, 66], [372, 480, 24, 78], [372, 660, 24, 78], [372, 900, 24, 78]
    ] as const) {
      await page.setViewportSize({ width, height });
      await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: text, fixed: text - 3 } });
      await page.evaluate(() => {
        document.body.classList.add("panel");
        for (const e of document.querySelectorAll<HTMLElement>("[data-panel-only], #close")) e.hidden = false;
        document.getElementById("panel-me")!.textContent = "bitlogin.network";
      });
      const name = `the panel's bar, ${width} by ${height} at ${text} px`;
      expect.soft(await lines("#panel-me", "bitlogin.network"), name).toEqual({ lines: 1, cut: false });
      const bar = await page.evaluate(() => {
        const [where, close, nav] = [".panel-where", "#close", ".nav"].map((s) => document.querySelector(s)!.getBoundingClientRect());
        return { apart: where!.right <= close!.left || where!.top >= close!.bottom, wide: document.documentElement.scrollWidth, high: nav!.height };
      });
      expect.soft(bar.high, name).toBeLessThanOrEqual(most);
      expect.soft([bar.apart, bar.wide], name).toEqual([true, width]);
    }
  } finally {
    await browser.close();
  }
});
