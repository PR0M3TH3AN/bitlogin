/**
 * The stand-in guard works (e2e/standIns.ts), in each engine the e2e files use: a page and its worker reach a local
 * stand-in relay, and nothing outside, by WebSocket or fetch, and the outside WebSocket is kept to fail its test.
 */
import { existsSync } from "node:fs";
import { MockRelay } from "../../../core/src/test-support/mockRelay.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { takeOutside } from "./standIns.js";

// As every e2e file does: where Chromium isn't installed (GitHub's checks install no browser), this file is skipped,
// and each other engine's proof is skipped where that engine isn't installed.
let playwright: typeof import("playwright") | null = null;
try {
  playwright = await import("playwright");
  if (!existsSync(playwright.chromium.executablePath())) playwright = null;
} catch {
  playwright = null;
}
const installed = (engine: "chromium" | "webkit" | "firefox") => !!playwright && existsSync(playwright[engine].executablePath());
const relays: MockRelay[] = [];
beforeAll(async () => {
  if (playwright) relays.push(await MockRelay.start());
}, 60_000);
afterAll(async () => {
  for (const relay of relays) await relay.close();
});

/** Opens a WebSocket and says whether it opened, in the page or in a worker. Never sends anything. */
const tryAll = (standIn: string) => `
  const opens = (url) => new Promise((done) => {
    let ws;
    try { ws = new WebSocket(url); } catch { return done(false); }
    const t = setTimeout(() => done(false), 8000);
    ws.onopen = () => { clearTimeout(t); ws.close(); done(true); };
    ws.onerror = () => { clearTimeout(t); done(false); };
    ws.onclose = () => { clearTimeout(t); done(false); };
  });
  const fetches = (url) => fetch(url, { mode: "no-cors" }).then(() => true, () => false);
  const all = async () => ({ standIn: await opens(${JSON.stringify(standIn)}), outside: await opens("wss://example.com/"), fetched: await fetches("https://example.com/") });
`;

describe.skipIf(!playwright)("stand-in relays only, in every engine", () => {
  for (const engine of ["chromium", "webkit", "firefox"] as const) {
    it.skipIf(!installed(engine))(
      `${engine}: a page and its worker reach the stand-in, and nothing outside`,
      async () => {
        const browser = await playwright![engine].launch(engine === "chromium" ? { args: ["--disable-features=LocalNetworkAccessChecks"] } : {});
        try {
          const context = await browser.newContext();
          // Served by the route, as every e2e page is: never the network. Over http: WebKit refuses an unencrypted WebSocket stand-in
          // from an https page, proxy or none (checked 2026-12-11).
          await context.route("http://guard.bitlogin-test.example/**", (route) =>
            route.fulfill({ status: 200, contentType: "text/html", body: `<!doctype html><meta charset="utf-8"><title>guard</title>` })
          );
          const page = await context.newPage();
          await page.goto("http://guard.bitlogin-test.example/");
          const standIn = relays[0]!.url;
          const inPage = await page.evaluate(`(async () => { ${tryAll(standIn)}; return all(); })()`);
          const inWorker = await page.evaluate(`new Promise((done) => {
            const source = ${JSON.stringify(tryAll(standIn))} + "all().then((r) => postMessage(r));";
            const worker = new Worker(URL.createObjectURL(new Blob([source], { type: "text/javascript" })));
            worker.onmessage = (e) => done(e.data);
            worker.onerror = (e) => done({ error: String(e.message) });
          })`);
          expect(inPage).toEqual({ standIn: true, outside: false, fetched: false });
          expect(inWorker).toEqual({ standIn: true, outside: false, fetched: false });
          // The page's outside WebSocket was kept, to fail its test. Taken here, as this test meant it.
          expect(takeOutside()).toContain("wss://example.com/");
        } finally {
          await browser.close();
        }
      },
      120_000
    );
  }

  it("refuses a browser the guard doesn't wrap", async () => {
    await expect(Promise.resolve().then(() => playwright!.chromium.launchPersistentContext("/nonexistent"))).rejects.toThrow(/stand-in guard/u);
    await expect(Promise.resolve().then(() => playwright!.chromium.connectOverCDP("http://127.0.0.1:9"))).rejects.toThrow(/stand-in guard/u);
  });
});
