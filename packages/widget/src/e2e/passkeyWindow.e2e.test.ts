/**
 * BitLogin's passkey window, in a browser (docs/one-site-login.md, "Firefox: the passkey window"). Two local copies of
 * the built demo stand for the two addresses: the asker (as login.bitportal.network, its account page) names the other as its passkey
 * window (`data-passkey-window`), and the window's copy stands for bitlogin.network. Only the window's pages are given
 * a virtual authenticator: a prompt the asker ran itself would find none and never end, so each answer here came
 * through the window.
 *
 * What a virtual authenticator can't show: a passkey made in one window used again in the next. Each window is a new
 * page with its own authenticator, and a passkey moved between them loses its PRF secret (tried, 2026-12-09). Signing
 * in again with the same passkey through the window is the owner's check, in Firefox on a desktop.
 */
import { createServer, type Server } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MockRelay } from "../../../core/src/test-support/mockRelay.js";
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
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

describe.skipIf(!playwright)("BitLogin's passkey window", () => {
  let relays: MockRelay[];
  let asker: { server: Server; origin: string };
  let passkeyAt: { server: Server; origin: string };

  /**
   * The built demo at a local address of its own; `askVia` makes it a page that asks a passkey window, and `answer` a
   * passkey window that answers that address (as bitlogin.network's answers login.bitportal.network only).
   */
  const serve = (relayList: string, askVia: () => string, answer: () => string = () => ""): Promise<{ server: Server; origin: string }> =>
    new Promise((done) => {
      const server = createServer(async (req, res) => {
        const url = new URL(req.url ?? "/", "http://x");
        const relative = url.pathname.endsWith("/") ? `${url.pathname}index.html` : url.pathname;
        const file = join(DIST, normalize(relative).replace(/^(\.\.[/\\])+/u, ""));
        if (!existsSync(file)) return void res.writeHead(404).end();
        let body: Buffer | string = await readFile(file);
        if (relative === "/demo.html") {
          body = body.toString("utf8").replace('<bitlogin-auth id="bitlogin-widget">', `<bitlogin-auth id="bitlogin-widget" vault-relays="${relayList}" discovery-relays="${relayList}">`);
        }
        if (relative === "/connect/index.html") body = body.toString("utf8").replace('<html lang="en">', `<html lang="en" data-vault-relays="${relayList}" data-discovery-relays="${relayList}"${askVia() ? ` data-passkey-window="${askVia()}"` : ""}${answer() ? ` data-passkey-asker="${answer()}"` : ""}>`);
        res.writeHead(200, { ...liveHeaders(url.pathname), "content-type": MIME[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" }).end(body);
      });
      // localhost, not an IP: a passkey takes no bare address for its domain. Two ports are two addresses.
      server.listen(0, "127.0.0.1", () => done({ server, origin: `http://localhost:${(server.address() as { port: number }).port}` }));
    });

  beforeAll(async () => {
    relays = await Promise.all([MockRelay.start(), MockRelay.start(), MockRelay.start()]);
    const list = relays.map((r) => r.url).join(",");
    passkeyAt = await serve(list, () => "", () => asker.origin);
    asker = await serve(list, () => passkeyAt.origin);
  }, 60_000);

  afterAll(async () => {
    for (const s of [asker, passkeyAt]) s?.server.close();
    await Promise.all((relays ?? []).map((r) => r.close()));
  });

  const AUTHENTICATOR = { protocol: "ctap2", ctap2Version: "ctap2_1", transport: "internal", hasResidentKey: true, hasUserVerification: true, hasPrf: true, isUserVerified: true, automaticPresenceSimulation: true };

  it("makes an account and adds the lock's device unlock through the window, which says who asked; closed early, nothing changes", async () => {
    const browser = await playwright!.chromium.launch();
    try {
      const context = await browser.newContext();
      // Every window this page opens gets a passkey device before its page is served: the page asks for the prompt as
      // soon as it loads, so its document is held until the device is there.
      const windows: { url: string; line: string }[] = [];
      const armed: Promise<void>[] = [];
      let served = 0;
      let holdNext = false;
      context.on("page", (popup) => {
        if (!popup.url().startsWith(passkeyAt.origin) && popup.url() !== "about:blank") return;
        armed.push(
          (async () => {
            const cdp = await context.newCDPSession(popup);
            await cdp.send("WebAuthn.enable");
            // Held: a device that waits for a touch that never comes, so the prompt stays open.
            await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { ...AUTHENTICATOR, ...(holdNext ? { automaticPresenceSimulation: false } : {}) } });
          })()
        );
      });
      // Each line the window says, as it says it: a virtual device answers at once, and the next line follows.
      await context.exposeBinding("passkeyLineSaid", ({ page: from }, line: string) => {
        if (/is asking/u.test(line)) windows.push({ url: from.url(), line });
      });
      await context.addInitScript(() => {
        if (location.hash !== "#passkey") return;
        addEventListener("DOMContentLoaded", () => {
          const line = document.getElementById("passkey-line");
          if (line) new MutationObserver(() => void (globalThis as any).passkeyLineSaid(line.textContent ?? "")).observe(line, { childList: true, characterData: true, subtree: true });
        });
      });
      await context.route(`${passkeyAt.origin}/connect/`, async (route) => {
        const n = served++;
        while (!armed[n]) await sleep(20);
        await armed[n];
        await route.continue();
      });
      const page = await context.newPage();
      const errors: string[] = [];
      page.on("pageerror", (err) => errors.push(String(err)));
      // BitLogin's own account page (/connect/, opened on its own): the page a person signs in on at
      // login.bitportal.network. It sends no opener policy, so the window it opens keeps its link back.
      await page.goto(`${asker.origin}/connect/`, { waitUntil: "domcontentloaded" });
      const widget = page.locator("bitlogin-auth");
      await widget.locator('[data-action="toggle-more"]').waitFor({ timeout: 30_000 });
      if ((await widget.locator('[data-action="goto-passkey"]').count()) === 0) await widget.locator('[data-action="toggle-more"]').click();
      await widget.locator('[data-action="goto-passkey"]').click();

      // A new passkey, through the window: the account is made here, from what it answered.
      await widget.locator('[data-action="passkey-register"]').click();
      await widget.locator('[data-action="passkey-new"]').waitFor({ timeout: 60_000 });
      await expect.poll(() => windows.length).toBe(1);
      expect(windows[0]?.url).toBe(`${passkeyAt.origin}/connect/#passkey`);
      expect(windows[0]?.line).toBe(`${new URL(asker.origin).host} is asking to use your BitLogin passkey to make your BitLogin account with a new passkey.`);
      await widget.locator('[data-action="passkey-new"]').click();
      await widget.locator(".phrase-word").first().waitFor({ timeout: 60_000 });
      const words = (await widget.locator(".phrase-word").allTextContents()).map((c) => c.replace(/^\s*\d+\.\s*/u, "").trim());
      await widget.locator('[data-action="goto-verify-phrase"]').click();
      const inputs = widget.locator('form[data-form="verify-phrase"] input');
      for (let i = 0; i < (await inputs.count()); i++) await inputs.nth(i).fill(words[Number((await inputs.nth(i).getAttribute("name"))!.replace("confirm-", ""))]!);
      await widget.locator('form[data-form="verify-phrase"] button[type="submit"]').click();
      await widget.locator(".pubkey").waitFor({ timeout: 60_000 });

      // The lock, and its device unlock added through the window.
      await widget.locator('[data-action="goto-lock-settings"]').click();
      await widget.locator('form[data-form="lock-enable"] input[name="newLockPin"]').fill("246810");
      await widget.locator('form[data-form="lock-enable"] input[name="newLockPinAgain"]').fill("246810");
      await widget.locator('form[data-form="lock-enable"] button[type="submit"]').click();
      await widget.locator('[data-action="lock-device-add"]').waitFor({ timeout: 60_000 });
      await sleep(1200);
      await widget.locator('[data-action="lock-device-add"]').click();
      await widget.locator('[data-action="lock-device-remove"]').waitFor({ timeout: 60_000 });
      await expect.poll(() => windows.length).toBe(2);
      expect(windows[1]?.line).toBe(`${new URL(asker.origin).host} is asking to use your BitLogin passkey to add this device's unlock to your BitLogin lock.`);

      // Locked, the device's unlock is offered; its window closed before it answers changes nothing: still locked,
      // and the PIN still opens it.
      await widget.locator('[data-action="goto-dashboard"]').first().click();
      await sleep(1200);
      await widget.locator('[data-action="lock-now"]').click();
      await widget.locator('[data-action="lock-device-open"]').waitFor({ timeout: 30_000 });
      holdNext = true;
      await sleep(1200);
      const [held] = await Promise.all([context.waitForEvent("page"), widget.locator('[data-action="lock-device-open"]').click()]);
      await held.locator("#passkey-line", { hasText: "to open your BitLogin lock" }).waitFor({ timeout: 30_000 });
      await held.close();
      await widget.locator(".notice.error", { hasText: "The device didn't unlock it" }).waitFor({ timeout: 30_000 });
      expect(await widget.locator(".pubkey").count()).toBe(0);
      await widget.locator('form[data-form="lock-open"] input[name="lockPin"]').fill("246810");
      await widget.locator('form[data-form="lock-open"] button[type="submit"]').click();
      await widget.locator(".pubkey").waitFor({ timeout: 60_000 });
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
    }
  }, 300_000);

  it("says nothing to any other address: no message, no prompt, even to an ask sent blind", async () => {
    const browser = await playwright!.chromium.launch();
    try {
      const context = await browser.newContext();
      // An address of no BitLogin copy (a local one counts as BitLogin's own, for the tests), with nothing on it.
      await context.route("https://stranger.example/", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>stranger</title>" }));
      const page = await context.newPage();
      await page.goto("https://stranger.example/");
      const [popup] = await Promise.all([context.waitForEvent("page"), page.evaluate((at) => void ((globalThis as any).opened = window.open(`${at}/connect/#passkey`, "x", "popup")), passkeyAt.origin)]);
      await popup.waitForLoadState("domcontentloaded");
      // The other address asks as login.bitportal.network would, for a sign-in, again and again, without being told
      // the window is there; and listens for anything at all from it.
      const heard = await page.evaluate(
        (at) =>
          new Promise<unknown[]>((done) => {
            const heard: unknown[] = [];
            addEventListener("message", (e) => void heard.push({ origin: e.origin, data: e.data }));
            const blind = setInterval(() => (globalThis as any).opened.postMessage({ bitlogin: "bitlogin-passkey", t: "ask", ask: "sign-in" }, at), 300);
            setTimeout(() => {
              clearInterval(blind);
              done(heard);
            }, 6000);
          }),
        passkeyAt.origin
      );
      expect(heard).toEqual([]);
      // No prompt was started: the window never said who was asking.
      expect(await popup.locator("#passkey-line").textContent()).not.toContain("is asking");
    } finally {
      await browser.close();
    }
  }, 120_000);
});
