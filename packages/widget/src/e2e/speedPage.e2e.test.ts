/**
 * The /speed/ page (2026-12-08): BitLogin's two slow hashes, timed on this device in BitLogin's own worker, for the
 * owner to read back from his Quest and his phone. Served with the live site's headers, its Content-Security-Policy
 * included, so a worker or WebAssembly the policy would refuse fails here as it would there.
 *
 * It must time both, show both, and let them be copied, with nothing typed and nothing sent: every request it makes is
 * a file of BitLogin's own, fetched with GET, and it opens no socket.
 */
import { createServer, type Server } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { liveHeaders, underSource } from "./liveHeaders.js";

const DIST = fileURLToPath(new URL("../../../demo/dist/", import.meta.url));
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".wasm": "application/wasm" };
const vercel = JSON.parse(readFileSync(new URL("../../../../vercel.json", import.meta.url), "utf8")) as { headers: { source: string; headers: { key: string; value: string }[] }[] };
/** The page's own policy, as the live site sends it, less `upgrade-insecure-requests`: this server is plain http. */
const csp = (path: string) => vercel.headers.find(h => underSource(h.source, path))!.headers.find((h) => h.key === "Content-Security-Policy")!.value.replace(/;\s*upgrade-insecure-requests/u, "");

let playwright: typeof import("playwright") | null = null;
try {
  playwright = await import("playwright");
  if (!existsSync(playwright.chromium.executablePath())) playwright = null;
} catch {
  playwright = null;
}

describe.skipIf(!playwright)("how fast is this device", () => {
  let site: { server: Server; origin: string };

  beforeAll(async () => {
    const server = createServer(async (req, res) => {
      const url = new URL(req.url ?? "/", "http://x");
      const relative = url.pathname.endsWith("/") ? `${url.pathname}index.html` : url.pathname;
      const file = join(DIST, normalize(relative).replace(/^(\.\.[/\\])+/u, ""));
      if (!existsSync(file)) return void res.writeHead(404).end();
      res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream", "cache-control": "no-store", ...liveHeaders(url.pathname), "content-security-policy": csp(url.pathname) }).end(await readFile(file));
    });
    site = await new Promise((done) => server.listen(0, "127.0.0.1", () => done({ server, origin: `http://localhost:${(server.address() as { port: number }).port}` })));
  });

  afterAll(() => site?.server.close());

  it(
    "times both hashes, shows them, and copies them, sending nothing",
    async () => {
      const browser = await playwright!.chromium.launch();
      try {
        const context = await browser.newContext({ serviceWorkers: "block", permissions: ["clipboard-read", "clipboard-write"] });
        const page = await context.newPage();
        const requests: { url: string; method: string }[] = [];
        const sockets: string[] = [];
        const refused: string[] = [];
        page.on("request", (r) => requests.push({ url: r.url(), method: r.method() }));
        page.on("websocket", (ws) => sockets.push(ws.url()));
        page.on("console", (m) => /Content.Security.Policy|Refused/iu.test(m.text()) && refused.push(m.text().slice(0, 200)));
        page.on("pageerror", (e) => refused.push(String(e).slice(0, 200)));

        await page.goto(`${site.origin}/speed/`, { waitUntil: "domcontentloaded" });
        expect(await page.locator("main").textContent()).toContain("Nothing is typed and nothing is sent");
        await page.locator("#run").click();
        await page.locator("#copy").waitFor({ state: "visible", timeout: 120_000 });

        const signIn = Number(await page.locator("#signIn").getAttribute("data-ms"));
        const pairing = Number(await page.locator("#pairing").getAttribute("data-ms"));
        // Real work, at real cost: 64 MiB and 3 passes takes longer than 19 MiB and 2.
        expect(signIn).toBeGreaterThan(0);
        expect(pairing).toBeGreaterThan(0);
        expect(signIn).toBeGreaterThan(pairing);
        expect(await page.locator("#signIn").textContent()).toMatch(/^[\d,]+ ms \(each run: [\d,]+ ms, [\d,]+ ms, [\d,]+ ms\)$/u);

        await page.locator("#copy").click();
        await page.locator("#said", { hasText: "Copied." }).waitFor({ timeout: 10_000 });
        const copied = await page.evaluate(() => navigator.clipboard.readText());
        expect(copied).toContain(`sign-in ${signIn.toLocaleString("en-US")} ms`);
        expect(copied).toContain(`pairing ${pairing.toLocaleString("en-US")} ms`);

        // Nothing sent: only BitLogin's own files, fetched, and no socket.
        expect(sockets).toEqual([]);
        for (const r of requests) {
          expect(r.method).toBe("GET");
          expect(r.url.startsWith(`${site.origin}/`)).toBe(true);
        }
        expect(refused).toEqual([]);
        await context.close();
      } finally {
        await browser.close();
      }
    },
    180_000
  );
});
