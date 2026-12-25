/**
 * BitLogin's ordinary sign-in window as a panel in a headset (docs/sign-in-window.md SW21; NSWP
 * docs/backlog/bitlogin-window-in-vr-where-windows-work.md, 2026-12-10).
 *
 * BitBrowser shows the window a world opens as a panel over the world, laid out at 480 by 760 and read from about a
 * metre away. A Quest has no Google Play services, so a passkey prompt finds nothing there. Here, in a browser that
 * says it is BitBrowser, at that size: the window opens at the password form with its first field focused, offers a
 * passkey only where the platform says one can be used, is large enough to read and to point at, takes what is typed
 * on a keyboard, and closes itself once allowed, with the world signed in, as at a desk. A desk's window is unchanged.
 *
 * Everything is on this machine: BitLogin's built pages and a world, answered by Playwright, and three stand-in relays.
 * One throwaway password account, made here; its generated password is read from the page and goes nowhere else.
 * Pictures for a reviewer: HEADSET_SHOTS=<folder>.
 */
import { existsSync, mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MockRelay } from "../../../core/src/test-support/mockRelay.js";
import { liveHeaders } from "./liveHeaders.js";

const DIST = fileURLToPath(new URL("../../../demo/dist/", import.meta.url));
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json" };
const AT = "https://bitlogin.network";
const WORLD = "https://w1.bitblocks.network";
// BitBrowser keeps Wolvic's token and adds its own (BitBrowser's patches/wolvic/0012).
const BITBROWSER = "Mozilla/5.0 (Linux; Android 12; Quest 3S) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Mobile VR Safari/537.36 Wolvic/1.8 BitBrowser/0.4.0";
const PANEL = { width: 480, height: 760 };
const SHOTS = process.env.HEADSET_SHOTS ?? "";

let playwright: typeof import("playwright") | null = null;
try {
  playwright = await import("playwright");
  if (!existsSync(playwright.chromium.executablePath())) playwright = null;
} catch {
  playwright = null;
}

const worldPage = `<!doctype html><meta charset="utf-8"><title>a world</title>
<button id="here">Sign in</button>
<script type="module">
  import { createBitLoginClient } from "/vendor/bitlogin/bitlogin-client.js";
  window.bl = createBitLoginClient({ at: "${AT}", permissions: { name: "Headset test", sign: [1] } });
  window.isReady = window.bl.ready();
  document.getElementById("here").onclick = () => { window.bl.signIn().then((v) => { window.signedIn = v; }); };
</script>`;

/** BitLogin's pages at AT, with the stand-in relays named, and a world anywhere else under the two families. */
// A world of the bitblocks.network family, whose signed-out visitor is the family's guest at once. Its "Create an
// account" opens BitLogin's window at #secure, as the kit does in a browser that shows windows in VR; "Sign in" opens it
// plainly.
const guestWorld = `<!doctype html><meta charset="utf-8"><title>a world</title>
<button id="secure">Create an account</button><button id="plain">Sign in</button>
<script type="module">
  import { createBitLoginClient } from "/vendor/bitlogin/bitlogin-client.js";
  window.bl = createBitLoginClient({ at: "${AT}", permissions: { name: "Headset test", sign: [1] }, family: "https://*.bitblocks.network", guest: true });
  window.isReady = window.bl.ready();
  document.getElementById("secure").onclick = () => { window.open("${AT}/connect/#secure", "bitlogin", "popup"); };
  document.getElementById("plain").onclick = () => { window.open("${AT}/connect/", "bitlogin", "popup"); };
</script>`;

/** The two worlds a test can serve, by name: their pages are fixed here, never built from what a test passes. */
const WORLDS = { plain: worldPage, guest: guestWorld } as const;
const serve = (relayList: string, which: keyof typeof WORLDS) => async (context: import("playwright").BrowserContext) => {
  // Only this file's stand-ins are ever written into a page: loopback relays, nothing else.
  if (!/^ws:\/\/127\.0\.0\.1:\d+(?:,ws:\/\/127\.0\.0\.1:\d+)*$/u.test(relayList)) throw new Error(`Not stand-in relays: ${relayList}`);
  const world = WORLDS[which];
  return context.route(/^https:\/\/([a-z0-9]+\.)?(bitblocks|bitlogin)\.network\//u, async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === AT || url.pathname.startsWith("/vendor/")) {
      const relative = url.pathname.endsWith("/") ? `${url.pathname}index.html` : url.pathname;
      const file = join(DIST, normalize(relative).replace(/^(\.\.[/\\])+/u, ""));
      if (!existsSync(file)) return route.fulfill({ status: 404, body: "" });
      let body: string | Buffer = await readFile(file);
      if (relative.endsWith(".html")) body = body.toString("utf8").replace('<html lang="en">', `<html lang="en" data-vault-relays="${relayList}" data-discovery-relays="${relayList}">`);
      // The demo page's widget takes its relays from its own attributes, not the page's.
      if (relative === "/demo.html") body = body.toString("utf8").replace('<bitlogin-auth id="bitlogin-widget">', `<bitlogin-auth id="bitlogin-widget" vault-relays="${relayList}" discovery-relays="${relayList}">`);
      const headers = url.origin === AT ? liveHeaders(url.pathname) : {};
      return route.fulfill({ status: 200, headers: { ...headers, "content-type": MIME[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" }, body });
    }
    return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", headers: { "cache-control": "no-store" }, body: world });
  });
};


const shot = async (page: import("playwright").Page, name: string) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
};

/** What the platform says of passkeys, for this browser: a Quest's (no Google Play services), or one that has them. */
const passkeysSay = (available: boolean) => `(() => {
  const P = window.PublicKeyCredential;
  if (!P) return;
  P.getClientCapabilities = async () => ({ passkeyPlatformAuthenticator: ${available}, hybridTransport: ${available}, conditionalGet: ${available} });
  P.isUserVerifyingPlatformAuthenticatorAvailable = async () => ${available};
})();`;

describe.skipIf(!playwright)("BitLogin's sign-in window as a panel in a headset", () => {
  const relays: MockRelay[] = [];

  beforeAll(async () => {
    for (let i = 0; i < 3; i++) relays.push(await MockRelay.start());
  }, 60_000);

  afterAll(async () => {
    for (const relay of relays) await relay.close();
  });

  it(
    "opens at the password, focused, large enough at panel scale, offers a passkey only where the platform has one, takes typing, and closes itself once allowed; a desk's is unchanged",
    async () => {
      const relayList = relays.map((r) => r.url).join(",");
      const browser = await playwright!.chromium.launch({ args: ["--disable-features=LocalNetworkAccessChecks"] });
      const served = serve(relayList, "plain");
      /** A world's press on Sign in, and the window it opens. */
      const openWindow = async (context: import("playwright").BrowserContext) => {
        const world = await context.newPage();
        await world.goto(`${WORLD}/`);
        expect(await world.evaluate(() => (window as any).isReady)).toMatchObject({ signedIn: false });
        const [popup] = await Promise.all([context.waitForEvent("page"), world.locator("#here").click()]);
        await popup.waitForLoadState("domcontentloaded");
        return { world, popup, widget: popup.locator("#widget-slot bitlogin-auth") };
      };
      try {
        // ---- A throwaway account, made at a desk at bitlogin.network. Its generated password is read from the page.
        const desk = await browser.newContext();
        await served(desk);
        const made = await desk.newPage();
        await made.goto(`${AT}/demo.html`, { waitUntil: "domcontentloaded" });
        const deskWidget = made.locator("bitlogin-auth");
        const name = `headset-${Date.now().toString(36)}`;
        await deskWidget.locator('[data-action="goto-create"]').click({ timeout: 60_000 });
        await deskWidget.locator('form[data-form="create-name"] input[name="loginName"]').fill(name);
        await deskWidget.locator('form[data-form="create-name"] button[type="submit"]').click();
        const password = ((await deskWidget.locator("#credential-box").textContent()) ?? "").trim();
        expect(password.length).toBeGreaterThan(8);
        await deskWidget.locator("#saved-check").check();
        await deskWidget.locator('form[data-form="create-credential"] button[type="submit"]').click();
        await deskWidget.locator(".phrase-word").first().waitFor({ timeout: 120_000 });
        const words = (await deskWidget.locator(".phrase-word").allTextContents()).map((c) => c.replace(/^\s*\d+\.\s*/u, "").trim());
        await deskWidget.locator('[data-action="goto-verify-phrase"]').click();
        const inputs = deskWidget.locator('form[data-form="verify-phrase"] input');
        for (let i = 0; i < (await inputs.count()); i++) await inputs.nth(i).fill(words[Number((await inputs.nth(i).getAttribute("name"))!.replace("confirm-", ""))]!);
        await deskWidget.locator('form[data-form="verify-phrase"] button[type="submit"]').click();
        await deskWidget.locator(".pubkey").waitFor({ timeout: 120_000 });

        // ---- A desk's window is unchanged: where nobody is signed in, the welcome screen, with no start and no headset
        // sizes. (The desk above is signed in now, and its window would go straight to the question.)
        const freshDesk = await browser.newContext();
        await served(freshDesk);
        const deskOpened = await openWindow(freshDesk);
        await deskOpened.widget.locator('[data-action="goto-login"]').waitFor({ timeout: 60_000 });
        expect(await deskOpened.widget.getAttribute("start")).toBeNull();
        expect(await deskOpened.popup.evaluate(() => document.documentElement.classList.contains("headset"))).toBe(false);
        await deskOpened.popup.close();

        // ---- BitBrowser in a headset, where the platform has no passkey: the password form, its first field focused.
        const headset = await browser.newContext({ userAgent: BITBROWSER, viewport: PANEL });
        await headset.addInitScript(passkeysSay(false));
        await served(headset);
        const { world, popup, widget } = await openWindow(headset);
        // Chromium honors the client's landscape request. BitBrowser can constrain that
        // same popup to its narrower panel, so exercise both sizes on the actual page.
        expect(popup.viewportSize()?.width).toBe(1140);
        await popup.setViewportSize(PANEL);
        const errors: string[] = [];
        popup.on("pageerror", (e) => errors.push(String(e).slice(0, 300)));
        const loginName = widget.locator('form[data-form="login"] input[name="loginName"]');
        await loginName.waitFor({ timeout: 60_000 });
        expect(await widget.getAttribute("start")).toBe("sign-in");
        expect(await popup.evaluate(() => document.documentElement.classList.contains("headset"))).toBe(true);
        await popup.waitForFunction(() => document.querySelector("#widget-slot bitlogin-auth")?.shadowRoot?.activeElement?.id === "loginName", null, { timeout: 10_000 });
        // No passkey offered: the platform says there is none to use.
        expect(await widget.locator('[data-action="goto-passkey"]').isVisible()).toBe(false);
        expect(await widget.locator('[data-action="goto-create"]').isVisible()).toBe(true);

        // Large enough at panel scale: nothing wider than the panel, fields' text at least 16 px before the panel's
        // zoom, and everything pointed at at least 44 px tall on screen.
        expect(await popup.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(PANEL.width);
        const sizes = await popup.evaluate(() => {
          const root = document.querySelector("#widget-slot bitlogin-auth")!.shadowRoot!;
          const shown = (e: Element) => (e as HTMLElement).offsetParent !== null;
          const targets = [...root.querySelectorAll("button, input"), ...document.querySelectorAll("#signin button")].filter(shown);
          return {
            field: Number.parseFloat(getComputedStyle(root.querySelector("#loginName")!).fontSize),
            shortest: Math.min(...targets.map((e) => e.getBoundingClientRect().height)),
            rootFont: Number.parseFloat(getComputedStyle(document.documentElement).fontSize)
          };
        });
        expect(sizes.field).toBeGreaterThanOrEqual(16);
        expect(sizes.shortest).toBeGreaterThanOrEqual(44);
        expect(sizes.rootFont).toBeGreaterThan(16);
        await shot(popup, "1-headset-window-password-first");

        // Typed as on the headset's keyboard: key by key into the focused field, then on, then Enter.
        await popup.keyboard.type(name);
        await popup.keyboard.press("Tab");
        expect(await popup.evaluate(() => document.querySelector("#widget-slot bitlogin-auth")?.shadowRoot?.activeElement?.id)).toBe("password");
        await popup.keyboard.type(password);
        // What was typed is what is in the fields: nothing lost to a screen drawn again under the typing.
        expect(await widget.locator('form[data-form="login"] input[name="loginName"]').inputValue()).toBe(name);
        expect(await widget.locator('form[data-form="login"] input[name="password"]').inputValue()).toBe(password);
        await popup.keyboard.press("Enter");

        // The site's question, as at a desk; Allow, after the window's first second; the window closes itself.
        try {
          await popup.locator("#ask-app").waitFor({ state: "visible", timeout: 120_000 });
        } catch (e) {
          // What the window shows instead, said in the failure: its picture, where pictures are kept, and its words.
          await shot(popup, "x-headset-window-after-enter");
          const said = await popup.evaluate(() => {
            const root = document.querySelector("#widget-slot bitlogin-auth")?.shadowRoot;
            return { status: document.querySelector("#status")?.textContent ?? "", widget: (root?.textContent ?? "").replace(/\s+/gu, " ").slice(0, 600) };
          }).catch(() => null);
          throw new Error(`No question after signing in: ${JSON.stringify(said)}`, { cause: e });
        }
        await shot(popup, "2-headset-window-allow");
        const allow = await popup.locator("#allow-app").boundingBox();
        expect(allow!.height).toBeGreaterThanOrEqual(44);
        expect(await popup.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(PANEL.width);
        await popup.setViewportSize({ width: 1140, height: PANEL.height });
        const originBox = (await popup.locator("#app-site").boundingBox())!;
        const accessBox = (await popup.locator("#app-access").boundingBox())!;
        expect(accessBox.x).toBeGreaterThan(originBox.x + originBox.width);
        await popup.setViewportSize(PANEL);
        await popup.waitForTimeout(1200);
        const closed = popup.waitForEvent("close", { timeout: 60_000 });
        await popup.locator("#allow-app").click();
        await closed;
        await world.waitForFunction(() => (window as any).signedIn !== undefined, null, { timeout: 60_000 });
        expect(await world.evaluate(() => (window as any).signedIn)).toBe(true);
        expect(await world.evaluate(() => (window as any).bl.state())).toMatchObject({ signedIn: true });
        expect(errors).toEqual([]);

        // ---- Where the platform says a passkey can be used here, the same window offers one beside the password.
        const withPasskeys = await browser.newContext({ userAgent: BITBROWSER, viewport: PANEL });
        await withPasskeys.addInitScript(passkeysSay(true));
        await served(withPasskeys);
        const second = await openWindow(withPasskeys);
        await second.widget.locator('form[data-form="login"] input[name="loginName"]').waitFor({ timeout: 60_000 });
        await second.widget.locator('[data-action="goto-passkey"]').waitFor({ state: "visible", timeout: 10_000 });
        await shot(second.popup, "3-headset-window-with-passkey");
        await second.widget.locator('[data-action="goto-passkey"]').click();
        await second.widget.locator('[data-action="passkey-auth"]').waitFor({ timeout: 10_000 });
      } finally {
        await browser.close();
      }
    },
    600_000
  );

  it(
    "secures the world's guest in the window, with no phone: the same key, everything kept, no longer a guest (guest-accounts.md G6a)",
    async () => {
      const relayList = relays.map((r) => r.url).join(",");
      const browser = await playwright!.chromium.launch({ args: ["--disable-features=LocalNetworkAccessChecks"] });
      try {
        const headset = await browser.newContext({ userAgent: BITBROWSER, viewport: PANEL });
        await headset.addInitScript(passkeysSay(false));
        await serve(relayList, "guest")(headset);
        const world = await headset.newPage();
        await world.goto(`${WORLD}/`);
        await world.waitForFunction(() => (window as any).bl.state().guest === true, null, { timeout: 60_000 });
        const guestKey = (await world.evaluate(() => (window as any).bl.state().pubkey)) as string;
        expect(guestKey).toMatch(/^[0-9a-f]{64}$/u);

        const [popup] = await Promise.all([headset.waitForEvent("page"), world.locator("#secure").click()]);
        const errors: string[] = [];
        popup.on("pageerror", (e) => errors.push(String(e).slice(0, 300)));
        const widget = popup.locator("#widget-slot bitlogin-auth");
        // Straight to securing it, from the guest's own phrase: the guest box has done its part.
        const nameField = widget.locator('form[data-form="create-name"] input[name="loginName"]');
        await nameField.waitFor({ timeout: 60_000 });
        expect(await widget.locator("h2").first().textContent()).toContain("Make this your account");
        expect(await popup.locator("#secure-guest").isVisible()).toBe(false);
        await shot(popup, "4-headset-window-secure-guest");
        await nameField.fill(`guest-${Date.now().toString(36)}`);
        await widget.locator('form[data-form="create-name"] button[type="submit"]').click();
        await widget.locator("#saved-check").check();
        await widget.locator('form[data-form="create-credential"] button[type="submit"]').click();
        await widget.locator(".phrase-word").first().waitFor({ timeout: 120_000 });
        const words = (await widget.locator(".phrase-word").allTextContents()).map((c) => c.replace(/^\s*\d+\.\s*/u, "").trim());
        await widget.locator('[data-action="goto-verify-phrase"]').click();
        const inputs = widget.locator('form[data-form="verify-phrase"] input');
        for (let i = 0; i < (await inputs.count()); i++) await inputs.nth(i).fill(words[Number((await inputs.nth(i).getAttribute("name"))!.replace("confirm-", ""))]!);
        await widget.locator('form[data-form="verify-phrase"] button[type="submit"]').click();

        // The world's question, as that account, then Allow: the window closes itself, and the world is signed in as
        // the same key, an account now.
        await popup.locator("#ask-app").waitFor({ state: "visible", timeout: 120_000 });
        await popup.waitForTimeout(1200);
        const closed = popup.waitForEvent("close", { timeout: 60_000 });
        await popup.locator("#allow-app").click();
        await closed;
        await world.waitForFunction(() => (window as any).bl.state().signedIn === true && !(window as any).bl.state().guest, null, { timeout: 60_000 });
        expect(await world.evaluate(() => (window as any).bl.state().pubkey)).toBe(guestKey);
        expect(errors).toEqual([]);

        // A world that isn't a guest's offers no securing: a desk window, nobody signed in anywhere.
        const desk = await browser.newContext();
        await serve(relayList, "plain")(desk);
        const deskWorld = await desk.newPage();
        await deskWorld.goto(`${WORLD}/`);
        const [deskPopup] = await Promise.all([desk.waitForEvent("page"), deskWorld.locator("#here").click()]);
        await deskPopup.locator("#widget-slot bitlogin-auth [data-action='goto-login']").waitFor({ timeout: 60_000 });
        expect(await deskPopup.locator("#secure-guest").isVisible()).toBe(false);
      } finally {
        await browser.close();
      }
    },
    600_000
  );

  it(
    "a guest is known, and has a pass, at each of ten loads in a row; then the count holds across loads (2026-12-22)",
    async () => {
      const browser = await playwright!.chromium.launch({ args: ["--disable-features=LocalNetworkAccessChecks"] });
      try {
        const context = await browser.newContext();
        await serve(relays.map((r) => r.url).join(","), "guest")(context);
        const page = await context.newPage();
        const load = async () => {
          await page.goto(`${WORLD}/`);
          await page.waitForFunction(() => (window as any).bl.state().guest === true, null, { timeout: 60_000 });
          return page.evaluate(() => (window as any).bl.state().pubkey as string);
        };
        const pass = () => page.evaluate(() => (window as any).bl.roomPass("ab".repeat(32)).then((e: { pubkey: string }) => e.pubkey, () => "refused") as Promise<string>);
        const began = Date.now();
        const guest = await load();
        expect(await pass()).toBe(guest);
        for (let n = 2; n <= 10; n++) {
          expect(await load(), `load ${n}`).toBe(guest);
          expect(await pass(), `load ${n}`).toBe(guest);
        }
        expect(await load()).toBe(guest);
        const eleventh = await pass();
        expect(Date.now() - began, "the test itself took over a minute").toBeLessThan(60_000);
        expect(eleventh).toBe("refused");
      } finally {
        await browser.close();
      }
    },
    300_000
  );

  it(
    "a world can open #secure, but nothing is made until the visitor goes on; closing early or partway leaves the guest as it was; the frame seals only for the window that said hello, for its own site",
    async () => {
      const relayList = relays.map((r) => r.url).join(",");
      const stored = () => relays.reduce((n, r) => n + r.storedEvents().length, 0);
      const browser = await playwright!.chromium.launch({ args: ["--disable-features=LocalNetworkAccessChecks"] });
      try {
        const headset = await browser.newContext({ userAgent: BITBROWSER, viewport: PANEL });
        await headset.addInitScript(passkeysSay(false));
        await serve(relayList, "guest")(headset);
        // A fresh world page each time: its BitLogin frame is a new one, with its own pace for sealing.
        const openWorld = async () => {
          const page = await headset.newPage();
          await page.goto(`${WORLD}/`);
          await page.waitForFunction(() => (window as any).bl.state().guest === true, null, { timeout: 60_000 });
          return page;
        };
        let world = await openWorld();
        const guestKey = (await world.evaluate(() => (window as any).bl.state().pubkey)) as string;
        expect(guestKey).toMatch(/^[0-9a-f]{64}$/u);
        /** The world still has its guest, as the open page has it and as kept: opened again, the same guest. */
        const stillTheGuest = async () => {
          expect(await world.evaluate(() => (window as any).bl.state())).toMatchObject({ guest: true, pubkey: guestKey });
          await world.close();
          world = await openWorld();
          expect(await world.evaluate(() => (window as any).bl.state())).toMatchObject({ guest: true, pubkey: guestKey });
        };

        // ---- The frame seals only for the BitLogin window that said hello to it, and only for the site it is in.
        const [plain] = await Promise.all([headset.waitForEvent("page"), world.locator("#plain").click()]);
        await plain.locator("#secure-guest").waitFor({ state: "visible", timeout: 60_000 });
        // What BitLogin's window hears back from the world's frame for one word, in a short while: posted by the window
        // itself, or by a blank page of BitLogin's own origin inside it, which never said hello.
        const ask = (message: Record<string, unknown>, from: "window" | "stranger") =>
          plain.evaluate(
            ({ message, from }) =>
              new Promise<string[]>((done) => {
                const frame = window.opener.frames[0] as Window;
                let sender: Window = window;
                if (from === "stranger") {
                  const blank = document.createElement("iframe");
                  document.body.append(blank);
                  sender = blank.contentWindow!;
                }
                const got: string[] = [];
                const on = (e: MessageEvent) => {
                  if (e.origin === location.origin && e.source === frame && e.data?.nonce === message.nonce) got.push(String(e.data.t));
                };
                sender.addEventListener("message", on);
                (sender as Window & { postMessage: Window["postMessage"] }).postMessage.call(frame, { nswp: "nswp-handoff", v: 1, ...message }, location.origin);
                setTimeout(() => (sender.removeEventListener("message", on), done(got)), 2500);
              }),
            { message, from }
          );
        const to = "a".repeat(64);
        // This window says hello with a word of its own, and the frame answers it.
        expect(await ask({ t: "hello", nonce: "t-own" }, "window")).toContain("frame");
        // Asked, with that word, to seal for another site's world: nothing.
        expect(await ask({ t: "guestSeal", nonce: "t-own", world: "https://w2.bitblocks.network", to }, "window")).toEqual([]);
        // Asked by another page of BitLogin's, one that said no hello, with the word and the right site: nothing.
        expect(await ask({ t: "guestSeal", nonce: "t-own", world: WORLD, to }, "stranger")).toEqual([]);
        // And the same, from the window that said hello: answered. The two above were refusals, not a frame that is deaf.
        expect(await ask({ t: "guestSeal", nonce: "t-own", world: WORLD, to }, "window")).toContain("guestSealed");
        await plain.close();
        await stillTheGuest();

        // ---- A world opens #secure on its own: the window stops at the login name. Nothing is made, and shut, the
        // guest is as it was.
        const before = stored();
        const [early] = await Promise.all([headset.waitForEvent("page"), world.evaluate(() => void window.open("https://bitlogin.network/connect/#secure", "bitlogin", "popup"))]);
        const earlyWidget = early.locator("#widget-slot bitlogin-auth");
        await earlyWidget.locator('form[data-form="create-name"] input[name="loginName"]').waitFor({ timeout: 60_000 });
        await early.waitForTimeout(3000);
        expect(stored()).toBe(before);
        await early.close();
        expect(stored()).toBe(before);
        await stillTheGuest();

        // ---- Closed partway, the account made and its phrase on screen, before Allow: the world's guest is untouched.
        const [partway] = await Promise.all([headset.waitForEvent("page"), world.locator("#secure").click()]);
        const partWidget = partway.locator("#widget-slot bitlogin-auth");
        await partWidget.locator('form[data-form="create-name"] input[name="loginName"]').fill(`part-${Date.now().toString(36)}`, { timeout: 60_000 });
        await partWidget.locator('form[data-form="create-name"] button[type="submit"]').click();
        await partWidget.locator("#saved-check").check();
        await partWidget.locator('form[data-form="create-credential"] button[type="submit"]').click();
        await partWidget.locator(".phrase-word").first().waitFor({ timeout: 120_000 });
        await partway.close();
        await stillTheGuest();
      } finally {
        await browser.close();
      }
    },
    600_000
  );
});
