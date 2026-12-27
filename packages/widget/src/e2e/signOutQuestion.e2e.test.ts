/**
 * Signing out on BitLogin's own page where sites are left that it can't reach (docs/take-back.md TB12), as a person does
 * it: named, left alone, told, and not told. Stand-in relays and a throwaway account. Pictures where BITLOGIN_SHOTS names
 * a folder.
 */
import { createServer, type Server } from "node:http";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Browser, Locator, Page } from "playwright";
import { MockRelay } from "../../../core/src/test-support/mockRelay.js";
import { ALLOWED_KEY } from "../embedded/allowed.js";
import { SIGN_LIMITS } from "../embedded/policy.js";
import { TAKE_BACK_KIND } from "../embedded/takeBack.js";
import { liveHeaders } from "./liveHeaders.js";

const SHOTS = process.env.BITLOGIN_SHOTS ?? "";
const DIST = process.env.BITLOGIN_PANEL_DIST ?? fileURLToPath(new URL("../../../demo/dist/", import.meta.url));
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml" };

let playwright: typeof import("playwright") | null = null;
try {
  playwright = await import("playwright");
  if (!existsSync(playwright.chromium.executablePath())) playwright = null;
} catch {
  playwright = null;
}

/** A page of the same browser that says it is a headset's. */
const asHeadset = (page: Page) =>
  page.addInitScript((agent) => Object.defineProperty(Navigator.prototype, "userAgent", { configurable: true, get: () => agent }), "Mozilla/5.0 (X11; Linux x86_64; Quest 3) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/36.0 Chrome/130.0.0.0 VR Safari/537.36");

describe.skipIf(!playwright)("signing out where sites are left", () => {
  let relays: MockRelay[] = [];
  let server: Server;
  let browser: Browser;
  let at = "";

  beforeAll(async () => {
    relays = await Promise.all([MockRelay.start(), MockRelay.start(), MockRelay.start()]);
    const list = relays.map((r) => r.url).join(",");
    server = createServer(async (req, res) => {
      const url = new URL(req.url ?? "/", "http://localhost");
      const path = normalize(url.pathname.endsWith("/") ? `${url.pathname}index.html` : url.pathname).replace(/^(\.\.[/\\])+/u, "");
      const file = join(DIST, path);
      if (!existsSync(file)) return void res.writeHead(404).end();
      let body: Buffer | string = await readFile(file);
      if (path.endsWith(".html")) body = body.toString("utf8").replace('<html lang="en">', `<html lang="en" data-vault-relays="${list}" data-discovery-relays="${list}">`);
      res.writeHead(200, { ...liveHeaders(url.pathname), "content-type": MIME[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" }).end(body);
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    at = `http://localhost:${(server.address() as { port: number }).port}`;
    browser = await playwright!.chromium.launch();
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
    server?.close();
    await Promise.all(relays.map((r) => r.close()));
  });

  const w = (page: Page) => page.locator("#account-slot bitlogin-auth");
  const act = (page: Page, action: string) => w(page).locator(`[data-action="${action}"]`).first();
  const shoot = async (page: Page, name: string) => {
    if (SHOTS) await page.screenshot({ path: join(SHOTS, `sign-out-${name}.png`), fullPage: true });
  };
  const pastTheDoublePress = (page: Page) => page.waitForTimeout(1200);
  /** Two sites on this browser's list, for this account. */
  const allow = (page: Page, me: string) =>
    page.evaluate(
      ([key, pubkey, until]) => {
        const now = Math.floor(Date.now() / 1000);
        const entry = (site: string) => ({ site, pubkey, at: now, until, remembered: true });
        localStorage.setItem(key as string, JSON.stringify([entry("https://forge.bitblocks.network"), entry("https://world.example")]));
      },
      [ALLOWED_KEY, me, SIGN_LIMITS.openUntil] as const
    );
  /** A new account on BitLogin's own page, with two sites on this browser's list whose sign-ins are kept elsewhere. */
  const signedIn = async () => {
    const context = await browser.newContext({ serviceWorkers: "block", acceptDownloads: true, viewport: { width: 375, height: 760 } });
    const page = await context.newPage();
    await page.goto(`${at}/connect/`);
    await act(page, "goto-create").click();
    await w(page).locator('form[data-form="create-name"] input[name="loginName"]').fill(`out-${crypto.randomUUID().slice(0, 8)}`);
    await w(page).locator('form[data-form="create-name"] button[type="submit"]').click();
    await w(page).locator("#saved-check").check();
    await w(page).locator('form[data-form="create-credential"] button[type="submit"]').click();
    await act(page, "download-phrase").click({ timeout: 120_000 });
    await pastTheDoublePress(page);
    await act(page, "phrase-file-read").click();
    await w(page).locator(".pubkey").waitFor({ timeout: 60_000 });
    const me = await page.evaluate(() => (window as any).bitlogin.activeSession().publicKey as string);
    await allow(page, me);
    return { page, me };
  };
  /**
   * The panel in a client's page, in the same browser as `page` and at this size, saying it is a headset. The client is
   * another port of the same host, so that the panel finds the account kept by BitLogin's own page.
   */
  const inPanel = async (page: Page, size: { width: number; height: number }) => {
    const client = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><meta charset="utf-8"><title>a client</title><style>html,body{margin:0}</style>
<iframe id="panel" referrerpolicy="no-referrer" src="${at}/connect/panel/" style="width:${size.width}px;height:${size.height}px;border:0"></iframe>
<script type="module">
  let ready = false;
  window.said = [];
  addEventListener("message", (e) => { if (e.origin === "${at}" && e.data?.bitlogin === "bitlogin-panel") { window.said.push(e.data.t); ready ||= e.data.t === "ready"; } });
  const again = setInterval(() => ready ? clearInterval(again) : document.getElementById("panel").contentWindow.postMessage({ bitlogin: "bitlogin-panel", v: 1, t: "hello", mode: "account" }, "${at}"), 50);
</script>`);
    });
    await new Promise<void>((done) => client.listen(0, "127.0.0.1", done));
    const shell = await page.context().newPage();
    await shell.setViewportSize(size);
    await asHeadset(shell);
    await shell.goto(`http://localhost:${(client.address() as { port: number }).port}/`);
    return { shell, client, slot: shell.frameLocator("#panel").locator("#account-slot bitlogin-auth") };
  };
  /** On screen without scrolling, and not under the panel's own bar. */
  const inSight = (what: Locator) =>
    expect
      .poll(() => what.evaluate((el) => ((box) => box.top >= (document.querySelector("body.panel .nav")?.getBoundingClientRect().bottom ?? 0) && box.bottom <= innerHeight)(el.getBoundingClientRect())), { timeout: 5000 })
      .toBe(true);
  /** The view's heading has the focus, so that a screen reader begins there. */
  const headed = (slot: Locator) => expect.poll(() => slot.evaluate((widget) => widget.shadowRoot?.activeElement?.tagName ?? ""), { timeout: 5000 }).toBe("H2");
  const listed = (page: Page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "[]").length as number, ALLOWED_KEY);
  const notesOf = (me: string) => relays.flatMap((r) => r.sent).filter((e) => e.pubkey === me && e.kind === TAKE_BACK_KIND).length;

  it("names them, can be cancelled, and leaves them signed in where that is chosen", async () => {
    const { page, me } = await signedIn();
    // At once, on the button there is now: the view is drawn again as the profile arrives.
    await act(page, "logout").evaluate((button) => button.scrollIntoView({ block: "center" }));
    await shoot(page, "account");
    await act(page, "logout").click();
    await w(page).locator("h2", { hasText: "Two sites here may still be signed in as you" }).waitFor({ timeout: 30_000 });
    // The second of a double press signs nobody out: at once, before anything else is looked at.
    await act(page, "sign-out-all").click();
    expect(await act(page, "sign-out-all").isVisible()).toBe(true);
    expect(await w(page).locator(".card").textContent()).toContain("Forge and world.example. There may be others you opened here.");
    await shoot(page, "question");
    await act(page, "sign-out-cancel").click();
    await w(page).locator(".pubkey").waitFor();

    await act(page, "logout").click();
    await act(page, "sign-out-here").waitFor();
    await pastTheDoublePress(page);
    await act(page, "sign-out-here").click();
    await act(page, "goto-login").waitFor({ timeout: 30_000 });
    expect(await listed(page)).toBe(2);
    expect(notesOf(me)).toBe(0);
    await page.context().close();
  }, 240_000);

  it("signs out here, tells them, and says when one can go", async () => {
    const { page, me } = await signedIn();
    await act(page, "logout").click();
    await act(page, "sign-out-all").waitFor();
    await pastTheDoublePress(page);
    await act(page, "sign-out-all").click();
    await w(page).getByText("Close the tabs of Forge and world.example, then you can go.").waitFor({ timeout: 60_000 });
    await shoot(page, "told");
    expect(notesOf(me)).toBeGreaterThanOrEqual(2);
    expect(await listed(page)).toBe(0);
    await act(page, "signed-out-read").click();
    await act(page, "goto-login").waitFor();
    await page.reload();
    await act(page, "goto-login").waitFor({ timeout: 30_000 });
    await page.context().close();
  }, 240_000);

  it("with 12 words not saved yet, says that first, then asks about the sites; staying at either changes nothing", async () => {
    const context = await browser.newContext({ serviceWorkers: "block", acceptDownloads: true, viewport: { width: 375, height: 760 } });
    const page = await context.newPage();
    await page.goto(`${at}/connect/`);
    await act(page, "goto-create").click();
    await w(page).locator('form[data-form="create-name"] input[name="loginName"]').fill(`out-${crypto.randomUUID().slice(0, 8)}`);
    await w(page).locator('form[data-form="create-name"] button[type="submit"]').click();
    await w(page).locator("#saved-check").check();
    await w(page).locator('form[data-form="create-credential"] button[type="submit"]').click();
    const shown = () => w(page).locator(".phrase-word").allTextContents();
    await w(page).locator(".phrase-word").first().waitFor({ timeout: 120_000 });
    const words = await shown();
    expect(words).toHaveLength(12);
    const me = await w(page).evaluate((widget) => (widget as any).session.publicKey as string);
    await allow(page, me);
    const said = w(page).locator("[data-leave-said]");
    const question = w(page).locator("h2", { hasText: "Two sites here may still be signed in as you" });
    /** Nothing was signed out, here or anywhere, and the words are still to be saved. */
    const asItWas = async () => {
      expect(await shown()).toEqual(words);
      expect(await w(page).evaluate((widget) => (widget as any).session?.publicKey)).toBe(me);
      expect(await listed(page)).toBe(2);
      expect(notesOf(me)).toBe(0);
    };

    // The words first, and no word of the sites yet.
    await act(page, "logout").click();
    await said.waitFor();
    expect(await question.isVisible()).toBe(false);
    await shoot(page, "words-first");
    await asItWas();
    // Then the sites. Cancelled: back at the words, which are said again before the next sign-out.
    await pastTheDoublePress(page);
    await act(page, "logout").click();
    await question.waitFor({ timeout: 30_000 });
    await shoot(page, "words-then-sites");
    await act(page, "sign-out-cancel").click();
    await w(page).locator(".phrase-word").first().waitFor();
    expect(await said.isVisible()).toBe(false);
    await asItWas();
    // Loaded again, it is all still there.
    await page.reload();
    await w(page).locator(".phrase-word").first().waitFor({ timeout: 60_000 });
    await asItWas();

    await act(page, "logout").click();
    await said.waitFor();
    await pastTheDoublePress(page);
    await act(page, "logout").click();
    await question.waitFor({ timeout: 30_000 });
    await pastTheDoublePress(page);
    await act(page, "sign-out-all").click();
    await w(page).getByText("Close the tabs of Forge and world.example, then you can go.").waitFor({ timeout: 60_000 });
    expect(await listed(page)).toBe(0);
    await context.close();
  }, 240_000);

  // As wide as BitPortal gives the panel in a headset's window, and as narrow as it ever gets.
  for (const size of [{ width: 778, height: 576 }, { width: 340, height: 520 }]) {
    it(`asks the same in the panel, ${size.width} wide, and says it before the panel goes`, async () => {
      const { page } = await signedIn();
      const { shell, client, slot } = await inPanel(page, size);
      try {
        const press = (action: string) => slot.locator(`[data-action="${action}"]`).first();
        await press("logout").waitFor({ timeout: 60_000 });
        await pastTheDoublePress(shell);
        // A view from the account's list stands alone, begins at its top, and its Back leads out to all that was there.
        const doors = ["#open-files", "#open-library", "#open-ecash", ".panel-foot"].map((door) => shell.frameLocator("#panel").locator(door));
        for (const [door, title] of [["goto-export", "Export identity"], ["goto-lock-settings", "Set up a lock"]] as const) {
          await press(door).evaluate((button) => button.scrollIntoView({ block: "center" }));
          await press(door).click();
          await inSight(slot.locator("h2", { hasText: title }));
          await headed(slot);
          for (const one of doors) expect(await one.isVisible(), title).toBe(false);
          await shoot(shell, `panel-${door}-${size.width}`);
          await inSight(press("goto-dashboard"));
          await press("goto-dashboard").click();
          await press("logout").waitFor({ timeout: 30_000 });
          for (const one of doors) expect(await one.isVisible(), `back from ${title}`).toBe(true);
        }
        await press("logout").evaluate((button) => button.scrollIntoView({ block: "center" }));
        await shoot(shell, `panel-before-${size.width}`);
        await press("logout").click();
        const question = slot.locator("h2", { hasText: "Two sites here may still be signed in as you" });
        await question.waitFor({ timeout: 30_000 });
        // At the narrow size the first button; at the wide one all of them.
        for (const what of [question, press("sign-out-all"), ...(size.width > 700 ? [press("sign-out-here"), press("sign-out-cancel")] : [])]) await inSight(what);
        await headed(slot);
        await shoot(shell, `panel-question-${size.width}`);
        await press("sign-out-cancel").scrollIntoViewIfNeeded();
        await shoot(shell, `panel-question-${size.width}-end`);
        await pastTheDoublePress(shell);
        await press("sign-out-all").click();
        const told = slot.getByText("Close the tabs of Forge and world.example, then you can go.");
        await told.waitFor({ timeout: 60_000 });
        await inSight(told);
        await headed(slot);
        await shoot(shell, `panel-told-${size.width}`);
        const said = () => shell.evaluate(() => (window as unknown as { said: string[] }).said);
        expect(await said()).not.toContain("gone");
        await press("signed-out-read").click();
        await shell.waitForFunction(() => (window as unknown as { said: string[] }).said.includes("gone"), undefined, { timeout: 30_000 });
      } finally {
        await page.context().close();
        client.close();
      }
    }, 240_000);
  }

  it("says which weren't told, with a way to each, where the relays don't take it", async () => {
    const { page, me } = await signedIn();
    for (const relay of relays) relay.refusePublishFrom.add(me);
    await act(page, "logout").click();
    await act(page, "sign-out-all").waitFor();
    await pastTheDoublePress(page);
    await act(page, "sign-out-all").click();
    await w(page).getByText("The others couldn't be told. Open each one and sign out there.").waitFor({ timeout: 60_000 });
    await shoot(page, "not-told");
    expect(await w(page).locator("a", { hasText: "Open Forge" }).getAttribute("href")).toBe("https://forge.bitblocks.network");
    expect(await listed(page)).toBe(2);
    await page.context().close();
  }, 240_000);
});
