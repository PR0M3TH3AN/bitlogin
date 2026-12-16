/**
 * Every wait on the way to a code ends in words, with the step offered again (2026-12-16). The owner, in the headset:
 * "i cant even get the bitlogin signin with phone code generation on the headset to work. It just says "generating
 * code" and never actualy does it".
 *
 * Two waits are stood in for, each never answering:
 * - the browser's scan (`nswp.scanCode`, BitBrowser's), on the account page and on /headset/;
 * - the worker's making of the code (its `headsetBegin` held for ever), on /headset/.
 * The page's clock is moved on past each limit; each page must have said so, and offer the press again.
 */
import { createServer, type Server } from "node:http";
import { cpSync, existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MAKE_CODE_MS, SCAN_NUDGE_MS, SCAN_WAIT_MS } from "../embedded/pairQr.js";

const DIST = fileURLToPath(new URL("../../../demo/dist/", import.meta.url));
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".wasm": "application/wasm", ".webmanifest": "application/manifest+json" };
const QUEST = "Mozilla/5.0 (X11; Linux x86_64; Quest 3) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/35.1 Chrome/126.0 VR Safari/537.36";

let playwright: typeof import("playwright") | null = null;
try {
  playwright = await import("playwright");
  if (!existsSync(playwright.chromium.executablePath())) playwright = null;
} catch {
  playwright = null;
}

/** The build, served from one address; `held`, the same build with the worker's making of a code that never ends. */
function serve(root: string): Promise<{ server: Server; origin: string }> {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    let relative = url.pathname.endsWith("/") ? `${url.pathname}index.html` : url.pathname;
    const folder = join(root, normalize(relative));
    if (!extname(relative) && existsSync(folder) && statSync(folder).isDirectory()) relative = `${relative}/index.html`;
    const file = join(root, normalize(relative).replace(/^(\.\.[/\\])+/u, ""));
    if (!existsSync(file) || statSync(file).isDirectory()) return void res.writeHead(404).end();
    res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" }).end(await readFile(file));
  });
  return new Promise((done) => server.listen(0, "127.0.0.1", () => done({ server, origin: `http://localhost:${(server.address() as { port: number }).port}` })));
}

describe.skipIf(!playwright)("every wait on the way to a code ends in words", () => {
  let plain: { server: Server; origin: string };
  let held: { server: Server; origin: string };

  beforeAll(async () => {
    const copy = mkdtempSync(join(tmpdir(), "bitlogin-held-"));
    cpSync(DIST, copy, { recursive: true });
    const worker = join(copy, "vendor", "bitlogin", "cryptoWorker.js");
    const text = readFileSync(worker, "utf8");
    const at = 'case "headsetBegin": {';
    expect(text.split(at).length).toBe(2);
    writeFileSync(worker, text.replace(at, `${at} await new Promise(() => {});`));
    plain = await serve(DIST);
    held = await serve(copy);
  });

  afterAll(() => {
    plain?.server.close();
    held?.server.close();
  });

  /**
   * A headset's browser. `scan`: BitBrowser's scan stood in by one that never answers ("never"), or answers null as a
   * cancelled scan does ("null"); "none", a browser with no scan at all (BitBrowser 18w).
   */
  const headset = async (browser: import("playwright").Browser, scan: "never" | "null" | "none" = "never") => {
    const context = await browser.newContext({ userAgent: QUEST });
    if (scan !== "none")
      await context.addInitScript((how) => {
        (window as any).nswp = { scanCode: () => (how === "null" ? Promise.resolve(null) : new Promise(() => {})) };
      }, scan);
    const page = await context.newPage();
    await page.clock.install();
    return { context, page };
  };

  it("the account page's scan that never answers is said, and the scan is offered again", async () => {
    const browser = await playwright!.chromium.launch({ args: ["--disable-features=LocalNetworkAccessChecks"] });
    try {
      const { page } = await headset(browser);
      await page.goto(`${plain.origin}/connect/`, { waitUntil: "domcontentloaded" });
      const box = page.locator("#account-slot bitlogin-auth");
      await box.locator('[data-action="goto-phone"]').click({ timeout: 60_000 });
      await box.locator('[data-action="phone-scan"]').click({ timeout: 30_000 });
      // While the scan is open it is said as a scan, never as making a code.
      await box.getByText("Scanning. Hold your phone's code in view.").waitFor({ timeout: 10_000 });
      expect(await box.getByText("Making a code for your phone").count()).toBe(0);
      // The typed code is in view from the start, and offered first once nothing is read (SCAN_NUDGE_MS).
      const typed = box.locator('[data-action="phone-typed"]');
      expect(await typed.isVisible()).toBe(true);
      expect(await typed.getAttribute("class")).toBe("secondary");
      await page.clock.fastForward(SCAN_NUDGE_MS + 1000);
      await box.getByText("Nothing read yet.", { exact: false }).waitFor({ timeout: 10_000 });
      expect(await typed.getAttribute("class")).toBe("primary");
      await page.clock.fastForward(SCAN_WAIT_MS - SCAN_NUDGE_MS);
      await box.getByText("The scan didn't answer.", { exact: false }).waitFor({ timeout: 10_000 });
      expect(await box.locator('[data-action="phone-scan"]').isVisible()).toBe(true);
      expect(await box.locator(".spinner").count()).toBe(0);
      // The typed code is in view beside it.
      expect(await box.locator('[data-action="phone-typed"]').isVisible()).toBe(true);
    } finally {
      await browser.close();
    }
  }, 180_000);

  it("the account page's scan that answers null says nothing was read, with the scan and the typed code in view", async () => {
    const browser = await playwright!.chromium.launch({ args: ["--disable-features=LocalNetworkAccessChecks"] });
    try {
      const { page } = await headset(browser, "null");
      await page.goto(`${plain.origin}/connect/`, { waitUntil: "domcontentloaded" });
      const box = page.locator("#account-slot bitlogin-auth");
      await box.locator('[data-action="goto-phone"]').click({ timeout: 60_000 });
      await box.locator('[data-action="phone-scan"]').click({ timeout: 30_000 });
      await box.getByText("No code was read.", { exact: false }).waitFor({ timeout: 10_000 });
      expect(await box.getByText("Making a code for your phone").count()).toBe(0);
      expect(await box.locator('[data-action="phone-scan"]').isVisible()).toBe(true);
      expect(await box.locator('[data-action="phone-typed"]').isVisible()).toBe(true);
    } finally {
      await browser.close();
    }
  }, 180_000);

  it("/headset/'s scan that never answers is said, and the scan is offered again", async () => {
    const browser = await playwright!.chromium.launch({ args: ["--disable-features=LocalNetworkAccessChecks"] });
    try {
      const { page } = await headset(browser);
      await page.goto(`${plain.origin}/headset/`, { waitUntil: "domcontentloaded" });
      await page.locator("#scan-button").click({ timeout: 60_000 });
      await page.locator("#said").filter({ hasText: "Scanning." }).waitFor({ timeout: 10_000 });
      expect(await page.locator("#scan-typed").isVisible()).toBe(true);
      await page.clock.fastForward(SCAN_NUDGE_MS + 1000);
      await page.locator("#said").filter({ hasText: "Nothing read yet." }).waitFor({ timeout: 10_000 });
      expect(await page.locator("#scan-typed").getAttribute("class")).toBe("btn primary");
      await page.clock.fastForward(SCAN_WAIT_MS - SCAN_NUDGE_MS);
      await page.locator("#said").filter({ hasText: "The scan didn't answer." }).waitFor({ timeout: 10_000 });
      expect(await page.locator("#scan-button").isEnabled()).toBe(true);
      expect(await page.locator("#scan-typed").isVisible()).toBe(true);
    } finally {
      await browser.close();
    }
  }, 180_000);

  it("the typed code chosen while a scan is open is made at once, and the scan's later words never cover it", async () => {
    const browser = await playwright!.chromium.launch({ args: ["--disable-features=LocalNetworkAccessChecks"] });
    try {
      const { page } = await headset(browser);
      await page.goto(`${held.origin}/headset/`, { waitUntil: "domcontentloaded" });
      await page.locator("#scan-button").click({ timeout: 60_000 });
      await page.locator("#said").filter({ hasText: "Scanning." }).waitFor({ timeout: 10_000 });
      await page.locator("#scan-typed").click();
      await page.locator("#said").filter({ hasText: "Making a code." }).waitFor({ timeout: 30_000 });
      // Past the nudge: the line is the code's, not the scan's.
      await page.clock.fastForward(SCAN_NUDGE_MS + 1000);
      expect(await page.locator("#said").textContent()).not.toContain("Nothing read yet.");
    } finally {
      await browser.close();
    }
  }, 180_000);

  it("/headset/ in a browser with no scan, opened with no world behind it: no scan is shown, and a code that is never made is said, with Show a new code", async () => {
    const browser = await playwright!.chromium.launch({ args: ["--disable-features=LocalNetworkAccessChecks"] });
    try {
      // BitBrowser 18w: no nswp.scanCode. The typed code is made at once; the worker holds its making.
      const { page } = await headset(browser, "none");
      await page.goto(`${held.origin}/headset/`, { waitUntil: "domcontentloaded" });
      expect(await page.locator("#step-scan").isVisible()).toBe(false);
      await page.locator("#said").filter({ hasText: "Making a code." }).waitFor({ timeout: 30_000 });
      // Past this page's limit, and short of the worker call's own minute: the page's limit is the one that answers.
      await page.clock.fastForward(MAKE_CODE_MS + 1000);
      await page.locator("#said").filter({ hasText: "Making a code took too long." }).waitFor({ timeout: 10_000 });
      expect(await page.locator("#again-button").isVisible()).toBe(true);
      expect(await page.locator("#step-code").isVisible()).toBe(false);
    } finally {
      await browser.close();
    }
  }, 180_000);
});
