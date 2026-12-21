/**
 * A shop showing BitLogin's buy panel inside its own page (docs/paying.md PY15), with stand-in relays and one
 * throwaway account. In its own file, with its own relays and servers, apart from storageAccess.e2e (the
 * orchestrator, 2026-12-17: that file went red 3 of 3 full runs with this test in it, and 0 of 6 without).
 * Runs where Playwright's full Chromium is installed.
 */
import { createServer, type IncomingMessage, type ServerResponse, type Server } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BrowserContext, Page } from "playwright";
import { MockRelay } from "../../../core/src/test-support/mockRelay.js";
import { verifyNostrEvent } from "../../../core/src/nostr/event.js";
import { createHash } from "node:crypto";
import { startMockBlossom, type MockBlossom } from "../drive/mockBlossom.js";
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

describe.skipIf(!playwright)("BitLogin's buy panel inside a shop's own page", () => {
  let relaySet: MockRelay[];
  let relays = "";
  let blossom: MockBlossom;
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
    // A shop that shows BitLogin's panel inside its own page for a purchase (PY15): the panel's frame goes into an
    // element inside a shadow root, as BitUnlock's checkout gives it.
    if (url.pathname === "/store.html")
      return html(`<!doctype html><meta charset="utf-8"><div id="host"></div><script type="module">
  import { createBitLoginClient } from "/vendor/bitlogin/bitlogin-client.js";
  const c = createBitLoginClient({ at: "${signIn}", permissions: { name: "A shop", sign: [1] } });
  const slot = document.createElement("div");
  document.getElementById("host").attachShadow({ mode: "open" }).append(slot);
  window.c = c;
  window.slot = slot;
  window.buy = (listing) => ((window.result = undefined), c.buy(listing, { panel: slot }).then((r) => (window.result = r ?? null)));
</script>`);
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
    blossom = await startMockBlossom();
    signIn = await listen("localhost");
    world = await listen("127.0.0.1");
    shell = await listen("127.0.0.2");
    shell2 = await listen("127.0.0.3");
    newIn = await listen("127.0.0.4");
  }, 60_000);

  afterAll(async () => {
    for (const s of servers) s.close();
    await Promise.all((relaySet ?? []).map((r) => r.close()));
    await blossom?.close();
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
    const status = win.locator("#status");
    await expect.poll(() => status.innerText(), { timeout: 60_000 }).toMatch(/asking to sign notes as you|No BitLogin signer was found/u);
    return status.innerText();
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


  it("a shop shows BitLogin's panel inside its own page for a purchase (docs/paying.md PY15): no window; the purchase waits on the panel; ended there, the page hears null and the frame is gone", async () => {
    // Storage shared, as where the browser lets BitLogin keep it: this is about the panel in the page, not storage.
    const browser = await playwright!.chromium.launch({ channel: "chromium" });
    try {
      const context = await browser.newContext();
      await makeAccount(context);
      const page = await context.newPage();
      await page.goto(`${world}/store.html`);
      await page.waitForFunction(() => !!(window as any).c?.state().known, undefined, { timeout: 60_000 });
      // The shop is allowed once, as any application is, in BitLogin's window. The purchase after it opens none.
      const allowing = context.waitForEvent("page");
      await page.evaluate(() => void (window as any).c.signIn());
      const allow = await allowing;
      await allow.locator("#allow-app").waitFor({ state: "visible", timeout: 30_000 });
      await allow.waitForTimeout(1000);
      await allow.locator("#allow-app").click();
      let windows = 0;
      context.on("page", () => windows++);
      await page
        .waitForFunction(() => (window as any).c?.state().signedIn === true, undefined, { timeout: 60_000 })
        .catch(async (err) => {
          throw new Error(`the shop never saw the account signed in: ${JSON.stringify(await page.evaluate(() => (window as any).c?.state()))}`, { cause: err });
        });
      // On a local copy, a local shop is the one host; BitLogin's real address names its sites one by one.
      expect(await page.evaluate(() => (window as any).c.panelHosts)).toEqual([new URL(world).origin]);
      // A listing nobody sells: the panel says so, and it is still the panel, in the page, that says it.
      await page.evaluate((l) => void (window as any).buy(l), `30078:${"ab".repeat(32)}:nothing here`);
      const panel = page.frameLocator("#host >> iframe");
      await panel
        .locator('[data-shop="done"]')
        .waitFor({ state: "visible", timeout: 60_000 })
        .catch(async (err) => {
          const framed = await page.evaluate(() => ({ frame: !!(window as any).slot.querySelector("iframe"), result: (window as any).result }));
          const shown = framed.frame ? await panel.locator("body").innerText({ timeout: 5000 }).catch(() => "(unreadable)") : "";
          throw new Error(`no purchase in the panel: ${JSON.stringify(framed)} ${shown.replace(/\s+/gu, " ").slice(0, 400)}`, { cause: err });
        });
      expect(await page.evaluate(() => (window as any).slot.querySelector("iframe")?.getAttribute("allow"))).toBe("publickey-credentials-get; storage-access");
      expect(await page.evaluate(() => (window as any).result)).toBeUndefined();
      expect(windows, "no BitLogin window was opened").toBe(0);
      await page.waitForTimeout(1000);
      await panel.locator("#shop-close").click();
      await page.waitForFunction(() => (window as any).result === null, undefined, { timeout: 30_000 });
      await page.waitForFunction(() => !(window as any).slot.querySelector("iframe"), undefined, { timeout: 10_000 });
      expect(windows).toBe(0);

      // Errors with context (the owner, 2026-12-17): a proof for an address the shop didn't ask for is refused, and
      // the shop hears only that. BitLogin's own /sites/ page says why, with what to do; whyRefused() opens it.
      const proof = { kind: 27235, content: "", created_at: Math.floor(Date.now() / 1000), tags: [["u", "https://api.bitunlock.network/v1/quotes"], ["method", "POST"]] };
      const heard = await page.evaluate((e) => (window as any).c.signEvent(e).then(() => "signed", (err: Error) => String(err?.message ?? err)), proof);
      expect(heard).not.toBe("signed");
      expect(heard).not.toContain("api.bitunlock.network");
      const opening = context.waitForEvent("page");
      expect(await page.evaluate(() => (window as any).c.whyRefused())).toBe(true);
      const why = await opening;
      expect(new URL(why.url()).pathname).toBe("/sites/");
      const said = why.locator("#refused-list");
      await said.getByText("It didn't ask, when you allowed it, to sign kind 27235 (a proof for a web request).").waitFor({ timeout: 30_000 });
      expect(await said.getByRole("button", { name: "Copy this for the site" }).count()).toBe(1);

      // The person's Drive in the site's own page (docs/files.md F6c): client.drive, with no frame and no window. A local
      // copy of BitLogin lets a local page use it (the rule for relay.bitblocks.network in production).
      const windowsBefore = windows;
      const drove = await page.evaluate(async () => {
        const d = (window as any).c.drive;
        const root = await d.list();
        const made = await d.newFolder("root", "Photos");
        await d.rename({ folder: made.id }, "Holiday photos");
        const after = await d.list();
        const inside = await d.list(made.id);
        const saved = await d.put(made.id, { name: "a.txt", bytes: new TextEncoder().encode("hi") }, { private: true }).then(() => "saved", (e: any) => `${e.name}:${e.code}`);
        const found = await d.find("0".repeat(64));
        const bad = await d.list("not a folder").then(() => "listed", (e: any) => e.code);
        await d.remove({ folder: made.id });
        const gone = await d.list();
        return { root: root.folder, rootFiles: root.files.length, folders: after.folders.map((f: any) => f.name), path: inside.path.map((f: any) => f.name), saved, found, bad, left: gone.folders.length };
      });
      expect(drove.root).toEqual({ id: "root", name: "Files", parent: "" });
      expect(drove.folders).toContain("Holiday photos");
      expect(drove.path).toEqual(["Files", "Holiday photos"]);
      // This throwaway account chose no file server: the save fails with a code, and nothing is paid or sent.
      expect(drove.saved).toBe("BitLoginDriveError:invalid");
      expect(drove.found).toBeNull();
      expect(drove.bad).toBe("refused");
      expect(drove.left).toBe(drove.folders.length - 1);
      expect(windows, "the Drive opened no window").toBe(windowsBefore);
      expect(await page.evaluate(() => (window as any).slot.querySelector("iframe"))).toBeNull();
      // The folder's removal is noted once, by name, on the person's own /sites/ page.
      const openingSites = context.waitForEvent("page");
      expect(await page.evaluate(() => (window as any).c.whyRefused())).toBe(true);
      const sites = await openingSites;
      await sites.locator("#drive-acts-list").getByText("Holiday photos").waitFor({ timeout: 30_000 });
      expect(await sites.locator("#drive-acts-list li").count()).toBe(1);
      await sites.close();

      // A file server chosen on BitLogin's own Files page, in another tab, while this site holds the Drive open: used at
      // once, with no reload. Then files really go there and back (BitRelay's trial, 2026-12-21: every upload was
      // stopped inside BitLogin's frame, and no test here had ever sent one).
      const own = await context.newPage();
      await own.goto(`${signIn}/connect/#files`);
      const serversPage = own.locator('[data-files="servers"]');
      const browsing = own.locator('[data-files="browse"]');
      await serversPage.or(browsing).first().waitFor({ state: "visible", timeout: 60_000 });
      if (await browsing.isVisible()) await own.locator("#files-go-servers").click();
      await own.locator("#files-server").fill(blossom.url);
      await own.locator('#files-server-form button[type="submit"]').click();
      await own.locator(`#files-mine li[data-server="${blossom.url}"]`).waitFor({ timeout: 30_000 });
      await own.close();
      const sent = await page.evaluate(async () => {
        const d = (window as any).c.drive;
        const read = (f: any) => new TextDecoder().decode(f.bytes);
        const bytes = (t: string) => new TextEncoder().encode(t);
        const secret = await d.put("root", { name: "diary.txt", type: "text/plain", bytes: bytes("dear diary") }, { private: true });
        const open = await d.put("root", { name: "notice.txt", type: "text/plain", bytes: bytes("a notice") }, { private: false });
        const back = [read(await d.get(secret.id)), read(await d.get(open.id))];
        const noLink = await d.link(secret.id);
        const link = await d.link(open.id);
        const shared = await d.share(secret.id);
        const publicBytes = await fetch(shared).then((r) => r.text());
        await d.unshare(secret.id);
        const goneNow = await fetch(shared).then((r) => r.status);
        const stillReads = read(await d.get(secret.id));
        return { back, noLink, link, publicBytes, goneNow, stillReads, ids: [secret.id, open.id] };
      });
      const sha = (t: string) => createHash("sha256").update(t).digest("hex");
      expect(sent).toMatchObject({ back: ["dear diary", "a notice"], noLink: null, link: `${blossom.url}/${sha("a notice")}`, publicBytes: "dear diary", goneNow: 404, stillReads: "dear diary" });
      // Two files held: the public one as it is, and the private one sealed.
      expect(blossom.blobs.size).toBe(2);
      for (const held of blossom.blobs.values()) expect(held.bytes.toString("utf8")).not.toContain("dear diary");
      // The server refuses: the site has BitLogin's own words for it, to show.
      blossom.closed = true;
      const refusedPut = await page.evaluate(() => (window as any).c.drive.put("root", { name: "b.txt", type: "text/plain", bytes: new Uint8Array([1]) }, { private: false }).then(() => null, (e: any) => ({ code: e.code, message: e.message })));
      blossom.closed = false;
      expect(refusedPut).toEqual({ code: "server-refused", message: "The server would not take the file." });
      // The frame reaches their file server and still nothing else.
      const signer = page.frames().find((f) => new URL(f.url()).pathname.startsWith("/signer/"))!;
      expect(await signer.evaluate(() => fetch("https://stranger.example/").then(() => "reached", (e) => String(e.message)))).toBe("That address isn't one of your mints or file servers.");
      await page.evaluate(async (ids) => { for (const file of ids) await (window as any).c.drive.remove({ file }); }, sent.ids);
      expect(blossom.blobs.size).toBe(0);

      // Not a site with a file server of its own: no hashes, and nothing else said.
      expect(await page.evaluate(() => (window as any).c.driveHashes())).toEqual([]);
    } finally {
      await browser.close();
    }
  }, 300_000);
});
