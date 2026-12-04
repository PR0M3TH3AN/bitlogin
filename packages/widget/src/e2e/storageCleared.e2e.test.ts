/**
 * A panel kept open while the browser clears its site's storage under it (2026-12-03: in a BitPortal tab open a long
 * while, signed out, then signed in below, the wallet said "Sign in first" until a reload). The panel's worker kept one
 * IndexedDB connection for its life; when the browser closed it, every read through it failed, and was read as "no
 * session". Here the panel is framed cross-site as a shell frames it, kept between openings, and its partitioned
 * storage is cleared through DevTools' own command, as clearing a site's data does.
 *
 * Runs where Playwright's Chromium is installed. Throwaway accounts made here, and stand-in relays; no mint is asked.
 * Another build's pages can be served instead, to watch what it does (nothing is then asserted):
 *
 *   BITLOGIN_CLEARED_DIST=<dist> BITLOGIN_CLEARED_OBSERVE=1 BITLOGIN_CLEARED_OUT=/tmp/cleared.json npx vitest run packages/widget/src/e2e/storageCleared.e2e.test.ts
 */
import { createServer, type Server } from "node:http";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MockRelay } from "../../../core/src/test-support/mockRelay.js";

const DIST = process.env.BITLOGIN_CLEARED_DIST ?? fileURLToPath(new URL("../../../demo/dist/", import.meta.url));
const OBSERVE = process.env.BITLOGIN_CLEARED_OBSERVE === "1";
const OUT = process.env.BITLOGIN_CLEARED_OUT ?? "";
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
    if (["/connect/index.html", "/connect/panel/index.html"].includes(relative)) body = body.toString("utf8").replace('<html lang="en">', `<html lang="en" data-vault-relays="${relays}" data-discovery-relays="${relays}">`);
    res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" }).end(body);
  });
  return new Promise((done) => server.listen(0, "127.0.0.1", () => done({ server, origin: `http://localhost:${(server.address() as { port: number }).port}` })));
}

describe.skipIf(!playwright)("a kept panel whose site storage is cleared under it", () => {
  const relays: MockRelay[] = [];
  let signIn: { server: Server; origin: string };
  let client: { server: Server; origin: string };

  beforeAll(async () => {
    for (let i = 0; i < 3; i++) relays.push(await MockRelay.start());
    signIn = await serveDist(relays.map((r) => r.url).join(","));
    client = await new Promise((done) => {
      const server = createServer((_req, res) => {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
        res.end(`<!doctype html><meta charset="utf-8"><title>a shell</title>
<button id="open" style="position:absolute;left:0;top:0;width:120px;height:40px">Open</button>
<div id="slot" style="position:absolute;top:50px"></div>
<script type="module">
  const SIGNIN = "${signIn.origin}";
  window.said = [];
  addEventListener("message", (e) => { if (e.origin === SIGNIN && e.data && e.data.bitlogin === "bitlogin-panel") window.said.push({ ...e.data, at: Date.now() }); });
  window.nextMode = "account";
  document.getElementById("open").addEventListener("click", () => {
    const kept = document.getElementById("panel");
    if (kept) {
      kept.style.display = "";
      kept.contentWindow.postMessage({ bitlogin: "bitlogin-panel", v: 1, t: "show", mode: window.nextMode }, SIGNIN);
      return;
    }
    const panel = document.createElement("iframe");
    panel.id = "panel";
    panel.src = SIGNIN + "/connect/panel/";
    panel.style.cssText = "width:780px;height:1100px;border:0";
    document.getElementById("slot").replaceChildren(panel);
    const again = setInterval(() => {
      if (window.said.some((m) => m.t === "ready")) return clearInterval(again);
      panel.contentWindow?.postMessage({ bitlogin: "bitlogin-panel", v: 1, t: "hello", mode: window.nextMode }, SIGNIN);
    }, 50);
  });
</script>`);
      });
      server.listen(0, "127.0.0.1", () => done({ server, origin: `http://127.0.0.1:${(server.address() as { port: number }).port}` }));
    });
  }, 60_000);

  afterAll(async () => {
    signIn?.server.close();
    client?.server.close();
    for (const r of relays) await r.close();
  });

  it(
    "signed in again below, the wallet opens: no reload",
    async () => {
      const browser = await playwright!.chromium.launch();
      const results: Record<string, unknown>[] = [];
      try {
        const context = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1280, height: 1200 } });
        // On the test's word, a worker's restore answers as one whose storage connection is dead: nothing read, and why.
        await context.addInitScript(() => {
          if (!location.pathname.startsWith("/connect/")) return;
          const Real = window.Worker;
          (window as any).Worker = class extends Real {
            constructor(url: string | URL, options?: WorkerOptions) {
              super(url, options);
              const send = this.postMessage.bind(this);
              this.postMessage = (message: any, ...rest: any[]) => {
                if (message?.action === "restoreSession" && (window as any).restoreAsDead) {
                  setTimeout(() => this.dispatchEvent(new MessageEvent("message", { data: { id: message.id, ok: true, result: { restored: false, why: "InvalidStateError" } } })), 50);
                  return;
                }
                return (send as any)(message, ...rest);
              };
            }
          };
        });
        const page = await context.newPage();
        const warnings: string[] = [];
        page.on("console", (m) => m.type() === "warning" && /BitLogin panel/u.test(m.text()) && warnings.push(m.text()));
        await page.goto(`${client.origin}/`);
        const frame = () => page.frameLocator("#panel");
        const panelFrame = () => page.frames().find((f) => f.url().startsWith(`${signIn.origin}/connect/panel/`))!;
        const widget = () => frame().locator("#account-slot bitlogin-auth");

        /** A press in the panel's first 0.9 s after it is shown is ignored (§SW19.8). */
        const pressable = async () => {
          await page.waitForFunction(() => (window as any).said.some((m: { t: string }) => m.t === "ready"), undefined, { timeout: 120_000 });
          const last = (await page.evaluate(() => Math.max(0, ...(window as any).said.filter((m: { t: string }) => m.t === "ready" || m.t === "size").map((m: { at: number }) => m.at)))) as number;
          const wait = last + 1100 - Date.now();
          if (wait > 0) await sleep(wait);
        };
        /** The shell's button, for a mode: the kept frame is hidden, then shown in that mode, as BitPortal's shell does. */
        const press = async (mode: string) => {
          if (await page.locator("#panel").count()) {
            await page.evaluate((signin) => {
              const kept = document.getElementById("panel") as HTMLIFrameElement;
              kept.contentWindow!.postMessage({ bitlogin: "bitlogin-panel", v: 1, t: "hide" }, signin);
              kept.style.display = "none";
            }, signIn.origin);
            await sleep(300);
          }
          await page.evaluate((m) => ((window as any).nextMode = m), mode);
          await page.mouse.click(60, 20);
        };
        /** What the wallet's door showed: the wallet, or what the panel said instead. */
        const door = async (step: string) => {
          await press("wallet");
          const opened = await frame()
            .locator('[data-ecash="setup"], [data-ecash="home"]')
            .filter({ visible: true })
            .first()
            .waitFor({ timeout: 30_000 })
            .then(() => true)
            .catch(() => false);
          const status = ((await panelFrame().evaluate(() => document.getElementById("status")?.textContent?.trim() ?? "")) as string) || "";
          const result = { step, opened, status };
          results.push(result);
          return result;
        };
        const makeAccount = async () => {
          await widget().locator('[data-action="goto-create"]').waitFor({ timeout: 60_000 });
          await pressable();
          await widget().locator('[data-action="goto-create"]').click();
          const loginName = `cleared-${Date.now().toString(36)}`;
          await widget().locator('form[data-form="create-name"] input[name="loginName"]').fill(loginName);
          await widget().locator('form[data-form="create-name"] button[type="submit"]').click();
          const password = ((await widget().locator("#credential-box").textContent()) ?? "").trim();
          await widget().locator("#saved-check").check();
          await widget().locator('form[data-form="create-credential"] button[type="submit"]').click();
          await widget().locator(".phrase-word").first().waitFor({ timeout: 120_000 });
          const words = (await widget().locator(".phrase-word").allTextContents()).map((c) => c.replace(/^\s*\d+\.\s*/u, "").trim());
          await widget().locator('[data-action="goto-verify-phrase"]').click();
          const inputs = widget().locator('form[data-form="verify-phrase"] input');
          for (let i = 0; i < (await inputs.count()); i++) await inputs.nth(i).fill(words[Number((await inputs.nth(i).getAttribute("name"))!.replace("confirm-", ""))]!);
          await widget().locator('form[data-form="verify-phrase"] button[type="submit"]').click();
          await widget().locator(".pubkey").waitFor({ timeout: 120_000 });
          return { loginName, password };
        };
        const signInBelow = async (who: { loginName: string; password: string }) => {
          await widget().locator('[data-action="goto-login"]').waitFor({ timeout: 60_000 });
          await widget().locator('[data-action="goto-login"]').click();
          await widget().locator('form[data-form="login"] input[name="loginName"]').fill(who.loginName);
          await widget().locator('form[data-form="login"] input[name="password"]').fill(who.password);
          await widget().locator('form[data-form="login"] button[type="submit"]').click();
          await widget().locator(".pubkey").waitFor({ timeout: 120_000 });
        };
        /** Clear the panel's own storage, partitioned under the shell's site, as clearing a site's data does. */
        const clearPanelStorage = async () => {
          const cdp = await context.newCDPSession(page);
          const { frameTree } = (await cdp.send("Page.getFrameTree")) as { frameTree: { frame: { id: string }; childFrames?: { frame: { id: string; url: string } }[] } };
          const child = frameTree.childFrames?.find((f) => f.frame.url.startsWith(`${signIn.origin}/connect/panel/`));
          const { storageKey } = (await cdp.send("Storage.getStorageKeyForFrame", { frameId: child!.frame.id })) as { storageKey: string };
          await cdp.send("Storage.clearDataForStorageKey", { storageKey, storageTypes: "indexeddb" });
          await cdp.detach();
          results.push({ step: "the panel's storage cleared", storageKey });
          await sleep(500);
        };
        /** Drop the account box below, so the next showing of the account page makes a new one, as a fresh one is. */
        const freshBoxBelow = async () => {
          await panelFrame().evaluate(() => document.getElementById("account-slot")!.replaceChildren());
          await press("account");
          await pressable();
        };

        // ---- Two throwaway accounts, the first signed in. The wallet opens, and the panel's worker takes it up.
        await page.mouse.click(60, 20);
        const first = await makeAccount();
        await door("signed in, before anything is cleared");

        // ---- The browser clears the panel's storage: signed out, though nothing in the open page knows it.
        await clearPanelStorage();
        await door("after the clear: nobody signed in");

        // ---- Signed in again below, in a new account box, as the same account. Then the wallet.
        await freshBoxBelow();
        await signInBelow(first);
        const sameAccount = await door("signed in again below, the same account");

        // ---- Cleared again, and another account made below, in a new account box. Then the wallet.
        await clearPanelStorage();
        await freshBoxBelow();
        await makeAccount();
        const otherAccount = await door("signed in below as another account, after a second clear");
        // ---- The console line: a restore that read nothing, for a reason, while this browser says someone is
        // signed in. Cleared once more, signed in below as the first account, and the panel's worker made to fail.
        await clearPanelStorage();
        await freshBoxBelow();
        await signInBelow(first);
        await panelFrame().evaluate(() => ((window as any).restoreAsDead = true));
        const deadWorker = await door("the panel's worker made to read nothing, signed in below");
        await panelFrame().evaluate(() => ((window as any).restoreAsDead = false));
        results.push({ warnings });

        if (OUT) await writeFile(OUT, JSON.stringify(results, null, 2));
        if (!OBSERVE) {
          expect(sameAccount.opened, JSON.stringify(sameAccount)).toBe(true);
          expect(otherAccount.opened, JSON.stringify(otherAccount)).toBe(true);
          expect(deadWorker.opened).toBe(false);
          expect(warnings).toHaveLength(1);
          expect(warnings[0]).toContain("(InvalidStateError)");
          // No key, no account: nothing that names who.
          expect(warnings[0]).not.toMatch(/[0-9a-f]{64}|npub1|cleared-/u);
        }
      } finally {
        await browser.close();
      }
    },
    600_000
  );
});
