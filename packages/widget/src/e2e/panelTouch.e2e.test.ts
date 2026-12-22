/**
 * The panel on phones and a headset's flat browser (2026-12-09, D1 of docs/panel-on-phones-and-headsets.md). BitPortal's
 * shell frames it there already, as on a desktop, so these visitors meet it now. Each profile frames it as BitPortal
 * does (src/shell/panel.ts: its width, its `allow`), served with BitLogin's own headers, on stand-in relays, and says
 * what a visitor there would meet:
 * - whether anything is wider than the panel, so the page slides sideways under a thumb;
 * - what can be pressed that is smaller than a fingertip;
 * - a field whose text is under 16 px, which Safari on an iPhone zooms the page into when it is touched;
 * - a tap in the first 0.9 s after a showing is ignored, and one after it is not;
 * - whether the frame keeps what it stores across a reload, and may use a passkey;
 * - and the screens met after (2026-12-09, D1's second part): "Already have a BitLogin account?" where nobody is
 *   signed in, the wallet's first screen, the lock's settings, the PIN asked in the account page, and the panel's own
 *   unlock before the wallet.
 *
 * Runs where Playwright's Chromium is installed; the Safari profiles where its WebKit is too. With BITLOGIN_PANEL_TOUCH_SAY set, it writes what it found.
 */
import { createServer, type Server } from "node:http";
import { readFile } from "node:fs/promises";
import { appendFileSync, existsSync } from "node:fs";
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

/** The Quest browser, flat: Chromium, a window of its own size, pressed with a hand or a controller's ray. */
const QUEST_UA = "Mozilla/5.0 (X11; Linux x86_64; Quest 3) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/36.0 Chrome/130.0.0.0 VR Safari/537.36";
type Profile = { name: string; engine: "chromium" | "webkit"; device?: string; custom?: { viewport: { width: number; height: number }; userAgent: string; isMobile: boolean; hasTouch: boolean; deviceScaleFactor: number } };
const PROFILES: Profile[] = [
  { name: "Android Chrome (Pixel 7)", engine: "chromium", device: "Pixel 7" },
  { name: "Android Chrome, a narrow phone (Galaxy S8)", engine: "chromium", device: "Galaxy S8" },
  { name: "Safari (iPhone 14)", engine: "webkit", device: "iPhone 14" },
  { name: "Safari, the narrowest iPhone (iPhone SE)", engine: "webkit", device: "iPhone SE" },
  { name: "Quest browser, flat", engine: "chromium", custom: { viewport: { width: 1280, height: 720 }, userAgent: QUEST_UA, isMobile: false, hasTouch: true, deviceScaleFactor: 1.5 } }
];

/** BitPortal's placement (src/shell/panel.ts placePanel), for its tall panel: its width and height on this screen. */
function placed(screen: { width: number; height: number }): { width: number; height: number } {
  const edge = 10;
  const phone = screen.width < 640;
  const most = Math.max(200, screen.width - edge * 2);
  const width = Math.round(Math.min(most, Math.max(Math.min(320, most), Math.min(780, screen.width - (phone ? 20 : 40)))));
  const bottom = phone ? edge : Math.round(Math.min(screen.height * 0.4, 132));
  return { width: width - 2, height: Math.max(160, screen.height - bottom - edge) - 2 };
}

/** In the panel's page: what a visitor on this screen would meet, through every open shadow root. */
function survey(): { overflow: number; small: string[]; tiny: string[]; smallText: string[]; viewport: string; coarse: boolean } {
  const all: Element[] = [];
  const walk = (root: Document | ShadowRoot) => {
    for (const el of Array.from(root.querySelectorAll("*"))) {
      all.push(el);
      if (el.shadowRoot) walk(el.shadowRoot);
    }
  };
  walk(document);
  const shown = (el: Element) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
  };
  const name = (el: Element) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}${el.getAttribute("data-action") ? `[${el.getAttribute("data-action")}]` : ""} "${(el.textContent || (el as HTMLInputElement).placeholder || el.getAttribute("aria-label") || "").trim().replace(/\s+/gu, " ").slice(0, 30)}"`;
  const pressable = all.filter((el) => el.matches("button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button]") && shown(el));
  const size = (el: Element) => {
    // A box or a radio is pressed by its label too: the label is what a finger meets.
    const label = el.matches("input[type=checkbox], input[type=radio]") ? el.closest("label") : null;
    const r = (label ?? el).getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height) };
  };
  const small = pressable.filter((el) => { const s = size(el); return s.h < 44 || s.w < 44; }).map((el) => { const s = size(el); return `${name(el)} ${s.w}x${s.h}`; });
  const tiny = pressable.filter((el) => { const s = size(el); return s.h < 24 || s.w < 24; }).map((el) => { const s = size(el); return `${name(el)} ${s.w}x${s.h}`; });
  const smallText = all
    .filter((el) => el.matches("input:not([type=hidden]):not([type=checkbox]):not([type=radio]), textarea, select") && shown(el))
    .filter((el) => parseFloat(getComputedStyle(el).fontSize) < 16)
    .map((el) => `${name(el)} ${getComputedStyle(el).fontSize}`);
  // The widest thing on the page against the page's own width.
  let widest = document.documentElement.scrollWidth;
  for (const el of all) if (shown(el)) widest = Math.max(widest, Math.ceil(el.getBoundingClientRect().right));
  return { overflow: widest - document.documentElement.clientWidth, small, tiny, smallText, viewport: document.querySelector('meta[name="viewport"]')?.getAttribute("content") ?? "", coarse: matchMedia("(any-pointer: coarse)").matches };
}

describe.skipIf(!playwright)("the panel on phones and a headset's flat browser", () => {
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
        // The panel names an address it brings accounts from, as login.bitportal.network does, so its line shows. It is
        // never pressed here: the address is one nothing answers at.
        if (relative === "/connect/panel/index.html") body = body.toString().replace('<html lang="en"', '<html lang="en" data-bring-from="http://127.0.0.1:9"');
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

  for (const profile of PROFILES) {
    const installed = profile.engine === "chromium" || (!!playwright && existsSync(playwright.webkit.executablePath()));
    it.skipIf(!installed)(`fits, takes a finger, and holds a tap too soon: ${profile.name}`, async () => {
      const pw = playwright!;
      const browser = await pw[profile.engine].launch();
      const found: Record<string, unknown> = { profile: profile.name };
      try {
        const settings = profile.device ? pw.devices[profile.device]! : profile.custom!;
        const context = await browser.newContext({ ...settings });
        const page = await context.newPage();
        // What the page said, for a wait that runs out: 2026-12-22, the wallet's did, and nobody knew what was on screen.
        const heard: string[] = [];
        const began = Date.now();
        const hear = (what: string) => heard.push(`${((Date.now() - began) / 1000).toFixed(1)} ${what}`.slice(0, 900));
        page.on("console", (m) => hear(`console ${m.type()}: ${m.text()}`));
        page.on("pageerror", (e) => hear(`page error: ${e.message}`));
        page.on("requestfailed", (r) => hear(`failed: ${r.url()} ${r.failure()?.errorText ?? ""}`));
        page.on("worker", (w) => (hear("worker started"), w.on("close", () => hear("worker ended"))));
        // Straight out: vitest leaves out what a passing test prints where an AI agent runs it.
        const loud = (what: string) => process.stderr.write(`${what}\n`);
        /** What the panel shows now, what it told its client, what was heard, and which part no longer answers. */
        const findings = async (): Promise<string> => {
          const at = page.frames().find((f) => f.url().includes("/connect/panel/"));
          const read = at?.evaluate(() => ({
            ready: document.readyState,
            sections: Array.from(document.querySelectorAll<HTMLElement>("main > section")).filter((s) => s.offsetHeight > 0).map((s) => s.id),
            wallet: Array.from(document.querySelectorAll<HTMLElement>("#ecash [data-ecash]")).filter((s) => s.offsetHeight > 0).map((s) => s.dataset.ecash),
            text: document.querySelector<HTMLElement>("main")?.innerText.trim().slice(0, 400)
          }));
          const shown = await Promise.race([read ?? "no panel frame", sleep(5000).then(() => "the panel's page didn't answer in 5 s")]).catch(String);
          const said = await page.evaluate(() => (window as any).said as { t: string }[]).then((all) => all.map((m) => m.t), String);
          // Which part no longer answers: the page or a worker, its storage, or its locks.
          const parts = async () => {
            const within = <T,>(work: Promise<T>) => Promise.race([work.catch((e: unknown) => `threw ${String(e).slice(0, 160)}`), new Promise<string>((done) => setTimeout(() => done("no answer in 4 s"), 4000))]);
            const open = (name: string) => within(new Promise<string>((done) => {
              const t = Date.now();
              const r = indexedDB.open(name);
              r.onblocked = () => done("blocked");
              r.onerror = () => done(`error ${r.error?.name}`);
              r.onsuccess = () => {
                const stores = Array.from(r.result.objectStoreNames);
                if (!stores.length) return r.result.close(), done(`opened in ${Date.now() - t} ms`);
                const q = r.result.transaction(stores[0]!, "readonly").objectStore(stores[0]!).count();
                q.onsuccess = () => (r.result.close(), done(`opened and read ${q.result} in ${Date.now() - t} ms`));
                q.onerror = () => done(`read error ${q.error?.name}`);
              };
            }));
            const kept = await open("bitlogin");
            const files = performance.getEntriesByType("resource").map((e) => `${e.name.split("/").pop()} ${Math.round(e.startTime)}+${Math.round(e.duration)}`).slice(-14);
            const locks = await within(navigator.locks.query().then((l) => ({ held: l.held?.map((h) => `${h.name} by ${h.clientId}`), pending: l.pending?.map((h) => `${h.name} by ${h.clientId}`) })));
            return { fresh: await open("bitlogin-trial"), kept, locks, files };
          };
          const asked = async (name: string, ask: () => Promise<unknown>) => hear(`${name}: ${JSON.stringify(await Promise.race([ask(), sleep(20_000).then(() => "didn't run in 20 s")]).catch(String))}`.slice(0, 900));
          if (at) await asked("panel", () => at.evaluate(parts));
          // A new crypto worker, asked whether it started: which a worker answers outside its queue.
          if (at) await asked("a new worker", () => at.evaluate(() => new Promise<string>((done) => {
            const t = Date.now();
            const w = new Worker(new URL("/vendor/bitlogin/cryptoWorker.js", location.origin), { type: "module" });
            w.onmessage = () => (w.terminate(), done(`answered in ${Date.now() - t} ms`));
            w.onerror = () => done("error");
            setTimeout(() => (w.terminate(), done("no answer in 8 s")), 8000);
            w.postMessage({ id: "bitlogin-worker-started", action: "bitlogin-worker-started" });
          })));
          for (const [i, w] of page.workers().entries()) await asked(`worker ${i} ${w.url().split("/").pop()}`, () => w.evaluate(parts));
          return `shown: ${JSON.stringify(shown)}\nsaid: ${JSON.stringify(said)}\nheard:\n${heard.slice(-40).join("\n")}`;
        };
        /** Thrown with the wait that ran out. */
        const saying = async (error: unknown): Promise<never> => {
          throw new Error(`${error instanceof Error ? error.message : String(error)}\n${await findings()}`);
        };
        const screen = settings.viewport;
        const box = placed(screen);
        found.frame = box;
        const open = async (mode: string, worldAsked: boolean) => {
          await page.goto(`${client.origin}/`);
          await page.frameLocator("#world").frameLocator("#signer").locator("body").waitFor({ state: "attached", timeout: 30_000 });
          await page.evaluate(([m, w, wd, ht]) => (window as any).open(m, w || undefined, wd, ht), [mode, worldAsked ? world.origin : "", box.width, box.height] as const);
          await page.waitForFunction(() => (window as any).said.some((m: { t: string }) => m.t === "ready"), undefined, { timeout: 30_000 });
          const frame = page.frames().find((f) => f.url().includes("/connect/panel/"))!;
          return frame;
        };
        const panel = page.frameLocator("#panel");
        const create = '#account-slot bitlogin-auth [data-action="goto-create"]';

        // The account page, nobody signed in: the first screen most visitors meet.
        let frame = await open("account", false);
        await panel.locator(create).first().waitFor({ timeout: 60_000 });
        found.account = await frame.evaluate(survey);
        found.bringShown = await panel.locator("#bring-go").isVisible();

        // A tap in the first 0.9 s after a showing is held; one after it is not.
        // The panel's page notes when each showing reached it and where and when each click landed (on the window,
        // before the panel's own hold sees it). Only a tap on "Create account" landed under 0.6 s after the showing
        // counts, so the 0.9 s is met with room to spare. A tap that landed later, or missed, says nothing about the
        // hold: under load it happens (2026-12-11, Safari, load 7-14), and the step is made again from a fresh panel.
        // A tap that met the window and went through still fails the test.
        const watchTaps = () =>
          frame.evaluate(() => {
            const w = window as any;
            w.__shows = [];
            w.__taps = [];
            addEventListener("message", (e) => {
              if (e.data && e.data.t === "show") w.__shows.push(performance.now());
            });
            addEventListener(
              "click",
              (e) => {
                const onCreate = e.composedPath().some((n) => n instanceof Element && n.getAttribute("data-action") === "goto-create");
                w.__taps.push({ at: performance.now(), onCreate });
              },
              true
            );
          });
        await watchTaps();
        for (let attempt = 1; ; attempt++) {
          await page.evaluate(() => (window as any).say({ t: "hide" }));
          await sleep(300);
          await page.evaluate(() => (window as any).say({ t: "show", mode: "account" }));
          await frame.waitForFunction(() => (window as any).__shows.length > 0, undefined, { timeout: 30_000 });
          await panel.locator(create).first().tap({ force: true, timeout: 2000 }).catch(() => {});
          await sleep(300);
          const tap = await frame.evaluate(() => {
            const w = window as any;
            const shown = w.__shows[w.__shows.length - 1] as number;
            const landed = (w.__taps as { at: number; onCreate: boolean }[]).find((t) => t.at >= shown);
            return landed ? { after: Math.round(landed.at - shown), onCreate: landed.onCreate } : null;
          });
          const held = await panel.locator(create).first().isVisible();
          found.tooSoon = { attempt, tap, held };
          if (tap && tap.onCreate && tap.after < 600) {
            found.tapTooSoonHeld = held;
            break;
          }
          if (attempt === 5) throw new Error(`no tap landed on "Create account" within 0.6 s of a showing in 5 tries: ${JSON.stringify(found.tooSoon)}`);
          frame = await open("account", false);
          await panel.locator(create).first().waitFor({ timeout: 60_000 });
          await watchTaps();
        }
        await sleep(1000);
        const widget = panel.locator("#account-slot bitlogin-auth");
        await widget.locator('[data-action="goto-create"]').tap();
        await widget.locator('form[data-form="create-name"] input[name="loginName"]').waitFor({ timeout: 30_000 });
        found.tapAfterWorks = true;
        found.createName = await frame.evaluate(survey);

        // Through the whole making of an account, by touch, each screen as a visitor meets it.
        await widget.locator('form[data-form="create-name"] input[name="loginName"]').fill(`touch-${Date.now().toString(36)}`);
        await widget.locator('form[data-form="create-name"] button[type="submit"]').tap();
        await expect.poll(() => widget.locator("#generatedPassword").inputValue(), { timeout: 30_000 }).not.toBe("");
        found.createPassword = await frame.evaluate(survey);
        await widget.locator("#saved-check").tap();
        await widget.locator('form[data-form="create-credential"] button[type="submit"]').tap();
        found.savedTicked = await widget.locator("#saved-check").isChecked();
        await widget.locator(".phrase-word").first().waitFor({ timeout: 120_000 }).catch(async (e) => {
          found.stuckAt = (await widget.evaluate((el) => (el.shadowRoot ?? el).textContent ?? "")).replace(/\s+/gu, " ").slice(0, 600);
          throw e;
        });
        found.phrase = await frame.evaluate(survey);
        const words = (await widget.locator(".phrase-word").allTextContents()).map((c) => c.replace(/^\s*\d+\.\s*/u, "").trim());
        await widget.locator('[data-action="goto-verify-phrase"]').tap();
        const inputs = widget.locator('form[data-form="verify-phrase"] input');
        await inputs.first().waitFor({ timeout: 30_000 });
        found.verifyPhrase = await frame.evaluate(survey);
        for (let i = 0; i < (await inputs.count()); i++) await inputs.nth(i).fill(words[Number((await inputs.nth(i).getAttribute("name"))!.replace("confirm-", ""))]!);
        await widget.locator('form[data-form="verify-phrase"] button[type="submit"]').tap();
        await widget.locator(".pubkey").waitFor({ timeout: 120_000 });
        found.signedIn = await frame.evaluate(survey);

        // What the frame keeps across a reload of the whole page, and whether it may use a passkey.
        found.storage = await frame.evaluate(async () => {
          const out: Record<string, unknown> = {};
          try {
            localStorage.setItem("touch-probe", "kept");
            out.localStorage = localStorage.getItem("touch-probe") === "kept";
          } catch (e) {
            out.localStorage = `refused: ${(e as Error).name}`;
          }
          out.indexedDB = await new Promise((done) => {
            try {
              const r = indexedDB.open("touch-probe", 1);
              r.onupgradeneeded = () => r.result.createObjectStore("s");
              r.onsuccess = () => {
                const tx = r.result.transaction("s", "readwrite");
                tx.objectStore("s").put("kept", "k");
                tx.oncomplete = () => (r.result.close(), done(true));
                tx.onerror = () => done(`refused: ${tx.error?.name}`);
              };
              r.onerror = () => done(`refused: ${r.error?.name}`);
            } catch (e) {
              done(`refused: ${(e as Error).name}`);
            }
          });
          const d = document as Document & { hasStorageAccess?: () => Promise<boolean> };
          out.hasStorageAccess = d.hasStorageAccess ? await d.hasStorageAccess().catch((e: Error) => `threw ${e.name}`) : "not offered";
          const fp = (document as Document & { featurePolicy?: { allowsFeature(f: string): boolean } }).featurePolicy;
          out.passkey = {
            offered: typeof PublicKeyCredential === "function",
            get: fp ? fp.allowsFeature("publickey-credentials-get") : "not said",
            create: fp ? fp.allowsFeature("publickey-credentials-create") : "not said"
          };
          return out;
        });
        frame = await open("account", false);
        found.stillSignedIn = await widget.locator(".pubkey").waitFor({ timeout: 60_000 }).then(() => true, () => false);
        found.keptAfterReload = await frame.evaluate(async () => ({
          localStorage: (() => {
            try {
              return localStorage.getItem("touch-probe") === "kept";
            } catch {
              return false;
            }
          })(),
          indexedDB: await new Promise((done) => {
            const r = indexedDB.open("touch-probe", 1);
            r.onsuccess = () => {
              const g = r.result.transaction("s").objectStore("s").get("k");
              g.onsuccess = () => (r.result.close(), done(g.result === "kept"));
              g.onerror = () => done(false);
            };
            r.onerror = () => done(false);
          })
        }));

        // A world asks, signed in: the question itself.
        frame = await open("ask", true);
        await panel.locator("#ask").waitFor({ state: "visible", timeout: 60_000 }).catch(() => {});
        await sleep(1500);
        found.ask = await frame.evaluate(survey);

        // The wallet, signed in: its first screen. It shows once the panel's worker has taken up the session, which the
        // worker allows itself 60 s for (workerClient.ts CALL_TIMEOUT_MS), and the wallet's code is fetched. So the test
        // waits as long as the panel itself would, plus 30 s, for the wallet or for the account page the panel falls
        // back to, and then requires the wallet, saying what was shown instead (2026-12-11: a 60 s wait ran out first,
        // under load).
        const walletShown = '[data-ecash="setup"], [data-ecash="home"]';
        const walletAsked = Date.now();
        frame = await open("wallet", false);
        /**
         * A browser may stall while the panel opens, on a busy machine. The measure is what a person gets: the words and "Try again" in their time, and one press that opens
         * the wallet. Anything else is red. Which part was silent is written out loudly, for the one who looks for it.
         */
        const walletOpens = async () => {
          const asked = Date.now();
          const again = panel.locator("#code-again");
          await panel.locator(`${walletShown}, #account:not([hidden]), #code-again`).filter({ visible: true }).first().waitFor({ timeout: 25_000 }).catch(saying);
          if (!(await again.isVisible())) return;
          const after = Date.now() - asked;
          expect(await panel.locator("#status").textContent()).toBe("Opening your wallet is taking long. Check your connection, then try again. Nothing was changed.");
          loud(`\n!!!! THE OPENING STALLED: ${profile.name}. "Try again" came after ${after} ms.\n${await findings()}\n!!!!\n`);
          // It may have come by itself while that was asked.
          if (await again.isVisible()) await again.click();
          await panel.locator(walletShown).filter({ visible: true }).first().waitFor({ timeout: 30_000 }).catch(saying);
          loud(`!!!! AND ONE PRESS OPENED IT: ${profile.name}`);
        };
        await walletOpens();
        if (!(await panel.locator(walletShown).filter({ visible: true }).count())) await sleep(3000);
        if (!(await panel.locator(walletShown).filter({ visible: true }).count())) {
          found.walletStuckAt = (await frame.evaluate(() => ({ shown: Array.from(document.querySelectorAll("main > section:not([hidden]), main [id]:not([hidden])")).map((e) => e.id).filter(Boolean).slice(0, 12), status: document.getElementById("status")?.textContent?.trim().slice(0, 200) ?? "" })));
          throw new Error(`the wallet didn't show: ${JSON.stringify(found.walletStuckAt)}`);
        }
        found.walletMs = Date.now() - walletAsked;
        loud(`wallet shown after ${found.walletMs} ms: ${profile.name}`);
        await sleep(1500);
        found.wallet = await frame.evaluate(survey);

        // The code of a page that is opened doesn't come (2026-12-22): never an empty panel. It says so, and "Try again"
        // asks for the file anew; one that only comes late still opens by itself. Once for each browser engine.
        if (profile.name === "Android Chrome (Pixel 7)" || profile.name === "Safari (iPhone 14)") {
          const line = panel.locator("#status");
          const again = panel.locator("#code-again");
          for (const [mode, file, shows, words] of [
            ["wallet", "ecash-ui.js", walletShown, "BitLogin couldn't load your wallet."],
            ["files", "files-ui.js", "#files", "BitLogin couldn't load your files."],
            ["library", "shop-ui.js", "#library", "BitLogin couldn't load Purchases."]
          ] as const) {
            const asked: string[] = [];
            const matches = (url: URL) => url.pathname.endsWith(`/assets/${file}`);
            await page.route(matches, (route) => {
              asked.push(new URL(route.request().url()).search);
              return asked.length === 1 ? route.abort() : route.continue();
            });
            await open(mode, false);
            await again.waitFor({ state: "visible", timeout: 30_000 }).catch(saying);
            expect(await line.textContent(), mode).toBe(`${words} Check your connection, then try again. Nothing was changed.`);
            // Past the first moments, in which a press is held.
            await sleep(1000);
            await again.click();
            await panel.locator(shows).filter({ visible: true }).first().waitFor({ timeout: 60_000 }).catch(saying);
            expect(await again.isVisible(), mode).toBe(false);
            expect(await line.textContent(), mode).toBe("");
            expect(asked, mode).toEqual(["", "?again=2"]);
            // Closed and opened again in the same visit: the file that came is used, and nothing is said.
            await page.evaluate(() => (window as any).say({ t: "hide" }));
            await sleep(300);
            expect(await panel.locator(shows).filter({ visible: true }).count(), mode).toBe(0);
            await page.evaluate((m) => (window as any).say({ t: "show", mode: m }), mode);
            await panel.locator(shows).filter({ visible: true }).first().or(again.filter({ visible: true })).first().waitFor({ timeout: 60_000 }).catch(saying);
            expect(await again.isVisible(), `${mode}, opened again`).toBe(false);
            expect(asked, `${mode}, opened again`).toEqual(["", "?again=2"]);
            await page.unroute(matches);
          }
          let letGo = () => {};
          const held = new Promise<void>((done) => (letGo = done));
          const slow = (url: URL) => url.pathname.endsWith("/assets/ecash-ui.js");
          await page.route(slow, async (route) => (await held, route.continue()));
          await open("wallet", false);
          expect(await line.textContent()).toBe("Opening your wallet.");
          await again.waitFor({ state: "visible", timeout: 30_000 }).catch(saying);
          expect(await line.textContent()).toBe("Opening your wallet is taking long. Check your connection, then try again. Nothing was changed.");
          letGo();
          await panel.locator(walletShown).filter({ visible: true }).first().waitFor({ timeout: 60_000 }).catch(saying);
          expect(await again.isVisible()).toBe(false);
          await page.unroute(slow);
          // The first hangs, and the second is refused: said, though the first is still on its way. That one still opens.
          let first = () => {};
          const hanging = new Promise<void>((done) => (first = done));
          const tried: string[] = [];
          await page.route(slow, async (route) => {
            tried.push(new URL(route.request().url()).search);
            if (tried.length > 1) return route.abort();
            await hanging;
            return route.continue();
          });
          await open("wallet", false);
          await line.filter({ hasText: "Opening your wallet is taking long." }).waitFor({ timeout: 30_000 }).catch(saying);
          await again.click();
          await line.filter({ hasText: "BitLogin couldn't load your wallet." }).waitFor({ timeout: 10_000 }).catch(saying);
          expect(await again.isVisible()).toBe(true);
          expect(tried).toEqual(["", "?again=2"]);
          first();
          await panel.locator(walletShown).filter({ visible: true }).first().waitFor({ timeout: 60_000 }).catch(saying);
          expect(await again.isVisible()).toBe(false);
          await page.unroute(slow);
          // Closed by its client while the file was on its way: it opens nothing when it comes.
          let late = () => {};
          const kept = new Promise<void>((done) => (late = done));
          await page.route(slow, async (route) => (await kept, route.continue()));
          frame = await open("wallet", false);
          const came = page.waitForResponse((r) => slow(new URL(r.url())), { timeout: 30_000 });
          await page.evaluate(() => (window as any).say({ t: "hide" }));
          await sleep(300);
          late();
          await came;
          await sleep(1500);
          expect(await frame.evaluate(() => ["ecash", "account", "code-again"].filter((id) => !document.getElementById(id)!.hidden))).toEqual([]);
          await page.unroute(slow);
          frame = await open("wallet", false);
          await walletOpens();
          // What comes before the file never answers, each part in turn: the page's own read of the browser's store,
          // the panel's worker starting, the session, and the question about the lock. Said the same way, never "sign
          // in", and "Try again" begins on a new worker, with the old one ended.
          await page.addInitScript(() => {
            if (!location.pathname.includes("/connect/panel/")) return;
            const stalls = (what: string) => localStorage.getItem("trial-stall") === what;
            const counts = ((window as any).trialWorkers = { begun: 0, ended: 0 });
            const opens = IDBFactory.prototype.open;
            IDBFactory.prototype.open = function (this: IDBFactory, ...args: Parameters<IDBFactory["open"]>) {
              return stalls("store") && args[0] === "bitlogin" ? ({} as IDBOpenDBRequest) : opens.apply(this, args);
            };
            window.Worker = class extends Worker {
              constructor(url: string | URL, options?: WorkerOptions) {
                super(stalls("gone") ? new URL("/no-such-worker.js", location.origin) : url, options);
                counts.begun++;
              }
              terminate() {
                counts.ended++;
                super.terminate();
              }
              postMessage(message: any, transfer?: any) {
                const action = message?.action;
                // Nothing is said to have been kept, so that the lock is asked about.
                if (stalls("lockStatus") && action === "restoreSession") {
                  setTimeout(() => this.dispatchEvent(new MessageEvent("message", { data: { id: message.id, ok: true, result: { restored: false } } })), 0);
                  return;
                }
                if (stalls("worker") || (action && stalls(action))) return;
                super.postMessage(message, transfer);
              }
            } as typeof Worker;
          });
          const workersNow = () => frame.evaluate(() => (window as any).trialWorkers as { begun: number; ended: number });
          for (const what of ["store", "worker", "restoreSession", "lockStatus", "gone"]) {
            await frame.evaluate((w) => localStorage.setItem("trial-stall", w), what);
            frame = await open("wallet", false);
            await again.waitFor({ state: "visible", timeout: 30_000 }).catch(saying);
            expect(await line.textContent(), what).toBe(`Opening your wallet ${what === "gone" ? "didn't work" : "is taking long"}. Check your connection, then try again. Nothing was changed.`);
            const before = await workersNow();
            // Past the first moments, in which a press is held: a worker that never came is said at once.
            await sleep(1000);
            await frame.evaluate(() => localStorage.removeItem("trial-stall"));
            await again.click();
            await panel.locator(walletShown).filter({ visible: true }).first().waitFor({ timeout: 60_000 }).catch(saying);
            expect(await again.isVisible(), what).toBe(false);
            expect(await line.textContent(), what).toBe("");
            const after = await workersNow();
            if (what !== "store" && what !== "gone") expect(after.ended - before.ended, `${what}: the silent worker is ended`).toBeGreaterThan(0);
            expect(after.begun - before.begun, `${what}: a new worker`).toBeGreaterThan(0);
          }
          // Stalled again after the press: the next one loads the panel anew, and the wallet opens by itself.
          await frame.evaluate(() => localStorage.setItem("trial-stall", "store"));
          frame = await open("wallet", false);
          await again.waitFor({ state: "visible", timeout: 30_000 }).catch(saying);
          await again.click();
          await line.filter({ hasText: /^Opening your wallet\.$/u }).waitFor({ timeout: 10_000 }).catch(saying);
          await again.waitFor({ state: "visible", timeout: 30_000 }).catch(saying);
          expect(await line.textContent()).toBe("Opening your wallet is taking long. If it stays like this, close your browser completely and open it again. Nothing was changed.");
          expect(heard.join("\n")).toContain("Not answered: who is signed in, a second time.");
          await frame.evaluate(() => (localStorage.removeItem("trial-stall"), ((window as any).trialSamePage = true)));
          await again.click();
          await panel.locator(walletShown).filter({ visible: true }).first().waitFor({ timeout: 60_000 }).catch(saying);
          frame = page.frames().find((f) => f.url().includes("/connect/panel/"))!;
          expect(await frame.evaluate(() => (window as any).trialSamePage)).toBeUndefined();
        }

        // The lock: its settings, turned on, locked with Lock now, and the PIN asked in the account page.
        frame = await open("account", false);
        await widget.locator(".pubkey").waitFor({ timeout: 60_000 });
        await sleep(1200);
        // A press too soon after a screen is drawn is ignored: pressed until the next screen shows.
        const tapUntil = async (target: ReturnType<typeof widget.locator>, next: ReturnType<typeof widget.locator>) => {
          for (let i = 0; i < 10 && !(await next.isVisible()); i++) {
            await target.tap({ timeout: 30_000 }).catch(() => {});
            await next.waitFor({ timeout: 3000 }).catch(() => {});
          }
          await next.waitFor({ timeout: 30_000 });
        };
        await tapUntil(widget.locator('[data-action="goto-lock-settings"]').first(), widget.locator('input[name="newLockPin"]'));
        found.lockSettings = await frame.evaluate(survey);
        await widget.locator('input[name="newLockPin"]').fill("pin-428517");
        await widget.locator('input[name="newLockPinAgain"]').fill("pin-428517");
        await tapUntil(widget.locator('form[data-form="lock-enable"] button[type="submit"]'), widget.locator('[data-action="lock-off"]'));
        await tapUntil(widget.locator('[data-action="goto-dashboard"]').first(), widget.locator('[data-action="lock-now"]'));
        await tapUntil(widget.locator('[data-action="lock-now"]'), widget.locator('form[data-form="lock-open"]'));
        found.lockOpen = await frame.evaluate(survey);

        // The panel's own unlock, before the wallet.
        frame = await open("wallet", false);
        await panel.locator("#unlock").waitFor({ state: "visible", timeout: 60_000 });
        await sleep(1500);
        found.unlock = await frame.evaluate(survey);
      } finally {
        if (process.env.BITLOGIN_PANEL_TOUCH_SAY) appendFileSync(process.env.BITLOGIN_PANEL_TOUCH_SAY, `${JSON.stringify(found)}\n`);
        await browser.close();
      }
      const screens = ["account", "createName", "createPassword", "phrase", "verifyPhrase", "signedIn", "ask", "wallet", "lockSettings", "lockOpen", "unlock"] as const;
      for (const s of screens) {
        const r = found[s] as ReturnType<typeof survey>;
        expect(r.overflow, `${s}: wider than the panel`).toBeLessThanOrEqual(0);
        expect(r.small, `${s}: smaller than a fingertip (44 px)`).toEqual([]);
        expect(r.smallText, `${s}: fields Safari zooms into`).toEqual([]);
      }
      expect(found.bringShown, "Already have a BitLogin account?").toBe(true);
      expect(found.tapTooSoonHeld, "a tap in the first 0.9 s").toBe(true);
      expect(found.keptAfterReload, "what the frame stored").toEqual({ localStorage: true, indexedDB: true });
      expect(found.stillSignedIn, "signed in after a reload").toBe(true);
    }, 420_000);
  }
});
