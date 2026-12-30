/**
 * BitLogin's own storage inside other sites, by the person's choice (2026-12-09, docs/storage-access.md, step 1).
 * BitLogin's own address, a world on another site, and a client showing the panel on a third, with stand-in relays
 * and one throwaway account:
 * - where the browser allows it (Chrome as it ships), with no press (the owner, 2026-12-09: "No press"), a world's
 *   frame tells the world who the visitor is, by key and name, and lets it do nothing as them (SA8);
 * - where it blocks it, the panel's "Stay signed in across worlds" is the one press, and nothing is told before it;
 * - a world allowed while blocked is still allowed after: its grant carried into BitLogin's own storage, once (SA6);
 * - the panel's own sign-in is carried too, at the press or once the browser allows it;
 * - where nothing can be kept, the panel asks for BitLogin's own storage first; given it, the panel goes on; refused,
 *   the next press opens BitLogin's window (SA-D3).
 * Runs where Playwright's full Chromium is installed (the headless shell gives a frame no storage handle).
 */
import { createServer, type IncomingMessage, type ServerResponse, type Server } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BrowserContext, Page } from "playwright";
import { startMockBlossom } from "../drive/mockBlossom.js";
import { MockRelay } from "../../../core/src/test-support/mockRelay.js";
import { verifyNostrEvent } from "../../../core/src/nostr/event.js";
import { createHash } from "node:crypto";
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

/** BitLogin's own widget at its own address, with the stand-in relays. */
const ownPage = (relays: string) => `<!doctype html><meta charset="utf-8"><title>BitLogin's own widget</title>
<bitlogin-auth vault-relays="${relays}" discovery-relays="${relays}"></bitlogin-auth>
<script type="module" src="/vendor/bitlogin/bitlogin.js"></script>`;

/** A world: BitLogin's signer frame, and a way to ask it for its state. */
const worldPage = (signIn: string) => `<!doctype html><meta charset="utf-8"><title>a world</title>
<iframe id="signer" src="${signIn}/signer/" style="width:1px;height:1px;border:0"></iframe>
<script type="module">
  const SIGNIN = "${signIn}";
  window.replies = [];
  addEventListener("message", (e) => { if (e.origin === SIGNIN && e.data && e.data.nswp === "nswp-signer") window.replies.push(e.data); });
  let n = 0;
  window.ask = (m) => {
    const id = "q" + ++n;
    document.getElementById("signer").contentWindow.postMessage({ nswp: "nswp-signer", v: 1, id, ...m }, SIGNIN);
    return id;
  };
  // BitLogin's window, from a press, as a world's kit opens it.
  window.openBitLogin = () => !!window.open(SIGNIN + "/connect/", "nswp-connect", "popup,width=460,height=660");
</script>`;

/** A client as BitPortal's shell: the panel, and what it says. */
const shellPage = (signIn: string) => `<!doctype html><meta charset="utf-8"><title>a shell</title><div id="slot"></div>
<script type="module">
  const SIGNIN = "${signIn}";
  window.said = [];
  addEventListener("message", (e) => { if (e.origin === SIGNIN && e.data && e.data.bitlogin === "bitlogin-panel") window.said.push({ t: e.data.t, at: Date.now() }); });
  window.say = (m) => document.getElementById("panel").contentWindow.postMessage({ bitlogin: "bitlogin-panel", v: 1, ...m }, SIGNIN);
  window.show = (mode) => {
    window.said = [];
    const panel = document.createElement("iframe");
    panel.id = "panel";
    panel.allow = "publickey-credentials-get " + SIGNIN + "; publickey-credentials-create " + SIGNIN;
    panel.src = SIGNIN + "/connect/panel/";
    panel.style.cssText = "width:420px;height:700px;border:0";
    document.getElementById("slot").replaceChildren(panel);
    const again = setInterval(() => {
      if (window.said.some((m) => m.t === "ready")) return clearInterval(again);
      window.say({ t: "hello", mode });
    }, 50);
  };
</script>`;

describe.skipIf(!playwright)("BitLogin's own storage inside other sites, by the person's choice", () => {
  let relaySet: MockRelay[];
  let relays = "";
  const servers: Server[] = [];
  let signIn = "";
  let world = "";
  let shell = "";
  let shell2 = "";
  /** BitLogin's second address, as login.bitportal.network is: the same build, bringing sign-ins from the first. */
  let newIn = "";

  const serve = async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", "http://x");
    const html = (body: string) => void res.writeHead(200, { "content-type": MIME[".html"]!, "cache-control": "no-store" }).end(body);
    if (url.pathname === "/world.html") return html(worldPage(signIn));
    if (url.pathname === "/shell.html") return html(shellPage(signIn));
    if (url.pathname === "/shell-new.html") return html(shellPage(newIn));
    if (url.pathname === "/connect/widget-test.html") return html(ownPage(relays));
    const relative = url.pathname.endsWith("/") ? `${url.pathname}index.html` : url.pathname;
    const file = join(DIST, normalize(relative).replace(/^(\.\.[/\\])+/u, ""));
    if (!existsSync(file)) return void res.writeHead(404).end();
    let body: Buffer | string = await readFile(file);
    if (["/connect/index.html", "/connect/panel/index.html", "/signer/index.html", "/pair/index.html", "/headset/index.html"].includes(relative)) {
      const bring = req.headers.host && newIn.endsWith(`//${req.headers.host}`) ? ` data-bring-from="${signIn}"` : "";
      body = body.toString("utf8").replace('<html lang="en">', `<html lang="en" data-vault-relays="${relays}" data-discovery-relays="${relays}"${bring}>`);
    }
    res.writeHead(200, { ...liveHeaders(url.pathname), "content-type": MIME[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" }).end(body);
  };
  /** Each its own site: BitLogin at localhost, the world and the shell at two loopback addresses. */
  const listen = (host: string) =>
    new Promise<string>((done) => {
      const server = createServer((req, res) => void serve(req, res));
      servers.push(server);
      server.listen(0, host === "localhost" ? "127.0.0.1" : host, () => done(`http://${host}:${(server.address() as { port: number }).port}`));
    });

  beforeAll(async () => {
    relaySet = await Promise.all([MockRelay.start(), MockRelay.start(), MockRelay.start()]);
    relays = relaySet.map((r) => r.url).join(",");
    signIn = await listen("localhost");
    world = await listen("127.0.0.1");
    shell = await listen("127.0.0.2");
    shell2 = await listen("127.0.0.3");
    newIn = await listen("127.0.0.4");
  }, 60_000);

  afterAll(async () => {
    for (const s of servers) s.close();
    await Promise.all((relaySet ?? []).map((r) => r.close()));
  });

  /**
   * Chromium as it ships: Playwright turns storage partitioning off by default (its ThirdPartyStoragePartitioning in
   * the one --disable-features it passes), which would let every frame share BitLogin's own storage and test nothing.
   * The same switch is passed without it, read from Playwright's own launch so nothing else differs.
   */
  let partitioned: { ignoreDefaultArgs: string[]; args: string[] } | null = null;
  const launch = async (/** A public-name page framing BitLogin here: the browser's local-network check off, as the other e2e do. */ publicPage = false) => {
    if (!partitioned) {
      const probe = await playwright!.chromium.launchServer({ channel: "chromium" });
      const cmdline = readFileSync(`/proc/${probe.process().pid}/cmdline`, "utf8").split(/[\0 ]/u);
      await probe.close();
      const off = cmdline.find((a) => a.startsWith("--disable-features="));
      if (!off || !off.includes("ThirdPartyStoragePartitioning")) throw new Error(`Playwright's switches changed: ${off}`);
      const kept = off.slice("--disable-features=".length).split(",").filter((f) => f !== "ThirdPartyStoragePartitioning");
      partitioned = { ignoreDefaultArgs: [off], args: [`--disable-features=${kept.join(",")}`] };
    }
    if (!publicPage) return playwright!.chromium.launch({ channel: "chromium", ...partitioned });
    const off = partitioned.args[0]!;
    return playwright!.chromium.launch({ channel: "chromium", ignoreDefaultArgs: partitioned.ignoreDefaultArgs, args: [`${off}${off.endsWith("=") ? "" : ","}LocalNetworkAccessChecks`] });
  };
  /**
   * Google Chrome itself, where it is installed (2026-12-11): there, with third-party cookies allowed, BitLogin's frame
   * is given its handle with no press, and starts its worker as the handle's SharedWorker. This Chromium refuses it.
   */
  const CHROME = "/opt/google/chrome/chrome";
  const launchChrome = async (cookies: "allowed" | "blocked") => {
    await launch();
    return playwright!.chromium.launch({
      channel: "chrome",
      ignoreDefaultArgs: partitioned!.ignoreDefaultArgs,
      args: [...partitioned!.args, ...(cookies === "blocked" ? ["--test-third-party-cookie-phaseout"] : [])]
    });
  };
  /** BitLogin's window, opened by the world: what it says once it has looked for the world's frame. */
  const windowFinds = async (context: BrowserContext, page: Page) => {
    const popup = context.waitForEvent("page");
    await page.evaluate((at) => void window.open(`${at}/connect/index.html`, "bitlogin-connect", "popup"), signIn);
    const win = await popup;
    const said = async () => `${await win.locator("#status").innerText()} ${await win.locator("#ended").innerText()}`;
    await expect.poll(said, { timeout: 60_000 }).toMatch(/asking to sign notes as you|lost the site that opened this/u);
    return said();
  };

  /** The world's signer frame's state, asked once it is ready. */
  const worldState = async (page: Page) => {
    await page.goto(`${world}/world.html`);
    await page.waitForFunction(() => (window as any).replies.some((r: { t: string }) => r.t === "ready"), undefined, { timeout: 30_000 });
    const id = await page.evaluate(() => (window as any).ask({ t: "state" }) as string);
    await page.waitForFunction((i) => (window as any).replies.some((r: { id?: string }) => r.id === i), id, { timeout: 30_000 });
    return page.evaluate((i) => (window as any).replies.find((r: { id?: string }) => r.id === i), id) as Promise<Record<string, unknown>>;
  };

  /** A throwaway account, made in the widget given. */
  const create = async (w: import("playwright").Locator) => {
    await w.locator('[data-action="goto-create"]').first().click({ timeout: 60_000 });
    await w.locator('form[data-form="create-name"] input[name="loginName"]').fill(`across-${Date.now().toString(36)}`);
    await w.locator('form[data-form="create-name"] button[type="submit"]').click();
    await expect.poll(() => w.locator("#generatedPassword").inputValue(), { timeout: 30_000 }).not.toBe("");
    await w.locator("#saved-check").check();
    await w.locator('form[data-form="create-credential"] button[type="submit"]').click();
    await w.locator(".phrase-word").first().waitFor({ timeout: 120_000 });
    const words = (await w.locator(".phrase-word").allTextContents()).map((c) => c.replace(/^\s*\d+\.\s*/u, "").trim());
    await w.locator('[data-action="goto-verify-phrase"]').click();
    const inputs = w.locator('form[data-form="verify-phrase"] input');
    await inputs.first().waitFor({ timeout: 30_000 });
    for (let i = 0; i < (await inputs.count()); i++) await inputs.nth(i).fill(words[Number((await inputs.nth(i).getAttribute("name"))!.replace("confirm-", ""))]!);
    await w.locator('form[data-form="verify-phrase"] button[type="submit"]').click();
    await w.locator(".pubkey").waitFor({ timeout: 120_000 });
    return (await w.locator(".pubkey").innerText()).trim();
  };
  const makeAccount = async (context: BrowserContext) => {
    const own = await context.newPage();
    await own.goto(`${signIn}/connect/widget-test.html`);
    await create(own.locator("bitlogin-auth"));
    const me = await own.evaluate(() => (window as any).bitlogin.activeSession().publicKey as string);
    await own.close();
    return me;
  };

  const showPanel = async (page: Page, mode: string, at = shell) => {
    await page.goto(`${at}/shell.html`);
    await page.evaluate((m) => (window as any).show(m), mode);
    await page.waitForFunction(() => (window as any).said.some((m: { t: string }) => m.t === "ready"), undefined, { timeout: 60_000 });
    return page.frameLocator("#panel");
  };

  /**
   * A browser that blocks third-party storage (Brave, Chrome so set), stood in: BitLogin's frames are told they have
   * no access, and given it, for their top-level site, only at a press inside them, or where the test grants it for
   * that site (the browser's own grant, or BitBrowser carrying one). This Chromium can't be set to block it itself.
   */
  const blocking = async (context: BrowserContext) => {
    const granted = new Set<string>();
    await context.exposeBinding("__saGranted", ({ page }) => granted.has(new URL(page.url()).origin));
    await context.exposeBinding("__saGrant", ({ page }) => void granted.add(new URL(page.url()).origin));
    await context.addInitScript((bitlogin) => {
      if (location.origin !== bitlogin || window.top === window) return;
      const w = window as any;
      const real = Document.prototype.requestStorageAccess;
      Document.prototype.hasStorageAccess = async () => (await w.__saGranted()) === true;
      const query = navigator.permissions.query.bind(navigator.permissions);
      navigator.permissions.query = (async (d: PermissionDescriptor) => (d && d.name === ("storage-access" as PermissionName) ? { state: (await w.__saGranted()) ? "granted" : "prompt" } : query(d))) as never;
      Document.prototype.requestStorageAccess = async function (this: Document, types?: unknown) {
        if (!(await w.__saGranted())) {
          if (!navigator.userActivation.isActive) throw new DOMException("Not allowed.", "NotAllowedError");
          await w.__saGrant();
        }
        return (real as any).call(this, types);
      } as never;
    }, signIn);
    return { grant: (origin: string) => void granted.add(origin) };
  };

  const signRefused = async (page: Page) => {
    const id = await page.evaluate(() => (window as any).ask({ t: "sign", event: { kind: 1, content: "hello", tags: [], created_at: Math.floor(Date.now() / 1000) } }) as string);
    await page.waitForFunction((i) => (window as any).replies.some((r: { id?: string }) => r.id === i), id, { timeout: 30_000 });
    return (await page.evaluate((i) => (window as any).replies.find((r: { id?: string }) => r.id === i), id)).t === "refused";
  };

  it("runs in a browser that keeps a framed site's storage apart, as Chrome does", async () => {
    const browser = await launch();
    try {
      const context = await browser.newContext();
      const own = await context.newPage();
      await own.goto(`${signIn}/connect/widget-test.html`);
      await own.evaluate(() => localStorage.setItem("sa-partition-check", "own"));
      const page = await context.newPage();
      await page.goto(`${world}/world.html`);
      const sf = page.frames().find((f) => f.url().startsWith(`${signIn}/signer/`))!;
      await sf.waitForLoadState();
      expect(await sf.evaluate(() => localStorage.getItem("sa-partition-check"))).toBeNull();
    } finally {
      await browser.close();
    }
  }, 120_000);

  /** One request from the world, and the frame's answer to it. */
  const askWorld = async (page: Page, message: Record<string, unknown>) => {
    const id = await page.evaluate((m) => (window as any).ask(m) as string, message);
    await page.waitForFunction((i) => (window as any).replies.some((r: { id?: string }) => r.id === i), id, { timeout: 60_000 });
    return { id, reply: (await page.evaluate((i) => (window as any).replies.find((r: { id?: string }) => r.id === i), id)) as Record<string, unknown> };
  };
  /** The answer to a request the frame put to the person, once BitLogin's page has been answered. */
  const laterReply = async (page: Page, id: string) => {
    await page.waitForFunction((i) => (window as any).replies.some((r: { id?: string; t?: string }) => r.id === i && r.t !== "asking"), id, { timeout: 60_000 });
    return (await page.evaluate((i) => (window as any).replies.filter((r: { id?: string; t?: string }) => r.id === i && r.t !== "asking").at(-1), id)) as Record<string, unknown>;
  };
  const note = (content: string) => ({ t: "sign", event: { kind: 1, content, tags: [], created_at: Math.floor(Date.now() / 1000) } });

  it("signed in means signed in (docs/no-allow.md): with no press where the browser allows it, a world acts as the visitor; a note asks on BitLogin's page the first time; a no is for that ask only, and the first yes stands for the world (the owner, 2026-12-16); /sites/ takes that back", async () => {
    const browser = await launch();
    try {
      const context = await browser.newContext();
      const me = await makeAccount(context);
      const page = await context.newPage();
      // No Allow: the world holds the account signed in to BitLogin itself, and nothing was kept for it.
      const state = await worldState(page);
      expect(state).toMatchObject({ unlocked: true, pubkey: me, remembered: false, stays: true });
      expect(state.known).toBeUndefined();
      // A reaction: no question.
      const reaction = await askWorld(page, { t: "sign", event: { kind: 7, content: "+", tags: [], created_at: Math.floor(Date.now() / 1000) } });
      expect(reaction.reply).toMatchObject({ t: "signed", event: { kind: 7, pubkey: me } });
      // A note: "are you sure?" on BitLogin's own page, never the world's. Nothing is signed until the press.
      const confirmPage = async () => {
        const popup = context.waitForEvent("page");
        await page.evaluate((at) => void window.open(`${at}/connect/index.html`, "bitlogin-connect", "popup"), signIn);
        const win = await popup;
        await win.locator("#confirm").waitFor({ state: "visible", timeout: 60_000 });
        return win;
      };
      // No: for that ask only. The next note asks again.
      const refused = await askWorld(page, note("zero"));
      expect(refused.reply.t).toBe("asking");
      const noWin = await confirmPage();
      await noWin.waitForTimeout(1000);
      await noWin.locator("#confirm-no").click();
      expect((await laterReply(page, refused.id)).t).not.toBe("signed");
      await noWin.close().catch(() => undefined);
      const first = await askWorld(page, note("one"));
      expect(first.reply.t).toBe("asking");
      const win = await confirmPage();
      expect(await win.locator("#confirm-title").innerText()).toBe("Post this note?");
      expect(await win.locator("#confirm-site").innerText()).toBe(world);
      expect(await win.locator("#confirm-lines").innerText()).toContain('"one"');
      expect(await win.locator("#confirm-yes").innerText()).toBe("Post it");
      // No checkbox: what the yes means is said plainly under the buttons.
      expect(await win.locator('#confirm input[type="checkbox"]').count()).toBe(0);
      expect(await win.locator("#confirm-standing").innerText()).toBe("This world can then post and follow as you without asking again. You can take it back in your sites list.");
      await win.waitForTimeout(1000);
      await win.locator("#confirm-yes").click();
      expect(await laterReply(page, first.id)).toMatchObject({ t: "signed", event: { kind: 1, content: "one", pubkey: me } });
      // The first yes stands: the next note in this world goes with no question, and after a reload too.
      expect((await askWorld(page, note("two"))).reply).toMatchObject({ t: "signed", event: { kind: 1, content: "two" } });
      await worldState(page);
      expect((await askWorld(page, note("three"))).reply).toMatchObject({ t: "signed", event: { kind: 1, content: "three" } });
      // BitLogin's /sites/ lists the world, and Ask again puts the question back.
      const sites = await context.newPage();
      await sites.goto(`${signIn}/sites/`);
      const row = sites.locator(`#no-ask-list li[data-site="${world}"]`);
      await row.waitFor({ timeout: 60_000 });
      await row.locator("button", { hasText: "Ask again" }).click();
      await sites.locator("#said").filter({ hasText: "asks again" }).waitFor({ timeout: 30_000 });
      await worldState(page);
      expect((await askWorld(page, note("four"))).reply.t).toBe("asking");
      // Nothing to press for the storage either: the panel is on BitLogin's own storage already, and offers no button.
      const panel = await showPanel(page, "account");
      await panel.locator("#account-slot bitlogin-auth .pubkey").waitFor({ timeout: 120_000 });
      expect(await panel.locator("#across").isVisible()).toBe(false);
    } finally {
      await browser.close();
    }
  }, 600_000);

  it("what a world has signed as the visitor is counted across page loads, frames and a sign-out of its own; and ten loads in a row each know them (2026-12-22)", async () => {
    const browser = await launch();
    try {
      const context = await browser.newContext();
      const me = await makeAccount(context);
      const page = await context.newPage();
      const react = async () => (await askWorld(page, { t: "sign", event: { kind: 7, content: "+", tags: [], created_at: Math.floor(Date.now() / 1000) } })).reply;
      const pass = async () => (await askWorld(page, { t: "pass", session: "ab".repeat(32) })).reply;
      const began = Date.now();
      // Ten loads, as somebody walking in and out: signed in each time, and a pass each time.
      for (let load = 1; load <= 10; load++) {
        expect(await worldState(page), `load ${load}`).toMatchObject({ unlocked: true, pubkey: me });
        expect(await pass(), `load ${load}`).toMatchObject({ t: "signed", event: { kind: 27300, pubkey: me } });
      }
      // Three reactions, each on a page loaded afresh.
      for (let load = 1; load <= 3; load++) {
        await worldState(page);
        expect(await react(), `reaction ${load}`).toMatchObject({ t: "signed", event: { kind: 7, pubkey: me } });
      }
      // Then no more, and the world is told it was too often: after a load, and after it signed itself out.
      const signOut = () => page.evaluate(() => void (window as any).ask({ t: "lock" }));
      for (const again of ["loaded again", "signed out of by the world, and loaded again"]) {
        if (again !== "loaded again") {
          await signOut();
          await page.waitForTimeout(500);
        }
        expect(await worldState(page), again).toMatchObject({ unlocked: true, pubkey: me });
        const more = [await react(), await pass()];
        // Counted by the minute: said only where this ran within one.
        expect(Date.now() - began, "the test itself took over a minute").toBeLessThan(60_000);
        expect(more, again).toEqual([expect.objectContaining({ t: "refused", why: "slow" }), expect.objectContaining({ t: "refused", why: "slow" })]);
      }
      // Then allowed, by the person: what it was allowed has a count of its own, ten passes a minute. Ten loads
      // more, as through doors or in a room loaded again, and never a refusal; the one after is told it was too often.
      const popup = context.waitForEvent("page", { timeout: 60_000 });
      await page.mouse.click(5, 5);
      expect(await page.evaluate(() => (window as any).openBitLogin())).toBe(true);
      const win = await popup;
      await win.locator("#allow").waitFor({ state: "visible", timeout: 60_000 });
      await win.waitForTimeout(1200);
      await win.locator("#allow").click();
      await page.waitForFunction(() => (window as any).replies.some((r: { t: string; remembered?: boolean; id?: string }) => r.t === "state" && r.remembered === true && !r.id), undefined, { timeout: 60_000 });
      const allowedAt = Date.now();
      for (let load = 1; load <= 10; load++) {
        if (load > 1) expect(await worldState(page), `allowed, load ${load}`).toMatchObject({ unlocked: true, pubkey: me, remembered: true });
        expect(await pass(), `allowed, load ${load}`).toMatchObject({ t: "signed", event: { kind: 27300, pubkey: me } });
      }
      const eleventh = await pass();
      expect(Date.now() - allowedAt, "the test itself took over a minute").toBeLessThan(60_000);
      expect(eleventh).toMatchObject({ t: "refused", why: "slow" });
    } finally {
      await browser.close();
    }
  }, 300_000);

  it("signed in anywhere, signed in everywhere (docs/no-allow.md NA8): a sign-in through one world's panel flips another world, open, with no reload; signing out flips it back", async () => {
    // The owner (2026-12-16): "once logged in, any site that is open, refreshed or whatever shuld be logged in now".
    const browser = await launch();
    try {
      const context = await browser.newContext();
      // A world open first, with nobody signed in: its frame says so.
      const other = await context.newPage();
      expect(await worldState(other)).toMatchObject({ unlocked: false });
      /** What the world was told unasked (no id), the last of it. */
      const told = () => other.evaluate(() => (window as any).replies.filter((r: { t: string; id?: string }) => r.t === "state" && !r.id).at(-1) ?? null);
      // A second world, on another site: signed in through its panel.
      const page = await context.newPage();
      const panel = await showPanel(page, "account");
      // The panel draws its account box again once the browser has answered: pressed only once it has settled.
      await settled(panel.locator('#account-slot bitlogin-auth [data-action="goto-create"]').first());
      const me = await create(panel.locator("#account-slot bitlogin-auth"));
      // The first world is told, with no question asked and no reload: its frame holds the account now.
      await expect.poll(told, { timeout: 60_000 }).toMatchObject({ unlocked: true, remembered: false });
      const pubkey = (await told()).pubkey as string;
      expect(me).toMatch(/^npub1/u);
      expect(pubkey).toMatch(/^[0-9a-f]{64}$/u);
      // And it acts as them at once: a reaction goes with no press.
      expect((await askWorld(other, { t: "sign", event: { kind: 7, content: "+", tags: [], created_at: Math.floor(Date.now() / 1000) } })).reply).toMatchObject({ t: "signed", event: { kind: 7, pubkey } });
      // Signed out in the panel: the first world is told nobody is, again unasked.
      await panel.locator('#account-slot bitlogin-auth [data-action="logout"]').first().click();
      await expect.poll(told, { timeout: 60_000 }).toMatchObject({ unlocked: false });
      expect((await askWorld(other, { t: "state" })).reply).toMatchObject({ unlocked: false });
    } finally {
      await browser.close();
    }
  }, 600_000);

  it("an account switched in another tab (BitBrowser, 2026-12-16): a world open in its own tab is told each change in place, with no reload: the account added, the one switched back to, and signed out", async () => {
    const browser = await launch();
    try {
      const context = await browser.newContext();
      const first = await makeAccount(context);
      // The world, open in its own tab, holds the account signed in now.
      const other = await context.newPage();
      expect(await worldState(other)).toMatchObject({ unlocked: true, pubkey: first });
      /** What the world was told unasked (no id), the last of it. */
      const told = () => other.evaluate(() => (window as any).replies.filter((r: { t: string; id?: string }) => r.t === "state" && !r.id).at(-1) ?? null);
      // BitLogin's own page, in another tab: a second account added, which is then the one signed in.
      const own = await context.newPage();
      await own.goto(`${signIn}/connect/widget-test.html`);
      const w = own.locator("bitlogin-auth");
      await w.locator(".pubkey").waitFor({ timeout: 30_000 });
      await w.locator('[data-action="goto-accounts"]').click();
      await w.locator('[data-action="account-add"]').click();
      await create(w);
      const second = await own.evaluate(() => (window as any).bitlogin.activeSession().publicKey as string);
      expect(second).not.toBe(first);
      await expect.poll(async () => (await told())?.pubkey, { timeout: 60_000 }).toBe(second);
      expect((await askWorld(other, { t: "state" })).reply).toMatchObject({ unlocked: true, pubkey: second });
      // Switched back from Accounts: the first notification must already see the newly active slot.
      const beforeSwitch = await other.evaluate(() => (window as any).replies.length as number);
      await w.locator('button.link[data-action="goto-accounts"]').click();
      await w.locator(`[data-action="account-switch"][data-pubkey="${first}"]`).click({ timeout: 30_000 });
      await expect.poll(async () => (await told())?.pubkey, { timeout: 60_000 }).toBe(first);
      const update = await other.evaluate((from) => (window as any).replies.slice(from).find((r: { t: string; id?: string }) => r.t === "state" && !r.id), beforeSwitch);
      expect(update).toMatchObject({ unlocked: true, pubkey: first });
      expect((await askWorld(other, { t: "sign", event: { kind: 7, content: "+", tags: [], created_at: Math.floor(Date.now() / 1000) } })).reply).toMatchObject({ t: "signed", event: { kind: 7, pubkey: first } });
      // Signed out there: the world is told nobody is, and signs nothing as anyone.
      await w.locator('[data-action="logout"]').first().click();
      await expect.poll(async () => (await told())?.unlocked, { timeout: 60_000 }).toBe(false);
      expect((await askWorld(other, { t: "state" })).reply).toMatchObject({ unlocked: false });
    } finally {
      await browser.close();
    }
  }, 600_000);

  it("reviews the Portal backlog once per operation, including a cancellation and a signed batch", async () => {
    const app = "https://portal.bitblocks.network";
    const browser = await launch(true);
    try {
      const context = await browser.newContext();
      await context.route(app + "/**", (route) => {
        const path = new URL(route.request().url()).pathname;
        if (/^\/bitlogin-[\w-]+\.js$/u.test(path))
          return route.fulfill({ path: join(DIST, "vendor/bitlogin", path), contentType: "application/javascript" });
        return route.fulfill({
          contentType: "text/html",
          body:
            '<!doctype html><body><script type="module">import {createBitLoginClient} from "/bitlogin-client.js"; window.client = createBitLoginClient({at:' +
            JSON.stringify(signIn) +
            ",permissions:{sign:[1]}})</script>"
        });
      });
      const owner = await makeAccount(context);
      const page = await context.newPage();
      await page.goto(app + "/agents/");
      await page.waitForFunction(() => (window as any).client?.state().signedIn, undefined, { timeout: 30000 });
      const runner = "79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798";
      const relay = "wss://relay.bitblocks.network";
      const event = {
        kind: 30441,
        created_at: Math.floor(Date.now() / 1000),
        content: "",
        tags: [
          ["d", "bitblocks.backlog.roster"],
          ["L", "bitblocks.backlog"],
          ["l", "roster", "bitblocks.backlog"],
          ["p", runner, "runner"],
          ["relay", relay],
          ["decider", relay],
          ["lease", "30"],
          ["settle", "10"],
          ["claims", "1"]
        ]
      };
      const review = async (request: unknown, detail: string, yes: boolean) => {
        const popup = context.waitForEvent("page", { timeout: 15000 });
        await page.evaluate((req) => {
          (window as any).answer = (window as any).client.reviewBacklog(req);
        }, request);
        const win = await popup;
        await win.locator("#confirm").waitFor({ timeout: 30000 });
        expect(await win.locator("#confirm-site").innerText()).toBe(app);
        expect(await win.locator("#confirm-lines").innerText()).toContain(detail);
        expect(await win.locator("#confirm > .approval-summary > #confirm-warning").isVisible()).toBe(true);
        expect(await win.locator("#confirm > .approval-actions:last-child #confirm-yes").isVisible()).toBe(true);
        expect(await win.locator("#confirm-standing").isVisible()).toBe(false);
        await win.waitForTimeout(1000);
        const closed = win.waitForEvent("close", { timeout: 20000 });
        await win.locator(yes ? "#confirm-yes" : "#confirm-no").click();
        await closed;
        return page.evaluate(() => (window as any).answer);
      };
      expect(await review({ op: "roster", owner, event }, runner, false)).toBeNull();
      const result = await review({ op: "roster", owner, event }, relay, true);
      const roster = result?.events[0];
      expect(verifyNostrEvent(roster)).toBe(true);
      expect(roster).toMatchObject({ pubkey: owner, kind: 30441, tags: event.tags });
      // A third immediate roster review is throttled. Proposals and exports have their own review budgets.
      expect(await page.evaluate((req) => (window as any).client.reviewBacklog(req), { op: "roster", owner, event })).toBeNull();
      const batch = await review(
        { op: "propose", owner, roster, items: Array.from({ length: 100 }, (_, i) => ({ title: "Request " + i, body: "Private text" })) },
        "Private text",
        true
      );
      expect(batch.events).toHaveLength(100);
      for (const item of batch.events) {
        expect(verifyNostrEvent(item)).toBe(true);
        expect(item).toMatchObject({ kind: 30442, pubkey: owner });
        expect(item.content).not.toContain("Private text");
      }
      expect(await page.evaluate(() => (window as any).client.supportsBacklogImport)).toBe(true);
      const endpoint = "https://relay.bitblocks.network/v1/me/import";
      const posted: { body: string; authorization: string }[] = [];
      const stored = ({ id }: { id: string }) => ({ id, status: "stored" });
      await context.route(endpoint, async (route) => {
        const request = route.request();
        const headers = {
          "Access-Control-Allow-Origin": signIn,
          "Access-Control-Allow-Headers": "Authorization,Content-Type",
          "Access-Control-Allow-Methods": "POST"
        };
        if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
        posted.push({ body: request.postData()!, authorization: request.headers()["authorization"]! });
        return route.fulfill({ headers, json: { results: request.postDataJSON().events.map(stored) } });
      });
      const publication = { op: "import", owner, roster, events: batch.events };
      expect(await review(publication, "Private text", false)).toBeNull();
      expect(posted).toHaveLength(0);
      const receipt = await review(publication, endpoint, true);
      expect(posted).toHaveLength(5);
      for (const [i, { body, authorization }] of posted.entries()) {
        expect(JSON.parse(body)).toEqual({ events: batch.events.slice(i * 20, (i + 1) * 20) });
        const proof = JSON.parse(Buffer.from(authorization.slice(6), "base64").toString());
        expect(verifyNostrEvent(proof)).toBe(true);
        expect(proof).toMatchObject({ kind: 27235, pubkey: owner, content: "" });
        expect(proof.tags).toContainEqual(["payload", createHash("sha256").update(body).digest("hex")]);
      }
      expect(receipt).toEqual({ results: batch.events.map(stored) });

      // The whole backlog at once: one review, one press, signed and published; stopped halfway, and gone on with.
      expect(await page.evaluate(() => (window as any).client.supportsBacklogBring)).toBe(true);
      const heads = new Map<string, any>();
      let free = 10_000_000;
      let hold: Promise<void> | null = null;
      const cors = { "Access-Control-Allow-Origin": signIn, "Access-Control-Allow-Headers": "Authorization,Content-Type", "Access-Control-Allow-Methods": "GET,POST" };
      await context.route("https://relay.bitblocks.network/v1/me/usage", (route) =>
        route.request().method() === "OPTIONS"
          ? route.fulfill({ status: 204, headers: cors })
          : route.fulfill({ headers: cors, json: { live: { bytes: 0, limitBytes: free }, daily: { imports: 0, importLimit: 20_000 } } })
      );
      await context.unroute(endpoint);
      await context.route(endpoint, async (route) => {
        if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
        await hold;
        const results = (route.request().postDataJSON().events as any[]).map((e) => {
          expect(verifyNostrEvent(e)).toBe(true);
          const had = heads.get(e.tags[0][1]);
          if (had && (had.created_at > e.created_at || had.id <= e.id)) return { id: e.id, status: "superseded", message: "" };
          heads.set(e.tags[0][1], e);
          return { id: e.id, status: "stored", message: "" };
        });
        return route.fulfill({ headers: cors, json: { results } });
      });
      const items = Array.from({ length: 2000 }, (_, i) => ({ title: `Card ${i}`, area: `Project ${i % 9}`, body: `Private text ${i}\nand a second line`, checks: ["It works"] }));
      // A roster signed this very minute: said at once, with no window; and then waited for.
      const soon = { op: "bring", owner, roster, run: "ab".repeat(16), at: roster.created_at, items };
      expect(await page.evaluate((req) => (window as any).client.reviewBacklog(req), soon)).toEqual({ results: [], stopped: "roster" });
      await page.waitForTimeout(Math.max(0, (roster.created_at + 61) * 1000 - Date.now()));
      const bring = { ...soon, at: Math.floor(Date.now() / 1000) };
      const ask = async (request: unknown) => {
        const popup = context.waitForEvent("page", { timeout: 15000 });
        await page.evaluate((req) => {
          (window as any).answer = (window as any).client.reviewBacklog(req);
        }, request);
        return popup;
      };
      // Not enough room: said, and nothing sent.
      free = 1_100_000;
      let win = await ask(bring);
      await win.locator("#ended").waitFor({ timeout: 60_000 });
      expect(await win.locator("#ended-said").innerText()).toBe("There isn't enough room at BitRelay.");
      expect(await page.evaluate(async () => (await (window as any).answer).stopped)).toBe("room");
      await win.close();
      expect(heads.size).toBe(0);
      free = 10_000_000;
      win = await ask(bring);
      const card = win.locator("#cards");
      await card.waitFor({ timeout: 60_000 });
      expect(await win.locator("#cards-title").innerText()).toBe("Publish 2,000 cards to your board?");
      expect(await win.locator("#cards-site").innerText()).toBe(app);
      expect(await win.locator("#cards-press").innerText()).toBe("One press signs and publishes all 2,000 cards as you.");
      expect(await win.locator("#cards-readers").innerText()).toBe("You and the computer you chose. An agent working on it could read them too. A computer you add later gets them as well.");
      expect(await win.locator("#cards-yes").innerText()).toBe("Publish 2,000 cards");
      // Every card can be read before the press, on a phone too, and nothing runs over the edge.
      for (const width of [1104, 375, 320]) {
        await win.setViewportSize({ width, height: 676 });
        expect(await win.evaluate(() => document.documentElement.scrollWidth), String(width)).toBeLessThanOrEqual(width);
      }
      await win.setViewportSize({ width: 375, height: 676 });
      for (const top of await card.locator("#cards-list > details > summary").all()) await top.click();
      await win.waitForFunction(() => document.querySelectorAll("#cards-list > details > ul > li").length === 2000);
      const last = card.locator("#cards-list > details > ul > li").last();
      // A card is drawn as it comes into view, and those above it move it as they are drawn: scrolled to until it is there.
      await expect.poll(async () => (await last.scrollIntoViewIfNeeded(), last.innerText()), { timeout: 15_000 }).toContain("Private text");
      expect(await win.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
      // Stopped after the first batches.
      let letGo = () => {};
      await win.waitForTimeout(1000);
      await win.locator("#cards-yes").click();
      await expect.poll(() => heads.size, { timeout: 60_000 }).toBeGreaterThan(20);
      hold = new Promise((done) => (letGo = done));
      await win.locator("#cards-no").click();
      letGo();
      await win.locator("#ended").waitFor({ timeout: 30_000 });
      const halfway = await page.evaluate(() => (window as any).answer);
      const done = halfway.results.filter((r: any) => r.status === "stored").length;
      expect([halfway.stopped, done]).toEqual(["closed", heads.size]);
      expect(done).toBeLessThan(2000);
      expect(await win.locator("#ended-said").innerText()).toBe(`${done.toLocaleString("en-US")} of 2,000 cards are on your board.`);
      await win.close();
      // Two reviews a minute, as for every operation.
      await page.waitForTimeout(61_000);
      win = await ask({ ...bring, items: items.slice(done) });
      await win.locator("#cards").waitFor({ timeout: 60_000 });
      await win.waitForTimeout(1000);
      const over = win.waitForEvent("close", { timeout: 180_000 });
      await win.locator("#cards-yes").click();
      await over;
      const rest = await page.evaluate(() => (window as any).answer);
      expect(rest.stopped).toBeUndefined();
      expect(rest.results.map((r: any) => r.id)).toEqual(halfway.results.slice(done).map((r: any) => r.id));
      expect(heads.size).toBe(2000);
      const blossom = await startMockBlossom();
      try {
        blossom.answersAs = "blossom.bitblocks.network";
        const host = "https://" + blossom.answersAs;
        await context.route(host + "/**", async (route) => {
          const response = await route.fetch({ url: blossom.url + new URL(route.request().url()).pathname });
          await route.fulfill({ response });
        });
        const own = await context.newPage();
        await own.goto(signIn + "/connect/widget-test.html");
        await own.evaluate(`(async ({host,relays}) => {
            const {createHeadlessSigner} = await import("/vendor/bitlogin/bitlogin-headless.js");
            const urls=relays.split(",");
            const session=await createHeadlessSigner({vaultRelays:urls,discoveryRelays:urls});
            try {
              await session.restore();
              await session.drive.setServers([host]);
            } finally { session.destroy(); }
          })(${JSON.stringify({ host, relays })})`);
        await own.close();
        const saved = await review({ op: "export", owner, name: "BACKLOG.md", bytes: new TextEncoder().encode("Private text") }, host, true);
        expect(saved).toEqual({ saved: { name: "BACKLOG.md", size: 12, private: true } });
        expect(blossom.blobs.size).toBe(1);
        const blob = [...blossom.blobs.values()][0]!;
        expect(blob.owner).toBe(owner);
        expect(blob.bytes.toString()).not.toContain("Private text");
      } finally {
        await blossom.close();
      }
    } finally {
      await browser.close();
    }
  }, 600_000);

  it("BitBlocks' own apps (docs/no-allow.md NA9): an app of *.bitblocks.network holds its set as the visitor with no Allow; a wallet record and a deletion still ask on BitLogin's page each time; a client older than NA9 gets the account too, with a wallet record and a deletion refused; an app elsewhere still needs its Allow", async () => {
    const APP = "https://relay.bitblocks.network";
    const set = { name: "A BitBlocks app", sign: [1, 5, 7375], read: [7375], appData: [], proofs: [], peers: [] };
    const browser = await launch(true);
    try {
      const context = await browser.newContext();
      // The app's page, at its own address: a public name in the family, served here. BitLogin stays at its own.
      await context.route(`${APP}/**`, (route) => route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", headers: { "cache-control": "no-store" }, body: worldPage(signIn) }));
      const me = await makeAccount(context);
      const page = await context.newPage();
      await page.goto(`${APP}/app.html`);
      await page.waitForFunction(() => (window as any).replies.some((r: { t: string }) => r.t === "ready"), undefined, { timeout: 30_000 });
      expect((await askWorld(page, { t: "want", permissions: set, asks: true })).reply).toMatchObject({ taken: true });
      // No Allow: the account signed in to BitLogin, holding the app's set, and nothing kept for it.
      await expect.poll(async () => (await askWorld(page, { t: "state" })).reply, { timeout: 60_000 }).toMatchObject({ unlocked: true, pubkey: me, remembered: false, stays: true });
      // In its set, with no question: a note, and a wallet record sealed to the account.
      expect((await askWorld(page, note("from the app"))).reply).toMatchObject({ t: "signed", event: { kind: 1, pubkey: me } });
      const sealed = (await askWorld(page, { t: "encrypt", peer: me, text: "the proofs", scheme: "nip44" })).reply;
      expect(sealed.t).toBe("text");
      const record = (await askWorld(page, { t: "sign", event: { kind: 7375, content: sealed.text, tags: [], created_at: Math.floor(Date.now() / 1000) } })).reply;
      expect(record).toMatchObject({ t: "signed", event: { kind: 7375, pubkey: me } });
      /** The question on BitLogin's page, answered yes. */
      const sayYes = async (title: string) => {
        const popup = context.waitForEvent("page");
        await page.evaluate((at) => void window.open(`${at}/connect/index.html`, "bitlogin-connect", "popup"), signIn);
        const win = await popup;
        await win.locator("#confirm").waitFor({ state: "visible", timeout: 60_000 });
        expect(await win.locator("#confirm-title").innerText()).toBe(title);
        expect(await win.locator("#confirm-site").innerText()).toBe(APP);
        expect(await win.locator("#confirm-standing").isVisible()).toBe(false);
        await win.waitForTimeout(1000);
        const closed = win.waitForEvent("close", { timeout: 30_000 });
        await win.locator("#confirm-yes").click();
        // BitLogin's page closes itself once answered: the next question opens a window of its own.
        await closed;
      };
      // Opening it: asked each time, on BitLogin's page, and opened only at the yes.
      for (const round of [1, 2]) {
        const opening = await askWorld(page, { t: "read", event: record.event });
        expect(opening.reply.t, `opening ${round}`).toBe("asking");
        await sayYes("Open your ecash tokens?");
        expect(await laterReply(page, opening.id)).toMatchObject({ t: "text", text: "the proofs" });
      }
      // A deletion in its set: asked too, and signed at the yes.
      const deleting = await askWorld(page, { t: "sign", event: { kind: 5, content: "", tags: [["e", (record.event as { id: string }).id]], created_at: Math.floor(Date.now() / 1000) } });
      expect(deleting.reply.t).toBe("asking");
      await sayYes("Ask relays to delete this?");
      expect(await laterReply(page, deleting.id)).toMatchObject({ t: "signed", event: { kind: 5, pubkey: me } });
      // An older client at the same address (79261c5's bitlogin-client.js declares its set with no `asks`, and takes
      // "asking" for a refusal): the account too, over the family's guest, with no Allow; a wallet record and a deletion
      // are refused at once, never asked.
      const older = await context.newPage();
      await older.goto(`${APP}/app.html`);
      await older.waitForFunction(() => (window as any).replies.some((r: { t: string }) => r.t === "ready"), undefined, { timeout: 30_000 });
      await askWorld(older, { t: "want", family: "https://*.bitblocks.network", guest: true });
      expect((await askWorld(older, { t: "want", permissions: set })).reply).toMatchObject({ taken: true });
      await expect.poll(async () => (await askWorld(older, { t: "state" })).reply, { timeout: 60_000 }).toMatchObject({ unlocked: true, pubkey: me, remembered: false });
      expect((await askWorld(older, note("from an older client"))).reply).toMatchObject({ t: "signed", event: { kind: 1, pubkey: me } });
      expect((await askWorld(older, { t: "read", event: record.event })).reply.t).toBe("refused");
      expect((await askWorld(older, { t: "sign", event: { kind: 5, content: "", tags: [["e", (record.event as { id: string }).id]], created_at: Math.floor(Date.now() / 1000) } })).reply.t).toBe("refused");
      // The same set from an app elsewhere: nothing until its Allow.
      const other = await context.newPage();
      await other.goto(`${world}/world.html`);
      await other.waitForFunction(() => (window as any).replies.some((r: { t: string }) => r.t === "ready"), undefined, { timeout: 30_000 });
      expect((await askWorld(other, { t: "want", permissions: set, asks: true })).reply).toMatchObject({ taken: true, unlocked: false });
      expect(await signRefused(other)).toBe(true);
    } finally {
      await browser.close();
    }
  }, 600_000);

  /**
   * BitBrowser's Settings sign-in (2026-12-16): /headset/ opened on its own in `headset`, signed in from a phone (a
   * throwaway account in its own context) by the phone showing its code, then Done and the page gone.
   */
  const signInAlone = async (browser: import("playwright").Browser, headset: BrowserContext) => {
    const phone = await browser.newContext();
    const made = await phone.newPage();
    await made.goto(`${signIn}/connect/widget-test.html`);
    const npub = await create(made.locator("bitlogin-auth"));
    const me = await made.evaluate(() => (window as any).bitlogin.activeSession().publicKey as string);
    const pair = await phone.newPage();
    await pair.goto(`${signIn}/pair/`);
    await pair.locator("#step-qr").waitFor({ state: "visible", timeout: 60_000 });
    const qr = (await pair.locator("#qr-box").getAttribute("data-qr")) ?? "";
    expect(qr.startsWith(`${signIn}/headset/#q1.`)).toBe(true);
    const alone = await headset.newPage();
    await alone.goto(`${signIn}/headset/`);
    await alone.locator("#scan-button").waitFor({ state: "visible", timeout: 60_000 });
    await alone.evaluate((text) => ((window as any).__qr = text), qr);
    await alone.locator("#scan-button").click();
    await alone.locator("#scan-number-line").waitFor({ state: "visible", timeout: 60_000 });
    const number = ((await alone.locator("#scan-number").textContent()) ?? "").trim();
    await pair.locator("#step-number").waitFor({ state: "visible", timeout: 60_000 });
    await pair.waitForTimeout(1000);
    await pair.locator("#numbers button", { hasText: number }).click();
    await pair.locator("#step-ask").waitFor({ state: "visible", timeout: 30_000 });
    await pair.waitForTimeout(1000);
    await pair.locator("#ask-site-only").click();
    await alone.locator("#back-button").waitFor({ state: "visible", timeout: 60_000 });
    const title = await alone.locator("#title").textContent();
    const said = (await alone.locator("#said").textContent()) ?? "";
    // Done, and the page gone, as BitBrowser's Settings panel goes.
    await alone.locator("#back-button").click();
    await alone.waitForTimeout(1500);
    if (!alone.isClosed()) await alone.close();
    await phone.close();
    return { npub, me, title, said };
  };
  /** BitBrowser's "Your BitLogin account": BitLogin's own page, in a new window. Who it shows within 30 s, or null. */
  const accountShown = async (headset: BrowserContext) => {
    const own = await headset.newPage();
    await own.goto(`${signIn}/connect/`);
    const shown = own.locator("#account-slot bitlogin-auth .pubkey");
    const npub = await shown
      .first()
      .waitFor({ timeout: 30_000 })
      .then(async () => ((await shown.first().textContent()) ?? "").trim())
      .catch(() => null);
    await own.close();
    return npub;
  };
  const scanStandIn = () => {
    (window as any).nswp = { scanCode: async () => (window as any).__qr ?? null };
  };

  it("the owner's path in BitBrowser (2026-12-16): /headset/ on its own, signed in from the phone, Done and closed; then /connect/ in a new window shows the account, and another site's BitLogin frame is signed in as it", async () => {
    for (const relay of relaySet) relay.keepsEphemeral = false;
    const browser = await launch();
    try {
      const headset = await browser.newContext();
      await headset.addInitScript(scanStandIn);
      const got = await signInAlone(browser, headset);
      expect(got.title).toBe("You're signed in");
      expect(got.said).toMatch(/^Signed in\. Worlds that use BitLogin know you now\./u);
      expect(await accountShown(headset)).toBe(got.npub);
      // Another site, as a portal's page: its BitLogin frame is signed in as that account, with no press.
      const portal = await headset.newPage();
      expect(await worldState(portal)).toMatchObject({ unlocked: true, pubkey: got.me, remembered: false });
    } finally {
      for (const relay of relaySet) relay.keepsEphemeral = true;
      await browser.close();
    }
  }, 600_000);

  it("the owner's path where this browser was signed in before, as another account: the phone's account is the one signed in after, and the other stays in Accounts", async () => {
    for (const relay of relaySet) relay.keepsEphemeral = false;
    const browser = await launch();
    try {
      const headset = await browser.newContext();
      await headset.addInitScript(scanStandIn);
      const before = await makeAccount(headset);
      const got = await signInAlone(browser, headset);
      expect(got.me).not.toBe(before);
      expect(got.title).toBe("You're signed in");
      expect(await accountShown(headset)).toBe(got.npub);
      // The one before is still kept, one press away in Accounts.
      const own = await headset.newPage();
      await own.goto(`${signIn}/connect/`);
      const w = own.locator("#account-slot bitlogin-auth");
      await w.locator(".pubkey").waitFor({ timeout: 30_000 });
      await expect.poll(() => w.locator('button.link[data-action="goto-accounts"]').textContent(), { timeout: 30_000 }).toBe("Switch account");
      await w.locator('button.link[data-action="goto-accounts"]').click();
      await w.locator(`[data-action="account-switch"][data-pubkey="${before}"]`).waitFor({ timeout: 30_000 });
      await own.close();
      const portal = await headset.newPage();
      expect(await worldState(portal)).toMatchObject({ unlocked: true, pubkey: got.me });
    } finally {
      for (const relay of relaySet) relay.keepsEphemeral = true;
      await browser.close();
    }
  }, 600_000);

  it.each(["missing script", "silent port"])("granted with no press, but its worker never starts there: answers the world all the same, on a worker of its own (%s)", async (failure) => {
    // 2026-12-11: in Chrome with third-party cookies allowed, the NSWP builder's routed trial gave the frame a handle
    // whose SharedWorker never loaded. The frame kept the dead worker, never answered, and BitLogin's window said "No
    // BitLogin signer was found". Stood in: both a failed fetch and a port which gives no error or reply.
    const browser = await launch();
    try {
      const context = await browser.newContext();
      const me = await makeAccount(context);
      await context.addInitScript(({ bitlogin, failure }) => {
        if (location.origin !== bitlogin || window.top === window) return;
        (window as any).__handleWorkers = 0;
        Document.prototype.hasStorageAccess = async () => true;
        Document.prototype.requestStorageAccess = async function () {
          return {
            SharedWorker: (_url: URL, options: WorkerOptions) => {
              (window as any).__handleWorkers++;
              if (failure === "silent port") return Object.assign(new EventTarget(), { port: new MessageChannel().port1 });
              return new SharedWorker(new URL("/vendor/bitlogin/no-such-worker.js", location.origin), options);
            },
            BroadcastChannel: (name: string) => new BroadcastChannel(name),
            localStorage,
            sessionStorage,
            indexedDB,
            caches,
            locks: navigator.locks
          };
        } as never;
      }, { bitlogin: signIn, failure });
      const page = await context.newPage();
      const state = await worldState(page);
      expect(state.t).toBe("state");
      expect(state.unlocked).toBe(false);
      // On a worker of its own, the frame has the world's own store only: it knows no visitor there.
      expect(state.known).toBeUndefined();
      expect(me).toBeTruthy();
      expect(await signRefused(page)).toBe(true);
      const frame = page.frames().find((f) => f.url().startsWith(`${signIn}/signer/`))!;
      expect(await frame.evaluate(() => (window as any).__handleWorkers)).toBeGreaterThan(0);
      // BitLogin's window, opened by the world, finds the frame: its hello needs the worker.
      expect(await windowFinds(context, page)).toContain("A site is asking to sign notes as you");
    } finally {
      await browser.close();
    }
  }, 600_000);

  for (const cookies of ["allowed", "blocked"] as const) {
    it.skipIf(!existsSync(CHROME))(`in Google Chrome, third-party cookies ${cookies}: BitLogin's window finds the world's frame`, async () => {
      const browser = await launchChrome(cookies);
      try {
        const context = await browser.newContext();
        const me = await makeAccount(context);
        const page = await context.newPage();
        const state = await worldState(page);
        const frame = page.frames().find((f) => f.url().startsWith(`${signIn}/signer/`))!;
        const access = await frame.evaluate(() => document.hasStorageAccess());
        if (cookies === "allowed") {
          // The handle's own path: on BitLogin's own storage, signed in means signed in (docs/no-allow.md).
          expect(access).toBe(true);
          expect(state).toMatchObject({ unlocked: true, pubkey: me });
        } else {
          expect(access).toBe(false);
          expect(state.known).toBeUndefined();
        }
        expect(await windowFinds(context, page)).toContain("A site is asking to sign notes as you");
      } finally {
        await browser.close();
      }
    }, 600_000);
  }

  it("where the browser blocks it, the panel's button is the one press, and nothing is told or done before it", async () => {
    const browser = await launch();
    try {
      const context = await browser.newContext();
      const { grant } = await blocking(context);
      const me = await makeAccount(context);
      const page = await context.newPage();
      const before = await worldState(page);
      expect(before.known).toBeUndefined();
      expect(before.unlocked).toBe(false);

      let panel = await showPanel(page, "account");
      await panel.locator("#across").waitFor({ state: "visible", timeout: 30_000 });
      expect(await panel.locator("#across").innerText()).toContain("You'll be signed in as you in every world");
      await sleep(1200);
      await panel.locator("#across-go").click();
      panel = page.frameLocator("#panel");
      await panel.locator("#account-slot bitlogin-auth .pubkey").waitFor({ timeout: 120_000 });
      await expect.poll(() => panel.locator("#across").isVisible(), { timeout: 10_000 }).toBe(false);

      // Granted for the world's site too (as BitBrowser carries it through a door): signed in means signed in
      // (docs/no-allow.md). The world holds the visitor's account; a reaction goes, and a note asks first.
      grant(world);
      const after = await worldState(page);
      expect(after).toMatchObject({ unlocked: true, pubkey: me });
      expect((await askWorld(page, { t: "sign", event: { kind: 7, content: "+", tags: [], created_at: Math.floor(Date.now() / 1000) } })).reply).toMatchObject({ t: "signed", event: { pubkey: me } });
      expect((await askWorld(page, note("hello"))).reply.t).toBe("asking");
    } finally {
      await browser.close();
    }
  }, 600_000);

  /**
   * Brave itself, where it is installed (2026-12-21). It says a frame has storage access, keeps its storage apart all the
   * same, and refuses the handle even at a press, with no question shown. So the button there could never work, and isn't
   * shown. A framed page's storage is refused outright under a bare IP address, so the shell has a name here.
   */
  const BRAVE = "/opt/brave.com/brave/brave";
  it.skipIf(!existsSync(BRAVE))("Brave itself refuses even at a press: the button isn't offered, and the panel keeps its sign-in", async () => {
    const named = `http://shell.localhost:${new URL(await listen("localhost")).port}`;
    const off = await launch().then((b) => b.close()).then(() => partitioned!);
    const browser = await playwright!.chromium.launch({ executablePath: BRAVE, ...off });
    try {
      const context = await browser.newContext();
      const page = await context.newPage();
      let panel = await showPanel(page, "account", named);
      await settled(panel.locator('#account-slot bitlogin-auth [data-action="goto-create"]').first());
      await create(panel.locator("#account-slot bitlogin-auth"));
      panel = await showPanel(page, "account", named);
      await panel.locator("#account-slot bitlogin-auth .pubkey").waitFor({ timeout: 120_000 });
      const frame = page.frames().find((f) => f.url().startsWith(`${signIn}/connect/panel/`))!;
      expect(await frame.evaluate(() => document.hasStorageAccess())).toBe(true);
      await sleep(1500);
      expect(await panel.locator("#across").isVisible()).toBe(false);
    } finally {
      await browser.close();
    }
  }, 600_000);

  it("carries a world allowed while blocked into BitLogin's own storage, once", async () => {
    const browser = await launch();
    try {
      const context = await browser.newContext();
      const { grant } = await blocking(context);
      const me = await makeAccount(context);
      const page = await context.newPage();

      // Allowed in BitLogin's window: the grant is kept in the world's own store.
      await worldState(page);
      const popup = context.waitForEvent("page", { timeout: 60_000 });
      await page.mouse.click(5, 5);
      expect(await page.evaluate(() => (window as any).openBitLogin())).toBe(true);
      const win = await popup;
      await win.locator("#allow").waitFor({ state: "visible", timeout: 120_000 });
      await win.waitForTimeout(1200);
      await win.locator("#allow").click();
      // The frame says so itself once it has kept the grant; only then is the world loaded again.
      await page.waitForFunction(() => (window as any).replies.some((r: { t: string; unlocked?: boolean; id?: string }) => r.t === "state" && r.unlocked === true && !r.id), undefined, { timeout: 60_000 });
      expect((await worldState(page)).unlocked).toBe(true);

      // Then BitLogin's own storage is given for the world's site: still allowed, as the same account, asked nothing.
      grant(world);
      const after = await worldState(page);
      expect(after.unlocked).toBe(true);
      expect(after.pubkey).toBe(me);
      const sf = page.frames().find((f) => f.url().startsWith(`${signIn}/signer/`))!;
      // Carried once: the world's own store (the frame page's, still split by site) no longer holds its grant.
      const worldKeeps = await sf.evaluate(async () => {
        const db: IDBDatabase | null = await new Promise((ok) => { const r = indexedDB.open("bitlogin"); r.onsuccess = () => ok(r.result); r.onerror = () => ok(null); });
        if (!db || !db.objectStoreNames.contains("kv")) return [];
        return new Promise<string[]>((ok) => { const q = db.transaction("kv").objectStore("kv").getAllKeys(); q.onsuccess = () => ok(q.result.map(String)); q.onerror = () => ok([]); });
      });
      expect(worldKeeps).not.toContain(`bitlogin:signer-grant:v1:${world}`);
    } finally {
      await browser.close();
    }
  }, 600_000);

  /** Until it has held still for a second: what loads around it can move it, and a press would land beside it. */
  const settled = async (target: import("playwright").Locator) => {
    let last = "";
    for (let still = 0; still < 4; ) {
      const now = JSON.stringify(await target.boundingBox({ timeout: 30_000 }));
      still = now === last ? still + 1 : 0;
      last = now;
      await sleep(250);
    }
  };

  /** A throwaway account made only inside the panel, on its own store. */
  const accountInPanel = async (page: Page) => {
    const panel = await showPanel(page, "account");
    // The button shows once the browser has answered, above the account: the page settles before it is pressed.
    await panel.locator("#across").waitFor({ state: "visible", timeout: 30_000 });
    await settled(panel.locator('#account-slot bitlogin-auth [data-action="goto-create"]').first());
    return { panel, shown: await create(panel.locator("#account-slot bitlogin-auth")) };
  };
  const ownShows = async (context: BrowserContext) => {
    const own = await context.newPage();
    await own.goto(`${signIn}/connect/widget-test.html`);
    await own.locator("bitlogin-auth .pubkey").waitFor({ timeout: 120_000 });
    return (await own.locator("bitlogin-auth .pubkey").innerText()).trim();
  };

  it("carries the panel's own sign-in at the press: still signed in, as the same account", async () => {
    const browser = await launch();
    try {
      const context = await browser.newContext();
      await blocking(context);
      const page = await context.newPage();
      const { panel, shown } = await accountInPanel(page);
      await panel.locator("#across").waitFor({ state: "visible", timeout: 30_000 });
      await sleep(1200);
      await panel.locator("#across-go").click();
      const again = page.frameLocator("#panel");
      // Carried, and the panel back on BitLogin's own storage: the button is gone. Only then is anything looked at,
      // as the panel was signed in (on its own store) before the press too.
      await expect.poll(() => again.locator("#across").isVisible(), { timeout: 60_000 }).toBe(false);
      await again.locator("#account-slot bitlogin-auth .pubkey").waitFor({ timeout: 120_000 });
      expect((await again.locator("#account-slot bitlogin-auth .pubkey").innerText()).trim()).toBe(shown);
      expect(await ownShows(context)).toBe(shown);
    } finally {
      await browser.close();
    }
  }, 600_000);

  it("carries the panel's own sign-in once the browser allows it, with no press", async () => {
    const browser = await launch();
    try {
      const context = await browser.newContext();
      const { grant } = await blocking(context);
      const page = await context.newPage();
      const { shown } = await accountInPanel(page);
      // The browser now gives it (the person allowed it in its settings, say): the panel, opened again, is signed in.
      grant(shell);
      const panel = await showPanel(page, "account");
      await panel.locator("#account-slot bitlogin-auth .pubkey").waitFor({ timeout: 120_000 });
      expect((await panel.locator("#account-slot bitlogin-auth .pubkey").innerText()).trim()).toBe(shown);
      expect(await ownShows(context)).toBe(shown);
    } finally {
      await browser.close();
    }
  }, 600_000);

  /** The panel's own storage blocked, as a browser set to block third-party site data has it. */
  const blocked = async (context: BrowserContext, refuse: boolean) => {
    await blocking(context);
    await context.addInitScript((no) => {
      if (!location.pathname.startsWith("/connect/panel/")) return;
      const insecure = () => {
        throw new DOMException("The operation is insecure.", "SecurityError");
      };
      Object.defineProperty(window, "localStorage", { get: insecure });
      indexedDB.open = insecure as never;
      // The person says no to the browser's question.
      if (no) Document.prototype.requestStorageAccess = () => Promise.reject(new DOMException("Refused.", "NotAllowedError"));
    }, refuse);
  };

  it("where nothing can be kept, asks for BitLogin's own storage first, and given it goes on in the panel", async () => {
    const browser = await launch();
    try {
      const context = await browser.newContext();
      await blocked(context, false);
      const page = await context.newPage();
      const panel = await showPanel(page, "account");
      await panel.locator("#no-storage-keep").waitFor({ state: "visible", timeout: 30_000 });
      expect(await panel.locator("#no-storage-open").isVisible()).toBe(false);
      await sleep(1200);
      await panel.locator("#no-storage-keep").click();
      // Loaded again on BitLogin's own storage: the panel itself, nobody signed in yet, and no window opened.
      await page.frameLocator("#panel").locator('#account-slot bitlogin-auth [data-action="goto-create"]').waitFor({ timeout: 60_000 });
      expect(await page.frameLocator("#panel").locator("#no-storage").isVisible()).toBe(false);
      expect(context.pages().length).toBe(1);
    } finally {
      await browser.close();
    }
  }, 300_000);

  it("refused, the next press opens BitLogin's window", async () => {
    const browser = await launch();
    try {
      const context = await browser.newContext();
      await blocked(context, true);
      const page = await context.newPage();
      const panel = await showPanel(page, "account");
      await panel.locator("#no-storage-keep").waitFor({ state: "visible", timeout: 30_000 });
      await sleep(1200);
      await panel.locator("#no-storage-keep").click();
      await panel.locator("#no-storage-refused").waitFor({ state: "visible", timeout: 10_000 });
      expect(await panel.locator("#no-storage-keep").isVisible()).toBe(false);
      const popup = context.waitForEvent("page");
      await panel.locator("#no-storage-open").click();
      const win = await popup;
      await win.waitForLoadState("domcontentloaded");
      expect(new URL(win.url()).pathname).toBe("/connect/");
    } finally {
      await browser.close();
    }
  }, 300_000);

  /**
   * The lock-keeper (docs/storage-access.md SA-D5; the owner, 2026-12-09: "zero friction moving from world to world").
   * Two worlds' panels on BitLogin's own storage: the PIN once in world A, and world B is open with none; Lock now in
   * B locks A; wrong tries are one count across both; a world's own grant is still its own; and kept five minutes
   * after the last frame closes, then the PIN again.
   */
  it("the lock's PIN once, then every world without it, while one is open and five minutes after", async () => {
    const browser = await launch();
    try {
      const context = await browser.newContext();
      const { grant } = await blocking(context);
      grant(shell);
      grant(shell2);
      const a = await context.newPage();
      const panelA = await showPanel(a, "account");
      await settled(panelA.locator('#account-slot bitlogin-auth [data-action="goto-create"]').first());
      const acctA = panelA.locator("#account-slot bitlogin-auth");
      const shown = await create(acctA);
      // The lock on, then locked and opened with its PIN, in world A.
      for (let i = 0; i < 10 && !(await acctA.locator('input[name="newLockPin"]').isVisible()); i++) {
        await acctA.locator('[data-action="goto-lock-settings"]').first().click({ timeout: 30_000 }).catch(() => {});
        await acctA.locator('input[name="newLockPin"]').waitFor({ timeout: 10_000 }).catch(() => {});
      }
      await acctA.locator('input[name="newLockPin"]').fill("pin-428517");
      await acctA.locator('input[name="newLockPinAgain"]').fill("pin-428517");
      await acctA.locator('form[data-form="lock-enable"] button[type="submit"]').click();
      await acctA.locator('[data-action="lock-off"]').waitFor({ timeout: 60_000 });
      await acctA.locator('[data-action="goto-dashboard"]').first().click();
      await acctA.locator('[data-action="lock-now"]').click();
      await acctA.locator('form[data-form="lock-open"]').waitFor({ timeout: 60_000 });
      await acctA.locator('input[name="lockPin"]').fill("pin-428517");
      await acctA.locator('form[data-form="lock-open"] button[type="submit"]').click();
      await acctA.locator(".pubkey").waitFor({ timeout: 120_000 });

      // World B, another site: signed in as the same account, and no PIN asked.
      const b = await context.newPage();
      const panelB = await showPanel(b, "account", shell2);
      const acctB = panelB.locator("#account-slot bitlogin-auth");
      await acctB.locator(".pubkey").waitFor({ timeout: 120_000 });
      expect((await acctB.locator(".pubkey").innerText()).trim()).toBe(shown);
      expect(await acctB.locator('form[data-form="lock-open"]').isVisible()).toBe(false);

      // A world's frame, with the lock open: signed in means signed in (docs/no-allow.md). It holds the account, with no PIN.
      grant(world);
      const w = await context.newPage();
      expect(await worldState(w)).toMatchObject({ unlocked: true });
      expect((await askWorld(w, { t: "sign", event: { kind: 7, content: "+", tags: [], created_at: Math.floor(Date.now() / 1000) } })).reply.t).toBe("signed");
      await w.close();

      // Lock now in B: A is locked too, at once.
      // A press too soon after a screen is drawn isn't taken (clickjacking): as a person would, after a moment.
      await sleep(1200);
      await acctB.locator('[data-action="lock-now"]').click({ timeout: 30_000 });
      await acctB.locator('form[data-form="lock-open"]').waitFor({ timeout: 60_000 });
      await acctA.locator('form[data-form="lock-open"]').waitFor({ timeout: 30_000 });
      // Locked, a world opened now holds nothing: the lock shut is no account to act as.
      const shut = await context.newPage();
      expect(await worldState(shut)).toMatchObject({ unlocked: false });
      expect(await signRefused(shut)).toBe(true);
      await shut.close();

      // Wrong tries are one count: one in A, one in B, and B says three are left.
      await sleep(1200);
      await acctA.locator('input[name="lockPin"]').fill("pin-000000");
      await acctA.locator('form[data-form="lock-open"] button[type="submit"]').click();
      await acctA.getByText("4 tries left", { exact: false }).waitFor({ timeout: 120_000 });
      await acctB.locator('input[name="lockPin"]').fill("pin-000001");
      await acctB.locator('form[data-form="lock-open"] button[type="submit"]').click();
      await acctB.getByText("3 tries left", { exact: false }).waitFor({ timeout: 120_000 });
      await acctB.locator('input[name="lockPin"]').fill("pin-428517");
      await acctB.locator('form[data-form="lock-open"] button[type="submit"]').click();
      await acctB.locator(".pubkey").waitFor({ timeout: 120_000 });

      // Every frame closed, and a world opened again within the five minutes: no PIN.
      await a.close();
      await b.close();
      await sleep(20_000);
      const c = await context.newPage();
      const acctC = (await showPanel(c, "account")).locator("#account-slot bitlogin-auth");
      await acctC.locator(".pubkey").waitFor({ timeout: 120_000 });
      expect(await acctC.locator('form[data-form="lock-open"]').isVisible()).toBe(false);
      await c.close();

      // Past the five minutes after the last: the PIN again.
      await sleep(6 * 60_000 + 30_000);
      const d = await context.newPage();
      const acctD = (await showPanel(d, "account", shell2)).locator("#account-slot bitlogin-auth");
      await acctD.locator('form[data-form="lock-open"]').waitFor({ timeout: 120_000 });
    } finally {
      await browser.close();
    }
  }, 1_200_000);

  /**
   * A lock-keeper that never loads (docs/backlog/phone-sign-in-reliable.md K1.2): BitBrowser never loaded it while it was
   * the crypto worker as a module. Stood in: the keeper's script missing, on the handle and off it. Its error is heard,
   * the keeper dropped, and each world keeps its own lock: the PIN in each, and signed in all the same.
   */
  it("a lock-keeper that never loads leaves each world on its own lock, asking its PIN, and signed in all the same", async () => {
    const browser = await launch();
    try {
      const context = await browser.newContext();
      const { grant } = await blocking(context);
      await context.addInitScript((bitlogin) => {
        if (location.origin !== bitlogin) return;
        const w = window as any;
        w.__keeperErrors = 0;
        const away = (url: string | URL) => String(url).replace("bitlogin-lock-keeper.js", "no-such-keeper.js");
        const heard = (worker: SharedWorker) => {
          if (worker) worker.addEventListener("error", () => w.__keeperErrors++);
          return worker;
        };
        const Real = window.SharedWorker;
        if (typeof Real === "function") {
          w.SharedWorker = function (url: string | URL, options?: WorkerOptions) {
            return String(url).includes("bitlogin-lock-keeper.js") ? heard(new Real(away(url), options)) : new Real(url, options);
          };
        }
        const request = Document.prototype.requestStorageAccess;
        Document.prototype.requestStorageAccess = async function (this: Document, types?: unknown) {
          const handle = await (request as any).call(this, types);
          if (!handle || typeof handle.SharedWorker !== "function") return handle;
          const start = handle.SharedWorker.bind(handle);
          return new Proxy(handle, {
            get: (target, prop) => {
              if (prop === "SharedWorker") return (url: string | URL, options?: WorkerOptions) => (String(url).includes("bitlogin-lock-keeper.js") ? heard(start(away(url), options)) : start(url, options));
              const value = Reflect.get(target, prop);
              return typeof value === "function" ? value.bind(target) : value;
            }
          });
        } as never;
      }, signIn);
      grant(shell);
      grant(shell2);
      const a = await context.newPage();
      const panelA = await showPanel(a, "account");
      await settled(panelA.locator('#account-slot bitlogin-auth [data-action="goto-create"]').first());
      const acctA = panelA.locator("#account-slot bitlogin-auth");
      const shown = await create(acctA);
      for (let i = 0; i < 10 && !(await acctA.locator('input[name="newLockPin"]').isVisible()); i++) {
        await acctA.locator('[data-action="goto-lock-settings"]').first().click({ timeout: 30_000 }).catch(() => {});
        await acctA.locator('input[name="newLockPin"]').waitFor({ timeout: 10_000 }).catch(() => {});
      }
      await acctA.locator('input[name="newLockPin"]').fill("pin-428517");
      await acctA.locator('input[name="newLockPinAgain"]').fill("pin-428517");
      await acctA.locator('form[data-form="lock-enable"] button[type="submit"]').click();
      await acctA.locator('[data-action="lock-off"]').waitFor({ timeout: 60_000 });
      await acctA.locator('[data-action="goto-dashboard"]').first().click();
      await acctA.locator('[data-action="lock-now"]').click();
      await acctA.locator('form[data-form="lock-open"]').waitFor({ timeout: 60_000 });
      await acctA.locator('input[name="lockPin"]').fill("pin-428517");
      await acctA.locator('form[data-form="lock-open"] button[type="submit"]').click();
      await acctA.locator(".pubkey").waitFor({ timeout: 120_000 });
      // The keeper's load failed, and BitLogin's frame heard it.
      const frameA = a.frames().find((f) => f.url().startsWith(signIn))!;
      await frameA.waitForFunction(() => (window as any).__keeperErrors > 0, undefined, { timeout: 30_000 });

      // World B: the same account, but no keeper carries A's open lock, so its PIN is asked there; and it opens.
      const b = await context.newPage();
      const panelB = await showPanel(b, "account", shell2);
      const acctB = panelB.locator("#account-slot bitlogin-auth");
      await acctB.locator('form[data-form="lock-open"]').waitFor({ timeout: 120_000 });
      await sleep(1200);
      await acctB.locator('input[name="lockPin"]').fill("pin-428517");
      await acctB.locator('form[data-form="lock-open"] button[type="submit"]').click();
      await acctB.locator(".pubkey").waitFor({ timeout: 120_000 });
      expect((await acctB.locator(".pubkey").innerText()).trim()).toBe(shown);
      // A is still open: its own lock, untouched.
      expect(await acctA.locator(".pubkey").isVisible()).toBe(true);
    } finally {
      await browser.close();
    }
  }, 600_000);

  /**
   * BitLogin's accounts brought to its second address (docs/one-site-login.md), as to login.bitportal.network: an
   * account kept at the first address with its lock on, brought at the panel's one press, with the PIN typed once in
   * the first address's window; then signed in at the second, with the lock as it was, and no PIN asked again.
   */
  it("brings an account and its lock from BitLogin's other address at one press, with no PIN twice", async () => {
    const browser = await launch();
    try {
      const context = await browser.newContext();
      const own = await context.newPage();
      await own.goto(`${signIn}/connect/widget-test.html`);
      const w = own.locator("bitlogin-auth");
      const shown = await create(w);
      for (let i = 0; i < 10 && !(await w.locator('input[name="newLockPin"]').isVisible()); i++) {
        await w.locator('[data-action="goto-lock-settings"]').first().click({ timeout: 30_000 }).catch(() => {});
        await w.locator('input[name="newLockPin"]').waitFor({ timeout: 10_000 }).catch(() => {});
      }
      await w.locator('input[name="newLockPin"]').fill("pin-428517");
      await w.locator('input[name="newLockPinAgain"]').fill("pin-428517");
      await w.locator('form[data-form="lock-enable"] button[type="submit"]').click();
      await w.locator('[data-action="lock-off"]').waitFor({ timeout: 60_000 });
      await w.locator('[data-action="goto-dashboard"]').first().click();
      await sleep(1200);
      await w.locator('[data-action="lock-now"]').click();
      await w.locator('form[data-form="lock-open"]').waitFor({ timeout: 60_000 });
      await own.close();

      // The second address's panel: nobody signed in, so it offers to bring the account.
      const page = await context.newPage();
      await page.goto(`${shell}/shell-new.html`);
      await page.evaluate(() => (window as any).show("account"));
      await page.waitForFunction(() => (window as any).said.some((m: { t: string }) => m.t === "ready"), undefined, { timeout: 60_000 });
      const panel = page.frameLocator("#panel");
      await panel.locator("#bring-go").waitFor({ state: "visible", timeout: 60_000 });
      await sleep(1200);
      const opened = context.waitForEvent("page");
      await panel.locator("#bring-go").click();
      const win = await opened;
      expect(new URL(win.url()).origin).toBe(signIn);
      // Locked there: the PIN, once, in the first address's own window.
      const there = win.locator("bitlogin-auth");
      await there.locator('form[data-form="lock-open"]').waitFor({ timeout: 60_000 });
      await sleep(1200);
      await there.locator('input[name="lockPin"]').fill("pin-428517");
      await there.locator('form[data-form="lock-open"] button[type="submit"]').click();
      await win.waitForEvent("close", { timeout: 120_000 });

      // Brought: the panel, loaded again, is signed in as that account, with its lock on, and asks no PIN.
      const acct = page.frameLocator("#panel").locator("#account-slot bitlogin-auth");
      await acct.locator(".pubkey").waitFor({ timeout: 120_000 });
      expect((await acct.locator(".pubkey").innerText()).trim()).toBe(shown);
      expect(await acct.locator('form[data-form="lock-open"]').isVisible()).toBe(false);
      await acct.locator('[data-action="lock-now"]').waitFor({ timeout: 30_000 });
      expect(await page.frameLocator("#panel").locator("#bring").isVisible()).toBe(false);
    } finally {
      await browser.close();
    }
  }, 900_000);
  it("the BitLogin allowance on BitRelay (docs/bitrelay-enroll.md), against a stand-in: offered once on the account page, BitRelay's disclosure shown as it is, a 'try later' kept and claimed on a later visit, and nothing asked once enrolled; every call carries a fresh proof for exactly it", async () => {
    const browser = await launch();
    try {
      const context = await browser.newContext();
      // Only where a test puts a stand-in does a local copy ask "BitRelay" at all: the real one is never reached from here.
      await context.addInitScript(() => void ((window as any).bitloginBitrelayStandIn = true));
      const calls: Array<{ path: string; method: string; body: string; proof: any; origin: string | undefined }> = [];
      let enrolled = false;
      let claims = 0;
      let busyUntil = 0;
      const cors = (origin: string | undefined) => ({ "access-control-allow-origin": origin ?? "", "access-control-allow-headers": "Authorization, Content-Type", "access-control-allow-methods": "GET, POST", "access-control-expose-headers": "Retry-After", vary: "Origin" });
      await context.route("https://relay.bitblocks.network/**", async (route) => {
        const request = route.request();
        const origin = (await request.allHeaders()).origin;
        if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors(origin) });
        const path = new URL(request.url()).pathname;
        const auth = (await request.allHeaders()).authorization ?? "";
        const proof = auth.startsWith("Nostr ") ? JSON.parse(Buffer.from(auth.slice(6), "base64").toString("utf8")) : null;
        const body = request.postData() ?? "";
        calls.push({ path, method: request.method(), body, proof, origin });
        const json = (status: number, value: unknown, extra: Record<string, string> = {}) => route.fulfill({ status, contentType: "application/json", headers: { ...cors(origin), ...extra }, body: JSON.stringify(value) });
        const plan = { id: "bitlogin", label: "BitLogin allowance", liveBytes: 10_000_000, dailyEvents: 100 };
        if (path === "/v1/me/usage") return json(200, { account: { enrolled, ...(enrolled ? { plan } : {}) } });
        if (path === "/v1/enrollment/challenge") return enrolled ? json(200, { alreadyEnrolled: true }) : json(201, { pubkey: proof?.pubkey, challenge: `ch-${calls.length}`, expiresAt: 0, policyVersion: "2026-12", disclosure: "BitRelay keeps your public key, the time and how the key came.\nNothing else.", plan });
        if (path === "/v1/enrollment/claim") {
          claims++;
          if (Date.now() < busyUntil || claims === 1) {
            busyUntil = Date.now() + 1500;
            return json(429, { error: { code: "enrollment-busy", message: "later" }, requestId: "r" }, { "retry-after": "1" });
          }
          enrolled = true;
          return json(201, { pubkey: proof?.pubkey, alreadyEnrolled: false, account: { enrolled: true, setup: "new", plan } });
        }
        return json(404, { error: { code: "not-found" } });
      });
      const page = await context.newPage();
      await page.goto(`${signIn}/connect/widget-test.html`);
      const w = page.locator("bitlogin-auth");
      // The mark of a success, as a person meets it: it covers what is under it, takes the press, and is soon gone.
      await page.evaluate(() => {
        const root = document.querySelector("bitlogin-auth")!.shadowRoot!;
        new MutationObserver(() => {
          const mark = root.querySelector("[data-success-overlay]");
          const seen = ((window as any).marks ??= []) as { from: number; to: number; covers: boolean }[];
          const last = seen.at(-1);
          if (mark && (!last || last.to)) {
            const box = mark.getBoundingClientRect();
            const at = root.elementFromPoint(box.left + box.width / 2, box.top + Math.min(box.height, innerHeight) / 2);
            seen.push({ from: performance.now(), to: 0, covers: !!at && mark.contains(at) });
          } else if (!mark && last && !last.to) last.to = performance.now();
        }).observe(root, { childList: true, subtree: true });
      });
      await create(w);
      const me = await page.evaluate(() => (window as any).bitlogin.activeSession().publicKey as string);
      await page.waitForFunction(() => (window as any).marks?.length > 0 && (window as any).marks.every((m: any) => m.to));
      const marks = await page.evaluate(() => (window as any).marks as { from: number; to: number; covers: boolean }[]);
      expect(marks.every((m) => m.covers), JSON.stringify(marks)).toBe(true);
      expect(marks.every((m) => m.to - m.from >= 290), JSON.stringify(marks)).toBe(true);
      // Offered once, with the lasting row beside the account's other actions.
      await w.locator("[data-bitrelay-offer]").waitFor({ timeout: 30_000 });
      expect(await w.locator("[data-bitrelay-row]").innerText()).toBe("Get more storage on BitRelay");
      expect(await w.locator("[data-bitrelay-row] + p").innerText()).toBe("Free: 25 MB for files, 10 MB for your posts and settings, and more uploads a day. BitLogin uses the 10 MB right away. Worlds can keep your saves there too.");
      // For a look by eye, only where a folder is named for it.
      const shots = process.env.BITLOGIN_SHOTS;
      // The mark that says they're signed in lies over the page for a second: the picture is of what it leaves.
      if (shots) {
        await page.waitForFunction(() => {
          const mark = document.querySelector("bitlogin-auth")?.shadowRoot?.querySelector(".success-overlay");
          return !mark || getComputedStyle(mark).opacity === "0";
        });
        await page.screenshot({ path: `${shots}/more-storage-offer.png`, fullPage: true });
      }
      await w.locator('[data-bitrelay-offer] [data-action="bitrelay-begin"]').click();
      await w.locator("[data-bitrelay-confirm]").waitFor({ timeout: 30_000 });
      expect(await w.locator("[data-bitrelay-disclosure]").innerText()).toBe("BitRelay keeps your public key, the time and how the key came.\nNothing else.");
      if (shots) await page.screenshot({ path: `${shots}/more-storage-confirm.png`, fullPage: true });
      // A new account's key is rebuilt from its phrase: no private-key question.
      expect(await w.locator("#bitrelay-key-saved").count()).toBe(0);
      await w.locator('[data-action="bitrelay-claim"]').click();
      await w.locator("[data-bitrelay-later]").waitFor({ timeout: 30_000 });
      // A later visit, after BitRelay's "try later": the yes was kept, and is claimed with no second disclosure.
      await page.waitForTimeout(1600);
      await page.reload();
      await w.locator("[data-bitrelay-done]").waitFor({ timeout: 60_000 });
      expect(await w.locator("[data-bitrelay-done]").innerText()).toContain("Done: your account has more storage on BitRelay.");
      expect(enrolled).toBe(true);
      // Enrolled: another visit asks BitRelay nothing.
      const asked = calls.length;
      await page.reload();
      await w.locator(".pubkey").waitFor({ timeout: 60_000 });
      await page.waitForTimeout(2000);
      expect(calls.length).toBe(asked);
      expect(await w.locator("[data-bitrelay-row]").count()).toBe(0);
      expect(await w.locator("[data-bitrelay-has]").innerText()).toBe("Your account has more storage on BitRelay.");
      // Every call: from BitLogin's own page, with a proof signed by the account for exactly that call, each once.
      expect(calls.map((c) => c.path)).toEqual(["/v1/me/usage", "/v1/enrollment/challenge", "/v1/enrollment/claim", "/v1/me/usage", "/v1/enrollment/challenge", "/v1/enrollment/claim"]);
      for (const c of calls) {
        expect(c.origin).toBe(signIn);
        expect(verifyNostrEvent(c.proof)).toBe(true);
        expect(c.proof).toMatchObject({ kind: 27235, pubkey: me, content: "" });
        const tag = (name: string) => (c.proof.tags as string[][]).find((t) => t[0] === name)?.[1];
        expect(tag("u")).toBe(`https://relay.bitblocks.network${c.path}`);
        expect(tag("method")).toBe(c.method);
        expect(tag("payload")).toBe(c.method === "POST" ? createHash("sha256").update(c.body).digest("hex") : undefined);
        expect(Math.abs(c.proof.created_at - Date.now() / 1000)).toBeLessThan(120);
      }
      expect(new Set(calls.map((c) => (c.proof.tags as string[][]).find((t) => t[0] === "nonce")?.[1])).size).toBe(calls.length);
      expect(JSON.parse(calls[5]!.body)).toEqual({ challenge: "ch-5", setup: "new" });
    } finally {
      await browser.close();
    }
  }, 600_000);
});
