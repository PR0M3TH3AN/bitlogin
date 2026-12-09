/**
 * The widget inside an application, taken back from BitLogin's own page (2026-12-09, docs/take-back.md TB11.1, TB11.4).
 * BitLogin's own address and two applications, each at an address of its own, on stand-in relays, with one
 * throwaway account:
 * - "Sign out of every site" on /sites/ ends an application's widget that is open and visible within seconds, and
 *   another's at its next load; each application hears its usual signed-out event, and nothing more;
 * - signed in again afterwards, it stays signed in;
 * - a session kept from before sign-in times were kept is ended by "everything before";
 * - an address typed on /sites/ is refused where it isn't one, and otherwise ends that application, and only it;
 * - each app signed in to is put in the person's own record once, listed on /sites/ (not BitLogin's own address), and
 *   taken back from there.
 * Runs where Playwright's Chromium is installed.
 */
import { createServer, type IncomingMessage, type ServerResponse, type Server } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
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

/** An application's page: the widget, with the stand-in relays, and what it hears from it. */
const appPage = (relays: string) => `<!doctype html><meta charset="utf-8"><title>an application</title>
<bitlogin-auth vault-relays="${relays}" discovery-relays="${relays}"></bitlogin-auth>
<script type="module">
  window.heard = [];
  const w = document.querySelector("bitlogin-auth");
  for (const t of ["bitlogin-login", "bitlogin-logout"]) w.addEventListener(t, (e) => window.heard.push({ t, detail: e.detail ?? null }));
</script>
<script type="module" src="/vendor/bitlogin/bitlogin.js"></script>`;

describe.skipIf(!playwright)("the widget inside an application, taken back from BitLogin's page", () => {
  let relaySet: MockRelay[];
  let relays = "";
  const servers: Server[] = [];
  let signIn = "";
  let appA = "";
  let appB = "";

  const serve = async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", "http://x");
    if (url.pathname === "/app.html") return void res.writeHead(200, { "content-type": MIME[".html"]!, "cache-control": "no-store" }).end(appPage(relays));
    // BitLogin's own widget, to sign in at its own address: under /connect/, one of its own pages.
    if (url.pathname === "/connect/widget-test.html") return void res.writeHead(200, { "content-type": MIME[".html"]!, "cache-control": "no-store" }).end(appPage(relays));
    const relative = url.pathname.endsWith("/") ? `${url.pathname}index.html` : url.pathname;
    const file = join(DIST, normalize(relative).replace(/^(\.\.[/\\])+/u, ""));
    if (!existsSync(file)) return void res.writeHead(404).end();
    let body: Buffer | string = await readFile(file);
    if (relative === "/sites/index.html") body = body.toString("utf8").replace('<html lang="en">', `<html lang="en" data-vault-relays="${relays}" data-discovery-relays="${relays}">`);
    res.writeHead(200, { ...liveHeaders(url.pathname), "content-type": MIME[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" }).end(body);
  };
  const listen = (host: string) =>
    new Promise<string>((done) => {
      const server = createServer((req, res) => void serve(req, res));
      servers.push(server);
      server.listen(0, "127.0.0.1", () => done(`http://${host}:${(server.address() as { port: number }).port}`));
    });

  beforeAll(async () => {
    // Three, as an account is saved only once enough relays have it.
    relaySet = await Promise.all([MockRelay.start(), MockRelay.start(), MockRelay.start()]);
    relays = relaySet.map((r) => r.url).join(",");
    signIn = await listen("localhost");
    appA = await listen("127.0.0.1");
    appB = await listen("127.0.0.1");
  }, 60_000);

  afterAll(async () => {
    for (const s of servers) s.close();
    await Promise.all((relaySet ?? []).map((r) => r.close()));
  });

  it("signs an application out when it is taken back, by every site or by its typed address, and not when it is signed in again", async () => {
    const browser = await playwright!.chromium.launch();
    try {
      const context = await browser.newContext();
      const errors: string[] = [];
      const open = async (origin: string, path = "/app.html") => {
        const page = await context.newPage();
        page.on("pageerror", (e) => errors.push(`${origin}: ${e.message}`));
        await page.goto(`${origin}${path}`);
        return page;
      };
      const widget = (page: Page) => page.locator("bitlogin-auth");
      const signedIn = (page: Page) => widget(page).locator(".pubkey").waitFor({ timeout: 120_000 });
      const heard = (page: Page) => page.evaluate(() => (window as any).heard as { t: string; detail: unknown }[]);
      const logIn = async (page: Page, name: string, password: string) => {
        await widget(page).locator('[data-action="goto-login"]').first().click({ timeout: 60_000 });
        await widget(page).locator('form[data-form="login"] input[name="loginName"]').fill(name);
        await widget(page).locator('form[data-form="login"] input[name="password"]').fill(password);
        await widget(page).locator('form[data-form="login"] button[type="submit"]').click();
        await signedIn(page);
      };

      // A throwaway account, made in application A's widget.
      const a = await open(appA);
      const name = `takeback-${Date.now().toString(36)}`;
      await widget(a).locator('[data-action="goto-create"]').first().click({ timeout: 60_000 });
      await widget(a).locator('form[data-form="create-name"] input[name="loginName"]').fill(name);
      await widget(a).locator('form[data-form="create-name"] button[type="submit"]').click();
      await expect.poll(() => widget(a).locator("#generatedPassword").inputValue(), { timeout: 30_000 }).not.toBe("");
      const password = await widget(a).locator("#generatedPassword").inputValue();
      await widget(a).locator("#saved-check").check();
      await widget(a).locator('form[data-form="create-credential"] button[type="submit"]').click();
      await widget(a).locator(".phrase-word").first().waitFor({ timeout: 120_000 });
      const words = (await widget(a).locator(".phrase-word").allTextContents()).map((c) => c.replace(/^\s*\d+\.\s*/u, "").trim());
      await widget(a).locator('[data-action="goto-verify-phrase"]').click();
      const inputs = widget(a).locator('form[data-form="verify-phrase"] input');
      await inputs.first().waitFor({ timeout: 30_000 });
      for (let i = 0; i < (await inputs.count()); i++) await inputs.nth(i).fill(words[Number((await inputs.nth(i).getAttribute("name"))!.replace("confirm-", ""))]!);
      await widget(a).locator('form[data-form="verify-phrase"] button[type="submit"]').click();
      await signedIn(a);

      // The same account signed in at application B, and at BitLogin's own address.
      let b = await open(appB);
      await logIn(b, name, password);
      const own = await open(signIn, "/connect/widget-test.html");
      await logIn(own, name, password);
      // B is closed: it learns at its next load. A stays open and visible.
      await b.close();
      await a.bringToFront();
      expect((await heard(a)).filter((h) => h.t === "bitlogin-logout")).toEqual([]);

      // "Sign out of every site", on BitLogin's own page.
      const sites = await open(signIn, "/sites/");
      await sites.locator("#me-key").waitFor({ timeout: 30_000 });
      await sites.locator("#all").click();
      await sites.locator("#said", { hasText: "Every site is taken back" }).waitFor({ timeout: 30_000 });
      await a.bringToFront();

      // A, open and visible: signed out within seconds, said plainly, and the application hears only its usual event.
      await expect.poll(async () => (await heard(a)).filter((h) => h.t === "bitlogin-logout").length, { timeout: 30_000 }).toBe(1);
      expect((await heard(a)).find((h) => h.t === "bitlogin-logout")!.detail).toBeNull();
      await widget(a).getByText("You signed this app out from your BitLogin page").waitFor({ timeout: 10_000 });
      expect(await widget(a).locator(".pubkey").count()).toBe(0);
      // And it stays signed out across a reload.
      await a.reload();
      await widget(a).locator('[data-action="goto-login"]').first().waitFor({ timeout: 60_000 });
      await sleep(3000);
      expect(await widget(a).locator(".pubkey").count()).toBe(0);

      // B, loaded again after the take-back (past the ten seconds a check is good for): signed out as it loads.
      await sleep(11_000);
      b = await open(appB);
      await expect.poll(async () => (await heard(b)).filter((h) => h.t === "bitlogin-logout").length, { timeout: 60_000 }).toBe(1);
      await widget(b).getByText("You signed this app out from your BitLogin page").waitFor({ timeout: 10_000 });

      // BitLogin's own address is not signed out by its own "every site".
      await own.reload();
      await signedIn(own);

      // Signed in again at A afterwards: still signed in at its next load, past the ten seconds, when it checks again.
      await logIn(a, name, password);
      await sleep(11_000);
      await a.reload();
      await signedIn(a);
      await sleep(8000);
      expect(await widget(a).locator(".pubkey").count()).toBe(1);
      expect((await heard(a)).filter((h) => h.t === "bitlogin-logout")).toEqual([]);

      // A session kept from before sign-in times were kept (none is stored for it): "everything before" ends it.
      const me = await a.evaluate(() => (window as any).bitlogin.activeSession().publicKey as string);
      await a.evaluate(async (key) => {
        const db = await new Promise<IDBDatabase>((ok, no) => {
          const r = indexedDB.open("bitlogin");
          r.onsuccess = () => ok(r.result);
          r.onerror = () => no(r.error);
        });
        await new Promise<void>((ok) => {
          const tx = db.transaction("kv", "readwrite");
          tx.objectStore("kv").delete(key);
          tx.oncomplete = () => ok();
          tx.onerror = () => ok();
        });
        db.close();
      }, `bitlogin:widget-take-back:v1:${me}`);
      await sleep(11_000);
      await a.reload();
      await expect.poll(async () => (await heard(a)).filter((h) => h.t === "bitlogin-logout").length, { timeout: 60_000 }).toBe(1);

      // "Take back another address" (TB11.2, D-T2): A signed in again, then typed on /sites/ as its browser shows it.
      await logIn(a, name, password);
      await sleep(11_000);
      await sites.reload();
      await sites.locator("#me-key").waitFor({ timeout: 30_000 });
      const before = relaySet[0]!.storedEventKinds().filter((k) => k === 30078).length;
      // Something that is no address is refused in plain words, and nothing is published.
      await sites.locator("#other").fill("intranet");
      await sites.locator("#other-go").click();
      await sites.locator("#said", { hasText: "isn't a full address" }).waitFor({ timeout: 10_000 });
      expect(relaySet[0]!.storedEventKinds().filter((k) => k === 30078).length).toBe(before);
      // A's address without its scheme, and with the page's path: cleaned to A's origin, published, and A signs out.
      await sites.locator("#other").fill(`${appA.replace(/^http:\/\//u, "")}/app.html`);
      await sites.locator("#other-go").click();
      await sites.locator("#said", { hasText: `Taken back: ${appA}` }).waitFor({ timeout: 30_000 });
      expect(await sites.locator("#other").inputValue()).toBe("");
      await a.bringToFront();
      await expect.poll(async () => (await heard(a)).filter((h) => h.t === "bitlogin-logout").length, { timeout: 30_000 }).toBe(2);
      await widget(a).getByText("You signed this app out from your BitLogin page").waitFor({ timeout: 10_000 });
      // B, signed in again and not named, stays signed in.
      await b.close();
      b = await open(appB);
      await logIn(b, name, password);
      await sleep(11_000);
      await b.reload();
      await signedIn(b);
      await sleep(5000);
      expect((await heard(b)).filter((h) => h.t === "bitlogin-logout")).toEqual([]);

      // The record of apps signed in to (TB11.2, D-T2): A and B are in it, and BitLogin's own address is not.
      const appsRecord = () => relaySet.flatMap((r) => r.storedEvents()).filter((e) => e.kind === 30078 && e.tags.some((t) => t[0] === "d" && t[1] === "bitlogin:signed-in-at:v1")).sort((x, y) => y.created_at - x.created_at)[0];
      await expect.poll(() => appsRecord()?.id ?? "", { timeout: 30_000 }).not.toBe("");
      // Returning to an app writes nothing.
      const written = appsRecord()!.id;
      await b.reload();
      await signedIn(b);
      await sleep(5000);
      expect(appsRecord()!.id).toBe(written);
      await sites.reload();
      const apps = sites.locator("#apps li[data-app]");
      await apps.first().waitFor({ timeout: 30_000 });
      expect((await apps.evaluateAll((items) => items.map((i) => (i as HTMLElement).dataset.app))).sort()).toEqual([appA, appB].sort());
      // A was taken back by its typed address: said so, with its button to take it back again.
      expect(await sites.locator(`#apps li[data-app="${appA}"]`).textContent()).toContain("Taken back");
      expect(await sites.locator(`#apps li[data-app="${appA}"] button`).textContent()).toBe("Take it back again");
      // Taken back from the list: B, open and visible, signs out.
      await sites.locator(`#apps li[data-app="${appB}"] button`).click();
      await sites.locator("#said", { hasText: `Taken back: ${appB}` }).waitFor({ timeout: 30_000 });
      await b.bringToFront();
      await expect.poll(async () => (await heard(b)).filter((h) => h.t === "bitlogin-logout").length, { timeout: 30_000 }).toBe(1);
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
    }
  }, 300_000);
});
