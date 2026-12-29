/**
 * A guest and the frames of one page (docs/guest-accounts.md G2), in a real browser: three pages framed in one, each
 * with BitLogin's own signer frame, ask for the family's guest in the same moment on an empty profile. They are given
 * one guest, the one that is kept, and are given it again when the page is loaded again. The same where one of them is
 * at the owner's other family, which is one place with it for a guest.
 *
 * Everything is on this machine: BitLogin's built pages and the worlds are answered by Playwright, beside three
 * stand-in relays. No account is made.
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Browser, Page } from "playwright";
import { MockRelay } from "../../../core/src/test-support/mockRelay.js";
import { liveHeaders } from "./liveHeaders.js";

const DIST = fileURLToPath(new URL("../../../demo/dist/", import.meta.url));
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml" };
const AT = "https://bitlogin.network";
const TOP = "https://portal.bitblocks.network";
/** Rounds on an empty profile each: what this is about needs frames that ask within a few milliseconds. */
const ROUNDS = 5;

let playwright: typeof import("playwright") | null = null;
try {
  playwright = await import("playwright");
  if (!existsSync(playwright.chromium.executablePath())) playwright = null;
} catch {
  playwright = null;
}

/** A world: BitLogin's signer frame, asked for the guest when the page around it says so. */
const world = `<!doctype html><meta charset="utf-8"><title>a world</title>
<iframe id="signer" src="${AT}/signer/"></iframe>
<script type="module">
  const family = "https://*." + location.hostname.split(".").slice(-2).join(".");
  const send = (m) => document.getElementById("signer").contentWindow.postMessage({ nswp: "nswp-signer", v: 1, ...m }, "${AT}");
  addEventListener("message", (e) => {
    if (e.origin === "${AT}" && e.data?.nswp === "nswp-signer") {
      if (e.data.t === "ready") parent.postMessage({ world: "ready" }, "*");
      if (e.data.id === "guest1") parent.postMessage({ world: "answer", state: e.data }, "*");
    } else if (e.source === parent && e.data === "ask") send({ t: "want", id: "guest1", family, guest: true });
  });
</script>`;
/** The page around them: it lets all three ask at once, when all three are ready. */
const around = (worlds: readonly string[]) => `<!doctype html><meta charset="utf-8"><title>a page of worlds</title>
<script>
  window.answers = [];
  const ready = new Set();
  addEventListener("message", (e) => {
    if (e.data?.world === "answer") window.answers.push(e.data.state);
    if (e.data?.world !== "ready" || ready.has(e.source)) return;
    ready.add(e.source);
    if (ready.size === ${worlds.length}) for (const frame of document.querySelectorAll("iframe")) frame.contentWindow.postMessage("ask", "*");
  });
</script>
${worlds.map((at) => `<iframe src="${at}/"></iframe>`).join("\n")}`;

describe.skipIf(!playwright)("a guest and the frames of one page", () => {
  const relays: MockRelay[] = [];
  let browser: Browser;
  beforeAll(async () => {
    for (let i = 0; i < 3; i++) relays.push(await MockRelay.start());
    browser = await playwright!.chromium.launch({ args: ["--disable-features=LocalNetworkAccessChecks"] });
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
    for (const relay of relays) await relay.close();
  });

  const answers = async (page: Page, count: number): Promise<{ unlocked?: boolean; guest?: boolean; pubkey?: string }[]> => {
    await page.waitForFunction((n) => (window as any).answers.length >= n, count, { timeout: 60_000 });
    return page.evaluate(() => (window as any).answers);
  };

  for (const [what, worlds] of [
    ["one family", ["https://w1.bitblocks.network", "https://w2.bitblocks.network", "https://w3.bitblocks.network"]],
    ["the two families that are one place", ["https://w1.bitportal.network", "https://w2.bitblocks.network", "https://w3.bitportal.network"]]
  ] as const) {
    it(`three frames that ask at once are given one guest, and the same one when the page is loaded again: ${what}`, async () => {
      const relayList = relays.map((r) => r.url).join(",");
      for (let round = 1; round <= ROUNDS; round++) {
        const context = await browser.newContext();
        try {
          await context.route(/^https:\/\/([a-z0-9]+\.)?(bitblocks|bitportal|bitlogin)\.network\//u, async (route) => {
            const url = new URL(route.request().url());
            const page = (body: string) => route.fulfill({ status: 200, contentType: MIME[".html"]!, headers: { "cache-control": "no-store" }, body });
            if (url.origin === TOP) return page(around(worlds));
            if (url.origin !== AT) return page(world);
            const relative = url.pathname.endsWith("/") ? `${url.pathname}index.html` : url.pathname;
            const file = join(DIST, normalize(relative).replace(/^(\.\.[/\\])+/u, ""));
            if (!existsSync(file)) return route.fulfill({ status: 404, body: "" });
            let body: string | Buffer = await readFile(file);
            if (relative.endsWith(".html")) body = body.toString("utf8").replace('<html lang="en">', `<html lang="en" data-vault-relays="${relayList}" data-discovery-relays="${relayList}">`);
            return route.fulfill({ status: 200, headers: { ...liveHeaders(url.pathname), "content-type": MIME[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" }, body });
          });
          const page = await context.newPage();
          await page.goto(`${TOP}/`);
          const first = await answers(page, worlds.length);
          for (const one of first) expect(one, `round ${round}`).toMatchObject({ unlocked: true, guest: true });
          const names = new Set(first.map((one) => one.pubkey));
          expect(names.size, `round ${round}: one guest for all three`).toBe(1);
          await page.reload();
          const again = await answers(page, worlds.length);
          expect(new Set(again.map((one) => one.pubkey)), `round ${round}: the same one afterwards`).toEqual(names);
        } finally {
          await context.close();
        }
      }
    }, 300_000);
  }
});
