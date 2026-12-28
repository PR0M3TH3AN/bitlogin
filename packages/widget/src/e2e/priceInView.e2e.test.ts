/**
 * What for, how much, to whom, from whom, and the two answers stay in sight while a purchase is read (docs/paying.md PY17,
 * 2026-12-23). A shop shows BitLogin's panel in a frame shorter than the question:
 * - at every size the foot is whole and in the frame, and what goes on behind it shows that it does;
 * - with the longest title and names, an account with no name, larger text set in the browser, and a headset's wide panel;
 * - in a frame too short for the foot, Pay pays nothing and says why;
 * - of a purchase begun before, the sum is what is left, and one paid in full shows none;
 * - Pay and "Don't pay" are at least 44 px tall and 8 px apart, and a press as the question appears, as the second of a
 *   double click at the shop's own button, pays nothing;
 * - in BitLogin's own window too, light and dark.
 * Four states are drawn by the test, over the real page, for their size alone: every line in the foot at its longest,
 * "Add sats" in Pay's place, with its longest words, an account with
 * no name at all, and a list of payments that grows while the page is open. newAccountBuys.e2e has the fee line as it really comes.
 * Every measure is soft: one run shows them all, and any of them still fails its case.
 * Stand-in relays, BitUnlock's API stood in with pretend sats, throwaway accounts. Pictures with BITLOGIN_SHOTS.
 */
import { createServer, type Server } from "node:http";
import { existsSync, mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BrowserContext, Frame, Locator, Page } from "playwright";
import { MockRelay } from "../../../core/src/test-support/mockRelay.js";
import { startMockUnlock, type MockUnlock } from "../pay/mockUnlock.js";
import { liveHeaders } from "./liveHeaders.js";
import { askedToPay } from "./askedToPay.js";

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
  addEventListener("message", (e) => { if (e.origin === "${at}" && e.data?.bitlogin === "bitlogin-panel" && e.data.t === "size") { window.said = e.data.height; window.saidAt = Date.now(); } });
  window.buyInWindow = (listing) => { window.result = undefined; void c.buy(listing).then((r) => (window.result = r ?? null)); };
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

  /** A shop with a throwaway account signed in, which has no profile. */
  const signedIn = async (context: BrowserContext) => {
    const account = await context.newPage();
    await account.goto(`${at}/demo.html`, { waitUntil: "domcontentloaded" });
    await create(account.locator("bitlogin-auth"));
    await account.locator("bitlogin-auth .pubkey").waitFor({ timeout: 120_000 });
    await account.close();
    const page = await context.newPage();
    await page.goto(`${shop}/shop.html`);
    await page.waitForFunction(() => !!(window as any).c?.state().known, null, { timeout: 60_000 });
    const [win] = await Promise.all([context.waitForEvent("page"), page.evaluate(() => void (window as any).c.signIn())]);
    await win.locator("#allow-app").waitFor({ state: "visible", timeout: 60_000 });
    await win.waitForTimeout(1500);
    await win.locator("#allow-app").click();
    await page.waitForFunction(() => (window as any).c.state().signedIn === true, null, { timeout: 60_000 });
    return page;
  };

  /** A site may put two such questions a minute (ASK_LIMITS): the third waits for its turn. */
  const asked = new WeakMap<Page, number[]>();
  const turn = async (page: Page) => {
    const times = asked.get(page) ?? [];
    if (times.length > 1) await page.waitForTimeout(Math.max(0, times.at(-2)! + 61_000 - Date.now()));
    asked.set(page, [...times, Date.now()]);
  };
  /** The purchase asked for, its question in the panel. */
  const ask = async (page: Page, listing: string, text = 0) => {
    await turn(page);
    await page.evaluate((l) => ((window as any).said = undefined, (window as any).saidAt = 0, (window as any).buy(l)), listing);
    const panel = () => page.frames().find((f) => f.url().startsWith(`${at}/connect/panel/`));
    await expect.poll(() => !!panel(), { timeout: 30_000 }).toBe(true);
    // The browser's own text size, as a person sets it, before the question is drawn. BitLogin's frame is another site's,
    // so it is a target of its own.
    if (text) await (await page.context().newCDPSession(panel()!)).send("Page.setFontSizes", { fontSizes: { standard: text, fixed: text - 3 } });
    const drawnAt = panel()!.evaluate(
      () => new Promise<number>((done) => {
        const look = () => (document.getElementById("shop-yes")?.offsetHeight ? done(Date.now()) : void setTimeout(look, 10));
        look();
      })
    ).catch(() => NaN);
    await askedToPay(page.frameLocator("#slot iframe")).waitFor({ state: "visible", timeout: 60_000 });
    // The question is drawn a moment before BitLogin says how tall it is; until then the frame has the height it began
    // with, or that of the line shown while it loaded. Waited for: the height said is the one of what is drawn.
    const drawn = () => panel()!.evaluate(() => Math.ceil([".nav", "main", "#shop-foot"].reduce((sum, part) => sum + document.querySelector(part)!.getBoundingClientRect().height, 0)) + 2);
    await expect.poll(async () => Math.abs(((await page.evaluate(() => (window as any).said)) ?? 0) - (await drawn())), { timeout: 10_000, message: "the height said is the question's" }).toBeLessThanOrEqual(4);
    console.log(`the height came ${(await page.evaluate(() => (window as any).saidAt)) - (await drawnAt)} ms after Pay was drawn${text ? `, text ${text}` : ""}`);
    return page.frames().find((f) => f.url().startsWith(`${at}/connect/panel/`))!;
  };
  const fit = async (page: Page, [w, h]: readonly [number, number], [width, most]: readonly [number, number]) => {
    await page.setViewportSize({ width: w, height: h });
    await page.evaluate(([wide, tall]) => {
      const slot = document.getElementById("slot")!;
      slot.style.width = `${wide}px`;
      slot.style.setProperty("--most", `${tall}px`);
    }, [width, most] as const);
    // BitLogin's frame is drawn by a process of its own, which hears of its new size a moment later: waited for, where
    // there is a frame (between two questions there is none).
    const frame = page.frames().find((f) => f.url().startsWith(`${at}/connect/panel/`));
    if (!frame) return;
    await expect
      .poll(async () => {
        const box = await page.evaluate(() => { const e = document.querySelector<HTMLElement>("#slot iframe"); return e && [e.clientWidth, e.clientHeight]; });
        const inside = await frame.evaluate(() => [innerWidth, innerHeight]);
        return !!box && box[0] === width && box[1]! <= most && box[0] === inside[0] && box[1] === inside[1];
      }, { timeout: 10_000, message: `the frame at ${width} by at most ${most}` })
      .toBe(true);
  };
  /** What of the question is in the frame as drawn, once two frames were drawn. */
  const seen = (frame: Frame) =>
    frame.evaluate(async () => {
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      const bar = document.body.classList.contains("panel") ? document.querySelector(".nav")!.getBoundingClientRect().bottom : 0;
      const foot = document.getElementById("shop-foot")!;
      const whole = (id: string) => {
        const box = document.getElementById(id)!.getBoundingClientRect();
        const middle = document.elementFromPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2);
        return box.height > 0 && box.top >= bar - 1 && box.bottom <= innerHeight + 1 && box.left >= 0 && box.right <= innerWidth && foot.contains(middle);
      };
      return {
        whole: Object.fromEntries(["shop-total", "shop-what", "shop-payee", "shop-payer", "shop-no", "shop-yes"].map((id) => [id, whole(id)])),
        behind: document.querySelector("main")!.getBoundingClientRect().bottom > foot.getBoundingClientRect().top + 4,
        says: foot.classList.contains("more"),
        foot: Math.round(foot.getBoundingClientRect().height),
        frame: [innerWidth, innerHeight],
        // Only what can be seen of the part that scrolls: between the bar and the foot.
        above: Math.round(foot.getBoundingClientRect().top - bar),
        buttons: (() => {
          const boxes = [...foot.querySelectorAll("button")].filter((b) => b.offsetHeight > 0).map((b) => b.getBoundingClientRect());
          const [a, b] = boxes as [DOMRect, DOMRect];
          return { count: boxes.length, least: Math.min(...boxes.map((x) => x.height)), apart: Math.max(b.left - a.right, a.left - b.right, b.top - a.bottom, a.top - b.bottom) };
        })(),
        // The payer's name is there to be read, not a letter's edge beside the key.
        named: ((name) => name.hidden || name.clientWidth + 1 >= Math.min(name.scrollWidth, 48))(document.getElementById("shop-me")!),
        sideways: document.documentElement.scrollWidth > innerWidth
      };
    });
  /**
   * Don't pay, pressed, and the page hears no. A panel lets no press through in its first moments (TOO_SOON_MS in
   * connect.js, for a click meant for the site): such a press leaves the question open and answers nothing, and the
   * next one, as a person makes it, counts. A press that was let through and wasn't heard is a fault.
   */
  const refuse = async (page: Page, frame: Frame, where: string) => {
    await frame.evaluate(() => {
      const heard: { kind: string; on: string; held: boolean }[] = ((window as any).heardPresses = []);
      for (const kind of ["pointerdown", "pointerup", "click"]) document.addEventListener(kind, (e) => void heard.push({ kind, on: (e.target as HTMLElement).id || (e.target as HTMLElement).tagName, held: e.defaultPrevented }), true);
    });
    const button = frame.locator("#shop-no");
    await button.click();
    const held = await frame.evaluate(() => (window as any).heardPresses.some((one: any) => one.kind === "click" && one.held)).catch(() => false);
    if (held) {
      console.log(`${where}: pressed in the panel's first moments, and held`);
      expect(await page.evaluate(() => String((window as any).result)), `${where}: a press that was held answers nothing`).toBe("undefined");
      expect(await button.isVisible(), `${where}: the question is still open`).toBe(true);
      await frame.waitForTimeout(1000);
      await button.click();
    }
    await page.waitForFunction(() => (window as any).result === null, null, { timeout: 30_000 }).catch(async () => {
      const there = await page.evaluate(() => ({ result: (window as any).result ?? String((window as any).result), why: (window as any).why, frame: !!document.querySelector("#slot iframe") }));
      const inside = frame.isDetached() ? "gone" : await frame.evaluate(() => ({ heard: (window as any).heardPresses, shop: !document.getElementById("shop")!.hidden, status: document.getElementById("status")!.textContent }));
      throw new Error(`${where}: Don't pay was pressed and the page heard no no: ${JSON.stringify({ there, inside })}`);
    });
  };
  const pressable = (state: Awaited<ReturnType<typeof seen>>, where: string, count = 2) => {
    expect.soft(state.named, `${where}: the payer's name can be read`).toBe(true);
    expect.soft(state.buttons.count, where).toBe(count);
    expect.soft(state.buttons.least, `${where}: how tall the buttons are`).toBeGreaterThanOrEqual(44);
    expect.soft(state.buttons.apart, `${where}: how far apart they are`).toBeGreaterThanOrEqual(8);
  };
  const ALL = { "shop-total": true, "shop-what": true, "shop-payee": true, "shop-payer": true, "shop-no": true, "shop-yes": true };
  const shot = async (page: Page, name: string) => void (SHOTS && (await page.screenshot({ path: join(SHOTS, `pay-in-view-${name}.png`) })));

  it("keeps them in sight at every size, says that more is behind, and pays only then", async () => {
    const browser = await playwright!.chromium.launch({ channel: "chromium" });
    try {
      const context = await browser.newContext({ serviceWorkers: "block" });
      // Pay pressed twice the moment the question is there, each time: too soon to have been meant for it.
      await context.addInitScript(() => {
        if (!location.pathname.startsWith("/connect/")) return;
        let was = false;
        const look = () => {
          const question = document.querySelector<HTMLElement>('[data-shop="confirm"]');
          const now = !!question && !question.hidden && question.offsetHeight > 0;
          if (now && !was) {
            for (let i = 0; i < 2; i++) document.getElementById("shop-yes")!.click();
            (window as any).pressedAtOnce = ((window as any).pressedAtOnce ?? 0) + 1;
          }
          was = now;
        };
        new MutationObserver(look).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["hidden"] });
      });
      const page = await signedIn(context);
      const plain = unlock.listing({ d: "a-lamp", priceSats: 500, title: "A lamp" });
      const long = unlock.listing({ d: "an-atlas", priceSats: 1_250_000, title: LONG_TITLE, termSeconds: 30 * 86_400 });
      await send(plain.event);
      await send(long.event);
      const now = Math.floor(Date.now() / 1000);
      await send(plain.seller.signEvent({ kind: 0, created_at: now, tags: [], content: JSON.stringify({ name: "Ada's lamps" }) }));
      await send(long.seller.signEvent({ kind: 0, created_at: now, tags: [], content: JSON.stringify({ name: LONG_NAME }) }));

      // An account with no profile has the name BitLogin itself knows it by.
      let frame = await ask(page, plain.coordinate);
      expect(await frame.locator("#shop-price").innerText()).toBe("500");
      expect(await frame.locator("#shop-to").innerText()).toBe("Ada's lamps");
      expect(await frame.locator("#shop-item").innerText()).toBe("A lamp");
      expect(await frame.locator("#shop-me").innerText()).toMatch(/^foot-/u);
      // A page that gives the frame all the height it asks for: the foot lies far below, and the sum is seen above it.
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.evaluate(() => {
        const slot = document.getElementById("slot")!;
        slot.style.width = "372px";
        slot.style.setProperty("--most", "9999px");
      });
      await expect.poll(async () => (await seen(frame)).behind, { timeout: 10_000, message: "the frame has its full height" }).toBe(false);
      expect((await frame.locator("#shop-lines > div").first().innerText()).replace(/\s+/gu, " ")).toBe("You pay 500 sats");
      const figure = await frame.locator("#shop-you-pay").evaluate((e) => e.getBoundingClientRect().bottom);
      console.log(`at its full height the sum ends at ${Math.round(figure)}, the foot begins at ${await frame.locator("#shop-foot").evaluate((e) => Math.round(e.getBoundingClientRect().top))}`);
      // Where BitUnlock's checkout begins the frame at 223, that is in view in a window 768 px tall.
      expect(figure).toBeLessThanOrEqual(520);
      for (const [width, height] of [[1366, 768], [1440, 900]] as const) {
        await page.setViewportSize({ width, height });
        await shot(page, `full-height-${width}x${height}`);
      }
      expect(await frame.locator("#shop-me-key").innerText()).toMatch(/^npub1[a-z0-9]{6}…[a-z0-9]{6}$/u);
      // With no name at all, its key stands alone: drawn by the test.
      await frame.evaluate(() => void (document.getElementById("shop-me")!.hidden = true));
      const heights: Record<string, unknown> = {};
      for (const [name, window_, box] of SIZES) {
        await fit(page, window_, box);
        await frame.evaluate(() => scrollTo(0, 0));
        const top = await seen(frame);
        await shot(page, `${name}-no-name`);
        expect.soft(top.whole, `${name}: ${JSON.stringify(top)}`).toEqual(ALL);
        pressable(top, name);
        expect.soft(top.says, `${name} says that more is behind`).toBe(top.behind);
        expect.soft(top.sideways, name).toBe(false);
        heights[name] = { frame: top.frame, foot: top.foot, asked: await page.evaluate(() => (window as any).said) };
        // Read to its end: still there, and nothing is behind it any more.
        await frame.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
        const end = await seen(frame);
        expect.soft(end.whole, `${name}, at the end`).toEqual(ALL);
        expect.soft([end.behind, end.says], `${name}, at the end`).toEqual([false, false]);
      }
      console.log(`heights, plain: ${JSON.stringify(heights)}`);

      // A frame too short for it: Pay pays nothing and says why. Made larger, it pays.
      await fit(page, [375, 650], [295, 120]);
      await frame.waitForTimeout(1000);
      // The question is still open, though it was pressed as it appeared.
      expect(await frame.evaluate(() => (window as any).pressedAtOnce)).toBe(1);
      const payments = () => unlock.requests.filter((one) => one.endsWith("/settle")).length;
      expect(payments()).toBe(0);
      await frame.evaluate(() => document.getElementById("shop-yes")!.click());
      expect(await frame.locator("#shop-short").innerText()).toContain("Nothing was paid just now. Make this window larger");
      expect(await frame.locator('[data-shop="confirm"]').isVisible()).toBe(true);
      // It is brought into view: nobody is left wondering why nothing happened.
      expect(await frame.locator("#shop-short").evaluate((e) => e.getBoundingClientRect().top < innerHeight && e.getBoundingClientRect().bottom > document.querySelector(".nav")!.getBoundingClientRect().bottom)).toBe(true);
      await shot(page, "too-small");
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
      // Longer than a name is shown: cut, it says so.
      expect(await frame.locator("#shop-seller").innerText()).toBe("Bartholomew Featherstonehaugh of the Northern L…");
      await frame.locator("#shop-me", { hasText: "Bartholomew" }).waitFor({ state: "visible", timeout: 30_000 });
      // As a person meets it, before any scrolling: Pay's lower edge is inside the frame, and the frame inside the window.
      // Then the list grows while the page is open, and it still is.
      const unscrolled = async (where: string) => {
        const state = await seen(frame);
        await shot(page, `375x650-${where}`);
        const box = (await page.locator("#slot iframe").boundingBox())!;
        const pay = (await frame.locator("#shop-yes").boundingBox())!;
        const lines = await frame.evaluate(() => ({ scrolled: scrollY, tall: document.getElementById("shop-lines")!.getBoundingClientRect().height }));
        expect.soft(lines.scrolled, `${where}: nothing was scrolled`).toBe(0);
        expect.soft(pay.y + pay.height, `${where}: Pay's lower edge in the frame`).toBeLessThanOrEqual(box.y + box.height);
        expect.soft(pay.y + pay.height, `${where}: Pay's lower edge in the window`).toBeLessThanOrEqual(650);
        expect.soft(state.whole, `${where}: ${JSON.stringify(state)}`).toEqual(ALL);
        expect.soft([state.behind, state.says], `${where}: more is behind, and it says so`).toEqual([true, true]);
        return lines.tall;
      };
      // The item, in one line, cut with dots; the whole of what BitLogin keeps of its title is in the line's own `title`.
      const kept = `${LONG_TITLE.slice(0, 79).trimEnd()}…`;
      expect(await frame.locator("#shop-item").evaluate((e) => [e.textContent, (e as HTMLElement).title, e.scrollWidth > e.clientWidth, getComputedStyle(e).textOverflow])).toEqual([kept, kept, true, "ellipsis"]);
      const before = await unscrolled("before-scrolling");
      await frame.evaluate(() => {
        const list = document.getElementById("shop-lines")!;
        const rows = [...list.children].map((row) => row.cloneNode(true));
        for (let i = 0; i < 6; i++) list.append(...rows.map((row) => row.cloneNode(true)));
      });
      expect(await unscrolled("list-grown")).toBeGreaterThan(before * 3);
      const longHeights: Record<string, unknown> = {};
      for (const [name, window_, box] of SIZES) {
        await fit(page, window_, box);
        await frame.evaluate(() => scrollTo(0, 0));
        const top = await seen(frame);
        await shot(page, `${name}-long`);
        expect.soft(top.whole, `long, ${name}: ${JSON.stringify(top)}`).toEqual(ALL);
        pressable(top, `long, ${name}`);
        expect.soft([top.says, top.sideways], `long, ${name}`).toEqual([top.behind, false]);
        // The key stays whole beside a name cut short.
        expect(await frame.locator("#shop-me-key").evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
        longHeights[name] = { frame: top.frame, foot: top.foot, asked: await page.evaluate(() => (window as any).said) };
      }
      console.log(`heights, long: ${JSON.stringify(longHeights)}`);
      // A headset's panel, wide and touched from afar.
      await frame.evaluate(() => document.documentElement.classList.add("headset"));
      await fit(page, [1280, 800], [1000, 480]);
      await frame.evaluate(() => scrollTo(0, 0));
      const headset = await seen(frame);
      await shot(page, "headset");
      expect.soft(headset.whole, `headset: ${JSON.stringify(headset)}`).toEqual(ALL);
      expect.soft(headset.says).toBe(headset.behind);
      await refuse(page, frame, "after the headset");
      expect(await page.evaluate(() => (window as any).why)).toBe("declined");
    } finally {
      await browser.close();
    }
  }, 300_000);

  it("leaves half the window and something to read with everything in it at once, and stands in BitLogin's own window, light and dark", async () => {
    const browser = await playwright!.chromium.launch({ channel: "chromium" });
    try {
      const context = await browser.newContext({ serviceWorkers: "block" });
      const page = await signedIn(context);
      const long = unlock.listing({ d: "an-atlas-again", priceSats: 1_250_000, title: LONG_TITLE, termSeconds: 30 * 86_400 });
      await send(long.event);
      await send(long.seller.signEvent({ kind: 0, created_at: Math.floor(Date.now() / 1000), tags: [], content: JSON.stringify({ name: LONG_NAME }) }));
      // Everything the foot can hold at once, at the smallest size: a long seller, the most the fees
      // can be, and the longest message. It leaves half the window, and something to read above it.
      const frame = await ask(page, long.coordinate);
      await fit(page, [375, 650], [295, 528]);
      await frame.evaluate(() => {
        const fees = document.getElementById("shop-fees")!;
        fees.textContent = "and at most 12,502 in fees";
        fees.hidden = false;
        const paid = document.getElementById("shop-paid")!;
        paid.textContent = "of 2,500,000, 1,250,000 paid already";
        paid.hidden = false;
        const words = document.getElementById("shop-short")!;
        words.textContent = "This needs up to 1,262,502 sats. Of the 1,300,000 you hold, 1,250,000 wait on an earlier payment. Ask again once that is settled.";
        words.hidden = false;
        scrollTo(0, 0);
      });
      const full = await seen(frame);
      await shot(page, "375x650-everything");
      console.log(`heights, everything: ${JSON.stringify(full)}`);
      expect.soft(full.whole, JSON.stringify(full)).toEqual(ALL);
      expect.soft(full.foot, "at most half the window").toBeLessThanOrEqual(325);
      expect.soft(full.above, "something to read above it").toBeGreaterThanOrEqual(96);
      expect.soft([full.says, full.sideways]).toEqual([full.behind, false]);
      pressable(full, "everything");
      // With too little in the wallet: the way to it, where Pay stood.
      await frame.evaluate(() => {
        // The longest it says (shop-ui.js): sats at two mints, and some of them waiting on an earlier payment.
        document.getElementById("shop-short")!.textContent = "1,261,502 sats are missing. With fees this needs up to 1,262,502 sats, and you hold 1,250,000 sats at mint.lightning-savings.example. 1,249,000 of them wait on an earlier payment.";
        document.getElementById("shop-yes")!.hidden = true;
        document.getElementById("shop-wallet")!.textContent = "Add sats";
        document.getElementById("shop-wallet")!.hidden = false;
      });
      const wallet = await seen(frame);
      await shot(page, "375x650-add-sats");
      expect.soft({ ...wallet.whole, "shop-yes": true }, JSON.stringify(wallet)).toEqual(ALL);
      pressable(wallet, "add sats");
      await refuse(page, frame, "after \"add sats\"");

      // BitLogin's own window, light and dark. The panel in a page is always dark.
      await turn(page);
      const [win] = await Promise.all([context.waitForEvent("page"), page.evaluate((l) => (window as any).buyInWindow(l), long.coordinate)]);
      await askedToPay(win).waitFor({ state: "visible", timeout: 60_000 });
      for (const [name, width, height] of [["375x650", 375, 650], ["1920x1080", 1920, 1080]] as const)
        for (const colorScheme of ["light", "dark"] as const) {
          await win.setViewportSize({ width, height });
          await win.emulateMedia({ colorScheme });
          await win.evaluate(() => scrollTo(0, 0));
          const state = await seen(win.mainFrame());
          await shot(win, `window-${name}-${colorScheme}`);
          expect.soft(state.whole, `window, ${name}: ${JSON.stringify(state)}`).toEqual(ALL);
          pressable(state, `window, ${name}`);
        }
      await win.locator("#shop-no").click();
      await page.waitForFunction(() => (window as any).result === null, null, { timeout: 30_000 });
      await page.bringToFront();
    } finally {
      await browser.close();
    }
  }, 300_000);

  it("shows what is left of a purchase begun before, and no sum once every part is paid", async () => {
    const browser = await playwright!.chromium.launch({ channel: "chromium" });
    try {
      const context = await browser.newContext({ serviceWorkers: "block" });
      const page = await signedIn(context);
      // Begun before, and paid in part: the sum is what leaves now. Paid in full: no sum at all.
      const half = unlock.listing({ d: "half-paid", priceSats: 500, title: "A lamp stand" });
      await send(half.event);
      let frame = await ask(page, half.coordinate);
      const order = [...unlock.orders.values()].find((one) => one.productCoordinate === half.coordinate)!;
      const toSeller = order.legs.find((leg) => leg.role === "seller")!;
      const left = 500 - toSeller.amountSats;
      expect(left).toBeGreaterThan(0);
      for (const [name, sum, beside, yes] of [
        ["part-paid", `${left} ${left === 1 ? "sat" : "sats"}`, `of 500, ${toSeller.amountSats} paid already`, `Pay the ${left} ${left === 1 ? "sat" : "sats"} that is left`],
        ["all-paid", "Paid already", "", "Finish, nothing more to pay"]
      ] as const) {
        await refuse(page, frame, `before ${name}`);
        for (const leg of name === "part-paid" ? [toSeller] : order.legs) leg.status = "settled";
        order.state = name === "part-paid" ? "partially_paid" : "paid";
        frame = await ask(page, half.coordinate);
        await fit(page, [375, 650], [295, 440]);
        expect(await frame.locator("#shop-total strong").innerText()).toBe(sum);
        if (beside) expect(await frame.locator("#shop-paid").innerText()).toBe(beside);
        // First in the list the same sum, and none once every part is paid.
        expect(await frame.locator("#shop-you-pay").isVisible()).toBe(beside !== "");
        if (beside) expect((await frame.locator("#shop-you-pay").innerText()).replace(/\s+/gu, " ")).toBe(`You pay ${sum}`);
        expect(await frame.locator("#shop-paid").isVisible()).toBe(beside !== "");
        expect(await frame.locator("#shop-yes").innerText()).toBe(yes);
        expect(await frame.locator("#shop-item").innerText()).toBe("A lamp stand");
        // Nothing can be un-bought once every part is paid.
        expect(await frame.locator("#shop-no").innerText()).toBe(name === "all-paid" ? "Not now" : "Don't pay");
        const state = await seen(frame);
        await shot(page, `375x650-${name}`);
        expect.soft(state.whole, `${name}: ${JSON.stringify(state)}`).toEqual(ALL);
        // Begun elsewhere, with nothing left to pay: a third way, to finish it without the site that asks (decided with the
        // sentence that says what that site gets). As tall as the others.
        pressable(state, name, name === "all-paid" ? 3 : 2);
      }
      await refuse(page, frame, "all-paid");
      // Some of it was paid: the site isn't told that the person turned it down.
      expect(await page.evaluate(() => (window as any).why)).not.toBe("declined");
    } finally {
      await browser.close();
    }
  }, 300_000);

  it("shows the whole of what to know before the rest is paid: an earlier price, and that it was begun elsewhere", async () => {
    const browser = await playwright!.chromium.launch({ channel: "chromium" });
    try {
      const context = await browser.newContext({ serviceWorkers: "block" });
      const page = await signedIn(context);
      const first = unlock.listing({ d: "price-raised", priceSats: 500, title: "A lamp stand" });
      await send(first.event);
      let frame = await ask(page, first.coordinate);
      await refuse(page, frame, "before the price is raised");
      const order = [...unlock.orders.values()].find((one) => one.productCoordinate === first.coordinate)!;
      const toSeller = order.legs.find((leg) => leg.role === "seller")!;
      toSeller.status = "settled";
      order.state = "partially_paid";
      const left = 500 - toSeller.amountSats;
      // The same thing, listed anew at another price: a relay keeps the newer of the two.
      await expect.poll(() => Math.floor(Date.now() / 1000), { timeout: 5_000 }).toBeGreaterThan(first.event.created_at);
      const raised = unlock.listing({ d: "price-raised", priceSats: 900, title: "A lamp stand", seller: first.seller });
      expect(raised.coordinate).toBe(first.coordinate);
      await send(raised.event);

      const whole = async (where: Frame, picture: Page, name: string) => {
        await where.evaluate(() => scrollTo(0, 0));
        const state = await seen(where);
        const known = await where.locator("#shop-known").evaluate((e) => [e.scrollHeight, e.clientHeight]);
        await shot(picture, `to-know-${name}`);
        console.log(`to know, ${name}: ${JSON.stringify({ known, foot: state.foot, above: state.above })}`);
        expect.soft(known[0], `${name}: every line of it is seen`).toBeLessThanOrEqual(known[1]! + 1);
        expect.soft(state.whole, `${name}: ${JSON.stringify(state)}`).toEqual(ALL);
        // The smallest panel gives these lines the room of the list, whose sums the foot says too: a line or two stay.
        expect.soft(state.above, `${name}: something to read above it`).toBeGreaterThanOrEqual(name.startsWith("window") ? 96 : 56);
        expect.soft(state.sideways, name).toBe(false);
        pressable(state, name);
      };
      /** Both lines with the longest names of our own sites in them: set by the test, for the room they take. */
      const TWO = "You started at 500 sats, and that price stays for you. It's 900 now. You started this at portal.bitblocks.network. If you finish it here, forge.bitblocks.network gets what you bought, too.";
      const THREE = `It can't be made right now. You've already paid part of this, and it still counts. You can pay the rest now and open it under Purchases once it can be made again, or wait and pay the rest then. ${TWO}`;
      const set = (where: Frame, words: string) => where.evaluate((w) => void (document.getElementById("shop-known")!.textContent = w), words);
      /** All three are more than there is room for: what can't be made now stands first, and the last line in sight is cut through. */
      const goesOn = async (where: Frame, picture: Page, name: string) => {
        await set(where, THREE);
        await where.evaluate(() => scrollTo(0, 0));
        const state = await seen(where);
        const cut = await where.locator("#shop-known").evaluate((e) => {
          const box = e.getBoundingClientRect();
          const bottom = box.top + e.clientTop + e.clientHeight;
          const words = document.createRange();
          words.selectNodeContents(e);
          const lines = [...words.getClientRects()];
          const last = lines.findIndex((line) => line.bottom > bottom);
          return { scrolls: e.scrollHeight > e.clientHeight, whole: last, seen: (bottom - lines[last]!.top) / lines[last]!.height };
        });
        await shot(picture, `to-know-${name}`);
        console.log(`to know, ${name}: ${JSON.stringify({ cut, foot: state.foot, above: state.above })}`);
        expect.soft(cut.scrolls, name).toBe(true);
        expect.soft(cut.whole, `${name}: lines read without scrolling`).toBeGreaterThanOrEqual(4);
        expect.soft(cut.seen, `${name}: how much of the next line shows`).toBeGreaterThan(0.2);
        expect.soft(cut.seen, `${name}: how much of the next line shows`).toBeLessThan(0.85);
        expect.soft(state.whole, `${name}: ${JSON.stringify(state)}`).toEqual(ALL);
        pressable(state, name);
      };

      frame = await ask(page, raised.coordinate);
      await fit(page, [375, 650], [295, 440]);
      const said = await frame.locator("#shop-known").innerText();
      expect(said).toContain("You started at 500 sats, and that price stays for you. It's 900 now.");
      expect(said).toContain("This was started somewhere else. If you finish it here,");
      expect((await frame.locator("#shop-lines").innerText()).replace(/\s+/gu, " ")).toContain(`Paid ${toSeller.amountSats} sats Left ${left} `);
      await whole(frame, page, "panel-295x440");
      await set(frame, TWO);
      await whole(frame, page, "panel-295x440-longest");
      await goesOn(frame, page, "panel-295x440-all-three");
      await refuse(page, frame, "the panel, with the price raised");

      await turn(page);
      const [win] = await Promise.all([context.waitForEvent("page"), page.evaluate((l) => (window as any).buyInWindow(l), raised.coordinate)]);
      await askedToPay(win).waitFor({ state: "visible", timeout: 60_000 });
      expect(await win.locator("#shop-known").innerText()).toContain("This was started somewhere else.");
      for (const width of [375, 340]) {
        await win.setViewportSize({ width, height: 580 });
        await whole(win.mainFrame(), win, `window-${width}x580`);
      }
      await set(win.mainFrame(), TWO);
      for (const width of [375, 340]) {
        await win.setViewportSize({ width, height: 580 });
        await whole(win.mainFrame(), win, `window-${width}x580-longest`);
      }
      await goesOn(win.mainFrame(), win, "window-340x580-all-three");
      await win.locator("#shop-no").click();
      await page.waitForFunction(() => (window as any).result === null, null, { timeout: 30_000 });
    } finally {
      await browser.close();
    }
  }, 300_000);

  it("shows the buttons faded for as long as a press isn't taken, moves nothing, and never carries such a press out later", async () => {
    const browser = await playwright!.chromium.launch({ channel: "chromium" });
    const context = await browser.newContext({ serviceWorkers: "block" });
    try {
      // In BitLogin's frame, from the first moment Pay is drawn: what is pressed is what the shop's page asks for by name.
      await context.addInitScript(() => {
        if (!location.pathname.startsWith("/connect/panel/")) return;
        const g = (id: string) => document.getElementById(id) as HTMLButtonElement;
        const look = () => {
          const buttons = [g("shop-no"), g("shop-yes"), g("close")];
          return {
            held: document.documentElement.dataset.held !== undefined || g("shop-yes").dataset.held !== undefined,
            opacity: buttons.map((b) => Number(getComputedStyle(b).opacity)),
            boxes: buttons.map((b) => { const r = b.getBoundingClientRect(); return [r.x, r.width, r.height].map(Math.round); }),
            told: buttons.map((b) => [b.disabled, b.getAttribute("aria-disabled"), b.textContent]),
            open: !g("shop").hidden
          };
        };
        const seen: Record<string, unknown> = ((window as any).seen = {});
        const wait = () => {
          if (!g("shop-yes")?.offsetHeight) return void setTimeout(wait, 5);
          seen.first = look();
          if (!sessionStorage.getItem("free")) for (const b of [g("shop-yes"), g("shop-no"), g("close")]) b.click();
          seen.pressed = look();
          const end = () => {
            if (look().held) return void setTimeout(end, 5);
            seen.free = { open: look().open };
            if (sessionStorage.getItem("free")) return g("shop-no").click();
            setTimeout(() => (seen.later = look()), 1500);
          };
          end();
        };
        addEventListener("DOMContentLoaded", wait);
      });
      const page = await signedIn(context);
      const listing = unlock.listing({ d: "held", priceSats: 500, title: "A lamp" });
      await send(listing.event);
      const paid = unlock.requests.length;
      const frame = await ask(page, listing.coordinate);
      await frame.waitForFunction(() => !!(window as any).seen.later, null, { timeout: 20_000 });
      const { first, pressed, later } = await frame.evaluate(() => (window as any).seen);
      expect(first.held).toBe(true);
      for (const one of first.opacity) expect(one).toBeLessThan(0.9);
      // Faded far enough to be seen (0.62 since 2026-12-25: not ready must look not ready), and still to be read.
      for (const one of first.opacity) expect(one).toBeGreaterThanOrEqual(0.6);
      expect(later).toMatchObject({ held: false, opacity: [1, 1, 1], open: true });
      // Nothing moved, no word changed, and a screen reader is told nothing new.
      expect(later.boxes).toEqual(first.boxes);
      expect(later.told).toEqual(first.told);
      // Pay, Don't pay and the × were each pressed at once: nothing happened then, nor by itself since.
      expect(pressed.open).toBe(true);
      expect(await page.evaluate(() => String((window as any).result))).toBe("undefined");
      expect(unlock.requests.slice(paid).some((r) => r.endsWith("/unlock"))).toBe(false);
      if (SHOTS) {
        await fit(page, [375, 650], [295, 440]);
        for (const held of [true, false]) {
          await frame.evaluate((on) => { if (on) document.documentElement.dataset.held = ""; else delete document.documentElement.dataset.held; }, held);
          await page.screenshot({ path: join(SHOTS, `pay-in-view-buttons-${held ? "held" : "free"}.png`), animations: "disabled" });
        }
      }
      // The next question: Don't pay, pressed the moment it stands in full, counts.
      await frame.evaluate(() => sessionStorage.setItem("free", "1"));
      await refuse(page, frame, "held");
      await turn(page);
      await page.evaluate((l) => (window as any).buy(l), listing.coordinate);
      await page.waitForFunction(() => (window as any).result === null, null, { timeout: 60_000 });
      expect(await page.evaluate(() => (window as any).why)).toBe("declined");
    } finally {
      await browser.close();
    }
  }, 180_000);

  it.each([
    [20, SIZES.filter(([size]) => size === "375x650")],
    [24, SIZES.filter(([size]) => size !== "least")]
  ] as const)("keeps them in sight with larger text set in the browser: %i px", async (text, sizes) => {
    const browser = await playwright!.chromium.launch({ channel: "chromium" });
    const context = await browser.newContext({ serviceWorkers: "block" });
    try {
      const page = await signedIn(context);
      const listing = unlock.listing({ d: `large-text-${text}`, priceSats: 12_500, title: LONG_TITLE });
      await send(listing.event);
      await send(listing.seller.signEvent({ kind: 0, created_at: Math.floor(Date.now() / 1000), tags: [], content: JSON.stringify({ name: LONG_NAME }) }));
      const frame = await ask(page, listing.coordinate, text);
      expect(await frame.evaluate(() => getComputedStyle(document.documentElement).fontSize), "the text size BitLogin's frame is drawn at").toBe(`${text}px`);
      const heights: Record<string, unknown> = {};
      for (const [name, window_, box] of sizes) {
        await fit(page, window_, box);
        await frame.evaluate(() => scrollTo(0, 0));
        const top = await seen(frame);
        await shot(page, `${name}-text-${text}`);
        expect.soft(top.whole, `large text, ${name}: ${JSON.stringify(top)}`).toEqual(ALL);
        pressable(top, `large text, ${name}`);
        expect.soft([top.says, top.sideways], `large text, ${name}`).toEqual([top.behind, false]);
        heights[name] = { frame: top.frame, foot: top.foot, asked: await page.evaluate(() => (window as any).said) };
      }
      console.log(`heights, text ${text}: ${JSON.stringify(heights)}`);
    } finally {
      await browser.close();
    }
  }, 300_000);
});
