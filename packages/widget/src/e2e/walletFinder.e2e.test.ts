/**
 * The wallet's lock and limits (docs/paying.md PY5, docs/ecash.md): the lock offered once, and a
 * limit raised only by the person whose account it is. BitLogin's own page, stand-in relays, a throwaway account, and a
 * stand-in for the wallet's code, so no sats and no mint. Pictures where BITLOGIN_SHOTS names a folder.
 */
import { createServer, type Server } from "node:http";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Browser, Page } from "playwright";
import { MockRelay } from "../../../core/src/test-support/mockRelay.js";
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

describe.skipIf(!playwright)("the wallet's lock and limits", () => {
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
      if (path === "/connect/index.html") body = body.toString("utf8").replace('<html lang="en">', `<html lang="en" data-vault-relays="${list}" data-discovery-relays="${list}">`);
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
    if (SHOTS) await page.screenshot({ path: join(SHOTS, `wallet-finder-${name}.png`), fullPage: true });
  };
  const pastTheDoublePress = (page: Page) => page.waitForTimeout(1200);
  /** The wallet's own code, standing in: it holds this many sats at one mint, and nothing goes anywhere. */
  const wallet = (sats: number) => `
    export const PAY_LIMIT = { default: 1000, steps: [1000, 10000, 100000, 0] };
    export const cleanPayLimit = (n) => PAY_LIMIT.steps.includes(n) ? n : 1000;
    export const overPayLimit = (n, limit) => limit !== 0 && n > limit;
    const has = { mints: ["https://mint.example"], tokens: [], offline: false };
    const answers = { state: () => has, balance: () => ${sats}, waiting: () => 0, balances: () => [{ mint: has.mints[0], sats: ${sats} }], unconfirmed: () => [], arrived: () => 0, settled: () => 0,
      peek: async () => has, open: async () => has, mended: async () => 0, check: async () => has, collect: async () => 0 };
    export const createEcashWallet = () => new Proxy(answers, { get: (all, name) => all[name] ?? (name === "then" ? undefined : async () => null) });
  `;
  const LOGIN = `finder-${crypto.randomUUID().slice(0, 8)}`;
  const PASSWORDS = new Map<Page, { name: string; password: string }>();
  /** A new account on BitLogin's own page, and its wallet opened. */
  const walletOpen = async (sats: number, n: number) => {
    const context = await browser.newContext({ serviceWorkers: "block", acceptDownloads: true, viewport: { width: 375, height: 760 } });
    const page = await context.newPage();
    await page.route("**/vendor/bitlogin/bitlogin-ecash.js*", (route) => route.fulfill({ contentType: "text/javascript", body: wallet(sats) }));
    await page.goto(`${at}/connect/`);
    const name = `${LOGIN}-${n}`;
    await act(page, "goto-create").click();
    await w(page).locator('form[data-form="create-name"] input[name="loginName"]').fill(name);
    await w(page).locator('form[data-form="create-name"] button[type="submit"]').click();
    const password = await w(page).locator('form[data-form="create-credential"] input[type="password"]').first().inputValue();
    await w(page).locator("#saved-check").check();
    await w(page).locator('form[data-form="create-credential"] button[type="submit"]').click();
    await act(page, "download-phrase").click({ timeout: 120_000 });
    await pastTheDoublePress(page);
    await act(page, "phrase-file-read").click();
    await w(page).locator(".pubkey").waitFor({ timeout: 60_000 });
    PASSWORDS.set(page, { name, password });
    await again(page);
    return page;
  };
  const again = async (page: Page) => {
    await page.goto(`${at}/connect/?again=${Math.floor(performance.now())}#wallet`);
    await page.locator('[data-ecash="home"]').waitFor({ state: "visible", timeout: 60_000 });
    await page.locator("#ecash-limit-form button:enabled").waitFor({ timeout: 30_000 });
  };

  it("offers the lock above 5,000 sats, until it is answered, and leads to it", async () => {
    const page = await walletOpen(5001, 1);
    const offer = page.locator("#ecash-lock");
    await offer.waitFor({ state: "visible", timeout: 30_000 });
    expect(await offer.textContent()).toContain("Anyone who opens this browser can spend these. Lock BitLogin with a PIN or your fingerprint?");
    await shoot(page, "lock-offer");
    await page.locator("#ecash-lock-yes").click();
    await w(page).locator('form[data-form="lock-enable"]').waitFor({ timeout: 30_000 });
    await shoot(page, "lock-screen");
    // Gone back from there without turning it on: offered again. "Not now" is an answer, on this device.
    await again(page);
    await offer.waitFor({ state: "visible", timeout: 30_000 });
    await page.locator("#ecash-lock-no").click();
    expect(await offer.isVisible()).toBe(false);
    await again(page);
    await page.waitForTimeout(1500);
    expect(await offer.isVisible()).toBe(false);
    await page.context().close();
  }, 240_000);

  it("isn't offered in a headset, where no password is typed for a limit either", async () => {
    const page = await walletOpen(5001, 3);
    await page.locator("#ecash-lock").waitFor({ state: "visible", timeout: 30_000 });
    // The same browser and wallet, as a headset: only that makes the difference.
    const headset = await page.context().newPage();
    await asHeadset(headset);
    await headset.route("**/vendor/bitlogin/bitlogin-ecash.js*", (route) => route.fulfill({ contentType: "text/javascript", body: wallet(5001) }));
    await again(headset);
    await headset.waitForTimeout(1500);
    expect(await headset.locator("#ecash-total").textContent()).toBe("5,001");
    expect(await headset.locator("#ecash-lock").isVisible()).toBe(false);

    await headset.locator("#ecash-limit").selectOption("10000");
    await headset.locator('#ecash-limit-form button[type="submit"]').click();
    await headset.getByText("Raise this limit on your phone or computer. It counts here too.").waitFor({ timeout: 30_000 });
    expect(await headset.locator("#prove-password").isVisible()).toBe(false);
    expect(await headset.locator("#prove-passkey").isVisible()).toBe(false);
    await page.context().close();
  }, 240_000);

  it("offers no lock at 5,000, and raises a limit only for the password", async () => {
    const page = await walletOpen(5000, 2);
    await page.waitForTimeout(1500);
    expect(await page.locator("#ecash-lock").isVisible()).toBe(false);

    const raise = async (to: string) => {
      await page.locator("#ecash-limit").selectOption(to);
      await page.locator('#ecash-limit-form button[type="submit"]').click();
    };
    await raise("10000");
    await page.locator("#prove").waitFor({ state: "visible", timeout: 30_000 });
    expect(await page.locator("#ecash").isVisible()).toBe(false);
    await shoot(page, "is-it-you");
    await page.locator("#prove-no").click();
    await page.locator("#ecash-limit-note").filter({ hasText: "Nothing changed. A site can ask you for at most 1,000 sats at once" }).waitFor();
    expect(await page.locator("#ecash-limit").inputValue()).toBe("1000");

    await raise("10000");
    const { name, password } = PASSWORDS.get(page)!;
    await page.locator("#prove-name").fill(name);
    await page.locator("#prove-password").fill("not the password of this account 12");
    await page.locator('#prove-form button[type="submit"]').click();
    await page.locator("#prove-error").waitFor({ state: "visible", timeout: 60_000 });
    await shoot(page, "wrong-password");
    await page.locator("#prove-password").fill(password);
    await page.locator('#prove-form button[type="submit"]').click();
    await page.locator("#ecash-limit-note").filter({ hasText: "at most 10,000 sats" }).waitFor({ timeout: 60_000 });
    expect(await page.locator("#prove-password").inputValue()).toBe("");
    // Down again: nothing is asked.
    await raise("1000");
    await page.locator("#ecash-limit-note").filter({ hasText: "at most 1,000 sats" }).waitFor({ timeout: 30_000 });
    expect(await page.locator("#prove").isVisible()).toBe(false);
    await page.context().close();
  }, 240_000);
});
