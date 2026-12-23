/**
 * A measurement, never merged and never a test: does a site that was allowed find its visitor signed in again, in a new
 * tab, after its last tab closed, and after the browser was started again? A browser of the machine's own, a profile made
 * for this run and thrown away, a throwaway account, stand-in relays, and no address outside this machine.
 *   node lost-sign-in.mjs <browser's path> <name for the report> [cases, as 1,2,3]
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, normalize, resolve } from "node:path";
import { chromium, type BrowserContext, type Locator, type Page } from "playwright";
import { MockRelay } from "../../core/src/test-support/mockRelay.js";
import { liveHeaders } from "../src/e2e/liveHeaders.js";
import { startMockUnlock } from "../src/pay/mockUnlock.js";

const [browserPath, label = "browser", only = ""] = process.argv.slice(2);
if (!browserPath || !existsSync(browserPath)) throw new Error("name the browser's path");
const DIST = resolve(process.env.BITLOGIN_PANEL_DIST ?? "packages/demo/dist");
const SITE = "https://portal.bitblocks.network";
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".wasm": "application/wasm" };
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

const relaySet = await Promise.all([MockRelay.start(), MockRelay.start(), MockRelay.start()]);
const relays = relaySet.map((r) => r.url).join(",");
/** BitUnlock's API stood in, with pretend sats. BitLogin's pages take it only at a local address (LSI_AT, case l). */
const unlock = await startMockUnlock({ invoice: () => "", paid: () => false }, { sandbox: true });
const own = `<!doctype html><meta charset="utf-8"><title>BitLogin's own widget</title><bitlogin-auth vault-relays="${relays}" discovery-relays="${relays}"></bitlogin-auth><script type="module" src="/vendor/bitlogin/bitlogin.js"></script>`;
/** BitLogin's built files at any address: null where there is none. */
const served = (pathname: string): { headers: Record<string, string>; body: Buffer | string } | null => {
  if (pathname === "/connect/widget-test.html") return { headers: { "content-type": MIME[".html"]! }, body: own };
  const relative = pathname.endsWith("/") ? `${pathname}index.html` : pathname;
  const file = join(DIST, normalize(relative).replace(/^(\.\.[/\\])+/u, ""));
  if (!existsSync(file)) return null;
  let body: Buffer | string = readFileSync(file);
  if (relative.endsWith("/index.html")) body = body.toString("utf8").replace('<html lang="en">', `<html lang="en" data-vault-relays="${relays}" data-discovery-relays="${relays}" data-listing-relays="${relays}" data-unlock-service="${unlock.named}">`);
  return { headers: { ...liveHeaders(pathname), "content-type": MIME[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" }, body };
};
const server = createServer((req: IncomingMessage, res: ServerResponse) => {
  const got = served(new URL(req.url ?? "/", "http://x").pathname);
  if (!got) return void res.writeHead(404).end();
  res.writeHead(200, got.headers).end(got.body);
});
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
/**
 * BitLogin's own address by name, as people have it, answered from this build by the browser's own route and never by the
 * live site (no name outside this machine is found). LSI_LOCAL=1 puts it at localhost instead, to tell the two apart.
 */
const AT = process.env.LSI_AT ? process.env.LSI_AT : !process.env.LSI_LOCAL ? "https://bitlogin.network" : `http://localhost:${(server.address() as { port: number }).port}`;

/** BitPortal's own request (src/shared/session.ts, permissionsFor), with "messages" where the address says so. */
const sitePage = `<!doctype html><meta charset="utf-8"><title>a site</title><button id="in">Sign in with BitLogin</button><script type="module">
  import { createBitLoginClient } from "/vendor/bitlogin/bitlogin-client.js";
  const more = location.search.includes("messages");
  const began = performance.now();
  window.said = [];
  addEventListener("message", (e) => {
    const d = e.data;
    if (e.origin !== "${AT}" || !d || d.nswp !== "nswp-signer" || (d.t !== "state" && d.t !== "ready")) return;
    window.said.push({ ms: Math.round(performance.now() - began), t: d.t, asked: !!d.id, unlocked: d.unlocked, guest: d.guest, remembered: d.remembered, set: d.permissions ? d.permissions.sign.length : 0, familyTaken: d.familyTaken, known: !!d.known });
  });
  const sign = [1, 27300, 27302, 27303, 30004, 30078, 37300, 37305, ...(more ? [13, 10050, 22242] : [])].sort((a, b) => a - b);
  // At BitPulse's address, BitPulse's own request (its apps/inbox/app.js): one kind, one peer, no family and no guest.
  const c = window.c = createBitLoginClient(location.hostname.startsWith("pulse.") ? { at: "${AT}", permissions: { name: "BitPulse", sign: [27235], peers: ["79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798"] } } : { at: "${AT}", permissions: { name: "BitPortal", sign, appData: ["bitportal/"], read: more ? [13, 1059, 30078] : [30078] }, family: "https://*.bitblocks.network", guest: true });
  // BitPortal's note of who is signed in, kept as keepRecord does: every tab of the site shares it.
  const keep = (s) => s.signedIn ? localStorage.setItem("note", s.pubkey) : localStorage.removeItem("note");
  // Which came first in this tab, by the clock: its own frame's word, or another tab changing the shared note.
  window.order = [];
  addEventListener("storage", (e) => { if (e.key === "note" || e.key === null) window.order.push({ at: Date.now(), what: e.newValue ? "another tab wrote the note" : "another tab removed the note" }); });
  c.onChange((s) => window.order.push({ at: Date.now(), what: s.signedIn ? "own frame: signed in" : s.guest ? "own frame: guest" : "own frame: nobody" }));
  window.first = await c.ready();
  keep(c.state());
  c.onChange(keep);
  document.getElementById("in").onclick = () => { window.pressed = c.signIn(); };
  // A second client beside the page's own, asking for files (24242): with the page's own set, or for files alone.
  window.addSecond = async (alone) => {
    window.c2 = createBitLoginClient({ at: "${AT}", permissions: alone ? { name: "BitPortal", sign: [24242], appData: [], read: [] } : { name: "BitPortal", sign: [...sign, 24242].sort((a, b) => a - b), appData: ["bitportal/"], read: more ? [13, 1059, 30078] : [30078] }, family: "https://*.bitblocks.network", guest: true });
    const first = await window.c2.ready();
    document.getElementById("in").onclick = () => { window.pressed = window.c2.signIn(); };
    return first;
  };
  window.up = true;
</script>`;

/** A world of the family, as its kit asks: nothing but the family, and its guest where nobody is signed in. */
const WORLD = "https://world.bitblocks.network";
const worldPage = `<!doctype html><meta charset="utf-8"><title>a world</title><script type="module">
  window.said = [];
  addEventListener("message", (e) => { if (e.origin === "${AT}" && e.data?.nswp === "nswp-signer" && (e.data.t === "state" || e.data.t === "ready")) window.said.push(e.data); });
  window.askWorld = (m) => { const id = "w" + (window.nth = (window.nth ?? 0) + 1); document.getElementById("kit").contentWindow.postMessage({ nswp: "nswp-signer", v: 1, id, ...m }, "${AT}"); return id; };
  window.kit = () => { const f = document.createElement("iframe"); f.id = "kit"; f.src = "${AT}/signer/"; f.style.cssText = "width:1px;height:1px;border:0"; f.onload = () => setTimeout(() => window.askWorld({ t: "want", family: "https://*.bitblocks.network", guest: true }), 300); document.body.append(f); };
  if (location.hostname.startsWith("world.")) window.kit();
  window.up = true;
</script>`;

const brief = (s: any) => ({ signedIn: s.signedIn, needsMore: !!s.needsMore, guest: !!s.guest, remembered: s.remembered, familyTaken: s.familyTaken, canAsk: s.canAsk });
const look = async (page: Page) => {
  const got = await page.evaluate(() => ({ first: (window as any).first, now: (window as any).c.state(), said: (window as any).said, order: (window as any).order, note: !!localStorage.getItem("note") }));
  return { answerToWant: brief(got.first), now: brief(got.now), noteKept: got.note, order: got.order, frameSaid: got.said };
};
/** The names of what is kept, never what is in it: in each signer frame's own store on a page, and in BitLogin's own. */
const keptNames = () =>
  new Promise<string[]>((ok) => {
    const r = indexedDB.open("bitlogin");
    r.onerror = () => ok(["unreadable"]);
    r.onsuccess = () => {
      if (!r.result.objectStoreNames.contains("kv")) return ok([]);
      const q = r.result.transaction("kv").objectStore("kv").getAllKeys();
      q.onsuccess = () => ok(q.result.map(String).filter((k) => /grant:|guest/u.test(k)));
      q.onerror = () => ok(["unreadable"]);
    };
  });
const store = async (page: Page) => {
  const frames = [];
  for (const f of page.frames()) if (f.url().startsWith(`${AT}/signer/`)) frames.push(await f.evaluate(keptNames).catch(() => ["unreadable"]));
  const top = await page.context().newPage();
  await top.goto(`${AT}/connect/widget-test.html`);
  const own = await top.evaluate(keptNames);
  await top.close();
  return { inFrames: frames, bitloginsOwn: own };
};
const openWorld = async (context: BrowserContext) => {
  const page = await context.newPage();
  await page.goto(`${WORLD}/`);
  await page.waitForFunction(() => (window as any).said.some((d: any) => d.id && d.t === "state"), undefined, { timeout: 60_000 });
  await sleep(2000);
  return page;
};
const worldSays = async (page: Page) => {
  const id = await page.evaluate(() => (window as any).askWorld({ t: "state" }) as string);
  await page.waitForFunction((i) => (window as any).said.some((d: any) => d.id === i), id, { timeout: 30_000 });
  const d = await page.evaluate((i) => (window as any).said.find((x: any) => x.id === i), id);
  return { unlocked: d.unlocked, guest: !!d.guest, remembered: d.remembered, set: !!d.permissions, known: !!d.known, untilMinutes: d.until ? Math.round((d.until - Date.now() / 1000) / 60) : null };
};
const open = async (context: BrowserContext, messages = false, spoil = false) => {
  const page = await context.newPage();
  if (spoil)
    // Keeping made to fail: the frame's request to keep the grant names another site, which its worker refuses.
    await page.addInitScript(() => {
      if (!location.pathname.startsWith("/signer/")) return;
      const post = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (this: Worker, ...args: any[]) {
        if (args[0]?.action === "signerKeep") args[0] = { ...args[0], payload: { ...args[0].payload, site: "https://elsewhere.example" } };
        return (post as any).apply(this, args);
      } as typeof post;
    });
  await page.goto(`${SITE}/agents/${messages ? "?messages" : ""}`);
  await page.waitForFunction(() => (window as any).up === true, undefined, { timeout: 60_000 });
  await sleep(3000);
  return page;
};
/** BitPulse's address: another application under the same top site, so the browser gives its frame the same store. */
const PULSE = "https://pulse.bitblocks.network";
const openPulse = async (context: BrowserContext) => {
  const page = await context.newPage();
  await page.goto(`${PULSE}/`);
  await page.waitForFunction(() => (window as any).up === true, undefined, { timeout: 60_000 });
  await sleep(3000);
  return page;
};
const closeFamily = async (context: BrowserContext) => {
  await context.newPage();
  for (const p of context.pages()) if (/^https:\/\/[a-z]+\.bitblocks\.network\//u.test(p.url())) await p.close();
};
const allow = async (context: BrowserContext, page: Page, remember: boolean, family = false) => {
  const coming = context.waitForEvent("page", { timeout: 60_000 });
  await page.bringToFront();
  await page.locator("#in").click();
  const win = await coming;
  await win.locator("#allow-app").waitFor({ state: "visible", timeout: 120_000 });
  const tick = win.locator("#remember-app");
  const shown = await tick.isVisible();
  if (shown) await tick.setChecked(remember);
  const words = (await win.locator("#ask-app").innerText()).split("\n").filter((l) => /remember|visit|lock|until|keep/iu.test(l));
  // What the frame answers the window (kept, or for this visit only), and what the window then tells the person.
  const heard: unknown[] = [];
  await win.exposeFunction("trialHeard", (m: unknown) => void heard.push(m));
  await win.evaluate(() => {
    addEventListener("message", (e) => { if (e.data?.nswp === "nswp-handoff" && e.data.t === "done") void (window as any).trialHeard({ frameSaid: "done", ok: e.data.ok, forVisit: e.data.forVisit === true }); });
    const status = document.getElementById("status")!;
    new MutationObserver(() => void (window as any).trialHeard({ windowSaid: status.textContent })).observe(status, { childList: true, characterData: true, subtree: true });
  });
  await sleep(1500);
  await win.locator(family ? "#allow-app-family" : "#allow-app").click();
  const yes = await page.evaluate(() => (window as any).pressed);
  await sleep(2000);
  return { yes, tickShown: shown, words, heard };
};
const create = async (w: Locator) => {
  await w.locator('[data-action="goto-create"]').first().click({ timeout: 60_000 });
  await w.locator('form[data-form="create-name"] input[name="loginName"]').fill(`trial-${Date.now().toString(36)}`);
  await w.locator('form[data-form="create-name"] button[type="submit"]').click();
  for (let i = 0; i < 120 && !(await w.locator("#generatedPassword").inputValue().catch(() => "")); i++) await sleep(250);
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
};
const lockOn = async (w: Locator) => {
  await w.locator('[data-action="goto-lock-settings"]').click();
  await w.locator('form[data-form="lock-enable"] input[name="newLockPin"]').fill("246810");
  await w.locator('form[data-form="lock-enable"] input[name="newLockPinAgain"]').fill("246810");
  await w.locator('form[data-form="lock-enable"] button[type="submit"]').click();
  await w.locator('[data-action="lock-off"]').waitFor({ timeout: 60_000 });
};

/** One profile, one account; the browser may be closed and started again on it. */
const inProfile = async (lock: boolean, work: (context: BrowserContext, restart: () => Promise<BrowserContext>) => Promise<unknown>) => {
  const dir = mkdtempSync(join(tmpdir(), "lost-sign-in-"));
  let context: BrowserContext | null = null;
  const start = async () => {
    // A --disable-features of our own takes the place of Playwright's whole list, so a site's frames are kept apart as in
    // people's browsers. Shields stay as they come.
    context = await chromium.launchPersistentContext(dir, {
      executablePath: browserPath,
      headless: false,
      serviceWorkers: "block",
      args: ["--disable-features=LocalNetworkAccessChecks", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1"]
    });
    if (AT.startsWith("https:"))
      await context.route(`${AT}/**`, (route) => {
        const got = served(new URL(route.request().url()).pathname);
        return got ? route.fulfill({ status: 200, headers: got.headers, body: got.body }) : route.fulfill({ status: 404, body: "" });
      });
    await context.route(`${ELSEWHERE}/**`, (route) => route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: `<!doctype html><meta charset="utf-8"><title>another site</title><iframe src="${AT}/signer/"></iframe>` }));
    await context.route("https://*.bitblocks.network/**", (route) => {
      const url = new URL(route.request().url());
      const path = url.pathname;
      if (url.origin === WORLD && !path.startsWith("/vendor/")) return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: worldPage });
      if (path.startsWith("/vendor/bitlogin/")) return route.fulfill({ status: 200, contentType: "text/javascript; charset=utf-8", body: readFileSync(join(DIST, path)) });
      return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", headers: { "cache-control": "no-store" }, body: sitePage });
    });
    return context;
  };
  try {
    const first = await start();
    const page = await first.newPage();
    await page.goto(`${AT}/connect/widget-test.html`);
    const w = page.locator("bitlogin-auth");
    await create(w);
    if (lock) await lockOn(w);
    await page.close();
    return await work(first, async () => {
      await context!.close();
      return start();
    });
  } finally {
    await (context as BrowserContext | null)?.close().catch(() => undefined);
    rmSync(dir, { recursive: true, force: true });
  }
};
const closeSite = async (context: BrowserContext) => {
  await context.newPage();
  for (const p of context.pages()) if (p.url().startsWith(SITE)) await p.close();
};
/** Signed in, then a second tab beside the first, and what the first says after it. */
const beside = async (context: BrowserContext, remember: boolean, spoil = false) => {
  const one = await open(context, false, spoil);
  const allowed = await allow(context, one, remember);
  const afterAllow = await look(one);
  const two = await look(await open(context));
  const firstTabAfterwards = await look(one);
  await one.reload();
  await one.waitForFunction(() => (window as any).up === true, undefined, { timeout: 60_000 });
  await sleep(3000);
  return { allowed, afterAllow, secondTab: two, firstTabAfterwards, firstTabReloaded: await look(one) };
};

/** Whether the browser lets BitLogin's frame, and a worker in it, keep anything: each store by itself, and why not. */
const canKeep = async (page: Page, address = `${AT}/signer/`) => {
  const frame = page.frames().find((f) => f.url().startsWith(address));
  if (!frame) return "no signer frame";
  return frame.evaluate(async () => {
    const inIdb = () => new Promise<string>((ok) => {
      try {
        const r = indexedDB.open("lsi-trial", 1);
        r.onupgradeneeded = () => void r.result.createObjectStore("s");
        r.onerror = () => ok(`refused: ${r.error?.name}`);
        r.onsuccess = () => {
          const had = r.result.transaction("s").objectStore("s").get("k");
          had.onsuccess = () => {
            const put = r.result.transaction("s", "readwrite").objectStore("s").put("kept", "k");
            put.onsuccess = () => ok(had.result === "kept" ? "kept from before" : "written now");
            put.onerror = () => ok(`write refused: ${put.error?.name}`);
          };
          had.onerror = () => ok(`read refused: ${had.error?.name}`);
        };
      } catch (e) {
        ok(`threw: ${(e as Error).name}`);
      }
    });
    let local: string;
    try {
      local = localStorage.getItem("lsi-trial") === "kept" ? "kept from before" : (localStorage.setItem("lsi-trial", "kept"), "written now");
    } catch (e) {
      local = `threw: ${(e as Error).name}`;
    }
    return { indexedDB: await inIdb(), localStorage: local, secure: isSecureContext, saysHasAccess: await document.hasStorageAccess().catch(() => "threw") };
  });
};

/** A site that has nothing to do with the family. */
const ELSEWHERE = "https://shop.elsewhere-trial.example";
/** BitLogin's frame on a page, listening on a channel, and on a shared worker, of this trial's own. */
const listenIn = async (page: Page) => {
  let frame = page.frames().find((f) => f.url().startsWith(`${AT}/signer/`));
  for (let i = 0; !frame && i < 40; i++) {
    await sleep(250);
    frame = page.frames().find((f) => f.url().startsWith(`${AT}/signer/`));
  }
  if (!frame) throw new Error(`no signer frame on ${new URL(page.url()).host}`);
  await frame.waitForLoadState("load");
  await frame.evaluate(() => {
    const w = window as any;
    w.lsi = { channel: [] as string[], shared: [] as string[], key: "none came" };
    try {
      w.lsiChannel = new BroadcastChannel("lsi-trial");
      w.lsiChannel.onmessage = async (e: MessageEvent) => {
        w.lsi.channel.push(e.data.words);
        if (!e.data.key) return;
        try {
          const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: e.data.iv }, e.data.key, e.data.sealed);
          const out = await crypto.subtle.exportKey("raw", e.data.key).then(() => "COULD BE READ", () => "can't be read");
          w.lsi.key = `opened "${new TextDecoder().decode(plain)}", extractable ${e.data.key.extractable}, ${out}`;
        } catch (err) {
          w.lsi.key = `came, but failed: ${(err as Error).name}`;
        }
      };
      w.lsiChannel.onmessageerror = () => void (w.lsi.key = "message could not be read");
    } catch (err) {
      w.lsi.channel.push(`refused: ${(err as Error).name}`);
    }
    try {
      const code = "const all=[];onconnect=(e)=>{const p=e.ports[0];all.push(p);p.onmessage=(m)=>all.forEach((o)=>o!==p&&o.postMessage(m.data));p.start()}";
      const shared = new SharedWorker(`data:text/javascript,${encodeURIComponent(code)}`, "lsi-trial");
      shared.onerror = () => void w.lsi.shared.push("worker refused");
      shared.port.onmessage = (e) => void w.lsi.shared.push(e.data);
      shared.port.start();
      w.lsiShared = shared;
    } catch (err) {
      w.lsi.shared.push(`refused: ${(err as Error).name}`);
    }
  });
  return frame;
};

const cases: Record<string, () => Promise<unknown>> = {
  "c whether BitLogin's frames in two tabs reach each other, and who else hears": () =>
    inProfile(false, async (context) => {
      const first = await listenIn(await open(context));
      const second = await listenIn(await open(context));
      // Another address of the same registrable site (a world), and a site with nothing to do with it.
      const sister = await listenIn(await openWorld(context));
      const strangerPage = await context.newPage();
      await strangerPage.goto(`${ELSEWHERE}/`);
      const stranger = await listenIn(strangerPage);
      const ownPageTop = await context.newPage();
      await ownPageTop.goto(`${AT}/signer/`);
      const top = await listenIn(ownPageTop);
      await sleep(1500);
      const sent = await first.evaluate(async () => {
        const w = window as any;
        try {
          const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
          const iv = crypto.getRandomValues(new Uint8Array(12));
          const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode("a trial"));
          w.lsiChannel.postMessage({ words: "plain" });
          w.lsiChannel.postMessage({ words: "with a key", key, iv, sealed });
          w.lsiShared?.port.postMessage("through the shared worker");
          return "sent";
        } catch (err) {
          return `failed: ${(err as Error).name} ${(err as Error).message}`;
        }
      });
      await sleep(3000);
      const heard = (frame: typeof first) => frame.evaluate(() => (window as any).lsi);
      return { sent, secondTabSameSite: await heard(second), worldOfTheSameSite: await heard(sister), anotherSite: await heard(stranger), bitloginsOwnPage: await heard(top) };
    }),
  "s what the browser lets BitLogin's frame keep": () =>
    inProfile(false, async (context, restart) => {
      const one = await open(context);
      const first = await canKeep(one);
      const secondTab = await canKeep(await open(context));
      await one.reload();
      await one.waitForFunction(() => (window as any).up === true, undefined, { timeout: 60_000 });
      const reloaded = await canKeep(one);
      await closeSite(context);
      await sleep(40_000);
      const allClosed = await canKeep(await open(context));
      const again = await restart();
      return { first, secondTab, reloaded, allClosed, afterRestart: await canKeep(await open(again)) };
    }),
  "0 a guest first; signed in with Remember on; then a world; then a new tab": () =>
    inProfile(false, async (context) => {
      const world = await openWorld(context);
      const asGuest = { world: await worldSays(world), store: await store(world) };
      const page = await open(context);
      const before = { page: await look(page), store: await store(page) };
      const allowed = await allow(context, page, true);
      const afterAllow = { page: await look(page), store: await store(page), firstWorld: await worldSays(world) };
      const second = await openWorld(context);
      const afterWorld = { world: await worldSays(second), store: await store(second), page: await look(page) };
      const fresh = await open(context);
      return { asGuest, before, allowed, afterAllow, afterWorld, newTab: await look(fresh), newTabStore: await store(fresh), firstTabAfterwards: await look(page) };
    }),
  "a a family frame at the site's own address, a guest, reaches its 24 hours": () =>
    inProfile(false, async (context) => {
      const page = await open(context);
      const allowed = await allow(context, page, true);
      // The kit's frame beside the page's own, as a room on this address has it: it holds the guest, with an end.
      await page.evaluate((at) => {
        const w = window as any;
        w.kitSaid = [];
        addEventListener("message", (e) => { if (e.origin === at && e.source === (document.getElementById("kit") as HTMLIFrameElement | null)?.contentWindow) w.kitSaid.push(e.data); });
        const f = document.createElement("iframe");
        f.id = "kit";
        f.src = `${at}/signer/`;
        f.onload = () => setTimeout(() => f.contentWindow!.postMessage({ nswp: "nswp-signer", v: 1, id: "k1", t: "want", family: "https://*.bitblocks.network", guest: true }, at), 300);
        document.body.append(f);
      }, AT);
      await page.waitForFunction(() => (window as any).kitSaid.some((d: any) => d.id === "k1"), undefined, { timeout: 60_000 });
      const kit = await page.evaluate(() => { const d = (window as any).kitSaid.find((x: any) => x.id === "k1"); return { unlocked: d.unlocked, guest: !!d.guest, set: !!d.permissions }; });
      const before = await store(page);
      const frame = await (await page.locator("#kit").elementHandle())!.contentFrame();
      await frame!.evaluate(() => { const real = Date.now.bind(Date); Date.now = () => real() + 25 * 3600_000; });
      await page.evaluate((at) => (document.getElementById("kit") as HTMLIFrameElement).contentWindow!.postMessage({ nswp: "nswp-signer", v: 1, id: "k2", t: "state" }, at), AT);
      await sleep(4000);
      return { allowed, kit, before, afterItsEnd: await store(page), firstTab: await look(page), newTab: await look(await open(context)) };
    }),
  "1 remember on: a second tab beside the first; 2 all closed, a minute; 3 the browser started again": () =>
    inProfile(false, async (context, restart) => {
      const first = await beside(context, true);
      await closeSite(context);
      await sleep(60_000);
      const allClosed = await look(await open(context));
      const again = await restart();
      return { ...first, afterAllClosed: allClosed, afterRestart: await look(await open(again)) };
    }),
  "d two addresses, a tab of the first left open: allowed at one, then at the other, then the first again; then all closed": () =>
    inProfile(false, async (context) => {
      const seen = async (page: Page) => ({ page: await look(page), store: await store(page) });
      const left = await openPulse(context);
      const one = await openPulse(context);
      const allowedPulse = await allow(context, one, true);
      const afterAllow = await seen(one);
      await one.close();
      await sleep(45_000);
      const two = await openPulse(context);
      const beforeTheOther = await seen(two);
      await two.close();
      const portal = await open(context);
      const portalBefore = await seen(portal);
      const allowedPortal = await allow(context, portal, true);
      const portalAfter = await seen(portal);
      const three = await openPulse(context);
      const afterTheOther = await seen(three);
      const tabLeftOpen = await look(left);
      await closeFamily(context);
      await sleep(60_000);
      const pulseAllClosed = await seen(await openPulse(context));
      return { allowedPulse, afterAllow, beforeTheOther, portalBefore, allowedPortal, portalAfter, afterTheOther, tabLeftOpen, pulseAllClosed, portalAllClosed: await seen(await open(context)) };
    }),
  "e two addresses, all tabs closed in between: the first again before the other is allowed, and after": () =>
    inProfile(false, async (context) => {
      const seen = async (page: Page) => ({ page: await look(page), store: await store(page) });
      const allowIfAsked = async (page: Page) => ((await look(page)).now.signedIn ? "still signed in, nothing asked" : allow(context, page, true));
      const allClosed = async () => {
        await closeFamily(context);
        await sleep(60_000);
      };
      const one = await openPulse(context);
      const allowedPulse = await allow(context, one, true);
      const afterAllow = await seen(one);
      await allClosed();
      const two = await openPulse(context);
      const beforeTheOther = await seen(two);
      const allowedAgain = await allowIfAsked(two);
      await allClosed();
      const portal = await open(context);
      const portalBefore = await seen(portal);
      const allowedPortal = await allow(context, portal, true);
      await allClosed();
      const afterTheOther = await seen(await openPulse(context));
      return { allowedPulse, afterAllow, beforeTheOther, allowedAgain, portalBefore, allowedPortal, afterTheOther, portalAtTheEnd: await seen(await open(context)) };
    }),
  "f the other address allowed WITH its family, then a long wait with its tab in the background": () =>
    inProfile(false, async (context) => {
      const seen = async (page: Page) => ({ page: await look(page), store: await store(page) });
      const one = await openPulse(context);
      const allowedPulse = await allow(context, one, true);
      await one.close();
      const portal = await open(context);
      const allowedPortal = await allow(context, portal, true, true);
      const portalAfter = await seen(portal);
      const two = await openPulse(context);
      const besideTheFamily = await seen(two);
      await two.close();
      // Something else in front, and the portal tab left behind it.
      const front = await context.newPage();
      await front.bringToFront();
      const minutes = Number(process.env.LSI_WAIT_MIN ?? 20);
      await sleep(minutes * 60_000);
      return { allowedPulse, allowedPortal, portalAfter, besideTheFamily, minutesWaited: minutes, afterTheWait: await seen(await openPulse(context)), portalAfterTheWait: await look(portal) };
    }),
  "g the only tab left of the site put to sleep by the browser, then a new tab": () =>
    inProfile(false, async (context) => {
      const seen = async (page: Page) => ({ page: await look(page), store: await store(page) });
      const one = await openPulse(context);
      const allowedPulse = await allow(context, one, true);
      const portal = await open(context);
      const allowedPortal = await allow(context, portal, true);
      await one.close();
      const tabs = await context.newPage();
      await tabs.goto("chrome://discards/");
      await tabs.bringToFront();
      const row = tabs.locator("tr", { hasText: "portal.bitblocks.network" }).first();
      const rowSays = async () => (await row.innerText({ timeout: 15_000 }).catch((e: Error) => `unreadable: ${e.message.split("\n")[0]}`)).replace(/\s+/gu, " ").slice(0, 400);
      const before = await rowSays();
      const pressed = await row.getByText(/urgent discard/iu).first().click({ timeout: 15_000 }).then(() => "pressed", (e: Error) => `not pressed: ${e.message.split("\n")[0]}`);
      // Longer than a browser needs to let go of what it kept for a site with no live page.
      await sleep(60_000);
      const asleep = { before, pressed, after: await rowSays(), tabsLeft: context.pages().map((p) => p.url()) };
      const newTab = await seen(await openPulse(context));
      const woken = await Promise.race([
        portal.bringToFront().then(() => sleep(8000)).then(() => look(portal)).catch((e: Error) => `can't be driven: ${e.message.split("\n")[0]}`),
        sleep(40_000).then(() => "didn't answer in 40 s")
      ]);
      return { allowedPulse, allowedPortal, asleep, newTab, woken };
    }),
  "4 remember off": () => inProfile(false, (context) => beside(context, false)),
  "5 remember on, BitLogin's lock on": () => inProfile(true, (context) => beside(context, true)),
  "6 remember on, keeping made to fail": () => inProfile(false, (context) => beside(context, true, true)),
  "7 a smaller Allow from a tab loaded earlier, after a larger one": () =>
    inProfile(false, async (context) => {
      const older = await open(context);
      const larger = await open(context, true);
      const allowedLarger = await allow(context, larger, true);
      const olderThen = await look(older);
      const allowedSmaller = await allow(context, older, true).catch((e: Error) => ({ failed: e.message.split("\n")[0] }));
      return { allowedLarger, olderThen, allowedSmaller, largerTabAfterwards: await look(larger), newTab: await look(await open(context, true)) };
    })
};

/** Files asked for in a second frame of the page's, after the page's own Allow with "messages". */
const second = (alone: boolean) =>
  inProfile(false, async (context) => {
    const page = await open(context, true);
    await allow(context, page, true);
    const pageBefore = await look(page);
    const secondBefore = brief(await page.evaluate((a) => (window as any).addSecond(a), alone));
    const pageBeside = await look(page);
    const allowed = await allow(context, page, true);
    const secondAfter = brief(await page.evaluate(() => (window as any).c2.state()));
    return { pageBefore, secondBefore, pageBeside, allowed, secondAfter, pageAfterwards: await look(page), newTab: await look(await open(context, true)) };
  });
cases["8 a second frame asks for the page's set and files"] = () => second(false);
cases["9 a second frame asks for files alone"] = () => second(true);

/** The only tab of the family, loaded again: at once, with a slow page, and with BitLogin's frame long in coming. */
cases["h the only tab, loaded again: at once, slowly, and with a slow frame"] = () =>
  inProfile(false, async (context) => {
    const page = await open(context);
    const allowed = await allow(context, page, true, true);
    const again = async () => {
      await page.reload({ timeout: 120_000 });
      await page.waitForFunction(() => (window as any).up === true, undefined, { timeout: 120_000 });
      await sleep(3000);
      return { page: await look(page), familyTabs: context.pages().filter((p) => p.url().includes("bitblocks.network")).length };
    };
    const late = async (what: string, ms: number) => {
      const wait = async (route: import("playwright").Route) => {
        await sleep(ms);
        await route.fallback();
      };
      await context.route(what, wait);
      try {
        return await again();
      } finally {
        await context.unroute(what, wait);
      }
    };
    return { allowed, atOnce: await again(), pageAfter8s: await late(`${SITE}/agents/**`, 8000), pageAfter45s: await late(`${SITE}/agents/**`, 45_000), frameAfter45s: await late(`${AT}/signer/**`, 45_000), atOnceAgain: await again() };
  });

/**
 * The only tab loads itself again, as BitPortal's Refresh does: `location.reload()` in the page, 0.15 s after a press in a
 * frame inside it. Five times for each way. Meanwhile, each second: whether the old page and BitLogin's frame in it still
 * answer, so it is seen how long nothing of the family was open. Where a sign-in was lost, it is allowed anew for the next.
 */
const reloads = (what: string | null, ms: number) =>
  inProfile(false, async (context) => {
    const page = await open(context);
    await allow(context, page, true, true);
    if (what)
      await context.route(what, async (route) => {
        if (slow) await sleep(ms);
        await route.fallback();
      });
    let slow = false;
    const tries = [];
    for (let i = 0; i < 5; i++) {
      await page.evaluate(() => {
        (window as any).old = true;
        const inner = document.body.appendChild(document.createElement("iframe"));
        inner.id = "inner";
        const button = inner.contentDocument!.body.appendChild(inner.contentDocument!.createElement("button"));
        button.textContent = "Refresh";
        button.onclick = () => setTimeout(() => location.reload(), 150);
      });
      slow = true;
      const began = Date.now();
      await page.frameLocator("#inner").locator("button").click();
      const alive: string[] = [];
      let up = false;
      while (!up && Date.now() - began < 120_000) {
        const short = <T>(p: Promise<T>) => Promise.race([p.catch(() => null), sleep(900).then(() => null)]);
        const top = await short(page.evaluate(() => ((window as any).old ? "old" : (window as any).up ? "new, up" : "new, waiting")));
        const frame = page.frames().find((f) => f.url().startsWith(`${AT}/signer/`));
        const answers = frame ? await short(frame.evaluate(() => "answers")) : "none";
        const now = `page ${top ?? "silent"}, BitLogin's frame ${answers ?? "silent"}`;
        if (!alive.at(-1)?.endsWith(now)) alive.push(`${Math.round((Date.now() - began) / 100) / 10} s: ${now}`);
        up = top === "new, up";
        if (!up) await sleep(500);
      }
      slow = false;
      await sleep(2000);
      const after = up ? await look(page) : null;
      const held = after?.answerToWant.signedIn === true && after.now.signedIn === true;
      tries.push({ held, answerToWant: after?.answerToWant, now: after?.now, seconds: Math.round((Date.now() - began) / 1000), alive, familyTabs: context.pages().filter((p) => p.url().includes("bitblocks.network")).length });
      if (!held && up) await allow(context, page, true, true);
    }
    return { held: `${tries.filter((t) => t.held).length} of ${tries.length}`, tries };
  });
cases["k the only tab loads itself again, five times each: at once; the page 8 s and 45 s late; BitLogin's frame 45 s late"] = async () => {
  const failed = (e: Error) => ({ failed: e.message.slice(0, 600) });
  const [atOnce, page8, page45, frame45] = await Promise.all([reloads(null, 0).catch(failed), reloads(`${SITE}/agents/**`, 8000).catch(failed), reloads(`${SITE}/agents/**`, 45_000).catch(failed), reloads(`${AT}/signer/**`, 45_000).catch(failed)]);
  return { atOnce, page8, page45, frame45 };
};

/**
 * A frame under the page's own registrable name against one under another: made-up names, a bare page in each frame, and
 * nothing of BitLogin's. What each keeps with another address of the family, once the last tab is closed, and over restarts.
 */
cases["i a frame of the page's own family against one of another, by made-up names"] = () =>
  inProfile(false, async (context, restart) => {
    const [page, sister, near, far] = ["https://portal.family-trial.example", "https://world.family-trial.example", "https://login.family-trial.example", "https://login.other-trial.example"] as const;
    const route = (c: BrowserContext) =>
      c.route(/^https:\/\/[a-z]+\.(?:family|other)-trial\.example\//u, (r) => {
        const framed = r.request().url().includes("/keep");
        return r.fulfill({ status: 200, contentType: "text/html; charset=utf-8", headers: { "cache-control": "no-store" }, body: `<!doctype html><meta charset="utf-8"><title>${framed ? "a frame" : "a page"}</title>${framed ? "" : `<iframe src="${near}/keep"></iframe><iframe src="${far}/keep"></iframe>`}` });
      });
    await route(context);
    const at = async (c: BrowserContext, url: string) => {
      const p = await c.newPage();
      await p.goto(`${url}/`, { waitUntil: "load" });
      await sleep(1000);
      return { sameFamily: await canKeep(p, `${near}/keep`), another: await canKeep(p, `${far}/keep`) };
    };
    const closeAll = async (c: BrowserContext) => {
      await c.newPage();
      for (const p of c.pages()) if (p.url().includes("-trial.example")) await p.close();
    };
    const first = await at(context, page);
    const otherAddressOfTheFamily = await at(context, sister);
    await closeAll(context);
    await sleep(60_000);
    const allClosed = await at(context, page);
    await closeAll(context);
    await sleep(60_000);
    const once = await restart();
    await route(once);
    const afterRestartWithNothingOpen = await at(once, page);
    // The frame's own address, opened as a page by itself: whether it has what its frame kept.
    const alone = await once.newPage();
    await alone.goto(`${near}/keep`);
    return { first, otherAddressOfTheFamily, allClosed, afterRestartWithNothingOpen, ownPageOfTheSameFamily: await canKeep(alone, `${near}/keep`) };
  });

/** One press at the site after all was closed, watched until BitLogin's window closes or puts the whole question. */
const onePress = async (context: BrowserContext, back: Page) => {
  await back.bringToFront();
  const coming = context.waitForEvent("page", { timeout: 60_000 });
  await back.locator("#in").click();
  const win = await coming;
  const said: string[] = [];
  let question = false;
  const began = Date.now();
  while (!win.isClosed() && Date.now() - began < 40_000) {
    const now = await win.evaluate(() => ({ words: document.getElementById("status")?.textContent ?? "", asks: document.getElementById("ask-app")?.hidden === false })).catch(() => null);
    if (now?.words && !said.at(-1)?.endsWith(now.words)) said.push(`${Math.round((Date.now() - began) / 10) / 100} s: ${now.words}`);
    if (now?.asks) {
      question = true;
      break;
    }
    await sleep(50);
  }
  const seconds = Math.round((Date.now() - began) / 100) / 10;
  await sleep(1500);
  const closed = win.isClosed();
  if (!closed) await win.close();
  return { windowSaid: said, wholeQuestionShown: question, windowClosedItself: closed, seconds, afterwards: await look(back) };
};
const allGone = async (context: BrowserContext) => {
  await closeFamily(context);
  await sleep(60_000);
  const back = await open(context);
  return { back, lost: await look(back) };
};

/** Only for a build that has it (BITLOGIN_PANEL_DIST): allowed, all closed, and one press at the site; again, with one relay of three silent. */
cases["j all closed, then one press at the site; the same with one silent relay"] = () =>
  inProfile(false, async (context) => {
    const page = await open(context);
    const allowed = await allow(context, page, true, true);
    const before = await look(page);
    const one = await allGone(context);
    const first = await onePress(context, one.back);
    const newTab = await look(await open(context));
    const two = await allGone(context);
    relaySet[2]!.stalled = true;
    const silent = await onePress(context, two.back).finally(() => (relaySet[2]!.stalled = false));
    return { allowed, before, lost: one.lost, first, newTab, lostAgain: two.lost, oneSilentRelay: silent };
  });

/** The same build, with LSI_AT=https://localhost: something bought there, all closed, one press, and whether it is known. */
if (AT === "https://localhost")
  cases["l bought there, all closed, one press: is it still known"] = () =>
    inProfile(false, async (context) => {
      const page = await open(context);
      const allowed = await allow(context, page, true, true);
      const lamp = unlock.listing({ d: "a-lamp", priceSats: 500, title: "A lamp" });
      await Promise.all(
        relaySet.map(
          ({ url }) =>
            new Promise<void>((ok, no) => {
              const socket = new WebSocket(url);
              socket.onerror = () => no(new Error("the stand-in relay refused a connection"));
              socket.onopen = () => socket.send(JSON.stringify(["EVENT", lamp.event]));
              socket.onmessage = () => (socket.close(), ok());
            })
        )
      );
      const have = (on: Page) =>
        on.evaluate(
          ({ l, origin }) =>
            Promise.race([
              new Promise<string>((ok) => {
                const id = crypto.randomUUID();
                addEventListener("message", (e) => e.origin === origin && e.data?.id === id && ok(e.data.t));
                for (const f of document.querySelectorAll("iframe")) if (f.src.startsWith(`${origin}/signer/`)) f.contentWindow!.postMessage({ nswp: "nswp-signer", v: 1, id, t: "have", listing: l }, origin);
              }),
              new Promise<string>((ok) => setTimeout(() => ok("no answer"), 5000))
            ]),
          { l: lamp.coordinate, origin: AT }
        );
      const beforeBuying = await have(page);
      await page.evaluate((l) => {
        const button = document.body.appendChild(document.createElement("button"));
        button.id = "buy";
        button.onclick = () => void (window as any).c.buy(l);
      }, lamp.coordinate);
      const coming = context.waitForEvent("page", { timeout: 60_000 });
      await page.locator("#buy").click();
      const shop = await coming;
      await shop.locator("#shop-yes").waitFor({ state: "visible", timeout: 60_000 });
      await sleep(1500);
      await shop.locator("#shop-yes").click();
      let bought = "none";
      for (let i = 0; i < 60 && bought !== "receipt"; i++) (await sleep(500), (bought = await have(page)));
      await sleep(3000);
      const gone = await allGone(context);
      const knownWhileSignedOut = await have(gone.back);
      const pressed = await onePress(context, gone.back);
      return { allowed, beforeBuying, bought, lost: gone.lost, knownWhileSignedOut, pressed, knownAfterThePress: await have(gone.back) };
    });

const report: Record<string, unknown> = { browser: label };
for (const [name, run] of Object.entries(cases)) {
  if (only && !only.split(",").includes(name[0]!)) continue;
  const began = Date.now();
  try {
    report[name] = await run();
  } catch (error) {
    report[name] = { failed: error instanceof Error ? error.message.slice(0, 600) : String(error) };
  }
  console.log(`${name}: ${(report[name] as { failed?: string }).failed ? "FAILED" : "measured"}, ${Math.round((Date.now() - began) / 1000)} s`);
  writeFileSync(`lost-sign-in-${label}.json`, JSON.stringify(report, null, 1));
}
server.close();
await unlock.close();
await Promise.all(relaySet.map((r) => r.close()));
process.exit(0);
