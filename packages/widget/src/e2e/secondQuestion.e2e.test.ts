/**
 * A page that asks a second time while BitLogin's window still has its first payment (openAsk.ts). The real client,
 * BitLogin's built pages, a pretend mint, throwaway accounts and stand-in relays, all on this machine.
 */
import { createServer, type Server } from "node:http";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from "nostr-tools/pure";
import type { BrowserContext, Page } from "playwright";
import { MockRelay } from "../../../core/src/test-support/mockRelay.js";
import { registerAccount } from "../../../core/src/account/create.js";
import { startMockUnlock } from "../pay/mockUnlock.js";
import { startMockMint, type MockMint } from "../ecash/mockMint.js";
import { liveHeaders } from "./liveHeaders.js";
import { askedToPay } from "./askedToPay.js";
import { endingSaid } from "./endingSaid.js";

const DIST = fileURLToPath(new URL("../../../demo/dist/", import.meta.url));
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".wasm": "application/wasm", ".woff2": "font/woff2" };

let playwright: typeof import("playwright") | null = null;
try {
  playwright = await import("playwright");
  if (!existsSync(playwright.chromium.executablePath())) playwright = null;
} catch {
  playwright = null;
}

const publishTo = (url: string, event: Event) =>
  new Promise<void>((done, fail) => {
    const socket = new WebSocket(url);
    socket.onopen = () => socket.send(JSON.stringify(["EVENT", event]));
    socket.onmessage = () => (socket.close(), done());
    socket.onerror = () => fail(new Error("no relay"));
  });

describe.skipIf(!playwright)("a second question while one is open", () => {
  let relays: MockRelay[] = [];
  let home: { server: Server; origin: string };
  let world: { server: Server; origin: string };
  /** The stand-in service BitLogin's pages are told of, where a test buys. */
  let service = "";
  const listen = (server: Server, host: string) => new Promise<{ server: Server; origin: string }>((done) => server.listen(0, "127.0.0.1", () => done({ server, origin: `http://${host}:${(server.address() as { port: number }).port}` })));
  beforeAll(async () => {
    relays = await Promise.all([1, 2, 3].map(() => MockRelay.start()));
    const list = relays.map((r) => r.url).join(",");
    home = await listen(createServer(async (req, res) => {
      const url = new URL(req.url ?? "/", "http://x");
      const relative = url.pathname.endsWith("/") ? `${url.pathname}index.html` : url.pathname;
      const file = join(DIST, normalize(relative).replace(/^(\.\.[/\\])+/u, ""));
      if (!existsSync(file)) return void res.writeHead(404).end();
      let body: Buffer | string = await readFile(file);
      if (relative.endsWith(".html")) body = body.toString("utf8").replace('<html lang="en">', `<html lang="en" data-vault-relays="${list}" data-discovery-relays="${list}" data-listing-relays="${list}" data-unlock-service="${service}">`).replace('<bitlogin-auth id="bitlogin-widget">', `<bitlogin-auth id="bitlogin-widget" vault-relays="${list}" discovery-relays="${list}">`);
      res.writeHead(200, { ...liveHeaders(url.pathname), "content-type": MIME[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" }).end(body);
    }), "localhost");
    world = await listen(createServer(async (req, res) => {
      if (req.url === "/") return void res.writeHead(200, { "content-type": MIME[".html"]! }).end(`<!doctype html><meta charset="utf-8"><button id="in">in</button><button id="pay">pay</button><button id="switch">switch</button><button id="tip">tip</button><button id="buy">buy</button><button id="old">old</button><button id="kit">kit</button><script type="module">
import { createBitLoginClient } from "/vendor/bitlogin/bitlogin-client.js";
const client = createBitLoginClient({ at: "${home.origin}", permissions: { name: "A shop", sign: [1, 5] } });
window.client = client; window.results = {}; window.whys = {}; window.next = null;
client.ready().then(() => { window.isReady = true; });
document.getElementById("in").onclick = () => client.signIn().then((r) => { window.signedIn = r; });
const tell = (name, asked) => asked.then((r) => { window.results[name] = { answer: r }; });
document.getElementById("switch").onclick = () => tell("switch", client.switchAccount());
document.getElementById("tip").onclick = () => tell("tip", client.tip(window.next.tip, { why: (w) => { window.whys.tip = w; } }));
document.getElementById("buy").onclick = () => tell("buy", client.buy(window.next.buy, { why: (w) => { window.whys.buy = w; } }));
// A client from before: its sign-in opens the window by its name, and asks nobody.
document.getElementById("old").onclick = () => { window.open("${home.origin}/connect/", "bitlogin-connect", "popup,width=460,height=660"); };
// The kit of a world, as it asks: its own messages to the signer's frame, its own window, and an earlier question of its
// own is ended by itself before the signer hears of the next.
let kitAsks = null;
window.heardByKit = []; window.kinds = [];
addEventListener("message", (e) => {
  const d = e.data;
  if (e.origin !== "${home.origin}" || !d || d.nswp !== "nswp-signer") return;
  window.kinds.push(d.t);
  if (!String(d.id).startsWith("kit")) return;
  window.heardByKit.push(d);
  if (d.id === kitAsks && d.t === "asking") window.open("${home.origin}/connect/", "nswp-connect", "popup,width=460,height=660");
});
document.getElementById("kit").onclick = () => { const { name, invoice } = window.next; kitAsks = "kit" + name; document.querySelector("iframe").contentWindow.postMessage({ nswp: "nswp-signer", v: 1, t: "pay", id: kitAsks, invoice }, "${home.origin}"); };
document.getElementById("pay").onclick = () => { const { name, invoice } = window.next; const at = Date.now(); const options = { why: (w) => { window.whys[name] = w; } }; client.pay(invoice, options).then((r) => { window.results[name] = { answer: r, ms: Date.now() - at }; }); };
</script>`);
      const file = join(DIST, normalize(req.url ?? ""));
      if (!existsSync(file)) return void res.writeHead(404).end();
      res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" }).end(await readFile(file));
    }), "127.0.0.1");
  }, 60_000);
  afterAll(async () => {
    home?.server.close(); world?.server.close();
    for (const r of relays) await r.close();
  });

  /** Someone signed in, with a pretend wallet, at a page that may ask; its window for the first question, shown. */
  const run = async (work: (o: { context: BrowserContext; page: Page; mint: MockMint; ask: (name: string, invoice: string) => Promise<void>; heard: (name: string) => Promise<any>; why: (name: string) => Promise<string | undefined>; first: () => Promise<Page>; one: string; two: string }) => Promise<void>, clock = false) => {
    const mint = await startMockMint();
    const browser = await playwright!.chromium.launch();
    try {
      const context = await browser.newContext({ serviceWorkers: "block" });
      const who = { loginName: `q-${crypto.randomUUID().slice(0, 8)}`, password: `throwaway ${crypto.randomUUID()}` };
      await registerAccount({ ...who, vaultRelayUrls: relays.map((r) => r.url) });
      const account = await context.newPage();
      await account.goto(`${home.origin}/demo.html`, { waitUntil: "domcontentloaded" });
      const widget = account.locator("#bitlogin-widget");
      await widget.locator('[data-action="goto-login"]').first().click({ timeout: 60_000 });
      await widget.locator('form[data-form="login"] input[name="loginName"]').fill(who.loginName);
      await widget.locator('form[data-form="login"] input[name="password"]').fill(who.password);
      await widget.locator('form[data-form="login"] button[type="submit"]').click();
      await widget.locator('[data-action="goto-health"]').waitFor({ timeout: 120_000 });
      await account.goto(`${home.origin}/pair/`);
      await account.evaluate(`(async () => {
        const { createHeadlessSigner } = await import("/vendor/bitlogin/bitlogin-headless.js");
        const { createEcashWallet } = await import("/vendor/bitlogin/bitlogin-ecash.js");
        const list = (v) => (v || "").split(",").filter(Boolean);
        const s = await createHeadlessSigner({ vaultRelays: list(document.documentElement.dataset.vaultRelays), discoveryRelays: list(document.documentElement.dataset.discoveryRelays) });
        await s.restore(); await s.ecash.setMints(["${mint.url}"]);
        const w = createEcashWallet(s.ecash); await w.open(); window.__w = w; window.__f = await w.fund("${mint.url}", 200);
      })()`);
      mint.payAllFunding();
      expect(await account.evaluate(`window.__w.claim(window.__f)`)).toBe(true);
      await account.close();

      if (clock) await context.clock.install();
      await context.addInitScript(canSleep);
      const page = await context.newPage();
      await page.goto(`${world.origin}/`);
      await page.waitForFunction(() => (window as any).isReady, null, { timeout: 60_000 });
      const [win] = await Promise.all([context.waitForEvent("page"), page.click("#in")]);
      await win.locator("#allow-app").waitFor({ timeout: 60_000 });
      await win.waitForTimeout(1300);
      await win.locator("#allow-app").click();
      await page.waitForFunction(() => (window as any).signedIn, null, { timeout: 60_000 });
      await expect.poll(() => win.isClosed(), { timeout: 20_000 }).toBe(true);
      const ask = async (name: string, invoice: string) => {
        await page.evaluate((n) => { (window as any).next = n; }, { name, invoice });
        await page.click("#pay");
      };
      const [one, two] = [mint.invoice(21), mint.invoice(30)];
      const first = async () => {
        const [shown] = await Promise.all([context.waitForEvent("page"), ask("one", one)]);
        await shown.locator("#ecash-pay-yes").waitFor({ state: "visible", timeout: 60_000 });
        expect(await shown.locator("#ecash-pay-amount").textContent()).toBe("21");
        await shown.waitForTimeout(1300);
        return shown;
      };
      await work({ context, page, mint, ask, one, two, first, heard: (name) => page.evaluate((n) => (window as any).results[n], name), why: (name) => page.evaluate((n) => (window as any).whys[n], name) });
    } finally {
      await browser.close();
      await mint.close();
    }
  };

  /** A tip of 12 sats to somebody made up, asked by a press on the page. Counted apart from its payments (ASK_LIMITS). */
  const tipAnn = async (context: BrowserContext, page: Page, mint: MockMint) => {
    const key = generateSecretKey();
    const profile = finalizeEvent({ kind: 0, created_at: Math.floor(Date.now() / 1000), tags: [], content: JSON.stringify({ name: "Ann", lud16: "ann@tips.example" }) }, key);
    for (const relay of relays) await publishTo(relay.url, profile);
    const cors = { "access-control-allow-origin": "*" };
    await context.route("https://tips.example/**", (route) => route.fulfill({ headers: cors, json: route.request().url().includes("lnurlp") ? { tag: "payRequest", callback: "https://tips.example/pay", minSendable: 1000, maxSendable: 1_000_000, metadata: "[]" } : { pr: mint.invoice(12), routes: [] } }));
    await page.evaluate((to) => { (window as any).next = { tip: { sats: 12, to } }; }, getPublicKey(key));
    const [win] = await Promise.all([context.waitForEvent("page"), page.click("#tip")]);
    await win.locator("#ecash-pay-yes").waitFor({ state: "visible", timeout: 60_000 });
    return win;
  };

  /** The mint pays, and its answer is held on the way until `go`. */
  const slowly = async (context: BrowserContext) => {
    let go = () => {};
    const gate = new Promise<void>((done) => (go = done));
    await context.route(/\/melt\/bolt11$/u, async (route) => {
      const response = await route.fetch();
      await gate;
      await route.fulfill({ response }).catch(() => undefined);
    });
    return () => go();
  };

  /** The site's page sleeps: what is said to its signer waits, and is heard when it wakes (`canSleep`). */
  const sleeper = async (page: Page) => {
    const signer = page.frames().find((f) => f.url().includes("/signer/"))!;
    await signer.evaluate(() => { (window as any).asleep = true; });
    return () => signer.evaluate(() => {
      const w = window as any;
      w.asleep = false;
      for (const e of w.held.splice(0)) window.dispatchEvent(new MessageEvent("message", { data: e.data, origin: e.origin, source: e.source }));
    });
  };
  /** In every page before its own code: a window's listeners are called in the order they were added. */
  const canSleep = () => {
    const w = window as any;
    w.held = [];
    window.addEventListener("message", (e) => {
      if (!w.asleep || e.origin !== location.origin) return;
      e.stopImmediatePropagation();
      w.held.push(e);
    });
  };

  it("before the press: the second is not put, the first stands, and is paid and told", () =>
    run(async ({ page, mint, ask, heard, why, first, one, two }) => {
      const win = await first();
      await ask("two", two);
      await expect.poll(() => heard("two"), { timeout: 10_000 }).toMatchObject({ answer: null });
      expect(await why("two")).toBe("open");
      expect(await heard("one")).toBeUndefined();
      expect(await win.locator("#ecash-pay-amount").textContent()).toBe("21");
      await win.locator("#ecash-pay-yes").click();
      await expect.poll(() => heard("one"), { timeout: 20_000 }).toMatchObject({ answer: { preimage: "00".repeat(32) } });
      expect(mint.paid).toEqual([one]);
      // Over: the next question is put as ever.
      await expect.poll(() => win.isClosed(), { timeout: 20_000 }).toBe(true);
      const [next] = await Promise.all([page.context().waitForEvent("page"), ask("three", two)]);
      await next.locator("#ecash-pay-yes").waitFor({ state: "visible", timeout: 60_000 });
      expect(await next.locator("#ecash-pay-amount").textContent()).toBe("30");
    }), 240_000);

  it("during the payment: the window isn't touched, and the page hears that the first was paid", () =>
    run(async ({ context, mint, ask, heard, why, first, one, two }) => {
      const answers = await slowly(context);
      const win = await first();
      const dialogs: string[] = [];
      win.on("dialog", (d) => (dialogs.push(d.type()), void d.accept()));
      await win.locator("#ecash-pay-yes").click();
      await expect.poll(() => mint.paid, { timeout: 20_000 }).toEqual([one]);
      await ask("two", two);
      await expect.poll(() => heard("two"), { timeout: 10_000 }).toMatchObject({ answer: null });
      expect(await why("two")).toBe("open");
      expect(dialogs).toEqual([]);
      expect(await heard("one")).toBeUndefined();
      answers();
      await expect.poll(() => heard("one"), { timeout: 20_000 }).toMatchObject({ answer: { preimage: "00".repeat(32) } });
      expect(mint.paid).toEqual([one]);
    }), 300_000);

  it("the window closed with the question unanswered holds nothing up", () =>
    run(async ({ context, ask, first, two }) => {
      await (await first()).close();
      const [win] = await Promise.all([context.waitForEvent("page"), ask("two", two)]);
      await win.locator("#ecash-pay-yes").waitFor({ state: "visible", timeout: 60_000 });
      expect(await win.locator("#ecash-pay-amount").textContent()).toBe("30");
    }), 240_000);

  it("the window closed during the payment: the next is put, and the page is told that the first isn't known", () =>
    run(async ({ context, mint, ask, heard, why, first, one, two }) => {
      await slowly(context);
      const win = await first();
      await win.locator("#ecash-pay-yes").click();
      await expect.poll(() => mint.paid, { timeout: 20_000 }).toEqual([one]);
      await win.close();
      const [next] = await Promise.all([context.waitForEvent("page"), ask("two", two)]);
      await next.locator("#ecash-pay-yes").waitFor({ state: "visible", timeout: 60_000 });
      expect(await heard("one")).toMatchObject({ answer: null });
      expect(await why("one")).toBe("unclear");
    }), 240_000);

  /** The first pressed, and paid at the mint; its answer still on the way until `answers`. */
  const paying = async ({ context, mint, first, one }: { context: BrowserContext; mint: MockMint; first: () => Promise<Page>; one: string }) => {
    const answers = await slowly(context);
    const win = await first();
    await win.locator("#ecash-pay-yes").click();
    await expect.poll(() => mint.paid, { timeout: 20_000 }).toEqual([one]);
    return { win, answers };
  };

  it("signing in and changing the account, pressed during a payment, bring its window forward and open nothing", () =>
    run(async (o) => {
      const { answers } = await paying(o);
      const pages = o.context.pages().length;
      await o.page.evaluate(() => { (window as any).signedIn = undefined; });
      await o.page.click("#in");
      await o.page.click("#switch");
      await o.page.waitForFunction(() => (window as any).signedIn === false && (window as any).results.switch?.answer === false, null, { timeout: 10_000 });
      expect(o.context.pages().length).toBe(pages);
      answers();
      await expect.poll(() => o.heard("one"), { timeout: 20_000 }).toMatchObject({ answer: { preimage: "00".repeat(32) } });
    }), 240_000);

  it("a client from before, signing in during a payment: its window opens beside the paying one, not over it", () =>
    run(async (o) => {
      const { win, answers } = await paying(o);
      const [beside] = await Promise.all([o.context.waitForEvent("page"), o.page.click("#old")]);
      await beside.waitForLoadState();
      await beside.waitForTimeout(1500);
      expect(await win.locator("#ecash").isVisible()).toBe(true);
      answers();
      await expect.poll(() => o.heard("one"), { timeout: 20_000 }).toMatchObject({ answer: { preimage: "00".repeat(32) } });
    }), 240_000);

  it("the page loaded anew during a payment: nothing is opened over it, it says how it ended, and the page can ask again", () =>
    run(async (o) => {
      const { win, answers } = await paying(o);
      await o.page.reload();
      await o.page.waitForFunction(() => (window as any).isReady && (window as any).client.state().signedIn, null, { timeout: 60_000 });
      const [beside] = await Promise.all([o.context.waitForEvent("page"), o.ask("two", o.two)]);
      await beside.locator("#ecash-pay-yes").waitFor({ state: "visible", timeout: 60_000 });
      expect(await beside.locator("#ecash-pay-amount").textContent()).toBe("30");
      answers();
      await win.locator("#ended").filter({ hasText: "This was paid, but the site couldn't be told. Don't pay again: your wallet shows it." }).waitFor({ timeout: 30_000 });
    }), 240_000);

  it("a window the browser blocked holds nothing up", () =>
    run(async ({ page, ask, heard, why, first, two }) => {
      await page.evaluate(() => { const w = window as any; w.realOpen = w.open; w.open = () => null; });
      await ask("blocked", two);
      await expect.poll(() => heard("blocked"), { timeout: 10_000 }).toMatchObject({ answer: null });
      expect(await why("blocked")).toBe("unclear");
      await page.evaluate(() => { const w = window as any; w.open = w.realOpen; });
      await first();
    }), 240_000);

  it("a window that is still open and no longer answers holds nothing up", () =>
    run(async ({ context, ask, why, first, two }) => {
      const win = await first();
      // Still open as the browser says, with no page of BitLogin's in it: as a crashed one is.
      await win.goto("about:blank");
      await ask("two", two);
      const shown = () => context.pages().find((p) => p.url().includes("/connect/"));
      await expect.poll(() => !!shown(), { timeout: 20_000 }).toBe(true);
      await shown()!.locator("#ecash-pay-yes").waitFor({ state: "visible", timeout: 60_000 });
      expect(await shown()!.locator("#ecash-pay-amount").textContent()).toBe("30");
      expect(await why("two")).toBeUndefined();
    }), 240_000);

  it("a window that no longer answers after the press: the next is put, and the first is told as not known", () =>
    run(async (o) => {
      const { win } = await paying(o);
      win.on("dialog", (d) => void d.accept());
      await win.goto("about:blank");
      const [next] = await Promise.all([o.context.waitForEvent("page"), o.ask("two", o.two)]);
      await next.locator("#ecash-pay-yes").waitFor({ state: "visible", timeout: 60_000 });
      expect(await next.locator("#ecash-pay-amount").textContent()).toBe("30");
      expect(await o.heard("one")).toMatchObject({ answer: null });
      expect(await o.why("one")).toBe("unclear");
    }), 240_000);

  it("a window that crashed during the payment: the site, opened again, can ask", () =>
    run(async (o) => {
      const { win } = await paying(o);
      const crashed = new Promise((done) => win.once("crash", done));
      void win.goto("chrome://crash").catch(() => undefined);
      await crashed;
      expect(win.isClosed()).toBe(false);
      // The browser may keep both in one process: then the site's own page goes with it, and is opened again.
      const again = await o.context.newPage();
      await again.goto(new URL(o.page.url()).origin);
      await again.waitForFunction(() => (window as any).isReady && (window as any).client.state().signedIn, null, { timeout: 60_000 });
      await again.evaluate((n) => { (window as any).next = n; }, { name: "two", invoice: o.two });
      const [next] = await Promise.all([o.context.waitForEvent("page"), again.click("#pay")]);
      await next.locator("#ecash-pay-yes").waitFor({ state: "visible", timeout: 60_000 });
      expect(await next.locator("#ecash-pay-amount").textContent()).toBe("30");
    }), 240_000);

  // One each: a page may ask for a payment twice a minute, and no more.
  it.each<[string, (win: Page) => Promise<void>]>([
    ["the browser's own X", (win) => win.close()],
    ["Escape", (win) => win.keyboard.press("Escape")],
    ["Close", (win) => win.locator("#close").click()]
  ])("closed by %s: the page hears not now at once", (_name, way) =>
    run(async ({ heard, why, first }) => {
      const win = await first();
      await way(win);
      // Far sooner than the whole wait for an answer.
      await expect.poll(() => heard("one"), { timeout: 5000 }).toMatchObject({ answer: null });
      expect(await why("one")).toBe("declined");
      await expect.poll(() => win.isClosed(), { timeout: 5000 }).toBe(true);
    }), 240_000);

  it("asked and closed twice within a minute: a third question opens nothing, and says why", () =>
    run(async ({ context, page, ask, heard, why, first, one, two, mint }) => {
      await (await first()).close();
      await expect.poll(() => heard("one"), { timeout: 5000 }).toMatchObject({ answer: null });
      const [again] = await Promise.all([context.waitForEvent("page"), ask("again", one)]);
      await again.locator("#ecash-pay-yes").waitFor({ state: "visible", timeout: 60_000 });
      await again.close();
      await expect.poll(() => heard("again"), { timeout: 5000 }).toMatchObject({ answer: null });
      const opened: string[] = [];
      context.on("page", (p) => opened.push(p.url()));
      await ask("third", two);
      await expect.poll(() => heard("third"), { timeout: 10_000 }).toMatchObject({ answer: null });
      expect(await why("third")).toBe("slow");
      // The words a world's kit gets with it.
      await page.evaluate((n) => { (window as any).next = n; }, { name: "third", invoice: two });
      await page.click("#kit");
      await expect.poll(() => page.evaluate(() => (window as any).heardByKit.at(-1)), { timeout: 10_000 }).toEqual({ nswp: "nswp-signer", v: 1, t: "refused", id: "kitthird", why: "slow", words: "This was asked too often just now. Nothing was paid. Try again in a minute." });
      await page.waitForTimeout(1000);
      expect(opened).toEqual([]);
      expect(mint.paid).toEqual([]);
    }), 240_000);

  it("paid: a tick and the sum, long enough to read, and the window closes by itself", () =>
    run(async ({ first, heard }) => {
      const win = await first();
      const said = await endingSaid(win);
      const closed = new Promise<number>((done) => win.once("close", () => done(Date.now())));
      await win.locator("#ecash-pay-yes").click();
      const at = await closed;
      expect(said[0]).toMatchObject({ tick: true, said: expect.stringMatching(/^Paid 21 sats(, and \d+ in fees)?\.$/u) });
      expect(at - said[0]!.at).toBeGreaterThan(1500);
      expect(await heard("one")).toMatchObject({ answer: { preimage: "00".repeat(32) } });
    }), 240_000);

  // Once Pay is pressed its window goes by another name, so that nothing is opened over a payment (window.ts). The next
  // question has a window of its own from then on, also while "Paid" still stands. After a sign-in: ownFolder.e2e.
  it("the next question, asked while a payment's end still stands, is put in a window of its own, however slowly that loads", () =>
    run(async ({ context, page, mint, ask, heard, first, one, two }) => {
      const win = await first();
      // From here on BitLogin's page takes longer to come than the end of a payment stands.
      await context.route(`${home.origin}/connect/`, async (route) => {
        await new Promise((done) => setTimeout(done, 5000));
        await route.continue();
      });
      await win.locator("#ecash-pay-yes").click();
      await win.locator("#ended-tick").waitFor({ state: "visible", timeout: 60_000 });
      await expect.poll(async () => !!(await heard("one"))?.answer, { timeout: 20_000 }).toBe(true);
      // A press in the very frame the next question is first seen: too soon to have read it.
      await context.addInitScript(() => {
        const look = () => {
          const yes = document.getElementById("ecash-pay-yes");
          if (location.pathname !== "/connect/" || !yes?.checkVisibility() || !("held" in yes.dataset)) return void requestAnimationFrame(look);
          yes.click();
          (window as any).pressedEarly = true;
        };
        requestAnimationFrame(look);
      });
      const [next] = await Promise.all([context.waitForEvent("page"), ask("two", two)]);
      await next.locator("#ecash-pay-amount", { hasText: "30" }).waitFor({ state: "visible", timeout: 60_000 });
      expect(win.isClosed(), "the first closed by itself, and took nothing with it").toBe(true);
      await next.waitForFunction(() => (window as any).pressedEarly, null, { timeout: 20_000 });
      await next.waitForTimeout(1300);
      expect(mint.paid, "pressed too soon to have been read").toEqual([one]);
      expect(await next.locator("#ecash-pay-yes").isVisible(), "it still stands").toBe(true);
      expect(await heard("two"), "nobody said no to it").toBeUndefined();
      await next.locator("#ecash-pay-yes").click();
      await expect.poll(async () => !!(await heard("two"))?.answer, { timeout: 60_000 }).toBe(true);
      expect(mint.paid, "each once").toEqual([one, two]);
      await expect.poll(() => next.isClosed(), { timeout: 20_000 }).toBe(true);
    }), 240_000);

  it("a window closed before its question was on screen: nobody said no, and the page can ask again at once", () =>
    run(async ({ context, page, mint, ask, heard, why, first, one, two }) => {
      const win = await first();
      await win.locator("#ecash-pay-yes").click();
      await expect.poll(async () => !!(await heard("one"))?.answer, { timeout: 20_000 }).toBe(true);
      // Its page is there, and what draws the question isn't yet.
      const slow = async (route: import("playwright").Route) => {
        await new Promise((done) => setTimeout(done, 5000));
        await route.continue().catch(() => undefined);
      };
      await context.route(`${home.origin}/assets/connect.js`, slow);
      const [next] = await Promise.all([context.waitForEvent("page"), ask("two", two)]);
      expect(await next.locator("#ecash-pay-yes").isVisible()).toBe(false);
      await next.close();
      // Longer than the page's signer takes to see a window closed on a question that was shown in it.
      await page.waitForTimeout(2000);
      expect(await why("two")).not.toBe("declined");
      await context.unroute(`${home.origin}/assets/connect.js`, slow);
      const again = await tipAnn(context, page, mint);
      expect(await why("two")).not.toBe("declined");
      await again.waitForTimeout(1300);
      await again.locator("#ecash-pay-yes").click();
      await expect.poll(async () => !!(await heard("tip"))?.answer, { timeout: 60_000 }).toBe(true);
      expect(mint.paid).toContain(one);
      expect(mint.paid).not.toContain(two);
    }), 240_000);

  it("a browser that won't close the window: it says how to go back, and shows no button that can't work", () =>
    run(async ({ first, heard, why }) => {
      const win = await first();
      await win.evaluate(() => { const w = window as any; w.reallyClose = window.close.bind(window); window.close = () => { w.tried = (w.tried ?? 0) + 1; }; });
      await win.locator("#ecash-pay-no").click();
      await expect.poll(() => win.locator("#ended-said").innerText(), { timeout: 10_000 }).toBe("Close this window yourself, and go back to where you were.");
      expect(await win.locator("#ecash").isVisible()).toBe(false);
      for (const id of ["#ended-close", "#ended-again", "#close"]) expect(await win.locator(id).isVisible(), id).toBe(false);
      expect(await heard("one")).toMatchObject({ answer: null });
      expect(await why("one")).toBe("declined");
    }), 240_000);

  it("not now, pressed in the page's own menu: the window closes, and the page hears its own no", () =>
    run(async ({ context, page, first, heard, why, mint }) => {
      const win = await first();
      expect(await page.evaluate(() => (window as any).client.notNow())).toBe("closed");
      await expect.poll(() => heard("one"), { timeout: 5000 }).toMatchObject({ answer: null });
      expect(await why("one")).toBe("declined");
      await expect.poll(() => win.isClosed(), { timeout: 5000 }).toBe(true);
      expect(mint.paid).toEqual([]);
      expect(await page.evaluate(() => (window as any).client.notNow())).toBe("none");
      // A sign-in's window, too: its own promise ends as when the person closes it.
      const [chooser] = await Promise.all([context.waitForEvent("page"), page.click("#switch")]);
      await chooser.waitForLoadState();
      expect(await page.evaluate(() => (window as any).client.notNow())).toBe("closed");
      // The client says so once the browser does; what drives this browser hears of it a moment later.
      await expect.poll(() => chooser.isClosed(), { timeout: 5000 }).toBe(true);
      await expect.poll(() => heard("switch"), { timeout: 5000 }).toBeTruthy();
    }), 240_000);

  it.each([0, 5, 20, 60, 150])("not now from the page %i ms after Pay is pressed: paid and told once, or neither, whichever came first", (wait) =>
    run(async ({ page, first, heard, why, mint }) => {
      const win = await first();
      const pressed = win.locator("#ecash-pay-yes").click({ timeout: 5000 }).catch(() => undefined);
      await page.waitForTimeout(wait);
      const how = await page.evaluate(() => (window as any).client.notNow());
      await pressed;
      await expect.poll(() => heard("one"), { timeout: 30_000, message: how }).toBeTruthy();
      const { answer } = await heard("one");
      // Their no, or where a slow window said nothing in time, not known: and nothing was paid.
      if (!answer) expect(["declined", "unclear"]).toContain(await why("one"));
      if (how === "paying") expect(answer).toBeTruthy();
      await expect.poll(() => win.isClosed(), { timeout: 15_000 }).toBe(true);
      expect(mint.paid.length).toBe(answer ? 1 : 0);
    }), 240_000);

  it("not now from the page while the payment is on its way: it stays, and the page hears that it was paid", () =>
    run(async (o) => {
      const { win, answers } = await paying(o);
      expect(await o.page.evaluate(() => (window as any).client.notNow())).toBe("paying");
      expect(win.isClosed()).toBe(false);
      expect(await o.heard("one")).toBeUndefined();
      answers();
      await expect.poll(() => o.heard("one"), { timeout: 20_000 }).toMatchObject({ answer: { preimage: "00".repeat(32) } });
    }), 240_000);

  it("while a payment is on its way, Escape does nothing and the page isn't told not now", () =>
    run(async (o) => {
      const { win, answers } = await paying(o);
      await win.keyboard.press("Escape");
      await win.waitForTimeout(1500);
      expect(win.isClosed()).toBe(false);
      expect(await o.heard("one")).toBeUndefined();
      answers();
      await expect.poll(() => o.heard("one"), { timeout: 20_000 }).toMatchObject({ answer: { preimage: "00".repeat(32) } });
    }), 240_000);

  it("their own no is told as declined", () =>
    run(async ({ heard, why, first }) => {
      const win = await first();
      await win.locator("#ecash-pay-no").click();
      await expect.poll(() => heard("one"), { timeout: 10_000 }).toMatchObject({ answer: null });
      expect(await why("one")).toBe("declined");
    }), 240_000);

  it("signed out of the site during the payment: the site hears that it isn't known, and the window how it ended", () =>
    run(async (o) => {
      const { win, answers } = await paying(o);
      await o.page.evaluate(() => (window as any).client.signOut());
      await expect.poll(() => o.heard("one"), { timeout: 10_000 }).toMatchObject({ answer: null });
      expect(await o.why("one")).toBe("unclear");
      answers();
      await win.locator("#ended").filter({ hasText: "This was paid, but the site couldn't be told. Don't pay again: your wallet shows it." }).waitFor({ timeout: 30_000 });
    }), 240_000);

  it("asked as a world's kit asks, one from before this too: the second is refused with its reason, and the first goes on", () =>
    run(async ({ context, page, mint, one, two }) => {
      const answers = await slowly(context);
      const ask = async (name: string, invoice: string) => {
        await page.evaluate((n) => { (window as any).next = n; }, { name, invoice });
        await page.click("#kit");
      };
      const last = (id: string) => page.evaluate((i) => (window as any).heardByKit.filter((d: any) => d.id === i).at(-1), id);
      const [win] = await Promise.all([context.waitForEvent("page"), ask("1", one)]);
      await win.locator("#ecash-pay-yes").waitFor({ state: "visible", timeout: 60_000 });
      await win.waitForTimeout(1300);
      await win.locator("#ecash-pay-yes").click();
      await expect.poll(() => mint.paid, { timeout: 20_000 }).toEqual([one]);
      await ask("2", two);
      await expect.poll(() => last("kit2"), { timeout: 10_000 }).toEqual({ nswp: "nswp-signer", v: 1, t: "refused", id: "kit2", why: "open", words: "Finish what's open in BitLogin first." });
      answers();
      await expect.poll(() => last("kit1"), { timeout: 20_000 }).toMatchObject({ t: "paid", id: "kit1" });
    }), 240_000);

  it("a tip holds up the next question as a payment does", () =>
    run(async ({ context, page, mint, ask, heard, why, two }) => {
      const win = await tipAnn(context, page, mint);
      await win.waitForTimeout(1300);
      await ask("two", two);
      await expect.poll(() => heard("two"), { timeout: 10_000 }).toMatchObject({ answer: null });
      expect(await why("two")).toBe("open");
      await win.locator("#ecash-pay-yes").click();
      await expect.poll(() => heard("tip"), { timeout: 30_000 }).toMatchObject({ answer: {} });
      expect((await heard("tip")).answer).not.toBeNull();
    }), 240_000);

  it("a purchase holds up the next question as a payment does, and both its parts are paid once", () =>
    run(async ({ context, page, mint, ask, heard, why, two }) => {
      const shop = await startMockUnlock({ invoice: (sats) => mint.invoice(sats), paid: (invoice) => mint.paid.includes(invoice) });
      service = shop.named;
      try {
        const lamp = shop.listing({ d: "a-lamp", priceSats: 50, title: "A lamp" });
        for (const relay of relays) await publishTo(relay.url, lamp.event as unknown as Event);
        // The site's frame is told of the stand-in service as it loads.
        await page.reload();
        await page.waitForFunction(() => (window as any).isReady && (window as any).client.state().signedIn, null, { timeout: 60_000 });
        const answers = await slowly(context);
        await page.evaluate((buy) => { (window as any).next = { buy }; }, lamp.coordinate);
        const [win] = await Promise.all([context.waitForEvent("page"), page.click("#buy")]);
        await askedToPay(win).waitFor({ state: "visible", timeout: 60_000 });
        await win.waitForTimeout(1300);
        const wake = await sleeper(page);
        await win.locator("#shop-yes").click();
        // Pay is pressed and the site is being asked: "Don't pay" can't be a second answer beside it.
        await win.locator("#shop-short", { hasText: "Asking the site whether it still waits." }).waitFor({ state: "visible", timeout: 30_000 });
        expect(await win.locator("#shop-no").isDisabled()).toBe(true);
        await win.evaluate(() => document.querySelector<HTMLButtonElement>("#shop-no")!.click());
        // "Just now": of a purchase begun before, a part may be paid already (2026-12-23).
        await win.locator("#shop-short", { hasText: "We couldn't reach the site, so nothing was paid just now." }).waitFor({ state: "visible", timeout: 30_000 });
        expect(mint.paid).toEqual([]);
        expect(await win.locator("#shop-no").isDisabled()).toBe(false);
        await wake();
        await win.locator("#shop-yes").click();
        await expect.poll(() => mint.paid.length, { timeout: 20_000 }).toBeGreaterThan(0);
        await ask("two", two);
        await expect.poll(() => heard("two"), { timeout: 10_000 }).toMatchObject({ answer: null });
        expect(await why("two")).toBe("open");
        answers();
        await expect.poll(() => page.evaluate(() => (window as any).kinds.includes("bought")), { timeout: 60_000 }).toBe(true);
        // The page's own client believes only the services it knows, and this one is a stand-in: paid, and never "no".
        await expect.poll(() => heard("buy"), { timeout: 10_000 }).toMatchObject({ answer: { status: "paid-unconfirmed" } });
        const orders = [...shop.orders.values()];
        expect(orders).toHaveLength(1);
        expect([...mint.paid].sort()).toEqual(orders[0]!.legs.map((leg) => leg.paymentRequest).sort());
      } finally {
        service = "";
        await shop.close();
      }
    }), 240_000);

  it("the site's page asleep at the press: nothing is paid, it says so, and the same button pays once it is awake", () =>
    run(async ({ page, mint, heard, first, one }) => {
      const win = await first();
      const wake = await sleeper(page);
      await win.locator("#ecash-pay-yes").click();
      await win.locator("#ecash-error", { hasText: "We couldn't reach the site, so nothing was paid." }).waitFor({ timeout: 30_000 });
      expect(mint.requests.filter((r) => /melt\/bolt11/u.test(r))).toEqual([]);
      expect(await heard("one")).toBeUndefined();
      await wake();
      await win.locator("#ecash-pay-yes").click();
      await expect.poll(() => heard("one"), { timeout: 20_000 }).toMatchObject({ answer: { preimage: "00".repeat(32) } });
      expect(mint.paid).toEqual([one]);
    }), 240_000);

  it("a site that answers late, but within the wait: it is paid at the one press", () =>
    run(async ({ page, mint, heard, first, one }) => {
      const win = await first();
      const wake = await sleeper(page);
      await win.locator("#ecash-pay-yes").click();
      await win.waitForTimeout(8000);
      expect(mint.paid).toEqual([]);
      await wake();
      await expect.poll(() => heard("one"), { timeout: 20_000 }).toMatchObject({ answer: { preimage: "00".repeat(32) } });
      expect(mint.paid).toEqual([one]);
    }), 240_000);

  it("pressed after the page stopped waiting: nothing is paid", () =>
    run(async ({ context, mint, heard, first }) => {
      const win = await first();
      await context.clock.fastForward(5 * 60_000 + 1000);
      await expect.poll(() => heard("one"), { timeout: 20_000 }).toMatchObject({ answer: null });
      await win.locator("#ecash-pay-yes").click();
      await win.locator("#ecash-error", { hasText: "The site isn't waiting for this any more, so nothing was paid." }).waitFor({ timeout: 20_000 });
      expect(mint.requests.filter((r) => /melt\/bolt11/u.test(r))).toEqual([]);
    }, true), 240_000);
});
