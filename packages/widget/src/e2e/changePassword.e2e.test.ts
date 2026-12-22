/**
 * The password changed after the page was opened again: the login name isn't kept in this browser, so it is typed.
 * BitLogin's built pages, throwaway accounts and stand-in relays on this machine; no real relay is reached.
 */
import { createServer, type Server } from "node:http";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BrowserContext } from "playwright";
import { MockRelay } from "../../../core/src/test-support/mockRelay.js";
import { registerAccount } from "../../../core/src/account/create.js";
import { liveHeaders } from "./liveHeaders.js";

const DIST = fileURLToPath(new URL("../../../demo/dist/", import.meta.url));
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json" };

let playwright: typeof import("playwright") | null = null;
try {
  playwright = await import("playwright");
  if (!existsSync(playwright.chromium.executablePath())) playwright = null;
} catch {
  playwright = null;
}

describe.skipIf(!playwright)("changing the password", () => {
  let relays: MockRelay[] = [];
  let site: { server: Server; origin: string };

  beforeAll(async () => {
    relays = await Promise.all([1, 2, 3, 4].map(() => MockRelay.start()));
    const list = relays.map((r) => r.url).join(",");
    const server = createServer(async (req, res) => {
      const url = new URL(req.url ?? "/", "http://x");
      const relative = url.pathname.endsWith("/") ? `${url.pathname}index.html` : url.pathname;
      const file = join(DIST, normalize(relative).replace(/^(\.\.[/\\])+/u, ""));
      if (!existsSync(file)) return void res.writeHead(404).end();
      let body: Buffer | string = await readFile(file);
      if (relative === "/demo.html") body = body.toString("utf8").replace('<bitlogin-auth id="bitlogin-widget">', `<bitlogin-auth id="bitlogin-widget" vault-relays="${list}" discovery-relays="${list}">`);
      res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream", "cache-control": "no-store", ...liveHeaders(url.pathname) }).end(body);
    });
    site = await new Promise((done) => server.listen(0, "127.0.0.1", () => done({ server, origin: `http://localhost:${(server.address() as { port: number }).port}` })));
  }, 60_000);
  afterAll(async () => {
    site?.server.close();
    await Promise.all(relays.map((relay) => relay.close()));
  });

  const account = async (name: string) => {
    const loginName = `${name}-${crypto.randomUUID().slice(0, 8)}`;
    const password = `throwaway ${crypto.randomUUID()}`;
    await registerAccount({ loginName, password, vaultRelayUrls: relays.map((r) => r.url) });
    return { loginName, password };
  };
  const signIn = async (context: BrowserContext, who: { loginName: string; password: string }) => {
    const page = await context.newPage();
    await page.goto(`${site.origin}/demo.html`, { waitUntil: "domcontentloaded" });
    const widget = page.locator("#bitlogin-widget");
    await widget.locator('[data-action="goto-login"]').first().click({ timeout: 60_000 });
    await widget.locator('form[data-form="login"] input[name="loginName"]').fill(who.loginName);
    await widget.locator('form[data-form="login"] input[name="password"]').fill(who.password);
    await widget.locator('form[data-form="login"] button[type="submit"]').click();
    await widget.locator('[data-action="goto-health"]').waitFor({ timeout: 120_000 });
    return { page, widget };
  };

  it("the password is changed after the page was opened again, with the login name typed; never another account's", async () => {
    const [who, other] = [await account("again"), await account("other")];
    const browser = await playwright!.chromium.launch();
    try {
      const { page, widget } = await signIn(await browser.newContext({ serviceWorkers: "block" }), who);
      await page.reload({ waitUntil: "domcontentloaded" });
      await widget.locator('[data-action="goto-change-password"]').click({ timeout: 60_000 });
      const name = widget.locator('form[data-form="change-password"] input[name="username"]');
      await expect.poll(() => widget.locator("#generatedPassword").inputValue(), { timeout: 30_000 }).not.toBe("");
      const next = await widget.locator("#generatedPassword").inputValue();
      expect(await name.inputValue()).toBe("");
      const change = async (loginName: string, password: string) => {
        await name.fill(loginName, { timeout: 10_000 });
        await widget.locator("#oldPassword").fill(password);
        await widget.locator('form[data-form="change-password"] button[type="submit"]').click();
      };
      await change(other.loginName, other.password);
      await widget.locator(".notice.error", { hasText: "belong to another account" }).waitFor({ timeout: 90_000 });
      expect(await name.inputValue(), "what was typed stays, and can be put right").toBe(other.loginName);
      await change(who.loginName, who.password);
      await widget.locator('[data-action="goto-health"]').waitFor({ timeout: 90_000 });
      await signIn(await browser.newContext({ serviceWorkers: "block" }), { loginName: who.loginName, password: next });
      await signIn(await browser.newContext({ serviceWorkers: "block" }), other);
    } finally {
      await browser.close();
    }
  }, 300_000);
});
