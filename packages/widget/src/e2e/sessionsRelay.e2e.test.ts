/**
 * Your sessions relay (docs/sessions-relay.md): set on BitLogin's own account page; used only by a world served from
 * the relay's own address. Everything is on this machine: BitLogin's built pages and three stand-in relays. A throwaway
 * account; the "sessions" are keys made here. No real relay is reached.
 */
import { createServer, type Server } from "node:http";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MockRelay } from "../../../core/src/test-support/mockRelay.js";
import { liveHeaders } from "./liveHeaders.js";
import { NostrSigner } from "@bitlogin/core/account";
import { generatePrivateKey } from "@bitlogin/core/crypto";
import { computeEventId, verifyNostrEvent, type NostrEvent } from "@bitlogin/core/nostr";

const DIST = fileURLToPath(new URL("../../../demo/dist/", import.meta.url));
/** Where pictures go, if anywhere (BITLOGIN_SHOTS=<folder>). */
const shots = process.env.BITLOGIN_SHOTS ?? "";
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json" };

let playwright: typeof import("playwright") | null = null;
try {
  playwright = await import("playwright");
  if (!existsSync(playwright.chromium.executablePath())) playwright = null;
} catch {
  playwright = null;
}

function serveDist(relays: string): Promise<{ server: Server; origin: string }> {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    const relative = url.pathname.endsWith("/") ? `${url.pathname}index.html` : url.pathname;
    const file = join(DIST, normalize(relative).replace(/^(\.\.[/\\])+/u, ""));
    if (!existsSync(file)) return void res.writeHead(404).end();
    let body: Buffer | string = await readFile(file);
    if (["/connect/index.html", "/connect/panel/index.html", "/signer/index.html"].includes(relative)) body = body.toString("utf8").replace('<html lang="en">', `<html lang="en" data-vault-relays="${relays}" data-discovery-relays="${relays}">`);
    if (relative === "/demo.html") body = body.toString("utf8").replace('<bitlogin-auth id="bitlogin-widget">', `<bitlogin-auth id="bitlogin-widget" vault-relays="${relays}" discovery-relays="${relays}">`);
    res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream", "cache-control": "no-store", ...liveHeaders(url.pathname) }).end(body);
  });
  return new Promise((done) => server.listen(0, "127.0.0.1", () => done({ server, origin: `http://localhost:${(server.address() as { port: number }).port}` })));
}

/** A message as a session writes it to `to`, sealed and wrapped as NIP-17 asks (nswp-agents' sessions-thread-format). */
function wrapFrom(writer: NostrSigner, to: string, content: string, tags: string[][] = []): NostrEvent {
  const at = Math.floor(Date.now() / 1000);
  const written = { kind: 14, pubkey: writer.getPublicKey(), created_at: at, tags: [["p", to], ...tags], content };
  const seal = writer.signEvent({ kind: 13, created_at: at, tags: [], content: writer.nip44Encrypt(to, JSON.stringify({ ...written, id: computeEventId(written) })) });
  const once = new NostrSigner(generatePrivateKey());
  return once.signEvent({ kind: 1059, created_at: at, tags: [["p", to]], content: once.nip44Encrypt(to, JSON.stringify(seal)) });
}

describe.skipIf(!playwright)("your sessions relay (docs/sessions-relay.md)", () => {
  const relays: MockRelay[] = [];
  let site: { server: Server; origin: string };

  beforeAll(async () => {
    for (let i = 0; i < 3; i++) relays.push(await MockRelay.start());
    site = await serveDist(relays.map((relay) => relay.url).join(","));
  }, 60_000);

  afterAll(async () => {
    site?.server.close();
    for (const relay of relays) await relay.close();
  });

  it(
    "is set on the account page; only a world at the relay's own address gets its sign-in and its sessions' messages; off stops it",
    async () => {
      // The laptop's dev server, as the thread format has it, and another address on the same network.
      const RELAY = "wss://192.168.77.20:5173/sessions-relay";
      const LAPTOP = "https://192.168.77.20:5173";
      const ELSEWHERE = "https://192.168.77.21:5173";
      const worldPage = `<!doctype html><meta charset="utf-8"><title>a world</title><button id="open">Sign in with BitLogin</button>
<iframe id="signer" src="${site.origin}/signer/index.html" style="width:1px;height:1px;border:0;position:absolute;left:-9px"></iframe>
<script type="module">
  const SIGNIN = "${site.origin}";
  const frame = document.getElementById("signer");
  window.heard = [];
  let n = 0;
  addEventListener("message", (e) => window.heard.push({ origin: e.origin, data: e.data }));
  document.getElementById("open").onclick = () => { window.open(SIGNIN + "/connect/index.html", "bitlogin-connect", "popup,width=460,height=660"); };
  window.ask = (message, wait = 12000) => new Promise((done) => {
    const id = "q" + (++n);
    const on = (e) => { if (e.source === frame.contentWindow && e.origin === SIGNIN && e.data && e.data.id === id) { removeEventListener("message", on); done(e.data); } };
    addEventListener("message", on);
    frame.contentWindow.postMessage({ nswp: "nswp-signer", v: 1, id, ...message }, SIGNIN);
    setTimeout(() => done({ t: "no answer" }), wait);
  });
</script>`;
      // A world at a private address loads BitLogin from this machine: the browser's local-network check is for the e2e only.
      const browser = await playwright!.chromium.launch({ args: ["--disable-features=LocalNetworkAccessChecks"] });
      try {
        const context = await browser.newContext({ serviceWorkers: "block" });
        await context.route(/^https:\/\/192\.168\.77\.2[01]:5173\//u, (route) =>
          route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", headers: { "cache-control": "no-store" }, body: worldPage })
        );
        const page = await context.newPage();
        const errors: string[] = [];
        page.on("pageerror", (e) => errors.push(String(e).slice(0, 300)));

        // ---- A throwaway account, made at the demo.
        await page.goto(`${site.origin}/demo.html`, { waitUntil: "domcontentloaded" });
        const demo = page.locator("#bitlogin-widget");
        await demo.locator('[data-action="goto-create"]').click({ timeout: 60_000 });
        await demo.locator('form[data-form="create-name"] input[name="loginName"]').fill(`sessions-${Date.now().toString(36)}`);
        await demo.locator('form[data-form="create-name"] button[type="submit"]').click();
        await demo.locator("#credential-box").waitFor({ timeout: 60_000 });
        await demo.locator("#saved-check").check();
        await demo.locator('form[data-form="create-credential"] button[type="submit"]').click();
        await demo.locator(".phrase-word").first().waitFor({ timeout: 120_000 });
        const words = (await demo.locator(".phrase-word").allTextContents()).map((c) => c.replace(/^\s*\d+\.\s*/u, "").trim());
        await demo.locator('[data-action="goto-verify-phrase"]').click();
        const inputs = demo.locator('form[data-form="verify-phrase"] input');
        for (let i = 0; i < (await inputs.count()); i++) await inputs.nth(i).fill(words[Number((await inputs.nth(i).getAttribute("name"))!.replace("confirm-", ""))]!);
        await demo.locator('form[data-form="verify-phrase"] button[type="submit"]').click();
        await demo.locator(".pubkey").first().waitFor({ timeout: 120_000 });

        // ---- The account page, at BitLogin's own address: no box where no relay is set. Its line is written as the
        // setting has been read, box or no box, so this waits for the answer and not for a time.
        await page.goto(`${site.origin}/connect/`, { waitUntil: "domcontentloaded" });
        await page.locator("#account-slot bitlogin-auth .pubkey").first().waitFor({ timeout: 60_000 });
        await page.locator("#sessions-relay-now", { hasText: "Not set." }).waitFor({ state: "attached", timeout: 60_000 });
        expect(await page.locator("#sessions-relay").isVisible()).toBe(false);
        const picture = async (name: string) => {
          if (!shots) return;
          for (const colorScheme of ["light", "dark"] as const) {
            await page.emulateMedia({ colorScheme });
            await page.screenshot({ path: `${shots}/account-${name}-${colorScheme}.png`, fullPage: true });
          }
        };
        await picture("no-relay");
        // One typeface for the headings, whatever this computer has.
        const faces = await page.evaluate(() => [...document.querySelectorAll("#account h1, #account .ecash-door-name, #ecash h1, #files h1, #library h1")].map((n) => getComputedStyle(n).fontFamily));
        expect(faces.length).toBeGreaterThan(5);
        expect(new Set(faces).size).toBe(1);
        expect(faces[0]).toBe(await page.evaluate(() => getComputedStyle(document.body).fontFamily));

        // ---- Its own address opens it, from this very page: and it refuses a relay off the person's network.
        await page.evaluate(() => void (location.hash = "#sessions-relay"));
        await page.locator("#sessions-relay").waitFor({ state: "visible", timeout: 60_000 });
        expect(await page.locator("#sessions-relay-now").textContent()).toBe("Not set.");
        await picture("relay-asked");
        await page.locator("#sessions-relay-url").fill("wss://relay.damus.io");
        await page.locator("#sessions-relay-set").click();
        await page.locator("#sessions-relay-said", { hasText: "own network" }).waitFor({ timeout: 30_000 });
        await page.locator("#sessions-relay-url").fill(`${RELAY}/`);
        await page.locator("#sessions-relay-set").click();
        await page.locator("#sessions-relay-said", { hasText: "Saved" }).waitFor({ timeout: 30_000 });
        expect(await page.locator("#sessions-relay-now").textContent()).toContain(`On, for ${RELAY}.`);
        // Set: it stands on My account, without that address.
        await page.goto("about:blank");
        await page.goto(`${site.origin}/connect/`, { waitUntil: "domcontentloaded" });
        await page.locator("#sessions-relay").waitFor({ state: "visible", timeout: 60_000 });
        expect(await page.locator("#sessions-relay-now").textContent()).toContain(`On, for ${RELAY}.`);
        await picture("relay-set");

        // ---- Worlds, each signed in with the window's Allow.
        const visit = async (at: string) => {
          const world = await context.newPage();
          world.on("pageerror", (e) => errors.push(String(e).slice(0, 300)));
          await world.goto(`${at}/`);
          await world.waitForFunction(() => (window as any).heard.some((m: any) => m.data?.t === "ready"), null, { timeout: 30_000 });
          const ask = (message: Record<string, unknown>) => world.evaluate((m) => (window as any).ask(m), message) as Promise<Record<string, any>>;
          const [popup] = await Promise.all([context.waitForEvent("page"), world.click("#open")]);
          await popup.locator("#allow").waitFor({ state: "visible", timeout: 30_000 });
          await popup.waitForTimeout(1000);
          await popup.locator("#allow").click();
          for (let i = 0; i < 100 && (await ask({ t: "state" })).unlocked !== true; i++) await world.waitForTimeout(150);
          const state = await ask({ t: "state" });
          expect(state.unlocked, at).toBe(true);
          return { ask, me: state.pubkey as string };
        };
        const laptop = await visit(LAPTOP);
        const me = laptop.me;

        // The sign-in: built by the signer, for the relay held and nothing else.
        const auth = await laptop.ask({ t: "sessionsAuth", relay: RELAY, challenge: "challenge-1", tags: [["x", "y"]], content: "words" });
        expect(auth.t).toBe("signed");
        expect(verifyNostrEvent(auth.event)).toBe(true);
        expect(auth.event).toMatchObject({ kind: 22242, pubkey: me, content: "", tags: [["relay", RELAY], ["challenge", "challenge-1"]] });
        expect(Math.abs(auth.event.created_at - Date.now() / 1000)).toBeLessThan(120);
        expect((await laptop.ask({ t: "sessionsAuth", relay: "wss://relay.damus.io", challenge: "c" })).t).toBe("refused");
        expect((await laptop.ask({ t: "sessionsAuth", relay: "wss://192.168.77.20:5174/sessions-relay", challenge: "c" })).t).toBe("refused");
        // `sign` still refuses a relay sign-in, here as anywhere.
        expect((await laptop.ask({ t: "sign", event: { kind: 22242, content: "", tags: [["relay", RELAY], ["challenge", "c"]] } })).t).toBe("refused");

        // Messages: a session announces itself, and is then written to and read; a friend's message stays unread.
        const session = new NostrSigner(generatePrivateKey());
        const friend = new NostrSigner(generatePrivateKey());
        expect((await laptop.ask({ t: "sessionsSeal", to: session.getPublicKey(), text: "too soon" })).t).toBe("refused");
        const heard = await laptop.ask({ t: "sessionsOpen", event: wrapFrom(session, me, 'Session "web" started in ~/x on main.', [["subject", "web"], ["nswp-session", "start", "web", "~/x", "main"]]) });
        expect(heard).toMatchObject({ t: "sessionsMessage", message: { pubkey: session.getPublicKey() } });
        const sent = await laptop.ask({ t: "sessionsSeal", to: session.getPublicKey(), text: "Make the floor blue." });
        expect(sent.t).toBe("sessionsSealed");
        expect(JSON.parse(session.nip44Decrypt(me, sent.seals[0].content))).toMatchObject({ kind: 14, pubkey: me, content: "Make the floor blue." });
        expect(await laptop.ask({ t: "sessionsOpen", event: wrapFrom(friend, me, "a secret") })).toMatchObject({ t: "refused", why: "not-sessions" });

        // ---- A world at another address, signed in all the same, gets none of it.
        const other = await visit(ELSEWHERE);
        expect((await other.ask({ t: "sessionsAuth", relay: RELAY, challenge: "c" })).t).toBe("refused");
        expect((await other.ask({ t: "sessionsOpen", event: wrapFrom(session, me, "x", [["nswp-session", "start", "web", "~/x", "main"]]) })).t).toBe("refused");

        // ---- Off, on the account page: the next sign-in is refused.
        await page.locator("#sessions-relay-off").click();
        await page.locator("#sessions-relay-now", { hasText: "Off." }).waitFor({ timeout: 30_000 });
        expect((await laptop.ask({ t: "sessionsAuth", relay: RELAY, challenge: "challenge-2" })).t).toBe("refused");
        // Turned off, it still stands there, to be turned on again.
        await page.reload({ waitUntil: "domcontentloaded" });
        await page.locator("#sessions-relay").waitFor({ state: "visible", timeout: 60_000 });
        expect(await page.locator("#sessions-relay-now").textContent()).toContain("Off.");
        // The other places with headings of their own, for the pictures.
        if (shots)
          for (const [door, at] of [["files", "#files"], ["wallet", "#ecash"], ["purchases", "#library"]] as const) {
            await page.goto("about:blank");
            await page.goto(`${site.origin}/connect/#${door}`, { waitUntil: "domcontentloaded" });
            await page.locator(at).waitFor({ state: "visible", timeout: 60_000 });
            await picture(door);
          }

        expect(errors).toEqual([]);
        await context.close();
      } finally {
        await browser.close();
      }
    },
    300_000
  );
});
