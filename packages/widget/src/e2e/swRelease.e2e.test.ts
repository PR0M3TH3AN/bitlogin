/**
 * A page of BitLogin's site opened while a release's service worker is still in charge (2026-12-16). The owner, on his
 * phone, opened https://bitlogin.network/pair the day the QR was released: "Show a code for the headset to scan" did
 * nothing. The service worker from his earlier visit stays in charge until every tab closes (it never skips waiting,
 * so a page keeps one release whole); it served the page's scripts from its release, but a page folder's address
 * ("/pair/", or "/pair" as live answers it too) missed its cache, so the page itself came from the new release: a new
 * button, and an old script with nothing listening to it.
 *
 * Two releases are served from one address, one after the other. Each marks its page and its script with its name.
 * A page opened under the first release's worker must be that release's whole: its page and its script the same.
 */
import { createServer, type Server } from "node:http";
import { cpSync, existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const DIST = fileURLToPath(new URL("../../../demo/dist/", import.meta.url));
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json" };

let playwright: typeof import("playwright") | null = null;
try {
  playwright = await import("playwright");
  if (!existsSync(playwright.chromium.executablePath())) playwright = null;
} catch {
  playwright = null;
}

/** A release made from the build: its pair page and pair script marked with its name, and its worker a new one. */
function release(name: string): string {
  const to = mkdtempSync(join(tmpdir(), `bitlogin-${name}-`));
  cpSync(DIST, to, { recursive: true });
  const edit = (file: string, change: (text: string) => string) => writeFileSync(join(to, file), change(readFileSync(join(to, file), "utf8")));
  edit(join("pair", "index.html"), (t) => t.replace("<head>", `<head>\n<meta name="test-release" content="${name}">`));
  edit(join("assets", "pair.js"), (t) => `document.documentElement.dataset.testScript = "${name}";\n${t}`);
  edit("sw.js", (t) => t.replace(/const CACHE_NAME = "bitlogin-demo-([^"]*)";/u, `const CACHE_NAME = "bitlogin-demo-$1-${name}";`));
  return to;
}

describe.skipIf(!playwright)("a page opened while a release's service worker is in charge", () => {
  let server: Server;
  let origin = "";
  let serving = "";
  let first = "";
  let second = "";

  beforeAll(async () => {
    first = release("first");
    second = release("second");
    serving = first;
    server = createServer(async (req, res) => {
      const url = new URL(req.url ?? "/", "http://x");
      let relative = url.pathname.endsWith("/") ? `${url.pathname}index.html` : url.pathname;
      // As bitlogin.network answers a page folder named without its slash: the page, at that address.
      const folder = join(serving, normalize(relative));
      if (!extname(relative) && existsSync(folder) && statSync(folder).isDirectory()) relative = `${relative}/index.html`;
      const file = join(serving, normalize(relative).replace(/^(\.\.[/\\])+/u, ""));
      if (!existsSync(file)) return void res.writeHead(404).end();
      res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream", "cache-control": "public, max-age=0, must-revalidate" }).end(await readFile(file));
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", () => done()));
    origin = `http://localhost:${(server.address() as { port: number }).port}`;
  });

  afterAll(() => {
    server?.close();
  });

  it("is that release's page and its script, whole, with or without the slash", async () => {
    const browser = await playwright!.chromium.launch();
    try {
      const context = await browser.newContext();
      // The first release's worker, installed and in charge, as on the owner's phone from an earlier visit.
      const home = await context.newPage();
      await home.goto(`${origin}/`);
      await home.evaluate(async () => {
        await navigator.serviceWorker.ready;
      });
      await home.reload();
      expect(await home.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

      // Released: the address now serves the second. The first's worker stays in charge while its tab is open.
      serving = second;
      for (const address of [`${origin}/pair/`, `${origin}/pair`]) {
        const page = await context.newPage();
        await page.goto(address);
        await page.waitForFunction(() => !!document.documentElement.dataset.testScript, null, { timeout: 30_000 });
        const seen = await page.evaluate(() => ({
          page: document.querySelector('meta[name="test-release"]')?.getAttribute("content"),
          script: document.documentElement.dataset.testScript,
          controlled: !!navigator.serviceWorker.controller,
          at: location.pathname
        }));
        // One release, whole: the first's (its worker still in charge) or the second's (taken over at once, 12-16).
        expect(seen.controlled, address).toBe(true);
        expect(seen.page, address).toBe(seen.script);
        expect(seen.at, address).toBe("/pair/");
        await page.close();
      }

    } finally {
      await browser.close();
    }
  }, 120_000);

  it("is taken over by a new release at once; a page open all along is loaded again when hidden, and is then the new release's, whole", async () => {
    serving = first;
    const browser = await playwright!.chromium.launch();
    try {
      const context = await browser.newContext();
      const home = await context.newPage();
      await home.goto(`${origin}/`);
      await home.evaluate(async () => {
        await navigator.serviceWorker.ready;
      });
      await home.reload();
      const kept = await context.newPage();
      await kept.goto(`${origin}/pair/`);
      await kept.waitForFunction(() => !!document.documentElement.dataset.testScript, null, { timeout: 30_000 });
      expect(await kept.evaluate(() => document.documentElement.dataset.testScript)).toBe("first");
      serving = second;
      await kept.evaluate(async () => {
        const registration = await navigator.serviceWorker.getRegistration();
        await registration?.update();
      });
      // No tab closed, and the second's worker is in charge.
      await kept.waitForFunction(() => navigator.serviceWorker.controller !== null && caches.keys().then((keys) => keys.some((k) => k.endsWith("-second") ) && !keys.some((k) => k.endsWith("-first"))), null, { timeout: 60_000 });
      // In front, the page is left as it is: nothing the person is doing is thrown away.
      await kept.waitForTimeout(1000);
      expect(await kept.evaluate(() => document.documentElement.dataset.testScript)).toBe("first");
      await Promise.all([
        kept.waitForEvent("load", { timeout: 30_000 }),
        kept.evaluate(() => {
          Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
          document.dispatchEvent(new Event("visibilitychange"));
        })
      ]);
      await kept.waitForFunction(() => !!document.documentElement.dataset.testScript, null, { timeout: 30_000 });
      expect(
        await kept.evaluate(() => ({
          page: document.querySelector('meta[name="test-release"]')?.getAttribute("content"),
          script: document.documentElement.dataset.testScript
        }))
      ).toEqual({ page: "second", script: "second" });
    } finally {
      await browser.close();
    }
  }, 120_000);
});
