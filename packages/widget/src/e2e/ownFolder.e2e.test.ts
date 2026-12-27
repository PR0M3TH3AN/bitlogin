/**
 * A folder of its own in the person's files, for the Forge (docs/own-files.md), as a person does it: BitLogin's built
 * pages with the live site's headers, a pretend Forge at its own address, a throwaway account, stand-in relays and a
 * stand-in file server. Nothing leaves this machine.
 *
 * The Content-Security-Policy is the live site's too: BitLogin's worker reaches no file server, and the frame carries.
 *
 * With BITLOGIN_SHOTS set, pictures of what asks (BitLogin's window at a first sign-in and later, the phone's Allow),
 * of Sites you allowed, and of Files at the largest things.
 */
import { createServer, type Server } from "node:http";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import type { Browser, BrowserContext, Page } from "playwright";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { registerAccount } from "../../../core/src/account/create.js";
import { MockRelay } from "../../../core/src/test-support/mockRelay.js";
import { startMockBlossom, type MockBlossom } from "../drive/mockBlossom.js";
import { FOLDER_SERVER_LINE, FOLDER_WORDS } from "../embedded/ownFolder.js";
import { liveHeaders, livePolicy } from "./liveHeaders.js";

const DIST = fileURLToPath(new URL("../../../demo/dist/", import.meta.url));
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".wasm": "application/wasm", ".woff2": "font/woff2" };
const SHOTS = process.env.BITLOGIN_SHOTS ?? "";
const FORGE = "https://forge.bitblocks.network";
const FAMILY = "https://*.bitblocks.network";
const WORLD = "a".repeat(24);

let playwright: typeof import("playwright") | null = null;
try {
  playwright = await import("playwright");
  if (!existsSync(playwright.chromium.executablePath())) playwright = null;
} catch {
  playwright = null;
}

/** A world as the kit makes one: its signer's frame, its own window for a question, and what it heard. */
const worldPage = (signIn: string) => `<!doctype html><meta charset="utf-8"><title>The Forge, pretend</title>
<iframe id="signer" src="${signIn}/signer/" style="width:1px;height:1px;border:0"></iframe>
<button id="in">Sign in</button><button id="phone">Sign In using Phone</button><button id="allow">Save to my files</button>
<script type="module">
  const SIGNIN = "${signIn}", frame = document.getElementById("signer");
  window.heard = [];
  window.windows = 0;
  const open = (path, name) => { window.windows++; window.open(SIGNIN + path, name, "popup,width=460,height=660"); };
  addEventListener("message", (e) => {
    if (e.source !== frame.contentWindow || e.origin !== SIGNIN) return;
    window.heard.push(e.data);
  });
  const post = (m) => frame.contentWindow.postMessage({ nswp: "nswp-signer", v: 1, ...m }, SIGNIN);
  let n = 0;
  // The first answer to a question.
  window.ask = (m) => new Promise((done) => {
    const id = "q" + ++n;
    const on = (e) => {
      if (e.source !== frame.contentWindow || e.origin !== SIGNIN || !e.data || e.data.id !== id) return;
      removeEventListener("message", on);
      done(e.data);
    };
    addEventListener("message", on);
    post({ ...m, id });
  });
  // One save, and how it ended.
  window.save = (m, size) => new Promise((done) => {
    const id = "s" + ++n;
    const on = (e) => {
      if (e.source !== frame.contentWindow || e.origin !== SIGNIN || e.data?.id !== id || e.data.t === "own-saving") return;
      removeEventListener("message", on);
      done(e.data);
    };
    addEventListener("message", on);
    post({ t: "own-put", key: "${WORLD}", name: "Palm Bay", type: "application/gzip", bytes: crypto.getRandomValues(new Uint8Array(size)), ...m, id });
  });
  document.getElementById("in").onclick = () => open("/connect/", "nswp-connect");
  document.getElementById("phone").onclick = () => open("/headset/", "bitlogin-headset");
  // As the kit does: asked, and BitLogin's window opened, in the press itself. A browser opens none for an answer that comes later.
  document.getElementById("allow").onclick = () => { window.ask({ t: "want", more: ["own-files"] }); open("/connect/", "nswp-connect"); };
</script>`;

describe.skipIf(!playwright)("a folder of its own in the person's files", () => {
  let relays: MockRelay[] = [];
  let server: Server;
  let origin = "";
  let browser: Browser;
  let account: { loginName: string; password: string };
  let blossom: MockBlossom;

  beforeAll(async () => {
    relays = await Promise.all([1, 2, 3].map(() => MockRelay.start()));
    blossom = await startMockBlossom();
    const list = relays.map((r) => r.url).join(",");
    server = createServer(async (req, res) => {
      const url = new URL(req.url ?? "/", "http://x");
      const relative = url.pathname.endsWith("/") ? `${url.pathname}index.html` : url.pathname;
      const file = join(DIST, normalize(relative).replace(/^(\.\.[/\\])+/u, ""));
      if (!existsSync(file)) return void res.writeHead(404).end();
      let body: Buffer | string = await readFile(file);
      if (relative.endsWith(".html")) body = body.toString("utf8").replace('<html lang="en">', `<html lang="en" data-vault-relays="${list}" data-discovery-relays="${list}">`).replace('<bitlogin-auth id="bitlogin-widget">', `<bitlogin-auth id="bitlogin-widget" vault-relays="${list}" discovery-relays="${list}">`);
      res.writeHead(200, { ...liveHeaders(url.pathname), "content-security-policy": livePolicy(url.pathname), "content-type": MIME[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" }).end(body);
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    origin = `http://localhost:${(server.address() as { port: number }).port}`;
    browser = await playwright!.chromium.launch({ args: ["--disable-features=LocalNetworkAccessChecks"] });
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
    server?.close();
    await blossom?.close();
    await Promise.all(relays.map((r) => r.close()));
  });

  /** A browser with the account signed in on BitLogin's own page. */
  async function signedIn(options: Parameters<Browser["newContext"]>[0] = {}, who: { loginName: string; password: string } = account): Promise<BrowserContext> {
    const context = await browser.newContext({ serviceWorkers: "block", ...options });
    const page = await context.newPage();
    await page.goto(`${origin}/demo.html`, { waitUntil: "domcontentloaded" });
    const widget = page.locator("#bitlogin-widget");
    await widget.locator('[data-action="goto-login"]').first().click({ timeout: 60_000 });
    await widget.locator('form[data-form="login"] input[name="loginName"]').fill(who.loginName);
    await widget.locator('form[data-form="login"] input[name="password"]').fill(who.password);
    await widget.locator('form[data-form="login"] button[type="submit"]').click();
    await widget.locator(".pubkey").waitFor({ timeout: 120_000 });
    await page.close();
    return context;
  }
  async function forge(context: BrowserContext): Promise<Page> {
    await context.route(`${FORGE}/**`, (route) => route.fulfill({ contentType: MIME[".html"]!, headers: { "cache-control": "no-store" }, body: worldPage(origin) }));
    const page = await context.newPage();
    await page.goto(`${FORGE}/`);
    await heard(page, (m) => m.t === "ready");
    return page;
  }
  const heard = async (page: Page, is: (m: any) => boolean) => void (await expect.poll(async () => ((await page.evaluate(() => (window as any).heard)) as any[]).some(is), { timeout: 60_000 }).toBe(true));
  const ask = (page: Page, m: Record<string, unknown>): Promise<any> => page.evaluate((q) => (window as any).ask(q), m);
  const shots = async (page: Page, name: string, size: { width: number; height: number }, fullPage = false) => {
    if (!SHOTS) return;
    const before = page.viewportSize();
    await page.setViewportSize(size);
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await page.screenshot({ path: join(SHOTS, `folder-${name}-${colorScheme}.png`), fullPage, animations: "disabled" });
    }
    if (before) await page.setViewportSize(before);
  };
  /** The phone's page, from the headset's press to its question before the one Allow. */
  async function untilAsked(phone: BrowserContext, headset: BrowserContext, page: Page): Promise<Page> {
    const [hs] = await Promise.all([headset.waitForEvent("page"), page.click("#phone")]);
    const code = hs.locator("#code").filter({ hasText: /^[0-9A-Z]{4}-[0-9A-Z]{4}$/u });
    await code.waitFor({ timeout: 60_000 });
    const pair = await phone.newPage();
    await pair.goto(`${origin}/pair/#${((await code.textContent()) ?? "").trim()}`);
    await pair.locator("#step-holding").waitFor({ state: "visible", timeout: 60_000 });
    await pair.waitForTimeout(1000);
    await pair.locator("#holding-yes").click();
    await pair.locator("#step-number").waitFor({ state: "visible", timeout: 60_000 });
    await hs.locator("#number-line").waitFor({ state: "visible", timeout: 30_000 });
    const number = ((await hs.locator("#number").textContent()) ?? "").trim();
    await pair.waitForTimeout(1000);
    await pair.locator("#numbers button", { hasText: number }).click();
    await pair.locator("#step-ask").waitFor({ state: "visible", timeout: 60_000 });
    return pair;
  }

  beforeEach(async () => {
    account = { loginName: `folder-${crypto.randomUUID().slice(0, 8)}`, password: `throwaway ${crypto.randomUUID()}` };
    await registerAccount({ ...account, vaultRelayUrls: relays.map((r) => r.url) });
  }, 60_000);
  const allowed = async (page: Page): Promise<boolean> => ((await ask(page, { t: "state" })).more ?? []).includes("own-files");
  /** Signs in through BitLogin's window, with what is done there once its card is up. */
  async function signIn(context: BrowserContext, page: Page, atCard: (win: Page) => Promise<void>): Promise<void> {
    const [win] = await Promise.all([context.waitForEvent("page"), page.click("#in")]);
    await win.locator("#allow-family").waitFor({ state: "visible", timeout: 60_000 });
    await atCard(win);
    await win.waitForTimeout(1200);
    await win.locator("#allow-family").click();
    await heard(page, (m) => m.t === "state" && m.unlocked);
    await expect.poll(() => win.isClosed(), { timeout: 30_000 }).toBe(true);
  }

  it("said on the card at a first sign-in, kept with its Allow, and a world is saved and opened again", async () => {
    const context = await signedIn();
    try {
      // The person's file server, chosen on their own Files page.
      const files = await context.newPage();
      await files.goto(`${origin}/connect/#files`, { waitUntil: "domcontentloaded" });
      await files.locator('#files [data-files="servers"]').waitFor({ state: "visible", timeout: 60_000 });
      await files.locator("#files:not(.files-checking)").waitFor({ timeout: 60_000 });
      await files.locator("#files-server").fill(blossom.url);
      await files.locator('#files-server-form button[type="submit"]').click();
      await files.locator(`#files-mine li[data-server="${blossom.url}"]`).waitFor({ timeout: 30_000 });
      await files.close();

      const page = await forge(context);
      await ask(page, { t: "want", family: FAMILY });
      await ask(page, { t: "want", more: ["own-files"] });
      await signIn(context, page, async (win) => {
        expect(await win.locator("#own-folder").isVisible(), "the line is on the card").toBe(true);
        expect(await win.locator("#own-folder-line").innerText()).toBe(FOLDER_WORDS.line);
        expect(await win.locator("#own-folder-small").innerText()).toBe(FOLDER_WORDS.small);
        expect(await win.locator("#own-folder-server").isVisible(), "they chose their own server").toBe(false);
        await shots(win, "first-allow", { width: 460, height: 660 }, true);
        await shots(win, "first-allow-375", { width: 375, height: 812 }, true);
      });
      await expect.poll(() => allowed(page), { timeout: 30_000, interval: 1000 }).toBe(true);
      const save = (m: Record<string, unknown>, size: number): Promise<any> => page.evaluate(([a, b]) => (window as any).save(a, b), [m, size] as const);
      const first = await save({}, 3000);
      expect(first).toMatchObject({ t: "own-saved", listed: true, size: 3000 });
      const named = await save({ checkpoint: "Before the roof", base: first.file }, 9000);
      expect(named).toMatchObject({ t: "own-saved", listed: true, size: 9000 });
      const back = await page.evaluate((file) => (window as any).ask({ t: "own-get", file }).then((m: any) => [m.t, m.bytes?.length]), named.file);
      expect(back).toEqual(["file", 9000]);
      expect(await page.evaluate(() => (window as any).windows)).toBe(1);

      // Signed in again: allowed already, so the card says nothing of it.
      const again = await context.newPage();
      await again.goto(`${origin}/connect/#files-largest`, { waitUntil: "domcontentloaded" });
      await again.locator("#files-list li[data-file]").nth(1).waitFor({ timeout: 60_000 });
      await again.locator("#files:not(.files-checking)").waitFor({ timeout: 60_000 });
      // Every file of every folder, the largest first, each with where it is.
      const rows = await again.locator("#files-list li[data-file]").evaluateAll((all) => all.map((row) => [row.querySelector(".files-name")!.textContent, row.querySelector(".files-meta")!.textContent]));
      expect(rows).toHaveLength(2);
      expect(rows[0]![0]).toMatch(/Before the roof[\s\S]*Palm Bay/u);
      expect(rows[1]![0]).toMatch(/Palm Bay/u);
      expect(await again.locator("#files-list li[data-folder]").count()).toBe(0);
      expect(again.url()).toBe(`${origin}/connect/#files-largest`);
      await shots(again, "largest", { width: 460, height: 760 }, true);
      await shots(again, "largest-375", { width: 375, height: 812 }, true);
      // Back to the folders by the path.
      await again.locator("#files-path button").first().click();
      await again.locator("#files-list li[data-folder]").first().waitFor({ timeout: 10_000 });
      expect(await again.locator("#files-list li[data-file]").count()).toBe(0);
    } finally {
      await context.close();
    }
  }, 300_000);

  it("somebody who has just signed in again saves at once: a save asks for no password", async () => {
    // The version each save is made from, as the Forge says it.
    let base: string | undefined;
    const signedInAndSaved = async (first: boolean) => {
      const context = await signedIn();
      try {
        if (first) {
          const files = await context.newPage();
          await files.goto(`${origin}/connect/#files`, { waitUntil: "domcontentloaded" });
          await files.locator('#files [data-files="servers"]').waitFor({ state: "visible", timeout: 60_000 });
          await files.locator("#files:not(.files-checking)").waitFor({ timeout: 60_000 });
          await files.locator("#files-server").fill(blossom.url);
          await files.locator('#files-server-form button[type="submit"]').click();
          await files.locator(`#files-mine li[data-server="${blossom.url}"]`).waitFor({ timeout: 30_000 });
          await files.close();
        }
        const page = await forge(context);
        await ask(page, { t: "want", family: FAMILY });
        await ask(page, { t: "want", more: ["own-files"] });
        // Each round is a brand-new browser, which knows of no yes and asks no relay for one: the line stands in the one Allow
        // that has to come anyway (decided 25 December 2026).
        await signIn(context, page, async (win) => expect(await win.locator("#own-folder").isVisible()).toBe(true));
        await expect.poll(() => allowed(page), { timeout: 30_000, interval: 1000 }).toBe(true);
        const save = (m: Record<string, unknown>, size: number): Promise<any> => page.evaluate(([a, b]) => (window as any).save(a, b), [m, size] as const);
        const saved = await save(base ? { base } : {}, 3000);
        expect(saved, JSON.stringify(saved)).toMatchObject({ t: "own-saved", listed: true, size: 3000 });
        base = saved.file;
        // Only the sign-in's own window was opened, and it is closed: nobody was asked who they are.
        expect(await page.evaluate(() => (window as any).windows)).toBe(1);
        expect(context.pages()).toEqual([page]);
        // Signed out of the site and in again in this same browser, which knows the yes: the card says nothing of it.
        if (first) {
          expect(await ask(page, { t: "lock" })).toMatchObject({ t: "state", unlocked: false });
          await ask(page, { t: "want", family: FAMILY });
          await ask(page, { t: "want", more: ["own-files"] });
          await signIn(context, page, async (win) => expect(await win.locator("#own-folder").isVisible(), "asked once is asked once").toBe(false));
          await expect.poll(() => allowed(page), { timeout: 30_000, interval: 1000 }).toBe(true);
          // One that doesn't say which version it was made from would cover the one there is: told so, and nothing else is wrong.
          const blind = await save({}, 2000);
          expect(blind, JSON.stringify(blind)).toMatchObject({ t: "refused", why: "newer", files: [base] });
          const next = await save({ base }, 2000);
          expect(next, JSON.stringify(next)).toMatchObject({ t: "own-saved", listed: true, size: 2000 });
          base = next.file;
        }
      } finally {
        await context.close();
      }
    };
    await signedInAndSaved(true);
    await signedInAndSaved(false);
  }, 300_000);

  it("somebody with no file server reads that BitRelay keeps their files, and it is on their list after Allow", async () => {
    const newcomer = { loginName: `newcomer-${Date.now()}`, password: "a long stand-in password for this test 8" };
    await registerAccount({ ...newcomer, vaultRelayUrls: relays.map((r) => r.url) });
    const context = await signedIn({}, newcomer);
    try {
      // Nothing here goes to the real one.
      await context.route("https://blossom.bitblocks.network/**", (route) => route.abort());
      const page = await forge(context);
      await ask(page, { t: "want", family: FAMILY });
      await ask(page, { t: "want", more: ["own-files"] });
      await signIn(context, page, async (win) => {
        expect(await win.locator("#own-folder-small").innerText()).toBe(FOLDER_WORDS.small);
        expect(await win.locator("#own-folder-server").innerText()).toBe(FOLDER_SERVER_LINE);
        await shots(win, "first-allow-bitrelay", { width: 460, height: 660 }, true);
        await shots(win, "first-allow-bitrelay-375", { width: 375, height: 812 }, true);
      });
      await expect.poll(() => allowed(page), { timeout: 30_000, interval: 1000 }).toBe(true);
      const files = await context.newPage();
      await files.goto(`${origin}/connect/#files`, { waitUntil: "domcontentloaded" });
      await files.locator("#files:not(.files-checking)").waitFor({ timeout: 60_000 });
      // With a server on the list, Files opens at the files themselves: the servers are a press away.
      await files.locator("#files-go-servers").click();
      await files.locator('#files-mine li[data-server="https://blossom.bitblocks.network"]').waitFor({ timeout: 60_000 });
    } finally {
      await context.close();
    }
  }, 300_000);

  it("asked later from the world's own press, and taken back on Sites you allowed it ends", async () => {
    const context = await signedIn();
    try {
      // This account has no file server, so its Allow puts BitRelay on the list. Nothing here goes to the real one.
      await context.route("https://blossom.bitblocks.network/**", (route) => route.abort());
      const page = await forge(context);
      await ask(page, { t: "want", family: FAMILY });
      // Not asked for before the sign-in: the card says nothing of it.
      await signIn(context, page, async (win) => expect(await win.locator("#own-folder").isVisible()).toBe(false));
      expect(await allowed(page)).toBe(false);
      expect(await page.evaluate(() => (window as any).save({}, 100))).toMatchObject({ t: "refused", why: "not-allowed" });
      const asked = async () => {
        const [win] = await Promise.all([context.waitForEvent("page"), page.click("#allow")]);
        await win.locator("#confirm").waitFor({ state: "visible", timeout: 60_000 });
        expect(await win.locator("#confirm-title").innerText()).toBe(FOLDER_WORDS.line);
        expect(await win.locator("#confirm-warning").innerText()).toBe(FOLDER_WORDS.small);
        expect(await win.locator("#confirm-site").innerText()).toBe(FORGE);
        // The short wait before Allow counts begins again when this line comes.
        await win.locator("#confirm-server").waitFor({ state: "visible", timeout: 30_000 });
        expect(await win.locator("#confirm-server").innerText()).toBe(FOLDER_SERVER_LINE);
        await win.waitForTimeout(1200);
        return win;
      };
      const first = await asked();
      await first.locator("#confirm-no").click();
      await expect.poll(() => first.isClosed(), { timeout: 20_000 }).toBe(true);
      expect(await allowed(page)).toBe(false);
      // Their window closed on the question: the next press puts it again, however soon. A third within a minute isn't refused.
      await (await asked()).close();
      await page.waitForTimeout(2000);
      expect(await allowed(page)).toBe(false);
      const second = await asked();
      await shots(second, "window", { width: 460, height: 660 });
      await second.locator("#confirm-yes").click();
      await expect.poll(() => allowed(page), { timeout: 30_000, interval: 1000 }).toBe(true);

      const sites = await context.newPage();
      await sites.goto(`${origin}/sites/`);
      const row = sites.locator(`#folder-list li[data-site="${FORGE}"]`);
      await row.waitFor({ state: "visible", timeout: 60_000 });
      expect(await sites.locator("#folder-title").innerText()).toBe(FOLDER_WORDS.line);
      expect(await sites.locator("#agents").isVisible(), "they have no computer for agents").toBe(false);
      await shots(sites, "sites", { width: 390, height: 844 }, true);
      await row.getByRole("button", { name: "Take it back" }).click();
      await row.getByRole("button", { name: "Allow", exact: true }).waitFor({ timeout: 60_000 });
      await expect.poll(async () => (await page.evaluate(() => (window as any).save({}, 100))).why, { timeout: 330_000, interval: 15_000 }).toBe("not-allowed");
      expect(await allowed(page)).toBe(false);
    } finally {
      await context.close();
    }
  }, 600_000);

  it("lost right after the sign-in, then closed: the next press within the minute puts the same question, and only a pressed 'Not now' is told as a no", async () => {
    const context = await signedIn();
    try {
      await context.route("https://blossom.bitblocks.network/**", (route) => route.abort());
      const page = await forge(context);
      await ask(page, { t: "want", family: FAMILY });
      const [win] = await Promise.all([context.waitForEvent("page"), page.click("#in")]);
      await win.locator("#allow-family").waitFor({ state: "visible", timeout: 60_000 });
      await win.waitForTimeout(1200);
      // From here on BitLogin's page takes longer to come than the end of a sign-in stands.
      const slow = async (route: import("playwright").Route) => {
        await new Promise((done) => setTimeout(done, 5000));
        await route.continue().catch(() => undefined);
      };
      await context.route(`${origin}/connect/`, slow);
      await win.locator("#allow-family").click();
      await win.locator("#ended-tick").waitFor({ state: "visible", timeout: 60_000 });
      await heard(page, (m) => m.t === "state" && m.unlocked);
      const began = Date.now();
      const before: number = await page.evaluate(() => (window as any).heard.length);
      const sent = context.waitForEvent("request", (r) => r.url() === `${origin}/connect/`);
      await page.click("#allow");
      await sent;
      // The sign-in's end would have closed it by now.
      await page.waitForTimeout(3000);
      expect(win.isClosed(), "the window goes on to the question").toBe(false);
      // Lost: closed before the question was on screen.
      await win.close();
      await context.unroute(`${origin}/connect/`, slow);
      const again = async () => {
        const [shown] = await Promise.all([context.waitForEvent("page"), page.click("#allow")]);
        await shown.locator("#confirm").waitFor({ state: "visible", timeout: 60_000 });
        expect(await shown.locator("#confirm-title").innerText()).toBe(FOLDER_WORDS.line);
        return shown;
      };
      // Closed on the question, twice: four presses within the minute, and one question.
      for (const _ of [1, 2]) {
        await (await again()).close();
        await page.waitForTimeout(1500);
      }
      const last = await again();
      expect(Date.now() - began, "all of it within the minute").toBeLessThan(60_000);
      expect(JSON.stringify(await page.evaluate(() => (window as any).heard))).not.toMatch(/"why":"(declined|slow)"/u);
      expect(await allowed(page)).toBe(false);
      const readable = async (shown: Page) => {
        // The short wait before a press counts begins again when this line comes.
        await shown.locator("#confirm-server").waitFor({ state: "visible", timeout: 30_000 });
        await shown.waitForTimeout(1200);
      };
      await readable(last);
      await last.locator("#confirm-no").click();
      await expect.poll(() => last.isClosed(), { timeout: 20_000 }).toBe(true);
      // Told once, under the id of the first press: the question was the same one all along.
      const since: any[] = await page.evaluate((from) => (window as any).heard.slice(from), before);
      const first = since.find((m) => m.t === "state" && m.id).id;
      expect(since.filter((m) => m.t === "refused")).toEqual([expect.objectContaining({ id: first, why: "declined" })]);
      expect(await allowed(page)).toBe(false);
      // Remembered nowhere here: the site's own button may ask again.
      const later = await again();
      await readable(later);
      await later.locator("#confirm-yes").click();
      await expect.poll(() => allowed(page), { timeout: 30_000, interval: 1000 }).toBe(true);
    } finally {
      await context.close();
    }
  }, 300_000);

  it("allowed with the phone's one Allow, the headset asks nothing more", async () => {
    const phone = await signedIn();
    const headset = await browser.newContext({ serviceWorkers: "block" });
    try {
      const page = await forge(headset);
      await ask(page, { t: "want", family: FAMILY });
      await ask(page, { t: "want", more: ["own-files"] });
      const pair = await untilAsked(phone, headset, page);
      expect(await pair.locator("#ask-folder").isVisible(), "the line is shown").toBe(true);
      expect(await pair.locator("#ask-folder-line").innerText()).toBe(FOLDER_WORDS.line);
      expect(await pair.locator("#ask-folder-small").innerText()).toBe(FOLDER_WORDS.small);
      await pair.waitForTimeout(1000);
      if (await pair.locator("#vr-out").isVisible()) await pair.locator("#vr-out").click();
      await shots(pair, "phone", { width: 375, height: 812 }, true);
      await pair.locator("#ask-family").click();
      await heard(page, (m) => m.t === "state" && m.unlocked);
      const windows = await page.evaluate(() => (window as any).windows);
      // Written beside the sign-in: the headset may look once before it is there, and looks again within the minute.
      await expect.poll(() => allowed(page), { timeout: 90_000, interval: 2000 }).toBe(true);
      expect(await page.evaluate(() => (window as any).windows)).toBe(windows);
    } finally {
      await headset.close();
      await phone.close();
    }
  }, 300_000);
});
