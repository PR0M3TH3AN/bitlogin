/**
 * One press where a site was allowed before and the browser didn't keep it (docs/sign-in-window.md §SW18, 2026-12-23).
 * A browser may let go of what a site's frames keep once the site's last tab is closed (measured in Brave). Here the
 * frame's stores are emptied by the test, in a browser that keeps a site's frames apart from BitLogin's own pages:
 * - pressed again, BitLogin's window hands over the same again, with the date it was allowed on, and closes;
 * - what they bought there is known at the site again;
 * - the whole question is put after the person signed out there, where the site wants more than it was allowed, where it
 *   was taken back, where relays don't answer, and for a site never allowed.
 * Stand-in relays, BitUnlock's API stood in with pretend sats, and two throwaway accounts.
 */
import { createServer, type Server } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Browser, BrowserContext, Locator, Page } from "playwright";
import { MockRelay } from "../../../core/src/test-support/mockRelay.js";
import { startMockUnlock, type MockUnlock } from "../pay/mockUnlock.js";
import { liveHeaders } from "./liveHeaders.js";
import { askedToPay } from "./askedToPay.js";

const DIST = process.env.BITLOGIN_PANEL_DIST ?? fileURLToPath(new URL("../../../demo/dist/", import.meta.url));
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml" };
const SITE = "https://portal.bitblocks.network";
const PULSE = "https://pulse.bitblocks.network";

let playwright: typeof import("playwright") | null = null;
try {
  playwright = await import("playwright");
  if (!existsSync(playwright.chromium.executablePath())) playwright = null;
} catch {
  playwright = null;
}

/** An application of the family, whose visitor is the family's guest. `#more` wants one kind more. */
const sitePage = (at: string) => `<!doctype html><meta charset="utf-8"><title>a site</title><button id="in">Sign in with BitLogin</button><script type="module">
  import { createBitLoginClient } from "/vendor/bitlogin/bitlogin-client.js";
  const sign = location.hash === "#more" ? [1, 7, 30078] : [1, 30078];
  const c = window.c = createBitLoginClient({ at: "${at}", permissions: { name: "A site", sign, appData: ["test-site/"], read: [30078] }, family: "https://*.bitblocks.network", guest: true });
  await c.ready();
  document.getElementById("in").onclick = () => { window.pressed = c.signIn(); };
  window.up = true;
</script>`;

/** A throwaway account, made in BitLogin's own widget. */
const create = async (w: Locator, name: string) => {
  await w.locator('[data-action="goto-create"]').click();
  await w.locator('form[data-form="create-name"] input[name="loginName"]').fill(`${name}-${Date.now().toString(36)}`);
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

describe.skipIf(!playwright)("a site allowed before, whose browser didn't keep it", () => {
  let relays: MockRelay[] = [];
  let unlock: MockUnlock;
  let server: Server;
  let at = "";
  let browser: Browser;
  let context: BrowserContext;

  beforeAll(async () => {
    relays = await Promise.all([MockRelay.start(), MockRelay.start(), MockRelay.start()]);
    const list = relays.map((r) => r.url).join(",");
    unlock = await startMockUnlock({ invoice: () => "", paid: () => false }, { sandbox: true });
    server = createServer(async (req, res) => {
      const url = new URL(req.url ?? "/", "http://localhost");
      const relative = url.pathname.endsWith("/") ? `${url.pathname}index.html` : url.pathname;
      const file = join(DIST, normalize(relative).replace(/^(\.\.[/\\])+/u, ""));
      if (!existsSync(file)) return void res.writeHead(404).end();
      let body: Buffer | string = await readFile(file);
      if (relative === "/demo.html") body = body.toString("utf8").replace('<bitlogin-auth id="bitlogin-widget">', `<bitlogin-auth id="bitlogin-widget" vault-relays="${list}" discovery-relays="${list}">`);
      if (["/connect/index.html", "/signer/index.html", "/sites/index.html"].includes(relative)) body = body.toString("utf8").replace('<html lang="en">', `<html lang="en" data-vault-relays="${list}" data-discovery-relays="${list}" data-listing-relays="${list}" data-unlock-service="${unlock.named}">`);
      res.writeHead(200, { ...liveHeaders(url.pathname), "content-type": MIME[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" }).end(body);
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    at = `http://localhost:${(server.address() as { port: number }).port}`;
    // One --disable-features of our own takes the place of Playwright's list, so a site's frames are kept apart from
    // BitLogin's own pages, as in people's browsers.
    browser = await playwright!.chromium.launch({ args: ["--disable-features=LocalNetworkAccessChecks"] });
    context = await browser.newContext({ serviceWorkers: "block" });
    // Every line BitLogin's window says, kept in the window: its last one stands for a second, and then the window is gone.
    await context.addInitScript(() => {
      const said: string[] = ((window as any).said = []);
      new MutationObserver(() => {
        const now = document.getElementById("status")?.textContent?.trim();
        if (now && now !== said.at(-1)) said.push(now);
      }).observe(document, { childList: true, characterData: true, subtree: true });
    });
    await context.route(/^https:\/\/[a-z]+\.bitblocks\.network\//u, (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.startsWith("/vendor/bitlogin/")) return route.fulfill({ status: 200, contentType: "text/javascript; charset=utf-8", body: readFileSync(join(DIST, normalize(path))) });
      return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", headers: { "cache-control": "no-store" }, body: sitePage(at) });
    });
    const account = await context.newPage();
    await account.goto(`${at}/demo.html`, { waitUntil: "domcontentloaded" });
    await create(account.locator("bitlogin-auth"), "again");
    await account.locator("bitlogin-auth .pubkey").waitFor({ timeout: 120_000 });
    await account.close();
  }, 240_000);

  afterAll(async () => {
    await browser?.close();
    server?.close();
    await unlock?.close();
    await Promise.all(relays.map((r) => r.close()));
  });

  const open = async (url: string) => {
    const page = await context.newPage();
    await page.goto(url);
    await page.waitForFunction(() => (window as any).up === true, null, { timeout: 60_000 });
    return page;
  };
  const press = async (page: Page) => {
    await page.bringToFront();
    const [win] = await Promise.all([context.waitForEvent("page"), page.locator("#in").click()]);
    return win;
  };
  const signedIn = (page: Page) => page.waitForFunction(() => (window as any).c.state().signedIn === true, null, { timeout: 30_000 });
  /** Everything the site's BitLogin frame keeps, gone, and the site's tab closed: as after its last tab in such a browser. */
  const lose = async (page: Page) => {
    const frame = page.frames().find((f) => f.url().startsWith(`${at}/signer/`))!;
    const gone = await frame.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((ok, no) => {
        const r = indexedDB.open("bitlogin");
        r.onsuccess = () => ok(r.result);
        r.onerror = () => no(r.error);
      });
      const names = [...db.objectStoreNames];
      const t = db.transaction(names, "readwrite");
      let had = 0;
      for (const name of names) {
        const store = t.objectStore(name);
        store.count().onsuccess = (e) => (had += (e.target as IDBRequest<number>).result);
        store.clear();
      }
      await new Promise((ok, no) => ((t.oncomplete = ok), (t.onerror = no)));
      db.close();
      localStorage.clear();
      return had;
    });
    expect(gone, "the frame had something to lose").toBeGreaterThan(0);
    await page.close();
  };
  /** The whole question, put and pressed. */
  const allowInFull = async (page: Page, family = true) => {
    const win = await press(page);
    await win.locator("#allow-app").waitFor({ state: "visible", timeout: 60_000 });
    await win.waitForTimeout(1500);
    await win.locator(family ? "#allow-app-family" : "#allow-app").click();
    await signedIn(page);
    if (!win.isClosed()) await win.waitForEvent("close", { timeout: 15_000 });
  };
  /** What the site's signer says it holds for a listing, asked as a client asks it, with no question put. */
  const have = (page: Page, listing: string) =>
    page.evaluate(
      ({ l, origin }) =>
        new Promise<string>((ok) => {
          const id = crypto.randomUUID();
          addEventListener("message", (e) => e.origin === origin && e.data?.id === id && ok(e.data.t));
          for (const f of document.querySelectorAll("iframe")) if (f.src.startsWith(`${origin}/signer/`)) f.contentWindow!.postMessage({ nswp: "nswp-signer", v: 1, id, t: "have", listing: l }, origin);
        }),
      { l: listing, origin: at }
    );
  const list = async () => {
    const page = await context.newPage();
    await page.goto(`${at}/sites/`, { waitUntil: "domcontentloaded" });
    const raw = await page.evaluate(() => JSON.parse(localStorage.getItem("bitlogin:allowed-sites:v1") ?? "[]") as { site: string; at: number }[]);
    await page.close();
    return raw;
  };
  /** Pressed again: the window shows no question, says why, signs the site in with a tick, and closes by itself (§SW22). */
  const again = async (page: Page) => {
    const win = await press(page);
    const { said, asked, tick } = await win
      .waitForFunction(
        () => {
          const lines = (window as any).said as string[] | undefined;
          if (!lines?.at(-1)?.startsWith("Signed in as ")) return null;
          return { said: lines, asked: !document.getElementById("ask-app")!.hidden, tick: !document.getElementById("ended")!.hidden && !document.getElementById("ended-tick")!.hasAttribute("hidden") };
        },
        null,
        { timeout: 60_000 }
      )
      .then(async (h) => (await h.jsonValue())!);
    expect({ asked, tick }).toEqual({ asked: false, tick: true });
    await signedIn(page);
    if (!win.isClosed()) await win.waitForEvent("close", { timeout: 15_000 });
    return said;
  };
  /** What the first test buys at SITE. */
  let bought = "";
  const inFull = async (page: Page) => {
    const win = await press(page);
    await win.locator("#allow-app").waitFor({ state: "visible", timeout: 60_000 });
    expect(await page.evaluate(() => (window as any).c.state().signedIn)).toBe(false);
    await win.close();
  };

  it("signs in again with the press at the site alone, as the same account and with the date it was allowed on", async () => {
    let page = await open(SITE);
    await allowInFull(page);
    const who = await page.evaluate(() => (window as any).c.state().pubkey);
    const before = await list();
    // And they buy there: the first thing this account ever bought.
    const lamp = unlock.listing({ d: "a-lamp", priceSats: 500, title: "A lamp" });
    bought = lamp.coordinate;
    await Promise.all(
      relays.map(
        ({ url }) =>
          new Promise<void>((ok, no) => {
            const socket = new WebSocket(url);
            socket.onerror = () => no(new Error("the stand-in relay refused a connection"));
            socket.onopen = () => socket.send(JSON.stringify(["EVENT", lamp.event]));
            socket.onmessage = () => (socket.close(), ok());
          })
      )
    );
    expect(await have(page, lamp.coordinate)).toBe("none");
    await page.evaluate((l) => {
      const button = document.body.appendChild(document.createElement("button"));
      button.id = "buy";
      button.onclick = () => void (window as any).c.buy(l);
    }, lamp.coordinate);
    const [shop] = await Promise.all([context.waitForEvent("page"), page.locator("#buy").click()]);
    await askedToPay(shop).waitFor({ state: "visible", timeout: 60_000 });
    await shop.waitForTimeout(1500);
    await shop.locator("#shop-yes").click();
    await expect.poll(() => have(page, lamp.coordinate), { timeout: 60_000 }).toBe("receipt");
    // This browser knows from the purchase itself that the account holds something: the next site they allow is handed it,
    // with nobody made to wait on a relay who has bought nothing.
    const own = await context.newPage();
    await own.goto(`${at}/sites/`, { waitUntil: "domcontentloaded" });
    expect(await own.evaluate((me) => localStorage.getItem(`bitlogin:has-receipts:v1:${me}`), who)).toBe("1");
    await own.close();
    if (!shop.isClosed()) await shop.waitForEvent("close", { timeout: 30_000 });
    expect(before.map((e) => e.site).sort()).toEqual(["https://*.bitblocks.network", SITE]);
    await lose(page);

    page = await open(SITE);
    expect(await page.evaluate(() => (window as any).c.state())).toMatchObject({ signedIn: false, guest: true });
    // Why nothing is asked is said while it is checked; the ending names only who they are.
    const said = await again(page);
    expect(said.at(-2)).toMatch(/^You allowed this site on .+, but this browser didn't keep it\. Checking that it still stands for [^ ]+\.$/u);
    expect(said.at(-1)).toMatch(/^Signed in as [^ ]+\.$/u);
    expect(await page.evaluate(() => (window as any).c.state())).toMatchObject({ signedIn: true, remembered: true, pubkey: who });
    // What they bought there is known again, and isn't offered for sale a second time.
    await expect.poll(() => have(page, lamp.coordinate), { timeout: 30_000 }).toBe("receipt");
    // Nothing new was allowed: the list is as it was. And it is kept, as before: a new tab is signed in.
    expect(await list()).toEqual(before);
    const beside = await open(SITE);
    await signedIn(beside);
    await beside.close();
    await lose(page);
  }, 240_000);

  it("puts the whole question where more is wanted, and at another address of the family", async () => {
    const more = await open(`${SITE}/#more`);
    await inFull(more);
    await more.close();
    const other = await open(PULSE);
    await inFull(other);
    await other.close();
  }, 180_000);

  it("still goes on with the one press where one relay of three takes the question and never answers, within five seconds", async () => {
    relays[2]!.stalled = true;
    try {
      const page = await open(SITE);
      const win = await press(page);
      // From "Checking" to the answer, as the person sees it.
      const words = (part: string) => win.waitForFunction((p) => document.getElementById("status")?.textContent?.includes(p), part, { timeout: 60_000, polling: 50 });
      await words("Checking that it still stands");
      const began = Date.now();
      // Named at once, not by the start of a key, though the profile isn't read yet.
      expect(await win.locator("#status").textContent()).toMatch(/still stands for again-[a-z0-9]+\.$/u);
      await words("Signed in as");
      const took = Date.now() - began;
      console.log(`one silent relay: checked in ${took} ms`);
      expect(took).toBeLessThan(5000);
      await signedIn(page);
      if (!win.isClosed()) await win.waitForEvent("close", { timeout: 15_000 });
      await lose(page);
    } finally {
      relays[2]!.stalled = false;
    }
  }, 180_000);

  it("puts the whole question where all relays but one say nothing", async () => {
    relays[1]!.stalled = relays[2]!.stalled = true;
    try {
      const page = await open(SITE);
      await inFull(page);
      await page.close();
    } finally {
      relays[1]!.stalled = relays[2]!.stalled = false;
    }
  }, 180_000);

  it("puts the whole question where relays can't say that it still stands", async () => {
    // Every relay takes the question and never answers it.
    for (const relay of relays) relay.eoseDelayMs = 600_000;
    try {
      const page = await open(SITE);
      await inFull(page);
      await page.close();
    } finally {
      for (const relay of relays) relay.eoseDelayMs = 0;
    }
  }, 180_000);

  it("puts the whole question after the person signed out there, until they allow it again", async () => {
    let page = await open(SITE);
    await again(page);
    await page.evaluate(() => (window as any).c.signOut());
    await page.waitForFunction(() => (window as any).c.state().signedIn === false, null, { timeout: 30_000 });
    await inFull(page);
    await page.close();
    page = await open(SITE);
    await inFull(page);
    // What they bought is still being looked up when the tick comes, and is handed over all the same.
    for (const relay of relays) relay.eoseDelayMs = 400;
    try {
      await allowInFull(page);
      await expect.poll(() => have(page, bought), { timeout: 30_000 }).toBe("receipt");
    } finally {
      for (const relay of relays) relay.eoseDelayMs = 0;
    }
    await lose(page);
  }, 240_000);

  it("puts the whole question where another account is signed in now, and goes on with the first once it is the one again", async () => {
    const other = await open(PULSE);
    const adding = await press(other);
    await adding.locator("#switch-app").click();
    await adding.locator("#accounts [data-pubkey]").first().waitFor({ timeout: 30_000 });
    const first = (await adding.locator("#accounts [data-pubkey]").first().getAttribute("data-pubkey"))!;
    await adding.locator("#add-account").click();
    await create(adding.locator("#widget-slot bitlogin-auth"), "second");
    await adding.locator("#allow-app").waitFor({ state: "visible", timeout: 120_000 });
    await adding.close();
    await other.close();

    const page = await open(SITE);
    const win = await press(page);
    await win.locator("#allow-app").waitFor({ state: "visible", timeout: 60_000 });
    expect(await page.evaluate(() => (window as any).c.state().signedIn)).toBe(false);
    // Back to the first by their own choice: the question is put for it, and left unanswered.
    await win.locator("#switch-app").click();
    await win.locator(`#accounts [data-pubkey="${first}"]`).click();
    await win.locator("#allow-app").waitFor({ state: "visible", timeout: 60_000 });
    await win.close();
    // Two are kept here now. The one signed in is the one that allowed this site.
    await again(page);
    expect(await page.evaluate(() => (window as any).c.state().pubkey)).toBe(first);
    await lose(page);
  }, 300_000);

  it("puts the whole question once it was taken back, though this browser's list still has it", async () => {
    // The list as it was before the take-back, as in a browser that hasn't heard of one made elsewhere.
    const kept = await list();
    const page = await context.newPage();
    await page.goto(`${at}/sites/`, { waitUntil: "domcontentloaded" });
    await page.locator(`#sites li[data-site="${SITE}"] button`, { hasText: "Take it back" }).click();
    await page.waitForFunction((site) => !(JSON.parse(localStorage.getItem("bitlogin:allowed-sites:v1") ?? "[]") as { site: string }[]).some((e) => e.site === site), SITE, { timeout: 60_000 });
    await page.evaluate((was) => localStorage.setItem("bitlogin:allowed-sites:v1", JSON.stringify(was)), kept);
    await page.close();
    const site = await open(SITE);
    await inFull(site);
    await site.close();
  }, 180_000);

  it("puts the whole question where two accounts were allowed there: which one is for the person to say", async () => {
    // The first, anew: it was taken back above.
    let page = await open(SITE);
    await allowInFull(page);
    const first = await page.evaluate(() => (window as any).c.state().pubkey);
    await lose(page);
    // Then the second, chosen in the window of another application: never allowed, and two are kept, so it opens with the
    // accounts to choose from.
    const other = await open(PULSE);
    const choosing = await press(other);
    await choosing.locator(`#accounts [data-pubkey]:not([data-pubkey="${first}"])`).click();
    await choosing.locator("#allow-app").waitFor({ state: "visible", timeout: 60_000 });
    await choosing.close();
    await other.close();
    page = await open(SITE);
    await allowInFull(page);
    expect(await page.evaluate(() => (window as any).c.state().pubkey)).not.toBe(first);
    expect((await list()).filter((e) => e.site === SITE)).toHaveLength(2);
    await lose(page);
    page = await open(SITE);
    await inFull(page);
    await page.close();
  }, 300_000);
});
