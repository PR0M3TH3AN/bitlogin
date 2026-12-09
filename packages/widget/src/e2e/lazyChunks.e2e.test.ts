/**
 * What the panel's first screen doesn't need, loaded apart (lazy.ts, 2026-12-08): the passphrase wordlist and the QR
 * code. Fetched at idle after the first paint, so a press that needs one doesn't wait; kept by the service worker, so
 * the create screen and the connection code's QR work offline after a first visit.
 *
 * The timing test runs against any build: `BITLOGIN_LAZY_DIST=<demo dist>` (the build before this, say) to compare.
 *
 * Runs where Playwright's Chromium is installed. No account is made; the relays are stand-ins.
 */
import { createServer, type Server } from "node:http";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MockRelay } from "../../../core/src/test-support/mockRelay.js";

const DIST = process.env.BITLOGIN_LAZY_DIST ?? fileURLToPath(new URL("../../../demo/dist/", import.meta.url));
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json" };

let playwright: typeof import("playwright") | null = null;
try {
  playwright = await import("playwright");
  if (!existsSync(playwright.chromium.executablePath())) playwright = null;
} catch {
  playwright = null;
}

/** The built chunk that holds a piece of code, found by something only it says. */
function chunkWith(marker: string): string | undefined {
  const vendor = join(DIST, "vendor", "bitlogin");
  return readdirSync(vendor).find((f) => /^bitlogin-.+\.js$/u.test(f) && readFileSync(join(vendor, f), "utf8").includes(marker));
}

describe.skipIf(!playwright)("what the first screen doesn't need, fetched apart (2026-12-08)", () => {
  let relays: MockRelay[] = [];
  let site: { server: Server; origin: string };
  /** BitLogin's site gone, its relays not: every request to it is dropped, unanswered (the QR step below). */
  let siteDown = false;

  beforeAll(async () => {
    relays = await Promise.all([MockRelay.start(), MockRelay.start()]);
    const list = relays.map((r) => r.url).join(",");
    site = await new Promise((done) => {
      const server = createServer(async (req, res) => {
        if (siteDown) return void req.socket.destroy();
        const url = new URL(req.url ?? "/", "http://x");
        const relative = url.pathname.endsWith("/") ? `${url.pathname}index.html` : url.pathname;
        const file = join(DIST, normalize(relative).replace(/^(\.\.[/\\])+/u, ""));
        if (!existsSync(file)) return void res.writeHead(404).end();
        let body: Buffer | string = await readFile(file);
        if (relative === "/demo.html") body = body.toString("utf8").replace('<bitlogin-auth id="bitlogin-widget">', `<bitlogin-auth id="bitlogin-widget" vault-relays="${list}" discovery-relays="${list}">`);
        // As bitlogin.network serves them: revalidated every time, so only the service worker keeps anything.
        res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream", "cache-control": "public, max-age=0, must-revalidate" }).end(body);
      });
      server.listen(0, "127.0.0.1", () => done({ server, origin: `http://localhost:${(server.address() as { port: number }).port}` }));
    });
  }, 30_000);

  afterAll(async () => {
    site?.server.close();
    await Promise.all(relays.map((r) => r.close()));
  });

  it("fetches the wordlist and the QR code at idle after the first paint, before any press", async () => {
    const wordlist = chunkWith('"abacus"');
    const qr = chunkWith("#14101f");
    expect(wordlist, "a chunk with the wordlist").toBeTruthy();
    expect(qr, "a chunk with the QR code").toBeTruthy();
    // Neither is loaded with the widget itself: they are not among bitlogin.js's static imports.
    const entry = readFileSync(join(DIST, "vendor", "bitlogin", "bitlogin.js"), "utf8");
    expect(entry).not.toMatch(new RegExp(`from\\s*["']\\./${wordlist}["']`, "u"));
    expect(entry).not.toMatch(new RegExp(`from\\s*["']\\./${qr}["']`, "u"));

    const browser = await playwright!.chromium.launch();
    try {
      const page = await (await browser.newContext({ serviceWorkers: "block" })).newPage();
      const asked: string[] = [];
      page.on("request", (r) => asked.push(new URL(r.url()).pathname.split("/").pop()!));
      await page.goto(`${site.origin}/demo.html`, { waitUntil: "domcontentloaded" });
      await page.locator("bitlogin-auth").locator('[data-action="goto-create"]').waitFor({ timeout: 30_000 });
      // Nothing pressed: both arrive on their own once the browser is idle.
      await expect.poll(() => asked.includes(wordlist!) && asked.includes(qr!), { timeout: 10_000 }).toBe(true);
    } finally {
      await browser.close();
    }
  }, 60_000);

  it("press to the create screen's passphrase, timed", async () => {
    const browser = await playwright!.chromium.launch();
    try {
      const times: number[] = [];
      for (let run = 0; run < 3; run++) {
        const page = await (await browser.newContext({ serviceWorkers: "block" })).newPage();
        await page.goto(`${site.origin}/demo.html`, { waitUntil: "domcontentloaded" });
        const widget = page.locator("bitlogin-auth");
        await widget.locator('[data-action="goto-create"]').waitFor({ timeout: 30_000 });
        // A person reads the screen first: by then the browser has been idle.
        await page.waitForTimeout(1500);
        await widget.locator('[data-action="goto-create"]').click();
        await widget.locator('form[data-form="create-name"] input[name="loginName"]').fill("lazy-timing");
        const pressed = Date.now();
        await widget.locator('form[data-form="create-name"] button[type="submit"]').click();
        await expect.poll(async () => ((await widget.locator("#credential-box").textContent({ timeout: 10_000 })) ?? "").trim().split(" ").length, { timeout: 10_000, intervals: [5] }).toBeGreaterThan(3);
        times.push(Date.now() - pressed);
        await page.close();
      }
      console.log(JSON.stringify({ createPressToPassphraseMs: times, dist: DIST }));
      for (const ms of times) expect(ms).toBeLessThan(1000);
    } finally {
      await browser.close();
    }
  }, 120_000);

  it("a wordlist that doesn't load loses nothing: the recovery is kept, and the screen makes the password once it can", async () => {
    // The page's own way to the wordlist: the small module that makes a passphrase. (The wordlist's chunk itself is
    // also the worker's, which has long since loaded it by the time anything here could fail.) Refused at any
    // address: a retry asks for it under a new one (lazy.ts).
    const maker = chunkWith("Passphrase of ")!;
    expect(maker, "the file that makes a passphrase").toBe("bitlogin-passphrase.js");
    expect(readFileSync(join(DIST, "vendor", "bitlogin", "cryptoWorker.js"), "utf8")).not.toContain(maker);
    const browser = await playwright!.chromium.launch();
    try {
      const context = await browser.newContext({ serviceWorkers: "block" });
      let blocked = true;
      let refused = 0;
      await context.route((url) => url.pathname.endsWith(`/${maker}`), (route) => (blocked ? (refused++, route.abort("internetdisconnected")) : route.continue()));
      const open = async () => {
        const page = await context.newPage();
        await page.goto(`${site.origin}/demo.html`, { waitUntil: "domcontentloaded" });
        const widget = page.locator("bitlogin-auth");
        await widget.locator('[data-action="toggle-more"]').waitFor({ timeout: 30_000 });
        return { page, widget };
      };

      // Making an account: the name is taken, the password screen says it couldn't make one and offers to try again.
      const a = await open();
      await expect.poll(() => refused, { timeout: 10_000 }).toBeGreaterThan(0); // the idle fetch was tried, and failed
      await a.widget.locator('[data-action="goto-create"]').click();
      await a.widget.locator('form[data-form="create-name"] input[name="loginName"]').fill("unmade-name");
      await a.widget.locator('form[data-form="create-name"] button[type="submit"]').click();
      await a.widget.locator("[data-credential-unmade]").waitFor({ timeout: 10_000 });
      expect(await a.widget.locator(".notice.error").count()).toBe(0);
      expect(await a.widget.locator('form[data-form="create-credential"] button[type="submit"]').isDisabled()).toBe(true);
      // No password yet, so none can have been saved: the box can't be ticked (2026-12-08: ticked before the password
      // arrived, it was unticked under the press, and "Please confirm you saved your password" refused the submit).
      expect(await a.widget.locator("#saved-check").isDisabled()).toBe(true);
      // And says so in words, not only a greyed box.
      expect(await a.widget.locator("[data-saved-wait]").textContent()).toBe("You can tick this once your password is shown above.");
      await a.widget.locator('[data-action="retry-credential"]').click();
      await a.widget.locator("[data-credential-unmade]").waitFor({ timeout: 10_000 }); // still refused: still offered
      blocked = false;
      await a.widget.locator('[data-action="retry-credential"]').click();
      await expect.poll(async () => ((await a.widget.locator("#credential-box").textContent({ timeout: 10_000 })) ?? "").trim().split(" ").length, { timeout: 10_000 }).toBeGreaterThan(3);
      expect(await a.widget.locator('form[data-form="create-credential"] button[type="submit"]').isDisabled()).toBe(false);
      expect(await a.widget.locator("#saved-check").isDisabled()).toBe(false);
      expect(await a.widget.locator("[data-saved-wait]").count()).toBe(0);
      await a.page.close();
      blocked = true;

      // Recovering: the phrase is taken and the identity rebuilt; then the wordlist fails. Nothing is thrown away.
      refused = 0;
      const b = await open();
      await expect.poll(() => refused, { timeout: 10_000 }).toBeGreaterThan(0);
      if ((await b.widget.locator('[data-action="goto-recover"]').count()) === 0) await b.widget.locator('[data-action="toggle-more"]').click();
      await b.widget.locator('[data-action="goto-recover"]').click();
      // A phrase that belongs to no account (the stand-in relays are empty): it rebuilds the identity it makes.
      await b.widget.locator('form[data-form="recover-phrase"] input[name="phrase"]').fill(`${"abandon ".repeat(11)}about`);
      await b.widget.locator('form[data-form="recover-phrase"] button[type="submit"]').click();
      const next = await Promise.race([
        b.widget.locator('[data-action="rebuild-confirm"]').waitFor({ timeout: 90_000 }).then(() => "rebuild"),
        b.widget.locator(".notice.error").first().waitFor({ timeout: 90_000 }).then(async () => `error: ${await b.widget.locator(".notice.error").first().textContent()}`)
      ]);
      expect(next).toBe("rebuild");
      const npub = ((await b.widget.locator(".credential-box").textContent()) ?? "").trim();
      expect(npub).toMatch(/^npub1/u);
      await b.widget.locator('[data-action="rebuild-confirm"]').click();
      await b.widget.locator('form[data-form="recover-new-credentials"]').waitFor({ timeout: 90_000 });
      await b.widget.locator("[data-credential-unmade]").waitFor({ timeout: 10_000 });
      expect(await b.widget.locator(".notice.error").count()).toBe(0);
      expect(await b.widget.locator("#credential-box").count()).toBe(0);
      expect(await b.widget.locator('form[data-form="recover-new-credentials"] button[type="submit"]').isDisabled()).toBe(true);

      // The wordlist comes back: one press makes the password, and the same recovery finishes, with no second run.
      blocked = false;
      await b.widget.locator('[data-action="retry-credential"]').click();
      await expect.poll(async () => ((await b.widget.locator("#credential-box").textContent({ timeout: 10_000 })) ?? "").trim().split(" ").length, { timeout: 10_000 }).toBeGreaterThan(3);
      expect(await b.widget.locator("[data-credential-unmade]").count()).toBe(0);
      await b.widget.locator('form[data-form="recover-new-credentials"] input[name="newLoginName"]').fill("kept-recovery");
      await b.widget.locator('form[data-form="recover-new-credentials"] button[type="submit"]').click();
      await b.widget.locator(".who .pubkey").waitFor({ timeout: 90_000 });
      const session = await b.page.evaluate(() => (window as unknown as { bitlogin?: { activeSession(): { npub?: string } | null } }).bitlogin?.activeSession() ?? null);
      expect(session?.npub).toBe(npub);
    } finally {
      await browser.close();
    }
  }, 240_000);

  it("works offline after a first visit: the create screen's passphrase and the connection code's QR", async () => {
    const browser = await playwright!.chromium.launch();
    try {
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.goto(`${site.origin}/demo.html`, { waitUntil: "domcontentloaded" });
      // The service worker has kept the whole release once it is active (it keeps everything at install).
      await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));

      await context.setOffline(true);
      await page.reload({ waitUntil: "domcontentloaded" });
      const widget = page.locator("bitlogin-auth");
      await widget.locator('[data-action="goto-create"]').click({ timeout: 30_000 });
      await widget.locator('form[data-form="create-name"] input[name="loginName"]').fill("offline-name");
      await widget.locator('form[data-form="create-name"] button[type="submit"]').click();
      await expect.poll(async () => ((await widget.locator("#credential-box").textContent({ timeout: 10_000 })) ?? "").trim().split(" ").length, { timeout: 10_000 }).toBeGreaterThan(3);

      // Then, from a fresh page offline, the remote signer's connection code: its QR is drawn, dots and all. (Offline,
      // the code's relays can't be reached, so the screen then says so and offers a new code: as before this change.)
      // The QR's code is fetched at idle, from the service worker's copy: waited for here, since the relays' failure
      // takes the code off the screen, and under load it could do so before a QR still loading was ever drawn.
      // BitLogin's site is gone and its relays are not: offline, the code's relays failed at once and took the code off
      // the screen, and under load that came before its QR was drawn, so the QR was never there to find (2026-12-09:
      // a full run red; 2 in 5 with the CPU slowed sixfold). Every one of BitLogin's files must still come from the
      // service worker's copy: the site answers nothing.
      await context.setOffline(false);
      siteDown = true;
      const qrServed = page.waitForResponse((response) => response.url().includes("/bitlogin-qr.js"), { timeout: 30_000 });
      await page.reload({ waitUntil: "domcontentloaded" });
      const qr = await qrServed;
      expect([qr.status(), qr.fromServiceWorker()]).toEqual([200, true]);
      await widget.locator('[data-action="toggle-more"]').click({ timeout: 30_000 });
      await widget.locator('[data-action="goto-bunker"]').click();
      await widget.locator(".qr-wrap svg circle").nth(50).waitFor({ state: "attached", timeout: 10_000 });
    } finally {
      siteDown = false;
      await browser.close();
    }
  }, 120_000);
});
