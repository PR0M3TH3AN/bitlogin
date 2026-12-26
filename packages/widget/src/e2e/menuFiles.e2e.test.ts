/**
 * Files inside BitBrowser's menu (docs/files.md, "Inside BitBrowser"): `/connect/?in=menu#files` in a plain Chromium at
 * the menu's sizes. Signing in stays there, Back leaves one folder or form at a time, and the page says what closing it
 * would lose. BitLogin's built pages, a throwaway account, and stand-in relays and a stand-in file server on this machine.
 *
 * Not covered: BitBrowser's own question, which only a browser can send (menuPage.test.ts has its rules), and a headset.
 * `BITLOGIN_SHOTS=<folder>` keeps pictures at both sizes.
 */
import { createServer, type Server } from "node:http";
import { existsSync, mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { registerAccount } from "../../../core/src/account/create.js";
import { MockRelay } from "../../../core/src/test-support/mockRelay.js";
import { startMockBlossom, type MockBlossom } from "../drive/mockBlossom.js";
import { liveHeaders } from "./liveHeaders.js";

const DIST = fileURLToPath(new URL("../../../demo/dist/", import.meta.url));
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".wasm": "application/wasm", ".woff2": "font/woff2" };
const SHOTS = process.env.BITLOGIN_SHOTS;
/** The menu's page in BitBrowser's own units, and in the pixels it may be given at the usual display scale. */
const SIZES = { menu: { width: 1104, height: 608 }, scaled: { width: 1413, height: 778 } };

let playwright: typeof import("playwright") | null = null;
try {
  playwright = await import("playwright");
  if (!existsSync(playwright.chromium.executablePath())) playwright = null;
} catch {
  playwright = null;
}

describe.skipIf(!playwright)("Files inside BitBrowser's menu", () => {
  const relays: MockRelay[] = [];
  let blossom: MockBlossom;
  let site: { server: Server; origin: string };

  beforeAll(async () => {
    for (let i = 0; i < 3; i++) relays.push(await MockRelay.start());
    blossom = await startMockBlossom();
    const list = relays.map((r) => r.url).join(",");
    const server = createServer(async (req, res) => {
      const url = new URL(req.url ?? "/", "http://x");
      const relative = url.pathname.endsWith("/") ? `${url.pathname}index.html` : url.pathname;
      const file = join(DIST, normalize(relative).replace(/^(\.\.[/\\])+/u, ""));
      if (!existsSync(file)) return void res.writeHead(404).end();
      let body: Buffer | string = await readFile(file);
      if (relative === "/connect/index.html") body = body.toString("utf8").replace('<html lang="en">', `<html lang="en" data-vault-relays="${list}" data-discovery-relays="${list}">`);
      res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream", "cache-control": "no-store", ...liveHeaders(url.pathname) }).end(body);
    });
    site = await new Promise((done) => server.listen(0, "127.0.0.1", () => done({ server, origin: `http://localhost:${(server.address() as { port: number }).port}` })));
    if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  }, 60_000);
  afterAll(async () => {
    site?.server.close();
    await blossom?.close();
    for (const relay of relays) await relay.close();
  });

  const shots = async (page: Page, name: string) => {
    // The pointer rests where nothing lights up under it.
    if (SHOTS) await page.mouse.move(0, 0);
    for (const [size, box] of Object.entries(SIZES)) {
      await page.setViewportSize(box);
      // Nothing beside or under the surface: it is filled, and only parts of it scroll.
      expect(await page.evaluate(() => [document.documentElement.scrollWidth - innerWidth, document.documentElement.scrollHeight - innerHeight]), `${name} at ${size}`).toEqual([0, 0]);
      // What scrolls reaches down to the edge, or to the line or the button under it: no empty band.
      // What went wrong is said in a frame of its own, which keeps its margin to the edge.
      const left = await page.evaluate(() => {
        const files = document.querySelector("#files");
        if (!files || (files as HTMLElement).hidden) return 0;
        const bottoms = [...files.children].filter((e) => !e.matches(".files-rail, .exp-note") && e.getClientRects().length > 0).map((e) => e.getBoundingClientRect().bottom + (["files-error", "files-unsaved"].includes(e.id) ? parseFloat(getComputedStyle(e).marginBottom) : 0));
        return Math.round(innerHeight - Math.max(...bottoms));
      });
      expect(left, `${name} at ${size}: from the last row to the lower edge`).toBeLessThanOrEqual(1);
      if (SHOTS) await page.screenshot({ path: join(SHOTS, `menu-files-${name}-${box.width}.png`) });
    }
    await page.setViewportSize(SIZES.menu);
  };
  /** On a narrow page a name has the line to itself with "More" at its end, two lines at most, and the rest is under it. */
  const narrow = async (page: Page, name: string) => {
    for (const width of [340, 375]) {
      await page.setViewportSize({ width, height: 700 });
      const wrong = await page.evaluate(() => {
        const rows = [...document.querySelectorAll("#files-list .files-row")];
        const said = rows.flatMap((row) => {
          const called = row.querySelector<HTMLElement>(".files-name")!;
          const box = called.getBoundingClientRect();
          const more = row.querySelector(".files-more")!.getBoundingClientRect();
          const under = row.querySelector(".files-beside")!.getBoundingClientRect();
          const lines = Math.round(box.height / parseFloat(getComputedStyle(called).lineHeight));
          const edge = row.getBoundingClientRect().right;
          const right = more.top < box.bottom && more.bottom > box.top && more.left >= box.right && more.right <= edge && under.top >= box.bottom - 1 && under.right <= edge + 1 && lines <= 2;
          return right ? [] : [`${called.textContent}: ${lines} lines`];
        });
        // A public file is the one to notice: its mark is stronger than a private one's, and than its size.
        for (const row of rows) {
          const mark = row.querySelector(".files-seal");
          const open = mark && !mark.classList.contains("private");
          const strong = mark && getComputedStyle(mark).fontWeight === "600" && getComputedStyle(mark).color !== getComputedStyle(row.querySelector(".files-meta")!).color;
          if (mark && open !== strong) said.push(`${row.textContent}: ${open ? "public, not marked" : "private, marked"}`);
        }
        const scrolls = document.querySelector('[data-files="browse"]')!;
        return [...said, ...(rows.length ? [] : ["no rows"]), ...(scrolls.scrollWidth > scrolls.clientWidth || document.documentElement.scrollWidth > innerWidth ? ["wider than the page"] : [])];
      });
      expect(wrong, `${name} at ${width}`).toEqual([]);
      if (SHOTS) await page.screenshot({ path: join(SHOTS, `menu-files-${name}-${width}.png`) });
    }
    await page.setViewportSize(SIZES.menu);
  };
  /** What the page would answer BitBrowser: read from the page's own module. */
  // As text: written as a function, its import would be rewritten here before it reached the page.
  const holds = (page: Page) => page.evaluate<string>(`import(new URL("../assets/holds.js", location.href).href).then((m) => m.holds())`);
  /** The browser's own Back, and what its history holds after it: no step may be added by the page on the way. */
  const back = async (page: Page) => {
    const devtools = await page.context().newCDPSession(page);
    const { currentIndex, entries } = await devtools.send("Page.getNavigationHistory");
    await devtools.send("Page.navigateToHistoryEntry", { entryId: entries[currentIndex - 1]!.id });
    await page.waitForTimeout(400);
    const after = await devtools.send("Page.getNavigationHistory");
    await devtools.detach();
    expect(after.entries.length).toBe(entries.length);
    return after.currentIndex - currentIndex;
  };
  const path = (page: Page) => page.locator("#files-path button").allTextContents();

  it("signs in where it stands, goes back one step at a time, and says what is under way", async () => {
    const who = { loginName: `menu-${crypto.randomUUID().slice(0, 8)}`, password: `throwaway ${crypto.randomUUID()}` };
    await registerAccount({ ...who, vaultRelayUrls: relays.map((r) => r.url) });
    const browser = await playwright!.chromium.launch();
    try {
      const context = await browser.newContext({ serviceWorkers: "block", viewport: SIZES.menu, userAgent: "Mozilla/5.0 (Linux; Android 14; Quest 3) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36 BitBrowser/1.0" });
      const page = await context.newPage();
      const wrong: string[] = [];
      page.on("pageerror", (error) => wrong.push(String(error)));
      const address = `${site.origin}/connect/?in=menu#files`;
      await page.goto(address, { waitUntil: "domcontentloaded" });

      // Nobody is signed in: the sign-in is here, and Files comes after it, at the same address.
      const widget = page.locator("#account-slot bitlogin-auth");
      const name = widget.locator('form[data-form="login"] input[name="loginName"]');
      const goLogin = widget.locator('[data-action="goto-login"]').first();
      await name.or(goLogin).first().waitFor({ timeout: 60_000 });
      await shots(page, "sign-in");
      if (!(await name.isVisible())) await goLogin.click();
      await name.fill(who.loginName);
      await widget.locator('form[data-form="login"] input[name="password"]').fill(who.password);
      await widget.locator('form[data-form="login"] button[type="submit"]').click();
      await page.locator('#files [data-files="servers"]').waitFor({ state: "visible", timeout: 120_000 });
      await page.locator("#files:not(.files-checking)").waitFor({ timeout: 60_000 });
      expect(page.url()).toBe(address);
      expect(await page.locator("nav.nav").isVisible()).toBe(false);
      await shots(page, "servers-first");
      // Nobody's servers yet: the suggested one is the first thing to press, in sight without scrolling.
      await page.locator("#files-choose").waitFor({ state: "visible" });
      const seen = await page.evaluate(() => {
        const button = document.querySelector("#files-suggested button")!.getBoundingClientRect();
        return [button.bottom <= innerHeight, document.querySelector("#files-about")!.getBoundingClientRect().top > button.bottom];
      });
      expect(seen).toEqual([true, true]);

      await page.locator("#files-server").fill(blossom.url);
      expect(await holds(page)).toBe("words");
      await page.locator('#files-server-form button[type="submit"]').click();
      await page.locator(`#files-mine li[data-server="${blossom.url}"]`).waitFor({ timeout: 30_000 });
      await expect.poll(() => holds(page)).toBe("");
      await page.locator("#files-back").click();
      await page.locator('#files [data-files="browse"]').waitFor({ state: "visible", timeout: 30_000 });
      await shots(page, "empty");

      // A form is left by Back, and nothing was made. Answered on the page, it leaves no step behind.
      const form = page.locator("#files-ask");
      const folder = async (called: string) => {
        await page.locator("#files-new-folder").click();
        await page.locator("#files-ask-input").fill(called);
        await page.locator("#files-ask-yes").click();
        await page.locator(`#files-list li[data-folder="${called}"]`).waitFor({ timeout: 30_000 });
      };
      await page.locator("#files-new-folder").click();
      await page.locator("#files-ask-input").fill("Never made");
      expect(await holds(page)).toBe("words");
      await shots(page, "form");
      expect(await back(page)).toBe(-1);
      await form.waitFor({ state: "hidden", timeout: 10_000 });
      expect(await page.locator("#files-list li").count()).toBe(0);
      expect(await holds(page)).toBe("");
      for (const called of ["Room plans", "Voices"]) await folder(called);

      const rail = page.locator("#files-rail button");
      expect(await rail.locator(".files-name").allTextContents()).toEqual([(await path(page))[0], "Room plans", "Voices", "Servers and storage"]);
      await rail.filter({ hasText: "Room plans" }).click();
      expect((await path(page)).length).toBe(2);
      await folder("Upstairs");
      await page.locator('#files-list li[data-folder="Upstairs"] .files-open').click();
      expect((await path(page)).at(-1)).toBe("Upstairs");

      // A file on its way is "sending". Back waits for it, and the folder on screen stays.
      for (const relay of relays) relay.eoseDelayMs = 4000;
      await page.locator("#files-input").setInputFiles({ name: "Garden sketch.txt", mimeType: "text/plain", buffer: Buffer.from("a sketch") });
      await page.locator("#files-busy").waitFor({ state: "visible", timeout: 10_000 });
      expect(await holds(page)).toBe("sending");
      if (SHOTS) await page.screenshot({ path: join(SHOTS, "menu-files-sending-1104.png") });
      // Twice, with no press between: a browser skips the steps of a page that adds one to trap its visitor.
      for (let i = 0; i < 2; i++) expect(await back(page)).toBe(0);
      expect(await holds(page)).toBe("sending");
      await page.locator('#files-list li[data-file="Garden sketch.txt"]').waitFor({ timeout: 60_000 });
      for (const relay of relays) relay.eoseDelayMs = 0;
      expect((await path(page)).at(-1)).toBe("Upstairs");
      await expect.poll(() => holds(page)).toBe("");
      await page.locator('#files-list li[data-file="Garden sketch.txt"] .files-more').click();
      await shots(page, "file");

      // Everything a hand points at is large enough.
      const small = await page.locator("#files button:visible, #files label:has(input[type=checkbox]):visible").evaluateAll((all) => all.map((one) => [one.textContent!.trim(), Math.round(one.getBoundingClientRect().height)] as const).filter(([, height]) => height < 36));
      expect(small).toEqual([]);

      // The page loaded again is still in that folder (a second opening), then out, one step at a time.
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.locator('#files-list li[data-file="Garden sketch.txt"]').waitFor({ timeout: 60_000 });
      await page.locator("#files:not(.files-checking)").waitFor({ timeout: 60_000 });
      await rail.filter({ hasText: "Servers and storage" }).click();
      await page.locator('#files [data-files="servers"]').waitFor({ state: "visible" });
      await shots(page, "servers");
      expect(await back(page)).toBe(-1);
      await page.locator('#files [data-files="browse"]').waitFor({ state: "visible" });
      expect((await path(page)).at(-1)).toBe("Upstairs");
      expect(await back(page)).toBe(-1);
      await expect.poll(async () => (await path(page)).at(-1)).toBe("Room plans");
      expect(await back(page)).toBe(-1);
      await expect.poll(async () => (await path(page)).length).toBe(1);
      await shots(page, "list");
      expect(page.url()).toBe(address);
      // A server that takes nothing: said on the page with its reason, the file stays in hand, and so does the list. Said in
      // a box of its own since 26 Dec 2026 (it was #files-error), where the file can be let go or tried again.
      const refused = page.locator("#files-unsaved");
      blossom.closed = true;
      await page.locator("#files-input").setInputFiles({ name: "Refused.txt", mimeType: "text/plain", buffer: Buffer.from("no room") });
      await refused.waitFor({ state: "visible", timeout: 60_000 });
      expect(await page.locator("#files-unsaved-what").innerText()).toBe("Refused.txt wasn't saved. It's still on this device.");
      expect(await page.locator("#files-unsaved-why").innerText()).toContain("members only");
      expect(await refused.locator("button:visible").allInnerTexts()).toEqual(["Try again", "Don't save it"]);
      expect(await page.locator("#files-error").isVisible()).toBe(false);
      await shots(page, "error");
      expect(await page.locator('#files-list li[data-file="Refused.txt"]').count()).toBe(0);
      expect(await holds(page)).toBe("");
      await page.locator("#files-unsaved-drop").click();
      await refused.waitFor({ state: "hidden" });
      await page.locator("#files-input").setInputFiles({ name: "Tried twice.txt", mimeType: "text/plain", buffer: Buffer.from("no room") });
      await refused.waitFor({ state: "visible", timeout: 60_000 });
      blossom.closed = false;
      await page.locator("#files-unsaved-again").click();
      await page.locator('#files-list li[data-file="Tried twice.txt"]').waitFor({ timeout: 60_000 });
      expect(await refused.isVisible()).toBe(false);
      expect(await page.locator('#files-list li[data-file="Refused.txt"]').count()).toBe(0);
      // Long names, and more of them than fit.
      await folder("Photographs from the long weekend at the lake house with everybody, sorted by day and by who took them");
      await folder("Averyveryverylongnamewithoutasinglespaceinitthatcannotbebrokenanywhereatallexceptinthemiddle");
      for (const called of ["Drawings", "Music", "Receipts"]) await folder(called);
      await shots(page, "long-names");
      await narrow(page, "long-names");
      // The whole name is there once "More" is open.
      await page.setViewportSize({ width: 340, height: 700 });
      const long = page.locator("#files-list li").filter({ hasText: "Photographs from" });
      const cut = () => long.locator(".files-name").evaluate((one) => one.scrollHeight > one.clientHeight + 1);
      expect(await cut()).toBe(true);
      await long.locator(".files-more").click();
      expect(await cut()).toBe(false);
      await long.locator(".files-more").click();
      await page.setViewportSize(SIZES.menu);

      // Opened at the largest first, where a full storage sends the person: no folder is marked, and "Files" beside the
      // list leads to the folders without a step that Back would stand still on.
      const largest = await context.newPage();
      largest.on("pageerror", (error) => wrong.push(String(error)));
      await largest.goto(`${site.origin}/connect/?in=menu#files-largest`, { waitUntil: "domcontentloaded" });
      await largest.locator('#files-list li[data-file="Garden sketch.txt"]').waitFor({ timeout: 60_000 });
      await largest.locator("#files:not(.files-checking)").waitFor({ timeout: 60_000 });
      expect((await path(largest)).at(-1)).toBe("Largest first");
      expect(await largest.locator('#files-rail [aria-current="page"]').count()).toBe(0);
      await shots(largest, "largest");
      await narrow(largest, "largest");
      await largest.setViewportSize({ width: 340, height: 700 });
      expect(await largest.locator("#files-list .files-beside").first().innerText()).toBe("Private36 BRoom plans › Upstairs");
      await largest.setViewportSize(SIZES.menu);
      const steps = await largest.evaluate(() => history.length);
      await largest.locator("#files-rail button").first().click();
      await largest.locator('#files-list li[data-folder="Voices"]').waitFor({ timeout: 10_000 });
      expect([(await path(largest)).length, await largest.evaluate(() => history.length)]).toEqual([1, steps]);
      await largest.close();
      expect(wrong).toEqual([]);

      // The same page without the menu's address is as it was.
      const tab = await context.newPage();
      await tab.goto(`${site.origin}/connect/#files`, { waitUntil: "domcontentloaded" });
      await tab.locator('#files-list li[data-folder="Voices"]').waitFor({ timeout: 60_000 });
      expect(await tab.locator("#files-rail").isVisible()).toBe(false);
      expect(await tab.locator("nav.nav").isVisible()).toBe(true);
      await tab.locator("#files:not(.files-checking)").waitFor({ timeout: 60_000 });
      await narrow(tab, "page");
    } finally {
      await browser.close();
    }
  }, 300_000);
});
