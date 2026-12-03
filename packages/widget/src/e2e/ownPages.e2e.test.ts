/**
 * The person's own pages in BitLogin's panel inside a client (2026-12-03): on the live site the panel told someone its
 * account element showed as signed in to "Sign in first, below. Then open your wallet.", and the wallet, Files and
 * Purchases didn't open. Wherever the panel's own worker can't take the session up, they open on the element's own
 * worker, and nobody the element shows as signed in is told to sign in. Stand-in relays only.
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { MockRelay } from "../../../core/src/test-support/mockRelay.js";

let chromiumThere = true;
try {
  const { chromium } = await import("playwright");
  chromiumThere = existsSync(chromium.executablePath());
} catch {
  chromiumThere = false;
}
const DIST = fileURLToPath(new URL("../../../demo/dist/", import.meta.url));
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml" };

let relays: MockRelay[] = [];
let site: Server;
let client: Server;
let origin = "";
let clientAt = "";

beforeAll(async () => {
  if (!chromiumThere) return;
  relays = await Promise.all([MockRelay.start(), MockRelay.start(), MockRelay.start()]);
  const list = relays.map((r) => r.url).join(",");
  site = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const relative = url.pathname.endsWith("/") ? `${url.pathname}index.html` : url.pathname;
    const file = join(DIST, normalize(relative).replace(/^(\.\.[/\\])+/u, ""));
    if (!existsSync(file)) return void res.writeHead(404).end();
    let body: string | Buffer = await readFile(file);
    if (relative === "/account.html") body = body.toString("utf8").replace('<bitlogin-auth id="bitlogin-widget">', `<bitlogin-auth id="bitlogin-widget" vault-relays="${list}" discovery-relays="${list}">`);
    if (relative.endsWith("index.html") && relative.startsWith("/connect/")) body = body.toString("utf8").replace('<html lang="en">', `<html lang="en" data-vault-relays="${list}" data-discovery-relays="${list}">`);
    res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" }).end(body);
  });
  await new Promise<void>((done) => site.listen(0, "127.0.0.1", () => done()));
  origin = `http://localhost:${(site.address() as { port: number }).port}`;
  // A client on another site (127.0.0.1, not localhost), as BitPortal's shell is to BitLogin.
  client = createServer((_req, res) =>
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`<!doctype html><meta charset="utf-8"><title>a client</title><div id="slot"></div>
<script type="module">
  const SIGNIN = "${origin}";
  window.said = [];
  addEventListener("message", (e) => { if (e.origin === SIGNIN && e.data && e.data.bitlogin === "bitlogin-panel") window.said.push(e.data); });
  window.showPanel = (hello) => {
    const panel = document.createElement("iframe");
    panel.id = "panel";
    panel.src = SIGNIN + "/connect/panel/";
    panel.allow = "publickey-credentials-get " + SIGNIN + "; publickey-credentials-create " + SIGNIN;
    panel.style.cssText = "width:780px;height:900px;border:0";
    document.getElementById("slot").replaceChildren(panel);
    window.said = [];
    const again = setInterval(() => {
      if (window.said.some((m) => m.t === "ready")) return clearInterval(again);
      panel.contentWindow?.postMessage({ bitlogin: "bitlogin-panel", v: 1, t: "hello", ...hello }, SIGNIN);
    }, 200);
  };
</script>`)
  );
  await new Promise<void>((done) => client.listen(0, "127.0.0.1", () => done()));
  clientAt = `http://127.0.0.1:${(client.address() as { port: number }).port}`;
}, 60_000);

afterAll(async () => {
  site?.close();
  client?.close();
  await Promise.all(relays.map((r) => r.close()));
});

it.skipIf(!chromiumThere)(
  "the wallet, Files and Purchases open for whoever the element below shows signed in, even where this browser didn't keep the sign-in",
  async () => {
    const { chromium } = await import("playwright");
    const browser = await chromium.launch();
    try {
      // An account made at BitLogin's own address.
      const maker = await browser.newContext();
      const own = await maker.newPage();
      await own.goto(`${origin}/account.html`, { waitUntil: "domcontentloaded" });
      const w = own.locator("bitlogin-auth");
      const name = `own${Date.now() % 100000}`;
      await w.locator('[data-action="goto-create"]').click();
      await w.locator('form[data-form="create-name"] input[name="loginName"]').fill(name);
      await w.locator('form[data-form="create-name"] button[type="submit"]').click();
      const password = ((await w.locator("#credential-box").textContent()) ?? "").trim();
      await w.locator("#saved-check").check();
      await w.locator('form[data-form="create-credential"] button[type="submit"]').click();
      await w.locator(".phrase-word").first().waitFor({ timeout: 60_000 });
      const words = (await w.locator(".phrase-word").allTextContents()).map((c) => c.replace(/^\s*\d+\.\s*/u, "").trim());
      await w.locator('[data-action="goto-verify-phrase"]').click();
      const inputs = w.locator('form[data-form="verify-phrase"] input');
      for (let i = 0; i < (await inputs.count()); i++) await inputs.nth(i).fill(words[Number(((await inputs.nth(i).getAttribute("name")) ?? "").replace("confirm-", ""))]!);
      await w.locator('form[data-form="verify-phrase"] button[type="submit"]').click();
      await w.locator(".pubkey").waitFor({ timeout: 60_000 });
      await maker.close();

      // In the panel inside a client: the door pressed signed out says so, as it should.
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.goto(`${clientAt}/`);
      const show = async () => {
        await page.evaluate(() => (window as any).showPanel({ mode: "account" }));
        await page.waitForFunction(() => (window as any).said.some((m: any) => m.t === "ready"), null, { timeout: 30_000 });
        await page.waitForTimeout(1200);
      };
      await show();
      const panel = page.frameLocator("#panel");
      await panel.locator("#open-ecash").click();
      await panel.locator("#status").filter({ hasText: "Sign in first, below. Then open your wallet." }).waitFor({ timeout: 30_000 });
      // Signed in through the element below.
      const widget = panel.locator("#account-slot bitlogin-auth");
      await widget.locator('[data-action="goto-login"]').click();
      await widget.locator('form[data-form="login"] input[name="loginName"]').fill(name);
      await widget.locator('form[data-form="login"] input[name="password"]').fill(password);
      await widget.locator('form[data-form="login"] button[type="submit"]').click();
      await widget.locator(".who .pubkey").waitFor({ timeout: 60_000 });
      // This browser no longer holds the kept session, as where it couldn't be kept: the panel's own worker can't take
      // it up, and the element below still has it. Before 2026-12-03 the door said "Sign in first" here.
      const forget = (keys: string[]) =>
        page
          .frames()
          .find((f) => f.url().includes("/connect/panel/"))!
          .evaluate(
            (gone) =>
              new Promise<void>((done) => {
                const open = indexedDB.open("bitlogin");
                open.onsuccess = () => {
                  const tx = open.result.transaction("kv", "readwrite");
                  for (const key of gone) tx.objectStore("kv").delete(key);
                  tx.oncomplete = () => (open.result.close(), done());
                };
              }),
            keys
          );
      await forget(["bitlogin:session:v1"]);
      await page.waitForTimeout(1200);
      for (const [door, view] of [["#open-ecash", "#ecash"], ["#open-files", "#files"], ["#open-library", "#library"]] as const) {
        await panel.locator("#advanced").isVisible().then((v) => (v ? panel.locator("#advanced").click() : undefined));
        await panel.locator(door).click();
        await panel.locator(view).waitFor({ state: "visible", timeout: 20_000 }).catch(async (err) => {
          throw new Error(`${door}: ${await panel.locator("#status").textContent()} | signed in below: ${await widget.locator(".who .pubkey").count()} | ${(err as Error).message.slice(0, 80)}`);
        });
        expect(await panel.locator("#status").textContent(), door).not.toContain("Sign in first");
        await panel.locator("#account-back").isVisible().then((v) => (v ? undefined : undefined));
        await page.evaluate(() => (window as any).showPanel({ mode: "account" }));
        await page.waitForFunction(() => (window as any).said.some((m: any) => m.t === "ready"), null, { timeout: 30_000 });
        await page.waitForTimeout(1200);
        // Shown again, the element below takes its session up from what the browser kept: there is none now, so the
        // sign-in is made again, as the person would.
        if ((await widget.locator(".who .pubkey").count()) === 0) {
          await widget.locator('[data-action="goto-login"]').click();
          await widget.locator('form[data-form="login"] input[name="loginName"]').fill(name);
          await widget.locator('form[data-form="login"] input[name="password"]').fill(password);
          await widget.locator('form[data-form="login"] button[type="submit"]').click();
          await widget.locator(".who .pubkey").waitFor({ timeout: 60_000 });
          await forget(["bitlogin:session:v1"]);
          await page.waitForTimeout(1200);
        }
      }
      // And with nothing kept at all, not even who is signed in: the element below is believed.
      await forget(["bitlogin:session:v1", "bitlogin:session-public:v1"]);
      await panel.locator("#open-ecash").click();
      await panel.locator("#ecash").waitFor({ state: "visible", timeout: 60_000 });
      expect(await panel.locator("#status").textContent()).not.toContain("Sign in first");
      await context.close();
    } finally {
      await browser.close();
    }
  },
  300_000
);
