/**
 * Sats that wait on a payment whose end isn't known, on the wallet's own screens (docs/ecash.md EC4): under the balance,
 * where the rest isn't enough, and where the mint refuses a payment for them. Runs where Playwright's Chromium is
 * installed.
 *
 * Everything is on this machine: BitLogin's built pages, a page that frames the panel, stand-in relays and a pretend
 * mint. A throwaway account and pretend sats only. Nothing here asks a real mint.
 */
import { createServer, type Server } from "node:http";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MockRelay } from "../../../core/src/test-support/mockRelay.js";
import { startMockMint, type MockMint } from "../ecash/mockMint.js";

/** Where the pictures are written, where asked: BITLOGIN_SHOTS=/some/dir. */
const SHOTS = process.env.BITLOGIN_SHOTS ?? "";
const DIST = process.env.BITLOGIN_WALLET_DIST ?? fileURLToPath(new URL("../../../demo/dist/", import.meta.url));
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json" };

let playwright: typeof import("playwright") | null = null;
try {
  playwright = await import("playwright");
  if (!existsSync(playwright.chromium.executablePath())) playwright = null;
} catch {
  playwright = null;
}
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

function serveDist(relays: string): Promise<{ server: Server; origin: string }> {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    const relative = url.pathname.endsWith("/") ? `${url.pathname}index.html` : url.pathname;
    const file = join(DIST, normalize(relative).replace(/^(\.\.[/\\])+/u, ""));
    if (!existsSync(file)) return void res.writeHead(404).end();
    let body: Buffer | string = await readFile(file);
    if (["/connect/index.html", "/connect/panel/index.html", "/signer/index.html"].includes(relative)) body = body.toString("utf8").replace('<html lang="en">', `<html lang="en" data-vault-relays="${relays}" data-discovery-relays="${relays}">`);
    res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" }).end(body);
  });
  return new Promise((done) => server.listen(0, "127.0.0.1", () => done({ server, origin: `http://localhost:${(server.address() as { port: number }).port}` })));
}

function serveShell(signIn: string): Promise<{ server: Server; origin: string }> {
  const server = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    res.end(`<!doctype html><meta charset="utf-8"><title>a shell</title>
<button id="open" style="position:absolute;left:0;top:0;width:120px;height:40px">Open</button>
<div id="slot"></div>
<script type="module">
  const SIGNIN = "${signIn}";
  window.said = [];
  addEventListener("message", (e) => { if (e.origin === SIGNIN && e.data && e.data.bitlogin === "bitlogin-panel") window.said.push({ ...e.data, at: Date.now() }); });
  window.nextMode = "account";
  document.getElementById("open").addEventListener("click", () => {
    window.said = [];
    const panel = document.createElement("iframe");
    panel.id = "panel";
    panel.src = SIGNIN + "/connect/panel/";
    panel.style.cssText = "width:780px;height:900px;border:0";
    document.getElementById("slot").replaceChildren(panel);
    const again = setInterval(() => {
      if (window.said.some((m) => m.t === "ready")) return clearInterval(again);
      panel.contentWindow?.postMessage({ bitlogin: "bitlogin-panel", v: 1, t: "hello", mode: window.nextMode }, SIGNIN);
    }, 50);
  });
</script>`);
  });
  return new Promise((done) => server.listen(0, "127.0.0.1", () => done({ server, origin: `http://127.0.0.1:${(server.address() as { port: number }).port}` })));
}

describe.skipIf(!playwright)("sats waiting on an earlier payment, on the wallet's screens", () => {
  let relays: MockRelay[] = [];
  let signIn: { server: Server; origin: string };
  let shell: { server: Server; origin: string };
  let mint: MockMint;

  beforeAll(async () => {
    relays = await Promise.all([MockRelay.start(), MockRelay.start(), MockRelay.start()]);
    signIn = await serveDist(relays.map((r) => r.url).join(","));
    shell = await serveShell(signIn.origin);
    mint = await startMockMint({ proofsFirst: true });
  }, 60_000);
  afterAll(async () => {
    signIn?.server.close();
    shell?.server.close();
    await mint?.close();
    await Promise.all(relays.map((r) => r.close()));
  });

  it(
    "says how many wait at home and where a payment is short, and that nothing was paid only where the mint says so",
    async () => {
      const browser = await playwright!.chromium.launch();
      const errors: string[] = [];
      const context = await browser.newContext({ serviceWorkers: "block" });
      const page = await context.newPage();
      try {
        page.on("pageerror", (e) => errors.push(String(e).slice(0, 300)));
        await page.goto(`${shell.origin}/`);
        const frame = () => page.frameLocator("#panel");
        /** The panel drops a press in its first 0.9 s after it is shown (§SW19.8): a press waits past that. */
        const pressable = async () => {
          await page.waitForFunction(() => (window as any).said.some((m: { t: string }) => m.t === "ready"), undefined, { timeout: 120_000 });
          const last = (await page.evaluate(() => Math.max(0, ...(window as any).said.filter((m: { t: string }) => m.t === "ready" || m.t === "size").map((m: { at: number }) => m.at)))) as number;
          const wait = last + 1100 - Date.now();
          if (wait > 0) await sleep(wait);
        };
        const open = async (mode: string) => {
          await page.evaluate((m) => ((window as any).nextMode = m), mode);
          await page.evaluate(() => document.getElementById("open")!.click());
          if (mode !== "wallet") return;
          // Where the panel opens on the account page, the wallet is its own door there, as a person would press it.
          const first = frame().locator('[data-ecash="setup"], [data-ecash="home"], #open-ecash').filter({ visible: true }).first();
          await first.waitFor({ timeout: 60_000 });
          if ((await first.getAttribute("id")) === "open-ecash") {
            await pressable();
            await first.click();
          }
        };
        const screen = (name: string) => frame().locator(`[data-ecash="${name}"]`).waitFor({ state: "visible", timeout: 60_000 });
        const picture = async (name: string) => {
          if (!SHOTS) return;
          for (const [size, width] of [["phone", 375], ["desktop", 780]] as const) {
            await page.locator("#panel").evaluate((e, w) => ((e as HTMLElement).style.width = `${w}px`), width);
            await sleep(300);
            await page.locator("#panel").screenshot({ path: join(SHOTS, `wallet-${name}-${size}.png`) });
          }
        };
        /** The warning stands between the amount and this button, in the same column, at both widths. */
        const warnedAbove = async (button: string) => {
          for (const width of [375, 780]) {
            await page.locator("#panel").evaluate((e, w) => ((e as HTMLElement).style.width = `${w}px`), width);
            await sleep(300);
            const [amount, warning, press] = await Promise.all(["#ecash-pay-amount", "#ecash-error", button].map(async (id) => (await frame().locator(id).boundingBox())!));
            expect(warning!.y, `${width}: under the amount`).toBeGreaterThan(amount!.y + amount!.height);
            expect(warning!.y + warning!.height, `${width}: above the button`).toBeLessThanOrEqual(press!.y);
            expect(Math.abs(warning!.x - amount!.x), `${width}: in its column`).toBeLessThan(30);
          }
        };
        /** The screen that asks, for a new invoice of this many sats. */
        const ask = async (sats: number) => {
          const invoice = mint.invoice(sats);
          await pressable();
          await frame().locator("#ecash-go-pay").click();
          await frame().locator("#ecash-pay-invoice").fill(invoice);
          await pressable();
          await frame().locator('#ecash-pay-form button[type="submit"]').click();
          await screen("confirm");
          return invoice;
        };

        // ---- A throwaway account, made in the panel.
        await open("account");
        const widget = frame().locator("#account-slot bitlogin-auth");
        await widget.locator('[data-action="goto-create"]').waitFor({ timeout: 60_000 });
        await pressable();
        await widget.locator('[data-action="goto-create"]').click();
        await widget.locator('form[data-form="create-name"] input[name="loginName"]').fill(`wait-${Date.now().toString(36)}`);
        await widget.locator('form[data-form="create-name"] button[type="submit"]').click();
        await widget.locator("#saved-check").check({ timeout: 120_000 });
        await widget.locator('form[data-form="create-credential"] button[type="submit"]').click();
        await widget
          .locator(".phrase-word")
          .first()
          .waitFor({ timeout: 120_000 })
          .catch(async (err) => {
            // What the account page showed instead: the widget draws in a shadow root.
            const said = (await frame().locator("#account-slot bitlogin-auth").evaluate((e) => (e as HTMLElement).shadowRoot?.textContent ?? e.textContent ?? "").catch(() => "")) as string;
            throw new Error(`No recovery phrase came. The account page said: ${said.replace(/\s+/gu, " ").slice(0, 600)} | ${(err as Error).message.slice(0, 80)}`);
          });
        const words = (await widget.locator(".phrase-word").allTextContents()).map((c) => c.replace(/^\s*\d+\.\s*/u, "").trim());
        await widget.locator('[data-action="goto-verify-phrase"]').click();
        const inputs = widget.locator('form[data-form="verify-phrase"] input');
        for (let i = 0; i < (await inputs.count()); i++) await inputs.nth(i).fill(words[Number((await inputs.nth(i).getAttribute("name"))!.replace("confirm-", ""))]!);
        await widget.locator('form[data-form="verify-phrase"] button[type="submit"]').click();
        await widget.locator(".pubkey").waitFor({ timeout: 120_000 });

        // ---- A wallet with 20 sats, and a payment whose answer never comes: it takes 12 of them.
        await open("wallet");
        await screen("setup");
        await frame().locator("#ecash-mint").fill(mint.url);
        await pressable();
        await frame().locator('#ecash-mint-form button[type="submit"]').click();
        await screen("home");
        await frame().locator("#ecash-go-fund").click();
        await frame().locator("#ecash-fund-amount").fill("20");
        await frame().locator('#ecash-fund-form button[type="submit"]').click();
        await frame().locator("#ecash-qr svg").waitFor({ timeout: 30_000 });
        mint.payAllFunding();
        const total = () => frame().locator("#ecash-total").textContent();
        await expect.poll(async () => (await total())?.trim(), { timeout: 60_000 }).toBe("20");
        const waiting = frame().locator("#ecash-waiting");
        expect(await waiting.isVisible()).toBe(false);
        await ask(10);
        mint.nextMelt = "cut";
        await pressable();
        await frame().locator("#ecash-pay-yes").click();
        // It stays on the screen that asked, which says so and has nothing left to press but Close.
        await expect.poll(() => frame().locator("#ecash-confirm-title").textContent(), { timeout: 60_000 }).toBe("This may have been paid");
        expect(await frame().locator("#ecash-error").textContent()).toBe("Your mint didn't say whether it was paid. Check your wallet in a few minutes before you pay again.");
        expect(await frame().locator("#ecash-pay-yes").isVisible()).toBe(false);
        expect(await frame().locator("#ecash-pay-have").textContent()).toBe("20 sats, 12 waiting");
        await warnedAbove("#ecash-pay-no");
        await picture("unclear");
        // Close goes back to the wallet, which says so under the balance. Nothing was paid a second time.
        expect(await frame().locator("#ecash-pay-no").textContent()).toBe("Close");
        await frame().locator("#ecash-pay-no").click();
        await screen("home");
        await waiting.waitFor({ state: "visible", timeout: 60_000 });
        expect(mint.onItsWay()).toBe(1);
        expect(mint.paid).toEqual([]);

        // ---- Opened again: still said.
        await open("wallet");
        await screen("home");
        await waiting.waitFor({ state: "visible", timeout: 60_000 });
        expect(await waiting.textContent()).toBe("12 sats of these wait on an earlier payment. They come free, or count as spent, once the mint knows how it ended.");
        expect((await total())?.trim()).toBe("20");
        await picture("waiting-home");

        // ---- The rest isn't enough: said with the number, and there is nothing to press Pay on.
        await ask(10);
        await frame().locator("#ecash-short").waitFor({ state: "visible", timeout: 10_000 });
        expect(await frame().locator("#ecash-short").textContent()).toBe("This needs up to 12 sats. You hold 20 at that mint, but 12 of them wait on an earlier payment. They come free, or count as spent, once the mint knows how it ended.");
        expect(await frame().locator("#ecash-pay-yes").isVisible()).toBe(false);
        await picture("waiting-short");

        // ---- Opened where the mint doesn't say what it holds: the payment is sent, and refused for them.
        const states = `${mint.url}/v1/checkstate`;
        await context.route(states, (route) => route.abort());
        await open("wallet");
        await screen("home");
        const refused = await ask(10);
        await pressable();
        await frame().locator("#ecash-pay-yes").click();
        const said = frame().locator("#ecash-error");
        await said.waitFor({ state: "visible", timeout: 30_000 });
        expect(await said.textContent()).toBe("The mint didn't take this payment, so nothing was paid. Some of your sats there are waiting on an earlier payment. Try again in a few minutes.");
        await warnedAbove("#ecash-pay-yes");
        expect(await frame().locator("#ecash-pay-yes").isEnabled()).toBe(true);
        expect(mint.paid).not.toContain(refused);
        await picture("waiting-refused");
        await context.unroute(states);

        // ---- Left open while the mint comes to know: looked at again, it asks once, and says what became of it.
        await open("wallet");
        await screen("home");
        await waiting.waitFor({ state: "visible", timeout: 60_000 });
        // Its own checks behind the opening are over before the mint is counted.
        await sleep(3000);
        mint.settlePending();
        const asks = () => mint.requests.filter((r) => r === "POST /v1/checkstate").length;
        const before = asks();
        await sleep(3000);
        expect(asks(), "nothing is asked on a timer").toBe(before);
        expect((await total())?.trim()).toBe("20");
        await frame().locator("body").evaluate(() => void document.dispatchEvent(new Event("visibilitychange")));
        await expect.poll(async () => (await total())?.trim(), { timeout: 60_000 }).toBe("8");
        await expect.poll(() => waiting.isVisible(), { timeout: 10_000 }).toBe(false);
        const settled = frame().locator("#ecash-arrived");
        await expect.poll(() => settled.textContent(), { timeout: 10_000 }).toBe("An earlier payment went through: 12 sats.");
        expect(await settled.isVisible()).toBe(true);
        // What is kept is said on a line of its own.
        expect(await frame().locator("#ecash-note").textContent()).toBe("Kept with your account, sealed so only you can read it.");
        await picture("settled");
        // Said until the person moves on, and once.
        await pressable();
        await frame().locator("#ecash-go-pay").click();
        await frame().locator("#ecash-back").click();
        await screen("home");
        await frame().locator("body").evaluate(() => void document.dispatchEvent(new Event("visibilitychange")));
        await sleep(1500);
        expect(await settled.isVisible()).toBe(false);
        expect(await settled.textContent()).toBe("");
        await open("wallet");
        await screen("home");
        await sleep(3000);
        expect((await total())?.trim()).toBe("8");
        expect(await settled.isVisible()).toBe(false);
        expect(await settled.textContent()).toBe("");
        expect(errors).toEqual([]);
      } catch (err) {
        // What the panel showed when it went wrong, beside the reason.
        const shown = await page.frameLocator("#panel").locator("body").innerText({ timeout: 5000 }).catch(() => "nothing that could be read");
        if (SHOTS) await page.screenshot({ path: join(SHOTS, "wallet-failed.png") }).catch(() => undefined);
        const e = err as Error;
        e.message += ` | The panel showed: ${shown.replace(/\s+/gu, " ").slice(0, 800)} | Page errors: ${errors.join("; ") || "none"}`;
        throw e;
      } finally {
        await browser.close();
      }
    },
    420_000
  );
});
