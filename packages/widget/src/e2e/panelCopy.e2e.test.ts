/**
 * "Copy invoice" and "Copy link" in the panel, framed as BitPortal frames it (2026-12-24): a browser lets a frame of
 * another site write to the clipboard only where the page around it gives `clipboard-write` to the frame's address.
 * - With it, a press copies: the button says so, and what is pasted in the page around it is the invoice, or the link.
 * - Without it, as before, a press copies nothing, and the person is told how to take it by hand.
 *
 * BitLogin's built pages with the live site's headers, a throwaway account, and a stand-in mint, relays and file server
 * on this machine. The page's clipboard is read by pasting, so no permission is granted that a visitor wouldn't have.
 */
import { createServer, type Server } from "node:http";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { registerAccount } from "../../../core/src/account/create.js";
import { MockRelay } from "../../../core/src/test-support/mockRelay.js";
import { startMockBlossom, type MockBlossom } from "../drive/mockBlossom.js";
import { startMockMint, type MockMint } from "../ecash/mockMint.js";
import { liveHeaders } from "./liveHeaders.js";

const DIST = fileURLToPath(new URL("../../../demo/dist/", import.meta.url));
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".wasm": "application/wasm" };

let playwright: typeof import("playwright") | null = null;
try {
  playwright = await import("playwright");
  if (!existsSync(playwright.chromium.executablePath())) playwright = null;
} catch {
  playwright = null;
}

const originOf = (server: Server, host: string) => `http://${host}:${(server.address() as { port: number }).port}`;

describe.skipIf(!playwright)("copying in the panel, framed as BitPortal frames it", () => {
  const relays: MockRelay[] = [];
  const servers: Server[] = [];
  let blossom: MockBlossom;
  let mint: MockMint;
  let signIn = "";
  let client = "";

  beforeAll(async () => {
    for (let i = 0; i < 3; i++) relays.push(await MockRelay.start());
    blossom = await startMockBlossom();
    mint = await startMockMint();
    const list = relays.map((r) => r.url).join(",");
    const pages = createServer(async (req, res) => {
      const url = new URL(req.url ?? "/", "http://x");
      const relative = url.pathname.endsWith("/") ? `${url.pathname}index.html` : url.pathname;
      const file = join(DIST, normalize(relative).replace(/^(\.\.[/\\])+/u, ""));
      if (!existsSync(file)) return void res.writeHead(404).end();
      let body: Buffer | string = await readFile(file);
      if (["/connect/index.html", "/connect/panel/index.html", "/signer/index.html"].includes(relative)) body = body.toString("utf8").replace('<html lang="en">', `<html lang="en" data-vault-relays="${list}" data-discovery-relays="${list}">`);
      res.writeHead(200, { ...liveHeaders(url.pathname), "content-type": MIME[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" }).end(body);
    });
    servers.push(pages);
    signIn = await new Promise((done) => pages.listen(0, "127.0.0.1", () => done(originOf(pages, "localhost"))));
    // BitPortal's `allow`, from its live page on 24 December: with `clipboard-write` for BitLogin's address, or as before.
    const shell = createServer((_req, res) => {
      res.writeHead(200, { "content-type": MIME[".html"]!, "cache-control": "no-store" });
      res.end(`<!doctype html><meta charset="utf-8"><title>a shell</title><textarea id="paste" rows="3" cols="60"></textarea><div id="slot"></div>
<script type="module">
  const SIGNIN = "${signIn}";
  window.said = [];
  addEventListener("message", (e) => { if (e.origin === SIGNIN && e.data && e.data.bitlogin === "bitlogin-panel") window.said.push(e.data.t); });
  window.openPanel = (mode, copies) => {
    window.said = [];
    const panel = document.createElement("iframe");
    panel.id = "panel";
    panel.allow = ["publickey-credentials-get", "publickey-credentials-create", ...(copies ? ["clipboard-write"] : [])].map((what) => what + " " + SIGNIN).join("; ");
    panel.referrerPolicy = "no-referrer";
    panel.src = SIGNIN + "/connect/panel/";
    panel.style.cssText = "width:780px;height:560px;border:0";
    document.getElementById("slot").replaceChildren(panel);
    const again = setInterval(() => {
      if (window.said.includes("ready")) return clearInterval(again);
      panel.contentWindow.postMessage({ bitlogin: "bitlogin-panel", v: 1, t: "hello", mode }, SIGNIN);
    }, 100);
  };
</script>`);
    });
    servers.push(shell);
    client = await new Promise((done) => shell.listen(0, "127.0.0.1", () => done(originOf(shell, "127.0.0.1"))));
  }, 60_000);

  afterAll(async () => {
    for (const server of servers) server.close();
    await blossom?.close();
    await mint?.close();
    for (const relay of relays) await relay.close();
  });

  it("copies the invoice and a file's link where the page around it allows it, and says so where it doesn't", async () => {
    const who = { loginName: `copy-${crypto.randomUUID().slice(0, 8)}`, password: `throwaway ${crypto.randomUUID()}` };
    await registerAccount({ ...who, vaultRelayUrls: relays.map((r) => r.url) });
    const browser = await playwright!.chromium.launch({ channel: "chromium" });
    try {
      const context = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1000, height: 760 } });
      const page = await context.newPage();
      await page.goto(`${client}/`);
      const panel = page.frameLocator("#panel");
      const open = async (mode: "account" | "wallet" | "files", copies: boolean) => {
        await page.evaluate(([m, c]) => (window as unknown as { openPanel(mode: string, copies: boolean): void }).openPanel(m, c), [mode, copies] as const);
        await page.waitForFunction(() => (window as unknown as { said: string[] }).said.includes("ready"), undefined, { timeout: 60_000 });
        // The panel holds a press in the first 0.9 s of a showing.
        await page.waitForTimeout(1100);
      };
      /** What the clipboard holds, as somebody pasting it in the page around the panel finds it. */
      const pasted = async () => {
        const box = page.locator("#paste");
        await box.fill("");
        await box.press("ControlOrMeta+V");
        return box.inputValue();
      };
      /** Something else copied by the page itself first, so that what is pasted later was copied by the panel. */
      const before = async () => {
        const box = page.locator("#paste");
        await box.fill("copied before");
        await box.press("ControlOrMeta+A");
        await box.press("ControlOrMeta+C");
        expect(await pasted()).toBe("copied before");
      };

      await open("account", true);
      const widget = panel.locator("#account-slot bitlogin-auth");
      await widget.locator('[data-action="goto-login"]').first().click({ timeout: 60_000 });
      await widget.locator('form[data-form="login"] input[name="loginName"]').fill(who.loginName);
      await widget.locator('form[data-form="login"] input[name="password"]').fill(who.password);
      await widget.locator('form[data-form="login"] button[type="submit"]').click();
      await widget.locator('[data-action="goto-health"]').waitFor({ timeout: 120_000 });

      // ---- The wallet's invoice.
      const invoice = async (copies: boolean, first: boolean) => {
        await open("wallet", copies);
        if (first) {
          await panel.locator('[data-ecash="setup"]').waitFor({ state: "visible", timeout: 90_000 });
          await panel.locator("#ecash-mint").fill(mint.url);
          await panel.locator('#ecash-mint-form button[type="submit"]').click();
        }
        await panel.locator('[data-ecash="home"]').waitFor({ state: "visible", timeout: 90_000 });
        await panel.locator("#ecash-go-fund").click();
        await panel.locator("#ecash-fund-amount").fill("21");
        await panel.locator('#ecash-fund-form button[type="submit"]').click();
        await panel.locator("#ecash-qr svg").waitFor({ timeout: 30_000 });
        await before();
        await panel.locator("#ecash-invoice-copy").click();
        return (await panel.locator("#ecash-invoice-text").innerText()).trim();
      };
      const asked = await invoice(true, true);
      await panel.locator("#ecash-invoice-copy").getByText("Copied", { exact: true }).waitFor({ timeout: 10_000 });
      expect(asked).toMatch(/^ln/u);
      expect(await pasted()).toBe(asked);

      await invoice(false, false);
      await panel.locator("#ecash-invoice-copy").getByText("Select the text above to copy it", { exact: true }).waitFor({ timeout: 10_000 });
      expect(await pasted()).toBe("copied before");

      // ---- A public file's link.
      const row = panel.locator('#files-list li[data-file="hello.txt"]');
      const copyLink = async (copies: boolean, first: boolean) => {
        await open("files", copies);
        if (first) {
          await panel.locator('#files [data-files="servers"]').waitFor({ state: "visible", timeout: 90_000 });
          await panel.locator("#files:not(.files-checking)").waitFor({ timeout: 60_000 });
          await panel.locator("#files-server").fill(blossom.url);
          await panel.locator('#files-server-form button[type="submit"]').click();
          await panel.locator(`#files-mine li[data-server="${blossom.url}"]`).waitFor({ timeout: 30_000 });
          await panel.locator("#files-back").click();
        }
        await panel.locator('#files [data-files="browse"]').waitFor({ state: "visible", timeout: 90_000 });
        await panel.locator("#files:not(.files-checking)").waitFor({ timeout: 60_000 });
        if (first) {
          await panel.locator("#files-private").uncheck();
          await panel.locator("#files-input").setInputFiles({ name: "hello.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
        }
        await row.waitFor({ timeout: 60_000 });
        await before();
        await row.locator(".files-open").click();
        await panel.getByRole("button", { name: "Copy link", exact: true }).click();
      };
      await copyLink(true, true);
      await panel.getByRole("button", { name: "Link copied", exact: true }).waitFor({ timeout: 10_000 });
      const [hash] = [...blossom.blobs.keys()];
      const link = await pasted();
      expect(link.startsWith(`${blossom.url}/${hash}`), link).toBe(true);

      await copyLink(false, false);
      await panel.locator("#files-error").getByText(`Its link is ${link}`, { exact: true }).waitFor({ timeout: 10_000 });
      expect(await pasted()).toBe("copied before");
    } finally {
      await browser.close();
    }
  }, 420_000);
});
