/**
 * How much, to whom, from whom, and the two answers stay in sight while a purchase is read (docs/paying.md PY17,
 * 2026-12-23). A shop shows BitLogin's panel in a frame shorter than the question:
 * - at every size the foot is whole and in the frame, and what goes on behind it shows that it does;
 * - with the longest title and names, an account with no name, larger text set in the browser, and a headset's wide panel;
 * - in a frame too short for the foot, Pay pays nothing and says why.
 * Stand-in relays, BitUnlock's API stood in with pretend sats, throwaway accounts. Pictures with BITLOGIN_SHOTS.
 */
import { createServer, type Server } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BrowserContext, Frame, Locator, Page } from "playwright";
import { MockRelay } from "../../../core/src/test-support/mockRelay.js";
import { startMockUnlock, type MockUnlock } from "../pay/mockUnlock.js";
import { liveHeaders } from "./liveHeaders.js";

const DIST = process.env.BITLOGIN_PANEL_DIST ?? fileURLToPath(new URL("../../../demo/dist/", import.meta.url));
const SHOTS = process.env.BITLOGIN_SHOTS ?? "";
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml" };
const LONG_NAME = "Bartholomew Featherstonehaugh of the Northern Lighthouse Keepers";
/** The most of a title BitLogin shows is 80 characters. */
const LONG_TITLE = "A hand-drawn atlas of every lighthouse on the northern coast, with tide tables ok";

let playwright: typeof import("playwright") | null = null;
try {
  playwright = await import("playwright");
  if (!existsSync(playwright.chromium.executablePath())) playwright = null;
} catch {
  playwright = null;
}

/** A shop whose checkout holds the panel in a frame no taller than it says. */
const shopPage = (at: string, service: string) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>a shop</title>
<style>body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #d9d4e4 } #slot iframe { max-height: var(--most, 9999px) }</style>
<div id="slot"></div><script type="module">
  import { createBitLoginClient } from "/vendor/bitlogin/bitlogin-client.js";
  const c = window.c = createBitLoginClient({ at: "${at}", permissions: { name: "A shop", sign: [0, 1] }, localUnlockService: "${service}" });
  const slot = document.getElementById("slot");
  addEventListener("message", (e) => { if (e.origin === "${at}" && e.data?.bitlogin === "bitlogin-panel" && e.data.t === "size") window.said = e.data.height; });
  window.buy = (listing) => { window.result = undefined; window.why = ""; void c.buy(listing, { panel: slot, why: (w) => (window.why = w) }).then((r) => (window.result = r ?? null)); };
</script>`;

const create = async (w: Locator) => {
  await w.locator('[data-action="goto-create"]').click();
  await w.locator('form[data-form="create-name"] input[name="loginName"]').fill(`foot-${Date.now().toString(36)}`);
  await w.locator('form[data-form="create-name"] button[type="submit"]').click();
  await w.locator("#saved-check").check();
  await w.locator('form[data-form="create-credential"] button[type="submit"]').click();
  await w.locator(".phrase-word").first().waitFor({ timeout: 90_000 });
  const words = (await w.locator(".phrase-word").allTextContents()).map((c) => c.replace(/^\s*\d+\.\s*/u, "").trim());
  await w.locator('[data-action="goto-verify-phrase"]').click();
  const inputs = w.locator('form[data-form="verify-phrase"] input');
  for (let i = 0; i < (await inputs.count()); i++) await inputs.nth(i).fill(words[Number(((await inputs.nth(i).getAttribute("name")) ?? "").replace("confirm-", ""))]!);
  await w.locator('form[data-form="verify-phrase"] button[type="submit"]').click();
};

/** The checkout's frame at BitUnlock's five sizes, and the least it gives: [name, window, frame]. */
const SIZES = [
  ["1280x720", [1280, 720], [372, 480]],
  ["1366x768", [1366, 768], [372, 528]],
  ["1440x900", [1440, 900], [372, 660]],
  ["1920x1080", [1920, 1080], [372, 840]],
  ["375x650", [375, 650], [295, 440]],
  ["least", [375, 650], [295, 200]]
] as const;

describe.skipIf(!playwright)("the price, the seller, the payer and Pay in sight", () => {
  let relays: MockRelay[] = [];
  let unlock: MockUnlock;
  const servers: Server[] = [];
  let at = "";
  let shop = "";

  beforeAll(async () => {
    relays = await Promise.all([MockRelay.start(), MockRelay.start(), MockRelay.start()]);
    const list = relays.map((r) => r.url).join(",");
    unlock = await startMockUnlock({ invoice: () => "", paid: () => false }, { sandbox: true });
    const listen = async (host: string) => {
      const server = createServer(async (req, res) => {
        const url = new URL(req.url ?? "/", "http://localhost");
        if (url.pathname === "/shop.html") return void res.writeHead(200, { "content-type": MIME[".html"]!, "cache-control": "no-store" }).end(shopPage(at, unlock.named));
        const relative = url.pathname.endsWith("/") ? `${url.pathname}index.html` : url.pathname;
        const file = join(DIST, normalize(relative).replace(/^(\.\.[/\\])+/u, ""));
        if (!existsSync(file)) return void res.writeHead(404).end();
        let body: Buffer | string = await readFile(file);
        if (relative === "/demo.html") body = body.toString("utf8").replace('<bitlogin-auth id="bitlogin-widget">', `<bitlogin-auth id="bitlogin-widget" vault-relays="${list}" discovery-relays="${list}">`);
        if (["/connect/index.html", "/connect/panel/index.html", "/signer/index.html"].includes(relative)) body = body.toString("utf8").replace('<html lang="en">', `<html lang="en" data-vault-relays="${list}" data-discovery-relays="${list}" data-listing-relays="${list}" data-unlock-service="${unlock.named}">`);
        res.writeHead(200, { ...liveHeaders(url.pathname), "content-type": MIME[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" }).end(body);
      });
      servers.push(server);
      await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
      return `http://${host}:${(server.address() as { port: number }).port}`;
    };
    at = await listen("localhost");
    shop = await listen("127.0.0.1");
    if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  }, 60_000);

  afterAll(async () => {
    for (const server of servers) server.close();
    await unlock?.close();
    await Promise.all(relays.map((r) => r.close()));
  });

  const send = (event: unknown) =>
    Promise.all(
      relays.map(
        ({ url }) =>
          new Promise<void>((ok, no) => {
            const socket = new WebSocket(url);
            socket.onerror = () => no(new Error("the stand-in relay refused a connection"));
            socket.onopen = () => socket.send(JSON.stringify(["EVENT", event]));
            socket.onmessage = () => (socket.close(), ok());
          })
      )
    );

  /** A shop with a throwaway account signed in, which has no name. */
  const signedIn = async (context: BrowserContext) => {
    const account = await context.newPage();
    await account.goto(`${at}/demo.html`, { waitUntil: "domcontentloaded" });
    await create(account.locator("bitlogin-auth"));
    await account.locator("bitlogin-auth .pubkey").waitFor({ timeout: 120_000 });
    await account.close();
    const page = await context.newPage();
    await page.goto(`${shop}/shop.html`);
    await page.waitForFunction(() => (window as any).c?.state().known === true, null, { timeout: 60_000 });
    const [win] = await Promise.all([context.waitForEvent("page"), page.evaluate(() => void (window as any).c.signIn())]);
    await win.locator("#allow-app").waitFor({ state: "visible", timeout: 60_000 });
    await win.waitForTimeout(1500);
    await win.locator("#allow-app").click();
    await page.waitForFunction(() => (window as any).c.state().signedIn === true, null, { timeout: 60_000 });
    return page;
  };

  /** The purchase asked for, its question in the panel. */
  const ask = async (page: Page, listing: string) => {
    await page.evaluate((l) => (window as any).buy(l), listing);
    await page.frameLocator("#slot iframe").locator("#shop-yes").waitFor({ state: "visible", timeout: 60_000 });
    return page.frames().find((f) => f.url().startsWith(`${at}/connect/panel/`))!;
  };
  const fit = async (page: Page, [w, h]: readonly [number, number], [width, most]: readonly [number, number]) => {
    await page.setViewportSize({ width: w, height: h });
    await page.evaluate(([wide, tall]) => {
      const slot = document.getElementById("slot")!;
      slot.style.width = `${wide}px`;
      slot.style.setProperty("--most", `${tall}px`);
    }, [width, most] as const);
  };
  /** What of the question is in the frame as drawn, once two frames were drawn. */
  const seen = (frame: Frame) =>
    frame.evaluate(async () => {
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      const bar = document.querySelector(".nav")!.getBoundingClientRect().bottom;
      const foot = document.getElementById("shop-foot")!;
      const whole = (id: string) => {
        const box = document.getElementById(id)!.getBoundingClientRect();
        const middle = document.elementFromPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2);
        return box.height > 0 && box.top >= bar - 1 && box.bottom <= innerHeight + 1 && box.left >= 0 && box.right <= innerWidth && foot.contains(middle);
      };
      return {
        whole: Object.fromEntries(["shop-price", "shop-payee", "shop-payer", "shop-no", "shop-yes"].map((id) => [id, whole(id)])),
        behind: document.getElementById("shop-detail")!.getBoundingClientRect().bottom > foot.getBoundingClientRect().top + 4,
        says: foot.classList.contains("more"),
        foot: Math.round(foot.getBoundingClientRect().height),
        frame: [innerWidth, innerHeight],
        sideways: document.documentElement.scrollWidth > innerWidth
      };
    });
  const ALL = { "shop-price": true, "shop-payee": true, "shop-payer": true, "shop-no": true, "shop-yes": true };
  const shot = async (page: Page, name: string) => void (SHOTS && (await page.screenshot({ path: join(SHOTS, `pay-in-view-${name}.png`) })));

  it("keeps them in sight at every size, says that more is behind, and pays only then", async () => {
    const browser = await playwright!.chromium.launch({ channel: "chromium" });
    try {
      const context = await browser.newContext({ serviceWorkers: "block" });
      const page = await signedIn(context);
      const plain = unlock.listing({ d: "a-lamp", priceSats: 500, title: "A lamp" });
      const long = unlock.listing({ d: "an-atlas", priceSats: 1_250_000, title: LONG_TITLE, termSeconds: 30 * 86_400 });
      await send(plain.event);
      await send(long.event);
      const now = Math.floor(Date.now() / 1000);
      await send(plain.seller.signEvent({ kind: 0, created_at: now, tags: [], content: JSON.stringify({ name: "Ada's lamps" }) }));
      await send(long.seller.signEvent({ kind: 0, created_at: now, tags: [], content: JSON.stringify({ name: LONG_NAME }) }));

      // An account with no name: its key, once.
      let frame = await ask(page, plain.coordinate);
      expect(await frame.locator("#shop-price").innerText()).toBe("500");
      expect(await frame.locator("#shop-to").innerText()).toBe("Ada's lamps");
      expect(await frame.locator("#shop-me").isVisible()).toBe(false);
      expect(await frame.locator("#shop-me-key").innerText()).toMatch(/^npub1[a-z0-9]{6}…[a-z0-9]{6}$/u);
      const heights: Record<string, unknown> = {};
      for (const [name, window_, box] of SIZES) {
        await fit(page, window_, box);
        await frame.evaluate(() => scrollTo(0, 0));
        const top = await seen(frame);
        expect(top.whole, `${name}: ${JSON.stringify(top)}`).toEqual(ALL);
        expect(top.says, `${name} says that more is behind`).toBe(top.behind);
        expect(top.sideways, name).toBe(false);
        heights[name] = { frame: top.frame, foot: top.foot, asked: await page.evaluate(() => (window as any).said) };
        await shot(page, `${name}-no-name`);
        // Read to its end: still there, and nothing is behind it any more.
        await frame.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
        const end = await seen(frame);
        expect(end.whole, `${name}, at the end`).toEqual(ALL);
        expect([end.behind, end.says], `${name}, at the end`).toEqual([false, false]);
      }
      console.log(`heights, plain: ${JSON.stringify(heights)}`);

      // A frame too short for it: Pay pays nothing and says why. Made larger, it pays.
      await fit(page, [375, 650], [295, 120]);
      await frame.waitForTimeout(1000);
      const payments = () => unlock.requests.filter((one) => one.endsWith("/settle")).length;
      expect(payments()).toBe(0);
      await frame.evaluate(() => document.getElementById("shop-yes")!.click());
      expect(await frame.locator("#shop-short").innerText()).toContain("Nothing was paid. Make this window larger");
      expect(await frame.locator('[data-shop="confirm"]').isVisible()).toBe(true);
      expect(payments()).toBe(0);
      expect(await page.evaluate(() => (window as any).result)).toBeUndefined();
      await fit(page, [375, 650], [295, 440]);
      await frame.locator("#shop-yes").click();
      await page.waitForFunction(() => (window as any).result !== undefined, null, { timeout: 60_000 });
      expect(await page.evaluate(() => (window as any).result?.status)).toBe("bought");

      // The longest title and names there are, and the payer's own name as BitLogin knows it.
      await page.evaluate(async ([name, urls]) => {
        const signed = await (window as any).c.signEvent({ kind: 0, created_at: Math.floor(Date.now() / 1000), tags: [], content: JSON.stringify({ name }) });
        await Promise.all((urls as string[]).map((url) => new Promise<void>((ok) => {
          const socket = new WebSocket(url);
          socket.onopen = () => socket.send(JSON.stringify(["EVENT", signed]));
          socket.onmessage = () => (socket.close(), ok());
        })));
      }, [LONG_NAME, relays.map((r) => r.url)] as const);
      await fit(page, [375, 650], [295, 440]);
      frame = await ask(page, long.coordinate);
      await frame.locator("#shop-me", { hasText: "Bartholomew" }).waitFor({ state: "visible", timeout: 30_000 });
      const longHeights: Record<string, unknown> = {};
      for (const [name, window_, box] of SIZES) {
        await fit(page, window_, box);
        await frame.evaluate(() => scrollTo(0, 0));
        const top = await seen(frame);
        expect(top.whole, `long, ${name}: ${JSON.stringify(top)}`).toEqual(ALL);
        expect([top.says, top.sideways], `long, ${name}`).toEqual([top.behind, false]);
        // The key stays whole beside a name cut short.
        expect(await frame.locator("#shop-me-key").evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
        longHeights[name] = { frame: top.frame, foot: top.foot, asked: await page.evaluate(() => (window as any).said) };
        await shot(page, `${name}-long`);
      }
      console.log(`heights, long: ${JSON.stringify(longHeights)}`);
      // A headset's panel, wide and touched from afar.
      await frame.evaluate(() => document.documentElement.classList.add("headset"));
      await fit(page, [1280, 800], [1000, 480]);
      await frame.evaluate(() => scrollTo(0, 0));
      const headset = await seen(frame);
      expect(headset.whole, `headset: ${JSON.stringify(headset)}`).toEqual(ALL);
      expect(headset.says).toBe(headset.behind);
      await shot(page, "headset");
      await frame.locator("#shop-no").click();
      await page.waitForFunction(() => (window as any).result === null, null, { timeout: 30_000 });
      expect(await page.evaluate(() => (window as any).why)).toBe("declined");
    } finally {
      await browser.close();
    }
  }, 300_000);

  it("keeps them in sight with larger text set in the browser", async () => {
    const profile = mkdtempSync(join(tmpdir(), "bitlogin-large-text-"));
    mkdirSync(join(profile, "Default"));
    // As a person sets it in the browser's own settings: half as large again.
    writeFileSync(join(profile, "Default", "Preferences"), JSON.stringify({ webkit: { webprefs: { default_font_size: 24, default_fixed_font_size: 20 } } }));
    const context = await playwright!.chromium.launchPersistentContext(profile, { channel: "chromium", serviceWorkers: "block" });
    try {
      const page = await signedIn(context);
      expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize), "the browser's own text size").toBe("24px");
      const listing = unlock.listing({ d: "large-text", priceSats: 12_500, title: LONG_TITLE });
      await send(listing.event);
      await send(listing.seller.signEvent({ kind: 0, created_at: Math.floor(Date.now() / 1000), tags: [], content: JSON.stringify({ name: LONG_NAME }) }));
      const frame = await ask(page, listing.coordinate);
      const heights: Record<string, unknown> = {};
      for (const [name, window_, box] of SIZES.filter(([size]) => size !== "least")) {
        await fit(page, window_, box);
        await frame.evaluate(() => scrollTo(0, 0));
        const top = await seen(frame);
        expect(top.whole, `large text, ${name}: ${JSON.stringify(top)}`).toEqual(ALL);
        expect([top.says, top.sideways], `large text, ${name}`).toEqual([top.behind, false]);
        heights[name] = { frame: top.frame, foot: top.foot, asked: await page.evaluate(() => (window as any).said) };
        await shot(page, `${name}-large-text`);
      }
      console.log(`heights, large text: ${JSON.stringify(heights)}`);
    } finally {
      await context.close();
      rmSync(profile, { recursive: true, force: true });
    }
  }, 300_000);
});
