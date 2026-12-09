/**
 * The panel where its browser keeps nothing (2026-12-09, D3 of docs/panel-on-phones-and-headsets.md). A browser set to
 * block third-party cookies or site data, or some private windows, give a framed page no storage at all: the panel
 * would let someone sign in and forget them at once. It says so instead, on one plain screen, and one press opens
 * BitLogin's own window in its place; only then is the client told, so it never closes the panel before the press.
 *
 * Runs where Playwright's Chromium is installed.
 */
import { createServer, type Server } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MockRelay } from "../../../core/src/test-support/mockRelay.js";
import { liveHeaders } from "./liveHeaders.js";

const DIST = process.env.BITLOGIN_PANEL_DIST ?? fileURLToPath(new URL("../../../demo/dist/", import.meta.url));
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json" };

let playwright: typeof import("playwright") | null = null;
try {
  playwright = await import("playwright");
  if (!existsSync(playwright.chromium.executablePath())) playwright = null;
} catch {
  playwright = null;
}
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));


describe.skipIf(!playwright)("the panel where its browser keeps nothing", () => {
  let relaySet: MockRelay[];
  let signIn: { server: Server; origin: string };
  let client: { server: Server; origin: string };
  let world: { server: Server; origin: string };

  beforeAll(async () => {
    // Three, as an account is saved only once enough relays have it.
    relaySet = await Promise.all([MockRelay.start(), MockRelay.start(), MockRelay.start()]);
    const relays = relaySet.map((r) => r.url).join(",");
    signIn = await new Promise((done) => {
      const server = createServer(async (req, res) => {
        const url = new URL(req.url ?? "/", "http://x");
        const relative = url.pathname.endsWith("/") ? `${url.pathname}index.html` : url.pathname;
        const file = join(DIST, normalize(relative).replace(/^(\.\.[/\\])+/u, ""));
        if (!existsSync(file)) return void res.writeHead(404).end();
        let body: Buffer | string = await readFile(file);
        if (["/connect/index.html", "/connect/panel/index.html", "/signer/index.html"].includes(relative)) body = body.toString("utf8").replace('<html lang="en">', `<html lang="en" data-vault-relays="${relays}" data-discovery-relays="${relays}">`);
        res.writeHead(200, { ...liveHeaders(url.pathname), "content-type": MIME[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" }).end(body);
      });
      server.listen(0, "127.0.0.1", () => done({ server, origin: `http://localhost:${(server.address() as { port: number }).port}` }));
    });
    world = await new Promise((done) => {
      const server = createServer((_req, res) => {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
        res.end(`<!doctype html><meta charset="utf-8"><title>a world</title><iframe id="signer" src="${signIn.origin}/signer/" style="width:1px;height:1px;border:0"></iframe>`);
      });
      server.listen(0, "127.0.0.1", () => done({ server, origin: `http://127.0.0.1:${(server.address() as { port: number }).port}` }));
    });
    // A client as BitPortal's shell is on this screen: the panel at its width and height, with its `allow`.
    client = await new Promise((done) => {
      const server = createServer((_req, res) => {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
        res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>a shell</title>
<style>html,body{margin:0}#slot{position:fixed;left:10px;bottom:10px}</style><div id="slot"></div>
<iframe id="world" src="${world.origin}/" style="width:300px;height:200px;border:0"></iframe>
<script type="module">
  const SIGNIN = "${signIn.origin}";
  window.said = [];
  addEventListener("message", (e) => { if (e.origin === SIGNIN && e.data && e.data.bitlogin === "bitlogin-panel") window.said.push({ t: e.data.t, at: Date.now() }); });
  window.say = (m) => document.getElementById("panel").contentWindow.postMessage({ bitlogin: "bitlogin-panel", v: 1, ...m }, SIGNIN);
  window.open = (mode, world, w, h) => {
    window.said = [];
    const panel = document.createElement("iframe");
    panel.id = "panel";
    panel.allow = "publickey-credentials-get " + SIGNIN + "; publickey-credentials-create " + SIGNIN;
    panel.referrerPolicy = "no-referrer";
    panel.src = SIGNIN + "/connect/panel/";
    panel.style.cssText = "width:" + w + "px;height:" + h + "px;border:0";
    document.getElementById("slot").replaceChildren(panel);
    const again = setInterval(() => {
      if (window.said.some((m) => m.t === "ready")) return clearInterval(again);
      window.say({ t: "hello", mode, ...(world ? { world } : {}) });
    }, 50);
  };
</script>`);
      });
      server.listen(0, "127.0.0.1", () => done({ server, origin: `http://127.0.0.1:${(server.address() as { port: number }).port}` }));
    });
  }, 60_000);

  afterAll(async () => {
    signIn?.server.close();
    client?.server.close();
    world?.server.close();
    await Promise.all((relaySet ?? []).map((r) => r.close()));
  });

  const blocked = async (context: import("playwright").BrowserContext) =>
    context.addInitScript(() => {
      if (!location.pathname.startsWith("/connect/panel/")) return;
      const no = () => {
        throw new DOMException("The operation is insecure.", "SecurityError");
      };
      Object.defineProperty(window, "localStorage", { get: no });
      indexedDB.open = no as never;
      // A browser that offers BitLogin's frame no storage of its own to ask for (Safari, Firefox): one press opens the
      // window. Where it is offered, it is asked first (storageAccess.e2e.test.ts).
      Object.defineProperty(Document.prototype, "requestStorageAccess", { value: undefined, configurable: true });
    });
  const opening = async (mode: string, worldAsked: boolean, block: boolean) => {
    const browser = await playwright!.chromium.launch();
    const context = await browser.newContext();
    if (block) await blocked(context);
    const page = await context.newPage();
    await page.goto(`${client.origin}/`);
    await page.frameLocator("#world").frameLocator("#signer").locator("body").waitFor({ state: "attached", timeout: 30_000 });
    await page.evaluate(([m, w]) => (window as any).open(m, w || undefined, 420, 640), [mode, worldAsked ? world.origin : ""] as const);
    await page.waitForFunction(() => (window as any).said.some((m: { t: string }) => m.t === "ready"), undefined, { timeout: 30_000 });
    return { browser, context, page, panel: page.frameLocator("#panel") };
  };
  const heard = (page: import("playwright").Page) => page.evaluate(() => (window as any).said.map((m: { t: string }) => m.t) as string[]);

  it("shows one plain screen where nothing can be kept, and says nothing to the client before the press", async () => {
    const { browser, page, panel } = await opening("account", false, true);
    try {
      await panel.locator("#no-storage").waitFor({ state: "visible", timeout: 10_000 });
      for (const id of ["#account", "#signin", "#ask", "#unlock"]) expect(await panel.locator(id).isVisible(), id).toBe(false);
      expect(await panel.locator("#no-storage").innerText()).toContain("signed out at once");
      await sleep(1500);
      expect(await heard(page)).not.toContain("no-storage");
    } finally {
      await browser.close();
    }
  }, 120_000);

  it("opens the person's own account page in BitLogin's window at the press, then tells the client", async () => {
    const { browser, context, page, panel } = await opening("account", false, true);
    try {
      await panel.locator("#no-storage-open").waitFor({ state: "visible", timeout: 10_000 });
      await sleep(1000);
      const popup = context.waitForEvent("page");
      await panel.locator("#no-storage-open").click();
      const win = await popup;
      await win.waitForLoadState("domcontentloaded");
      expect(new URL(win.url()).pathname).toBe("/connect/");
      // Opened by nobody: it is the person's own page at BitLogin's own address, where its storage is its own.
      expect(await win.evaluate(() => window.opener)).toBeNull();
      await win.locator('#account-slot bitlogin-auth [data-action="goto-create"]').waitFor({ timeout: 60_000 });
      await expect.poll(() => heard(page), { timeout: 5000 }).toContain("no-storage");
      const said = await page.evaluate(() => (window as any).said.find((m: { t: string }) => m.t === "no-storage"));
      expect(said.t).toBe("no-storage");
    } finally {
      await browser.close();
    }
  }, 120_000);

  it("for a world's question, opens a window that finds that world's signer beside the panel", async () => {
    const { browser, context, page, panel } = await opening("ask", true, true);
    try {
      await panel.locator("#no-storage-open").waitFor({ state: "visible", timeout: 10_000 });
      await sleep(1000);
      const popup = context.waitForEvent("page");
      await panel.locator("#no-storage-open").click();
      const win = await popup;
      await win.waitForLoadState("domcontentloaded");
      expect(new URL(win.url()).hash).toBe(`#panel=${encodeURIComponent(world.origin)}`);
      // Nobody is signed in at BitLogin's own address: the window found the world, and asks them to sign in first.
      await win.locator('#widget-slot bitlogin-auth [data-action="goto-create"]').waitFor({ timeout: 60_000 });
      expect(await win.locator("#status").innerText()).not.toContain("wasn't found");
      await expect.poll(() => heard(page), { timeout: 5000 }).toContain("no-storage");
    } finally {
      await browser.close();
    }
  }, 120_000);

  it("the window answers only the world named in its address: another world's signer in the page can't answer", async () => {
    // The panel is shown for a world that isn't in the page; the page holds another world, with its own signer.
    const elsewhere = "https://elsewhere.example";
    const browser = await playwright!.chromium.launch();
    try {
      const context = await browser.newContext();
      await blocked(context);
      const page = await context.newPage();
      await page.goto(`${client.origin}/`);
      await page.frameLocator("#world").frameLocator("#signer").locator("body").waitFor({ state: "attached", timeout: 30_000 });
      await page.evaluate((w) => (window as any).open("ask", w, 420, 640), elsewhere);
      await page.waitForFunction(() => (window as any).said.some((m: { t: string }) => m.t === "ready"), undefined, { timeout: 30_000 });
      const panel = page.frameLocator("#panel");
      await panel.locator("#no-storage-open").waitFor({ state: "visible", timeout: 10_000 });
      await sleep(1000);
      const popup = context.waitForEvent("page");
      await panel.locator("#no-storage-open").click();
      const win = await popup;
      await win.waitForLoadState("domcontentloaded");
      expect(new URL(win.url()).hash).toBe(`#panel=${encodeURIComponent(elsewhere)}`);
      // The world in the page answers the window's hello (it is BitLogin's own signer), and is turned away: the window
      // finds nothing to allow, and shows no sign-in for it.
      await expect.poll(() => win.locator("#status").innerText(), { timeout: 30_000 }).toContain("wasn't found");
      expect(await win.locator('#widget-slot bitlogin-auth [data-action="goto-create"]').isVisible().catch(() => false)).toBe(false);
    } finally {
      await browser.close();
    }
  }, 120_000);

  it("a press too soon after the screen shows opens nothing", async () => {
    const { browser, context, page, panel } = await opening("account", false, true);
    try {
      await page.evaluate(() => (window as any).say({ t: "hide" }));
      await sleep(300);
      await page.evaluate(() => (window as any).say({ t: "show", mode: "account" }));
      await panel.locator("#no-storage-open").waitFor({ state: "visible", timeout: 10_000 });
      await panel.locator("#no-storage-open").click();
      await sleep(1500);
      expect(context.pages().length).toBe(1);
      expect(await heard(page)).not.toContain("no-storage");
    } finally {
      await browser.close();
    }
  }, 120_000);

  it("where the browser keeps things, the panel is as it was", async () => {
    const { browser, panel } = await opening("account", false, false);
    try {
      await panel.locator('#account-slot bitlogin-auth [data-action="goto-create"]').waitFor({ timeout: 60_000 });
      expect(await panel.locator("#no-storage").isVisible()).toBe(false);
    } finally {
      await browser.close();
    }
  }, 120_000);
});
