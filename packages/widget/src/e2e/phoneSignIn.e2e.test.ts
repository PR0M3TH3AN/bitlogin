/**
 * Way 1, run as a person does it, many times, with the live site's headers (docs/pair-a-headset.md; 2026-12-07).
 *
 * A pretend Quest: a world at an https address, using BitLogin's real client (`signInFromPhone()`), from its press.
 * A pretend phone, signed in, at /pair/. Three stand-in relays that keep no ephemeral notes, as real relays don't.
 * Nothing leaves this machine: the world is answered here, every relay is a mock relay here.
 *
 * Why it exists: from 2026-11-25 to 2026-12-07 the live headset page was served with Cross-Origin-Opener-Policy:
 * same-origin, which cut its link to the world, and no phone could sign a headset in on the live site. The e2e
 * server served no headers, so every browser test passed. This one serves vercel.json's (liveHeaders.ts).
 *
 * The gate runs `base` a few times. For counts, name scenarios and runs, and where to write each run's line:
 *
 *   PHONE_SCEN=base,blip PHONE_RUNS=20 PHONE_LOG=/tmp/runs.jsonl npx vitest run packages/widget/src/e2e/phoneSignIn.e2e.test.ts
 *
 * Each run is one line: which step it reached, how long each took from the press, and what the pages said.
 */
import { createServer, type Server } from "node:http";
import { appendFileSync, existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MockRelay } from "../../../core/src/test-support/mockRelay.js";
import { VR_LISTED } from "../embedded/vrWay.js";
import { liveHeaders } from "./liveHeaders.js";

const DIST = fileURLToPath(new URL("../../../demo/dist/", import.meta.url));
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json" };
const QUEST = "Mozilla/5.0 (X11; Linux x86_64; Quest 3) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/35.1 Chrome/126.0 VR Safari/537.36";
const LOG = process.env.PHONE_LOG ?? "";
const SHOTS = process.env.BITLOGIN_SHOTS ?? "";

let playwright: typeof import("playwright") | null = null;
try {
  playwright = await import("playwright");
  if (!existsSync(playwright.chromium.executablePath())) playwright = null;
} catch {
  playwright = null;
}

function startServer(relayList: string): Promise<{ server: Server; origin: string }> {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      const relative = url.pathname.endsWith("/") ? `${url.pathname}index.html` : url.pathname;
      const filePath = join(DIST, normalize(relative).replace(/^(\.\.[/\\])+/u, ""));
      if (!existsSync(filePath)) return void res.writeHead(404).end("not found");
      let body: string | Buffer = await readFile(filePath);
      if (relative === "/demo.html") body = body.toString("utf8").replace('<bitlogin-auth id="bitlogin-widget">', `<bitlogin-auth id="bitlogin-widget" vault-relays="${relayList}" discovery-relays="${relayList}">`);
      if (["/connect/index.html", "/pair/index.html", "/headset/index.html", "/signer/index.html", "/sites/index.html"].includes(relative)) {
        body = body.toString("utf8").replace('<html lang="en">', `<html lang="en" data-vault-relays="${relayList}" data-discovery-relays="${relayList}">`);
      }
      res.writeHead(200, { ...liveHeaders(url.pathname), "content-type": MIME[extname(filePath)] ?? "application/octet-stream", "cache-control": "no-store" });
      res.end(body);
    } catch (err) {
      res.writeHead(500).end(String(err));
    }
  });
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () => {
      const a = server.address();
      resolve({ server, origin: `http://localhost:${typeof a === "object" && a ? a.port : 0}` });
    })
  );
}

/** A world as a kit-built one makes its client: an application's set, and "Sign In using Phone" from the press. */
const worldPage = (origin: string, worldSigner = false, guest = false) => `<!doctype html><meta charset="utf-8"><title>a world</title>
<button id="phone">Sign In using Phone</button>
<button id="create">Create an account using Phone</button>
${worldSigner ? `<iframe id="world-signer" src="${origin}/signer/" style="width:1px;height:1px;border:0"></iframe>` : ""}
<script type="module">
  // A second signer, as BitPortal's kit makes beside the application's client (createWorldSigner): no set of its own.
  // Signed in, it says so to this page.
  const ws = document.getElementById("world-signer");
  if (ws) addEventListener("message", (e) => { if (e.source === ws.contentWindow && e.data && e.data.t === "state" && e.data.unlocked) window.marks.worldSigner ??= e.data.pubkey; });
  import { createBitLoginClient } from "/vendor/bitlogin/bitlogin-client.js";
  window.marks = {};
  const c = createBitLoginClient({ at: "${origin}", ${guest ? `family: "https://*.bitblocks.network", guest: true, ` : ""}permissions: { name: "A world", sign: [1, 30078], appData: ["a-world/"], read: [30078] } });
  window.client = c;
  c.onChange((s) => { if ((s.signedIn || s.needsMore) && !marks.state) { marks.state = Date.now(); marks.how = s.signedIn ? "signedIn" : "needsMore"; } });
  c.ready().then(() => { marks.ready = Date.now(); }, (e) => { marks.readyError = String(e); });
  document.getElementById("phone").onclick = () => {
    (marks.presses ??= []).push(Date.now());
    const r = c.signInFromPhone();
    marks.opened = r.opened;
    r.done.then((ok) => { marks.done = Date.now(); marks.ok = ok; });
  };
  document.getElementById("create").onclick = () => { marks.opened = c.createFromPhone().opened; };
</script>`;

/** In the world's signer frame: the same grant, from the same window, but spoiled, so that it can't be opened. */
const spoilTheGrant = () => {
  if (!location.pathname.startsWith("/signer/")) return;
  const add = window.addEventListener.bind(window);
  (window as any).addEventListener = (type: string, listener: any, options?: any) =>
    add(
      type,
      type === "message"
        ? (e: MessageEvent) => {
            if (!(e.data && e.data.t === "grant" && e.data.sealed)) return listener(e);
            // The same grant, from the same window, but spoiled: it can't be opened.
            const data = { ...e.data, sealed: { ...e.data.sealed, payload: `x${String(e.data.sealed.payload).slice(1)}` } };
            listener(new MessageEvent("message", { data, origin: e.origin, source: e.source }));
          }
        : listener,
      options
    );
};

/** On the phone's page: its worker is asked to answer for a family that isn't the world's, and refuses. */
const askForAnotherFamily = () => {
  const post = Worker.prototype.postMessage as (this: Worker, m: any, ...rest: any[]) => void;
  Worker.prototype.postMessage = function (this: Worker, m: any, ...rest: any[]) {
    return post.call(this, m?.action === "pairAnswer" ? { ...m, payload: { ...m.payload, family: "https://*.example.net" } } : m, ...rest);
  } as typeof Worker.prototype.postMessage;
};

interface Scenario {
  /** Per relay, the first `drop` of three pass on no ephemeral note; every relay passes them on `delayMs` late. */
  drop?: number;
  delayMs?: number;
  eoseDelayMs?: number;
  /** Every relay socket dropped once, just after the code shows: a Wi-Fi blip, or the headset waking. */
  blipAtCode?: boolean;
  /** A second press of the world's button once the first code shows (the window was behind the world). */
  doublePress?: boolean;
  /** The headset window closed by the person after the number was tapped, before the phone's yes. */
  closeBeforeYes?: boolean;
  /** The phone's page frozen (a background tab, another app) this long, right after "yes, I'm holding it". */
  freezePhoneMs?: number;
  /** The code typed on the phone, in lower case with a space, rather than the QR's link. */
  typed?: boolean;
  /**
   * The world's signer frame slow to answer, as on a headset's slower processor: each message it is sent is handled
   * this much later. Two of the headset page's hellos (one each 350 ms) then reach it before it answers.
   */
  slowFrameMs?: number;
  /** The world's signer hears no hello for this long after the first: the world held back while the page is in front. */
  deafFrameMs?: number;
  /** A phone not signed in to BitLogin: it makes its account on the pairing page itself, and goes on with the code. */
  phoneOut?: boolean;
  /** The world's signer can't open the grant (it arrives spoiled): it turns it down, and the headset page must end at once. */
  refuse?: boolean;
  /** "Use BitLogin inside VR" on the phone, for the family. */
  inside?: boolean;
  /** The phone's worker refuses to make the sign-in, after the person's yes. */
  phoneFails?: boolean;
  /** The world's signer frame starts anew as the grant arrives, with a new key: the grant must not be sent to it. */
  frameAnew?: boolean;
  /** The world's "taken" is lost on the way back once: the page asks again, and must be told, not have it opened twice. */
  lostDone?: boolean;
  /** Two signers in the world, as BitPortal's: its application's client, and the kit's world signer with no set. */
  twoFrames?: boolean;
  /** The world's signer can't keep what it takes (its worker can't write a site's grant): signed in for this visit only. */
  unkept?: boolean;
}
const SCENARIOS: Record<string, Scenario> = {
  base: {},
  typed: { typed: true },
  slow: { delayMs: 1500, eoseDelayMs: 2500 },
  drop1: { drop: 1 },
  drop2: { drop: 2 },
  drop3: { drop: 3 },
  blip: { blipAtCode: true },
  doublePress: { doublePress: true },
  closeBeforeYes: { closeBeforeYes: true },
  phoneBackground: { freezePhoneMs: 15_000 },
  slowFrame: { slowFrameMs: 500 },
  deafFrame: { deafFrameMs: 8000 },
  phoneOut: { phoneOut: true },
  refuse: { refuse: true },
  baseInside: { inside: true },
  twoFramesInside: { twoFrames: true, inside: true },
  phoneFails: { phoneFails: true },
  frameAnew: { frameAnew: true },
  lostDone: { lostDone: true },
  twoFrames: { twoFrames: true },
  unkept: { unkept: true }
};

interface Run {
  scen: string;
  run: number;
  /** Reached the world: its signer holds the phone's grant, and the window closed. */
  ok: boolean;
  stoppedAt?: string;
  /** Milliseconds from the press. */
  ms: Record<string, number>;
  world?: string;
  notes: string[];
}

describe.skipIf(!playwright)("Way 1 as a person does it, with the live site's headers (pair-a-headset.md)", () => {
  let relays: MockRelay[] = [];
  let server: Server;
  let origin = "";
  let browser: import("playwright").Browser;
  let phone: import("playwright").BrowserContext;
  let runs = 0;
  const phoneOutContexts: import("playwright").BrowserContext[] = [];
  const passOn = new Map<MockRelay, (event: { kind: number }) => void>();

  beforeAll(async () => {
    relays = await Promise.all([MockRelay.start(), MockRelay.start(), MockRelay.start()]);
    for (const relay of relays) {
      relay.keepsEphemeral = false;
      passOn.set(relay, (relay as unknown as { broadcast(e: unknown): void }).broadcast.bind(relay));
    }
    ({ server, origin } = await startServer(relays.map((r) => r.url).join(",")));
    // The flag is the e2e's only, for an https world reaching BitLogin at a local address; never in anything shipped.
    browser = await playwright!.chromium.launch({ args: ["--disable-features=LocalNetworkAccessChecks"] });
    // The phone, signed in once with a throwaway account the page makes.
    phone = await browser.newContext();
    const account = await phone.newPage();
    await account.goto(`${origin}/demo.html`, { waitUntil: "domcontentloaded" });
    const widget = account.locator("bitlogin-auth");
    await widget.locator('[data-action="goto-create"]').click();
    await widget.locator('form[data-form="create-name"] input[name="loginName"]').fill(`phone-${Date.now().toString(36)}`);
    await widget.locator('form[data-form="create-name"] button[type="submit"]').click();
    await widget.locator("#saved-check").check();
    await widget.locator('form[data-form="create-credential"] button[type="submit"]').click();
    await widget.locator(".phrase-word").first().waitFor({ timeout: 90_000 });
    const words = (await widget.locator(".phrase-word").allTextContents()).map((c) => c.replace(/^\s*\d+\.\s*/u, "").trim());
    await widget.locator('[data-action="goto-verify-phrase"]').click();
    const inputs = widget.locator('form[data-form="verify-phrase"] input');
    for (let i = 0; i < (await inputs.count()); i++) await inputs.nth(i).fill(words[Number(((await inputs.nth(i).getAttribute("name")) ?? "").replace("confirm-", ""))]!);
    await widget.locator('form[data-form="verify-phrase"] button[type="submit"]').click();
    await widget.locator(".pubkey").waitFor({ timeout: 120_000 });
    await account.close();
  }, 240_000);

  afterAll(async () => {
    await browser?.close();
    server?.close();
    await Promise.all(relays.map((r) => r.close()));
  });

  const setRelays = (o: Scenario) => {
    relays.forEach((relay, i) => {
      const send = passOn.get(relay)!;
      const drops = (o.drop ?? 0) > i;
      (relay as unknown as { broadcast(e: { kind: number }): void }).broadcast = (event) => {
        if (drops && event.kind >= 20000 && event.kind < 30000) return;
        if (o.delayMs) setTimeout(() => send(event), o.delayMs);
        else send(event);
      };
      relay.eoseDelayMs = o.eoseDelayMs ?? 0;
    });
  };
  const blip = () => {
    for (const relay of relays) for (const socket of (relay as unknown as { wss: { clients: Set<{ terminate(): void }> } }).wss.clients) socket.terminate();
  };

  /** Thrown to end a run early that reached all it set out to: not a stop. */
  const DONE = Symbol("done");
  async function run(scen: string): Promise<Run> {
    const o = SCENARIOS[scen]!;
    setRelays(o);
    const n = ++runs;
    const host = `https://w${n}x${Date.now().toString(36)}.bitblocks.network`;
    const headset = await browser.newContext({ userAgent: QUEST });
    const t: Record<string, number> = {};
    const notes: string[] = [];
    let stoppedAt = "";
    let world: string | undefined;
    let hs: import("playwright").Page | null = null;
    let pair: import("playwright").Page | null = null;
    const said = async (page: import("playwright").Page | null, who: string) => notes.push(`${who} said: ${((await page?.locator("#said").textContent().catch(() => null)) ?? "(page gone)").trim()}`);
    const step = async (name: string, p: Promise<unknown>) => {
      try {
        await p;
        t[name] = Date.now();
        return true;
      } catch {
        stoppedAt ||= name;
        return false;
      }
    };
    try {
      if (o.slowFrameMs) {
        await headset.addInitScript((ms: number) => {
          if (!location.pathname.startsWith("/signer/")) return;
          const add = window.addEventListener.bind(window);
          (window as any).addEventListener = (type: string, listener: any, options?: any) =>
            add(type, type === "message" ? (e: Event) => void setTimeout(() => listener(e), ms) : listener, options);
        }, o.slowFrameMs);
      }
      if (o.deafFrameMs) {
        await headset.addInitScript((ms: number) => {
          if (!location.pathname.startsWith("/signer/")) return;
          let first = 0;
          const add = window.addEventListener.bind(window);
          (window as any).addEventListener = (type: string, listener: any, options?: any) =>
            add(
              type,
              type === "message"
                ? (e: MessageEvent) => {
                    if (e.data && e.data.t === "hello") {
                      first ||= Date.now();
                      if (Date.now() - first < ms) return;
                    }
                    listener(e);
                  }
                : listener,
              options
            );
        }, o.deafFrameMs);
      }
      if (o.unkept) {
        // Only the world's signer frame's worker, unable to write a site's grant, as in a browser that gives an embedded
        // page no storage it keeps (2026-12-11). The frame's own Worker marks its address; the route serves that one.
        await headset.addInitScript(() => {
          if (!location.pathname.startsWith("/signer/")) return;
          const Real = window.Worker;
          (window as any).Worker = function (url: URL | string, options?: WorkerOptions) {
            const marked = new URL(String(url), location.href);
            marked.searchParams.set("unkept", "1");
            return new Real(marked, options);
          } as never;
        });
        await headset.route(/\/vendor\/bitlogin\/cryptoWorker\.js\?unkept=1$/u, async (route) => {
          notes.push("the world's signer's worker can't keep a grant");
          const res = await route.fetch();
          // Everything works but writing a site's grant: the one thing a browser that keeps nothing would lose.
          const refuse = `{ const P = "bitlogin:signer-grant:v1:"; const has = (a) => typeof a === "string" ? a.startsWith(P) : !!a && typeof a === "object" && Object.values(a).some((v) => typeof v === "string" && v.startsWith(P)); for (const name of ["put", "add"]) { const real = IDBObjectStore.prototype[name]; IDBObjectStore.prototype[name] = function (...args) { if (args.some(has)) throw new DOMException("The operation is insecure.", "SecurityError"); return real.apply(this, args); }; } }`;
          return route.fulfill({ response: res, body: `${refuse}\n${await res.text()}` });
        });
      }
      if (o.refuse) {
        await headset.addInitScript(spoilTheGrant);
      }
      if (o.frameAnew) {
        await headset.addInitScript(() => {
          if (!location.pathname.startsWith("/signer/")) return;
          const anew = sessionStorage.getItem("test-anew") === "1";
          const add = window.addEventListener.bind(window);
          (window as any).addEventListener = (type: string, listener: any, options?: any) =>
            add(
              type,
              type === "message"
                ? (e: MessageEvent) => {
                    if (e.data && e.data.t === "grant") {
                      if (anew) console.log("TEST: a grant reached the signer made anew");
                      else {
                        // The grant never reaches this frame: it starts anew instead, with a new key.
                        sessionStorage.setItem("test-anew", "1");
                        location.reload();
                      }
                      return;
                    }
                    listener(e);
                  }
                : listener,
              options
            );
        });
        headset.on("console", (m) => {
          if (m.text().startsWith("TEST:")) notes.push(m.text());
        });
      }
      if (o.lostDone) {
        await headset.addInitScript(() => {
          if (!location.pathname.startsWith("/headset/")) return;
          let lost = false;
          const add = window.addEventListener.bind(window);
          (window as any).addEventListener = (type: string, listener: any, options?: any) =>
            add(
              type,
              type === "message"
                ? (e: MessageEvent) => {
                    if (!lost && e.data && e.data.t === "done") {
                      lost = true;
                      return;
                    }
                    listener(e);
                  }
                : listener,
              options
            );
        });
      }
      await headset.route(/^https:\/\/[a-z0-9]+\.bitblocks\.network\//u, async (route) => {
        const url = new URL(route.request().url());
        // The world serves BitLogin's client from its own address, as a world vendors it.
        if (url.pathname.startsWith("/vendor/bitlogin/")) {
          const file = join(DIST, normalize(url.pathname));
          return route.fulfill({ status: 200, contentType: MIME[extname(file)] ?? "text/plain", headers: { "cache-control": "no-store" }, body: await readFile(file) });
        }
        return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", headers: { "cache-control": "no-store" }, body: worldPage(origin, o.twoFrames) });
      });
      const page = await headset.newPage();
      await page.goto(`${host}/`);
      await page.waitForFunction(() => (window as any).marks.ready, null, { timeout: 30_000 });
      t.press = Date.now();
      const popup = headset.waitForEvent("page", { timeout: 10_000 });
      await page.locator("#phone").click();
      if (!(await step("windowOpened", popup.then((p) => (hs = p))))) throw 0;
      hs!.on("close", () => (t.windowClosed ??= Date.now()));
      if (!(await step("codeShown", hs!.locator("#code").filter({ hasText: /^[0-9A-Z]{4}-[0-9A-Z]{4}$/u }).waitFor({ timeout: 30_000 })))) {
        await said(hs, "headset");
        throw 0;
      }
      const code = ((await hs!.locator("#code").textContent()) ?? "").trim();
      if (o.doublePress) {
        await page.locator("#phone").click();
        await hs!.waitForTimeout(500);
        await hs!.locator("#code").filter({ hasText: /^[0-9A-Z]{4}-[0-9A-Z]{4}$/u }).waitFor({ timeout: 30_000 }).catch(() => {});
        const again = ((await hs!.locator("#code").textContent().catch(() => "")) ?? "").trim();
        notes.push(again === code ? "second press: the same code kept" : "second press: a new code; the phone has the first");
      }
      if (o.blipAtCode) blip();

      const phoneHere = o.phoneOut ? await browser.newContext() : phone;
      if (o.phoneOut) phoneOutContexts.push(phoneHere);
      pair = await phoneHere.newPage();
      if (o.phoneFails) {
        // The answer is asked of the worker with a family that isn't the world's: refused there, before anything is sent.
        await pair.addInitScript(askForAnotherFamily);
      }
      if (o.typed) {
        await pair.goto(`${origin}/pair/`);
        // Signed in, /pair/ opens on the QR (QR first): the typed code is under "Other ways to sign in".
        await pair.locator("#step-code:visible, #other-ways summary:visible").first().waitFor({ timeout: 60_000 });
        if (!(await pair.locator("#step-code").isVisible())) {
          await pair.locator("#other-ways summary").click();
          await pair.locator("#qr-type").click();
        }
        await pair.locator("#code").fill(code.toLowerCase().replace("-", " "));
        await pair.locator("#find").click();
      } else await pair.goto(`${origin}/pair/#${code}`);
      if (!(await step("phoneAsks", pair.locator("#step-holding").waitFor({ state: "visible", timeout: 20_000 })))) {
        await said(pair, "phone");
        throw 0;
      }
      await pair.waitForTimeout(1000);
      await pair.locator("#holding-yes").click();
      if (o.phoneOut) {
        // Signed in here, on this page: an account made with BitLogin's own sign-up, as a person would, then on.
        if (!(await step("phoneSignInShown", pair.locator("#step-secure").waitFor({ state: "visible", timeout: 30_000 })))) {
          await said(pair, "phone");
          throw 0;
        }
        const widget = pair.locator("bitlogin-auth");
        await widget.locator('[data-action="goto-create"]').click();
        await widget.locator('form[data-form="create-name"] input[name="loginName"]').fill(`out-${Date.now().toString(36)}`);
        await widget.locator('form[data-form="create-name"] button[type="submit"]').click();
        await widget.locator("#saved-check").check();
        await widget.locator('form[data-form="create-credential"] button[type="submit"]').click();
        await widget.locator(".phrase-word").first().waitFor({ timeout: 90_000 });
        const words = (await widget.locator(".phrase-word").allTextContents()).map((c) => c.replace(/^\s*\d+\.\s*/u, "").trim());
        await widget.locator('[data-action="goto-verify-phrase"]').click();
        const inputs = widget.locator('form[data-form="verify-phrase"] input');
        for (let i = 0; i < (await inputs.count()); i++) await inputs.nth(i).fill(words[Number(((await inputs.nth(i).getAttribute("name")) ?? "").replace("confirm-", ""))]!);
        await widget.locator('form[data-form="verify-phrase"] button[type="submit"]').click();
      }
      if (o.freezePhoneMs) {
        const cdp = await phone.newCDPSession(pair);
        await cdp.send("Page.setWebLifecycleState", { state: "frozen" });
        await new Promise((r) => setTimeout(r, o.freezePhoneMs));
        await cdp.send("Page.setWebLifecycleState", { state: "active" });
      }
      const found = await step(
        "phoneFound",
        Promise.race([
          pair.locator("#step-number").waitFor({ state: "visible", timeout: 40_000 }),
          pair.locator("#again").waitFor({ state: "visible", timeout: 40_000 }).then(() => Promise.reject(new Error("ended")))
        ])
      );
      if (!found) {
        await said(pair, "phone");
        throw 0;
      }
      if (!(await step("numberShown", hs!.locator("#number-line").waitFor({ state: "visible", timeout: 30_000 })))) {
        await said(hs, "headset");
        throw 0;
      }
      const number = ((await hs!.locator("#number").textContent()) ?? "").trim();
      await pair.waitForTimeout(1000);
      await pair.locator("#numbers button", { hasText: number }).click();
      if (!(await step("phoneAsksSite", pair.locator("#step-ask").waitFor({ state: "visible", timeout: 20_000 })))) throw 0;
      if (o.closeBeforeYes) await hs!.close();
      await pair.waitForTimeout(1000);
      if (o.inside) {
        // Neither is chosen beforehand; until one is, nobody can sign in, and the page says why beside the buttons.
        for (const id of ["#vr-inside", "#vr-out"]) expect(await pair.locator(id).getAttribute("aria-pressed")).toBe("false");
        for (const id of ["#ask-family", "#ask-site-only"]) expect(await pair.locator(id).isDisabled()).toBe(true);
        expect(await pair.locator("#ask-first").innerText()).toBe("To sign in, first choose how to use BitLogin in VR, above.");
        await pair.locator("#vr-inside").click();
        expect(await pair.locator("#ask-family").isDisabled()).toBe(false);
        // Said before the press: which part is which, and one address can't keep both, so the site alone isn't offered.
        expect(await pair.locator("#ask-app-title").textContent()).toMatch(/^What .+ can do without asking again$/u);
        expect(await pair.locator("#vr-where").textContent()).toBe("For every bitblocks.network world, on this device.");
        expect(await pair.locator("#vr-adds li").allInnerTexts()).toEqual([...VR_LISTED]);
        expect(await pair.locator("#ask-site-only").isDisabled()).toBe(true);
        // For the owner's question (2026-12-23): the phone's screen as it stands before the one press.
        if (SHOTS && o.twoFrames) {
          const size = pair.viewportSize();
          await pair.setViewportSize({ width: 375, height: 812 });
          for (const colorScheme of ["light", "dark"] as const) {
            await pair.emulateMedia({ colorScheme });
            await pair.screenshot({ path: join(SHOTS, `phone-one-press-${colorScheme}.png`), fullPage: true, animations: "disabled" });
          }
          if (size) await pair.setViewportSize(size);
        }
        await pair.locator("#ask-family").click();
      } else {
        if (await pair.locator("#vr-out").isVisible()) await pair.locator("#vr-out").click();
        await pair.locator("#ask-site-only").click();
      }
      if (o.phoneFails) {
        // Both say it: the phone that nothing was sent, and the headset that the phone gave up, with one press to go on.
        await step("phoneGaveUp", pair.locator("#said").filter({ hasText: "nothing was sent and nothing was signed in" }).waitFor({ timeout: 20_000 }));
        await step("headsetEnded", hs!.locator("#again-button").filter({ hasText: "Show a new code" }).waitFor({ state: "visible", timeout: 20_000 }));
        await said(pair, "phone");
        await said(hs, "headset");
        throw DONE;
      }
      // "Sent.", or already past it: on a loaded machine the headset can answer, and the phone say so, before this
      // looks (2026-12-09: the phone said "Signed in on the device" and this waited 40 s for a "Sent." long gone).
      // What follows still holds the world, the window and the phone's last word to their own checks.
      // "Sent." may be gone already: a world that turns the grant down answers within a second, and the phone then says
      // so in its place (the desktop, 2026-12-11: 1 run in 3). Any of the phone's words after its press counts.
      if (!(await step("phoneSent", pair.locator("#said").filter({ hasText: /Sent\.|Signed in on the device|didn't take it/u }).waitFor({ timeout: 40_000 })))) {
        await said(pair, "phone");
        throw 0;
      }
      // What the phone ends by saying, once the headset tells it, or once it stops waiting (fix 4, 2026-12-07).
      const phoneEnds = () =>
        pair.waitForFunction(() => { const t = document.querySelector("#said")?.textContent ?? ""; return t !== "" && !t.includes("Waiting for the device"); }, null, { timeout: 60_000 })
          .then(async () => notes.push(`phone ends: ${((await pair.locator("#said").textContent()) ?? "").trim()}`), () => notes.push("phone still waiting after 60 s"));
      if (o.closeBeforeYes) {
        await phoneEnds();
        throw 0;
      }
      if (o.refuse || o.frameAnew) {
        // It ends, says what to do, and offers one press; the phone is told it didn't take.
        if (!(await step("headsetEnded", hs!.locator("#again-button").filter({ hasText: "Show a new code" }).waitFor({ state: "visible", timeout: 70_000 })))) {
          await said(hs, "headset");
          throw 0;
        }
        await said(hs, "headset");
        await phoneEnds();
        await hs!.locator("#again-button").click();
        await step("newCode", hs!.locator("#code").filter({ hasText: /^[0-9A-Z]{4}-[0-9A-Z]{4}$/u }).filter({ hasNotText: code }).waitFor({ timeout: 30_000 }));
        notes.push(`world: ${JSON.stringify(await page.evaluate(() => ({ state: (window as any).marks.state ?? null })).catch(() => null))}`);
        throw DONE;
      }
      if (o.twoFrames) {
        // The headset is signed in through the world's own signer, the one without a set: the frame the page chose, whose
        // key the phone sealed to. A grant sealed to one frame and sent to the other would be refused.
        if (!(await step("worldHeard", page.waitForFunction(() => (window as any).marks.worldSigner, null, { timeout: 20_000 })))) {
          await said(hs, "headset");
          throw 0;
        }
        notes.push("the world signer (no set) is signed in");
        // And the application's client beside it, with its set (2026-12-11): the offer carried the application's set,
        // said by its client, though the grant went to the world signer. Not left "needsMore", as BitPortal's room was.
        if (!(await step("appSignedIn", page.waitForFunction(() => (window as any).marks.how === "signedIn", null, { timeout: 20_000 })))) {
          notes.push(`world: ${JSON.stringify(await page.evaluate(() => (window as any).marks).catch(() => null))}`);
          throw 0;
        }
        await step("phoneTold", pair.locator("#said").filter({ hasText: "Signed in on the device" }).waitFor({ timeout: 20_000 }));
        throw DONE;
      }
      if (o.unkept) {
        // Signed in, and the headset page says it is for this visit only.
        if (!(await step("visitSaid", hs!.locator("#said").filter({ hasText: "Signed in for this visit" }).waitFor({ timeout: 70_000 })))) {
          await said(hs, "headset");
          throw 0;
        }
        await said(hs, "headset");
        // And the world's client says so too: signed in, not kept (2026-12-11, the orchestrator).
        if (!(await step("visitOnlyState", page.waitForFunction(() => { const s = (window as any).client.state(); return s.signedIn && s.remembered === false; }, null, { timeout: 20_000 })))) {
          notes.push(`client state: ${JSON.stringify(await page.evaluate(() => (window as any).client.state()).catch(() => null))}`);
          throw 0;
        }
        await step("phoneTold", pair.locator("#said").filter({ hasText: "Signed in on the device" }).waitFor({ timeout: 20_000 }));
        throw DONE;
      }
      // The world's signer holds the grant: signed in, or signed in as a site where the world asks for more.
      if (!(await step("worldHeard", page.waitForFunction(() => (window as any).marks.state, null, { timeout: 20_000 })))) {
        notes.push(`client state: ${JSON.stringify(await page.evaluate(() => (window as any).client.state()).catch(() => null))}`);
        await said(hs, "headset");
        notes.push(`headset code step shown: ${await hs!.locator("#step-code").isVisible().catch(() => "?")}, number line: ${await hs!.locator("#number-line").isVisible().catch(() => "?")}`);
        throw 0;
      }
      // A sign-in from the phone is kept here: the client says so (`remembered`), where it is signed in.
      if (!(await step("keptState", page.waitForFunction(() => { const s = (window as any).client.state(); return !s.signedIn || s.remembered === true; }, null, { timeout: 20_000 })))) {
        notes.push(`client state: ${JSON.stringify(await page.evaluate(() => (window as any).client.state()).catch(() => null))}`);
        throw 0;
      }
      // Signed in: "Back into VR", pressed as a person does.
      if (!t.windowClosed && (await hs!.locator("#back-button").waitFor({ state: "visible", timeout: 15_000 }).then(() => true, () => false))) await hs!.locator("#back-button").click().catch(() => {});
      if (!t.windowClosed) {
        const gone = await hs!.waitForEvent("close", { timeout: 15_000 }).then(() => true, () => false);
        if (!gone) {
          await said(hs, "headset");
          stoppedAt = "windowClosed";
        }
      }
      await page.waitForFunction(() => (window as any).marks.done, null, { timeout: 5000 }).catch(() => {});
      const m = await page.evaluate(() => (window as any).marks);
      if (m.done) t.done = m.done;
      world = `${m.how}; done said ${m.ok}`;
      await step("phoneTold", pair.locator("#said").filter({ hasText: "Signed in on the device" }).waitFor({ timeout: 20_000 }));
    } catch (e) {
      if (e !== DONE) {
        if (e !== 0) notes.push(`error: ${String(e).slice(0, 200)}`);
        stoppedAt ||= "error";
      }
    } finally {
      await pair?.close().catch(() => {});
      for (const c of phoneOutContexts.splice(0)) await c.close().catch(() => {});
      await headset.close().catch(() => {});
    }
    const ms: Record<string, number> = {};
    for (const [k, v] of Object.entries(t)) if (k !== "press") ms[k] = v - t.press!;
    const result: Run = { scen, run: n, ok: !stoppedAt, ...(stoppedAt ? { stoppedAt } : {}), ms, ...(world ? { world } : {}), notes };
    console.log(JSON.stringify(result));
    if (LOG) appendFileSync(LOG, `${JSON.stringify(result)}\n`);
    return result;
  }

  /**
   * "Create an account using Phone" for a world's guest, made on a phone nobody is signed in on, where the device then
   * doesn't end signed in. What each page ends by saying, and whether the device's page offers another code.
   */
  async function createThen(how: "phoneFails" | "refused" | "no") {
    setRelays({});
    const n = ++runs;
    const host = `https://c${n}x${Date.now().toString(36)}.bitblocks.network`;
    const headset = await browser.newContext({ userAgent: QUEST });
    const phoneHere = await browser.newContext();
    try {
      if (how === "refused") await headset.addInitScript(spoilTheGrant);
      await headset.route(/^https:\/\/[a-z0-9]+\.bitblocks\.network\//u, async (route) => {
        const url = new URL(route.request().url());
        if (url.pathname.startsWith("/vendor/bitlogin/")) {
          const file = join(DIST, normalize(url.pathname));
          return route.fulfill({ status: 200, contentType: MIME[extname(file)] ?? "text/plain", headers: { "cache-control": "no-store" }, body: await readFile(file) });
        }
        return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", headers: { "cache-control": "no-store" }, body: worldPage(origin, false, true) });
      });
      const page = await headset.newPage();
      await page.goto(`${host}/`);
      await page.waitForFunction(() => (window as any).client?.state().guest === true, null, { timeout: 60_000 });
      const guest = await page.evaluate(() => (window as any).client.state().pubkey as string);
      const [hs] = await Promise.all([headset.waitForEvent("page"), page.locator("#create").click()]);
      await hs.locator("#code").filter({ hasText: /^[0-9A-Z]{4}-[0-9A-Z]{4}$/u }).waitFor({ timeout: 30_000 });
      const code = ((await hs.locator("#code").textContent()) ?? "").trim();
      const pair = await phoneHere.newPage();
      if (how === "phoneFails") await pair.addInitScript(askForAnotherFamily);
      await pair.goto(`${origin}/pair/#${code}`);
      await pair.locator("#step-holding").waitFor({ state: "visible", timeout: 30_000 });
      await pair.waitForTimeout(1000);
      await pair.locator("#holding-yes").click();
      await pair.locator("#step-type").waitFor({ state: "visible", timeout: 60_000 });
      await hs.locator("#number-line").waitFor({ state: "visible", timeout: 30_000 });
      const number = ((await hs.locator("#number").textContent()) ?? "").trim();
      await pair.waitForTimeout(1000);
      await pair.locator("#typed").fill(number);
      await pair.locator('#step-type button[type="submit"]').click();
      await pair.locator("#step-create").waitFor({ state: "visible", timeout: 60_000 });
      await pair.waitForTimeout(1000);
      await pair.locator("#create-yes").click();
      const widget = pair.locator("bitlogin-auth");
      await widget.locator('form[data-form="create-name"] input[name="loginName"]').fill(`made-${n}-${Date.now().toString(36)}`);
      await widget.locator('form[data-form="create-name"] button[type="submit"]').click();
      await widget.locator("#saved-check").check();
      await widget.locator('form[data-form="create-credential"] button[type="submit"]').click();
      await widget.locator(".phrase-word").first().waitFor({ timeout: 90_000 });
      const words = (await widget.locator(".phrase-word").allTextContents()).map((c) => c.replace(/^\s*\d+\.\s*/u, "").trim());
      await widget.locator('[data-action="goto-verify-phrase"]').click();
      const inputs = widget.locator('form[data-form="verify-phrase"] input');
      for (let i = 0; i < (await inputs.count()); i++) await inputs.nth(i).fill(words[Number(((await inputs.nth(i).getAttribute("name")) ?? "").replace("confirm-", ""))]!);
      await widget.locator('form[data-form="verify-phrase"] button[type="submit"]').click();
      await pair.locator("#step-ask").waitFor({ state: "visible", timeout: 120_000 });
      await pair.waitForTimeout(1000);
      if (how === "no") await pair.locator("#ask-no").click();
      else {
        if (await pair.locator("#vr-out").isVisible()) await pair.locator("#vr-out").click();
        await pair.locator("#ask-family").click();
      }
      await pair.locator("#said").filter({ hasText: "Your account is made" }).waitFor({ timeout: 60_000 });
      await hs.locator("#said").filter({ hasText: "Your account is made" }).waitFor({ timeout: 60_000 }).catch(() => {});
      return {
        phone: ((await pair.locator("#said").textContent()) ?? "").trim(),
        device: ((await hs.locator("#said").textContent()) ?? "").trim(),
        anotherCode: await hs.locator("#again").isVisible(),
        stillGuest: await page.evaluate((key) => { const s = (window as any).client.state(); return s.guest === true && s.pubkey === key; }, guest)
      };
    } finally {
      await phoneHere.close().catch(() => {});
      await headset.close().catch(() => {});
    }
  }

  const named = (process.env.PHONE_SCEN ?? "").split(",").filter(Boolean);
  const count = Number(process.env.PHONE_RUNS ?? "0");

  it.skipIf(named.length > 0)(
    "signs a headset in from a phone on the first try, three times running, with the headers the live site sends",
    async () => {
      // The page keeps its link to the world, as the live site serves it.
      expect(liveHeaders("/headset/")).not.toHaveProperty("cross-origin-opener-policy");
      for (let i = 0; i < 3; i++) {
        const r = await run("base");
        // Signed in for all the world's application asked, allowed on the phone: nothing left to allow in the headset.
        expect(r, JSON.stringify(r)).toMatchObject({ ok: true, world: "signedIn; done said true" });
        // In about the time a person takes, with a second's pause before each tap: well under half a minute.
        expect(r.ms.windowClosed).toBeLessThan(30_000);
        // And the phone says so, told by the headset, rather than only "Sent.".
        expect(r.ms.phoneTold, JSON.stringify(r)).toBeGreaterThan(0);
      }
      // And with the world's signer slow to answer, as on a headset: two hellos reach it before it does. Each began a
      // key of its own, the page kept the first, and the grant was refused: 0 of 10 before 2026-12-07.
      const slow = await run("slowFrame");
      expect(slow, JSON.stringify(slow)).toMatchObject({ ok: true });
      // Pressed again while its page was behind the world: the page is brought forward, and the phone's code still works.
      const twice = await run("doublePress");
      expect(twice, JSON.stringify(twice)).toMatchObject({ ok: true, notes: ["second press: the same code kept"] });
      // The world held back for 8 s while the page is in front: the page keeps looking, and finds it.
      const late = await run("deafFrame");
      expect(late, JSON.stringify(late)).toMatchObject({ ok: true });
      // Its "taken" lost on the way back once: the page finds the same signer again and asks again, and is told. The
      // grant is opened once: a second opening would fail and lock the account it had just signed in (2026-12-11).
      const lost = await run("lostDone");
      expect(lost, JSON.stringify(lost)).toMatchObject({ ok: true, world: "signedIn; done said true" });
      // Two signers in the world, as BitPortal's room has: the grant is sealed to, and taken by, the one the page chose.
      const two = await run("twoFrames");
      expect(two, JSON.stringify(two)).toMatchObject({ ok: true });
      expect(two.notes).toContain("the world signer (no set) is signed in");
    },
    480_000
  );

  it.skipIf(named.length > 0)(
    "one press on the phone gives BitLogin inside VR and the application's set together, and a phone that can't finish says so on both (2026-12-22)",
    async () => {
      // Two signers, as BitPortal's room: the world signer signed in, and the application's client with its set.
      const two = await run("twoFramesInside");
      expect(two, JSON.stringify(two)).toMatchObject({ ok: true });
      expect(two.notes).toContain("the world signer (no set) is signed in");
      // The application's client alone on its page: it takes up its own grant, with its set.
      const one = await run("baseInside");
      expect(one, JSON.stringify(one)).toMatchObject({ ok: true, world: "signedIn; done said true" });
      const gaveUp = await run("phoneFails");
      expect(gaveUp, JSON.stringify(gaveUp)).toMatchObject({ ok: true });
      expect(gaveUp.notes.join("\n")).toContain("headset said: Your phone couldn't finish it");
      expect(gaveUp.notes.join("\n")).not.toContain("The phone said no");
    },
    360_000
  );

  it.skipIf(named.length > 0)(
    "ends at once, says what to do and offers one press, where the world can't take the grant (2026-12-11)",
    async () => {
      // Turned down: no minute of waiting for an answer that can't change. The phone is told.
      const refused = await run("refuse");
      expect(refused.ms.headsetEnded, JSON.stringify(refused)).toBeGreaterThan(0);
      expect(refused.ms.headsetEnded! - refused.ms.phoneSent!, JSON.stringify(refused)).toBeLessThan(10_000);
      expect(refused.notes.join("\n")).toContain("couldn't use this sign-in");
      expect(refused.notes.join("\n")).toContain("didn't take it");
      expect(refused.ms.newCode, "one press shows a new code").toBeGreaterThan(0);
      // The world's signer made anew, with a new key, while the grant was on its way: found again, it is sent nothing it
      // can't open, and the page says so after one silent try, not after a minute.
      const anew = await run("frameAnew");
      expect(anew.ms.headsetEnded, JSON.stringify(anew)).toBeGreaterThan(0);
      expect(anew.ms.headsetEnded! - anew.ms.phoneSent!, JSON.stringify(anew)).toBeLessThan(25_000);
      expect(anew.notes.join("\n")).toContain("started over while you were signing in");
      expect(anew.notes.join("\n")).not.toContain("TEST: a grant reached the signer made anew");
      expect(anew.ms.newCode, "one press shows a new code").toBeGreaterThan(0);
      // Taken, but the world's signer couldn't keep it: signed in for this visit, and the headset page says so plainly.
      const unkept = await run("unkept");
      expect(unkept.ms.visitSaid, JSON.stringify(unkept)).toBeGreaterThan(0);
      expect(unkept.notes.join("\n")).toContain("This browser won't keep it");
    },
    360_000
  );

  for (const [how, phoneSays, deviceSays] of [
    ["phoneFails", "This phone couldn't sign the device in with it.", "your phone didn't sign it in here"],
    ["refused", "The world on the device didn't take the sign-in.", "the world couldn't use this sign-in"],
    ["no", "The device wasn't signed in, and was told.", "your phone didn't sign it in here"]
  ] as const)
    it.skipIf(named.length > 0)(
      `an account made from a device's guest is said to be made on both, and no code for another is offered, where the device then isn't signed in: ${how} (2026-12-23)`,
      async () => {
        const end = await createThen(how);
        const all = JSON.stringify(end);
        expect(end.phone, all).toContain(phoneSays);
        expect(end.device, all).toContain(deviceSays);
        expect(end.device, all).toContain("press Sign In using Phone, and use the same phone.");
        expect(end.device, all).not.toContain("as it was");
        expect(end.anotherCode, all).toBe(false);
        // Nothing was sent to the world: it goes on as the guest it had, whose key the new account keeps.
        if (how !== "refused") expect(end.stillGuest, all).toBe(true);
      },
      300_000
    );

  for (const scen of named) {
    it(`${scen}, ${count || 1} times: counts only`, async () => {
      expect(SCENARIOS[scen], `a scenario named ${scen}`).toBeTruthy();
      for (let i = 0; i < (count || 1); i++) await run(scen);
    }, 60_000 + (count || 1) * 120_000);
  }
});
