/**
 * The head of BitLogin's own pages: its name and three links, from a small phone to a computer (2026-12-23). On a phone
 * "My account" broke in two and "Overview" touched the name.
 *
 * The built pages alone, on this machine: nobody signs in, and nothing outside is asked. Pictures with BITLOGIN_SHOTS.
 */
import { createServer, type Server } from "node:http";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { liveHeaders } from "./liveHeaders.js";

const DIST = fileURLToPath(new URL("../../../demo/dist/", import.meta.url));
const SHOTS = process.env.BITLOGIN_SHOTS ?? "";
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json" };
const PAGES = ["/", "/docs.html", "/demo.html", "/connect/", "/pair/", "/sites/", "/speed/"];

let playwright: typeof import("playwright") | null = null;
try {
  playwright = await import("playwright");
  if (!existsSync(playwright.chromium.executablePath())) playwright = null;
} catch {
  playwright = null;
}

describe.skipIf(!playwright)("the head of BitLogin's own pages", () => {
  let server: Server;
  let at = "";

  beforeAll(async () => {
    server = createServer(async (req, res) => {
      const url = new URL(req.url ?? "/", "http://localhost");
      const relative = url.pathname.endsWith("/") ? `${url.pathname}index.html` : url.pathname;
      const file = join(DIST, normalize(relative).replace(/^(\.\.[/\\])+/u, ""));
      if (!existsSync(file)) return void res.writeHead(404).end();
      res.writeHead(200, { ...liveHeaders(url.pathname), "content-type": MIME[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" }).end(await readFile(file));
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    at = `http://localhost:${(server.address() as { port: number }).port}`;
  });

  afterAll(() => void server?.close());

  it("keeps the name and each link whole and apart, on phones and on a computer", async () => {
    const browser = await playwright!.chromium.launch();
    try {
      for (const [size, width] of [["computer", 1280], ["phone", 375], ["small", 320]] as const) {
        const context = await browser.newContext({ viewport: { width, height: 650 }, serviceWorkers: "block" });
        // Nothing outside is asked: the pages alone.
        await context.route((url) => url.origin !== at, (route) => route.abort());
        for (const path of PAGES) {
          const page = await context.newPage();
          await page.goto(at + path, { waitUntil: "domcontentloaded" });
          await page.locator(".nav .links a").first().waitFor({ state: "visible", timeout: 30_000 });
          const head = await page.evaluate(() => {
            const box = (e: Element) => {
              const r = e.getBoundingClientRect();
              return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
            };
            const lines = (e: Element) => {
              const text = document.createRange();
              text.selectNodeContents(e);
              return text.getClientRects().length;
            };
            const links = [...document.querySelectorAll(".nav .links a")];
            return { name: box(document.querySelector(".nav .brand")!), links: links.map((a) => ({ ...box(a), lines: lines(a) })), wide: document.documentElement.scrollWidth, room: document.documentElement.clientWidth };
          });
          const where = `${path} at ${width}`;
          expect(head.links, where).toHaveLength(3);
          const all = [head.name, ...head.links];
          for (const link of head.links) expect(link.lines, where).toBe(1);
          for (const one of all) expect(one.left >= 0 && one.right <= head.room, where).toBe(true);
          // Each two of them are at least 12 px apart sideways, or one stands wholly above the other.
          for (const [i, a] of all.entries())
            for (const b of all.slice(i + 1)) expect(a.right + 12 <= b.left || b.right + 12 <= a.left || a.bottom <= b.top || b.bottom <= a.top, where).toBe(true);
          if (width < 480) for (const link of head.links) expect(link.bottom - link.top, where).toBeGreaterThanOrEqual(40);
          if (SHOTS && (path === "/" || path === "/connect/")) await page.screenshot({ path: join(SHOTS, `page-head-${path === "/" ? "front" : "account"}-${size}.png`) });
          await page.close();
        }
        await context.close();
      }
    } finally {
      await browser.close();
    }
  }, 180_000);
});
