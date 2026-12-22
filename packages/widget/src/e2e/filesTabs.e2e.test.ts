/**
 * Two tabs of one browser on the Files page (docs/files.md): both add a file to the same folder at the same moment, and
 * both files are there after a reload. The browser's own `navigator.locks`, BitLogin's built pages, a throwaway account,
 * and stand-in relays and a stand-in file server on this machine.
 *
 * `BITLOGIN_NO_TURNS=1` hides the locks from both pages: the test must then fail, which shows the two do meet.
 */
import { createServer, type Server } from "node:http";
import { existsSync } from "node:fs";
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
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".wasm": "application/wasm" };

let playwright: typeof import("playwright") | null = null;
try {
  playwright = await import("playwright");
  if (!existsSync(playwright.chromium.executablePath())) playwright = null;
} catch {
  playwright = null;
}

describe.skipIf(!playwright)("the Files page in two tabs", () => {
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
      if (relative === "/demo.html") body = body.toString("utf8").replace('<bitlogin-auth id="bitlogin-widget">', `<bitlogin-auth id="bitlogin-widget" vault-relays="${list}" discovery-relays="${list}">`);
      res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream", "cache-control": "no-store", ...liveHeaders(url.pathname) }).end(body);
    });
    site = await new Promise((done) => server.listen(0, "127.0.0.1", () => done({ server, origin: `http://localhost:${(server.address() as { port: number }).port}` })));
  }, 60_000);
  afterAll(async () => {
    site?.server.close();
    await blossom?.close();
    for (const relay of relays) await relay.close();
  });

  it("both add a file to one folder at the same moment, and both files are there after a reload", async () => {
    const who = { loginName: `tabs-${crypto.randomUUID().slice(0, 8)}`, password: `throwaway ${crypto.randomUUID()}` };
    await registerAccount({ ...who, vaultRelayUrls: relays.map((r) => r.url) });
    const browser = await playwright!.chromium.launch();
    try {
      const context = await browser.newContext({ serviceWorkers: "block" });
      if (process.env.BITLOGIN_NO_TURNS) await context.addInitScript(() => Object.defineProperty(Navigator.prototype, "locks", { get: () => undefined }));
      const first = await context.newPage();
      await first.goto(`${site.origin}/demo.html`, { waitUntil: "domcontentloaded" });
      const widget = first.locator("#bitlogin-widget");
      await widget.locator('[data-action="goto-login"]').first().click({ timeout: 60_000 });
      await widget.locator('form[data-form="login"] input[name="loginName"]').fill(who.loginName);
      await widget.locator('form[data-form="login"] input[name="password"]').fill(who.password);
      await widget.locator('form[data-form="login"] button[type="submit"]').click();
      await widget.locator('[data-action="goto-health"]').waitFor({ timeout: 120_000 });

      /** The Files page: a new account chooses a server first; later it has done reading once nothing is being checked. */
      const files = async (page: Page, screen: "servers" | "browse" = "browse") => {
        // By way of an empty page, so that an address that differs only after the # is loaded anew.
        await page.goto("about:blank");
        await page.goto(`${site.origin}/connect/#files`, { waitUntil: "domcontentloaded" });
        await page.locator(`#files [data-files="${screen}"]`).waitFor({ state: "visible", timeout: 60_000 });
        await page.locator("#files:not(.files-checking)").waitFor({ timeout: 60_000 });
      };
      await files(first, "servers");
      // A file server first, and one folder.
      await first.locator("#files-server").fill(blossom.url);
      await first.locator('#files-server-form button[type="submit"]').click();
      await first.locator(`#files-mine li[data-server="${blossom.url}"]`).waitFor({ timeout: 30_000 });
      await first.locator("#files-back").click();
      await first.locator('#files [data-files="browse"]').waitFor({ state: "visible", timeout: 30_000 });
      await first.locator("#files-new-folder").click();
      await first.locator("#files-ask-input").fill("Shared");
      await first.locator("#files-ask-yes").click();
      await first.locator('#files-list li[data-folder="Shared"]').waitFor({ timeout: 30_000 });

      const second = await context.newPage();
      const tabs = [first, second];
      const openShared = async (page: Page) => {
        await files(page);
        await page.locator('#files-list li[data-folder="Shared"] .files-open').click({ timeout: 30_000 });
      };
      for (const page of tabs) await openShared(page);
      // Relays that take a while to answer: without turns, both would have read before either saves.
      for (const relay of relays) relay.eoseDelayMs = 700;
      await Promise.all(tabs.map((page, i) => page.locator("#files-input").setInputFiles({ name: `tab-${i + 1}.txt`, mimeType: "text/plain", buffer: Buffer.from(`from tab ${i + 1}`) })));
      await Promise.all(tabs.map((page, i) => page.locator(`#files-list li[data-file="tab-${i + 1}.txt"]`).waitFor({ timeout: 60_000 })));
      for (const relay of relays) relay.eoseDelayMs = 0;

      for (const page of tabs) {
        await openShared(page);
        await page.locator("#files-list li[data-file]").first().waitFor({ timeout: 30_000 });
        expect(await page.locator("#files-list li[data-file]").evaluateAll((rows) => rows.map((row) => row.getAttribute("data-file")).sort())).toEqual(["tab-1.txt", "tab-2.txt"]);
      }
      expect(blossom.blobs.size).toBe(2);
    } finally {
      await browser.close();
    }
  }, 240_000);
});
