/**
 * End-to-end passkey ceremony test (docs/passkey-login.md §PK6).
 *
 * The vitest suites verify the derivation contract and the option shapes, but
 * they cannot exercise the part that actually breaks in the wild: a REAL
 * browser running REAL WebAuthn create/get ceremonies, PRF extension results
 * crossing the browser boundary, and the widget's worker deriving an account
 * from them. This drives headless Chromium through Playwright with a CDP
 * virtual authenticator (`hasPrf: true`), against the built demo served
 * locally and pointed at an in-process mock relay -- so it is hermetic: no
 * public relays, no hardware, no platform passkey provider.
 *
 * Skipped automatically when the Playwright browser isn't installed
 * (`npx playwright install chromium`), so `npm test` stays green anywhere.
 */
import { createServer, type Server } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { WebSocketServer, WebSocket as NodeWebSocket } from "ws";
import { readFile } from "node:fs/promises";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
// Relative source import on purpose: test-support is deliberately NOT a
// package export (it must never ship), and vitest resolves the TS directly.
import { endingSaid } from "./endingSaid.js";
import { MockRelay } from "../../../core/src/test-support/mockRelay.js";
import { registerAccount } from "../../../core/src/account/create.js";
import { generatePassphrase } from "../../../core/src/account/passphrase.js";
import { generatePrivateKey, getPublicKeyHex } from "../../../core/src/crypto/secp256k1.js";
import { encodeNaddr, encodeNpub, encodeNsec } from "../../../core/src/nostr/nip19.js";
import { signNostrEvent, verifyNostrEvent, type NostrEvent } from "../../../core/src/nostr/event.js";
import { NostrSigner } from "../../../core/src/account/signer.js";
import { sealMessage } from "../embedded/messages.js";
import { PAIRING_PAUSED, PAUSED_WORDS } from "../embedded/pair.js";
import { startHeadsetPairing } from "../worker/pairing.js";
import { checkDeviceGrant, DEVICES_OUT_KIND, FROM_PHONE, readDevicesOut } from "../embedded/deviceGrant.js";
import { VR_CHOICES, VR_WITH_SET } from "../embedded/vrWay.js";
import { VR_REFUSED } from "../embedded/vrSigner.js";
import { startMockMint } from "../ecash/mockMint.js";
import { startMockUnlock } from "../pay/mockUnlock.js";
import { NostrSigner } from "@bitlogin/core/account";
import { startMockBlossom } from "../drive/mockBlossom.js";
import { RelayPool } from "../../../core/src/nostr/pool.js";
import { liveHeaders } from "./liveHeaders.js";
import { askedToPay } from "./askedToPay.js";

/**
 * "Back into VR" pressed on the headset page, which then closes: the close is what is checked. Playwright can report
 * the click itself as failed when the page closes before the click returns, so that failure is let pass only once
 * the page is closed. The page also goes back by itself 3 s after the sign-in (2026-12-16): one already closed is
 * what was asked.
 */
const pressBackIntoVr = async (p: { waitForEvent(e: "close", o: { timeout: number }): Promise<unknown>; isClosed(): boolean; locator(s: string): { click(o: { timeout: number }): Promise<void> } }, timeout = 60_000) => {
  if (p.isClosed()) return;
  const closed = p.waitForEvent("close", { timeout });
  await p.locator("#back-button").click({ timeout }).catch((error: unknown) => {
    if (!p.isClosed()) throw error;
  });
  // Closed by itself between the look and the wait: the wait's own error is let pass, as the click's is.
  await closed.catch((error: unknown) => {
    if (!p.isClosed()) throw error;
  });
};
const DIST = fileURLToPath(new URL("../../../demo/dist/", import.meta.url));
const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json"
};

let chromiumAvailable = true;
type PlaywrightModule = typeof import("playwright");
let playwright: PlaywrightModule | null = null;
try {
  playwright = (await import("playwright")) as PlaywrightModule;
  const path = playwright.chromium.executablePath();
  if (!path || !existsSync(path)) chromiumAvailable = false;
} catch {
  chromiumAvailable = false;
}

/**
 * Serves the built demo, with one substitution: the account page's widget is
 * pointed at the local mock relay (the real page uses BitLogin's public relay
 * list, which this test must never touch).
 */
/** A selling service a test is tried against, as `localService` reads it. Named on BitLogin's own pages only. */
let unlockNamed = "";
/**
 * The phone's /pair/ opens on the QR when signed in (QR first, 2026-12-16): the typed code is under "Other ways to sign
 * in", one press, then "Type the code your headset shows". Signed out, the code box is already in front.
 */
async function typedCodeBox(pair: import("playwright").Page): Promise<void> {
  await pair.locator("#step-code:visible, #other-ways summary:visible").first().waitFor({ timeout: 60_000 });
  if (!(await pair.locator("#step-code").isVisible())) {
    await pair.locator("#other-ways summary").click();
    await pair.locator("#qr-type").click();
  }
  await pair.locator("#step-code").waitFor({ state: "visible", timeout: 30_000 });
}

/** Way 2's switch, for one test: told to the phone's /pair/ page, whose worker takes it only at a local address. */
let deviceKeysOn = false;
/** VR way's switch, for one test: told to /pair/ and /headset/, whose workers take it only at a local address. */
let vrWayOn = false;
/** How often the signer's worker was served as one that can't keep a site's grant: a page asks for it by `?unkept=1`. */
let unkeptServed = 0;
/** Everything works but writing a site's grant (as in phoneSignIn.e2e's `unkept`). */
const REFUSE_GRANTS = `{ const P = "bitlogin:signer-grant:v1:"; const has = (a) => typeof a === "string" ? a.startsWith(P) : !!a && typeof a === "object" && Object.values(a).some((v) => typeof v === "string" && v.startsWith(P)); for (const name of ["put", "add"]) { const real = IDBObjectStore.prototype[name]; IDBObjectStore.prototype[name] = function (...args) { if (args.some(has)) throw new DOMException("The operation is insecure.", "SecurityError"); return real.apply(this, args); }; } }`;
function startServer(relayUrls: string[]): Promise<{ server: Server; origin: string }> {
  const relayList = relayUrls.join(",");
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      // A directory is served by its index page, as the real site serves /signer/ and /connect/.
      const relative = url.pathname.endsWith("/") ? `${url.pathname}index.html` : url.pathname;
      const filePath = join(DIST, normalize(relative).replace(/^(\.\.[/\\])+/u, ""));
      if (!existsSync(filePath)) {
        res.writeHead(404).end("not found");
        return;
      }
      let body: string | Buffer = await readFile(filePath);
      if (relative === "/demo.html") {
        body = body
          .toString("utf8")
          .replace(
            "<bitlogin-auth id=\"bitlogin-widget\">",
            `<bitlogin-auth id="bitlogin-widget" vault-relays="${relayList}" discovery-relays="${relayList}">`
          );
      }
      // The sign-in window asks relays for a profile, the list of sites publishes a take-back, and the embedded
      // signer reads it. Each is given the mock relays, as the account page is.
      if (relative === "/connect/index.html" || relative === "/connect/panel/index.html" || relative === "/sites/index.html" || relative === "/pair/index.html" || relative === "/headset/index.html" || relative === "/signer/index.html") {
        body = body.toString("utf8").replace('<html lang="en">', `<html lang="en" data-vault-relays="${relayList}" data-discovery-relays="${relayList}"${unlockNamed ? ` data-unlock-service="${unlockNamed}"` : ""}${deviceKeysOn && relative === "/pair/index.html" ? ' data-device-keys="on"' : ""}${vrWayOn && (relative === "/pair/index.html" || relative === "/headset/index.html") ? ' data-vr-way="on"' : ""}>`);
      }
      // Served by this server and counted, so a red can say whether the site's signer really ran it (2026-12-23).
      if (relative === "/vendor/bitlogin/cryptoWorker.js" && url.searchParams.get("unkept") === "1") {
        unkeptServed++;
        body = `${REFUSE_GRANTS}\n${body.toString("utf8")}`;
      }
      res.writeHead(200, {
        // The live site's headers, as vercel.json gives them (liveHeaders.ts): COOP on /headset/ went unseen here once.
        ...liveHeaders(url.pathname),
        "content-type": MIME[extname(filePath)] ?? "application/octet-stream",
        // No service worker interference in the harness.
        "cache-control": "no-store"
      });
      res.end(body);
    } catch (err) {
      res.writeHead(500).end(String(err));
    }
  });
  return new Promise((resolve) => {
    // localhost, NOT 127.0.0.1: WebAuthn treats a bare IP as an invalid RP id
    // ("SecurityError: This is an invalid domain"), while localhost is a
    // trusted secure context.
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      resolve({ server, origin: `http://localhost:${port}` });
    });
  });
}

/**
 * Drives the mandatory recovery ceremony that every passkey registration now
 * runs before a session exists: read the 12 words, answer the three-word quiz
 * from them, submit. Returns the phrase. For a generated identity that is
 * the whole ceremony (the phrase derives the key); an imported key gets one
 * more screen, driven by acknowledgeKeyBackup below.
 */
async function completeRecoveryCeremony(widget: {
  locator: (selector: string) => any;
}): Promise<string[]> {
  await widget.locator(".phrase-word").first().waitFor({ timeout: 60_000 });
  const cells: string[] = await widget.locator(".phrase-word").allTextContents();
  const words = cells.map((cell) => cell.replace(/^\s*\d+\.\s*/u, "").trim());
  await widget.locator('[data-action="goto-verify-phrase"]').click();
  const inputs = widget.locator('form[data-form="verify-phrase"] input');
  const count: number = await inputs.count();
  for (let i = 0; i < count; i++) {
    const name: string = await inputs.nth(i).getAttribute("name");
    await inputs.nth(i).fill(words[Number(name.replace("confirm-", ""))]!);
  }
  await widget.locator('form[data-form="verify-phrase"] button[type="submit"]').click();
  return words;
}

/**
 * Imported keys only: the key is shown, and Finish is refused until it is
 * acknowledged as saved. Returns the nsec that was on screen.
 */
async function acknowledgeKeyBackup(widget: { locator: (selector: string) => any }): Promise<string> {
  const saveKey = widget.locator('form[data-form="save-key"]');
  await saveKey.waitFor({ timeout: 60_000 });
  const shownKey: string = ((await widget.locator("#credential-box").textContent()) ?? "").trim();
  await saveKey.locator('button[type="submit"]').click();
  await widget.locator(".notice.error").waitFor({ timeout: 10_000 });
  expect(await widget.locator(".pubkey").count()).toBe(0);
  await widget.locator("#key-saved-check").check();
  await saveKey.locator('button[type="submit"]').click();
  return shownKey;
}

/**
 * The panel ignores a press in its first 0.9 s after it is shown (sign-in-window.md §SW19.8), as Allow does. After a
 * client shows it, a test waits for the panel to say it is ready and then a moment more, as a person would.
 */
async function shownLongEnough(page: { waitForFunction: (fn: () => unknown, arg?: unknown, o?: { timeout: number }) => Promise<unknown>; waitForTimeout: (ms: number) => Promise<void> }): Promise<void> {
  await page.waitForFunction(() => (window as any).said?.some((m: any) => m.t === "ready"), undefined, { timeout: 30_000 });
  await page.waitForTimeout(1000);
}

/** Password sign-up through the generated-password screen, up to the phrase. */
async function startPasswordSignUp(widget: { locator: (selector: string) => any }, loginName: string): Promise<void> {
  await widget.locator('form[data-form="create-name"] input[name="loginName"]').fill(loginName);
  await widget.locator('form[data-form="create-name"] button[type="submit"]').click();
  await widget.locator("#saved-check").check();
  await widget.locator('form[data-form="create-credential"] button[type="submit"]').click();
}

describe.skipIf(!chromiumAvailable)("passkey sign-in, real browser ceremony", () => {
  let relays: MockRelay[] = [];
  let server: Server;
  let origin: string;

  beforeAll(async () => {
    // Three relays: registration and login require a quorum, exactly as the
    // core account e2e suite models it.
    relays = await Promise.all([MockRelay.start(), MockRelay.start(), MockRelay.start()]);
    ({ server, origin } = await startServer(relays.map((r) => r.url)));
  }, 60_000);

  afterAll(async () => {
    server?.close();
    await Promise.all(relays.map((r) => r.close()));
  });

  it("keeps Servers open when a cached folder is refreshed just after the press", async () => {
    const browser = await playwright!.chromium.launch();
    try {
      const page = await browser.newPage();
      // Just the Files card from the real panel and its built module. No account or external server.
      const html = await readFile(join(DIST, "connect/index.html"), "utf8");
      // To its own end, at the depth it began: there are sections inside it.
      const card = html.match(/<section id="files"[\s\S]*?\n {2}<\/section>/u)![0];
      await page.route("**/*", (route) => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.abort();
        if (url.pathname === "/files-test.html") {
          const module = '<script type="module">import { openFiles } from "/assets/files-ui.js"; window.openFiles = openFiles;</script>';
          return route.fulfill({ contentType: "text/html", body: card + module });
        }
        return route.continue();
      });
      await page.goto(origin + "/files-test.html");
      await page.evaluate(() => {
        const { openFiles } = window as any;
        const data = { folders: [{ id: "root", name: "Files", at: 1, parent: "", files: [] }], settings: { autoPaySats: 0 } };
        let release!: () => void;
        const pending = new Promise((resolve) => { release = () => resolve(data); });
        const drive = {
          peek: async () => data,
          load: () => pending,
          servers: async () => ({ mine: ["https://blossom.bitblocks.network"], ranked: [] }),
          auth: async () => { throw new Error("No live requests"); }
        };
        // Files asks whose they are: a file still in hand is shown only to the account it was chosen in (26 Dec 2026).
        const worker = { drive, getPublicKey: async () => "a1".repeat(32) };
        const opened = openFiles({ worker, resize() {}, done() {} });
        (window as any).finishFolders = () => { release(); return opened; };
      });
      await page.locator("#files.files-checking #files-go-servers").click();
      expect(await page.locator('[data-files="servers"]').isVisible()).toBe(true);
      await page.evaluate(() => (window as any).finishFolders());
      expect(await page.locator('#files-mine li[data-server="https://blossom.bitblocks.network"]').isVisible()).toBe(true);
      expect(await page.locator('[data-files="browse"]').isVisible()).toBe(false);
    } finally {
      await browser.close();
    }
  }, 60_000);

  it(
    "shows a new account its recovery phrase even where the sign-up finishes before the page's first look for a kept session comes back (2026-11-30)",
    async () => {
      const browser = await playwright!.chromium.launch();
      try {
        const context = await browser.newContext();
        // The page's first look for a kept session is held back, as a worker slow to start holds it, until let go.
        await context.addInitScript(() => {
          const post = Worker.prototype.postMessage;
          const held: (() => void)[] = [];
          let letGo = false;
          Worker.prototype.postMessage = function (this: Worker, message: any, ...rest: any[]) {
            if (!letGo && message && message.action === "restoreSession") return void held.push(() => (post as any).call(this, message, ...rest));
            return (post as any).call(this, message, ...rest);
          } as any;
          (window as any).__letGo = () => {
            letGo = true;
            const n = held.length;
            for (const send of held.splice(0)) send();
            return n;
          };
        });
        const page = await context.newPage();
        await page.goto(`${origin}/demo.html`, { waitUntil: "domcontentloaded" });
        const widget = page.locator("bitlogin-auth");
        await widget.locator('[data-action="goto-create"]').click();
        await startPasswordSignUp(widget, `quick-${Date.now().toString(36)}`);
        // The account is made, and its phrase is on the screen. Only now does the first look come back, finding it.
        await widget.locator(".phrase-word").first().waitFor({ timeout: 60_000 });
        expect(await page.evaluate(() => (window as any).__letGo())).toBe(1);
        await page.waitForTimeout(2500);
        // Still the phrase, shown once and kept nowhere: not the dashboard over it.
        expect(await widget.locator(".phrase-word").count()).toBeGreaterThan(0);
        expect(await widget.locator(".pubkey").count()).toBe(0);
        await completeRecoveryCeremony(widget);
        await widget.locator(".pubkey").waitFor({ timeout: 120_000 });
      } finally {
        await browser.close();
      }
    },
    180_000
  );

  it(
    "creates a passkey, registers an account, and signs back in to the SAME identity",
    async () => {
      const browser = await playwright!.chromium.launch();
      try {
        const context = await browser.newContext();
        // Virtual authenticator with PRF: what a platform passkey provider
        // (Google Password Manager, iCloud Keychain, Bitwarden) would do.
        const cdp = await context.newCDPSession(await context.newPage());
        await cdp.send("WebAuthn.enable");
        const { authenticatorId } = (await cdp.send("WebAuthn.addVirtualAuthenticator", {
          options: {
            protocol: "ctap2",
            ctap2Version: "ctap2_1",
            transport: "internal",
            hasResidentKey: true,
            hasUserVerification: true,
            hasPrf: true,
            isUserVerified: true,
            automaticPresenceSimulation: true
          }
        })) as { authenticatorId: string };
        expect(authenticatorId).toBeTruthy();

        const page = context.pages()[0]!;
        const errors: string[] = [];
        page.on("pageerror", (err) => errors.push(String(err)));
        await page.goto(`${origin}/demo.html`, { waitUntil: "domcontentloaded" });

        const widget = page.locator("bitlogin-auth");
        // The disclosure state survives re-renders by design, so open it only
        // when the passkey row isn't already showing.
        const openOptions = async () => {
          await widget.locator('[data-action="toggle-more"]').waitFor({ timeout: 30_000 });
          if ((await widget.locator('[data-action="goto-passkey"]').count()) === 0) {
            await widget.locator('[data-action="toggle-more"]').click();
          }
          await widget.locator('[data-action="goto-passkey"]').waitFor({ timeout: 30_000 });
        };

        await openOptions();
        await widget.locator('[data-action="goto-passkey"]').click();
        // Create a passkey: the real navigator.credentials.create ceremony,
        // PRF evaluated by the virtual authenticator.
        await widget.locator('[data-action="passkey-register"]').click();

        // Setup screen appears once the ceremony produced a PRF result.
        await widget.locator('[data-action="passkey-new"]').waitFor({ timeout: 30_000 });
        await widget.locator('[data-action="passkey-new"]').click();

        // Recovery is MANDATORY for passkey accounts: registration lands on
        // the phrase screens, and NO session exists until they're completed.
        await widget.locator(".phrase-word").first().waitFor({ timeout: 60_000 });
        expect(await page.evaluate(() => window.bitlogin?.activeMethod())).toBeNull();
        const words = await completeRecoveryCeremony(widget);
        expect(words).toHaveLength(12);

        // Only now does the session exist and the dashboard appear.
        const pubkeyLine = widget.locator(".pubkey");
        await pubkeyLine.waitFor({ timeout: 60_000 });
        const firstNpub = (await pubkeyLine.textContent())?.trim() ?? "";
        expect(firstNpub).toMatch(/^npub1[023456789acdefghjklmnpqrstuvwxyz]{58}$/u);

        // Not a UI-only illusion: the capsules really landed on the relays,
        // so this is a genuine protocol-level account.
        const capsuleKinds = relays.flatMap((r) => r.storedEventKinds());
        expect(capsuleKinds.filter((kind) => kind === 30078).length).toBeGreaterThan(0);

        // No deferred "secure it later" card exists any more -- recovery was
        // completed before the session was granted.
        expect(await widget.locator('[data-action="goto-confirm-phrase"]').count()).toBe(0);

        // The passkey session is reported to the host, method-aware.
        const session = await page.evaluate(() => window.bitlogin?.activeSession());
        expect(session?.method).toBe("bitlogin");
        expect(session?.npub).toBe(firstNpub);

        // Backup health panel, against the same relays: healthy at first,
        // then every relay drops the account (the loss this panel exists
        // for), the panel says so, and one tap re-sends it from this device.
        const answer = widget.locator(".relays-answer");
        await widget.locator('[data-action="goto-health"]').click();
        await answer.waitFor({ timeout: 30_000 });
        // Three stand-ins: kept by every one, and still fewer than is safe.
        expect(await answer.innerText()).toMatch(/^Kept, but thinly\.\s+3 relays keep a copy\./u);
        expect(await widget.locator('[data-action="relays-send"]').count()).toBe(0);

        for (const relay of relays) relay.wipeAllData();
        await widget.locator('[data-action="health-recheck"]').click();
        await widget.locator('[data-action="relays-send"]').waitFor({ timeout: 30_000 });
        expect(await answer.innerText()).toContain("Your account needs sending again.");
        expect(await widget.locator('[data-action="relays-send"]').innerText()).toBe("Send your account to these 3");

        await widget.locator('[data-action="relays-send"]').click();
        await widget.getByText("Sent. All 3 keep it now.").waitFor({ timeout: 30_000 });
        expect(await answer.innerText()).toContain("Kept, but thinly.");
        expect(relays.every((r) => r.storedEventKinds().filter((kind) => kind === 30078).length >= 2)).toBe(true);
        await widget.locator('[data-action="goto-dashboard"]').click();
        await pubkeyLine.waitFor({ timeout: 30_000 });

        // A generated identity is covered by its phrase: no key-backup notice.
        expect(await widget.locator("[data-key-backup-notice]").count()).toBe(0);

        // Sign out, then sign IN with the same passkey: derivation must land
        // on the same account. One relay drops the account in between; the
        // sign-in itself must put it back, with nobody opening a health screen.
        relays[2]!.wipeAllData();
        await widget.locator('[data-action="logout"]').click();
        await openOptions();
        await widget.locator('[data-action="goto-passkey"]').click();
        await widget.locator('[data-action="passkey-auth"]').click();

        await pubkeyLine.waitFor({ timeout: 60_000 });
        const secondNpub = (await pubkeyLine.textContent())?.trim() ?? "";
        expect(secondNpub).toBe(firstNpub);
        await expect
          .poll(() => relays[2]!.storedEventKinds().filter((kind) => kind === 30078).length, { timeout: 30_000 })
          .toBeGreaterThanOrEqual(2);

        // A returning sign-in does not repeat the ceremony.
        expect(await widget.locator(".phrase-word").count()).toBe(0);

        await page.screenshot({
          path: fileURLToPath(new URL("../../../../.e2e-passkey-dashboard.png", import.meta.url))
        });
        expect(errors).toEqual([]);
      } finally {
        await browser.close();
      }
    },
    180_000
  );

  it(
    "hands a real session to a second worker, which can then sign and do nothing else (sign-in-window.md §SW4)",
    async () => {
      const browser = await playwright!.chromium.launch();
      try {
        const context = await browser.newContext();
        const cdp = await context.newCDPSession(await context.newPage());
        await cdp.send("WebAuthn.enable");
        await cdp.send("WebAuthn.addVirtualAuthenticator", {
          options: { protocol: "ctap2", ctap2Version: "ctap2_1", transport: "internal", hasResidentKey: true, hasUserVerification: true, hasPrf: true, isUserVerified: true, automaticPresenceSimulation: true }
        });
        const page = context.pages()[0]!;
        const errors: string[] = [];
        page.on("pageerror", (err) => errors.push(String(err)));
        await page.goto(`${origin}/demo.html`, { waitUntil: "domcontentloaded" });
        const widget = page.locator("bitlogin-auth");
        // A throwaway account, made the ordinary way, against the mock relays.
        await widget.locator('[data-action="toggle-more"]').waitFor({ timeout: 30_000 });
        if ((await widget.locator('[data-action="goto-passkey"]').count()) === 0) await widget.locator('[data-action="toggle-more"]').click();
        await widget.locator('[data-action="goto-passkey"]').click();
        await widget.locator('[data-action="passkey-register"]').click();
        await widget.locator('[data-action="passkey-new"]').waitFor({ timeout: 30_000 });
        await widget.locator('[data-action="passkey-new"]').click();
        await completeRecoveryCeremony(widget);
        await widget.locator(".pubkey").waitFor({ timeout: 60_000 });
        const session = await page.evaluate(() => window.bitlogin?.activeSession());
        expect(session?.publicKey).toMatch(/^[0-9a-f]{64}$/u);

        // Two headless signers on this origin stand for the two sides: the
        // sign-in window (it restores the real session) and the embedded
        // signer (it starts with nothing). Each has a crypto worker of its own.
        // Given to the page as text: a test runner rewrites a dynamic import in a function it serializes.
        const result = (await page.evaluate(`(async () => {
          const url = "/vendor/bitlogin/bitlogin-headless.js";
          const mod = await import(url);
          const sender = await mod.createHeadlessSigner();
          const receiver = await mod.createHeadlessSigner();
          const restored = await sender.restore();
          const before = { receiverUnlocked: await receiver.isUnlocked(), senderSignerOnly: await sender.isSignerOnly() };
          const refuses = async (work) => {
            try {
              await work();
              return "ALLOWED";
            } catch (err) {
              return String(err.message).slice(0, 60);
            }
          };
          const acceptWithoutBegin = await refuses(() => receiver.acceptHandoff({ senderPublicKey: "ab".repeat(32), payload: "x" }));
          const recipient = await receiver.beginHandoff();
          const sealed = await sender.exportHandoff(recipient);
          const accepted = await receiver.acceptHandoff(sealed);
          const signed = await receiver.signEvent({ kind: 1, content: "signed after a hand-off", tags: [], created_at: 1_794_000_000 });
          const out = {
            restored: restored?.pubkey ?? null,
            before,
            acceptWithoutBegin,
            sealedLooksLikeAKey: /^[0-9a-f]{64}$/.test(sealed.payload),
            accepted: accepted.pubkey,
            signerOnly: await receiver.isSignerOnly(),
            signed: { pubkey: signed.pubkey, kind: signed.kind, sig: typeof signed.sig === "string" && signed.sig.length === 128 },
            // What a session that can only sign is refused.
            decrypt: await refuses(() => receiver.nip44Decrypt("ab".repeat(32), "x")),
            encrypt: await refuses(() => receiver.nip44Encrypt("ab".repeat(32), "x")),
            handOnAgain: await refuses(async () => receiver.exportHandoff(await sender.beginHandoff())),
            // A hand-off is used once: the same sealed key opens nothing a second time.
            again: await refuses(() => receiver.acceptHandoff(sealed)),
            // The sending side is untouched: still a full session, still able to hand over.
            senderStillFull: !(await sender.isSignerOnly()) && (await sender.isUnlocked())
          };
          // And nothing was written: a third signer restoring from this origin's cache gets the ORIGINAL
          // full session (the one sign-in cached), never a second, signer-only one.
          const third = await mod.createHeadlessSigner();
          const thirdRestored = await third.restore();
          out.cacheUnchanged = thirdRestored?.pubkey === restored?.pubkey && !(await third.isSignerOnly());
          sender.destroy();
          receiver.destroy();
          third.destroy();
          return out;
        })()`)) as Record<string, any>;
        expect(result.restored).toBe(session!.publicKey);
        expect(result.before).toEqual({ receiverUnlocked: false, senderSignerOnly: false });
        expect(result.acceptWithoutBegin).toContain("No hand-off was begun");
        expect(result.sealedLooksLikeAKey).toBe(false);
        expect(result.accepted).toBe(session!.publicKey);
        expect(result.signerOnly).toBe(true);
        expect(result.signed).toEqual({ pubkey: session!.publicKey, kind: 1, sig: true });
        expect(result.decrypt).toContain("can only sign");
        expect(result.encrypt).toContain("can only sign");
        expect(result.handOnAgain).toContain("can only sign");
        expect(result.again).toContain("No hand-off was begun");
        expect(result.senderStillFull).toBe(true);
        expect(result.cacheUnchanged).toBe(true);
        expect(errors).toEqual([]);
      } finally {
        await browser.close();
      }
    },
    180_000
  );

  it(
    "a site on another origin gets a signer through the sign-in window, and never the key (sign-in-window.md)",
    async () => {
      // A site that asks: its own origin, a hidden frame of BitLogin's signer, and everything it hears kept.
      const asking = createServer((_req, res) => {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
        res.end(`<!doctype html><meta charset="utf-8"><title>a site that asks</title><button id="open">Sign in with BitLogin</button>
<iframe id="signer" src="${origin}/signer/index.html" style="width:1px;height:1px;border:0;position:absolute;left:-9px"></iframe>
<script type="module">
  const SIGNIN = "${origin}";
  const frame = document.getElementById("signer");
  window.heard = [];
  addEventListener("message", (e) => window.heard.push({ origin: e.origin, data: e.data }));
  document.getElementById("open").onclick = () => { window.popup = window.open(SIGNIN + "/connect/index.html", "bitlogin-connect", "popup,width=460,height=660"); };
  window.ask = (message, wait = 2500) => new Promise((done) => {
    const id = "q" + Math.random().toString(36).slice(2, 8);
    const on = (e) => { if (e.source === frame.contentWindow && e.origin === SIGNIN && e.data && e.data.id === id) { removeEventListener("message", on); done(e.data); } };
    addEventListener("message", on);
    frame.contentWindow.postMessage({ nswp: "nswp-signer", v: 1, id, ...message }, SIGNIN);
    setTimeout(() => done({ t: "no answer" }), wait);
  });
  window.tryToRead = () => {
    const out = {};
    try { out.frame = frame.contentWindow.document.body ? "READ" : "?"; } catch (err) { out.frame = "refused: " + err.name; }
    try { out.popup = window.popup.document.body ? "READ" : "?"; } catch (err) { out.popup = "refused: " + err.name; }
    return out;
  };
</script>`);
      });
      await new Promise<void>((resolve) => asking.listen(0, "127.0.0.1", () => resolve()));
      const askingAddress = asking.address();
      // 127.0.0.1 where the sign-in address is localhost: two different sites, as a browser counts them.
      const site = `http://127.0.0.1:${typeof askingAddress === "object" && askingAddress ? askingAddress.port : 0}`;
      const browser = await playwright!.chromium.launch();
      try {
        const context = await browser.newContext();
        // The write of the count takes its time here (2026-12-22), as on a busy machine: a page loaded again finds it.
        await context.addInitScript(() => {
          const post = Worker.prototype.postMessage;
          Worker.prototype.postMessage = function (this: Worker, message: any, ...rest: any[]) {
            if (message?.action === "signerCount" || message?.action === "signerTouch") setTimeout(() => post.call(this, message, ...(rest as [])), 400);
            else post.call(this, message, ...(rest as []));
          };
        });
        const cdp = await context.newCDPSession(await context.newPage());
        await cdp.send("WebAuthn.enable");
        await cdp.send("WebAuthn.addVirtualAuthenticator", {
          options: { protocol: "ctap2", ctap2Version: "ctap2_1", transport: "internal", hasResidentKey: true, hasUserVerification: true, hasPrf: true, isUserVerified: true, automaticPresenceSimulation: true }
        });
        // A throwaway account at the sign-in address, made the ordinary way, against the mock relays.
        const account = context.pages()[0]!;
        await account.goto(`${origin}/demo.html`, { waitUntil: "domcontentloaded" });
        const widget = account.locator("bitlogin-auth");
        await widget.locator('[data-action="toggle-more"]').waitFor({ timeout: 30_000 });
        if ((await widget.locator('[data-action="goto-passkey"]').count()) === 0) await widget.locator('[data-action="toggle-more"]').click();
        await widget.locator('[data-action="goto-passkey"]').click();
        await widget.locator('[data-action="passkey-register"]').click();
        await widget.locator('[data-action="passkey-new"]').waitFor({ timeout: 30_000 });
        await widget.locator('[data-action="passkey-new"]').click();
        await completeRecoveryCeremony(widget);
        await widget.locator(".pubkey").waitFor({ timeout: 60_000 });
        const session = await account.evaluate(() => window.bitlogin?.activeSession());
        const me = session!.publicKey;

        // Their own profile, signed by them and on the relays: where the sign-in window finds who they are. It is
        // newer than the one sign-up published. With an older one beside it, and one signed by somebody else,
        // neither of which may be believed.
        const profileOf = (content: Record<string, string>, created_at: number) =>
          account.evaluate((e) => (window as any).nostr.signEvent(e), { kind: 0, created_at, tags: [], content: JSON.stringify(content) });
        const nowSec = Math.floor(Date.now() / 1000);
        const stranger = generatePrivateKey();
        const profiles = [
          await profileOf({ name: "Old Name", picture: "https://pictures.example/old.png" }, nowSec - 500),
          await profileOf({ name: "Ada\u202e Lovelace  ", picture: "https://pictures.example/ada.png", banner: "https://pictures.example/ada-wide.png", about: "Line one\nline two" }, nowSec + 2),
          { ...(await profileOf({ name: "Forged" }, nowSec + 9)), pubkey: getPublicKeyHex(stranger) }
        ];
        for (const relay of relays) {
          await new Promise<void>((resolve, reject) => {
            const socket = new WebSocket(relay.url);
            socket.onerror = () => reject(new Error("mock relay refused a connection"));
            socket.onopen = () => {
              for (const event of profiles) socket.send(JSON.stringify(["EVENT", event]));
              setTimeout(() => {
                socket.close();
                resolve();
              }, 300);
            };
          });
        }

        // The widget's signed-in view says who is signed in: a picture or a letter, the name from their own signed
        // profile, and the whole key. Loaded again, it shows the profile that is now the newest.
        expect(await widget.locator(".who .pubkey").textContent()).toBe(encodeNpub(me));
        expect(await widget.locator(".who-pic").count()).toBe(1);
        await account.reload({ waitUntil: "domcontentloaded" });
        await widget.locator(".who-name", { hasText: "Ada Lovelace" }).waitFor({ timeout: 30_000 });
        expect(await widget.locator(".who-about").textContent()).toBe("Line one line two");
        // The picture's address can't be fetched here, so the letter stands in for it.
        await widget.locator(".who-pic", { hasText: "A" }).waitFor({ timeout: 30_000 });

        // The asking site, in another tab.
        const page = await context.newPage();
        const errors: string[] = [];
        page.on("pageerror", (err) => errors.push(String(err)));
        await page.goto(`${site}/`);
        await page.waitForFunction(() => (window as any).heard.some((m: any) => m.data?.t === "ready"), null, { timeout: 30_000 });
        const ask = (message: Record<string, unknown>) => page.evaluate((m) => (window as any).ask(m), message) as Promise<Record<string, any>>;

        // Locked: it says so, and signs nothing. A refusal carries nothing but its id.
        expect(await ask({ t: "state" })).toMatchObject({ t: "state", unlocked: false });
        const locked = await ask({ t: "sign", event: { kind: 1, content: "before", tags: [] } });
        expect(locked.t).toBe("refused");
        expect(Object.keys(locked).sort()).toEqual(["id", "nswp", "t", "v"]);
        const sessionKey = getPublicKeyHex(generatePrivateKey());
        expect((await ask({ t: "pass", session: sessionKey })).t).toBe("refused");

        // A press that lands the moment the question is shown, as a key the visitor meant for the site would. It is
        // made by the page itself, as soon as the question appears, so it lands at once however slow this machine is.
        await context.addInitScript(() => {
          if (!location.pathname.startsWith("/connect/")) return;
          const watch = new MutationObserver(() => {
            const ask = document.getElementById("ask");
            if (!ask || ask.hidden) return;
            watch.disconnect();
            (document.getElementById("allow") as HTMLButtonElement).click();
            (window as unknown as { pressedAtOnce: boolean }).pressedAtOnce = true;
          });
          document.addEventListener("DOMContentLoaded", () => watch.observe(document.body, { attributes: true, subtree: true, attributeFilter: ["hidden"] }));
        });
        // The window: BitLogin's own page, naming the site as the browser reports it.
        const [popup] = await Promise.all([context.waitForEvent("page"), page.click("#open")]);
        await popup.locator("#allow").waitFor({ state: "visible", timeout: 30_000 });
        expect(new URL(popup.url()).origin).toBe(origin);
        expect(await popup.locator("#site").textContent()).toBe(site);
        // The window says the site can tell others who they are.
        expect(await popup.locator("#ask").textContent()).toContain("who you are");
        // The address can be read, in a light-themed browser and a dark one. It once could not: dark text on a
        // dark bar, in the light theme, on the one line the user is told to check.
        for (const colorScheme of ["light", "dark"] as const) {
          await popup.emulateMedia({ colorScheme });
          const contrast = await popup.locator("#site").evaluate((el) => {
            const luminance = (css: string): number => {
              const [r, g, b] = (css.match(/[\d.]+/gu) ?? []).slice(0, 3).map((v) => {
                const c = Number(v) / 255;
                return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
              });
              return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
            };
            const style = getComputedStyle(el);
            const [hi, lo] = [luminance(style.color), luminance(style.backgroundColor)].sort((a, b) => b - a);
            return (hi! + 0.05) / (lo! + 0.05);
          });
          expect(contrast, colorScheme).toBeGreaterThan(7);
        }
        expect(await page.evaluate(() => (window as any).tryToRead())).toEqual({ frame: "refused: SecurityError", popup: "refused: SecurityError" });
        // The press that landed at once, as the question appeared, was meant for the site, and was ignored.
        expect(await popup.evaluate(() => (window as unknown as { pressedAtOnce?: boolean }).pressedAtOnce)).toBe(true);
        expect(await ask({ t: "state" })).toMatchObject({ unlocked: false });
        // Who they are signing in as, before anything can be pressed: the name from their own signed profile, the
        // whole key, the line about them, and a picture (here one that can't be fetched, so a letter stands in).
        await popup.locator("#who", { hasText: "Ada Lovelace" }).waitFor({ timeout: 30_000 });
        expect(await popup.locator("#who-key").textContent()).toBe(encodeNpub(me));
        expect(await popup.locator("#who-about").textContent()).toBe("Line one line two");
        expect(await popup.locator("#who-pic").textContent()).toBe("A");
        // The site, the account and the buttons are all on screen at the size the window opens at, with nothing
        // to scroll. The summary precedes the controls and the duration is below them.
        await popup.setViewportSize({ width: 460, height: 660 });
        for (const id of ["#site", "#who", "#switch", "#allow", "#deny"]) {
          const box = (await popup.locator(id).boundingBox())!;
          expect(box.y, id).toBeGreaterThanOrEqual(0);
          expect(box.y + box.height, id).toBeLessThanOrEqual(660);
        }
        expect((await popup.locator("#allow").boundingBox())!.y).toBeLessThan((await popup.locator("#lasts").boundingBox())!.y);
        // Remembered unless they untick it, and the window says for how long: until they take it back, with no
        // end of its own (2026-12-04), whether BitLogin knows the address or not. Unticked, it is for this visit.
        expect(await popup.locator("#remember-row").isVisible()).toBe(true);
        expect(await popup.locator("#remember").isChecked()).toBe(true);
        expect(await popup.locator("#remember-row").textContent()).not.toContain("days");
        expect(await popup.locator("#lasts").textContent()).toContain("take it back on Sites you allowed");
        await popup.locator("#remember").uncheck();
        expect(await popup.locator("#lasts").textContent()).toContain("for this visit");
        expect(await popup.locator("#lasts").textContent()).toContain("A new tab asks again too.");
        await popup.waitForTimeout(800);
        await popup.locator("#allow").click();
        await page.waitForFunction(() => (window as any).heard.some((m: any) => m.data?.t === "state" && m.data.unlocked), null, { timeout: 30_000 });
        const visit = await ask({ t: "state" });
        expect(visit).toMatchObject({ t: "state", unlocked: true, pubkey: me, remembered: false });
        expect(visit.until - Date.now() / 1000).toBeLessThanOrEqual(12 * 3600);
        expect((await ask({ t: "sign", event: { kind: 1, content: "on a visit", tags: [] } })).t).toBe("signed");
        // The page is loaded again: the visit is over, nothing was kept, and nothing is signed.
        await page.reload();
        await page.waitForFunction(() => typeof (window as any).ask === "function");
        expect(await ask({ t: "state" })).toMatchObject({ t: "state", unlocked: false });
        expect((await ask({ t: "sign", event: { kind: 1, content: "after the visit", tags: [] } })).t).toBe("refused");

        // The tick left on, in a browser that gives the site's frame nothing to keep it in: the window says it is for this
        // visit, and /sites/ is told the same, whatever was ticked.
        const unkept = await context.newPage();
        await unkept.addInitScript(() => {
          if (!location.pathname.startsWith("/signer/")) return;
          const Real = window.Worker;
          (window as any).Worker = function (url: URL | string, options?: WorkerOptions) {
            const marked = new URL(String(url), location.href);
            marked.searchParams.set("unkept", "1");
            return new Real(marked, options);
          } as never;
        });
        const servedBefore = unkeptServed;
        await unkept.goto(`${site}/`);
        await unkept.waitForFunction(() => (window as any).heard.some((m: any) => m.data?.t === "ready"), null, { timeout: 30_000 });
        const [unkeptWindow] = await Promise.all([context.waitForEvent("page"), unkept.click("#open")]);
        await unkeptWindow.locator("#allow").waitFor({ state: "visible", timeout: 30_000 });
        expect(await unkeptWindow.locator("#remember").isChecked()).toBe(true);
        expect(unkeptServed, "the site's signer runs the worker that can't keep a grant").toBeGreaterThan(servedBefore);
        const unkeptSaid = await endingSaid(unkeptWindow);
        await unkeptWindow.waitForTimeout(1000);
        await unkeptWindow.locator("#allow").click();
        await expect.poll(() => unkeptSaid[0], { timeout: 30_000 }).toMatchObject({ tick: true, said: expect.stringMatching(/^Signed in/u), small: "This browser won't keep it. You'll be asked again next time." });
        // Read from a page of its own: the window closes itself.
        if (!unkeptWindow.isClosed()) await unkeptWindow.waitForEvent("close", { timeout: 15_000 });
        const noted = await context.newPage();
        await noted.goto(`${origin}/sites/`);
        expect(await noted.evaluate(([key, at]) => JSON.parse(localStorage.getItem(key!)!).find((e: any) => e.site === at)?.remembered, ["bitlogin:allowed-sites:v1", site])).toBe(false);
        expect(await unkept.evaluate(() => (window as any).ask({ t: "state" }))).toMatchObject({ unlocked: true, pubkey: me, remembered: false });
        await noted.close();
        await unkept.close();

        // Asked again, and this time the tick is left on. The first window closes itself a moment after Allow.
        if (!popup.isClosed()) await popup.waitForEvent("close", { timeout: 10_000 }).catch(() => popup.close());
        const [popupAgain] = await Promise.all([context.waitForEvent("page"), page.click("#open")]);
        await popupAgain.locator("#allow").waitFor({ state: "visible", timeout: 30_000 });
        expect(await popupAgain.locator("#remember").isChecked()).toBe(true);
        expect(await popupAgain.locator("#lasts").textContent()).toContain("take it back on Sites you allowed");
        await popupAgain.waitForTimeout(1000);
        await popupAgain.locator("#allow").click();
        await page.waitForFunction(() => (window as any).heard.some((m: any) => m.data?.t === "state" && m.data.unlocked), null, { timeout: 30_000 });

        // Unlocked, as the account that is signed in at the sign-in address.
        const state = await ask({ t: "state" });
        expect(state).toMatchObject({ t: "state", unlocked: true, pubkey: me, remembered: true });
        // Who they are: from the newest profile their own key signed, tidied. Not the older one, not the forged one.
        // And the banner, with the look (2026-12-04): told in state, not only on a pass.
        expect({ name: state.name, picture: state.picture, about: state.about, banner: state.banner }).toEqual({
          name: "Ada Lovelace",
          picture: "https://pictures.example/ada.png",
          about: "Line one line two",
          banner: "https://pictures.example/ada-wide.png"
        });

        // A room pass (§SW16): the site names a session key, and the signer makes everything else.
        const passed = await ask({ t: "pass", session: sessionKey, origin: "https://elsewhere.example", name: "Somebody Else", ttl: 999_999 });
        expect(passed.t).toBe("signed");
        const pass = passed.event;
        expect(verifyNostrEvent(pass)).toBe(true);
        expect(pass).toMatchObject({ kind: 27300, pubkey: me, content: "" });
        expect(pass.tags.slice(0, 2)).toEqual([["nswp:session", sessionKey], ["nswp:origin", site]]);
        expect(pass.tags[2][0]).toBe("expiration");
        expect(Number(pass.tags[2][1]) - pass.created_at).toBe(4 * 3600);
        expect(Math.abs(pass.created_at - Date.now() / 1000)).toBeLessThan(120);
        expect(pass.tags.slice(3)).toEqual([["name", "Ada Lovelace"], ["picture", "https://pictures.example/ada.png"], ["banner", "https://pictures.example/ada-wide.png"], ["about", "Line one line two"]]);
        // Not for the identity key itself, not for something that is no key, and never through "sign".
        expect((await ask({ t: "pass", session: me })).t).toBe("refused");
        expect((await ask({ t: "pass", session: "not a key" })).t).toBe("no answer");
        const signed = await ask({ t: "sign", event: { kind: 1, content: "from a site that asks", tags: [["t", "x"], ["nswp:world", "https://elsewhere.example"]], created_at: 1 } });
        expect(signed.t).toBe("signed");
        expect(signed.event).toMatchObject({ kind: 1, content: "from a site that asks", pubkey: me, tags: [["t", "x"], ["nswp:world", site]] });
        expect(Math.abs(signed.event.created_at - Date.now() / 1000)).toBeLessThan(120);
        // What a site may not have signed: a profile, a follow list, a message, a web proof, a pass, an account's own data.
        for (const kind of [0, 3, 4, 27235, 27300, 30078]) expect((await ask({ t: "sign", event: { kind, content: "{}", tags: [] } })).t, String(kind)).toBe("refused");
        // The site never heard the key, in any message.
        const heard = JSON.stringify(await page.evaluate(() => (window as any).heard));
        expect(heard).not.toMatch(/nsec1|"payload"|senderPublicKey/u);

        // The site's page is loaded again: it is still allowed, with no window and nothing asked of anyone.
        const pagesBefore = context.pages().length;
        await page.reload();
        await page.waitForFunction(() => typeof (window as any).ask === "function");
        const afterReload = await ask({ t: "state" });
        expect(afterReload).toMatchObject({ t: "state", unlocked: true, pubkey: me, remembered: true });
        // No end of its own, for an address BitLogin does not know too (2026-12-04): 9999-12-31.
        expect(afterReload.until).toBe(253402300799);
        // No window was opened. (Not "the same number": the sign-in window may only now be closing.)
        expect(context.pages().length).toBeLessThanOrEqual(pagesBefore);
        const again = await ask({ t: "sign", event: { kind: 1, content: "after a reload", tags: [] } });
        expect(again.event).toMatchObject({ kind: 1, content: "after a reload", pubkey: me, tags: [["nswp:world", site]] });
        expect(afterReload).toMatchObject({ name: "Ada Lovelace", picture: "https://pictures.example/ada.png", about: "Line one line two" });
        // Loading the page again is not a way round the count: three notes a minute, and that was the second.
        // The pass did not use one up: passes are counted apart.
        let more = 0;
        for (let i = 0; i < 4; i++) if ((await ask({ t: "sign", event: { kind: 7, content: "+", tags: [] } })).t === "signed") more++;
        expect(more).toBe(1);
        // Ten passes a minute, and the first was made before the page was loaded again.
        for (let i = 2; i <= 10; i++) expect((await ask({ t: "pass", session: sessionKey })).t, String(i)).toBe("signed");
        expect((await ask({ t: "pass", session: sessionKey })).t).toBe("refused");
        await page.reload();
        await page.waitForFunction(() => typeof (window as any).ask === "function");
        expect((await ask({ t: "sign", event: { kind: 7, content: "+", tags: [] } })).t).toBe("refused");
        expect((await ask({ t: "pass", session: sessionKey })).t).toBe("refused");
        // What is kept is not the key in the clear, and the site still can't read any of it.
        expect(await page.evaluate(() => (window as any).tryToRead().frame)).toBe("refused: SecurityError");

        // The sign-in address's own list (§SW18) has the site once, as it was last allowed: remembered.
        const listing = await context.newPage();
        await listing.goto(`${origin}/sites/index.html`);
        const row = listing.locator("#sites li[data-site]");
        await row.first().waitFor({ timeout: 30_000 });
        expect(await row.count()).toBe(1);
        // And says who is signed in here, by name and by the whole key.
        await listing.locator("#me-name", { hasText: "Ada Lovelace" }).waitFor({ timeout: 30_000 });
        expect(await listing.locator("#me-key").textContent()).toBe(encodeNpub(me));
        expect(await row.getAttribute("data-site")).toBe(site);
        expect(await row.locator(".connect-site").textContent()).toBe(site);
        expect(await row.textContent()).toContain("Allowed on this device until you take it back here, or sign out there.");
        // No end of its own, so no date it ends by (2026-12-04).
        expect(await row.textContent()).not.toContain("Ends ");
        // Its link to the site gives the site no way back to this page.
        expect(await row.locator("a").getAttribute("rel")).toBe("noopener noreferrer");
        // Taken back (docs/take-back.md): a record goes to the relays, sealed, and the line leaves the list.
        expect(await row.locator("button").textContent()).toBe("Take it back");
        await row.locator("button").click();
        await listing.locator("#said", { hasText: "Taken back" }).waitFor({ timeout: 30_000 });
        expect(await listing.locator("#sites li").count()).toBe(0);
        expect(await listing.locator("#empty").isVisible()).toBe(true);
        expect(relays.every((relay) => relay.storedEventKinds().filter((kind) => kind === 30078).length >= 3)).toBe(true);
        // Locked by the check, not merely not yet restored. The signer says `state` unasked (no id) only when there is
        // something to tell: unlocked once a kept grant is taken up, and locked when a check ends it. The check may end
        // it before the first is said, so what is waited for is the unasked "locked", whatever came before it.
        const lockedSoon = () =>
          page.waitForFunction(
            () => (window as any).heard.some((m: any) => m.data?.t === "state" && m.data.id === undefined && m.data.unlocked === false),
            null,
            { timeout: 30_000, polling: 250 }
          );
        // The last check's round is shared only by loads within ten seconds of its start (takeBack.ts): wait, by its
        // own time as the signer kept it, until a load would ask afresh. Read from the signer frame's own storage.
        // (A loop, not waitForFunction: that takes an async predicate's promise as a truthy answer at once.)
        const roundOver = async (on = page) => {
          // Read in BitLogin's own storage: the signer frame in a site's page, or a page of BitLogin's own.
          const signerFrame = on.frames().find((f) => f.url().startsWith(`${origin}/`))!;
          for (let waited = 0; ; waited += 500) {
            const age = await signerFrame.evaluate(async (key) => {
              const db = await new Promise<IDBDatabase>((ok, no) => {
                const r = indexedDB.open("bitlogin");
                r.onsuccess = () => ok(r.result);
                r.onerror = () => no(r.error);
              });
              const raw = await new Promise<unknown>((ok) => {
                const got = db.transaction("kv").objectStore("kv").get(key);
                got.onsuccess = () => ok(got.result);
                got.onerror = () => ok(undefined);
              });
              db.close();
              return typeof raw === "string" ? Date.now() / 1000 - (JSON.parse(raw) as { at: number }).at : Infinity;
            }, `bitlogin:take-back-round:v1:${me}`);
            if (age > 10) return;
            if (waited > 30_000) throw new Error(`The last take-back round is still ${age.toFixed(1)} s old`);
            await page.waitForTimeout(500);
          }
        };
        // The site's page is open and visible: it learns within seconds (2026-12-04, the owner: "Yes to all"). Its
        // signer listens on the account's own write relays, hears the record, asks afresh and locks, with no reload.
        await lockedSoon();
        expect((await ask({ t: "sign", event: { kind: 1, content: "after it was taken back here", tags: [] } })).t).toBe("refused");
        await listing.close();

        // Lock: nothing more is signed, and the site is forgotten, across a reload too.
        expect(await ask({ t: "lock" })).toMatchObject({ t: "state", unlocked: false });
        await page.reload();
        await page.waitForFunction(() => typeof (window as any).ask === "function");
        expect(await ask({ t: "state" })).toMatchObject({ t: "state", unlocked: false });
        expect((await ask({ t: "sign", event: { kind: 1, content: "after", tags: [] } })).t).toBe("refused");
        // The sign-in address itself is still signed in, with a full session: handing over took nothing from it.
        expect(await account.evaluate(() => window.bitlogin?.activeSession()?.publicKey)).toBe(me);
        expect(errors).toEqual([]);

        // A site allowed, then taken back while its page isn't open anywhere: the next time its page is loaded,
        // the signer asks, finds the record, and is locked. Nobody signed out at the site.
        const allowAgain = async () => {
          const [again] = await Promise.all([context.waitForEvent("page"), page.click("#open")]);
          await again.locator("#allow").waitFor({ state: "visible", timeout: 30_000 });
          await again.waitForTimeout(1000);
          await again.locator("#allow").click();
          await page.waitForFunction(() => (window as any).heard.some((m: any) => m.data?.t === "state" && m.data.unlocked), null, { timeout: 30_000 });
          if (!again.isClosed()) await again.waitForEvent("close", { timeout: 10_000 }).catch(() => again.close());
        };
        await allowAgain();
        expect(await ask({ t: "state" })).toMatchObject({ unlocked: true, remembered: true });
        const siteUrl = page.url();
        await page.goto("about:blank");
        const takingBack = await context.newPage();
        await takingBack.goto(`${origin}/sites/index.html`);
        await takingBack.locator("#sites li[data-site] button").click();
        await takingBack.locator("#said", { hasText: "Taken back" }).waitFor({ timeout: 30_000 });
        // Past the ten seconds a round is shared for (takeBack.ts), so the load asks afresh.
        await roundOver(takingBack);
        await page.goto(siteUrl);
        await page.waitForFunction(() => typeof (window as any).ask === "function");
        await lockedSoon();
        expect((await ask({ t: "sign", event: { kind: 1, content: "after it was taken back", tags: [] } })).t).toBe("refused");
        // And it stays gone: the grant was removed, not paused.
        await page.reload();
        await page.waitForFunction(() => typeof (window as any).ask === "function");
        expect(await ask({ t: "state" })).toMatchObject({ unlocked: false });
        // The site never learns why, and nothing of the record reaches it.
        expect(JSON.stringify(await page.evaluate(() => (window as any).heard))).not.toMatch(/taken-back|all_before/u);

        // Allowed again afterwards, it is allowed: the record ends what came before it, and nothing after.
        await allowAgain();
        await page.reload();
        await page.waitForFunction(() => typeof (window as any).ask === "function");
        await page.waitForTimeout(2000);
        expect(await ask({ t: "state" })).toMatchObject({ unlocked: true, remembered: true });

        // "Sign out of every site" ends it too, though this browser's signer for it checked a moment ago: so
        // here it shows only at the sign-in address, where the list is emptied and the record is published.
        await takingBack.reload();
        await takingBack.locator("#sites li[data-site]").first().waitFor({ timeout: 30_000 });
        await takingBack.locator("#all").click();
        await takingBack.locator("#said", { hasText: "Every site is taken back" }).waitFor({ timeout: 30_000 });
        expect(await takingBack.locator("#sites li").count()).toBe(0);
        await takingBack.close();
        expect(await ask({ t: "lock" })).toMatchObject({ unlocked: false });
        await page.reload();
        await page.waitForFunction(() => typeof (window as any).ask === "function");

        // With the lock on (§SW12), the window asks for it before anything is handed over, and nothing is kept
        // for the site whatever is ticked: a key at rest in a site's storage is one the lock would not cover.
        await account.bringToFront();
        await widget.locator('[data-action="goto-lock-settings"]').click();
        await widget.locator('form[data-form="lock-enable"] input[name="newLockPin"]').fill("246810");
        await widget.locator('form[data-form="lock-enable"] input[name="newLockPinAgain"]').fill("246810");
        await widget.locator('form[data-form="lock-enable"] button[type="submit"]').click();
        await widget.locator('[data-action="lock-off"]').waitFor({ timeout: 60_000 });
        // Turned on, the lock is open in this browser for now (the lock-keeper, docs/storage-access.md SA-D5): Lock
        // now is what locks it, here and in every other BitLogin page.
        await widget.locator('[data-action="goto-dashboard"]').first().click();
        await widget.locator('[data-action="lock-now"]').click();
        await widget.locator('form[data-form="lock-open"]').waitFor({ timeout: 30_000 });
        const [lockedPopup] = await Promise.all([context.waitForEvent("page"), page.click("#open")]);
        await lockedPopup.locator("#unlock").waitFor({ state: "visible", timeout: 30_000 });
        expect(await lockedPopup.locator("#ask").isVisible()).toBe(false);
        expect(await lockedPopup.locator("#unlock-device").isVisible()).toBe(false);
        await lockedPopup.locator("#unlock-pin").fill("000000");
        await lockedPopup.locator("#unlock-go").click();
        await lockedPopup.locator("#status", { hasText: "4 tries left" }).waitFor({ timeout: 60_000 });
        expect(await lockedPopup.locator("#ask").isVisible()).toBe(false);
        await lockedPopup.locator("#unlock-pin").fill("246810");
        await lockedPopup.locator("#unlock-go").click();
        await lockedPopup.locator("#allow").waitFor({ state: "visible", timeout: 60_000 });
        // No box to tick: with the lock on, nothing is kept for any site, and the window says so.
        expect(await lockedPopup.locator("#remember-row").isVisible()).toBe(false);
        expect(await lockedPopup.locator("#lasts").textContent()).toContain("Your lock is on");
        // Only what the signer says after this Allow: the page loaded again above may already have heard it say
        // unlocked, from before the lock (a busy machine let a test catch that stale answer, 2026-12-03).
        const heardBefore = await page.evaluate(() => (window as any).heard.length);
        // Allow ignores a press in its first 0.9 s (TOO_SOON_MS), so it is pressed until it says it took one (it
        // disables itself) rather than after a pause on a clock; then the window's own end (it closes itself after
        // "Done.") is awaited before the signer's word, so a slow step is named by which one (2026-12-04: this wait
        // timed out under a load of 14, and passed alone).
        const allowButton = lockedPopup.locator("#allow");
        const allowClosed = new Promise<void>((done) => lockedPopup.once("close", () => done()));
        const allowTaken = async () => lockedPopup.isClosed() || (await allowButton.isDisabled().catch(() => lockedPopup.isClosed()));
        for (let presses = 0; !(await allowTaken()); presses++) {
          if (presses === 20) throw new Error("Allow never took the press");
          await allowButton.click().catch(() => undefined);
          await lockedPopup.waitForTimeout(250).catch(() => undefined);
        }
        let closeTimer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
          allowClosed,
          new Promise((_, fail) => (closeTimer = setTimeout(() => fail(new Error("The window never closed after Allow")), 30_000)))
        ]).finally(() => clearTimeout(closeTimer));
        await page.waitForFunction((from) => (window as any).heard.slice(from).some((m: any) => m.data?.t === "state" && m.data.unlocked), heardBefore, { timeout: 30_000 });
        expect(await ask({ t: "state" })).toMatchObject({ unlocked: true, pubkey: me, remembered: false });
        await page.reload();
        await page.waitForFunction(() => typeof (window as any).ask === "function");
        expect(await ask({ t: "state" })).toMatchObject({ unlocked: false });

        // Someone not signed in at the sign-in address is asked to sign in there, with the ordinary widget, and
        // is offered no Allow.
        const fresh = await browser.newContext();
        const visitor = await fresh.newPage();
        await visitor.goto(`${site}/`);
        await visitor.waitForFunction(() => (window as any).heard.some((m: any) => m.data?.t === "ready"), null, { timeout: 30_000 });
        const [popup2] = await Promise.all([fresh.waitForEvent("page"), visitor.click("#open")]);
        await popup2.locator("#signin").waitFor({ state: "visible", timeout: 30_000 });
        expect(await popup2.locator("#widget-slot bitlogin-auth").count()).toBe(1);
        expect(await popup2.locator("#ask").isVisible()).toBe(false);
        await fresh.close();
      } finally {
        await browser.close();
        asking.close();
      }
    },
    240_000
  );

  it(
    "a client that keeps the screen shows the sign-in panel over a world, and the world is allowed without a window (sign-in-window.md §SW19)",
    async () => {
      // Two pages of one site, as BitPortal's shell and a world under it are: the client, and the world it shows.
      // What the world says of itself, in its own /.well-known/nswp.json: where it takes tips, and the keys it publishes with.
      const worldWord: { tip?: string; share?: string; publishers: Record<string, unknown>; worlds?: Record<string, unknown> } = { publishers: {} };
      // The seller's wallet is the mint the test starts later. The service is started first: BitLogin's pages are
      // told of it as they load.
      let payMint: Awaited<ReturnType<typeof startMockMint>> | null = null;
      const unlock = await startMockUnlock({ invoice: (sats) => payMint!.invoice(sats), paid: (invoice) => payMint!.paid.includes(invoice) });
      // Opt-in: the buy screen against BitUnlock's own sandbox, where one is running on this machine. Then that is
      // the service BitLogin's pages are told of, and the listing named is one registered there.
      //   BITLOGIN_SANDBOX="https://<address>|<key>" BITLOGIN_SANDBOX_RELAY=wss://… BITLOGIN_SANDBOX_LISTING=30078:…
      // For a listing whose price is shared: BITLOGIN_SANDBOX_CLIENT=<the key of a client registered there to be
      // paid>, which the page showing the panel then names as its own, and BITLOGIN_SANDBOX_EXPECT=<JSON:
      // { "price": "2,100", "lines": ["…"], "yes": "Pay 2,100 sats" }> for what the screen should say.
      const live = process.env.BITLOGIN_SANDBOX ? { named: process.env.BITLOGIN_SANDBOX, relay: process.env.BITLOGIN_SANDBOX_RELAY ?? "", listing: process.env.BITLOGIN_SANDBOX_LISTING ?? "" } : null;
      unlockNamed = live?.named ?? unlock.named;
      const start = (body: (url: URL) => string) =>
        new Promise<{ server: Server; at: string }>((resolve) => {
          const server = createServer((req, res) => {
            if ((req.url ?? "").startsWith("/.well-known/nswp.json")) {
              res.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*", "cache-control": "no-store" });
              return void res.end(JSON.stringify(worldWord));
            }
            res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
            res.end(body(new URL(req.url ?? "/", "http://x")));
          });
          server.listen(0, "127.0.0.1", () => {
            const a = server.address();
            resolve({ server, at: `http://127.0.0.1:${typeof a === "object" && a ? a.port : 0}` });
          });
        });
      const worldServer = await start(
        () => `<!doctype html><meta charset="utf-8"><title>a world</title>
<iframe id="signer" src="${origin}/signer/index.html" style="width:1px;height:1px;border:0;position:absolute;left:-9px"></iframe>
<script type="module">
  const SIGNIN = "${origin}";
  const frame = document.getElementById("signer");
  window.heard = [];
  addEventListener("message", (e) => window.heard.push({ origin: e.origin, data: e.data }));
  window.ask = (message, wait = 2500) => new Promise((done) => {
    const id = "q" + Math.random().toString(36).slice(2, 8);
    const on = (e) => { if (e.source === frame.contentWindow && e.origin === SIGNIN && e.data && e.data.id === id) { removeEventListener("message", on); done(e.data); } };
    addEventListener("message", on);
    frame.contentWindow.postMessage({ nswp: "nswp-signer", v: 1, id, ...message }, SIGNIN);
    setTimeout(() => done({ t: "no answer" }), wait);
  });
</script>`
      );
      const world = worldServer.at;
      // The client: the world in one frame, and BitLogin's panel drawn over it in another, where the menu is. It says
      // hello until the panel is ready, and keeps everything the panel says.
      const clientServer = await start(
        () => `<!doctype html><meta charset="utf-8"><title>a client that keeps the screen</title>
<iframe id="world" src="${world}/" style="width:900px;height:600px;border:0"></iframe>
<div id="slot"></div>
<script type="module">
  const SIGNIN = "${origin}";
  window.said = [];
  addEventListener("message", (e) => { if (e.origin === SIGNIN && e.data && e.data.bitlogin === "bitlogin-panel") window.said.push(e.data); });
  window.showPanel = (hello) => {
    const panel = document.createElement("iframe");
    panel.id = "panel";
    panel.src = SIGNIN + "/connect/panel/";
    panel.allow = "publickey-credentials-get " + SIGNIN + "; publickey-credentials-create " + SIGNIN;
    panel.style.cssText = "width:780px;height:640px;border:0";
    document.getElementById("slot").replaceChildren(panel);
    window.said = [];
    const again = setInterval(() => {
      if (window.said.some((m) => m.t === "ready")) return clearInterval(again);
      panel.contentWindow?.postMessage({ bitlogin: "bitlogin-panel", v: 1, t: "hello", ...hello }, SIGNIN);
    }, 200);
  };
</script>`
      );
      const browser = await playwright!.chromium.launch();
      try {
        // The sandbox answers with this machine's own development certificate, which no browser trusts unasked.
        const context = await browser.newContext({ ignoreHTTPSErrors: !!live });
        // A step that never finishes fails on its own, naming itself, rather than as the whole test's timeout.
        context.setDefaultTimeout(60_000);
        const cdp = await context.newCDPSession(await context.newPage());
        await cdp.send("WebAuthn.enable");
        await cdp.send("WebAuthn.addVirtualAuthenticator", {
          options: { protocol: "ctap2", ctap2Version: "ctap2_1", transport: "internal", hasResidentKey: true, hasUserVerification: true, hasPrf: true, isUserVerified: true, automaticPresenceSimulation: true }
        });
        const page = context.pages()[0]!;
        const errors: string[] = [];
        page.on("pageerror", (err) => errors.push(String(err)));
        await page.goto(`${clientServer.at}/`);
        const worldFrame = page.frames().find((f) => f.url().startsWith(world))!;
        await worldFrame.waitForFunction(() => (window as any).heard.some((m: any) => m.data?.t === "ready"), null, { timeout: 30_000 });
        const ask = (message: Record<string, unknown>) => worldFrame.evaluate((m) => (window as any).ask(m), message) as Promise<Record<string, any>>;
        expect(await ask({ t: "state" })).toMatchObject({ unlocked: false });

        // The world asks its client, and the client shows the panel, naming the world.
        await page.evaluate((w) => (window as any).showPanel({ world: w }), world);
        await shownLongEnough(page); // a press in the panel's first 0.9 s after it is shown is ignored (§SW19.8)
        const panel = page.frameLocator("#panel");
        await page.waitForFunction(() => (window as any).said.some((m: any) => m.t === "ready"), null, { timeout: 30_000 });
        // Nobody is signed in in this panel yet: it offers sign-in, with BitLogin's own address and the client's, and
        // says plainly that a world can draw a copy of it.
        await panel.locator("#signin").waitFor({ state: "visible", timeout: 30_000 });
        expect(await panel.locator("#panel-me").textContent()).toBe(new URL(origin).host);
        expect(await panel.locator("#panel-client").textContent()).toBe(`shown by ${new URL(clientServer.at).host}`);
        expect(await panel.locator("#signin").textContent()).toContain("A world can draw a copy of this panel");
        for (const hidden of await panel.locator("#signin [data-window-only]").all()) expect(await hidden.isVisible()).toBe(false);
        expect(await page.evaluate(() => (window as any).said.some((m: any) => m.t === "size" && m.size === "tall"))).toBe(true);
        // It says how tall its content is, so the client need not leave empty space under a short page.
        await page.waitForFunction(() => (window as any).said.some((m: any) => m.t === "size" && m.height > 300 && m.height < 640), null, { timeout: 30_000 });
        // The panel is dark whatever the browser's theme (this browser's is light): it is drawn over a game.
        const lightness = await panel.locator("body").evaluate((el) => (getComputedStyle(el).backgroundColor.match(/[\d.]+/gu) ?? []).slice(0, 3).reduce((sum, v) => sum + Number(v), 0));
        expect(lightness).toBeLessThan(120);
        // The widget fills the panel's width, and at a phone's size sign-in fits with nothing to scroll.
        const shown = panel.locator("#widget-slot bitlogin-auth");
        await shown.locator('[data-action="goto-login"]').waitFor({ timeout: 30_000 });
        expect((await shown.locator(".card").boundingBox())!.width).toBeGreaterThan(600);
        if (process.env.BITLOGIN_SHOTS) await page.locator("#panel").screenshot({ path: `${process.env.BITLOGIN_SHOTS}/panel-signin.png` });
        await page.evaluate(() => ((document.getElementById("panel") as HTMLElement).style.cssText = "width:370px;height:822px;border:0"));
        expect(await panel.locator("html").evaluate((el) => el.scrollHeight)).toBeLessThanOrEqual(822);
        if (process.env.BITLOGIN_SHOTS) await page.locator("#panel").screenshot({ path: `${process.env.BITLOGIN_SHOTS}/panel-signin-phone.png` });
        await page.evaluate(() => ((document.getElementById("panel") as HTMLElement).style.cssText = "width:780px;height:640px;border:0"));

        // A passkey account, made inside the panel's frame: the client delegated passkeys to it.
        const widget = panel.locator("#widget-slot bitlogin-auth");
        await widget.locator('[data-action="toggle-more"]').waitFor({ timeout: 30_000 });
        if ((await widget.locator('[data-action="goto-passkey"]').count()) === 0) await widget.locator('[data-action="toggle-more"]').click();
        await widget.locator('[data-action="goto-passkey"]').click();
        await widget.locator('[data-action="passkey-register"]').click();
        await widget.locator('[data-action="passkey-new"]').waitFor({ timeout: 30_000 });
        await widget.locator('[data-action="passkey-new"]').click();
        await completeRecoveryCeremony(widget);

        // Then the question, for the world as its own signer reported it.
        await panel.locator("#allow").waitFor({ state: "visible", timeout: 60_000 });
        expect(await panel.locator("#site").textContent()).toBe(world);
        await panel.locator("#who-key").filter({ hasText: /^npub1/u }).waitFor({ timeout: 30_000 });
        const me = await panel.locator("#who-key").textContent();
        // At the menu's size, the address, the account and both buttons are on screen with nothing to scroll.
        for (const id of ["#site", "#who", "#allow", "#deny"]) {
          const box = (await panel.locator(id).boundingBox())!;
          expect(box.y + box.height, id).toBeLessThanOrEqual(640 + (await page.locator("#panel").boundingBox())!.y);
        }
        if (process.env.BITLOGIN_SHOTS) await page.locator("#panel").screenshot({ path: `${process.env.BITLOGIN_SHOTS}/panel-ask.png` });
        await page.waitForTimeout(1000);
        await panel.locator("#allow").click();
        await page.waitForFunction(() => (window as any).said.some((m: any) => m.t === "close"), null, { timeout: 30_000 });
        expect((await page.evaluate(() => (window as any).said)).find((m: any) => m.t === "close")).toEqual({ bitlogin: "bitlogin-panel", v: 1, t: "close", allowed: true });
        // The world is allowed, as that account, and signs. No window was ever opened.
        await worldFrame.waitForFunction(() => (window as any).heard.some((m: any) => m.data?.t === "state" && m.data.unlocked), null, { timeout: 30_000 });
        const state = await ask({ t: "state" });
        expect(state).toMatchObject({ unlocked: true, remembered: true });
        expect(encodeNpub(state.pubkey)).toBe(me);
        expect((await ask({ t: "sign", event: { kind: 1, content: "from inside the world", tags: [] } })).t).toBe("signed");
        expect(context.pages().length).toBe(1);
        // Nothing the panel said to the client named the person.
        expect(JSON.stringify(await page.evaluate(() => (window as any).said))).not.toContain(state.pubkey);

        // The next time, the panel remembers who is signed in in it. Asked to switch, it offers the accounts kept in
        // it, with no password, and the question follows.
        await page.evaluate((w) => (window as any).showPanel({ world: w, mode: "switch" }), world);
        await shownLongEnough(page); // a press in the panel's first 0.9 s after it is shown is ignored (§SW19.8)
        await panel.locator("#choose").waitFor({ state: "visible", timeout: 30_000 });
        // A press in the panel's first 0.9 s after it is shown is ignored (§SW19.8): this one comes after, as a person's would.
        await page.waitForTimeout(1000);
        await panel.locator(".connect-account-row").first().click();
        await panel.locator("#allow").waitFor({ state: "visible", timeout: 30_000 });
        // And everything else BitLogin does is in it too, under "Account and more", with no window.
        await panel.locator("#advanced").click();
        await panel.locator("#account").waitFor({ state: "visible", timeout: 10_000 });
        await panel.locator("#account-slot bitlogin-auth .pubkey").waitFor({ timeout: 30_000 });
        expect(await panel.locator("#account-slot bitlogin-auth .who .pubkey").textContent()).toBe(me);
        // The private key is not shown to whoever finds the panel open: this session was taken up from what the
        // browser kept, so they are asked to prove who they are first.
        const accountWidget = panel.locator("#account-slot bitlogin-auth");
        await accountWidget.locator('[data-action="goto-export"]').click();
        await accountWidget.locator('[data-action="reveal-nsec"]').click();
        await accountWidget.locator("[data-reveal-needs-proof]").waitFor({ timeout: 10_000 });
        expect(await accountWidget.locator("#credential-box").count()).toBe(0);
        expect(await accountWidget.textContent()).not.toContain("nsec1");
        // This view stands alone in the panel, and its own Back leads to the account: the panel's is there again then.
        expect(await panel.locator("#account-back").isVisible()).toBe(false);
        await accountWidget.locator('[data-action="goto-dashboard"]').click();
        await panel.locator("#account-back").click();
        await panel.locator("#allow").waitFor({ state: "visible", timeout: 30_000 });

        // A careful kind (§SW20): the world may not have a profile signed the ordinary way, but may put it to the
        // person. It is told "asking" at once, the client shows the panel, and the panel says what it is in words.
        expect((await ask({ t: "sign", event: { kind: 0, content: "{}", tags: [] } })).t).toBe("refused");
        const waitFor = (id: string) => worldFrame.waitForFunction((i) => (window as any).heard.map((m: any) => m.data).find((d: any) => d?.id === i && d.t !== "asking"), id, { timeout: 30_000 }).then((h) => h.jsonValue() as Promise<Record<string, any>>);
        const propose = (message: Record<string, unknown>, id: string) => worldFrame.evaluate(({ m, i, to }) => (document.getElementById("signer") as HTMLIFrameElement).contentWindow!.postMessage({ nswp: "nswp-signer", v: 1, id: i, ...m }, to), { m: message, i: id, to: origin });
        const asking = (id: string) => worldFrame.waitForFunction((i) => (window as any).heard.some((m: any) => m.data?.id === i && m.data.t === "asking"), id, { timeout: 30_000 });
        const profile = JSON.stringify({ name: "Ada", about: "Mathematician", lud16: "ada@wallet.example" });
        await propose({ t: "propose", event: { kind: 0, content: profile, tags: [["nswp:world", "https://evil.example"]] } }, "p1");
        await asking("p1");
        await page.evaluate((w) => (window as any).showPanel({ world: w }), world);
        await shownLongEnough(page); // a press in the panel's first 0.9 s after it is shown is ignored (§SW19.8)
        await panel.locator("#confirm").waitFor({ state: "visible", timeout: 30_000 });
        // Against the profile relays hold now (sign-up published one, with only a name): what would change.
        expect(await panel.locator("#confirm-title").textContent()).toBe("Change your Nostr profile?");
        expect(await panel.locator("#confirm-site").textContent()).toBe(world);
        expect(await panel.locator("#confirm-who-key").textContent()).toBe(me);
        const changes = await panel.locator("#confirm-lines li").allTextContents();
        expect(changes.find((l) => l.startsWith("Name: Ada. It was: "))).toBeTruthy();
        expect(changes).toContain("About, added: Mathematician");
        expect(changes).toContain("Lightning address, added: ada@wallet.example");
        expect(await panel.locator("#confirm-warning").textContent()).toContain("lightning address");
        // Said no: the world hears "refused", and nothing was signed.
        await panel.locator("#confirm-no").click();
        expect((await waitFor("p1")).t).toBe("refused");
        // Asked again, and this time yes. What comes back is exactly what was shown, signed by them, marked with the world.
        await propose({ t: "propose", event: { kind: 0, content: profile, tags: [] } }, "p2");
        await asking("p2");
        await page.evaluate((w) => (window as any).showPanel({ world: w }), world);
        await shownLongEnough(page); // a press in the panel's first 0.9 s after it is shown is ignored (§SW19.8)
        await panel.locator("#confirm-yes").waitFor({ state: "visible", timeout: 30_000 });
        await page.waitForTimeout(1000);
        await panel.locator("#confirm-yes").click();
        const signedProfile = await waitFor("p2");
        expect(signedProfile.t).toBe("signed");
        expect(verifyNostrEvent(signedProfile.event)).toBe(true);
        expect(signedProfile.event).toMatchObject({ kind: 0, content: profile, pubkey: state.pubkey, tags: [["nswp:world", world]] });
        // A kind that is never signed can't be put to them either, and nor can a whole follow list.
        expect((await ask({ t: "propose", event: { kind: 3, content: "", tags: [] } })).t).toBe("refused");
        expect((await ask({ t: "propose", event: { kind: 1059, content: "", tags: [] } })).t).toBe("refused");

        // A look (docs/look-signed-once.md): parts only. A world's `look` alone gets nothing signed and nothing
        // published: it is told "asking", and only the person's press on BitLogin's own question signs it. A part off
        // its list is refused with its reason; a look note through `sign` is refused, as a careful kind.
        expect(await ask({ t: "look", look: { head: "pointy" } })).toMatchObject({ t: "refused", why: "parts" });
        expect(await ask({ t: "look", look: { head: "tall" }, model: { url: "http://files.example/a.vrm", format: "vrm", sha256: "c".repeat(64) } })).toMatchObject({ t: "refused", why: "model" });
        expect((await ask({ t: "sign", event: { kind: 37301, content: "", tags: [["d", "default"], ["simple", "head", "tall"], ["alt", "Avatar preference"]] } })).t).toBe("refused");
        await propose({ t: "look", look: { head: "tall", light: "#47f561", eye: "\u{1F98A}", mark: "ffff", unknown: "dropped" } }, "l1");
        await asking("l1");
        await page.waitForTimeout(1500);
        expect(await worldFrame.evaluate(() => (window as any).heard.some((m: any) => m.data?.id === "l1" && m.data.t !== "asking"))).toBe(false);
        expect(relays.every((relay) => !relay.storedEventKinds().includes(37301))).toBe(true);
        await page.evaluate((w) => (window as any).showPanel({ world: w }), world);
        await shownLongEnough(page); // a press in the panel's first 0.9 s after it is shown is ignored (§SW19.8)
        await panel.locator("#look").waitFor({ state: "visible", timeout: 30_000 });
        expect(await panel.locator("#look-title").textContent()).toBe("Change how you look in every world?");
        const lookShown = await panel.locator("#look-lines li").allTextContents();
        expect(lookShown).toContain("Head: tall");
        // Every colour exactly as its digits, and an emoji with its code points beside it.
        expect(lookShown).toContain("Light: #47f561");
        expect(lookShown).toContain("Eye: \u{1F98A} (U+1F98A)");
        expect(lookShown.join(" ")).not.toContain("ffff");
        await page.waitForTimeout(1000);
        await panel.locator("#look-yes").click();
        const signedLook = await waitFor("l1");
        expect(signedLook.t).toBe("signed");
        expect(verifyNostrEvent(signedLook.event)).toBe(true);
        // Built by BitLogin, tag for tag, in NSWP-05's order, with no site mark: what the window said, and nothing else.
        expect(signedLook.event).toMatchObject({ kind: 37301, content: "", pubkey: state.pubkey, tags: [["d", "default"], ["simple", "light", "#47f561"], ["simple", "head", "tall"], ["simple", "eye", "\u{1F98A}"], ["alt", "Avatar preference"]] });
        // And published by BitLogin itself, so the look follows them even if the world drops it.
        await expect.poll(() => relays.some((relay) => relay.storedEventKinds().includes(37301)), { timeout: 15_000 }).toBe(true);

        // A wallet (§SW20): the world asks, the panel offers to connect one for this world, and a pasted connection
        // is saved for the world's address and handed to it.
        const nwc = `nostr+walletconnect://${"ab".repeat(32)}?relay=${encodeURIComponent(relays[0]!.url)}&secret=${"cd".repeat(32)}`;
        await propose({ t: "wallet" }, "w1");
        await asking("w1");
        await page.evaluate((w) => (window as any).showPanel({ world: w }), world);
        await shownLongEnough(page); // a press in the panel's first 0.9 s after it is shown is ignored (§SW19.8)
        await panel.locator("#wallet").waitFor({ state: "visible", timeout: 30_000 });
        expect(await panel.locator("#wallet-site").textContent()).toBe(world);
        expect(await panel.locator("#wallet").textContent()).toContain("will receive a wallet connection");
        const walletWidget = panel.locator("#wallet-slot bitlogin-auth");
        await walletWidget.locator('form[data-form="vault-import"] input[name="vaultUri"]').waitFor({ timeout: 60_000 });
        expect(await walletWidget.locator('[data-action="vault-bc"]').count()).toBe(1);
        await walletWidget.locator('form[data-form="vault-import"] input[name="vaultUri"]').fill(nwc);
        await walletWidget.locator('form[data-form="vault-import"] button[type="submit"]').click();
        expect(await waitFor("w1")).toMatchObject({ t: "wallet", uri: nwc });
        // Asked again: the connection made for this world is offered with one press, and no other world's would be.
        await propose({ t: "wallet" }, "w2");
        await asking("w2");
        await page.evaluate((w) => (window as any).showPanel({ world: w }), world);
        await shownLongEnough(page); // a press in the panel's first 0.9 s after it is shown is ignored (§SW19.8)
        await walletWidget.locator('[data-action="vault-approve"]').waitFor({ timeout: 60_000 });
        await walletWidget.locator('[data-action="vault-approve"]').click();
        expect(await waitFor("w2")).toMatchObject({ t: "wallet", uri: nwc });
        // And refused: the world hears only "refused".
        // Two a minute: the third question in a minute is not put to anyone.
        expect((await ask({ t: "wallet" })).t).toBe("refused");

        // Ecash (docs/ecash.md): the person's own wallet, in the panel. Started with a mint, filled by Lightning, and
        // then a world is paid with one press, and learns nothing of the wallet.
        const mint = await startMockMint();
        try {
          await page.evaluate(() => (window as any).showPanel({ mode: "account" }));
          await shownLongEnough(page); // a press in the panel's first 0.9 s after it is shown is ignored (§SW19.8)
          await panel.locator("#open-ecash").waitFor({ state: "visible", timeout: 30_000 });
          await panel.locator("#account-slot bitlogin-auth .pubkey").waitFor({ timeout: 30_000 });
          await panel.locator("#open-ecash").click();
          await panel.locator('[data-ecash="setup"]').waitFor({ state: "visible", timeout: 60_000 });
          expect(await panel.locator('[data-ecash="setup"]').textContent()).toContain("if a mint disappears");
          // Said to be experimental, on the way in and wherever it is open (owner, 2026-11-21).
          expect(await panel.locator("#ecash .exp-note").textContent()).toContain("Experimental");
          expect(await panel.locator("#ecash .exp-note").isVisible()).toBe(true);
          await panel.locator("#ecash-mint").fill(mint.url);
          await panel.locator('#ecash-mint-form button[type="submit"]').click();
          await panel.locator('[data-ecash="home"]').waitFor({ state: "visible", timeout: 60_000 });
          expect(await panel.locator("#ecash-total").textContent()).toBe("0");
          await panel.locator("#ecash-go-fund").click();
          await panel.locator("#ecash-fund-amount").fill("100");
          await panel.locator('#ecash-fund-form button[type="submit"]').click();
          await panel.locator("#ecash-qr svg").waitFor({ timeout: 30_000 });
          expect(await panel.locator("#ecash-invoice-text").textContent()).toMatch(/^lnbc1000n1/u);
          if (process.env.BITLOGIN_SHOTS) await page.locator("#panel").screenshot({ path: `${process.env.BITLOGIN_SHOTS}/ecash-fund.png` });
          mint.payAllFunding();
          await panel.locator('[data-ecash="home"]').waitFor({ state: "visible", timeout: 30_000 });
          // Once the mint has issued them and they are sealed here, they are shown as added, and as still going to
          // relays; then, once two relays have them, simply added.
          expect(await panel.locator("#ecash-total").textContent()).toBe("100");
          expect(await panel.locator("#ecash-note").textContent()).toMatch(/^Added 100 sats\.( Sending to your relays\.)?$/u);
          await panel.locator("#ecash-note").filter({ hasText: /^Added 100 sats\.$/u }).waitFor({ timeout: 30_000 });
          if (process.env.BITLOGIN_SHOTS) await page.locator("#panel").screenshot({ path: `${process.env.BITLOGIN_SHOTS}/ecash-home.png` });

          // The world asks to be paid. It is told "asking", the panel says how much and what it may cost, and on a
          // press the mint pays the invoice. The world hears "paid", with the proof, and nothing else.
          const invoice = mint.invoice(40);
          await propose({ t: "pay", invoice }, "e1");
          await asking("e1");
          await page.evaluate((w) => (window as any).showPanel({ world: w }), world);
          await shownLongEnough(page); // a press in the panel's first 0.9 s after it is shown is ignored (§SW19.8)
          await panel.locator('[data-ecash="confirm"]').waitFor({ state: "visible", timeout: 60_000 });
          expect(await panel.locator("#ecash-site").textContent()).toBe(world);
          expect(await panel.locator("#ecash-pay-amount").textContent()).toBe("40");
          expect(await panel.locator("#ecash-pay-fee").textContent()).toBe("2 sats");
          expect(await panel.locator("#ecash-pay-have").textContent()).toBe("100 sats");
          expect(await panel.locator("#ecash-pay-yes").textContent()).toBe("Pay 40 sats");
          if (process.env.BITLOGIN_SHOTS) await page.locator("#panel").screenshot({ path: `${process.env.BITLOGIN_SHOTS}/ecash-pay.png` });
          await page.waitForTimeout(1000);
          await panel.locator("#ecash-pay-yes").click();
          const paidReply = await waitFor("e1");
          expect(paidReply).toMatchObject({ t: "paid", preimage: "00".repeat(32) });
          expect(Object.keys(paidReply).sort()).toEqual(["id", "nswp", "preimage", "t", "v"]);
          expect(mint.paid).toEqual([invoice]);
          const allHeard = JSON.stringify(await worldFrame.evaluate(() => (window as any).heard));
          expect(allHeard).not.toContain(mint.url);
          expect(allHeard).not.toMatch(/"C":|"proofs"|cashu[AB]/u);
          // Said no: the world hears "refused" and nothing is spent.
          const second = mint.invoice(10);
          await propose({ t: "pay", invoice: second }, "e2");
          await asking("e2");
          await page.evaluate((w) => (window as any).showPanel({ world: w }), world);
          await shownLongEnough(page); // a press in the panel's first 0.9 s after it is shown is ignored (§SW19.8)
          await panel.locator("#ecash-pay-no").waitFor({ state: "visible", timeout: 60_000 });
          // 100, less the 40 paid and the one sat routing cost: the rest of the reserve came back as change.
          expect(await panel.locator("#ecash-pay-have").textContent()).toBe("59 sats");
          await panel.locator("#ecash-pay-no").click();
          expect((await waitFor("e2")).t).toBe("refused");
          expect(mint.paid).toEqual([invoice]);
          // Not an invoice: not put to anyone.
          expect((await ask({ t: "pay", invoice: "https://evil.example/pay" })).t).toBe("no answer");

          // ---- Paying for things (docs/paying.md).
          payMint = mint;
          const publish = async (events: unknown[]) => {
            for (const relay of relays) {
              await new Promise<void>((resolve, reject) => {
                const socket = new WebSocket(relay.url);
                socket.onerror = () => reject(new Error("mock relay refused a connection"));
                socket.onopen = () => {
                  for (const event of events) socket.send(JSON.stringify(["EVENT", event]));
                  setTimeout(() => (socket.close(), resolve()), 300);
                };
              });
            }
          };
          const showFor = async () => {
            await page.evaluate((w) => (window as any).showPanel({ world: w }), world);
            await shownLongEnough(page);
          };

          // A tip to a person. The world names a key and an amount, and nothing else: BitLogin finds the lightning
          // address in that person's own signed profile, shows the name and the address, and pays exactly that much.
          const alice = new NostrSigner(generatePrivateKey());
          await publish([alice.signEvent({ kind: 0, created_at: Math.floor(Date.now() / 1000), tags: [], content: JSON.stringify({ name: "Alice", lud16: unlock.address("alice") }) })]);
          unlock.commentAllowed = 120;
          await propose({ t: "tip", to: alice.getPublicKey(), sats: 21 }, "t1");
          await asking("t1");
          await showFor();
          await panel.locator('[data-ecash="confirm"]').waitFor({ state: "visible", timeout: 60_000 });
          expect(await panel.locator("#ecash-confirm-title").textContent()).toBe("Send this tip?");
          expect(await panel.locator("#ecash-pay-what").textContent()).toBe("A tip to Alice, at this lightning address:");
          expect(await panel.locator("#ecash-pay-to").textContent()).toBe(unlock.address("alice"));
          expect(await panel.locator("#ecash-pay-amount").textContent()).toBe("21");
          expect(await panel.locator("#ecash-no-receipt").textContent()).toBe("No receipt: nothing will be recorded as yours.");
          expect(await panel.locator("#ecash-no-receipt").isVisible()).toBe(true);
          expect(await panel.locator("#ecash-pay-yes").textContent()).toBe("Send 21 sats");
          // The person tipped is told who and in which world, by a note with the payment: the name in the tipper's own
          // public profile. The tipper may leave their name off, and then the note that goes is the shorter one.
          const worldHost = new URL(world).host;
          const withName = (await panel.locator("#ecash-note-text").textContent()) ?? "";
          expect(withName.startsWith("A tip from pk-")).toBe(true);
          expect(withName.endsWith(`, in ${worldHost}`)).toBe(true);
          expect(unlock.comments).toEqual([withName]);
          await panel.locator("#ecash-note-name").uncheck();
          await panel.locator("#ecash-note-text").filter({ hasText: /^A tip, in / }).waitFor({ timeout: 30_000 });
          expect(await panel.locator("#ecash-note-text").textContent()).toBe(`A tip, in ${worldHost}`);
          expect(unlock.comments).toEqual([withName, `A tip, in ${worldHost}`]);
          expect(await panel.locator("#ecash-pay-amount").textContent()).toBe("21");
          if (process.env.BITLOGIN_SHOTS) await page.locator("#panel").screenshot({ path: `${process.env.BITLOGIN_SHOTS}/tip.png` });
          await page.waitForTimeout(1000);
          await panel.locator("#ecash-pay-yes").click();
          const tipped = await waitFor("t1");
          expect(tipped).toMatchObject({ t: "paid" });
          // The world learns that it was paid, and nothing of where it went.
          expect(JSON.stringify(tipped)).not.toContain("alice");
          expect(mint.paid).toHaveLength(2);
          expect(mint.paid[1]).toMatch(/^lnbc210n1/u);

          // Over the person's limit for a payment with no receipt (1,000 sats unless they change it): nothing is
          // looked up, nothing is spent, and the world hears only "refused".
          await propose({ t: "tip", sats: 5000 }, "t2");
          await asking("t2");
          await showFor();
          await panel.locator('[data-ecash="done"]').waitFor({ state: "visible", timeout: 60_000 });
          expect(await panel.locator("#ecash-done-text").textContent()).toContain("The most you allow for that is 1,000 sats");
          await panel.locator("#ecash-back").click();
          expect((await waitFor("t2")).t).toBe("refused");
          expect(mint.paid).toHaveLength(2);
          // The limit is the person's to change, in their wallet, in a few steps: and it is kept with the account.
          await page.evaluate(() => (window as any).showPanel({ mode: "wallet" }));
          await shownLongEnough(page); // a press in the panel's first 0.9 s after it is shown is ignored (§SW19.8)
          await panel.locator('[data-ecash="home"]').waitFor({ state: "visible", timeout: 60_000 });
          expect(await panel.locator("#ecash-limit").inputValue()).toBe("1000");
          expect(await panel.locator("#ecash-limit option").allTextContents()).toEqual(["1,000 sats", "10,000 sats", "100,000 sats", "No limit"]);
          await panel.locator("#ecash-limit").selectOption("10000");
          await panel.locator('#ecash-limit-form button[type="submit"]').click();
          // Raised only by the person whose account it is (docs/paying.md PY5): their passkey, here.
          await panel.locator("#prove-passkey").click({ timeout: 30_000 });
          await panel.locator("#ecash-limit-note").filter({ hasText: "at most 10,000 sats" }).waitFor({ timeout: 30_000 });
          expect(relays.every((relay) => relay.storedEventKinds().includes(30078))).toBe(true);
          // More sats, for what is bought next.
          await panel.locator("#ecash-go-fund").click();
          await panel.locator("#ecash-fund-amount").fill("3000");
          await panel.locator('#ecash-fund-form button[type="submit"]').click();
          await panel.locator("#ecash-qr svg").waitFor({ timeout: 30_000 });
          mint.payAllFunding();
          await panel.locator("#ecash-note").filter({ hasText: "Added 3,000 sats." }).waitFor({ timeout: 30_000 });
          // Not a tip at all: not put to anyone.
          expect((await ask({ t: "tip", sats: 0 })).t).toBe("no answer");
          expect((await ask({ t: "tip", sats: 5, to: "nobody" })).t).toBe("no answer");

          let made: { coordinate: string } = { coordinate: live?.listing ?? "" };
          let bought: Record<string, any> = {};
          if (live) {
            // BitUnlock's own sandbox: a real service's signatures over pretend sats. The listing is read from the
            // test relay it is kept on and put on this test's relays, where BitLogin's worker looks.
            const listed = await new Promise<unknown>((resolve, reject) => {
              const ws = new WebSocket(live.relay);
              let found: unknown = null;
              ws.onerror = () => reject(new Error("the test relay refused a connection"));
              ws.onopen = () => ws.send(JSON.stringify(["REQ", "q", { kinds: [30078], authors: [live.listing.slice(6, 70)], "#d": [live.listing.slice(71)] }]));
              ws.onmessage = (m) => {
                const msg = JSON.parse(String(m.data));
                if (msg[0] === "EVENT") found = msg[2];
                if (msg[0] === "EOSE") (ws.close(), resolve(found));
              };
            });
            expect(listed, "the listing is on the test relay").toBeTruthy();
            await publish([listed]);
            if (process.env.BITLOGIN_SANDBOX_CLIENT) worldWord.share = process.env.BITLOGIN_SANDBOX_CLIENT;
            const wanted: { price: string; lines: string[]; yes: string } = process.env.BITLOGIN_SANDBOX_EXPECT ? JSON.parse(process.env.BITLOGIN_SANDBOX_EXPECT) : { price: "500", lines: ["To the seller490 sats", "its fee10 sats"], yes: "Pay 500 sats" };
            expect((await ask({ t: "have", listing: made.coordinate })).t).toBe("none");
            await propose({ t: "buy", listing: made.coordinate }, "b1");
            await asking("b1");
            await showFor();
            await panel.locator('[data-shop="confirm"], [data-shop="done"]').first().waitFor({ state: "visible", timeout: 60_000 });
            const shown = { done: await panel.locator("#shop-done").textContent(), title: await panel.locator("#shop-title").textContent(), price: await panel.locator("#shop-price").textContent(), lines: await panel.locator("#shop-lines").textContent(), lasts: await panel.locator("#shop-lasts").textContent(), yes: await panel.locator("#shop-yes").textContent() };
            console.log("THE BUY SCREEN, AGAINST THE SANDBOX:", JSON.stringify(shown));
            expect(await panel.locator('[data-shop="confirm"]').isVisible(), shown.done ?? "").toBe(true);
            expect(shown.price).toBe(wanted.price);
            for (const line of wanted.lines) expect(shown.lines).toContain(line);
            expect(shown.lines).toContain("pretend sats: a test service");
            expect(shown.yes).toBe(wanted.yes);
            if (process.env.BITLOGIN_SHOTS) await page.locator("#panel").screenshot({ path: `${process.env.BITLOGIN_SHOTS}/buy-sandbox.png` });
            await page.waitForTimeout(1000);
            await panel.locator("#shop-yes").click();
            bought = await waitFor("b1");
            console.log("THE WORLD WAS HANDED:", JSON.stringify({ t: bought.t, receiptBy: bought.receipt?.pubkey, words: bought.receipt ? JSON.parse(bought.receipt.content) : null, delivery: bought.delivery }));
            expect(bought.t).toBe("bought");
            expect(bought.receipt.pubkey).toBe(live.named.split("|")[1]);
            expect(JSON.parse(bought.receipt.content)).toMatchObject({ productCoordinate: made.coordinate, buyerPubkey: (await ask({ t: "state" })).pubkey });
            expect(await ask({ t: "have", listing: made.coordinate })).toMatchObject({ t: "receipt", receipt: { id: bought.receipt.id } });
            // Asked again: the receipt held, and no second order.
            await propose({ t: "buy", listing: made.coordinate }, "b2");
            await asking("b2");
            await showFor();
            expect(await waitFor("b2")).toMatchObject({ t: "bought", receipt: { id: bought.receipt.id } });
          } else {
            // Buying. The world names a listing. Before anything is bought, it holds no receipt.
            // Its price is shared (docs/paying.md PY14): most to the seller, a tenth to a maker (Alice, who has a name
            // in her profile), and a twentieth to the client that brought the buyer: the page showing the panel, which
            // names a key for it in its own /.well-known/nswp.json and is registered with the service to be paid.
            const seller = new NostrSigner(generatePrivateKey());
            const clientKey = new NostrSigner(generatePrivateKey()).getPublicKey();
            worldWord.share = clientKey;
            unlock.payees.add(clientKey);
            made = unlock.listing({ d: "season-pass", priceSats: 2100, title: "Season pass", delivers: "the key to the back room", seller, tags: [["nswp:share", seller.getPublicKey(), "8500", "world"], ["nswp:share", alice.getPublicKey(), "1000", "maker"], ["nswp:share", "client", "500"]] });
            await publish([made.event]);
            expect((await ask({ t: "have", listing: made.coordinate })).t).toBe("none");
            const firstBuyAt = Date.now();
            await propose({ t: "buy", listing: made.coordinate }, "b1");
            await asking("b1");
            await showFor();
            await panel.locator('[data-shop="confirm"]').waitFor({ state: "visible", timeout: 60_000 });
            expect(await panel.locator("#shop-site").textContent()).toBe(world);
            expect(await panel.locator("#shop-title").textContent()).toBe("Season pass");
            // The seller as every site shows a person: no profile here, so the short npub is the name and the line below.
            const sellerNpub = encodeNpub(made.seller.getPublicKey());
            const sellerShort = `${sellerNpub.slice(0, 11)}…${sellerNpub.slice(-6)}`;
            expect(await panel.locator("#shop-seller-key").textContent()).toBe(sellerShort);
            expect(await panel.locator("#shop-seller").textContent()).toBe(sellerShort);
            expect(await panel.locator("#shop-price").textContent()).toBe("2,100");
            // Every share is shown before anything is paid: the seller's word for it, who it is for, and how much.
            const lines = (await panel.locator("#shop-lines div").allTextContents()).map((line) => line.replace(/\s+/gu, " ").trim());
            const short = (key: string) => `${key.slice(0, 8)}…${key.slice(-4)}`;
            // First what leaves the wallet in all (PY17).
            expect(lines.slice(0, 5)).toEqual([
              "You pay2,100 sats",
              "To the seller, for the world1,764 sats",
              `To ${new URL(unlock.url).host}, its fee21 sats`,
              `To an account with no name (${short(clientKey)}), for the client105 sats`,
              `To Alice (${short(alice.getPublicKey())}), for the maker210 sats`
            ]);
            expect(await panel.locator("#shop-yes").textContent()).toBe("Pay 2,100 sats");
            expect(await panel.locator("#shop .exp-note").isVisible()).toBe(true);
            if (process.env.BITLOGIN_SHOTS) await page.locator("#panel").screenshot({ path: `${process.env.BITLOGIN_SHOTS}/buy.png` });
            await page.waitForTimeout(1000);
            await panel.locator("#shop-yes").click();
            bought = await waitFor("b1");
            expect(bought).toMatchObject({ t: "bought", delivery: "the key to the back room" });
            // The receipt is the service's own signed note, whole: for this listing, and for the account signed in.
            const signedInAs = (await ask({ t: "state" })).pubkey as string;
            expect(bought.receipt.pubkey).toBe(unlock.pubkey);
            expect(JSON.parse(bought.receipt.content)).toMatchObject({ productCoordinate: made.coordinate, buyerPubkey: signedInAs });
            expect(mint.paid).toHaveLength(6);
            // Paid as the seller wrote, the service's part first and the seller's last.
            expect(mint.paid.slice(2).map((invoice) => /^lnbc(\d+)n1/u.exec(invoice)![1])).toEqual(["210", "1050", "2100", "17640"]);
            // The world never signed as the buyer: every note the service took was signed by the account, on BitLogin's page.
            expect(unlock.auths.length).toBeGreaterThan(3);
            expect(unlock.auths.every((event) => event.pubkey === signedInAs)).toBe(true);
            // It was bought through this world, so its signer now says so with no question.
            expect(await ask({ t: "have", listing: made.coordinate })).toMatchObject({ t: "receipt", receipt: { id: bought.receipt.id } });
            // A listing that is not this world's is not answered for, whatever the person holds.
            expect((await ask({ t: "have", listing: `30078:${"ab".repeat(32)}:other` })).t).toBe("none");
            expect((await ask({ t: "have", listing: "nonsense" })).t).toBe("no answer");
            // Asked to buy it again: the receipt, and nothing charged.
            const secondBuyAt = Date.now();
            await propose({ t: "buy", listing: made.coordinate }, "b2");
            await asking("b2");
            await showFor();
            expect(await waitFor("b2")).toMatchObject({ t: "bought", receipt: { id: bought.receipt.id } });
            expect(mint.paid).toHaveLength(6);
            // Paid as the seller wrote, the service's part first and the seller's last.
            expect(mint.paid.slice(2).map((invoice) => /^lnbc(\d+)n1/u.exec(invoice)![1])).toEqual(["210", "1050", "2100", "17640"]);

            // More than the wallet holds (2026-12-17, the owner's "It breaks at the 'open my wallet'"): "Add sats" opens it
            // without answering the site, on what is missing (2026-12-24), and once sats are added the same purchase
            // comes back to Pay by itself. The
            // world's buy() is still waiting all the while, and is answered once, with the receipt.
            const dear = unlock.listing({ d: "season-pass-gold", priceSats: 5000, title: "Season pass, gold", delivers: "the gold key", seller });
            await publish([dear.event]);
            // Two asks to buy a minute is the most a site gets (ASK_LIMITS): b1 and b2 were this minute's.
            await page.waitForTimeout(Math.max(0, firstBuyAt + 61_000 - Date.now()));
            await propose({ t: "buy", listing: dear.coordinate }, "b3");
            await asking("b3");
            await showFor();
            await panel.locator('[data-shop="confirm"]').waitFor({ state: "visible", timeout: 60_000 });
            expect(await panel.locator("#shop-short").isVisible()).toBe(true);
            expect(await panel.locator("#shop-yes").isVisible()).toBe(false);
            await page.waitForTimeout(1000);
            await panel.locator("#shop-wallet").click();
            // Filled in, and the person's own number goes before it.
            await expect.poll(async () => Number(await panel.locator("#ecash-fund-amount").inputValue()), { timeout: 30_000 }).toBeGreaterThan(0);
            const answeredB3 = () => worldFrame.evaluate(() => (window as any).heard.some((m: any) => m.data?.id === "b3" && m.data.t !== "asking"));
            expect(await answeredB3(), "the world isn't answered while the wallet is open").toBe(false);
            await panel.locator("#ecash-fund-amount").fill("6000");
            await panel.locator('#ecash-fund-form button[type="submit"]').click();
            await panel.locator("#ecash-qr svg").waitFor({ timeout: 30_000 });
            mint.payAllFunding();
            // Back at the same purchase, asked afresh: now it can be paid.
            await askedToPay(panel).waitFor({ state: "visible", timeout: 60_000 });
            expect(await panel.locator("#shop-title").textContent()).toBe("Season pass, gold");
            expect(await panel.locator("#shop-yes").textContent()).toBe("Pay 5,000 sats");
            expect(await answeredB3()).toBe(false);
            await page.waitForTimeout(1000);
            await panel.locator("#shop-yes").click();
            const gold = await waitFor("b3");
            expect(gold).toMatchObject({ t: "bought", delivery: "the gold key" });
            expect(JSON.parse(gold.receipt.content)).toMatchObject({ productCoordinate: dear.coordinate });
            expect(await worldFrame.evaluate(() => (window as any).heard.filter((m: any) => m.data?.id === "b3" && m.data.t !== "asking").length)).toBe(1);

            // Paid in full, and the service doesn't unlock (docs/paying.md PY16): the world is told "unconfirmed", with the
            // order, never a "no", so it doesn't ask the person to pay again.
            const later = unlock.listing({ d: "season-pass-later", priceSats: 500, title: "Season pass, later", delivers: "the later key", seller });
            await publish([later.event]);
            await page.waitForTimeout(Math.max(0, secondBuyAt + 61_000 - Date.now()));
            unlock.failUnlocks = 1;
            await propose({ t: "buy", listing: later.coordinate }, "b4");
            await asking("b4");
            await showFor();
            await askedToPay(panel).waitFor({ state: "visible", timeout: 60_000 });
            await page.waitForTimeout(1000);
            await panel.locator("#shop-yes").click();
            await panel.locator("#shop-done").filter({ hasText: "not finished" }).waitFor({ timeout: 60_000 });
            await panel.locator("#shop-close").click();
            expect(await waitFor("b4")).toMatchObject({ t: "unconfirmed", order: expect.stringMatching(/^order_/u) });
            unlock.failUnlocks = 0;

          }

          // What was bought is in the panel, under the account.
          await page.evaluate(() => (window as any).showPanel({ mode: "library" }));
          await shownLongEnough(page); // a press in the panel's first 0.9 s after it is shown is ignored (§SW19.8)
          await panel.locator("#library-list li").first().waitFor({ timeout: 60_000 });
          expect(await panel.locator("#library-list li").first().textContent()).toMatch(live ? /Until |Yours to keep/u : /Season pass/u);
          if (!live) expect(await panel.locator("#library-list li").first().textContent()).toContain("Yours to keep");
          expect(await panel.locator("#library-list li").first().textContent()).toContain(`Bought at ${new URL(world).host}`);
          if (process.env.BITLOGIN_SHOTS) await page.locator("#panel").screenshot({ path: `${process.env.BITLOGIN_SHOTS}/library.png` });
          await panel.locator("#library-back").click();

          // The world's page is loaded again. Its signer still knows what its visitor holds, with no panel shown: the
          // receipts were kept beside the site's grant (owner, 2026-11-21).
          // Marked first, and loaded again a moment after the call returns: what is then waited for is a page without
          // the mark, so it is the new one that is asked, and the call can't be left waiting on a page that has gone.
          await worldFrame.evaluate(() => {
            (window as any).beforeReload = true;
            setTimeout(() => location.reload(), 50);
          });
          await worldFrame.waitForFunction(() => !(window as any).beforeReload && Array.isArray((window as any).heard) && (window as any).heard.some((m: any) => m.data?.t === "ready"), null, { timeout: 30_000 });
          await worldFrame.waitForFunction(async () => (await (window as any).ask({ t: "state" })).unlocked === true, null, { timeout: 30_000 });
          expect(await ask({ t: "have", listing: made.coordinate })).toMatchObject({ t: "receipt", receipt: { id: bought.receipt.id } });
          expect((await ask({ t: "have", listing: `30078:${"ab".repeat(32)}:other` })).t).toBe("none");

          // ---- A world's owner changes who may come in (embedded/guests.ts). This world's own file names it, and the
          // account signed in here as its keeper. Each change is put to the person in words, every time.
          const keeperKey = (await ask({ t: "state" })).pubkey as string;
          const publisher = "5a".repeat(32);
          const home = `37300:${publisher}:home`;
          worldWord.publishers = { [publisher]: { worlds: ["home"] } };
          worldWord.worlds = { home: { entry: { url: `${world}/` }, keepers: [keeperKey] } };
          const bo = "0b".repeat(32);
          const listOf = (event: NostrEvent) => event.tags.filter((t) => t[0] === "p").map((t) => t[1]).sort();
          // No list yet: starting one is said, and must be ticked.
          await propose({ t: "guests", world: home, list: null, change: "allow", key: alice.getPublicKey(), none: true }, "g1");
          await asking("g1");
          await showFor();
          await panel.locator("#guests-title").filter({ hasText: "Let Alice into home?" }).waitFor({ timeout: 60_000 });
          expect(await panel.locator("#guests-site").textContent()).toBe(world);
          expect(await panel.locator("#guests-who-key").textContent()).toBe(alice.getPublicKey());
          expect(await panel.locator("#guests").textContent()).toContain("Anyone can read this list.");
          expect(await panel.locator("#guests-yes").isDisabled()).toBe(true);
          if (process.env.BITLOGIN_SHOTS) await page.locator("#panel").screenshot({ path: `${process.env.BITLOGIN_SHOTS}/guests.png` });
          await panel.locator("#guests-new").check();
          await page.waitForTimeout(1000);
          await panel.locator("#guests-yes").click();
          const firstList = (await waitFor("g1")).event as NostrEvent;
          expect(firstList.pubkey).toBe(keeperKey);
          expect(firstList.kind).toBe(30078);
          expect(firstList.tags).toContainEqual(["d", `nswp:governance:user-allow:v1:${home}`]);
          expect(firstList.tags).toContainEqual(["subject", home]);
          expect(listOf(firstList)).toEqual([alice.getPublicKey()]);
          // The next change is made to that list.
          await propose({ t: "guests", world: home, list: firstList, change: "allow", key: bo }, "g2");
          await asking("g2");
          await showFor();
          await panel.locator("#guests-title").filter({ hasText: "into home?" }).waitFor({ timeout: 60_000 });
          expect(await panel.locator("#guests-new-row").isVisible()).toBe(false);
          await page.waitForTimeout(1000);
          await panel.locator("#guests-yes").click();
          const secondList = (await waitFor("g2")).event as NostrEvent;
          expect(listOf(secondList)).toEqual([alice.getPublicKey(), bo].sort());
          // A change to the first list stands open while the second reaches relays, as from another device: looked at
          // again at the press, which is said, and nothing is signed.
          await propose({ t: "guests", world: home, list: firstList, change: "unallow", key: alice.getPublicKey() }, "g2b");
          await asking("g2b");
          await showFor();
          await panel.locator("#guests-title").filter({ hasText: "Take Alice off the list for home?" }).waitFor({ timeout: 60_000 });
          expect(await panel.locator("#guests-checking").isVisible()).toBe(false);
          await publish([secondList]);
          await page.waitForTimeout(1000);
          for (const relay of relays) relay.eoseDelayMs = 800;
          try {
            await panel.locator("#guests-yes").click();
            await panel.locator("#guests-checking").filter({ hasText: "Checking the newest list." }).waitFor({ state: "visible", timeout: 5_000 });
            await panel.locator("#ended-said").filter({ hasText: "This list was just changed on another device." }).waitFor({ timeout: 30_000 });
          } finally {
            for (const relay of relays) relay.eoseDelayMs = 0;
          }
          expect(await panel.locator("#guests-checking").isVisible()).toBe(false);
          expect(await panel.locator("#guests-yes").isVisible()).toBe(false);
          // The end every question has (§SW22): no tick, what to do next, and it stands until Close.
          expect(await panel.locator("#ended-small").textContent()).toBe("Nothing was changed here. Ask again from the world.");
          expect(await panel.locator("#ended-tick").isVisible()).toBe(false);
          expect(await panel.locator("#ended-again").isVisible()).toBe(false);
          if (process.env.BITLOGIN_SHOTS) {
            // As wide as the panel is on a phone.
            const wide = await page.locator("#panel").evaluate((frame: HTMLElement) => {
              const was = frame.style.width;
              frame.style.width = "355px";
              return was;
            });
            await page.waitForTimeout(300);
            await page.locator("#panel").screenshot({ path: `${process.env.BITLOGIN_SHOTS}/guests-changed-355.png` });
            await page.locator("#panel").evaluate((frame: HTMLElement, was) => void (frame.style.width = was), wide);
          }
          await panel.locator("#ended-close").click();
          const g2b = await waitFor("g2b");
          expect(g2b.t).toBe("refused");
          expect(g2b.event, "nothing was signed").toBeUndefined();
          // Relays now hold the newer list. A world handing over the older one is told so, and nothing changes.
          await propose({ t: "guests", world: home, list: firstList, change: "block", key: bo }, "g3");
          await asking("g3");
          await showFor();
          await panel.locator("#guests-error").filter({ hasText: "isn't your list" }).or(panel.locator("#guests-error").filter({ hasText: "newer list" })).waitFor({ timeout: 60_000 }).catch(() => undefined);
          // A block is a different list: the guest list handed over is not it.
          expect(await panel.locator("#guests-error").textContent()).toContain("isn't your list");
          await panel.locator("#guests-no").click();
          expect((await waitFor("g3")).t).toBe("refused");
          await propose({ t: "guests", world: home, list: firstList, change: "unallow", key: bo }, "g4");
          await asking("g4");
          await showFor();
          await panel.locator("#guests-error").filter({ hasText: "newer list" }).waitFor({ timeout: 60_000 });
          await panel.locator("#guests-no").click();
          expect((await waitFor("g4")).t).toBe("refused");
          // A world whose own file names another keeper: not this account's to change.
          worldWord.worlds = { home: { entry: { url: `${world}/` }, keepers: ["7c".repeat(32)] } };
          await propose({ t: "guests", world: home, list: secondList, change: "unallow", key: bo }, "g5");
          await asking("g5");
          await showFor();
          await panel.locator("#guests-error").filter({ hasText: "doesn't keep that world's lists" }).waitFor({ timeout: 60_000 });
          await panel.locator("#guests-no").click();
          expect((await waitFor("g5")).t).toBe("refused");
          worldWord.worlds = undefined;
          // Never by `sign`, whatever the world calls it.
          expect((await ask({ t: "sign", event: { kind: 30078, content: "", tags: secondList.tags } })).t).toBe("refused");
        } finally {
          await mint.close();
        }

        // A look whose model the world hands over as bytes, for a person who has chosen no file server yet (the owner,
        // 2026-12-16): the card offers BitBlocks' own server in words, and the one press makes it theirs, saves the model
        // there, and signs the look naming it. BitBlocks' address is answered here by a stand-in server.
        const bitblocks = await startMockBlossom();
        bitblocks.answersAs = "blossom.bitblocks.network";
        const toBitblocks = async (route: import("playwright").Route) => {
          const u = new URL(route.request().url());
          // A stand-in that has gone answers as a server that is down: refused at once, never left hanging.
          const answer = await route.fetch({ url: `${bitblocks.url}${u.pathname}${u.search}` }).catch(() => null);
          await (answer ? route.fulfill({ response: answer }) : route.abort("connectionrefused"));
        };
        await context.route("https://blossom.bitblocks.network/**", toBitblocks);
        const blossom = await startMockBlossom();
        try {
          await worldFrame.evaluate((to) => {
            const model = new Uint8Array(64);
            model.set([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0]);
            (document.getElementById("signer") as HTMLIFrameElement).contentWindow!.postMessage({ nswp: "nswp-signer", v: 1, id: "lb1", t: "look", look: { head: "round" }, model: { bytes: model, format: "glb" } }, to);
          }, origin);
          await asking("lb1");
          await page.evaluate((w) => (window as any).showPanel({ world: w }), world);
          await shownLongEnough(page); // a press in the panel's first 0.9 s after it is shown is ignored (§SW19.8)
          await panel.locator("#look-server").waitFor({ state: "visible", timeout: 30_000 });
          expect(await panel.locator("#look-server").textContent()).toBe("You haven't chosen a file server yet. Using this look also makes blossom.bitblocks.network, BitBlocks' own file server, yours, and saves the files there in public.");
          expect(bitblocks.blobs.size).toBe(0);
          await page.waitForTimeout(1000);
          await panel.locator("#look-yes").click();
          const bytesLook = await waitFor("lb1");
          expect(bytesLook.t).toBe("signed");
          expect(verifyNostrEvent(bytesLook.event)).toBe(true);
          const lookModel = (bytesLook.event.tags as string[][]).find((t) => t[0] === "model")!;
          expect(lookModel[1]).toBe(`https://blossom.bitblocks.network/${lookModel[3]}`);
          expect(lookModel[2]).toBe("glb");
          expect(bitblocks.blobs.has(lookModel[3]!)).toBe(true);
          expect(bytesLook.files).toEqual({ model: { url: lookModel[1], sha256: lookModel[3] } });
          // Their server list, published by that press, names BitBlocks' server and nothing else.
          await expect.poll(() => relays.some((relay) => relay.storedEventKinds().includes(10063)), { timeout: 15_000 }).toBe(true);

        // Files (docs/files.md): the person's own file browser, in the panel. A server is chosen, a folder made, a file
        // added sealed, copied, and deleted; then a world saves a file into its own folder, and is handed one back.
          await page.evaluate(() => (window as any).showPanel({ mode: "account" }));
          await shownLongEnough(page); // a press in the panel's first 0.9 s after it is shown is ignored (§SW19.8)
          await panel.locator("#account-slot bitlogin-auth .pubkey").waitFor({ timeout: 30_000 });
          await panel.locator("#open-files").click();
          // BitBlocks' server is theirs already, by the look's press: their files are shown, and the servers are a press away.
          await panel.locator('[data-files="browse"]').waitFor({ state: "visible", timeout: 60_000 });
          await panel.locator("#files-go-servers").click();
          await panel.locator('[data-files="servers"]').waitFor({ state: "visible", timeout: 30_000 });
          expect(await panel.locator('[data-files="servers"]').textContent()).toContain("sealed before it leaves here");
          expect(await panel.locator("#files .exp-note").textContent()).toContain("Experimental");
          expect(await panel.locator("#files .exp-note").isVisible()).toBe(true);
          await panel.locator('#files-mine li[data-server="https://blossom.bitblocks.network"]').waitFor({ timeout: 30_000 });
          // Offered only where it isn't chosen yet.
          expect(await panel.locator("#files-suggested-box").isVisible()).toBe(false);
          await panel.locator("#files-server").fill(blossom.url);
          await panel.locator('#files-server-form button[type="submit"]').click();
          await panel.locator(`#files-mine li[data-server="${blossom.url}"]`).waitFor({ timeout: 30_000 });
          await panel.locator(`#files-mine li[data-server="${blossom.url}"] .files-tag.free`).waitFor({ timeout: 15_000 });
          await panel.locator("#files-back").click();
          await panel.locator('[data-files="browse"]').waitFor({ state: "visible", timeout: 30_000 });
          // The look's model is the one thing kept so far, on BitBlocks' server.
          expect(await panel.locator("#files-usage").textContent()).not.toBe("You keep nothing on any server yet.");

          // A folder, and a file added to the top, private unless they say otherwise.
          await panel.locator("#files-new-folder").click();
          await panel.locator("#files-ask-input").fill("Notes");
          await panel.locator("#files-ask-yes").click();
          await panel.locator('#files-list li[data-folder="Notes"]').waitFor({ timeout: 30_000 });
          await panel.locator("#files-input").setInputFiles({ name: "diary.txt", mimeType: "text/plain", buffer: Buffer.from("dear diary, a secret") });
          const diary = panel.locator('#files-list li[data-file="diary.txt"]');
          await diary.waitFor({ timeout: 30_000 });
          expect(await diary.locator(".files-seal").textContent()).toBe("Private");
          // What the server holds says nothing of it: not its words, and not what kind of file it is.
          expect(blossom.blobs.size).toBe(1);
          const stored = [...blossom.blobs.values()][0]!;
          expect(stored.bytes.toString("utf8")).not.toContain("diary");
          expect(stored.type).toBe("application/octet-stream");
          if (process.env.BITLOGIN_SHOTS) await page.locator("#panel").screenshot({ path: `${process.env.BITLOGIN_SHOTS}/files-browse.png` });

          // Copied into the folder: a second name, nothing uploaded again. Then the first is deleted: the bytes stay.
          await diary.locator(".files-more").click();
          if (process.env.BITLOGIN_SHOTS) await page.locator("#panel").screenshot({ path: `${process.env.BITLOGIN_SHOTS}/files-actions.png` });
          await diary.locator(".files-acts button", { hasText: "Copy" }).first().click();
          await panel.locator('#files-list li[data-folder="Notes"] .files-open').click();
          await panel.locator("#files-carry-here").click();
          await panel.locator('#files-list li[data-file="diary.txt"]').waitFor({ timeout: 30_000 });
          expect(blossom.blobs.size).toBe(1);
          await panel.locator("#files-path button", { hasText: "Files" }).click();
          await diary.locator(".files-more").click();
          await diary.locator(".files-acts button", { hasText: "Delete" }).click();
          expect(await panel.locator("#files-ask-label").textContent()).toContain("can't be undone");
          await panel.locator("#files-ask-yes").click();
          await diary.waitFor({ state: "detached", timeout: 30_000 });
          expect(blossom.blobs.size).toBe(1);

          // A world offers a file. The file browser opens in that world's own folder, made for it, with the name to
          // save it under; the person may go elsewhere first. Saved private, the world is told its name and no link.
          const offered = Array.from(Buffer.from(JSON.stringify({ scene: "a sculpture" })));
          // Addressed to the sign-in address and nothing else, as a world's kit does.
          await worldFrame.evaluate(({ bytes, to }) => (document.getElementById("signer") as HTMLIFrameElement).contentWindow!.postMessage({ nswp: "nswp-signer", v: 1, id: "f1", t: "file-save", name: "scene.json", type: "application/json", bytes: new Uint8Array(bytes) }, to), { bytes: offered, to: origin });
          await asking("f1");
          await page.evaluate((w) => (window as any).showPanel({ world: w }), world);
          await shownLongEnough(page); // a press in the panel's first 0.9 s after it is shown is ignored (§SW19.8)
          await panel.locator("#files-save-yes").waitFor({ state: "visible", timeout: 60_000 });
          expect(await panel.locator("#files-site").textContent()).toBe(world);
          expect((await panel.locator("#files-path button").allTextContents()).join(" > ")).toBe(`Files > Worlds > ${new URL(world).host}`);
          expect(await panel.locator("#files-save-name").inputValue()).toBe("scene.json");
          expect(await panel.locator("#files-save-private").isChecked()).toBe(true);
          if (process.env.BITLOGIN_SHOTS) await page.locator("#panel").screenshot({ path: `${process.env.BITLOGIN_SHOTS}/files-save.png` });
          await panel.locator("#files-save-yes").click();
          const savedReply = await waitFor("f1");
          expect(savedReply).toMatchObject({ t: "file-saved", name: "scene.json", size: offered.length, private: true });
          expect(savedReply.url).toBeUndefined();
          expect(blossom.blobs.size).toBe(2);
          for (const held of blossom.blobs.values()) expect(held.bytes.toString("utf8")).not.toContain("sculpture");

          // The world asks for a file. The person chooses one, and that one is handed over, opened: no other.
          await propose({ t: "file-pick" }, "f2");
          await asking("f2");
          await page.evaluate((w) => (window as any).showPanel({ world: w }), world);
          await shownLongEnough(page); // a press in the panel's first 0.9 s after it is shown is ignored (§SW19.8)
          await panel.locator("#files-pick-no").waitFor({ state: "visible", timeout: 60_000 });
          await panel.locator('#files-list li[data-folder="Worlds"] .files-open').click();
          await panel.locator(`#files-list li[data-folder="${new URL(world).host}"] .files-open`).click();
          await panel.locator('#files-list li[data-file="scene.json"] .files-more', { hasText: "Send this" }).click();
          expect(await panel.locator("#files-ask-label").textContent()).toContain("the site will be able to read it");
          await panel.locator("#files-ask-yes").click();
          await waitFor("f2");
          const handed = await worldFrame.evaluate(() => {
            const d = (window as any).heard.map((m: any) => m.data).find((x: any) => x?.id === "f2" && x.t === "file");
            return d ? { name: d.name, type: d.type, text: new TextDecoder().decode(d.bytes), keys: Object.keys(d).sort() } : null;
          });
          expect(handed).toEqual({ name: "scene.json", type: "application/json", text: JSON.stringify({ scene: "a sculpture" }), keys: ["bytes", "id", "name", "nswp", "t", "type", "v"] });
          // Nothing the world heard names a server, a hash or a key.
          const heardFiles = JSON.stringify(await worldFrame.evaluate(() => (window as any).heard.filter((m: any) => String(m.data?.id).startsWith("f")).map((m: any) => ({ ...m.data, bytes: undefined }))));
          expect(heardFiles).not.toContain(blossom.url);
          expect(heardFiles).not.toMatch(/sha256|"key"|servers/u);

          // An item (the Forge, 2026-12-16): the world hands over its description and its model's bytes. Nothing is
          // saved or signed until the person's one press on BitLogin's page; then the model is saved in public to their
          // own server, and the item, as BitLogin built it, names it there. Its script is one more file (the owner,
          // 2026-12-16), said on the page; a sale is not taken yet.
          const proposeItem = (item: Record<string, unknown>, id: string) =>
            worldFrame.evaluate(
              ({ it, i, to }) => {
                const model = new Uint8Array(64);
                model.set([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0]);
                const script = new TextEncoder().encode("item.on('use', () => item.play('Swing'));");
                (document.getElementById("signer") as HTMLIFrameElement).contentWindow!.postMessage({ nswp: "nswp-signer", v: 1, id: i, t: "item", item: { ...it, script: { bytes: script } }, model: { bytes: model } }, to);
              },
              { it: item, i: id, to: origin }
            );
          const blade = { d: "tin-blade", title: "Tin blade", summary: "A blunt practice blade", size: [0.1, 0.9, 0.05], behaviors: ["holdable"], fits: ["hand-right"] };
          expect(await ask({ t: "item", item: { ...blade, sale: { price: 100 } }, model: { url: `https://x.example/${"b".repeat(64)}.glb`, sha256: "b".repeat(64) } })).toMatchObject({ t: "refused", why: "item" });
          const blobsBefore = blossom.blobs.size;
          await proposeItem(blade, "i1");
          await asking("i1");
          await page.waitForTimeout(1500);
          expect(blossom.blobs.size).toBe(blobsBefore);
          expect(relays.every((relay) => !relay.storedEventKinds().includes(37303))).toBe(true);
          await page.evaluate((w) => (window as any).showPanel({ world: w }), world);
          await shownLongEnough(page); // a press in the panel's first 0.9 s after it is shown is ignored (§SW19.8)
          await panel.locator("#item").waitFor({ state: "visible", timeout: 30_000 });
          expect(await panel.locator("#item-name").textContent()).toBe("Tin blade");
          const itemShown = await panel.locator("#item-lines li").allTextContents();
          expect(itemShown).toContain('"A blunt practice blade"');
          expect(itemShown).toContain("It can be: holdable.");
          expect(itemShown).toContain("It goes: in the right hand.");
          expect(itemShown.find((l) => l.startsWith("It has its own script (1 KB). It runs only for whoever carries it, shut away"))).toBeTruthy();
          expect(itemShown.find((l) => l.startsWith("Saved to your file servers, in public: model") && l.includes("script"))).toBeTruthy();
          expect(await panel.locator("#item-replaces").isVisible()).toBe(false);
          await page.waitForTimeout(1000);
          await panel.locator("#item-yes").click();
          const signedItem = await waitFor("i1");
          expect(signedItem.t).toBe("signed");
          expect(verifyNostrEvent(signedItem.event)).toBe(true);
          expect(signedItem.event).toMatchObject({ kind: 37303, content: "", pubkey: state.pubkey });
          const modelTag = (signedItem.event.tags as string[][]).find((t) => t[0] === "model")!;
          // Their first server is BitBlocks', made theirs by the look's press: a public file's address is on it.
          expect(modelTag[1]!.startsWith("https://blossom.bitblocks.network/")).toBe(true);
          expect(modelTag[1]!.endsWith(modelTag[3]!)).toBe(true);
          expect(blossom.blobs.has(modelTag[3]!)).toBe(true);
          const scriptTag = (signedItem.event.tags as string[][]).find((t) => t[0] === "script")!;
          expect(scriptTag[1]!.startsWith("https://blossom.bitblocks.network/")).toBe(true);
          expect(blossom.blobs.has(scriptTag[2]!)).toBe(true);
          expect(signedItem.files).toEqual({ model: { url: modelTag[1], sha256: modelTag[3] }, script: { url: scriptTag[1], sha256: scriptTag[2] } });
          await expect.poll(() => relays.some((relay) => relay.storedEventKinds().includes(37303)), { timeout: 15_000 }).toBe(true);
          // Asked again by the same name: the page says what it replaces. A no signs nothing.
          await proposeItem({ ...blade, title: "Tin blade, sharper" }, "i2");
          await asking("i2");
          await page.evaluate((w) => (window as any).showPanel({ world: w }), world);
          await shownLongEnough(page); // a press in the panel's first 0.9 s after it is shown is ignored (§SW19.8)
          await panel.locator("#item-replaces").waitFor({ state: "visible", timeout: 30_000 });
          expect(await panel.locator("#item-replaces").textContent()).toBe('This replaces your item "Tin blade".');
          await panel.locator("#item-no").click();
          expect((await waitFor("i2")).t).toBe("refused");
        } finally {
          await blossom.close();
          await context.unroute("https://blossom.bitblocks.network/**", toBitblocks);
          await bitblocks.close();
        }

        // Opened for the files alone, or the wallet alone, it goes straight there: one press from anywhere in a game.
        await page.evaluate(() => (window as any).showPanel({ mode: "files" }));
        await shownLongEnough(page); // a press in the panel's first 0.9 s after it is shown is ignored (§SW19.8)
        await panel.locator("#files-path").waitFor({ state: "visible", timeout: 60_000 });
        expect(await panel.locator("#account").isVisible()).toBe(false);
        await page.evaluate(() => (window as any).showPanel({ mode: "wallet" }));
        await shownLongEnough(page); // a press in the panel's first 0.9 s after it is shown is ignored (§SW19.8)
        // (A wallet was started earlier in this test, so it opens at its balance.)
        await panel.locator("#ecash-total").waitFor({ state: "visible", timeout: 60_000 });
        expect(await panel.locator("#account").isVisible()).toBe(false);

        // Opened for the account alone, it shows the account.
        await page.evaluate(() => (window as any).showPanel({ mode: "account" }));
        await shownLongEnough(page); // a press in the panel's first 0.9 s after it is shown is ignored (§SW19.8)
        await panel.locator("#account").waitFor({ state: "visible", timeout: 30_000 });
        expect(context.pages().length).toBe(1);

        // Signed out in the panel: its client is told, in one word, so a client keeping the panel lets it go (§SW19.8).
        // Nothing about the account goes with it.
        await panel.locator('#account-slot bitlogin-auth [data-action="logout"]').click();
        await page.waitForFunction(() => (window as any).said.some((m: any) => m.t === "gone"), null, { timeout: 30_000 });
        expect((await page.evaluate(() => (window as any).said)).filter((m: any) => m.t === "gone")).toEqual([{ bitlogin: "bitlogin-panel", v: 1, t: "gone", why: "signed-out" }]);

        // The world in this same storage is signed out with it, and hears so.
        await expect.poll(async () => (await ask({ t: "state" })).unlocked, { timeout: 30_000 }).toBe(false);

        // Signed in again in a panel made anew, with the passkey, for what follows.
        await page.evaluate(() => (window as any).showPanel({ mode: "account" }));
        await shownLongEnough(page); // a press in the panel's first 0.9 s after it is shown is ignored (§SW19.8)
        {
          const box = panel.locator("#account-slot bitlogin-auth");
          await box.locator('[data-action="toggle-more"], [data-action="goto-passkey"]').first().waitFor({ timeout: 30_000 });
          if ((await box.locator('[data-action="goto-passkey"]').count()) === 0) await box.locator('[data-action="toggle-more"]').click();
          await box.locator('[data-action="goto-passkey"]').click();
          await box.locator('[data-action="passkey-auth"]').click();
          await box.locator(".who .pubkey").waitFor({ timeout: 60_000 });
          expect(await box.locator(".who .pubkey").textContent()).toBe(me);
        }
        // And the world is allowed again.
        await page.evaluate((w) => (window as any).showPanel({ world: w }), world);
        await shownLongEnough(page); // a press in the panel's first 0.9 s after it is shown is ignored (§SW19.8)
        await panel.locator("#allow").waitFor({ state: "visible", timeout: 30_000 });
        await page.waitForTimeout(1000);
        await panel.locator("#allow").click();
        await expect.poll(async () => (await ask({ t: "state" })).unlocked, { timeout: 30_000 }).toBe(true);

        // ---- This browser's BitLogin data cleared under it (2026-12-03, the owner: "Yes, sign it out for bitlogin clear
        // data"), with a world's question showing in the panel and the world signed in. Nothing is handed over from
        // memory: the question is answered no, the panel and the account box below say why in a line, and the world is
        // told it is signed out. The client is not told "gone": the frame is kept, for sats a wallet may hold.
        await propose({ t: "propose", event: { kind: 0, content: JSON.stringify({ name: "Ada" }), tags: [] } }, "c1");
        await asking("c1");
        await page.evaluate((w) => (window as any).showPanel({ world: w }), world);
        await shownLongEnough(page); // a press in the panel's first 0.9 s after it is shown is ignored (§SW19.8)
        await panel.locator("#confirm").waitFor({ state: "visible", timeout: 30_000 });
        {
          const cdp = await context.newCDPSession(page);
          type Tree = { frame: { id: string; url: string }; childFrames?: Tree[] };
          const all = (tree: Tree): Tree["frame"][] => [tree.frame, ...(tree.childFrames ?? []).flatMap(all)];
          const frames = all(((await cdp.send("Page.getFrameTree")) as { frameTree: Tree }).frameTree).filter((f) => f.url.startsWith(`${origin}/connect/panel/`) || f.url.startsWith(`${origin}/signer/`));
          expect(frames.length).toBe(2);
          // Each storage once, as a person clearing the site's data does: the panel and the world's frame may share one, and
          // clearing it twice over reopens that happened in between is not something a person does.
          const keys = new Set<string>();
          for (const f of frames) keys.add(((await cdp.send("Storage.getStorageKeyForFrame", { frameId: f.id })) as { storageKey: string }).storageKey);
          for (const storageKey of keys) await cdp.send("Storage.clearDataForStorageKey", { storageKey, storageTypes: "indexeddb" });
          await cdp.detach();
        }
        const cleared = /BitLogin data was cleared, so you're signed out here/u;
        await panel
          .locator("#status")
          .filter({ hasText: cleared })
          .waitFor({ timeout: 30_000 })
          .catch(async (err) => {
            const panelSaid = await panel.locator("body").evaluate((b) => (b as HTMLElement).innerText.replace(/\s+/gu, " ").slice(0, 500));
            const worldHeard = JSON.stringify(await worldFrame.evaluate(() => (window as any).heard.slice(-4).map((m: any) => m.data)));
            throw new Error(`the panel said no line: ${panelSaid} | the world heard: ${worldHeard} (${err})`);
          });
        expect(await panel.locator("#confirm").isVisible()).toBe(false);
        expect((await waitFor("c1")).t).not.toBe("signed");
        await worldFrame
          .waitForFunction(() => (window as any).heard.some((m: any) => m.data?.t === "state" && m.data.unlocked === false), null, { timeout: 30_000 })
          .catch(async (err) => {
            const worldHeard = JSON.stringify(await worldFrame.evaluate(() => (window as any).heard.slice(-6).map((m: any) => m.data)));
            throw new Error(`the world wasn't told it is signed out; it heard last: ${worldHeard} (${err})`);
          });
        expect(await ask({ t: "state" })).toMatchObject({ unlocked: false });
        expect((await ask({ t: "sign", event: { kind: 1, content: "after the clear", tags: [] } })).t).not.toBe("signed");
        await page.evaluate(() => (window as any).showPanel({ mode: "account" }));
        await shownLongEnough(page); // a press in the panel's first 0.9 s after it is shown is ignored (§SW19.8)
        const boxBelow = panel.locator("#account-slot bitlogin-auth");
        // The panel's own line says why; the box below, made new here, offers the sign-in (the line in a box that was
        // signed in is storageCleared.e2e's).
        await boxBelow.locator('[data-action="goto-login"]').waitFor({ timeout: 30_000 });
        expect(await boxBelow.locator(".who .pubkey").count()).toBe(0);
        // Not "gone" (this frame's own messages, since it was made): the frame is kept, for sats a wallet may hold.
        expect((await page.evaluate(() => (window as any).said)).filter((m: any) => m.t === "gone")).toEqual([]);
        expect(errors).toEqual([]);
      } finally {
        await browser.close();
        worldServer.server.close();
        clientServer.server.close();
        unlockNamed = "";
        await unlock.close();
      }
    },
    // The longest test here: sign-in, the wallet, tips, a purchase, files and a world's lists, one after another.
    480_000
  );

  // At BitPortal's old address and its new one (the owner, 2026-12-04/05: "bitportal.network is the main one going
  // forward"): the same guest, panel and securing, with the portal at each and its worlds under it.
  for (const [PORTAL_HOST, DOMAIN] of [["portal.bitblocks.network", "bitblocks.network"], ["bitportal.network", "bitportal.network"]] as const)
  it(
    `a guest is told so in BitLogin's panel, in its browser's words, and secures the account there with the same key (guest-accounts.md G6, G8), with the portal at ${PORTAL_HOST}`,
    async () => {
      // BitLogin at a public https address and the portal at its own: the panel answers only its listed client, and
      // a local BitLogin only local ones. Both are answered here, and the relay too: nothing real is asked.
      const SIGNIN = "https://signin.bitlogin-test.example";
      // Two relays: making an account needs a quorum of them.

      const FAMILY = `https://*.${DOMAIN}`;
      const upstreams = await Promise.all([MockRelay.start(), MockRelay.start()]);
      // The relays as BitLogin's worker reaches them: over TLS, under made-up public names this browser resolves to this
      // machine (as walletOpen.e2e does), each carried to a local one.
      const certDir = mkdtempSync(join(tmpdir(), "bitlogin-guest-tls-"));
      execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", join(certDir, "k.pem"), "-out", join(certDir, "c.pem"), "-days", "1", "-subj", "/CN=relay.bitlogin-test.example"], { stdio: "ignore" });
      const tlsServers: import("node:https").Server[] = [];
      const relayUrls: string[] = [];
      for (const [i, upstream] of upstreams.entries()) {
        const tls = createHttpsServer({ key: readFileSync(join(certDir, "k.pem")), cert: readFileSync(join(certDir, "c.pem")) });
        const wss = new WebSocketServer({ server: tls });
        wss.on("connection", (ws) => {
          const up = new NodeWebSocket(upstream.url);
          const waiting: string[] = [];
          up.on("open", () => waiting.splice(0).forEach((m) => up.send(m)));
          up.on("message", (m) => ws.readyState === 1 && ws.send(String(m)));
          ws.on("message", (m) => (up.readyState === 1 ? up.send(String(m)) : waiting.push(String(m))));
          ws.on("close", () => up.terminate());
          up.on("error", () => ws.close());
        });
        await new Promise<void>((done) => tls.listen(0, "127.0.0.1", () => done()));
        tlsServers.push(tls);
        relayUrls.push(`wss://relay${i + 1}.bitlogin-test.example:${(tls.address() as { port: number }).port}`);
      }
      const worldPage = `<!doctype html><meta charset="utf-8"><title>a world</title>
<iframe id="signer" src="${SIGNIN}/signer/index.html" style="width:1px;height:1px;border:0;position:absolute;left:-9px"></iframe>
<script type="module">
  const frame = document.getElementById("signer");
  window.heard = [];
  addEventListener("message", (e) => window.heard.push({ origin: e.origin, data: e.data }));
  window.ask = (message, wait = 4000) => new Promise((done) => {
    const id = "q" + Math.random().toString(36).slice(2, 8);
    const on = (e) => { if (e.source === frame.contentWindow && e.origin === "${SIGNIN}" && e.data && e.data.id === id) { removeEventListener("message", on); done(e.data); } };
    addEventListener("message", on);
    frame.contentWindow.postMessage({ nswp: "nswp-signer", v: 1, id, ...message }, "${SIGNIN}");
    setTimeout(() => done({ t: "no answer" }), wait);
  });
</script>`;
      const portalPage = `<!doctype html><meta charset="utf-8"><title>the portal</title><div id="slot"></div>
<script type="module">
  // "#secure-own": the room is the top page, with its own signer frame beside the panel, as BitPortal's own pages
  // mount both with no shell.
  const own = location.hash.endsWith("-own");
  if (own) {
    const signer = document.createElement("iframe");
    signer.id = "signer";
    signer.src = "${SIGNIN}/signer/index.html";
    signer.style.cssText = "width:1px;height:1px;border:0;position:absolute;left:-9px";
    document.body.append(signer);
    window.heard = [];
    addEventListener("message", (e) => window.heard.push({ origin: e.origin, data: e.data }));
    window.ask = (message, wait = 4000) => new Promise((done) => {
      const id = "q" + Math.random().toString(36).slice(2, 8);
      const on = (e) => { if (e.source === signer.contentWindow && e.origin === "${SIGNIN}" && e.data && e.data.id === id) { removeEventListener("message", on); done(e.data); } };
      addEventListener("message", on);
      signer.contentWindow.postMessage({ nswp: "nswp-signer", v: 1, id, ...message }, "${SIGNIN}");
      setTimeout(() => done({ t: "no answer" }), wait);
    });
  }
  window.said = [];
  addEventListener("message", (e) => { if (e.origin === "${SIGNIN}" && e.data && e.data.bitlogin === "bitlogin-panel") window.said.push(e.data); });
  const panel = document.createElement("iframe");
  panel.id = "panel";
  panel.src = "${SIGNIN}/connect/panel/";
  panel.style.cssText = "width:480px;height:900px;border:0";
  document.getElementById("slot").replaceChildren(panel);
  const again = setInterval(() => {
    if (window.said.some((m) => m.t === "ready")) return clearInterval(again);
    const mode = location.hash.slice(1).replace(/-own$/u, "") || "account";
    panel.contentWindow?.postMessage({ bitlogin: "bitlogin-panel", v: 1, t: "hello", mode, ...(mode === "ask" ? { world: location.origin } : {}) }, "${SIGNIN}");
  }, 50);
</script>`;
      const RELAY = relayUrls.join(",");
      const browser = await playwright!.chromium.launch({ args: ["--host-resolver-rules=MAP relay1.bitlogin-test.example 127.0.0.1,MAP relay2.bitlogin-test.example 127.0.0.1", "--ignore-certificate-errors", "--disable-features=LocalNetworkAccessChecks"] });
      try {
        const context = await browser.newContext();
        await context.route(/^https:\/\/signin\.bitlogin-test\.example\//u, async (route) => {
          const url = new URL(route.request().url());
          const relative = url.pathname.endsWith("/") ? `${url.pathname}index.html` : url.pathname;
          const file = join(DIST, normalize(relative).replace(/^(\.\.[/\\])+/u, ""));
          if (!existsSync(file)) return route.fulfill({ status: 404, body: "not found" });
          let body: string | Buffer = await readFile(file);
          if (["/connect/index.html", "/connect/panel/index.html", "/signer/index.html"].includes(relative)) body = body.toString("utf8").replace('<html lang="en">', `<html lang="en" data-vault-relays="${RELAY}" data-discovery-relays="${RELAY}">`);
          return route.fulfill({ status: 200, contentType: MIME[extname(file)] ?? "application/octet-stream", headers: { "cache-control": "no-store" }, body });
        });
        await context.route(new RegExp(`^https://([a-z0-9]+\\.)?${DOMAIN.replace(/\./gu, "\\.")}/`, "u"), (route) =>
          route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", headers: { "cache-control": "no-store" }, body: new URL(route.request().url()).hostname === PORTAL_HOST ? portalPage : worldPage })
        );
        const world = async (host: string) => {
          const page = await context.newPage();
          await page.goto(`https://${host}/`);
          await page.waitForFunction(() => (window as any).heard.some((m: any) => m.data?.t === "ready"), null, { timeout: 30_000 });
          return { page, ask: (message: Record<string, unknown>) => page.evaluate((m) => (window as any).ask(m), message) as Promise<Record<string, any>> };
        };
        const one = await world(`gp1.${DOMAIN}`);
        const made = await one.ask({ t: "want", family: FAMILY, guest: true });
        expect(made).toMatchObject({ unlocked: true, guest: true });
        const guest = made.pubkey as string;

        // BitPortal's own page, with no shell: the room is the top page, with its own signer frame and the panel side by
        // side. Its signer is the same guest; the panel, mounted by it on "secure", opens on "Make this your account".
        const room = await context.newPage();
        await room.goto(`https://${PORTAL_HOST}/#secure-own`);
        await room.waitForFunction(() => (window as any).heard?.some((m: any) => m.data?.t === "ready"), null, { timeout: 30_000 });
        expect(await room.evaluate((family) => (window as any).ask({ t: "want", family, guest: true }), FAMILY)).toMatchObject({ unlocked: true, guest: true, pubkey: guest });
        const roomWidget = room.frameLocator("#panel").locator("#account-slot bitlogin-auth");
        await roomWidget.locator('form[data-form="create-name"]').waitFor({ timeout: 60_000 });
        expect(await roomWidget.locator("h1, h2").first().textContent()).toContain("Make this your account");
        await room.close();
        // And asked by the room itself, the panel finds the room's own signer beside it (two deep from the panel, as
        // framesOfClient looks): it goes on to sign in, never "BitLogin's signer wasn't found".
        const asking = await context.newPage();
        await asking.goto(`https://${PORTAL_HOST}/#ask-own`);
        await asking.frameLocator("#panel").locator("#signin").waitFor({ state: "visible", timeout: 60_000 });
        expect(await asking.frameLocator("#panel").locator("#ended").isVisible()).toBe(false);
        await asking.close();

        // The portal shows BitLogin's panel: it says this is a guest, and how long a guest lasts here.
        const portal = await context.newPage();
        await portal.goto(`https://${PORTAL_HOST}/`);
        const panel = portal.frameLocator("#panel");
        await panel.locator("#guest").waitFor({ state: "visible", timeout: 60_000 }).catch(async (err) => {
          const f = portal.frames().find((x) => x.url().includes("/connect/panel/"));
          throw new Error(`no guest line. Panel: ${f ? (await f.evaluate(() => document.body.innerText.replace(/\s+/gu, " ").slice(0, 500)).catch((e) => String(e))) : "no frame"} | said: ${JSON.stringify(await portal.evaluate(() => (window as any).said.map((m: any) => m.t)))} | ${(err as Error).message.slice(0, 50)}`);
        });
        expect(await panel.locator("#guest-said").textContent()).toBe("You're a guest, and this browser may forget you. Make this your account to keep your name and your things.");
        expect(await panel.locator("#guest-secure").textContent()).toBe("Make this your account");

        // In Brave, which forgets a framed site's storage when it closes: said so, always, to a guest.
        await context.addInitScript(() => {
          if (location.hostname === "signin.bitlogin-test.example") Object.defineProperty(navigator, "brave", { value: { isBrave: () => Promise.resolve(true) } });
        });
        await portal.reload();
        await panel.locator("#guest").waitFor({ state: "visible", timeout: 60_000 }).catch(async (err) => {
          const f = portal.frames().find((x) => x.url().includes("/connect/panel/"));
          throw new Error(`no guest line after reload. Panel: ${f ? (await f.evaluate(() => document.body.innerText.replace(/\s+/gu, " ").slice(0, 500) + " | brave:" + typeof (navigator as any).brave).catch((e) => String(e))) : "no frame"} | ${(err as Error).message.slice(0, 50)}`);
        });

        // Secured: a login name, a generated password, the phrase written down. The same key: every world keeps who
        // they are, and is told it is no longer a guest.
        await shownLongEnough(portal);
        await panel.locator("#guest-secure").click();
        let widget = panel.locator("#account-slot bitlogin-auth");
        await widget.locator('form[data-form="create-name"]').waitFor({ timeout: 30_000 });
        expect(await widget.locator("h1, h2").first().textContent()).toContain("Make this your account");

        // Or opened by the client on it, from a press there: the panel's "secure" mode. A new tab, so nothing the
        // panel resumes from its last showing puts it there: only the mode.
        await portal.close();
        const securing = await context.newPage();
        await securing.goto(`https://${PORTAL_HOST}/#secure`);
        widget = securing.frameLocator("#panel").locator("#account-slot bitlogin-auth");
        await widget.locator('form[data-form="create-name"]').waitFor({ timeout: 60_000 });
        expect(await widget.locator("h1, h2").first().textContent()).toContain("Make this your account");
        // A press in the panel's first moments after it is shown is ignored (§SW19.8).
        await shownLongEnough(securing);
        await startPasswordSignUp(widget, `guest-${Date.now().toString(36)}`);
        await widget.locator(".phrase-word").first().waitFor({ timeout: 90_000 }).catch(async (err) => {
          const said = (await widget.evaluate((e) => (e as HTMLElement).shadowRoot?.textContent ?? "").catch(() => "")) as string;
          throw new Error(`No phrase. The widget said: ${said.replace(/\s+/gu, " ").slice(0, 600)} | ${(err as Error).message.slice(0, 50)}`);
        });
        await completeRecoveryCeremony(widget);
        await widget.locator(".pubkey").waitFor({ timeout: 120_000 });
        expect(await securing.frameLocator("#panel").locator("#guest").isVisible()).toBe(false);
        const two = await world(`gp2.${DOMAIN}`);
        await two.page.waitForFunction(() => (window as any).heard.some((m: any) => m.data?.t === "state" && m.data.unlocked), null, { timeout: 30_000 });
        const after = await two.ask({ t: "state" });
        expect(after).toMatchObject({ unlocked: true, pubkey: guest });
        expect(after.guest).toBeUndefined();
        // Opened on "secure" with no guest kept any more: the account page, nothing to secure.
        await securing.goto(`https://${PORTAL_HOST}/#secure`);
        await securing.frameLocator("#panel").locator("#account").waitFor({ state: "visible", timeout: 60_000 });
        expect(await securing.frameLocator("#panel").locator("#guest").isVisible()).toBe(false);
        // Its bag is still its own to write: now as an account, which a world asks for at first use.
        expect((await two.ask({ t: "sign", event: { kind: 1, content: "secured", tags: [] } })).event?.pubkey).toBe(guest);
      } finally {
        await browser.close();
        for (const t of tlsServers) t.close();
        rmSync(certDir, { recursive: true, force: true });
        await Promise.all(upstreams.map((u) => u.close()));
      }
    },
    600_000
  );

  it(
    "a guest made at BitPortal's old address is carried to bitportal.network as the same guest, at a desk and on a phone, by BitLogin's own frames (site-family.md)",
    async () => {
      // BitPortal's pages, its old portal and its new one, and worlds under each: a page with BitLogin's signer frame,
      // as BitPortal's /carry/ pages carry the one-time key and the sealed box between them.
      const page_ = `<!doctype html><meta charset="utf-8"><title>a page</title>
<iframe id="signer" src="${origin}/signer/index.html" style="width:1px;height:1px;border:0;position:absolute;left:-9px"></iframe>
<script type="module">
  const SIGNIN = "${origin}";
  const frame = document.getElementById("signer");
  window.heard = [];
  addEventListener("message", (e) => window.heard.push({ origin: e.origin, data: e.data }));
  window.ask = (message, wait = 8000) => new Promise((done) => {
    const id = "q" + Math.random().toString(36).slice(2, 8);
    const on = (e) => { if (e.source === frame.contentWindow && e.origin === SIGNIN && e.data && e.data.id === id) { removeEventListener("message", on); done(e.data); } };
    addEventListener("message", on);
    frame.contentWindow.postMessage({ nswp: "nswp-signer", v: 1, id, ...message }, SIGNIN);
    setTimeout(() => done({ t: "no answer" }), wait);
  });
</script>`;
      const browser = await playwright!.chromium.launch({ args: ["--disable-features=LocalNetworkAccessChecks"] });
      try {
        // A desk, and a phone (mobile emulation: its screen, touch and user agent). Each its own browser storage.
        for (const [label, options] of [["desk", {}], ["phone", playwright!.devices["Pixel 7"]]] as const) {
          const context = await browser.newContext(options);
          await context.route(/^https:\/\/([a-z0-9]+\.)?(bitblocks|bitportal)\.network\//u, (route) =>
            route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", headers: { "cache-control": "no-store" }, body: page_ })
          );
          const at = async (host: string) => {
            const page = await context.newPage();
            await page.goto(`https://${host}/`);
            await page.waitForFunction(() => (window as any).heard.some((m: any) => m.data?.t === "ready"), null, { timeout: 30_000 });
            return { page, ask: (message: Record<string, unknown>) => page.evaluate((m) => (window as any).ask(m), message) as Promise<Record<string, any>> };
          };
          // A guest made at the old portal.
          const old = await at("portal.bitblocks.network");
          const made = await old.ask({ t: "want", family: "https://*.bitblocks.network", guest: true });
          expect(made, label).toMatchObject({ unlocked: true, guest: true });
          const guest = made.pubkey as string;
          // The new portal: BitLogin's frame there is empty (a browser keeps it by the top site), and makes a one-time key.
          const fresh = await at("bitportal.network");
          const ready = await fresh.ask({ t: "carryReady" });
          expect(ready, label).toMatchObject({ t: "carryTo" });
          expect(ready.to, label).toMatch(/^[0-9a-f]{64}$/u);
          // A world can't ask either side: only BitPortal's exact addresses.
          expect(await (await at("gw1.bitblocks.network")).ask({ t: "carrySeal", to: ready.to }), label).toMatchObject({ t: "refused", why: "address" });
          expect(await (await at("gw1.bitportal.network")).ask({ t: "carryReady" }), label).toMatchObject({ t: "refused", why: "address" });
          // The old side seals the guest to that key. The box says nothing of the phrase.
          const box = await old.ask({ t: "carrySeal", to: ready.to });
          expect(box, label).toMatchObject({ t: "carrySealed" });
          expect(Object.keys(box.sealed).sort(), label).toEqual(["payload", "senderPublicKey"]);
          // At most once a minute.
          expect(await old.ask({ t: "carrySeal", to: ready.to }), label).toMatchObject({ t: "refused", why: "slow" });
          // The new side opens it and keeps the guest: the same key, so the same name and the same bag.
          expect(await fresh.ask({ t: "carryOpen", sealed: box.sealed }), label).toMatchObject({ t: "carried", pubkey: guest });
          expect(await fresh.ask({ t: "want", family: "https://*.bitportal.network", guest: true }), label).toMatchObject({ unlocked: true, guest: true, pubkey: guest });
          // And in a world of the new family, the same guest.
          expect(await (await at("gw2.bitportal.network")).ask({ t: "want", family: "https://*.bitportal.network", guest: true }), label).toMatchObject({ guest: true, pubkey: guest });
          // The one-time key is gone: the same box can't be opened again. And nothing is written over the guest now here.
          expect(await fresh.ask({ t: "carryOpen", sealed: box.sealed }), label).toMatchObject({ t: "refused", why: "expired" });
          expect(await fresh.ask({ t: "carryReady" }), label).toMatchObject({ t: "refused", why: "taken" });
          // The old guest is kept: nothing is lost if a carry stops halfway.
          expect(await old.ask({ t: "want", family: "https://*.bitblocks.network", guest: true }), label).toMatchObject({ guest: true, pubkey: guest });
          await context.close();
        }
      } finally {
        await browser.close();
      }
    },
    240_000
  );

  it(
    "a guest is carried from the old portal, BitLogin at bitlogin.network, to bitportal.network with BitLogin at login.bitportal.network (the shell switch, 2026-12-09)",
    async () => {
      // After the switch, the new portal and its worlds frame BitLogin at login.bitportal.network, while the old portal
      // still frames bitlogin.network. The carry is between BitLogin's frames under the two portals, whichever of
      // BitLogin's two addresses each frame is at. Both are the built pages, with the live headers, at their real names.
      const pageAt = (signer: string) => `<!doctype html><meta charset="utf-8"><title>a page</title>
<iframe id="signer" src="${signer}/signer/" style="width:1px;height:1px;border:0;position:absolute;left:-9px"></iframe>
<script type="module">
  const SIGNIN = "${signer}";
  const frame = document.getElementById("signer");
  window.heard = [];
  addEventListener("message", (e) => window.heard.push({ origin: e.origin, data: e.data }));
  window.ask = (message, wait = 8000) => new Promise((done) => {
    const id = "q" + Math.random().toString(36).slice(2, 8);
    const on = (e) => { if (e.source === frame.contentWindow && e.origin === SIGNIN && e.data && e.data.id === id) { removeEventListener("message", on); done(e.data); } };
    addEventListener("message", on);
    frame.contentWindow.postMessage({ nswp: "nswp-signer", v: 1, id, ...message }, SIGNIN);
    setTimeout(() => done({ t: "no answer" }), wait);
  });
</script>`;
      const OLD_AT = "https://bitlogin.network";
      const NEW_AT = "https://login.bitportal.network";
      const relayList = relays.map((r) => r.url).join(",");
      const browser = await playwright!.chromium.launch({ args: ["--disable-features=LocalNetworkAccessChecks"] });
      try {
        for (const [label, options] of [["desk", {}], ["phone", playwright!.devices["Pixel 7"]]] as const) {
          const context = await browser.newContext(options);
          await context.route(/^https:\/\/([a-z0-9]+\.)?(bitblocks|bitportal|bitlogin)\.network\//u, async (route) => {
            const url = new URL(route.request().url());
            if (url.origin === OLD_AT || url.origin === NEW_AT) {
              const relative = url.pathname.endsWith("/") ? `${url.pathname}index.html` : url.pathname;
              const file = join(DIST, normalize(relative).replace(/^(\.\.[/\\])+/u, ""));
              if (!existsSync(file)) return route.fulfill({ status: 404, body: "" });
              let body: string | Buffer = await readFile(file);
              if (relative.endsWith(".html")) body = body.toString("utf8").replace('<html lang="en">', `<html lang="en" data-vault-relays="${relayList}" data-discovery-relays="${relayList}">`);
              return route.fulfill({ status: 200, headers: { ...liveHeaders(url.pathname), "content-type": MIME[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" }, body });
            }
            // The old family's pages frame bitlogin.network; the new family's, login.bitportal.network.
            return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", headers: { "cache-control": "no-store" }, body: pageAt(url.hostname.endsWith("bitblocks.network") ? OLD_AT : NEW_AT) });
          });
          const at = async (host: string) => {
            const page = await context.newPage();
            await page.goto(`https://${host}/`);
            await page.waitForFunction(() => (window as any).heard.some((m: any) => m.data?.t === "ready"), null, { timeout: 30_000 });
            return { page, ask: (message: Record<string, unknown>) => page.evaluate((m) => (window as any).ask(m), message) as Promise<Record<string, any>> };
          };
          const old = await at("portal.bitblocks.network");
          const made = await old.ask({ t: "want", family: "https://*.bitblocks.network", guest: true });
          expect(made, label).toMatchObject({ unlocked: true, guest: true });
          const guest = made.pubkey as string;
          // The new portal's frame, at the other address: empty, and makes a one-time key.
          const fresh = await at("bitportal.network");
          const ready = await fresh.ask({ t: "carryReady" });
          expect(ready, label).toMatchObject({ t: "carryTo" });
          // Still only BitPortal's exact addresses, at either of BitLogin's.
          expect(await (await at("gw1.bitblocks.network")).ask({ t: "carrySeal", to: ready.to }), label).toMatchObject({ t: "refused", why: "address" });
          expect(await (await at("gw1.bitportal.network")).ask({ t: "carryReady" }), label).toMatchObject({ t: "refused", why: "address" });
          const box = await old.ask({ t: "carrySeal", to: ready.to });
          expect(box, label).toMatchObject({ t: "carrySealed" });
          expect(await fresh.ask({ t: "carryOpen", sealed: box.sealed }), label).toMatchObject({ t: "carried", pubkey: guest });
          // The same guest at the new portal, and in its worlds, by BitLogin at login.bitportal.network.
          expect(await fresh.ask({ t: "want", family: "https://*.bitportal.network", guest: true }), label).toMatchObject({ unlocked: true, guest: true, pubkey: guest });
          expect(await (await at("gw2.bitportal.network")).ask({ t: "want", family: "https://*.bitportal.network", guest: true }), label).toMatchObject({ guest: true, pubkey: guest });
          // The old guest is kept.
          expect(await old.ask({ t: "want", family: "https://*.bitblocks.network", guest: true }), label).toMatchObject({ guest: true, pubkey: guest });
          await context.close();
        }
      } finally {
        await browser.close();
      }
    },
    240_000
  );

  it(
    "a bitblocks.network world and a bitportal.network world are the same guest: the owner's two families are one place (2026-12-09)",
    async () => {
      const worldPage = `<!doctype html><meta charset="utf-8"><title>a world</title>
<iframe id="signer" src="${origin}/signer/index.html" style="width:1px;height:1px;border:0;position:absolute;left:-9px"></iframe>
<script type="module">
  const SIGNIN = "${origin}";
  const frame = document.getElementById("signer");
  window.heard = [];
  addEventListener("message", (e) => window.heard.push({ origin: e.origin, data: e.data }));
  window.ask = (message, wait = 6000) => new Promise((done) => {
    const id = "q" + Math.random().toString(36).slice(2, 8);
    const on = (e) => { if (e.source === frame.contentWindow && e.origin === SIGNIN && e.data && e.data.id === id) { removeEventListener("message", on); done(e.data); } };
    addEventListener("message", on);
    frame.contentWindow.postMessage({ nswp: "nswp-signer", v: 1, id, ...message }, SIGNIN);
    setTimeout(() => done({ t: "no answer" }), wait);
  });
</script>`;
      // BitPortal's shell, with a world inside it: the shell is the top site, so the world's BitLogin frame shares one store.
      const shellPage = (world: string) => `<!doctype html><meta charset="utf-8"><title>shell</title><iframe id="world" src="${world}" style="width:800px;height:500px;border:0"></iframe>`;
      const browser = await playwright!.chromium.launch({ args: ["--disable-features=LocalNetworkAccessChecks"] });
      try {
        const context = await browser.newContext();
        await context.route(/^https:\/\/([a-z0-9]+\.)?(bitblocks|bitportal|other-test)\.(network|example)\//u, (route) => {
          const url = new URL(route.request().url());
          const body = url.hostname === "portal.bitblocks.network" ? shellPage(url.searchParams.get("w") ?? "") : worldPage;
          return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", headers: { "cache-control": "no-store" }, body });
        });
        const inShell = async (world: string, family: string) => {
          const page = await context.newPage();
          await page.goto(`https://portal.bitblocks.network/?w=${encodeURIComponent(`https://${world}/`)}`);
          const frame = (await (await page.waitForSelector("#world")).contentFrame())!;
          await frame.waitForFunction(() => (window as any).heard?.some((m: any) => m.data?.t === "ready"), null, { timeout: 30_000 });
          const answer = (await frame.evaluate((f) => (window as any).ask({ t: "want", family: f, guest: true }), family)) as Record<string, any>;
          await page.close();
          return answer;
        };
        const blocks = await inShell("ga.bitblocks.network", "https://*.bitblocks.network");
        expect(blocks).toMatchObject({ unlocked: true, guest: true });
        // A world of the other family, in the same shell: the same guest, so the same name, colour and bag.
        expect(await inShell("ga.bitportal.network", "https://*.bitportal.network")).toMatchObject({ unlocked: true, guest: true, pubkey: blocks.pubkey });
        expect(await inShell("gb.bitblocks.network", "https://*.bitblocks.network")).toMatchObject({ guest: true, pubkey: blocks.pubkey });
        // A family that isn't the owner's: never that guest.
        const elsewhere = await inShell("ga.other-test.example", "https://*.other-test.example");
        expect(elsewhere.pubkey).not.toBe(blocks.pubkey);
      } finally {
        await browser.close();
      }
    },
    180_000
  );

  it(
    "a visitor who arrives signed out is a guest account at once, the same guest in every world of the family (guest-accounts.md)",
    async () => {
      const FAMILY = "https://*.bitblocks.network";
      const worldPage = `<!doctype html><meta charset="utf-8"><title>a world</title>
<iframe id="signer" src="${origin}/signer/index.html" style="width:1px;height:1px;border:0;position:absolute;left:-9px"></iframe>
<button id="open">Sign in with BitLogin</button>
<script type="module">
  const SIGNIN = "${origin}";
  const frame = document.getElementById("signer");
  window.heard = [];
  addEventListener("message", (e) => window.heard.push({ origin: e.origin, data: e.data }));
  document.getElementById("open").onclick = () => { window.popup = window.open(SIGNIN + "/connect/index.html", "bitlogin-connect", "popup,width=460,height=660"); };
  window.ask = (message, wait = 4000) => new Promise((done) => {
    const id = "q" + Math.random().toString(36).slice(2, 8);
    const on = (e) => { if (e.source === frame.contentWindow && e.origin === SIGNIN && e.data && e.data.id === id) { removeEventListener("message", on); done(e.data); } };
    addEventListener("message", on);
    frame.contentWindow.postMessage({ nswp: "nswp-signer", v: 1, id, ...message }, SIGNIN);
    setTimeout(() => done({ t: "no answer" }), wait);
  });
</script>`;
      const appPage = `<!doctype html><meta charset="utf-8"><title>an application</title>
<script type="module">
  import { createBitLoginClient } from "/vendor/bitlogin/bitlogin-client.js";
  window.bl = createBitLoginClient({ at: "${origin}", family: "${FAMILY}", guest: true, permissions: { name: "Portal test", sign: [1, 37308], read: [37308] } });
  window.isReady = window.bl.ready();
</script>`;
      // The sign-in address is this machine's, and the worlds' pages "public": Chromium's check on a public page reaching
      // a local one would block BitLogin's frame. The real addresses are both public; the check is off for the test.
      const browser = await playwright!.chromium.launch({ args: ["--disable-features=LocalNetworkAccessChecks"] });
      const routed = async (context: import("playwright").BrowserContext) =>
        context.route(/^https:\/\/[a-z0-9]+\.(bitblocks\.network|other-test\.example)\//u, async (route) => {
          const url = new URL(route.request().url());
          if (url.pathname.startsWith("/vendor/")) {
            const file = join(DIST, normalize(url.pathname).replace(/^(\.\.[/\\])+/u, ""));
            return route.fulfill({ status: 200, contentType: "text/javascript; charset=utf-8", body: await readFile(file) });
          }
          return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", headers: { "cache-control": "no-store" }, body: url.hostname.startsWith("gapp") || url.hostname === "portal.bitblocks.network" ? appPage : worldPage });
        });
      const world = async (context: import("playwright").BrowserContext, host: string) => {
        const page = await context.newPage();
        await page.goto(`https://${host}/`);
        await page.waitForFunction(() => (window as any).heard.some((m: any) => m.data?.t === "ready"), null, { timeout: 30_000 }).catch(async (err) => {
          throw new Error(`${host}: no ready. Heard: ${JSON.stringify(await page.evaluate(() => (window as any).heard).catch(() => "?")).slice(0, 400)} | ${(err as Error).message.slice(0, 60)}`);
        });
        const ask = (message: Record<string, unknown>) => page.evaluate((m) => (window as any).ask(m), message) as Promise<Record<string, any>>;
        return { page, ask };
      };
      try {
        // Nobody signed in anywhere in this browser.
        const context = await browser.newContext();
        await routed(context);
        const one = await world(context, "g1.bitblocks.network");
        expect(await one.ask({ t: "state" })).toMatchObject({ unlocked: false });
        // Asked for, with the family: made at once, with nothing pressed and no window.
        const made = await one.ask({ t: "want", family: FAMILY, guest: true });
        expect(made).toMatchObject({ t: "state", familyTaken: true, guestTaken: true, unlocked: true, guest: true });
        const guest = made.pubkey as string;
        expect(guest).toMatch(/^[0-9a-f]{64}$/u);
        // No window was opened: the world's own page is the only one.
        expect(context.pages().length).toBe(1);
        // A note, with no press; and nothing beyond. Not its bag whole: that is BitPortal's own address's alone
        // (docs/bag-add.md), and a world puts one thing in with bagAdd.
        expect((await one.ask({ t: "sign", event: { kind: 1, content: "hello", tags: [] } })).t).toBe("signed");
        for (const event of [{ kind: 37308, content: "{}", tags: [["d", "bag"]] }, { kind: 37308, content: "{}", tags: [["d", "other"]] }, { kind: 0, content: "{}", tags: [] }, { kind: 3, content: "", tags: [] }]) {
          expect((await one.ask({ t: "sign", event })).t, JSON.stringify(event.tags)).toBe("refused");
        }
        // The pass a world gets says it is a guest.
        const passed = await one.ask({ t: "pass", session: getPublicKeyHex(generatePrivateKey()) });
        expect(passed.t).toBe("signed");
        expect(verifyNostrEvent(passed.event)).toBe(true);
        expect(passed.event.tags).toContainEqual(["nswp:guest", "1"]);

        // Another world of the family, that never asked: the same guest.
        const two = await world(context, "g2.bitblocks.network");
        await two.page.waitForFunction(() => (window as any).heard.some((m: any) => m.data?.t === "state" && m.data.unlocked), null, { timeout: 30_000 });
        expect(await two.ask({ t: "state" })).toMatchObject({ unlocked: true, guest: true, pubkey: guest });
        // A world's sign-out doesn't end the guest: loaded again, it is still the same guest.
        expect(await two.ask({ t: "lock" })).toMatchObject({ unlocked: false });
        await two.page.reload();
        await two.page.waitForFunction(() => typeof (window as any).ask === "function");
        expect(await two.ask({ t: "state" })).toMatchObject({ unlocked: true, guest: true, pubkey: guest });

        // A family BitLogin doesn't know: no guest.
        const elsewhere = await world(context, "g3.other-test.example");
        expect(await elsewhere.ask({ t: "want", family: "https://*.other-test.example", guest: true })).toMatchObject({ familyTaken: false, guestTaken: false, unlocked: false });

        // An application, through the client: told it is the guest, and handed the guest's pass, which says so.
        const app = await context.newPage();
        await app.goto("https://gapp1.bitblocks.network/");
        expect(await app.evaluate(() => (window as any).isReady)).toMatchObject({ guest: true, pubkey: guest, familyTaken: true });
        // Not signed in, and allowed nothing: never "you allowed this before, for less".
        expect(await app.evaluate(() => (window as any).isReady)).not.toHaveProperty("needsMore");
        const appPass = (await app.evaluate((s) => (window as any).bl.roomPass(s), getPublicKeyHex(generatePrivateKey()))) as NostrEvent;
        expect(appPass).toMatchObject({ kind: 27300, pubkey: guest });
        expect(appPass.tags).toContainEqual(["nswp:origin", "https://gapp1.bitblocks.network"]);
        expect(appPass.tags).toContainEqual(["nswp:guest", "1"]);
        // An application elsewhere in the family is not BitPortal: no bag whole there either.
        await expect(app.evaluate(() => (window as any).bl.signEvent({ kind: 37308, content: "", tags: [["d", "bag"]] }))).rejects.toThrow();
        // BitPortal's own address, the family's own client: the guest's bag, whole, with no press.
        const portal = await context.newPage();
        await portal.goto("https://portal.bitblocks.network/");
        expect(await portal.evaluate(() => (window as any).isReady)).toMatchObject({ guest: true, pubkey: guest });
        const bag = (await portal.evaluate(() => (window as any).bl.signEvent({ kind: 37308, content: "", tags: [["d", "bag"], ["a", `37303:${"a".repeat(64)}:lantern`]] }))) as NostrEvent;
        expect(bag).toMatchObject({ kind: 37308, pubkey: guest });
        expect(verifyNostrEvent(bag)).toBe(true);
        await context.close();

        // A browser where an account was allowed for the family: the account wins, and no guest is made.
        const second = await browser.newContext();
        await routed(second);
        const cdp = await second.newCDPSession(await second.newPage());
        await cdp.send("WebAuthn.enable");
        await cdp.send("WebAuthn.addVirtualAuthenticator", {
          options: { protocol: "ctap2", ctap2Version: "ctap2_1", transport: "internal", hasResidentKey: true, hasUserVerification: true, hasPrf: true, isUserVerified: true, automaticPresenceSimulation: true }
        });
        const account = second.pages()[0]!;
        await account.goto(`${origin}/demo.html`, { waitUntil: "domcontentloaded" });
        const widget = account.locator("bitlogin-auth");
        await widget.locator('[data-action="toggle-more"]').waitFor({ timeout: 30_000 });
        if ((await widget.locator('[data-action="goto-passkey"]').count()) === 0) await widget.locator('[data-action="toggle-more"]').click();
        await widget.locator('[data-action="goto-passkey"]').click();
        await widget.locator('[data-action="passkey-register"]').click();
        await widget.locator('[data-action="passkey-new"]').waitFor({ timeout: 30_000 });
        await widget.locator('[data-action="passkey-new"]').click();
        await completeRecoveryCeremony(widget);
        await widget.locator(".pubkey").waitFor({ timeout: 60_000 });
        const me = (await account.evaluate(() => window.bitlogin?.activeSession()))!.publicKey;
        const a = await world(second, "g4.bitblocks.network");
        expect(await a.ask({ t: "want", family: FAMILY })).toMatchObject({ familyTaken: true });
        const [popup] = await Promise.all([second.waitForEvent("page"), a.page.click("#open")]);
        await popup.locator("#allow-family").waitFor({ state: "visible", timeout: 30_000 });
        await popup.waitForTimeout(1000);
        await popup.locator("#allow-family").click();
        await a.page.waitForFunction(() => (window as any).heard.some((m: any) => m.data?.t === "state" && m.data.unlocked), null, { timeout: 30_000 });
        const b = await world(second, "g5.bitblocks.network");
        const asked = await b.ask({ t: "want", family: FAMILY, guest: true });
        expect(asked).toMatchObject({ unlocked: true, pubkey: me, guestTaken: false });
        expect(asked.guest).toBeUndefined();
      } finally {
        await browser.close();
      }
    },
    600_000
  );

  it(
    "an application that asks for its family through the client is offered both at once: its own set, and the family's note and reaction (site-family.md SF5a)",
    async () => {
      const FAMILY = "https://*.bitblocks.network";
      // An application's page: BitLogin's own client library, asking for its set and for its family.
      const appPage = `<!doctype html><meta charset="utf-8"><title>an application</title><button id="open">Sign in</button>
<script type="module">
  import { createBitLoginClient } from "/vendor/bitlogin/bitlogin-client.js";
  window.bl = createBitLoginClient({ at: "${origin}", family: "${FAMILY}", permissions: { name: "Portal test", sign: [1, 30078], appData: ["portaltest/"], read: [30078] } });
  window.attempt = async (method, ...args) => {
    try { return { ok: true, value: await window.bl[method](...args) }; } catch (err) { return { ok: false, name: err.name }; }
  };
  document.getElementById("open").onclick = () => { window.signedIn = window.bl.signIn(); };
  window.isReady = window.bl.ready();
</script>`;
      // A world's page of the same family, with BitLogin's signer in it.
      const worldPage = `<!doctype html><meta charset="utf-8"><title>a world</title>
<iframe id="signer" src="${origin}/signer/index.html" style="width:1px;height:1px;border:0;position:absolute;left:-9px"></iframe>
<script type="module">
  const SIGNIN = "${origin}";
  const frame = document.getElementById("signer");
  window.heard = [];
  addEventListener("message", (e) => window.heard.push({ origin: e.origin, data: e.data }));
  window.ask = (message, wait = 2500) => new Promise((done) => {
    const id = "q" + Math.random().toString(36).slice(2, 8);
    const on = (e) => { if (e.source === frame.contentWindow && e.origin === SIGNIN && e.data && e.data.id === id) { removeEventListener("message", on); done(e.data); } };
    addEventListener("message", on);
    frame.contentWindow.postMessage({ nswp: "nswp-signer", v: 1, id, ...message }, SIGNIN);
    setTimeout(() => done({ t: "no answer" }), wait);
  });
</script>`;
      const browser = await playwright!.chromium.launch();
      /** A browser with its own account; pages under bitlogin's known family answered here, nothing asked of the real ones. */
      const newBrowser = async () => {
        const context = await browser.newContext();
        await context.route(/^https:\/\/ff(app|w)[0-9]\.bitblocks\.network\//u, async (route) => {
          const url = new URL(route.request().url());
          if (url.pathname.startsWith("/vendor/")) {
            const file = join(DIST, normalize(url.pathname).replace(/^(\.\.[/\\])+/u, ""));
            return route.fulfill({ status: 200, contentType: "text/javascript; charset=utf-8", body: await readFile(file) });
          }
          return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", headers: { "cache-control": "no-store" }, body: url.hostname.startsWith("ffapp") ? appPage : worldPage });
        });
        const cdp = await context.newCDPSession(await context.newPage());
        await cdp.send("WebAuthn.enable");
        await cdp.send("WebAuthn.addVirtualAuthenticator", {
          options: { protocol: "ctap2", ctap2Version: "ctap2_1", transport: "internal", hasResidentKey: true, hasUserVerification: true, hasPrf: true, isUserVerified: true, automaticPresenceSimulation: true }
        });
        const account = context.pages()[0]!;
        await account.goto(`${origin}/demo.html`, { waitUntil: "domcontentloaded" });
        const widget = account.locator("bitlogin-auth");
        await widget.locator('[data-action="toggle-more"]').waitFor({ timeout: 30_000 });
        if ((await widget.locator('[data-action="goto-passkey"]').count()) === 0) await widget.locator('[data-action="toggle-more"]').click();
        await widget.locator('[data-action="goto-passkey"]').click();
        await widget.locator('[data-action="passkey-register"]').click();
        await widget.locator('[data-action="passkey-new"]').waitFor({ timeout: 30_000 });
        await widget.locator('[data-action="passkey-new"]').click();
        await completeRecoveryCeremony(widget);
        await widget.locator(".pubkey").waitFor({ timeout: 60_000 });
        const me = (await account.evaluate(() => window.bitlogin?.activeSession()))!.publicKey;
        return { context, widget, me };
      };
      const app = async (context: Awaited<ReturnType<typeof newBrowser>>["context"], n: number) => {
        const page = await context.newPage();
        await page.goto(`https://ffapp${n}.bitblocks.network/`);
        const state = (await page.evaluate(() => (window as any).isReady)) as Record<string, unknown>;
        const attempt = (method: string, ...args: unknown[]) => page.evaluate(([m, a]) => (window as any).attempt(m, ...(a as unknown[])), [method, args] as const) as Promise<{ ok: boolean; value?: any; name?: string }>;
        const window_ = async () => {
          const [popup] = await Promise.all([context.waitForEvent("page"), page.click("#open")]);
          return popup;
        };
        return { page, state, attempt, window: window_ };
      };
      const world = async (context: Awaited<ReturnType<typeof newBrowser>>["context"], n: number) => {
        const page = await context.newPage();
        await page.goto(`https://ffw${n}.bitblocks.network/`);
        await page.waitForFunction(() => (window as any).heard.some((m: any) => m.data?.t === "ready"), null, { timeout: 30_000 });
        const ask = (message: Record<string, unknown>) => page.evaluate((m) => (window as any).ask(m), message) as Promise<Record<string, any>>;
        return { page, ask };
      };
      try {
        const { context, me } = await newBrowser();

        // The client asked for its family, and the signer took it: said in the client's state before any window.
        const one = await app(context, 1);
        expect(one.state).toMatchObject({ signedIn: false, canAsk: true, familyTaken: true });
        const first = await one.window();
        await first.locator("#allow-app").waitFor({ state: "visible", timeout: 30_000 });
        // Its own set, as today, and the family line beside it.
        expect(await first.locator("#app-site").textContent()).toBe("https://ffapp1.bitblocks.network");
        expect(await first.locator("#app-family").isVisible()).toBe(true);
        expect(await first.locator("#app-family-domain").textContent()).toBe("bitblocks.network");
        expect(await first.locator("#allow-app-family").textContent()).toBe("Stay signed in at every bitblocks.network site");
        expect(await first.locator("#allow-app").textContent()).toBe("Just this one");
        await first.waitForTimeout(1000);
        await first.locator("#allow-app-family").click();
        expect(await one.page.evaluate(() => (window as any).signedIn)).toBe(true);
        // The application has what it asked for, at its own address.
        const kept = await one.attempt("signEvent", { kind: 30078, content: "{}", tags: [["d", "portaltest/x"]] });
        expect(kept.ok).toBe(true);
        expect(kept.value).toMatchObject({ kind: 30078, pubkey: me });

        // Another world of the family: signed in with nothing pressed, for a note and a reaction, and nothing of the
        // application's set: its kinds never reach the family.
        const w = await world(context, 1);
        await w.page.waitForFunction(() => (window as any).heard.some((m: any) => m.data?.t === "state" && m.data.unlocked), null, { timeout: 30_000 });
        expect(await w.ask({ t: "state" })).toMatchObject({ unlocked: true, pubkey: me });
        expect((await w.ask({ t: "sign", event: { kind: 1, content: "from a world", tags: [] } })).t).toBe("signed");
        for (const kind of [0, 3, 30078]) expect((await w.ask({ t: "sign", event: { kind, content: "{}", tags: [["d", "portaltest/x"]] } })).t, String(kind)).toBe("refused");

        // Signing out at the application signs out of the family too.
        await one.attempt("signOut");
        await w.page.reload();
        await w.page.waitForFunction(() => typeof (window as any).ask === "function");
        expect(await w.ask({ t: "state" })).toMatchObject({ unlocked: false });

        // "Just this one" at another application of the family: its own set alone; the line isn't shown at the next.
        const two = await app(context, 2);
        const second = await two.window();
        await second.locator("#allow-app").waitFor({ state: "visible", timeout: 30_000 });
        expect(await second.locator("#app-family").isVisible()).toBe(true);
        await second.waitForTimeout(1000);
        await second.locator("#allow-app").click();
        expect(await two.page.evaluate(() => (window as any).signedIn)).toBe(true);
        const w2 = await world(context, 2);
        expect(await w2.ask({ t: "state" })).toMatchObject({ unlocked: false });
        const three = await app(context, 3);
        const third = await three.window();
        await third.locator("#allow-app").waitFor({ state: "visible", timeout: 30_000 });
        expect(await third.locator("#app-family").isVisible()).toBe(false);
        expect(await third.locator("#allow-app-family").isVisible()).toBe(false);
        expect(await third.locator("#allow-app").textContent()).toBe("Allow");
        await third.close();

        // With the lock on (another browser, nothing declined there): no family line, only the application's Allow.
        const locked = await newBrowser();
        await locked.widget.locator('[data-action="goto-lock-settings"]').click();
        await locked.widget.locator('form[data-form="lock-enable"] input[name="newLockPin"]').fill("246810");
        await locked.widget.locator('form[data-form="lock-enable"] input[name="newLockPinAgain"]').fill("246810");
        await locked.widget.locator('form[data-form="lock-enable"] button[type="submit"]').click();
        await locked.widget.locator('[data-action="lock-off"]').waitFor({ timeout: 60_000 });
        // Turned on, the lock is open in this browser for now (the lock-keeper, docs/storage-access.md SA-D5): Lock
        // now is what locks it, here and in every other BitLogin page.
        await locked.widget.locator('[data-action="goto-dashboard"]').first().click();
        await locked.widget.locator('[data-action="lock-now"]').click();
        await locked.widget.locator('form[data-form="lock-open"]').waitFor({ timeout: 30_000 });
        const four = await app(locked.context, 4);
        const fourth = await four.window();
        await fourth.locator("#unlock").waitFor({ state: "visible", timeout: 30_000 });
        await fourth.locator("#unlock-pin").fill("246810");
        await fourth.locator("#unlock-go").click();
        await fourth.locator("#allow-app").waitFor({ state: "visible", timeout: 60_000 });
        expect(await fourth.locator("#app-family").isVisible()).toBe(false);
        expect(await fourth.locator("#allow-app-family").isVisible()).toBe(false);
        expect(await fourth.locator("#allow-app").textContent()).toBe("Allow");
      } finally {
        await browser.close();
      }
    },
    600_000
  );

  it(
    "a world that asks for its family at its first sign-in is offered it there, for a family BitLogin knows (site-family.md SF4a)",
    async () => {
      // Sites under bitblocks.network, a family BitLogin knows. Nothing is asked of the real addresses: the browser's
      // requests for these pages are answered here.
      const sitePage = `<!doctype html><meta charset="utf-8"><title>a world</title><button id="open">Sign in with BitLogin</button>
<iframe id="signer" src="${origin}/signer/index.html" style="width:1px;height:1px;border:0;position:absolute;left:-9px"></iframe>
<script type="module">
  const SIGNIN = "${origin}";
  const frame = document.getElementById("signer");
  window.heard = [];
  addEventListener("message", (e) => window.heard.push({ origin: e.origin, data: e.data }));
  document.getElementById("open").onclick = () => { window.popup = window.open(SIGNIN + "/connect/index.html", "bitlogin-connect", "popup,width=460,height=660"); };
  window.ask = (message, wait = 2500) => new Promise((done) => {
    const id = "q" + Math.random().toString(36).slice(2, 8);
    const on = (e) => { if (e.source === frame.contentWindow && e.origin === SIGNIN && e.data && e.data.id === id) { removeEventListener("message", on); done(e.data); } };
    addEventListener("message", on);
    frame.contentWindow.postMessage({ nswp: "nswp-signer", v: 1, id, ...message }, SIGNIN);
    setTimeout(() => done({ t: "no answer" }), wait);
  });
</script>`;
      const [A, B, C, D] = ["ffa", "ffb", "ffc", "ffd"].map((n) => `https://${n}.bitblocks.network`);
      const FAMILY = "https://*.bitblocks.network";
      const browser = await playwright!.chromium.launch();
      try {
        const context = await browser.newContext();
        await context.route(/^https:\/\/ff[a-d]\.bitblocks\.network\//u, (route) =>
          route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", headers: { "cache-control": "no-store" }, body: sitePage })
        );
        const cdp = await context.newCDPSession(await context.newPage());
        await cdp.send("WebAuthn.enable");
        await cdp.send("WebAuthn.addVirtualAuthenticator", {
          options: { protocol: "ctap2", ctap2Version: "ctap2_1", transport: "internal", hasResidentKey: true, hasUserVerification: true, hasPrf: true, isUserVerified: true, automaticPresenceSimulation: true }
        });
        const account = context.pages()[0]!;
        await account.goto(`${origin}/demo.html`, { waitUntil: "domcontentloaded" });
        const widget = account.locator("bitlogin-auth");
        await widget.locator('[data-action="toggle-more"]').waitFor({ timeout: 30_000 });
        if ((await widget.locator('[data-action="goto-passkey"]').count()) === 0) await widget.locator('[data-action="toggle-more"]').click();
        await widget.locator('[data-action="goto-passkey"]').click();
        await widget.locator('[data-action="passkey-register"]').click();
        await widget.locator('[data-action="passkey-new"]').waitFor({ timeout: 30_000 });
        await widget.locator('[data-action="passkey-new"]').click();
        await completeRecoveryCeremony(widget);
        await widget.locator(".pubkey").waitFor({ timeout: 60_000 });
        const me = (await account.evaluate(() => window.bitlogin?.activeSession()))!.publicKey;

        const visit = async (site: string) => {
          const page = await context.newPage();
          await page.goto(`${site}/`);
          await page.waitForFunction(() => (window as any).heard.some((m: any) => m.data?.t === "ready"), null, { timeout: 30_000 });
          const ask = (message: Record<string, unknown>) => page.evaluate((m) => (window as any).ask(m), message) as Promise<Record<string, any>>;
          const window_ = async () => {
            const [popup] = await Promise.all([context.waitForEvent("page"), page.click("#open")]);
            await popup.locator("#allow").waitFor({ state: "visible", timeout: 30_000 });
            await popup.waitForTimeout(1000);
            return popup;
          };
          const unlocked = () => page.waitForFunction(() => (window as any).heard.some((m: any) => m.data?.t === "state" && m.data.unlocked), null, { timeout: 30_000 });
          return { page, ask, window: window_, unlocked };
        };

        // The first world of the family asks for it. Another family than its own is not taken; its own is.
        const a = await visit(A);
        expect(await a.ask({ t: "want", family: "https://*.other-test.example" })).toMatchObject({ t: "state", familyTaken: false });
        expect(await a.ask({ t: "want", family: FAMILY })).toMatchObject({ t: "state", familyTaken: true, unlocked: false });
        const first = await a.window();
        expect(await first.locator("#site").textContent()).toBe(A);
        expect(await first.locator("#family").isVisible()).toBe(true);
        // No earlier site to name: the first sign-in says only what the family is.
        expect(await first.locator("#family-before").isVisible()).toBe(false);
        expect(await first.locator("#family-domain").textContent()).toBe("bitblocks.network");
        expect(await first.locator("#family-lasts").textContent()).toContain("take it back on Sites you allowed");
        expect(await first.locator("#allow-family").textContent()).toBe("Stay signed in at every bitblocks.network site");
        expect(await first.locator("#allow").textContent()).toBe("Just this one");
        // Choosing the family is the remembering: unticking "remember" leaves it offered.
        await first.locator("#remember").uncheck();
        expect(await first.locator("#allow-family").isVisible()).toBe(true);
        await first.locator("#allow-family").click();
        await a.unlocked();
        const aState = await a.ask({ t: "state" });
        expect(aState).toMatchObject({ unlocked: true, pubkey: me, remembered: true });
        expect(aState.until).toBe(253402300799);

        // Another world of the family, never seen: signed in with no window and nothing pressed.
        const b = await visit(B);
        await b.unlocked();
        expect(await b.ask({ t: "state" })).toMatchObject({ unlocked: true, pubkey: me });

        // A sign-out at any of them signs out of the family.
        expect(await b.ask({ t: "lock" })).toMatchObject({ unlocked: false });
        await a.page.reload();
        await a.page.waitForFunction(() => typeof (window as any).ask === "function");
        expect(await a.ask({ t: "state" })).toMatchObject({ unlocked: false });

        // Asked again at another world, and this time "Just this one": that world alone, and the line is not shown
        // at the next world that asks, for thirty days.
        const c = await visit(C);
        expect(await c.ask({ t: "want", family: FAMILY })).toMatchObject({ familyTaken: true });
        const third = await c.window();
        expect(await third.locator("#allow-family").isVisible()).toBe(true);
        await third.locator("#allow").click();
        await c.unlocked();
        const d = await visit(D);
        expect(await d.ask({ t: "want", family: FAMILY })).toMatchObject({ familyTaken: true });
        expect(await d.ask({ t: "state" })).toMatchObject({ unlocked: false });
        const fourth = await d.window();
        expect(await fourth.locator("#family").isVisible()).toBe(false);
        expect(await fourth.locator("#allow-family").isVisible()).toBe(false);
        expect(await fourth.locator("#allow").textContent()).toBe("Allow");
      } finally {
        await browser.close();
      }
    },
    300_000
  );

  it(
    "one Allow covers every site of a family, asked at its second site (site-family.md)",
    async () => {
      // Sites at https addresses under two made-up domains. Nothing is listening at them: the browser's requests
      // for their pages are answered here, so each is a real page of that address with BitLogin's signer in it.
      const sitePage = `<!doctype html><meta charset="utf-8"><title>a site of a family</title><button id="open">Sign in with BitLogin</button>
<iframe id="signer" src="${origin}/signer/index.html" style="width:1px;height:1px;border:0;position:absolute;left:-9px"></iframe>
<script type="module">
  const SIGNIN = "${origin}";
  const frame = document.getElementById("signer");
  window.heard = [];
  addEventListener("message", (e) => window.heard.push({ origin: e.origin, data: e.data }));
  document.getElementById("open").onclick = () => { window.popup = window.open(SIGNIN + "/connect/index.html", "bitlogin-connect", "popup,width=460,height=660"); };
  window.ask = (message, wait = 2500) => new Promise((done) => {
    const id = "q" + Math.random().toString(36).slice(2, 8);
    const on = (e) => { if (e.source === frame.contentWindow && e.origin === SIGNIN && e.data && e.data.id === id) { removeEventListener("message", on); done(e.data); } };
    addEventListener("message", on);
    frame.contentWindow.postMessage({ nswp: "nswp-signer", v: 1, id, ...message }, SIGNIN);
    setTimeout(() => done({ t: "no answer" }), wait);
  });
</script>`;
      const ONE = "https://one.worlds-test.example";
      const TWO = "https://two.worlds-test.example";
      const THREE = "https://three.worlds-test.example";
      const FOUR = "https://four.worlds-test.example";
      const ELSEWHERE = "https://one.other-test.example";
      const FAMILY = "https://*.worlds-test.example";
      const browser = await playwright!.chromium.launch();
      try {
        const context = await browser.newContext();
        await context.route(/^https:\/\/[a-z]+\.(worlds|other)-test\.example\//u, (route) =>
          route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", headers: { "cache-control": "no-store" }, body: sitePage })
        );
        const cdp = await context.newCDPSession(await context.newPage());
        await cdp.send("WebAuthn.enable");
        await cdp.send("WebAuthn.addVirtualAuthenticator", {
          options: { protocol: "ctap2", ctap2Version: "ctap2_1", transport: "internal", hasResidentKey: true, hasUserVerification: true, hasPrf: true, isUserVerified: true, automaticPresenceSimulation: true }
        });
        const account = context.pages()[0]!;
        await account.goto(`${origin}/demo.html`, { waitUntil: "domcontentloaded" });
        const widget = account.locator("bitlogin-auth");
        await widget.locator('[data-action="toggle-more"]').waitFor({ timeout: 30_000 });
        if ((await widget.locator('[data-action="goto-passkey"]').count()) === 0) await widget.locator('[data-action="toggle-more"]').click();
        await widget.locator('[data-action="goto-passkey"]').click();
        await widget.locator('[data-action="passkey-register"]').click();
        await widget.locator('[data-action="passkey-new"]').waitFor({ timeout: 30_000 });
        await widget.locator('[data-action="passkey-new"]').click();
        await completeRecoveryCeremony(widget);
        await widget.locator(".pubkey").waitFor({ timeout: 60_000 });
        const me = (await account.evaluate(() => window.bitlogin?.activeSession()))!.publicKey;

        const errors: string[] = [];
        const visit = async (site: string) => {
          const page = await context.newPage();
          page.on("pageerror", (err) => errors.push(String(err)));
          await page.goto(`${site}/`);
          await page.waitForFunction(() => (window as any).heard.some((m: any) => m.data?.t === "ready"), null, { timeout: 30_000 });
          const ask = (message: Record<string, unknown>) => page.evaluate((m) => (window as any).ask(m), message) as Promise<Record<string, any>>;
          const window_ = async () => {
            const [popup] = await Promise.all([context.waitForEvent("page"), page.click("#open")]);
            await popup.locator("#allow").waitFor({ state: "visible", timeout: 30_000 });
            // A press sooner than the question could be read is ignored.
            await popup.waitForTimeout(1000);
            return popup;
          };
          const unlocked = () => page.waitForFunction(() => (window as any).heard.some((m: any) => m.data?.t === "state" && m.data.unlocked), null, { timeout: 30_000 });
          return { page, ask, window: window_, unlocked };
        };
        const sessionKey = getPublicKeyHex(generatePrivateKey());

        // The first site of the family: the question is the ordinary one. Nothing says there is a family.
        const one = await visit(ONE);
        expect(await one.ask({ t: "state" })).toMatchObject({ unlocked: false });
        const first = await one.window();
        expect(await first.locator("#site").textContent()).toBe(ONE);
        expect(await first.locator("#family").isVisible()).toBe(false);
        expect(await first.locator("#allow-family").isVisible()).toBe(false);
        expect(await first.locator("#allow").textContent()).toBe("Allow");
        await first.locator("#allow").click();
        await one.unlocked();
        expect(await one.ask({ t: "state" })).toMatchObject({ unlocked: true, pubkey: me, remembered: true });

        // The second: one site's Allow is not another's. It is asked, and now offered the family, as two buttons.
        const two = await visit(TWO);
        expect(await two.ask({ t: "state" })).toMatchObject({ unlocked: false });
        expect((await two.ask({ t: "sign", event: { kind: 1, content: "not allowed here", tags: [] } })).t).toBe("refused");
        const second = await two.window();
        expect(await second.locator("#site").textContent()).toBe(TWO);
        expect(await second.locator("#family").isVisible()).toBe(true);
        expect(await second.locator("#family-earlier").textContent()).toBe(ONE);
        expect(await second.locator("#family-domain").textContent()).toBe("worlds-test.example");
        expect(await second.locator("#family-lasts").textContent()).toContain("take it back on Sites you allowed");
        expect(await second.locator("#allow-family").textContent()).toBe("Allow every worlds-test.example site");
        expect(await second.locator("#allow").textContent()).toBe("Just this one");
        // A family is never for one visit: unticking "remember" takes the offer away, and ticking it brings it back.
        await second.locator("#remember").uncheck();
        expect(await second.locator("#allow-family").isVisible()).toBe(false);
        expect(await second.locator("#allow").textContent()).toBe("Allow");
        await second.locator("#remember").check();
        expect(await second.locator("#allow-family").isVisible()).toBe(true);
        await second.locator("#allow-family").click();
        await two.unlocked();
        const twoState = await two.ask({ t: "state" });
        expect(twoState).toMatchObject({ unlocked: true, pubkey: me, remembered: true });
        // No end of its own, for a family BitLogin does not know too (2026-12-04).
        expect(twoState.until).toBe(253402300799);
        if (!second.isClosed()) await second.waitForEvent("close", { timeout: 10_000 }).catch(() => second.close());

        // A third site of the family, never seen before: signed in with no window and nothing pressed.
        const pagesBefore = context.pages().length;
        const three = await visit(THREE);
        await three.unlocked();
        expect(await three.ask({ t: "state" })).toMatchObject({ unlocked: true, pubkey: me, remembered: true });
        expect(context.pages().length).toBe(pagesBefore + 1);
        // What it signs is marked with its own address, and its pass is for its own address: not the family's,
        // and not the site the family was allowed from.
        const note = await three.ask({ t: "sign", event: { kind: 1, content: "from a third site", tags: [] } });
        expect(note.event).toMatchObject({ kind: 1, pubkey: me, tags: [["nswp:world", THREE]] });
        const passed = await three.ask({ t: "pass", session: sessionKey });
        expect(passed.t).toBe("signed");
        expect(verifyNostrEvent(passed.event)).toBe(true);
        expect(passed.event.tags.slice(0, 2)).toEqual([["nswp:session", sessionKey], ["nswp:origin", THREE]]);
        // Still only a note, a reaction and a pass: nothing an application would have to be approved for.
        for (const kind of [0, 3, 4, 27235, 27300, 30078]) expect((await three.ask({ t: "sign", event: { kind, content: "{}", tags: [] } })).t, String(kind)).toBe("refused");
        expect((await three.ask({ t: "encrypt", peer: sessionKey, text: "x" })).t).toBe("refused");

        // The counts are the family's. Ten passes a minute: the third site made one, the second makes nine, and
        // then neither gets another. Three notes a minute, the same way.
        await two.page.reload();
        await two.page.waitForFunction(() => typeof (window as any).ask === "function");
        for (let i = 2; i <= 10; i++) expect((await two.ask({ t: "pass", session: sessionKey })).t, String(i)).toBe("signed");
        expect((await two.ask({ t: "pass", session: sessionKey })).t).toBe("refused");
        expect((await two.ask({ t: "sign", event: { kind: 7, content: "+", tags: [] } })).t).toBe("signed");
        expect((await two.ask({ t: "sign", event: { kind: 7, content: "+", tags: [] } })).t).toBe("signed");
        expect((await two.ask({ t: "sign", event: { kind: 7, content: "+", tags: [] } })).t).toBe("refused");
        await three.page.reload();
        await three.page.waitForFunction(() => typeof (window as any).ask === "function");
        expect(await three.ask({ t: "state" })).toMatchObject({ unlocked: true, pubkey: me });
        expect((await three.ask({ t: "pass", session: sessionKey })).t).toBe("refused");
        expect((await three.ask({ t: "sign", event: { kind: 7, content: "+", tags: [] } })).t).toBe("refused");

        // A site on another domain is not in the family, whatever it is called.
        const elsewhere = await visit(ELSEWHERE);
        expect(await elsewhere.ask({ t: "state" })).toMatchObject({ unlocked: false });
        expect((await elsewhere.ask({ t: "sign", event: { kind: 1, content: "elsewhere", tags: [] } })).t).toBe("refused");
        await elsewhere.page.close();

        // The sign-in address's list has the family as one row, with the sites it was allowed from.
        const listing = await context.newPage();
        await listing.goto(`${origin}/sites/index.html`);
        const familyRow = listing.locator(`#sites li[data-site="${FAMILY}"]`);
        await familyRow.waitFor({ timeout: 30_000 });
        expect(await familyRow.locator(".connect-site").textContent()).toBe("Every site at worlds-test.example");
        expect(await familyRow.textContent()).toContain(`Allowed from ${TWO}, ${ONE}`);
        expect(await listing.locator("#sites li[data-site]").count()).toBe(2);
        await listing.close();

        // Signing out of one site that the family signed in signs out of the family: the others stop too.
        expect(await three.ask({ t: "lock" })).toMatchObject({ unlocked: false });
        await two.page.reload();
        await two.page.waitForFunction(() => typeof (window as any).ask === "function");
        expect(await two.ask({ t: "state" })).toMatchObject({ unlocked: false });
        await three.page.reload();
        await three.page.waitForFunction(() => typeof (window as any).ask === "function");
        expect(await three.ask({ t: "state" })).toMatchObject({ unlocked: false });
        // The first site was allowed by itself, before there was a family. That grant is its own, and stays.
        await one.page.reload();
        await one.page.waitForFunction(() => typeof (window as any).ask === "function");
        expect(await one.ask({ t: "state" })).toMatchObject({ unlocked: true, pubkey: me, remembered: true });

        // Asked again at the third site, and this time: just this one. Then no other site of the family is signed
        // in by it, and the question is not put again at the next one.
        const third = await three.window();
        expect(await third.locator("#allow-family").isVisible()).toBe(true);
        await third.locator("#allow").click();
        await three.unlocked();
        const four = await visit(FOUR);
        expect(await four.ask({ t: "state" })).toMatchObject({ unlocked: false });
        const fourth = await four.window();
        expect(await fourth.locator("#family").isVisible()).toBe(false);
        expect(await fourth.locator("#allow-family").isVisible()).toBe(false);
        expect(await fourth.locator("#allow").textContent()).toBe("Allow");
        // "Use a different account" opens the chooser: the accounts kept on this device, and a way to sign in as
        // one that is not. Signing in as another leaves the first kept, and hands nothing to the site.
        await fourth.locator("#switch").click();
        await fourth.locator("#choose").waitFor({ state: "visible", timeout: 30_000 });
        expect(await fourth.locator("#ask").isVisible()).toBe(false);
        expect(await fourth.locator("#accounts .connect-account-row").count()).toBe(1);
        expect(await fourth.locator(`#accounts [data-pubkey="${me}"]`).count()).toBe(1);
        await fourth.locator("#add-account").click();
        await fourth.locator("#signin").waitFor({ state: "visible", timeout: 30_000 });
        expect(await fourth.locator("#choose").isVisible()).toBe(false);
        expect(await fourth.locator("#widget-slot bitlogin-auth").count()).toBe(1);
        // Nobody is signed in at the sign-in address now, and the first account is offered by name to come back to.
        expect(await fourth.evaluate(() => (window as any).bitlogin.readCachedSession())).toBeNull();
        await fourth.locator(`#widget-slot bitlogin-auth [data-continue-as] [data-account="${me}"]`).waitFor({ timeout: 30_000 });
        expect(await four.ask({ t: "state" })).toMatchObject({ unlocked: false });
        // A site allowed as the first account stays allowed as it: what it holds is its own.
        expect(await one.ask({ t: "state" })).toMatchObject({ unlocked: true, pubkey: me });
        await fourth.close();
        await two.page.reload();
        await two.page.waitForFunction(() => typeof (window as any).ask === "function");
        expect(await two.ask({ t: "state" })).toMatchObject({ unlocked: false });

        // No site heard the key, in any message.
        for (const site of [one, two, three, four]) expect(JSON.stringify(await site.page.evaluate(() => (window as any).heard))).not.toMatch(/nsec1|"payload"|senderPublicKey/u);
        expect(errors).toEqual([]);
      } finally {
        await browser.close();
      }
    },
    240_000
  );

  it(
    "a world keeps saves with its visitor's account, and follows and sends messages for them only where they said so (NSWP-12, NSWP-14)",
    async () => {
      const sitePage = `<!doctype html><meta charset="utf-8"><title>a world</title><button id="open">Sign in with BitLogin</button>
<iframe id="signer" src="${origin}/signer/index.html" style="width:1px;height:1px;border:0;position:absolute;left:-9px"></iframe>
<script type="module">
  const SIGNIN = "${origin}";
  const frame = document.getElementById("signer");
  window.heard = [];
  let n = 0;
  addEventListener("message", (e) => window.heard.push({ origin: e.origin, data: e.data }));
  document.getElementById("open").onclick = () => { window.popup = window.open(SIGNIN + "/connect/index.html", "bitlogin-connect", "popup,width=460,height=660"); };
  window.ask = (message, wait = 9000) => new Promise((done) => {
    const id = "q" + (++n);
    const on = (e) => { if (e.source === frame.contentWindow && e.origin === SIGNIN && e.data && e.data.id === id) { removeEventListener("message", on); done(e.data); } };
    addEventListener("message", on);
    frame.contentWindow.postMessage({ nswp: "nswp-signer", v: 1, id, ...message }, SIGNIN);
    setTimeout(() => done({ t: "no answer" }), wait);
  });
</script>`;
      const ARCADE = "https://arcade.saves-a.example";
      const OTHER = "https://other.saves-b.example";
      const browser = await playwright!.chromium.launch();
      try {
        const context = await browser.newContext();
        // An Allow is kept slowly here, on purpose: a world that asks in between is told of it only once "remembered" is
        // known, never of a yes that still changes (2026-12-22: `unlocked: true, remembered: false`, one run in many).
        await context.addInitScript(() => {
          if (!location.pathname.startsWith("/signer/")) return;
          for (const proto of [Worker.prototype, MessagePort.prototype] as { postMessage: (...args: any[]) => void }[]) {
            const post = proto.postMessage;
            proto.postMessage = function (this: unknown, ...args: any[]) {
              if (args[0]?.action === "signerKeep") return void setTimeout(() => post.apply(this, args), 1500);
              return post.apply(this, args);
            };
          }
        });
        await context.route(/^https:\/\/[a-z]+\.saves-[ab]\.example\//u, (route) =>
          route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", headers: { "cache-control": "no-store" }, body: sitePage })
        );
        const cdp = await context.newCDPSession(await context.newPage());
        await cdp.send("WebAuthn.enable");
        await cdp.send("WebAuthn.addVirtualAuthenticator", {
          options: { protocol: "ctap2", ctap2Version: "ctap2_1", transport: "internal", hasResidentKey: true, hasUserVerification: true, hasPrf: true, isUserVerified: true, automaticPresenceSimulation: true }
        });
        const account = context.pages()[0]!;
        await account.goto(`${origin}/demo.html`, { waitUntil: "domcontentloaded" });
        const widget = account.locator("bitlogin-auth");
        await widget.locator('[data-action="toggle-more"]').waitFor({ timeout: 30_000 });
        if ((await widget.locator('[data-action="goto-passkey"]').count()) === 0) await widget.locator('[data-action="toggle-more"]').click();
        await widget.locator('[data-action="goto-passkey"]').click();
        await widget.locator('[data-action="passkey-register"]').click();
        await widget.locator('[data-action="passkey-new"]').waitFor({ timeout: 30_000 });
        await widget.locator('[data-action="passkey-new"]').click();
        await completeRecoveryCeremony(widget);
        await widget.locator(".pubkey").waitFor({ timeout: 60_000 });
        const me = (await account.evaluate(() => window.bitlogin?.activeSession()))!.publicKey;

        const errors: string[] = [];
        const visit = async (site: string) => {
          const page = await context.newPage();
          page.on("pageerror", (err) => errors.push(String(err)));
          await page.goto(`${site}/`);
          await page.waitForFunction(() => (window as any).heard.some((m: any) => m.data?.t === "ready"), null, { timeout: 30_000 });
          const ask = (message: Record<string, unknown>) => page.evaluate((m) => (window as any).ask(m), message) as Promise<Record<string, any>>;
          const window_ = async () => {
            const [popup] = await Promise.all([context.waitForEvent("page"), page.click("#open")]);
            await popup.locator("#allow").waitFor({ state: "visible", timeout: 30_000 });
            // A press sooner than the question could be read is ignored.
            await popup.waitForTimeout(1000);
            return popup;
          };
          /** Wait until the signer's answer to `state` is as expected: an Allow takes a moment to arrive. */
          const until = async (want: (state: Record<string, any>) => boolean) => {
            for (let i = 0; i < 100; i++) {
              const state = await ask({ t: "state" });
              if (want(state)) return state;
              await page.waitForTimeout(150);
            }
            throw new Error(`the signer at ${site} never said what was expected`);
          };
          return { page, ask, window: window_, until };
        };
        const dOf = (event: { tags: string[][] }) => event.tags.find((t) => t[0] === "d")?.[1];
        const friendOfBoards = getPublicKeyHex(generatePrivateKey());

        // ---- Saves. Nothing is kept for a world that was not allowed.
        const arcade = await visit(ARCADE);
        // Locked, it still says what it can be asked for, so a world opens the window only for a question it has.
        expect(await arcade.ask({ t: "state" })).toMatchObject({ unlocked: false, offers: ["follows", "messages", "items"] });
        expect((await arcade.ask({ t: "save", slot: "main", data: '{"level":1}' })).t).toBe("refused");
        expect((await arcade.ask({ t: "find", slot: "main" })).t).toBe("refused");
        const first = await arcade.window();
        // Nothing was asked beyond the ordinary: no word of follows, and one Allow.
        expect(await first.locator("#more-follows").isVisible()).toBe(false);
        expect(await first.locator("#allow-more").isVisible()).toBe(false);
        expect(await first.locator("#allow").textContent()).toBe("Allow");
        expect(await first.locator("#ask").textContent()).toContain("It can keep its own saves with your account");
        expect(await first.locator("#ask").textContent()).toContain("It can post your scores on its own boards, and show which of its achievements you hold");
        await first.locator("#allow").click();
        const allowed = await arcade.until((s) => s.unlocked === true);
        expect(allowed).toMatchObject({ pubkey: me, remembered: true });
        expect(allowed.more).toBeUndefined();

        // A save: signed by the visitor's key, encrypted, and with nothing on it that names the world.
        const saved = await arcade.ask({ t: "save", slot: "main", data: '{"level":3}', world: OTHER, d: "f".repeat(64) });
        expect(saved.t).toBe("signed");
        expect(verifyNostrEvent(saved.event)).toBe(true);
        expect(saved.event).toMatchObject({ kind: 37304, pubkey: me });
        expect(saved.event.tags.map((t: string[]) => t[0])).toEqual(["d", "alt"]);
        expect(JSON.stringify(saved.event)).not.toMatch(/saves-a|level|nswp:world|bitlogin:site/u);
        expect(Math.abs(saved.event.created_at - Date.now() / 1000)).toBeLessThan(120);
        // Where it is kept is the signer's to say: the same for the same slot, another for another slot.
        const found = await arcade.ask({ t: "find", slot: "main" });
        expect(found).toMatchObject({ t: "found", d: dOf(saved.event) });
        expect(found.d).toMatch(/^[0-9a-f]{64}$/u);
        const elsewhere = await arcade.ask({ t: "find", slot: "run-2" });
        expect(elsewhere.t).toBe("found");
        expect(elsewhere.d).not.toBe(found.d);
        // And it is opened for the world it was saved from.
        expect(await arcade.ask({ t: "open", event: saved.event })).toMatchObject({ t: "opened", slot: "main", data: '{"level":3}', at: saved.event.created_at });
        // Malformed, or tampered with: no answer, or refused.
        expect((await arcade.ask({ t: "save", slot: "Not A Slot", data: "x" })).t).toBe("no answer");
        expect((await arcade.ask({ t: "open", event: { ...saved.event, content: saved.event.content.slice(0, -4) + "AAA=" } })).t).toBe("refused");
        // A world can't have a save signed any other way.
        expect((await arcade.ask({ t: "sign", event: { kind: 37304, content: saved.event.content, tags: saved.event.tags } })).t).toBe("refused");

        // ---- A score on one of the world's boards: built by the signer, a number with no words, and marked with the
        // address of the site that asked, whatever the site says of itself.
        const WORLD = `37300:${friendOfBoards}:arcade`;
        const scored = await arcade.ask({ t: "score", world: WORLD, board: "lantern-run", score: 42500, origin: OTHER, tags: [["nswp:world", OTHER]], content: "words" });
        expect(scored.t).toBe("signed");
        expect(verifyNostrEvent(scored.event)).toBe(true);
        expect(scored.event).toMatchObject({ kind: 37306, pubkey: me, content: "" });
        expect(scored.event.tags).toEqual([["d", `${WORLD}/lantern-run`], ["a", WORLD], ["board", "lantern-run"], ["score", "42500"], ["alt", "A score in a world: 42,500"], ["nswp:world", ARCADE]]);
        // With what the board is called and how it counts, so the score can be shown where the world isn't.
        const timed = await arcade.ask({ t: "score", world: WORLD, board: "lantern-run", score: 42500, title: " Lantern  Run ", format: "time" });
        expect(timed.event.tags.slice(2, 5)).toEqual([["board", "lantern-run", "Lantern Run"], ["score", "42500", "time"], ["alt", "A score in a world: Lantern Run: 42.5 s"]]);
        expect((await arcade.ask({ t: "score", world: WORLD, board: "Not A Board", score: 1 })).t).toBe("no answer");
        expect((await arcade.ask({ t: "score", world: WORLD, board: "lantern-run", score: -5 })).t).toBe("no answer");
        // An achievement held there, the same way: the world's name for it as one plain line, and the same mark.
        const held = await arcade.ask({ t: "achieve", world: WORLD, achievement: "all-twelve", title: "  All\u202e twelve\n ", origin: OTHER });
        expect(held.t).toBe("signed");
        expect(verifyNostrEvent(held.event)).toBe(true);
        expect(held.event).toMatchObject({ kind: 37307, pubkey: me, content: "" });
        expect(held.event.tags).toEqual([["d", `${WORLD}/all-twelve`], ["a", WORLD], ["achievement", "all-twelve"], ["title", "All twelve"], ["alt", "An achievement in a world: All twelve"], ["nswp:world", ARCADE]]);
        expect((await arcade.ask({ t: "achieve", world: WORLD, achievement: "all-twelve", title: " " })).t).toBe("no answer");
        expect((await arcade.ask({ t: "sign", event: { kind: 37307, content: "", tags: [["title", "Anything"]] } })).t).toBe("refused");
        // A world can't build a score of its own with other tags.
        expect((await arcade.ask({ t: "sign", event: { kind: 37306, content: "", tags: [["score", "999999"]] } })).t).toBe("refused");

        // Another world, allowed too, can't have this one's save opened, and keeps its own somewhere else.
        const other = await visit(OTHER);
        const second = await other.window();
        await second.locator("#allow").click();
        await other.until((s) => s.unlocked === true);
        expect((await other.ask({ t: "open", event: saved.event })).t).toBe("refused");
        // A score asked for there is marked as that site's: this world's board would not count it.
        expect((await other.ask({ t: "score", world: WORLD, board: "lantern-run", score: 99999 })).event.tags.at(-1)).toEqual(["nswp:world", OTHER]);
        const theirs = await other.ask({ t: "find", slot: "main" });
        expect(theirs.t).toBe("found");
        expect(theirs.d).not.toBe(found.d);

        // Six a minute for one world, counted where loading the page again can't lose the count, and apart from
        // every other world's.
        for (let i = 0; i < 5; i++) expect((await arcade.ask({ t: "save", slot: "main", data: String(i) })).t, `save ${i + 2}`).toBe("signed");
        expect((await arcade.ask({ t: "save", slot: "main", data: "one too many" })).t).toBe("refused");
        await arcade.page.reload();
        await arcade.page.waitForFunction(() => typeof (window as any).ask === "function");
        await arcade.until((s) => s.unlocked === true);
        expect((await arcade.ask({ t: "save", slot: "main", data: "after a reload" })).t).toBe("refused");
        expect((await other.ask({ t: "save", slot: "main", data: "theirs" })).t).toBe("signed");
        // Finding and opening are not counted.
        expect((await arcade.ask({ t: "open", event: saved.event })).t).toBe("opened");

        // ---- Follows. Not without being let, by name, in the window.
        const friend = getPublicKeyHex(generatePrivateKey());
        const another = getPublicKeyHex(generatePrivateKey());
        const third = getPublicKeyHex(generatePrivateKey());
        expect((await arcade.ask({ t: "follow", list: null, add: friend })).t).toBe("refused");
        // Asking approves nothing.
        const asked = await arcade.ask({ t: "want", more: ["follows", "everything"] });
        expect(asked).toMatchObject({ t: "state", unlocked: true });
        expect(asked.more).toBeUndefined();
        expect((await arcade.ask({ t: "follow", list: null, add: friend })).t).toBe("refused");
        // The window says it in BitLogin's own words, with two buttons. Allowing without it gives the ordinary grant.
        const without = await arcade.window();
        expect(await without.locator("#more-follows").isVisible()).toBe(true);
        expect(await without.locator("#more-follows").textContent()).toContain("change who you follow");
        expect(await without.locator("#allow-more").isVisible()).toBe(true);
        expect(await without.locator("#allow").textContent()).toBe("Allow without that");
        expect(await without.locator("#allow-family").isVisible()).toBe(false);
        await without.locator("#allow").click();
        await without.waitForEvent("close", { timeout: 30_000 }).catch(() => {});
        expect((await arcade.until((s) => s.unlocked === true)).more).toBeUndefined();
        expect((await arcade.ask({ t: "follow", list: null, add: friend })).t).toBe("refused");
        // Allowed with it: the signer says so, and it is kept across a page load.
        const withIt = await arcade.window();
        await withIt.locator("#allow-more").click();
        expect((await arcade.until((s) => Array.isArray(s.more))).more).toEqual(["follows"]);

        // A first list: their relays answered and had none, and this signer has seen none.
        const list1 = await arcade.ask({ t: "follow", list: null, add: friend });
        expect(list1.t).toBe("signed");
        expect(verifyNostrEvent(list1.event)).toBe(true);
        expect(list1.event).toMatchObject({ kind: 3, pubkey: me, tags: [["p", friend]], content: "" });
        // "They have none" is not believed twice.
        expect((await arcade.ask({ t: "follow", list: null, add: another })).t).toBe("refused");
        // One change to their own newest list. No mark of the world is put on it.
        const list2 = await arcade.ask({ t: "follow", list: list1.event, add: another });
        expect(list2.t).toBe("signed");
        expect(list2.event.tags).toEqual([["p", friend], ["p", another]]);
        expect(list2.event.created_at).toBeGreaterThan(list1.event.created_at);
        // An older list of theirs can't be brought back, and a list changed by the world is not theirs.
        expect((await arcade.ask({ t: "follow", list: list1.event, add: third })).t).toBe("refused");
        expect((await arcade.ask({ t: "follow", list: { ...list2.event, tags: [] }, add: third })).t).toBe("refused");
        // Someone already followed, someone not followed, themselves: nothing to sign.
        expect((await arcade.ask({ t: "follow", list: list2.event, add: friend })).t).toBe("refused");
        expect((await arcade.ask({ t: "follow", list: list2.event, remove: third })).t).toBe("refused");
        expect((await arcade.ask({ t: "follow", list: list2.event, add: me })).t).toBe("refused");
        // `sign` still refuses a follow list.
        expect((await arcade.ask({ t: "sign", event: { kind: 3, content: "", tags: [["p", third]] } })).t).toBe("refused");

        // The world sends the newest list to their relays. Another world, in storage of its own, has seen none of
        // this: what stops it going back to the older list, or starting over, is the signer's own look at relays.
        const pool = new RelayPool(relays.map((r) => r.url));
        try {
          await pool.publishAll(list2.event, 5000);
        } finally {
          pool.closeAll();
        }
        await other.ask({ t: "want", more: ["follows"] });
        const otherWindow = await other.window();
        await otherWindow.locator("#allow-more").click();
        await other.until((s) => Array.isArray(s.more));
        expect((await other.ask({ t: "follow", list: null, add: third })).t).toBe("refused");
        expect((await other.ask({ t: "follow", list: list1.event, add: third })).t).toBe("refused");
        const list3 = await other.ask({ t: "follow", list: list2.event, remove: friend });
        expect(list3.t).toBe("signed");
        expect(list3.event.tags).toEqual([["p", another]]);
        expect(JSON.stringify(list3.event)).not.toMatch(/saves-[ab]/u);

        // ---- Private messages. Not without being let, by name: having "follows" is not having "messages".
        expect((await arcade.ask({ t: "seal", to: friend, text: "hello" })).t).toBe("refused");
        await arcade.ask({ t: "want", more: ["follows", "messages", "keys"] });
        const noMessages = await arcade.window();
        // The question is about what is new. What it already had is said, and stays either way.
        expect(await noMessages.locator("#more-messages").isVisible()).toBe(true);
        expect(await noMessages.locator("#more-messages").textContent()).toContain("can't be unread");
        expect(await noMessages.locator("#more-follows").isVisible()).toBe(false);
        expect(await noMessages.locator("#has-line").textContent()).toContain("change who you follow");
        expect(await noMessages.locator("#allow-more").textContent()).toBe("Allow, and let it send and read my private messages");
        expect(await noMessages.locator("#allow-family").isVisible()).toBe(false);
        await noMessages.locator("#allow").click();
        await noMessages.waitForEvent("close", { timeout: 30_000 }).catch(() => {});
        expect((await arcade.until((s) => s.unlocked === true && Array.isArray(s.more))).more).toEqual(["follows"]);
        expect((await arcade.ask({ t: "seal", to: friend, text: "hello" })).t).toBe("refused");
        const withMessages = await arcade.window();
        await withMessages.locator("#allow-more").click();
        const let_ = await arcade.until((s) => Array.isArray(s.more) && s.more.includes("messages"));
        expect(let_.more).toEqual(["follows", "messages"]);
        // Asked again after seven days, however long the site itself would be kept.
        expect(let_.until - Date.now() / 1000).toBeLessThanOrEqual(7 * 86400 + 5);

        // A message: written by the signer, from the visitor, to the one reader named, and sealed twice. The world
        // is handed two seals and the unsigned message, and never a key.
        const sealed = await arcade.ask({ t: "seal", to: friend, text: "  See you at the Arcade?  ", from: third, kind: 1, tags: [["p", third]] });
        expect(sealed.t).toBe("sealed");
        expect(sealed.message).toMatchObject({ kind: 14, pubkey: me, tags: [["p", friend]], content: "See you at the Arcade?" });
        expect(sealed.message.sig).toBeUndefined();
        expect(sealed.seals).toHaveLength(2);
        for (const seal of sealed.seals) {
          expect(verifyNostrEvent(seal)).toBe(true);
          expect(seal).toMatchObject({ kind: 13, pubkey: me, tags: [] });
          expect(seal.content).not.toContain("Arcade");
        }
        // What a world does next: wrap each seal with a key used once. The writer's copy opens for the writer.
        const wrapFor = (seal: NostrEvent, to: string): NostrEvent => {
          const once = generatePrivateKey();
          const key = new NostrSigner(once.slice());
          return signNostrEvent({ kind: 1059, pubkey: getPublicKeyHex(once), created_at: Math.floor(Date.now() / 1000) - 3600, tags: [["p", to]], content: key.nip44Encrypt(to, JSON.stringify(seal)) }, once);
        };
        const mine = await arcade.ask({ t: "unwrap", event: wrapFor(sealed.seals[1], me) });
        expect(mine).toMatchObject({ t: "message", message: { id: sealed.message.id, from: me, to: [friend], text: "See you at the Arcade?" } });
        // The reader's copy is not the visitor's to open.
        expect((await arcade.ask({ t: "unwrap", event: wrapFor(sealed.seals[0], me) })).t).toBe("refused");
        // A message from someone else, to the visitor: who it is from is the key that signed the seal.
        const stranger = new NostrSigner(generatePrivateKey());
        const incoming = sealMessage(stranger, { to: me, text: "Hello from outside", nowSeconds: Date.now() / 1000 })!;
        expect(await arcade.ask({ t: "unwrap", event: wrapFor(incoming.seals[0], me) })).toMatchObject({ t: "message", message: { from: stranger.getPublicKey(), to: [me], text: "Hello from outside" } });
        // Somebody passing themselves off: a message that says it is from one key, sealed by another. Dropped.
        const forged = stranger.signEvent({ kind: 13, created_at: Math.floor(Date.now() / 1000), tags: [], content: stranger.nip44Encrypt(me, JSON.stringify({ ...incoming.message, pubkey: friend })) });
        expect((await arcade.ask({ t: "unwrap", event: wrapFor(forged, me) })).t).toBe("refused");
        expect((await arcade.ask({ t: "unwrap", event: sealed.seals[1] })).t).toBe("refused");
        // Where their messages reach them: signed, naming only relays that may be listed, with no mark of the world.
        const reach = await arcade.ask({ t: "reach", relays: ["wss://inbox.example/", `${"ws"}://plain.example`, "wss://localhost"] });
        expect(reach.t).toBe("signed");
        expect(verifyNostrEvent(reach.event)).toBe(true);
        expect(reach.event).toMatchObject({ kind: 10050, pubkey: me, tags: [["relay", "wss://inbox.example"]], content: "" });
        expect((await arcade.ask({ t: "reach", relays: [`${"ws"}://plain.example`] })).t).toBe("refused");
        // A relay that asked Messages to sign in (docs/message-relay-sign-in.md): built whole, exactly that relay and its
        // challenge, no words and no mark of the world. A relay that isn't clean, or isn't as asked, is refused, never
        // rewritten; and `sign` still never signs a 22242.
        const relayAuth = await arcade.ask({ t: "messagesAuth", relay: "wss://inbox.example", challenge: "c-123" });
        expect(relayAuth.t).toBe("signed");
        expect(verifyNostrEvent(relayAuth.event)).toBe(true);
        expect(relayAuth.event).toMatchObject({ kind: 22242, pubkey: me, tags: [["relay", "wss://inbox.example"], ["challenge", "c-123"]], content: "" });
        for (const relay of ["wss://inbox.example/", `${"ws"}://plain.example`, "wss://localhost", "wss://me@inbox.example"]) expect((await arcade.ask({ t: "messagesAuth", relay, challenge: "c-123" })).t, relay).toBe("refused");
        expect((await arcade.ask({ t: "messagesAuth", relay: "wss://inbox.example", challenge: "has space" })).t).toBe("refused");
        expect((await arcade.ask({ t: "sign", event: { kind: 22242, content: "", tags: [["relay", "wss://inbox.example"], ["challenge", "c-123"]] } })).t).toBe("refused");
        // `sign` still refuses every kind a message is made of, and writing to oneself is nothing.
        for (const kind of [13, 14, 1059, 10050]) expect((await arcade.ask({ t: "sign", event: { kind, content: "", tags: [] } })).t, String(kind)).toBe("refused");
        expect((await arcade.ask({ t: "seal", to: me, text: "to myself" })).t).toBe("refused");
        // Another world, let follow and nothing more, can do none of it.
        expect((await other.ask({ t: "seal", to: friend, text: "hello" })).t).toBe("refused");
        expect((await other.ask({ t: "unwrap", event: wrapFor(sealed.seals[1], me) })).t).toBe("refused");
        expect((await other.ask({ t: "reach", relays: ["wss://inbox.example"] })).t).toBe("refused");
        expect((await other.ask({ t: "messagesAuth", relay: "wss://inbox.example", challenge: "c-123" })).t).toBe("refused");
        // Ten sealed a minute for one world.
        for (let i = 0; i < 9; i++) expect((await arcade.ask({ t: "seal", to: friend, text: `again ${i}` })).t, `seal ${i + 2}`).toBe("sealed");
        expect((await arcade.ask({ t: "seal", to: friend, text: "one too many" })).t).toBe("refused");

        // Kept across a page load, and ended by signing out.
        await arcade.page.reload();
        await arcade.page.waitForFunction(() => typeof (window as any).ask === "function");
        expect((await arcade.until((s) => s.unlocked === true)).more).toEqual(["follows", "messages"]);
        expect((await arcade.ask({ t: "seal", to: friend, text: "after a reload" })).t).toBe("refused");
        expect(await arcade.ask({ t: "lock" })).toMatchObject({ unlocked: false });
        expect((await arcade.ask({ t: "follow", list: list2.event, add: third })).t).toBe("refused");
        expect((await arcade.ask({ t: "save", slot: "main", data: "x" })).t).toBe("refused");
        expect((await arcade.ask({ t: "unwrap", event: wrapFor(sealed.seals[1], me) })).t).toBe("refused");

        for (const site of [arcade, other]) expect(JSON.stringify(await site.page.evaluate(() => (window as any).heard))).not.toMatch(/nsec1|"payload"|senderPublicKey/u);
        expect(errors).toEqual([]);
      } finally {
        await browser.close();
      }
    },
    240_000
  );

  it(
    "a world puts one thing it offers in its visitor's bag: an account that let it by name, and a guest unasked (docs/bag-add.md)",
    async () => {
      const FAMILY = "https://*.bitblocks.network";
      const SHOP = "https://shop.bag-a.example";
      const makerKey = generatePrivateKey();
      const maker = getPublicKeyHex(makerKey);
      const item = (name: string) => `37303:${maker}:${name}`;
      const noteOf = (name: string, tags: string[][] = []) => signNostrEvent({ kind: 37303, pubkey: maker, created_at: Math.floor(Date.now() / 1000) - 60, tags: [["d", name], ...tags], content: "" }, makerKey);
      // The world's own file: what it says it offers. "ghost" has no note anywhere; "unlisted" has a note and is not offered.
      // "tin-cup" is written as an naddr: its note is kept on a relay of its maker's choosing, which the naddr names.
      const far = await MockRelay.start();
      const manifest = JSON.stringify({ items_offered: [item("brass-lantern"), item("old-book"), encodeNaddr({ kind: 37303, pubkey: maker, identifier: "tin-cup", relays: [far.url] }), item("fourth"), item("ghost"), item("members-only")] });
      const sitePage = `<!doctype html><meta charset="utf-8"><title>a world</title><button id="open">Sign in with BitLogin</button>
<iframe id="signer" src="${origin}/signer/index.html" style="width:1px;height:1px;border:0;position:absolute;left:-9px"></iframe>
<script type="module">
  const SIGNIN = "${origin}";
  const frame = document.getElementById("signer");
  window.heard = [];
  let n = 0;
  addEventListener("message", (e) => window.heard.push({ origin: e.origin, data: e.data }));
  document.getElementById("open").onclick = () => { window.popup = window.open(SIGNIN + "/connect/index.html", "bitlogin-connect", "popup,width=460,height=660"); };
  window.ask = (message, wait = 12000) => new Promise((done) => {
    const id = "q" + (++n);
    const on = (e) => { if (e.source === frame.contentWindow && e.origin === SIGNIN && e.data && e.data.id === id) { removeEventListener("message", on); done(e.data); } };
    addEventListener("message", on);
    frame.contentWindow.postMessage({ nswp: "nswp-signer", v: 1, id, ...message }, SIGNIN);
    setTimeout(() => done({ t: "no answer" }), wait);
  });
</script>`;
      const pool = new RelayPool(relays.map((r) => r.url));
      // The guest's world is "public" and the sign-in address this machine's: Chromium's check is off for the test only.
      const browser = await playwright!.chromium.launch({ args: ["--disable-features=LocalNetworkAccessChecks"] });
      const routed = (context: import("playwright").BrowserContext) =>
        context.route(/^https:\/\/([a-z0-9]+\.bitblocks\.network|shop\.bag-a\.example)\//u, (route) =>
          new URL(route.request().url()).pathname === "/.well-known/nswp.json"
            ? route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*", "cache-control": "no-store" }, body: manifest })
            : route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", headers: { "cache-control": "no-store" }, body: sitePage })
        );
      const visit = async (context: import("playwright").BrowserContext, site: string) => {
        const page = await context.newPage();
        await page.goto(`${site}/`);
        await page.waitForFunction(() => (window as any).heard.some((m: any) => m.data?.t === "ready"), null, { timeout: 30_000 });
        const ask = (message: Record<string, unknown>) => page.evaluate((m) => (window as any).ask(m), message) as Promise<Record<string, any>>;
        const window_ = async () => {
          const [popup] = await Promise.all([context.waitForEvent("page"), page.click("#open")]);
          await popup.locator("#allow").waitFor({ state: "visible", timeout: 30_000 });
          await popup.waitForTimeout(1000);
          return popup;
        };
        const until = async (want: (state: Record<string, any>) => boolean) => {
          for (let i = 0; i < 100; i++) {
            const state = await ask({ t: "state" });
            if (want(state)) return state;
            await page.waitForTimeout(150);
          }
          throw new Error(`the signer at ${site} never said what was expected`);
        };
        return { page, ask, window: window_, until };
      };
      const items = (event: { tags: string[][] }) => event.tags.filter((t) => t[0] === "a").map((t) => t[1]);
      try {
        // ---- An account.
        const context = await browser.newContext();
        await routed(context);
        const cdp = await context.newCDPSession(await context.newPage());
        await cdp.send("WebAuthn.enable");
        await cdp.send("WebAuthn.addVirtualAuthenticator", {
          options: { protocol: "ctap2", ctap2Version: "ctap2_1", transport: "internal", hasResidentKey: true, hasUserVerification: true, hasPrf: true, isUserVerified: true, automaticPresenceSimulation: true }
        });
        const account = context.pages()[0]!;
        await account.goto(`${origin}/demo.html`, { waitUntil: "domcontentloaded" });
        const widget = account.locator("bitlogin-auth");
        await widget.locator('[data-action="toggle-more"]').waitFor({ timeout: 30_000 });
        if ((await widget.locator('[data-action="goto-passkey"]').count()) === 0) await widget.locator('[data-action="toggle-more"]').click();
        await widget.locator('[data-action="goto-passkey"]').click();
        await widget.locator('[data-action="passkey-register"]').click();
        await widget.locator('[data-action="passkey-new"]').waitFor({ timeout: 30_000 });
        await widget.locator('[data-action="passkey-new"]').click();
        await completeRecoveryCeremony(widget);
        await widget.locator(".pubkey").waitFor({ timeout: 60_000 });
        const me = (await account.evaluate(() => window.bitlogin?.activeSession()))!.publicKey;

        const shop = await visit(context, SHOP);
        expect((await shop.ask({ t: "state" })).offers).toContain("items");
        // Allowed as any site is: that is not being let add to a bag. A refusal for that says nothing.
        const first = await shop.window();
        expect(await first.locator("#more-items").isVisible()).toBe(false);
        await first.locator("#allow").click();
        await first.waitForEvent("close", { timeout: 30_000 }).catch(() => {});
        await shop.until((s) => s.unlocked === true);
        expect(await shop.ask({ t: "bagAdd", item: item("brass-lantern") })).toEqual(expect.objectContaining({ t: "refused" }));
        expect((await shop.ask({ t: "bagAdd", item: item("brass-lantern") })).why).toBeUndefined();
        // Asked by name: the window says it in BitLogin's own words, and Allow with it lets it.
        await shop.ask({ t: "want", more: ["items"] });
        const withIt = await shop.window();
        expect(await withIt.locator("#more-items").isVisible()).toBe(true);
        expect(await withIt.locator("#more-items").textContent()).toContain("Let this world put things it offers in your bag.");
        expect(await withIt.locator("#allow-more").textContent()).toBe("Allow, and let it put things it offers in my bag");
        await withIt.locator("#allow-more").click();
        expect((await shop.until((s) => Array.isArray(s.more))).more).toEqual(["items"]);

        // Only what the world's own file offers, and only an item whose note is found and is its maker's.
        expect(await shop.ask({ t: "bagAdd", item: item("unlisted") })).toMatchObject({ t: "refused", why: "item" });
        expect(await shop.ask({ t: "bagAdd", item: item("ghost") })).toMatchObject({ t: "refused", why: "item" });
        for (const note of [noteOf("brass-lantern"), noteOf("old-book"), noteOf("fourth"), noteOf("unlisted"), noteOf("members-only", [["guests", "no"]])]) await pool.publishAll(note, 5000);
        const farPool = new RelayPool([far.url]);
        try {
          await farPool.publishAll(noteOf("tin-cup"), 5000);
        } finally {
          farPool.closeAll();
        }

        // A first bag: their relays answered and had none. Signed by their key, the item last, no mark of the world.
        const bag1 = await shop.ask({ t: "bagAdd", item: item("brass-lantern"), remove: item("x"), tags: [["a", item("fourth")]] });
        expect(bag1).toMatchObject({ t: "bagAdded" });
        expect(bag1.had).toBeUndefined();
        expect(verifyNostrEvent(bag1.event)).toBe(true);
        expect(bag1.event).toMatchObject({ kind: 37308, pubkey: me, content: "", tags: [["d", "bag"], ["a", item("brass-lantern")], ["alt", "A bag: the items this person has"]] });
        // The world never published it. The next is still added to it: the signer keeps the last bag it signed.
        const bag2 = await shop.ask({ t: "bagAdd", item: item("old-book") });
        expect(items(bag2.event)).toEqual([item("brass-lantern"), item("old-book")]);
        expect(bag2.event.created_at).toBeGreaterThan(bag1.event.created_at);
        // One that is there: their bag as it is, nothing signed, nothing counted.
        const again = await shop.ask({ t: "bagAdd", item: item("brass-lantern") });
        expect(again).toMatchObject({ t: "bagAdded", had: true });
        expect(again.event.id).toBe(bag2.event.id);
        // An older bag of theirs handed over takes nothing back; a bag changed by the world is not theirs. And this
        // item's note is on none of the usual relays: it is found at the relay its naddr in the world's file names.
        const bag3 = await shop.ask({ t: "bagAdd", item: item("tin-cup"), bag: { ...bag1.event, tags: [["d", "bag"]], created_at: bag2.event.created_at + 500 } });
        expect(items(bag3.event)).toEqual([item("brass-lantern"), item("old-book"), item("tin-cup")]);
        // Three in a minute, and then "try later".
        expect(await shop.ask({ t: "bagAdd", item: item("fourth") })).toMatchObject({ t: "refused", why: "slow" });
        // `sign` still refuses a bag from a world for an account, and nothing names the world.
        expect((await shop.ask({ t: "sign", event: { kind: 37308, content: "", tags: [["d", "bag"]] } })).t).toBe("refused");
        expect(JSON.stringify([bag1.event, bag2.event, bag3.event])).not.toMatch(/bag-a\.example/u);
        await context.close();

        // ---- A guest: unasked, and only what its maker lets guests have.
        const fresh = await browser.newContext();
        await routed(fresh);
        const room = await visit(fresh, "https://g7.bitblocks.network");
        const made = await room.ask({ t: "want", family: FAMILY, guest: true });
        expect(made).toMatchObject({ unlocked: true, guest: true });
        const added = await room.ask({ t: "bagAdd", item: item("old-book") });
        expect(added).toMatchObject({ t: "bagAdded" });
        expect(verifyNostrEvent(added.event)).toBe(true);
        expect(added.event).toMatchObject({ kind: 37308, pubkey: made.pubkey });
        expect(items(added.event)).toEqual([item("old-book")]);
        expect(await room.ask({ t: "bagAdd", item: item("members-only") })).toMatchObject({ t: "refused", why: "item" });
        // Its bag whole is not a world's to sign: bagAdd is the one way in.
        expect((await room.ask({ t: "sign", event: { kind: 37308, content: "", tags: [["d", "bag"]] } })).t).toBe("refused");
        expect(JSON.stringify(await room.page.evaluate(() => (window as any).heard))).not.toMatch(/nsec1|"payload"|senderPublicKey/u);
      } finally {
        pool.closeAll();
        await browser.close();
        await far.close();
      }
    },
    240_000
  );

  /**
   * Someone holds a button for a tenth of a second or so, and a redraw in that time replaced it: no click was sent, and
   * someone who had pressed "Sign out" was still signed in (heldPress.ts). The redraw here is the account list's own.
   */
  it(
    "a press held while the widget is drawn again still lands: an account's row, Sign out, Sign in, and the space bar",
    async () => {
      const browser = await playwright!.chromium.launch();
      try {
        const page = await (await browser.newContext()).newPage();
        const cdp = await page.context().newCDPSession(page);
        await cdp.send("WebAuthn.enable");
        await cdp.send("WebAuthn.addVirtualAuthenticator", {
          options: { protocol: "ctap2", ctap2Version: "ctap2_1", transport: "internal", hasResidentKey: true, hasUserVerification: true, hasPrf: true, isUserVerified: true, automaticPresenceSimulation: true }
        });
        await page.goto(`${origin}/demo.html`, { waitUntil: "domcontentloaded" });
        const widget = page.locator("bitlogin-auth");
        const signedInAs = async () => (await page.evaluate(() => (window as any).bitlogin?.activeSession()))?.publicKey ?? null;
        const create = async () => {
          await widget.locator('[data-action="toggle-more"]').waitFor({ timeout: 30_000 });
          if ((await widget.locator('[data-action="goto-passkey"]').count()) === 0) await widget.locator('[data-action="toggle-more"]').click();
          await widget.locator('[data-action="goto-passkey"]').click();
          await widget.locator('[data-action="passkey-register"]').click();
          await widget.locator('[data-action="passkey-new"]').click();
          await completeRecoveryCeremony(widget);
          await widget.locator(".who .pubkey").waitFor({ timeout: 60_000 });
          return (await signedInAs())!;
        };
        /** The account list is read again and found changed, so the screen is drawn again. */
        const readAgain = () =>
          widget.evaluate(async (el: any) => {
            el.accounts = [];
            await el.refreshAccounts();
            return el.accounts.length as number;
          });
        /** Held by `down` and `up`, with a redraw due in between: the button is still the one that was pressed. */
        const heldThrough = async (selector: string, down: () => Promise<void>, up: () => Promise<void>) => {
          await page.waitForTimeout(200); // the press before this one is over, and holds nothing back
          const button = await widget.locator(selector).elementHandle();
          await readAgain(); // whatever the worker was still doing is done
          expect(await button!.evaluate((el) => el.isConnected), "the redraw is a real one").toBe(false);
          const from = Date.now();
          await down();
          // Found once it is held: the one that was pressed, whatever was drawn again before that.
          const now = await widget.locator(selector).elementHandle();
          expect(await readAgain()).toBeGreaterThan(0);
          await page.waitForTimeout(Math.max(0, 150 - (Date.now() - from)));
          const kept = await now!.evaluate((el) => el.isConnected);
          await up();
          expect(kept, `${selector} was replaced while it was held`).toBe(true);
        };
        const byMouse = async (selector: string) => {
          // The accounts screen reads its list as it opens and may be drawn again for it: that is over first, and then the
          // button is found, scrolled to and measured in one step, so nothing can replace it in between.
          const box = await widget.evaluate(async (el, wanted) => {
            await (el as any).refreshAccounts();
            const button = el.shadowRoot!.querySelector(wanted)!;
            button.scrollIntoView({ block: "center", behavior: "instant" });
            const { x, y, width, height } = button.getBoundingClientRect();
            return { x, y, width, height };
          }, selector);
          await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
          await heldThrough(selector, () => page.mouse.down(), () => page.mouse.up());
        };

        const first = await create();
        await widget.locator('[data-action="goto-accounts"]').click();
        await widget.locator('[data-action="account-add"]').click();
        await create();
        await widget.locator('button.link[data-action="goto-accounts"]', { hasText: "Switch account" }).waitFor({ timeout: 30_000 });
        await widget.locator('button.link[data-action="goto-accounts"]').click();

        await byMouse(`button.account-row[data-account="${first}"]`);
        await widget.locator(".who .pubkey", { hasText: encodeNpub(first) }).waitFor({ timeout: 30_000 });
        expect(await signedInAs()).toBe(first);

        await byMouse('[data-action="logout"]');
        await widget.locator('[data-action="goto-login"]').waitFor({ timeout: 30_000 });
        expect(await signedInAs()).toBeNull();

        await byMouse('[data-action="goto-login"]');
        await widget.locator('form[data-form="login"]').waitFor({ timeout: 30_000 });
        await widget.locator('.icon-back[data-action="goto-welcome"]').click();

        // By keyboard: the button in focus is in focus again after a redraw, and the space bar's press lands too.
        const inFocus = () => widget.evaluate((el) => (el.shadowRoot!.activeElement as HTMLElement | null)?.dataset.action ?? null);
        await widget.locator('[data-action="goto-create"]').focus();
        await heldThrough('[data-action="goto-create"]', () => page.keyboard.down("Space"), async () => {
          expect(await inFocus()).toBe("goto-create");
          await page.keyboard.up("Space");
        });
        await widget.locator('form[data-form="create-name"]').waitFor({ timeout: 30_000 });
      } finally {
        await browser.close();
      }
    },
    240_000
  );

  it(
    "several accounts are kept on one device, and switched between with no password (account-switching.md)",
    async () => {
      const sitePage = `<!doctype html><meta charset="utf-8"><title>a site that asks</title><button id="open">Sign in</button><button id="switch">Switch</button>
<iframe id="signer" src="${origin}/signer/index.html" style="width:1px;height:1px;border:0;position:absolute;left:-9px"></iframe>
<script type="module">
  const SIGNIN = "${origin}";
  const frame = document.getElementById("signer");
  window.heard = [];
  addEventListener("message", (e) => window.heard.push({ origin: e.origin, data: e.data }));
  document.getElementById("open").onclick = () => { window.open(SIGNIN + "/connect/index.html", "bitlogin-connect", "popup,width=460,height=660"); };
  document.getElementById("switch").onclick = () => { window.open(SIGNIN + "/connect/index.html#switch", "bitlogin-connect", "popup,width=460,height=660"); };
  window.ask = (message, wait = 2500) => new Promise((done) => {
    const id = "q" + Math.random().toString(36).slice(2, 8);
    const on = (e) => { if (e.source === frame.contentWindow && e.origin === SIGNIN && e.data && e.data.id === id) { removeEventListener("message", on); done(e.data); } };
    addEventListener("message", on);
    frame.contentWindow.postMessage({ nswp: "nswp-signer", v: 1, id, ...message }, SIGNIN);
    setTimeout(() => done({ t: "no answer" }), wait);
  });
</script>`;
      const asking = createServer((_req, res) => {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
        res.end(sitePage);
      });
      await new Promise<void>((resolve) => asking.listen(0, "127.0.0.1", () => resolve()));
      const askingAddress = asking.address();
      const site = `http://127.0.0.1:${typeof askingAddress === "object" && askingAddress ? askingAddress.port : 0}`;
      const browser = await playwright!.chromium.launch();
      try {
        const context = await browser.newContext();
        const account = await context.newPage();
        const cdp = await context.newCDPSession(account);
        await cdp.send("WebAuthn.enable");
        await cdp.send("WebAuthn.addVirtualAuthenticator", {
          options: { protocol: "ctap2", ctap2Version: "ctap2_1", transport: "internal", hasResidentKey: true, hasUserVerification: true, hasPrf: true, isUserVerified: true, automaticPresenceSimulation: true }
        });
        await account.goto(`${origin}/demo.html`, { waitUntil: "domcontentloaded" });
        const widget = account.locator("bitlogin-auth");
        const signedInAs = async () => (await account.evaluate(() => window.bitlogin?.activeSession()))?.publicKey ?? null;
        /** A new account, with a new passkey, from the welcome screen. */
        const create = async () => {
          await widget.locator('[data-action="toggle-more"]').waitFor({ timeout: 30_000 });
          if ((await widget.locator('[data-action="goto-passkey"]').count()) === 0) await widget.locator('[data-action="toggle-more"]').click();
          await widget.locator('[data-action="goto-passkey"]').click();
          await widget.locator('[data-action="passkey-register"]').click();
          await widget.locator('[data-action="passkey-new"]').waitFor({ timeout: 30_000 });
          await widget.locator('[data-action="passkey-new"]').click();
          await completeRecoveryCeremony(widget);
          await widget.locator(".who .pubkey").waitFor({ timeout: 60_000 });
          return (await signedInAs())!;
        };

        // The first account. With one account here, the signed-in view offers to add another.
        const first = await create();
        await widget.locator('[data-action="goto-accounts"]', { hasText: "Add another account" }).waitFor({ timeout: 30_000 });
        const events: string[] = [];
        await account.exposeFunction("noteEvent", (name: string) => void events.push(name));
        await account.evaluate(() => {
          const el = document.querySelector("bitlogin-auth")!;
          el.addEventListener("bitlogin-login", () => (window as any).noteEvent("login"));
          el.addEventListener("bitlogin-logout", () => (window as any).noteEvent("logout"));
        });
        await widget.locator('[data-action="goto-accounts"]').click();
        expect(await widget.locator(".account-row").count()).toBe(1);
        await widget.locator('[data-action="account-add"]').click();
        // Nobody is signed in, the host was told, and the first account is still kept: it is offered by name.
        await widget.locator("[data-continue-as] .account-row").waitFor({ timeout: 30_000 });
        expect(await signedInAs()).toBeNull();
        expect(await account.evaluate(() => (window as any).bitlogin.readCachedSession())).toBeNull();
        expect(events).toEqual(["logout"]);
        expect(await widget.locator(`[data-continue-as] [data-account="${first}"]`).count()).toBe(1);

        // The second account, made the ordinary way. Both are kept now.
        const second = await create();
        expect(second).not.toBe(first);
        await widget.locator('button.link[data-action="goto-accounts"]', { hasText: "Switch account" }).waitFor({ timeout: 30_000 });
        await widget.locator('button.link[data-action="goto-accounts"]').click();
        expect(await widget.locator(".account-row").count()).toBe(2);
        expect(await widget.locator(`.account-row.current[data-account="${second}"]`).count()).toBe(1);

        // Switch back to the first: one press, nothing typed, no passkey asked for.
        events.length = 0;
        await widget.locator(`button.account-row[data-account="${first}"]`).click();
        await widget.locator(".who .pubkey", { hasText: encodeNpub(first) }).waitFor({ timeout: 30_000 });
        expect(await signedInAs()).toBe(first);
        expect(events).toEqual(["logout", "login"]);
        expect((await account.evaluate(() => (window as any).bitlogin.readCachedSession())).pubkey).toBe(first);
        // It signs as the account it says it is.
        const signed = await account.evaluate(() => (window as any).nostr.signEvent({ kind: 1, created_at: 1, tags: [], content: "as the first" }));
        expect(signed.pubkey).toBe(first);
        expect(verifyNostrEvent(signed)).toBe(true);
        // Loaded again, it is still the one last switched to, and both are still kept.
        await account.reload({ waitUntil: "domcontentloaded" });
        await widget.locator(".who .pubkey", { hasText: encodeNpub(first) }).waitFor({ timeout: 30_000 });
        // Nothing kept for either is the key in the clear.
        const stored = await account.evaluate(async () => {
          const db = await new Promise<IDBDatabase>((resolve, reject) => {
            const open = indexedDB.open("bitlogin");
            open.onsuccess = () => resolve(open.result);
            open.onerror = () => reject(open.error);
          });
          const out: string[] = [];
          for (const name of Array.from(db.objectStoreNames)) {
            const all = await new Promise<unknown[]>((resolve) => {
              const req = db.transaction(name).objectStore(name).getAll();
              req.onsuccess = () => resolve(req.result);
              req.onerror = () => resolve([]);
            });
            out.push(JSON.stringify(all.map((v) => (typeof v === "string" ? v : String(v)))));
          }
          return out.join("");
        });
        expect(stored).not.toMatch(/everydayPrivateKeyHex|nsec1/u);

        // A site asks, for the first time, with two accounts kept here: the window asks which, and assumes neither.
        const page = await context.newPage();
        await page.goto(`${site}/`);
        await page.waitForFunction(() => (window as any).heard.some((m: any) => m.data?.t === "ready"), null, { timeout: 30_000 });
        const ask = (message: Record<string, unknown>) => page.evaluate((m) => (window as any).ask(m), message) as Promise<Record<string, any>>;
        const [popup] = await Promise.all([context.waitForEvent("page"), page.click("#open")]);
        await popup.locator("#choose").waitFor({ state: "visible", timeout: 30_000 });
        expect(await popup.locator("#ask").isVisible()).toBe(false);
        expect(await popup.locator("#choose-site").textContent()).toBe(site);
        expect(await popup.locator("#accounts .connect-account-row").count()).toBe(2);
        // The site has been told nothing.
        expect(await ask({ t: "state" })).toMatchObject({ unlocked: false });
        await popup.locator(`#accounts [data-pubkey="${second}"]`).click();
        await popup.locator("#ask").waitFor({ state: "visible", timeout: 30_000 });
        expect(await popup.locator("#who-key").textContent()).toBe(encodeNpub(second));
        await popup.waitForTimeout(1000);
        await popup.locator("#allow").click();
        await page.waitForFunction(() => (window as any).heard.some((m: any) => m.data?.t === "state" && m.data.unlocked), null, { timeout: 30_000 });
        expect(await ask({ t: "state" })).toMatchObject({ unlocked: true, pubkey: second });
        if (!popup.isClosed()) await popup.waitForEvent("close", { timeout: 10_000 }).catch(() => popup.close());

        // The site's own "switch account": the window opens at the chooser, and the site is then the other one.
        const [switching] = await Promise.all([context.waitForEvent("page"), page.click("#switch")]);
        await switching.locator("#choose").waitFor({ state: "visible", timeout: 30_000 });
        await switching.locator(`#accounts [data-pubkey="${first}"]`).click();
        await switching.locator("#ask").waitFor({ state: "visible", timeout: 30_000 });
        expect(await switching.locator("#who-key").textContent()).toBe(encodeNpub(first));
        await switching.waitForTimeout(1000);
        await switching.locator("#allow").click();
        await page.waitForFunction((pk) => (window as any).heard.some((m: any) => m.data?.t === "state" && m.data.pubkey === pk), first, { timeout: 30_000 });
        const note = await ask({ t: "sign", event: { kind: 1, content: "as the first, at a site", tags: [] } });
        expect(note.event.pubkey).toBe(first);
        if (!switching.isClosed()) await switching.waitForEvent("close", { timeout: 10_000 }).catch(() => switching.close());

        // The lock covers every account kept here. Turned on as one, it seals the other too: after "Lock now",
        // switching to the other asks for the PIN, and then opens it.
        await account.reload({ waitUntil: "domcontentloaded" });
        await widget.locator(".who .pubkey", { hasText: encodeNpub(first) }).waitFor({ timeout: 30_000 });
        await widget.locator('[data-action="goto-lock-settings"]').click();
        await widget.locator('form[data-form="lock-enable"] input[name="newLockPin"]').fill("246810");
        await widget.locator('form[data-form="lock-enable"] input[name="newLockPinAgain"]').fill("246810");
        await widget.locator('form[data-form="lock-enable"] button[type="submit"]').click();
        await widget.locator('[data-action="lock-off"]').waitFor({ timeout: 60_000 });
        await widget.locator('[data-action="goto-dashboard"]').click();
        await widget.locator('[data-action="lock-now"]').click();
        await widget.locator('form[data-form="lock-open"]').waitFor({ timeout: 30_000 });
        expect(await signedInAs()).toBeNull();
        await widget.locator('form[data-form="lock-open"] input[name="lockPin"]').fill("246810");
        await widget.locator('form[data-form="lock-open"] button[type="submit"]').click();
        await widget.locator(".who .pubkey", { hasText: encodeNpub(first) }).waitFor({ timeout: 60_000 });
        await widget.locator('button.link[data-action="goto-accounts"]').click();
        await widget.locator(`button.account-row[data-account="${second}"]`).click();
        await widget.locator(".who .pubkey", { hasText: encodeNpub(second) }).waitFor({ timeout: 30_000 });
        expect(await signedInAs()).toBe(second);

        // Log out forgets the account that is signed in, on this device, and leaves the other: it is offered.
        await widget.locator('[data-action="logout"]').click();
        await widget.locator("[data-continue-as] .account-row").waitFor({ timeout: 30_000 });
        expect(await widget.locator("[data-continue-as] .account-row").count()).toBe(1);
        expect(await widget.locator(`[data-continue-as] [data-account="${first}"]`).count()).toBe(1);
        await widget.locator(`[data-continue-as] [data-account="${first}"]`).click();
        await widget.locator(".who .pubkey", { hasText: encodeNpub(first) }).waitFor({ timeout: 60_000 });
        expect(await signedInAs()).toBe(first);
        // The last one logged out of leaves nothing kept.
        await widget.locator('[data-action="logout"]').click();
        await widget.locator('[data-action="goto-login"]').waitFor({ timeout: 30_000 });
        await account.waitForTimeout(500);
        expect(await widget.locator("[data-continue-as]").count()).toBe(0);
        await account.reload({ waitUntil: "domcontentloaded" });
        await widget.locator('[data-action="goto-login"]').waitFor({ timeout: 30_000 });
        expect(await widget.locator("[data-continue-as]").count()).toBe(0);
        expect(await signedInAs()).toBeNull();
      } finally {
        await browser.close();
        asking.close();
      }
    },
    300_000
  );

  it(
    "the embedded signer loads itself again, once, when one of its files fails to arrive",
    async () => {
      const asking = createServer((_req, res) => {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
        res.end(`<!doctype html><meta charset="utf-8"><title>a site that asks</title>
<iframe id="signer" src="${origin}/signer/index.html"></iframe>
<script>window.heard = []; addEventListener("message", (e) => window.heard.push({ origin: e.origin, data: e.data }));</script>`);
      });
      await new Promise<void>((resolve) => asking.listen(0, "127.0.0.1", () => resolve()));
      const askingAddress = asking.address();
      const site = `http://127.0.0.1:${typeof askingAddress === "object" && askingAddress ? askingAddress.port : 0}`;
      const browser = await playwright!.chromium.launch();
      try {
        // What a deploy can do to a page caught in the middle of it: the signer's file is not there the first time.
        const context = await browser.newContext();
        let asked = 0;
        await context.route("**/vendor/bitlogin/bitlogin-signer.js", (route) => (++asked === 1 ? route.abort() : route.continue()));
        const page = await context.newPage();
        await page.goto(`${site}/`);
        await page.waitForFunction(() => (window as any).heard.some((m: any) => m.data?.t === "ready"), null, { timeout: 30_000 });
        expect(asked).toBe(2);
        expect(page.frames().find((f) => f.url().startsWith(`${origin}/signer/`))!.url()).toContain("again=1");
        await context.close();

        // A file that never arrives: it tries once more and then stops. It does not load itself for ever.
        const broken = await browser.newContext();
        let tries = 0;
        await broken.route("**/vendor/bitlogin/bitlogin-signer.js", (route) => {
          tries++;
          return route.abort();
        });
        const silent = await broken.newPage();
        await silent.goto(`${site}/`);
        await silent.waitForTimeout(3000);
        expect(tries).toBe(2);
        expect(await silent.evaluate(() => (window as any).heard.length)).toBe(0);
      } finally {
        await browser.close();
        asking.close();
      }
    },
    120_000
  );

  it(
    "a file saved from Export identity is taken back in by \"Restore from an export file\"",
    async () => {
      const browser = await playwright!.chromium.launch();
      try {
        const context = await browser.newContext({ acceptDownloads: true });
        const account = await context.newPage();
        const cdp = await context.newCDPSession(account);
        await cdp.send("WebAuthn.enable");
        await cdp.send("WebAuthn.addVirtualAuthenticator", {
          options: { protocol: "ctap2", ctap2Version: "ctap2_1", transport: "internal", hasResidentKey: true, hasUserVerification: true, hasPrf: true, isUserVerified: true, automaticPresenceSimulation: true }
        });
        await account.goto(`${origin}/demo.html`, { waitUntil: "domcontentloaded" });
        const widget = account.locator("bitlogin-auth");
        await widget.locator('[data-action="toggle-more"]').waitFor({ timeout: 30_000 });
        await widget.locator('[data-action="toggle-more"]').click();
        // The way back in is offered beside the other ways to sign in.
        expect(await widget.locator('[data-action="goto-restore-file"]').count()).toBe(1);
        await widget.locator('[data-action="goto-passkey"]').click();
        await widget.locator('[data-action="passkey-register"]').click();
        await widget.locator('[data-action="passkey-new"]').waitFor({ timeout: 30_000 });
        await widget.locator('[data-action="passkey-new"]').click();
        await completeRecoveryCeremony(widget);
        await widget.locator(".who .pubkey").waitFor({ timeout: 60_000 });
        const me = (await account.evaluate(() => window.bitlogin?.activeSession()))!.publicKey;

        // Both files, saved the ordinary way from Export identity.
        await widget.locator('[data-action="goto-export"]').first().click();
        const [exportDownload] = await Promise.all([account.waitForEvent("download"), widget.locator('[data-action="download-recovery-export"]').click()]);
        expect(exportDownload.suggestedFilename()).toBe("bitlogin-recovery-export.json");
        const exportPath = await exportDownload.path();
        await widget.locator('[data-action="reveal-nsec"]').click();
        await widget.locator('[data-action="download-key-backup"]').waitFor({ timeout: 30_000 });
        const [keyDownload] = await Promise.all([account.waitForEvent("download"), widget.locator('[data-action="download-key-backup"]').click()]);
        expect(keyDownload.suggestedFilename()).toBe("bitlogin-private-key.txt");
        const keyPath = await keyDownload.path();
        // The screen says how each is brought back.
        expect(await widget.evaluate((el) => el.shadowRoot!.textContent)).toContain("Restore from an export file");

        await widget.locator('[data-action="goto-dashboard"]').click();
        await widget.locator('[data-action="logout"]').click();
        await widget.locator('[data-action="goto-login"]').waitFor({ timeout: 30_000 });
        const openRestore = async () => {
          if ((await widget.locator('[data-action="goto-restore-file"]').count()) === 0) await widget.locator('[data-action="toggle-more"]').click();
          await widget.locator('[data-action="goto-restore-file"]').click();
          await widget.locator('input[name="restoreFile"]').waitFor({ timeout: 30_000 });
        };

        // The recovery export: it is read, and the recovery phrase is asked for, with the file already loaded.
        await openRestore();
        await widget.locator('input[name="restoreFile"]').setInputFiles(exportPath);
        await widget.locator('form[data-form="recover-phrase"]').waitFor({ timeout: 30_000 });
        expect(await widget.locator(".notice.info").textContent()).toContain("Loaded recovery export");
        // The file alone restores nothing: nobody is signed in.
        expect(await account.evaluate(() => window.bitlogin?.activeSession() ?? null)).toBeNull();

        // The key file: the identity it holds is shown, and it is the account's own, before anything is made.
        await widget.locator('[data-action="goto-welcome"]').first().click();
        await openRestore();
        await widget.locator('input[name="restoreFile"]').setInputFiles(keyPath);
        await widget.locator('[data-action="import-continue"]').waitFor({ timeout: 30_000 });
        expect((await widget.locator(".credential-box").textContent())?.trim()).toBe(encodeNpub(me));
        // The key itself is not put on the page.
        expect(await widget.evaluate((el) => el.shadowRoot!.innerHTML)).not.toMatch(/nsec1[a-z0-9]{20,}/u);
        expect(await account.evaluate(() => window.bitlogin?.activeSession() ?? null)).toBeNull();

        // A file that is neither is refused, in words, and nothing happens.
        await widget.locator('[data-action="goto-welcome"]').first().click();
        await openRestore();
        await widget.locator('input[name="restoreFile"]').setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("shopping list") });
        await widget.locator(".notice.error", { hasText: "not a file BitLogin" }).waitFor({ timeout: 30_000 });
        expect(await widget.locator('input[name="restoreFile"]').count()).toBe(1);
      } finally {
        await browser.close();
      }
    },
    180_000
  );

  it(
    "every way in and every way back: a created account and an imported key, restored by password, phrase, key and file",
    async () => {
      const browser = await playwright!.chromium.launch();
      const tag = getPublicKeyHex(generatePrivateKey()).slice(0, 6);
      /** A device that has never seen the account: its own storage, nothing kept. */
      const device = async () => {
        const context = await browser.newContext({ acceptDownloads: true });
        const page = await context.newPage();
        await page.goto(`${origin}/demo.html`, { waitUntil: "domcontentloaded" });
        const widget = page.locator("bitlogin-auth");
        await widget.locator('[data-action="toggle-more"]').waitFor({ timeout: 30_000 });
        const more = async (action: string) => {
          if ((await widget.locator(`[data-action="${action}"]`).count()) === 0) await widget.locator('[data-action="toggle-more"]').click();
          await widget.locator(`[data-action="${action}"]`).click();
        };
        const who = async () => (await page.evaluate(() => window.bitlogin?.activeSession() ?? null))?.publicKey ?? null;
        const signedIn = async () => {
          await widget.locator(".who .pubkey").waitFor({ timeout: 90_000 });
          return (await who())!;
        };
        const error = () => widget.locator(".notice.error").first();
        let lastError = "";
        /** The name, the generated password, and the rest of setting an account up. For an imported key, the key step too. */
        const setUp = async (name: string, imported: boolean) => {
          await widget.locator('form[data-form="create-name"] input[name="loginName"]').fill(name);
          await widget.locator('form[data-form="create-name"] button[type="submit"]').click();
          await widget.locator("#credential-box").waitFor({ timeout: 30_000 });
          const password = ((await widget.locator("#credential-box").textContent()) ?? "").trim();
          await widget.locator("#saved-check").check();
          await widget.locator('form[data-form="create-credential"] button[type="submit"]').click();
          const phrase = (await completeRecoveryCeremony(widget)).join(" ");
          if (imported) {
            await widget.locator("#key-saved-check").waitFor({ timeout: 60_000 });
            await widget.locator("#key-saved-check").check();
            await widget.locator('form[data-form="save-key"] button[type="submit"]').click();
          }
          return { name, password, phrase, pubkey: await signedIn() };
        };
        const create = async (name: string) => {
          await widget.locator('[data-action="goto-create"]').click();
          return setUp(name, false);
        };
        const importKey = async (key: string, name: string) => {
          await more("goto-import");
          await widget.locator('form[data-form="import-key"] input[name="importKey"]').fill(key);
          await widget.locator('form[data-form="import-key"] button[type="submit"]').click();
          await widget.locator('[data-action="import-continue"]').waitFor({ timeout: 30_000 });
          const shown = ((await widget.locator(".credential-box").textContent()) ?? "").trim();
          // Nobody imports a key without being told where it will be kept, and saying they read it.
          const risk = (await widget.locator("[data-import-risk]").textContent()) ?? "";
          for (const said of ["stored on public Nostr relays, encrypted", "Anyone can download", "can't be taken back", "can't be changed"]) expect(risk, said).toContain(said);
          expect(await widget.locator("[data-import-instead]").textContent()).toContain("Start a fresh account");
          await widget.locator('[data-action="import-continue"]').click();
          await widget.locator(".notice.error").waitFor({ timeout: 30_000 });
          expect(await widget.locator(".notice.error").textContent()).toContain("Tick the box");
          expect(await widget.locator('form[data-form="create-name"]').count()).toBe(0);
          await widget.locator("#import-ack-check").check();
          await widget.locator('[data-action="import-continue"]').click();
          return { shown, ...(await setUp(name, true)) };
        };
        const login = async (name: string, password: string) => {
          await widget.locator('[data-action="goto-login"]').click();
          await widget.locator('form[data-form="login"] input[name="loginName"]').fill(name);
          await widget.locator('form[data-form="login"] input[name="password"]').fill(password);
          await widget.locator('form[data-form="login"] button[type="submit"]').click();
        };
        /** Enter the phrase, with the recovery export where one is given. Says which step came next. */
        const recover = async (phrase: string, exportPath?: string): Promise<"found" | "rebuild" | "error"> => {
          await more("goto-recover");
          await widget.locator('form[data-form="recover-phrase"] input[name="phrase"]').fill(phrase);
          if (exportPath) {
            await widget.locator('input[name="offlineExportFile"]').setInputFiles(exportPath);
            await widget.locator(".notice.info", { hasText: "Loaded recovery export" }).waitFor({ timeout: 30_000 });
            await widget.locator('form[data-form="recover-phrase"] input[name="phrase"]').fill(phrase);
          }
          await widget.locator('form[data-form="recover-phrase"] button[type="submit"]').click();
          const next = await Promise.race([
            widget.locator('form[data-form="recover-new-credentials"]').waitFor({ timeout: 90_000 }).then(() => "found" as const),
            widget.locator('[data-action="rebuild-confirm"]').waitFor({ timeout: 90_000 }).then(() => "rebuild" as const),
            error().waitFor({ timeout: 90_000 }).then(() => "error" as const)
          ]);
          if (next === "error") lastError = ((await error().textContent()) ?? "").trim();
          return next;
        };
        /** After the phrase was accepted: a new login name, the new generated password, and in. */
        const finishRecovery = async (name: string) => {
          await widget.locator('form[data-form="recover-new-credentials"] input[name="newLoginName"]').fill(name);
          const password = ((await widget.locator("#credential-box").textContent()) ?? "").trim();
          await widget.locator('form[data-form="recover-new-credentials"] button[type="submit"]').click();
          return { name, password, pubkey: await signedIn() };
        };
        /** Both files from Export identity, and the key as it is shown. */
        const exportAll = async () => {
          await widget.locator('[data-action="goto-export"]').first().click();
          const [exportDownload] = await Promise.all([page.waitForEvent("download"), widget.locator('[data-action="download-recovery-export"]').click()]);
          await widget.locator('[data-action="reveal-nsec"]').click();
          await widget.locator('[data-action="download-key-backup"]').waitFor({ timeout: 30_000 });
          const nsec = ((await widget.locator("#credential-box").textContent()) ?? "").trim();
          const [keyDownload] = await Promise.all([page.waitForEvent("download"), widget.locator('[data-action="download-key-backup"]').click()]);
          // Kept past this device's life: a browser's own copy of a download goes when its context is closed.
          const kept = mkdtempSync(join(saved, "files-"));
          const files = { exportPath: join(kept, exportDownload.suggestedFilename()), keyPath: join(kept, keyDownload.suggestedFilename()), nsec };
          await exportDownload.saveAs(files.exportPath);
          await keyDownload.saveAs(files.keyPath);
          await widget.locator('[data-action="goto-dashboard"]').click();
          return files;
        };
        const restoreFile = async (path: string) => {
          await more("goto-restore-file");
          await widget.locator('input[name="restoreFile"]').setInputFiles(path);
        };
        /** It signs as who it says it is: the last word on whether an account really came back. */
        const signs = async () => {
          const event = await page.evaluate(() => (window as any).nostr.signEvent({ kind: 1, created_at: 1, tags: [], content: "back" }));
          return verifyNostrEvent(event) ? (event.pubkey as string) : null;
        };
        return { context, page, widget, more, who, signedIn, error, said: () => lastError, create, importKey, login, recover, finishRecovery, exportAll, restoreFile, signs, close: () => context.close() };
      };
      const dropEverything = () => relays.forEach((relay) => relay.wipeAllData());
      const saved = mkdtempSync(join(tmpdir(), "bitlogin-restore-"));

      try {
        // ================= An account BitLogin made: a login name and a generated password. =================
        const first = await device();
        const made = await first.create(`made${tag}`);
        expect(made.password.length).toBeGreaterThan(20);
        expect(made.phrase.split(" ")).toHaveLength(12);
        expect(await first.signs()).toBe(made.pubkey);
        const madeFiles = await first.exportAll();
        expect(madeFiles.nsec).toMatch(/^nsec1[a-z0-9]{58}$/u);
        await first.close();

        // 1. Another device, the login name and password.
        let d = await device();
        await d.login(made.name, made.password);
        expect(await d.signedIn()).toBe(made.pubkey);
        expect(await d.signs()).toBe(made.pubkey);
        await d.close();

        // A wrong password signs nobody in, and says so. So does a name nobody has.
        d = await device();
        await d.login(made.name, `${made.password}x`);
        await d.error().waitFor({ timeout: 90_000 });
        expect(await d.who()).toBeNull();
        await d.close();

        // 2. The key itself, pasted under "Import a Nostr key", is the same identity under a new login.
        d = await device();
        const rewrapped = await d.importKey(madeFiles.nsec, `rewrap${tag}`);
        expect(rewrapped.shown).toBe(encodeNpub(made.pubkey));
        expect(rewrapped.pubkey).toBe(made.pubkey);
        expect(await d.signs()).toBe(made.pubkey);
        await d.close();

        // 3. The recovery phrase, while relays still hold the account. Written carelessly: capitals and extra spaces.
        d = await device();
        const careless = await d.recover(`  ${made.phrase.toUpperCase().replace(/ /gu, "   ")} `);
        expect(careless === "error" ? d.said() : careless).toBe("found");
        const recovered = await d.finishRecovery(`recov${tag}`);
        expect(recovered.pubkey).toBe(made.pubkey);
        expect(await d.signs()).toBe(made.pubkey);
        await d.close();
        // The new login it set works on another device.
        d = await device();
        await d.login(recovered.name, recovered.password);
        expect(await d.signedIn()).toBe(made.pubkey);
        await d.close();

        // A phrase that is not one is refused; so is a real one that belongs to nobody (it would only rebuild).
        d = await device();
        expect(await d.recover("these are not twelve words from the list at all sorry no")).toBe("error");
        expect(await d.who()).toBeNull();
        await d.close();

        // 4. Every relay drops everything. The phrase and the recovery export file bring the whole account back.
        dropEverything();
        d = await device();
        expect(await d.recover(made.phrase, madeFiles.exportPath)).toBe("found");
        const fromFile = await d.finishRecovery(`file${tag}`);
        expect(fromFile.pubkey).toBe(made.pubkey);
        expect(await d.signs()).toBe(made.pubkey);
        await d.close();

        // The same, through "Restore from an export file": the file first, then the phrase.
        dropEverything();
        d = await device();
        await d.restoreFile(madeFiles.exportPath);
        await d.widget.locator('form[data-form="recover-phrase"]').waitFor({ timeout: 30_000 });
        expect(await d.widget.locator(".notice.info").textContent()).toContain("Loaded recovery export");
        await d.widget.locator('form[data-form="recover-phrase"] input[name="phrase"]').fill(made.phrase);
        await d.widget.locator('form[data-form="recover-phrase"] button[type="submit"]').click();
        await d.widget.locator('form[data-form="recover-new-credentials"]').waitFor({ timeout: 90_000 });
        expect((await d.finishRecovery(`file2${tag}`)).pubkey).toBe(made.pubkey);
        await d.close();

        // The export file with somebody else's phrase restores nothing.
        dropEverything();
        d = await device();
        const strangerDevice = await device();
        const stranger = await strangerDevice.create(`other${tag}`);
        await strangerDevice.close();
        dropEverything();
        const wrongPhrase = await d.recover(stranger.phrase, madeFiles.exportPath);
        expect(wrongPhrase).not.toBe("found");
        expect(await d.who()).toBeNull();
        await d.close();

        // 5. Every relay drops everything, and there is no file. The phrase alone rebuilds the identity it made.
        dropEverything();
        d = await device();
        expect(await d.recover(made.phrase)).toBe("rebuild");
        expect(((await d.widget.locator(".credential-box").textContent()) ?? "").trim()).toBe(encodeNpub(made.pubkey));
        await d.widget.locator('[data-action="rebuild-confirm"]').click();
        await d.widget.locator('form[data-form="recover-new-credentials"]').waitFor({ timeout: 90_000 });
        const rebuilt = await d.finishRecovery(`rebuilt${tag}`);
        expect(rebuilt.pubkey).toBe(made.pubkey);
        expect(await d.signs()).toBe(made.pubkey);
        await d.close();
        // And what it rebuilt is an account again: signed in to by name and password on another device.
        d = await device();
        await d.login(rebuilt.name, rebuilt.password);
        expect(await d.signedIn()).toBe(made.pubkey);
        await d.close();

        // 6. The key file, through "Restore from an export file", with every relay empty.
        dropEverything();
        d = await device();
        await d.restoreFile(madeFiles.keyPath);
        await d.widget.locator('[data-action="import-continue"]').waitFor({ timeout: 30_000 });
        expect(((await d.widget.locator(".credential-box").textContent()) ?? "").trim()).toBe(encodeNpub(made.pubkey));
        await d.widget.locator("#import-ack-check").check();
        await d.widget.locator('[data-action="import-continue"]').click();
        const fromKeyFile = await d.widget.locator('form[data-form="create-name"]').waitFor({ timeout: 30_000 }).then(async () => {
          await d.widget.locator('form[data-form="create-name"] input[name="loginName"]').fill(`keyfile${tag}`);
          await d.widget.locator('form[data-form="create-name"] button[type="submit"]').click();
          await d.widget.locator("#credential-box").waitFor({ timeout: 30_000 });
          await d.widget.locator("#saved-check").check();
          await d.widget.locator('form[data-form="create-credential"] button[type="submit"]').click();
          await completeRecoveryCeremony(d.widget);
          await d.widget.locator("#key-saved-check").waitFor({ timeout: 60_000 });
          await d.widget.locator("#key-saved-check").check();
          await d.widget.locator('form[data-form="save-key"] button[type="submit"]').click();
          return d.signedIn();
        });
        expect(fromKeyFile).toBe(made.pubkey);
        expect(await d.signs()).toBe(made.pubkey);
        await d.close();

        // ================= A key from outside, imported and wrapped. =================
        dropEverything();
        const outside = generatePrivateKey();
        const outsidePub = getPublicKeyHex(outside);
        const second = await device();
        const wrapped = await second.importKey(encodeNsec(outside), `wrap${tag}`);
        expect(wrapped.shown).toBe(encodeNpub(outsidePub));
        expect(wrapped.pubkey).toBe(outsidePub);
        expect(await second.signs()).toBe(outsidePub);
        const wrappedFiles = await second.exportAll();
        // What Export identity shows is the key that was imported, unchanged.
        expect(wrappedFiles.nsec).toBe(encodeNsec(outside));
        await second.close();

        // The same key as 64 hex characters is the same identity.
        d = await device();
        await d.more("goto-import");
        await d.widget.locator('form[data-form="import-key"] input[name="importKey"]').fill(Array.from(outside, (b) => b.toString(16).padStart(2, "0")).join(""));
        await d.widget.locator('form[data-form="import-key"] button[type="submit"]').click();
        await d.widget.locator('[data-action="import-continue"]').waitFor({ timeout: 30_000 });
        expect(((await d.widget.locator(".credential-box").textContent()) ?? "").trim()).toBe(encodeNpub(outsidePub));
        await d.close();
        // Something that is no key is refused.
        d = await device();
        await d.more("goto-import");
        await d.widget.locator('form[data-form="import-key"] input[name="importKey"]').fill("nsec1notakeyatall");
        await d.widget.locator('form[data-form="import-key"] button[type="submit"]').click();
        await d.error().waitFor({ timeout: 30_000 });
        expect(await d.widget.locator('[data-action="import-continue"]').count()).toBe(0);
        await d.close();

        // 1. Another device, its login name and password.
        d = await device();
        await d.login(wrapped.name, wrapped.password);
        expect(await d.signedIn()).toBe(outsidePub);
        expect(await d.signs()).toBe(outsidePub);
        await d.close();

        // 2. Its recovery phrase, while relays hold the account: the imported key comes back, not a new one.
        d = await device();
        expect(await d.recover(wrapped.phrase)).toBe("found");
        expect((await d.finishRecovery(`wraprec${tag}`)).pubkey).toBe(outsidePub);
        expect(await d.signs()).toBe(outsidePub);
        await d.close();

        // 3. Every relay drops everything. The phrase alone cannot bring an imported key back, and does not
        //    pretend to: what it offers to rebuild is a different identity, shown, with a warning. Not taken.
        dropEverything();
        d = await device();
        expect(await d.recover(wrapped.phrase)).toBe("rebuild");
        const offered = ((await d.widget.locator(".credential-box").textContent()) ?? "").trim();
        expect(offered).toMatch(/^npub1/u);
        expect(offered).not.toBe(encodeNpub(outsidePub));
        expect(await d.widget.locator(".notice.warn", { hasText: "Only continue if this is your npub" }).count()).toBe(1);
        expect(await d.who()).toBeNull();
        await d.close();

        // 4. Still nothing on any relay: the phrase with the recovery export file brings the imported key back.
        d = await device();
        expect(await d.recover(wrapped.phrase, wrappedFiles.exportPath)).toBe("found");
        expect((await d.finishRecovery(`wrapfile${tag}`)).pubkey).toBe(outsidePub);
        expect(await d.signs()).toBe(outsidePub);
        await d.close();

        // 5. The key file, through "Restore from an export file", wraps the same identity again.
        dropEverything();
        d = await device();
        await d.restoreFile(wrappedFiles.keyPath);
        await d.widget.locator('[data-action="import-continue"]').waitFor({ timeout: 30_000 });
        expect(((await d.widget.locator(".credential-box").textContent()) ?? "").trim()).toBe(encodeNpub(outsidePub));
        await d.close();

        // 6. A passkey, with "I already have a Nostr key": the same identity behind a passkey.
        dropEverything();
        d = await device();
        const cdp = await d.context.newCDPSession(d.page);
        await cdp.send("WebAuthn.enable");
        await cdp.send("WebAuthn.addVirtualAuthenticator", {
          options: { protocol: "ctap2", ctap2Version: "ctap2_1", transport: "internal", hasResidentKey: true, hasUserVerification: true, hasPrf: true, isUserVerified: true, automaticPresenceSimulation: true }
        });
        await d.more("goto-passkey");
        await d.widget.locator('[data-action="passkey-register"]').click();
        await d.widget.locator('[data-action="passkey-import"]').waitFor({ timeout: 30_000 });
        await d.widget.locator('[data-action="passkey-import"]').click();
        await d.widget.locator('form[data-form="import-key"] input[name="importKey"]').fill(encodeNsec(outside));
        await d.widget.locator('form[data-form="import-key"] button[type="submit"]').click();
        await d.widget.locator('[data-action="import-continue"]').waitFor({ timeout: 30_000 });
        await d.widget.locator("#import-ack-check").check();
        await d.widget.locator('[data-action="import-continue"]').click();
        await completeRecoveryCeremony(d.widget);
        await d.widget.locator("#key-saved-check").waitFor({ timeout: 60_000 });
        await d.widget.locator("#key-saved-check").check();
        await d.widget.locator('form[data-form="save-key"] button[type="submit"]').click();
        expect(await d.signedIn()).toBe(outsidePub);
        expect(await d.signs()).toBe(outsidePub);
        // Signed out and back in with the passkey alone.
        await d.widget.locator('[data-action="logout"]').click();
        await d.widget.locator('[data-action="goto-login"]').waitFor({ timeout: 30_000 });
        await d.more("goto-passkey");
        await d.widget.locator('[data-action="passkey-auth"]').click();
        expect(await d.signedIn()).toBe(outsidePub);
        await d.close();
      } finally {
        await browser.close();
        rmSync(saved, { recursive: true, force: true });
      }
    },
    900_000
  );

  it(
    "a site that asks for more than it may have is told so at once, and so is the user in the window",
    async () => {
      const sitePage = `<!doctype html><meta charset="utf-8"><title>a site that asks for a lot</title><button id="open">Sign in</button>
<iframe id="signer" src="${origin}/signer/index.html" style="width:1px;height:1px;border:0;position:absolute;left:-9px"></iframe>
<script type="module">
  const SIGNIN = "${origin}";
  const frame = document.getElementById("signer");
  window.heard = [];
  addEventListener("message", (e) => window.heard.push({ origin: e.origin, data: e.data }));
  document.getElementById("open").onclick = () => { window.open(SIGNIN + "/connect/index.html", "bitlogin-connect", "popup,width=460,height=660"); };
  window.ask = (message, wait = 2500) => new Promise((done) => {
    const id = "q" + Math.random().toString(36).slice(2, 8);
    const on = (e) => { if (e.source === frame.contentWindow && e.origin === SIGNIN && e.data && e.data.id === id) { removeEventListener("message", on); done(e.data); } };
    addEventListener("message", on);
    frame.contentWindow.postMessage({ nswp: "nswp-signer", v: 1, id, ...message }, SIGNIN);
    setTimeout(() => done({ t: "no answer" }), wait);
  });
</script>`;
      // One site at a public address, answered here; one at a local address, served here.
      const PUBLIC = "https://app.asks-test.example";
      const asking = createServer((_req, res) => {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
        res.end(sitePage);
      });
      await new Promise<void>((resolve) => asking.listen(0, "127.0.0.1", () => resolve()));
      const askingAddress = asking.address();
      const LOCAL = `http://127.0.0.1:${typeof askingAddress === "object" && askingAddress ? askingAddress.port : 0}`;
      // A pass, a terminal and a world grant: kinds kept, at BitLogin's real address, for one named site.
      const lots = { name: "Asks A Lot", sign: [1, 27300, 27302, 27303] };
      const plain = { name: "Asks A Little", sign: [1, 7] };
      const browser = await playwright!.chromium.launch();
      try {
        const context = await browser.newContext();
        await context.route(`${PUBLIC}/`, (route) => route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: sitePage }));
        const cdp = await context.newCDPSession(await context.newPage());
        await cdp.send("WebAuthn.enable");
        await cdp.send("WebAuthn.addVirtualAuthenticator", {
          options: { protocol: "ctap2", ctap2Version: "ctap2_1", transport: "internal", hasResidentKey: true, hasUserVerification: true, hasPrf: true, isUserVerified: true, automaticPresenceSimulation: true }
        });
        const account = context.pages()[0]!;
        await account.goto(`${origin}/demo.html`, { waitUntil: "domcontentloaded" });
        const widget = account.locator("bitlogin-auth");
        await widget.locator('[data-action="toggle-more"]').waitFor({ timeout: 30_000 });
        if ((await widget.locator('[data-action="goto-passkey"]').count()) === 0) await widget.locator('[data-action="toggle-more"]').click();
        await widget.locator('[data-action="goto-passkey"]').click();
        await widget.locator('[data-action="passkey-register"]').click();
        await widget.locator('[data-action="passkey-new"]').waitFor({ timeout: 30_000 });
        await widget.locator('[data-action="passkey-new"]').click();
        await completeRecoveryCeremony(widget);
        await widget.locator(".who .pubkey").waitFor({ timeout: 60_000 });
        const me = (await account.evaluate(() => window.bitlogin?.activeSession()))!.publicKey;

        const visit = async (site: string) => {
          const page = await context.newPage();
          await page.goto(`${site}/`);
          await page.waitForFunction(() => (window as any).heard.some((m: any) => m.data?.t === "ready"), null, { timeout: 30_000 });
          const ask = (message: Record<string, unknown>) => page.evaluate((m) => (window as any).ask(m), message) as Promise<Record<string, any>>;
          const open = async () => {
            const [popup] = await Promise.all([context.waitForEvent("page"), page.click("#open")]);
            return popup;
          };
          return { page, ask, open };
        };

        // At a public address: the kinds are not this site's to ask for. It is told so in the answer to `want`,
        // before any window. A set it may have is taken.
        const pub = await visit(PUBLIC);
        expect(await pub.ask({ t: "want", permissions: plain })).toMatchObject({ t: "state", unlocked: false, taken: true });
        expect(await pub.ask({ t: "want", permissions: lots })).toMatchObject({ t: "state", unlocked: false, taken: false });
        // A plain question about state says nothing of it.
        expect("taken" in (await pub.ask({ t: "state" }))).toBe(false);
        // The window shows the plain question, and says in words that more was asked and will not be given.
        const turned = await pub.open();
        await turned.locator("#allow").waitFor({ state: "visible", timeout: 30_000 });
        expect(await turned.locator("#ask").isVisible()).toBe(true);
        expect(await turned.locator("#ask-app").isVisible()).toBe(false);
        expect(await turned.locator("#turned-down").isVisible()).toBe(true);
        expect(await turned.locator("#turned-down").textContent()).toContain("asked for more than it may have");
        await turned.waitForTimeout(1000);
        await turned.locator("#allow").click();
        await pub.page.waitForFunction(() => (window as any).heard.some((m: any) => m.data?.t === "state" && m.data.unlocked), null, { timeout: 30_000 });
        // What it got is the plain grant: a note, and none of what it asked for.
        const got = await pub.ask({ t: "state" });
        expect(got).toMatchObject({ unlocked: true, pubkey: me });
        expect(got.permissions).toBeUndefined();
        expect((await pub.ask({ t: "sign", event: { kind: 1, content: "a note", tags: [] } })).t).toBe("signed");
        for (const kind of [27300, 27302, 27303]) expect((await pub.ask({ t: "sign", event: { kind, content: "", tags: [] } })).t, String(kind)).toBe("refused");

        // It falls back on the same page: a smaller set, asked after the one that was turned down, is taken and
        // takes its place. The window then shows that set as an application's, with no word of the first.
        if (!turned.isClosed()) await turned.waitForEvent("close", { timeout: 10_000 }).catch(() => turned.close());
        await pub.ask({ t: "lock" });
        expect(await pub.ask({ t: "want", permissions: lots })).toMatchObject({ taken: false });
        expect(await pub.ask({ t: "want", permissions: plain })).toMatchObject({ taken: true });
        const fellBack = await pub.open();
        await fellBack.locator("#allow-app").waitFor({ state: "visible", timeout: 30_000 });
        expect(await fellBack.locator("#ask").isVisible()).toBe(false);
        expect(await fellBack.locator("#turned-down").isVisible()).toBe(false);
        await fellBack.close();

        // A site that asked for nothing more is shown the plain question and no such line.
        await pub.page.reload();
        await pub.page.waitForFunction(() => typeof (window as any).ask === "function");
        const plainWindow = await pub.open();
        await plainWindow.locator("#allow").waitFor({ state: "visible", timeout: 30_000 });
        expect(await plainWindow.locator("#turned-down").isVisible()).toBe(false);
        await plainWindow.close();

        // At a local address, with BitLogin itself a local copy (as it is in this test): the same set is taken,
        // shown in full as an application's, and the window says why it may be asked for here.
        const local = await visit(LOCAL);
        expect(await local.ask({ t: "want", permissions: lots })).toMatchObject({ t: "state", taken: true });
        const dev = await local.open();
        await dev.locator("#allow-app").waitFor({ state: "visible", timeout: 30_000 });
        expect(await dev.locator("#ask").isVisible()).toBe(false);
        expect(await dev.locator("#app-local").isVisible()).toBe(true);
        expect(await dev.locator("#app-local").textContent()).toContain("local copy of BitLogin");
        // The three are listed among what deserves a second look.
        expect(await dev.locator("#app-sensitive li").count()).toBe(3);
        await dev.waitForTimeout(1000);
        await dev.locator("#allow-app").click();
        await local.page.waitForFunction(() => (window as any).heard.some((m: any) => m.data?.t === "state" && m.data.unlocked), null, { timeout: 30_000 });
        const pass = await local.ask({ t: "sign", event: { kind: 27300, content: "", tags: [["nswp:session", "b".repeat(64)], ["nswp:origin", LOCAL], ["expiration", "9999999999"]] } });
        expect(pass.t).toBe("signed");
        expect(pass.event).toMatchObject({ kind: 27300, pubkey: me });
        expect(verifyNostrEvent(pass.event)).toBe(true);
      } finally {
        await browser.close();
        asking.close();
      }
    },
    240_000
  );

  it(
    "a different passkey derives a DIFFERENT account (PRF is per-credential)",
    async () => {
      const browser = await playwright!.chromium.launch();
      const npubs: string[] = [];
      try {
        for (let attempt = 0; attempt < 2; attempt++) {
          // Fresh context each round: a brand-new virtual authenticator, so
          // round two is a genuinely different passkey.
          const context = await browser.newContext();
          const page = await context.newPage();
          const cdp = await context.newCDPSession(page);
          await cdp.send("WebAuthn.enable");
          await cdp.send("WebAuthn.addVirtualAuthenticator", {
            options: {
              protocol: "ctap2",
              ctap2Version: "ctap2_1",
              transport: "internal",
              hasResidentKey: true,
              hasUserVerification: true,
              hasPrf: true,
              isUserVerified: true,
              automaticPresenceSimulation: true
            }
          });
          await page.goto(`${origin}/demo.html`, { waitUntil: "domcontentloaded" });
          const widget = page.locator("bitlogin-auth");
          await widget.locator('[data-action="toggle-more"]').click();
          await widget.locator('[data-action="goto-passkey"]').click();
          await widget.locator('[data-action="passkey-register"]').click();
          await widget.locator('[data-action="passkey-new"]').waitFor({ timeout: 30_000 });
          await widget.locator('[data-action="passkey-new"]').click();
          await completeRecoveryCeremony(widget);
          const pubkey = widget.locator(".pubkey");
          await pubkey.waitFor({ timeout: 60_000 });
          npubs.push((await pubkey.textContent())?.trim() ?? "");
          await context.close();
        }
        expect(npubs[0]).toMatch(/^npub1/u);
        expect(npubs[1]).toMatch(/^npub1/u);
        expect(npubs[0]).not.toBe(npubs[1]);
      } finally {
        await browser.close();
      }
    },
    180_000
  );

  it(
    "every relay drops a generated account, and the phrase alone rebuilds the same identity",
    async () => {
      const browser = await playwright!.chromium.launch();
      try {
        const page = await (await browser.newContext()).newPage();
        const errors: string[] = [];
        page.on("pageerror", (err) => errors.push(String(err)));
        await page.goto(`${origin}/demo.html`, { waitUntil: "domcontentloaded" });
        const widget = page.locator("bitlogin-auth");

        await widget.locator('[data-action="goto-create"]').click();
        await startPasswordSignUp(widget, "rebuildme");
        const words = await completeRecoveryCeremony(widget);
        // A generated identity needs no key-backup screen: the phrase is it.
        const pubkeyLine = widget.locator(".pubkey");
        await pubkeyLine.waitFor({ timeout: 60_000 });
        expect(await widget.locator('form[data-form="save-key"]').count()).toBe(0);
        const npub = (await pubkeyLine.textContent())?.trim() ?? "";
        expect(npub).toMatch(/^npub1/u);

        await widget.locator('[data-action="logout"]').click();
        for (const relay of relays) relay.wipeAllData();

        await widget.locator('[data-action="toggle-more"]').click();
        await widget.locator('[data-action="goto-recover"]').click();
        await widget.locator('form[data-form="recover-phrase"] input[name="phrase"]').fill(words.join(" "));
        await widget.locator('form[data-form="recover-phrase"] button[type="submit"]').click();

        // Nothing is rebuilt or signed in until the identity is confirmed.
        const confirm = widget.locator('[data-action="rebuild-confirm"]');
        await confirm.waitFor({ timeout: 60_000 });
        expect(((await widget.locator(".credential-box").first().textContent()) ?? "").trim()).toBe(npub);
        expect(await page.evaluate(() => window.bitlogin?.activeMethod())).toBeNull();
        expect(relays.flatMap((r) => r.storedEventKinds()).filter((kind) => kind === 30078)).toEqual([]);
        await confirm.click();

        const newLogin = widget.locator('form[data-form="recover-new-credentials"]');
        await newLogin.waitFor({ timeout: 60_000 });
        await newLogin.locator('input[name="newLoginName"]').fill("rebuilt");
        await newLogin.locator('button[type="submit"]').click();
        await pubkeyLine.waitFor({ timeout: 60_000 });
        expect((await pubkeyLine.textContent())?.trim()).toBe(npub);
        expect(errors).toEqual([]);
      } finally {
        await browser.close();
      }
    },
    180_000
  );

  it(
    "an imported key is told it is different and must be acknowledged as saved",
    async () => {
      const importedKey = generatePrivateKey();
      const importedNsec = encodeNsec(importedKey);
      const importedNpub = encodeNpub(getPublicKeyHex(importedKey));
      const browser = await playwright!.chromium.launch();
      try {
        const page = await (await browser.newContext()).newPage();
        await page.goto(`${origin}/demo.html`, { waitUntil: "domcontentloaded" });
        const widget = page.locator("bitlogin-auth");

        await widget.locator('[data-action="toggle-more"]').click();
        await widget.locator('[data-action="goto-import"]').click();
        await widget.locator('form[data-form="import-key"] input[name="importKey"]').fill(importedNsec);
        await widget.locator('form[data-form="import-key"] button[type="submit"]').click();
        await widget.locator("#import-ack-check").check();
        await widget.locator('[data-action="import-continue"]').click();
        await startPasswordSignUp(widget, "importer");
        await completeRecoveryCeremony(widget);

        await widget.locator('form[data-form="save-key"]').waitFor({ timeout: 60_000 });
        expect(await widget.locator("h2").textContent()).toContain("Keep your private key safe");
        expect(await widget.locator(".sub").first().textContent()).toContain("Imported accounts are different");
        expect(await acknowledgeKeyBackup(widget)).toBe(importedNsec);

        const pubkeyLine = widget.locator(".pubkey");
        await pubkeyLine.waitFor({ timeout: 60_000 });
        expect((await pubkeyLine.textContent())?.trim()).toBe(importedNpub);

        // The dashboard keeps saying so: this account's phrase is not enough.
        expect(await widget.locator("[data-key-backup-notice]").textContent()).toContain(
          "not contained in its recovery phrase"
        );
        await widget.locator('[data-key-backup-notice] [data-action="goto-export"]').click();
        expect(await widget.locator(".small").first().textContent()).toContain("not contained in its recovery phrase");
      } finally {
        await browser.close();
      }
    },
    180_000
  );
  it(
    "an application declares what it wants, the user approves it once, and it then signs in the background (sign-in-window.md §SW9)",
    async () => {
      // An application on its own origin, using BitLogin's client the way a real one would: vendored, same-origin.
      const vendor = join(DIST, "vendor", "bitlogin");
      const asking = createServer(async (req, res) => {
        const url = new URL(req.url ?? "/", "http://localhost");
        if (url.pathname.startsWith("/vendor/bitlogin/")) {
          const file = join(vendor, normalize(url.pathname.slice("/vendor/bitlogin/".length)).replace(/^(\.\.[/\\])+/u, ""));
          if (!existsSync(file)) return void res.writeHead(404).end("not found");
          res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" });
          return void res.end(await readFile(file));
        }
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
        res.end(`<!doctype html><meta charset="utf-8"><title>an application</title><button id="open">Sign in with BitLogin</button><button id="propose">Delete a post</button><button id="propose-shown">Delete, shown by the host</button>
<script type="module">
  import { createBitLoginClient } from "/vendor/bitlogin/bitlogin-client.js";
  const more = new URLSearchParams(location.search).has("more");
  const pass = new URLSearchParams(location.search).has("pass");
  window.heard = [];
  addEventListener("message", (e) => window.heard.push({ origin: e.origin, data: e.data }));
  window.bl = createBitLoginClient({
    at: "${origin}",
    permissions: {
      name: "Test App",
      sign: [0, 1, 5, 7, 27235, 30078, ...(more ? [3] : []), ...(pass ? [27300] : [])],
      appData: ["testapp:"],
      proofs: ["https://api.testapp.example"],
      read: [30078]
    }
  });
  window.attempt = async (method, ...args) => {
    try {
      const target = method.includes(".") ? window.bl[method.split(".")[0]] : window.bl;
      return { ok: true, value: await target[method.split(".").pop()](...args) };
    } catch (err) {
      return { ok: false, name: err.name };
    }
  };
  document.getElementById("open").onclick = () => { window.signedIn = window.bl.signIn(); };
  const NOTE = "ab".repeat(32);
  document.getElementById("propose").onclick = () => { window.proposed = window.bl.propose({ kind: 5, content: "", tags: [["e", NOTE], ["k", "1"]] }); };
  document.getElementById("propose-shown").onclick = () => { window.shownCalls = 0; window.proposedShown = window.bl.propose({ kind: 5, content: "", tags: [["e", NOTE]] }, { show: () => { window.shownCalls++; return true; } }); };
  window.isReady = window.bl.ready();
</script>`);
      });
      await new Promise<void>((resolve) => asking.listen(0, "127.0.0.1", () => resolve()));
      const askingAddress = asking.address();
      const site = `http://127.0.0.1:${typeof askingAddress === "object" && askingAddress ? askingAddress.port : 0}`;
      const browser = await playwright!.chromium.launch();
      try {
        const context = await browser.newContext();
        const cdp = await context.newCDPSession(await context.newPage());
        await cdp.send("WebAuthn.enable");
        await cdp.send("WebAuthn.addVirtualAuthenticator", {
          options: { protocol: "ctap2", ctap2Version: "ctap2_1", transport: "internal", hasResidentKey: true, hasUserVerification: true, hasPrf: true, isUserVerified: true, automaticPresenceSimulation: true }
        });
        const account = context.pages()[0]!;
        await account.goto(`${origin}/demo.html`, { waitUntil: "domcontentloaded" });
        const widget = account.locator("bitlogin-auth");
        await widget.locator('[data-action="toggle-more"]').waitFor({ timeout: 30_000 });
        if ((await widget.locator('[data-action="goto-passkey"]').count()) === 0) await widget.locator('[data-action="toggle-more"]').click();
        await widget.locator('[data-action="goto-passkey"]').click();
        await widget.locator('[data-action="passkey-register"]').click();
        await widget.locator('[data-action="passkey-new"]').waitFor({ timeout: 30_000 });
        await widget.locator('[data-action="passkey-new"]').click();
        await completeRecoveryCeremony(widget);
        await widget.locator(".pubkey").waitFor({ timeout: 60_000 });
        const me = (await account.evaluate(() => window.bitlogin?.activeSession()))!.publicKey;

        const page = await context.newPage();
        const errors: string[] = [];
        page.on("pageerror", (err) => errors.push(String(err)));
        await page.goto(`${site}/`);
        const attempt = (method: string, ...args: unknown[]) =>
          page.evaluate(([m, a]) => (window as any).attempt(m, ...(a as unknown[])), [method, args] as const) as Promise<{ ok: boolean; value?: any; name?: string }>;
        const sign = (event: Record<string, unknown>) => attempt("signEvent", event);

        // Not allowed yet: nobody is signed in to it, and nothing is signed.
        expect(await page.evaluate(() => (window as any).isReady)).toEqual({ signedIn: false, canAsk: true });
        expect(await sign({ kind: 1, content: "before", tags: [] })).toEqual({ ok: false, name: "BitLoginRefused" });

        // The window shows the address, the name it gave itself, and everything it asked, the sensitive apart.
        const [popup] = await Promise.all([context.waitForEvent("page"), page.click("#open")]);
        await popup.locator("#allow-app").waitFor({ state: "visible", timeout: 30_000 });
        expect(new URL(popup.url()).origin).toBe(origin);
        expect(await popup.locator("#app-site").textContent()).toBe(site);
        expect(await popup.locator("#app-name").textContent()).toBe("Test App");
        // The address can be read, in a light-themed browser and a dark one. It once could not: dark text on a
        // dark bar, in the light theme, on the one line the user is told to check.
        for (const colorScheme of ["light", "dark"] as const) {
          await popup.emulateMedia({ colorScheme });
          const contrast = await popup.locator("#app-site").evaluate((el) => {
            const luminance = (css: string): number => {
              const [r, g, b] = (css.match(/[\d.]+/gu) ?? []).slice(0, 3).map((v) => {
                const c = Number(v) / 255;
                return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
              });
              return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
            };
            const style = getComputedStyle(el);
            const [hi, lo] = [luminance(style.color), luminance(style.backgroundColor)].sort((a, b) => b - a);
            return (hi! + 0.05) / (lo! + 0.05);
          });
          expect(contrast, colorScheme).toBeGreaterThan(7);
        }
        // An address BitLogin has no name for is said to be unknown, and its own name for itself is shown as only that.
        expect(await popup.locator("#app-known").isVisible()).toBe(false);
        expect(await popup.locator("#app-unknown").isVisible()).toBe(true);
        expect(await popup.locator("#app-name-line").isVisible()).toBe(true);
        expect(await popup.locator("#ask").isVisible()).toBe(false);
        expect(await popup.locator("#app-ordinary li").allTextContents()).toEqual([
          `prove who you are to ${new URL(site).host}, api.testapp.example`,
          "post notes",
          "post reactions",
          "save its own data (testapp:)",
          "read its own saved data (testapp:)"
        ]);
        expect(await popup.locator("#app-sensitive li").allTextContents()).toEqual(["change your profile", "delete what you have posted, which can include records BitLogin keeps for you on relays"]);
        // The decision is informed even before opening the full list.
        const info = popup.locator("#ask-app details");
        expect(await info.locator("li:visible").count()).toBe(0);
        expect(await popup.locator("#app-sensitive-block").innerText()).toMatch(/profile.*[Dd]elete what you have posted/u);
        expect(await popup.locator("#ask-app [data-summary=ordinary]").innerText()).toContain("api.testapp.example");
        await info.locator("summary").click();
        expect(await info.locator("li:visible").count()).toBe(7);
        await info.locator("summary").click();
        // An application is remembered until it is taken back, unless they untick it (2026-12-04).
        expect(await popup.locator("#remember-app").isChecked()).toBe(true);
        expect(await popup.locator("#app-lasts").textContent()).toContain("take it back on Sites you allowed");
        await popup.waitForTimeout(1000);
        await popup.locator("#allow-app").click();
        expect(await page.evaluate(() => (window as any).signedIn)).toBe(true);
        expect(await page.evaluate(() => (window as any).bl.state())).toMatchObject({ signedIn: true, pubkey: me });
        // A room pass: not for an application whose approved set doesn't sign the pass's kind.
        expect((await attempt("roomPass", getPublicKeyHex(generatePrivateKey()))).ok).toBe(false);

        // An application can put a careful kind to the person too (§SW20), through the client: BitLogin's page
        // shows it in words, signs it on a press, and the client hands back exactly what was asked.
        if (!popup.isClosed()) await popup.waitForEvent("close", { timeout: 10_000 }).catch(() => popup.close());
        const [asked] = await Promise.all([context.waitForEvent("page"), page.click("#propose")]);
        await asked.locator("#confirm-yes").waitFor({ state: "visible", timeout: 30_000 });
        expect(await asked.locator("#confirm-title").textContent()).toBe("Ask relays to delete this?");
        expect(await asked.locator("#confirm-site").textContent()).toBe(site);
        expect(await asked.locator("#confirm-lines li").allTextContents()).toEqual([`Note ${"ab".repeat(32)}`]);
        // The application's own permission question is not shown in its place.
        expect(await asked.locator("#ask-app").isVisible()).toBe(false);
        await asked.waitForTimeout(1000);
        await asked.locator("#confirm-yes").click();
        const deletion = await page.evaluate(() => (window as any).proposed);
        expect(verifyNostrEvent(deletion)).toBe(true);
        expect(deletion).toMatchObject({ kind: 5, pubkey: me, content: "", tags: [["e", "ab".repeat(32)], ["k", "1"], ["nswp:world", site]] });
        // Where the host shows BitLogin's page itself (a client that keeps the screen), no window is opened: `show`
        // is called once, and the question waits. Here nobody answers it, and a new question ends it.
        if (!asked.isClosed()) await asked.waitForEvent("close", { timeout: 10_000 }).catch(() => asked.close());
        const openBefore = context.pages().length;
        await page.click("#propose-shown");
        await page.waitForFunction(() => (window as any).shownCalls === 1, null, { timeout: 15_000 });
        expect(context.pages().length).toBe(openBefore);

        // What it was approved for is signed with no prompt, marked with the application's address.
        const note = await sign({ kind: 1, content: "from an application", tags: [["t", "x"], ["bitlogin:site", "https://elsewhere.example"]] });
        expect(note.value).toMatchObject({ kind: 1, pubkey: me, content: "from an application", tags: [["t", "x"], ["bitlogin:site", site]] });
        expect((await sign({ kind: 0, content: "{}", tags: [] })).ok).toBe(true);
        // What it did not ask for is refused, and so is anything outside the terms of what it did.
        expect((await sign({ kind: 3, content: "", tags: [] })).ok).toBe(false);
        expect((await sign({ kind: 27302, content: "", tags: [] })).ok).toBe(false);
        const data = (d: string) => sign({ kind: 30078, content: "x", tags: [["d", d]] });
        expect((await data("testapp:settings")).ok).toBe(true);
        expect((await data("otherapp:settings")).ok).toBe(false);
        expect((await data("bitlogin:password:v1")).ok).toBe(false);
        const proof = (u: string) => sign({ kind: 27235, content: "", tags: [["u", u], ["method", "GET"]] });
        expect((await proof(`${site}/v1/me`)).ok).toBe(true);
        expect((await proof("https://api.testapp.example/v1/orders")).ok).toBe(true);
        // A proof that would work at someone else's server is not signed.
        expect((await proof("https://api.bitunlock.network/v1/orders")).ok).toBe(false);

        // Reading is tied to an event of a kind it may read. Its own draft: yes. Raw, against the user's own key: no.
        const sealed = await attempt("nip44.encrypt", me, "a private draft");
        expect(sealed.ok).toBe(true);
        expect(sealed.value).not.toContain("a private draft");
        const draft = await sign({ kind: 30078, content: sealed.value, tags: [["d", "testapp:draft:1"]] });
        expect(await attempt("decryptEvent", draft.value)).toEqual({ ok: true, value: "a private draft" });
        expect(await attempt("nip44.decrypt", me, sealed.value)).toEqual({ ok: false, name: "BitLoginRefused" });
        // The same ciphertext in a kind it may not read stays closed.
        const asNote = await sign({ kind: 1, content: sealed.value, tags: [] });
        expect(await attempt("decryptEvent", asNote.value)).toEqual({ ok: false, name: "BitLoginRefused" });
        // And it may not encrypt to a stranger: it asked for no peers and no messages.
        expect((await attempt("nip44.encrypt", "c".repeat(64), "hello")).ok).toBe(false);

        // In the background, at an application's pace: forty proofs in a row, where a world gets three a minute.
        const burst = await page.evaluate(async (u) => {
          let ok = 0;
          for (let i = 0; i < 40; i++) if ((await (window as any).attempt("signEvent", { kind: 27235, content: "", tags: [["u", u], ["method", "GET"]] })).ok) ok++;
          return ok;
        }, `${site}/v1/poll`);
        expect(burst).toBe(40);

        // The page is loaded again: still allowed, for the same things, with no window.
        const pagesBefore = context.pages().length;
        await page.reload();
        expect(await page.evaluate(() => (window as any).isReady)).toMatchObject({ signedIn: true, pubkey: me });
        // No window was opened. (Not "the same number": the sign-in window may only now be closing.)
        expect(context.pages().length).toBeLessThanOrEqual(pagesBefore);
        expect((await sign({ kind: 7, content: "+", tags: [] })).ok).toBe(true);
        expect((await sign({ kind: 3, content: "", tags: [] })).ok).toBe(false);
        expect(await attempt("decryptEvent", draft.value)).toEqual({ ok: true, value: "a private draft" });

        // The application now wants more than was approved: it is not signed in until the user is asked again.
        await page.goto(`${site}/?more`);
        expect(await page.evaluate(() => (window as any).isReady)).toEqual({ signedIn: false, needsMore: true, canAsk: true });
        expect((await sign({ kind: 3, content: "", tags: [] })).ok).toBe(false);

        // Approved again for a set that signs the pass's kind (a local copy and a local application may hold it): a
        // room pass, for its own address, saying nothing of a guest.
        await page.goto(`${site}/?pass`);
        expect(await page.evaluate(() => (window as any).isReady)).toMatchObject({ signedIn: false, needsMore: true });
        const [again] = await Promise.all([context.waitForEvent("page"), page.click("#open")]);
        await again.locator("#allow-app").waitFor({ state: "visible", timeout: 30_000 });
        await again.waitForTimeout(1000);
        await again.locator("#allow-app").click();
        expect(await page.evaluate(() => (window as any).signedIn)).toBe(true);
        const sessionForPass = getPublicKeyHex(generatePrivateKey());
        const passed = await attempt("roomPass", sessionForPass);
        expect(passed.ok).toBe(true);
        expect(verifyNostrEvent(passed.value)).toBe(true);
        expect(passed.value).toMatchObject({ kind: 27300, pubkey: me });
        expect(passed.value.tags.slice(0, 2)).toEqual([["nswp:session", sessionForPass], ["nswp:origin", site]]);
        expect(passed.value.tags.some((t: string[]) => t[0] === "nswp:guest")).toBe(false);

        // Nothing the application heard was a key.
        expect(JSON.stringify(await page.evaluate(() => (window as any).heard))).not.toMatch(/nsec1|"payload"|senderPublicKey/u);

        // Signing out of the application ends it, across a reload too.
        await page.goto(`${site}/`);
        await page.evaluate(() => (window as any).isReady);
        expect((await attempt("signOut")).ok).toBe(true);
        await page.reload();
        expect(await page.evaluate(() => (window as any).isReady)).toEqual({ signedIn: false, canAsk: true });
        expect((await sign({ kind: 1, content: "after", tags: [] })).ok).toBe(false);
        expect(errors).toEqual([]);
      } finally {
        await browser.close();
        asking.close();
      }
    },
    240_000
  );

  it(
    "the optional lock: a PIN, the device's own unlock, Lock now, and signed out after too many wrong tries (§SW12)",
    async () => {
      const browser = await playwright!.chromium.launch();
      try {
        const context = await browser.newContext();
        const page = await context.newPage();
        const cdp = await context.newCDPSession(page);
        await cdp.send("WebAuthn.enable");
        await cdp.send("WebAuthn.addVirtualAuthenticator", {
          options: { protocol: "ctap2", ctap2Version: "ctap2_1", transport: "internal", hasResidentKey: true, hasUserVerification: true, hasPrf: true, isUserVerified: true, automaticPresenceSimulation: true }
        });
        const errors: string[] = [];
        page.on("pageerror", (err) => errors.push(String(err)));
        await page.goto(`${origin}/demo.html`, { waitUntil: "domcontentloaded" });
        const widget = page.locator("bitlogin-auth");
        const active = () => page.evaluate(() => window.bitlogin?.activeSession()?.publicKey ?? null);
        const setPin = async (pin: string) => {
          await widget.locator('form[data-form="lock-enable"] input[name="newLockPin"]').fill(pin);
          await widget.locator('form[data-form="lock-enable"] input[name="newLockPinAgain"]').fill(pin);
          await widget.locator('form[data-form="lock-enable"] button[type="submit"]').click();
        };
        const typePin = async (pin: string) => {
          await widget.locator('form[data-form="lock-open"] input[name="lockPin"]').fill(pin);
          await widget.locator('form[data-form="lock-open"] button[type="submit"]').click();
        };

        await widget.locator('[data-action="goto-create"]').click();
        await startPasswordSignUp(widget, "locker");
        await completeRecoveryCeremony(widget);
        await widget.locator(".pubkey").waitFor({ timeout: 90_000 });
        const me = await active();
        expect(me).toMatch(/^[0-9a-f]{64}$/u);

        // Off unless turned on: no Lock now, and a reload asks nothing.
        expect(await widget.locator('[data-action="lock-now"]').count()).toBe(0);
        await widget.locator('[data-action="goto-lock-settings"]').click();
        // A PIN too short, or typed two ways, turns nothing on.
        await widget.locator('form[data-form="lock-enable"] input[name="newLockPin"]').fill("246810");
        await widget.locator('form[data-form="lock-enable"] input[name="newLockPinAgain"]').fill("246811");
        await widget.locator('form[data-form="lock-enable"] button[type="submit"]').click();
        await widget.locator(".notice.error").waitFor({ timeout: 10_000 });
        expect(await widget.locator('[data-action="lock-off"]').count()).toBe(0);
        await setPin("246810");
        await widget.locator('[data-action="lock-off"]').waitFor({ timeout: 60_000 });

        // Turned on, it is open in this browser for now (the lock-keeper, docs/storage-access.md SA-D5): a page load
        // inside the keeper's window asks no PIN. Lock now locks it, here and in every other BitLogin page.
        await page.reload({ waitUntil: "domcontentloaded" });
        await widget.locator(".pubkey").waitFor({ timeout: 60_000 });
        expect(await active()).toBe(me);
        expect(await widget.locator('form[data-form="lock-open"]').count()).toBe(0);
        await widget.locator('[data-action="lock-now"]').click();
        await widget.locator('form[data-form="lock-open"]').waitFor({ timeout: 30_000 });

        // A page load once it is locked: locked. Nobody is signed in as far as the page can tell, and nothing signs.
        await page.reload({ waitUntil: "domcontentloaded" });
        await widget.locator('form[data-form="lock-open"]').waitFor({ timeout: 30_000 });
        expect(await active()).toBeNull();
        expect(await widget.locator('[data-action="lock-device-open"]').count()).toBe(0);
        expect(await page.evaluate(() => (window as any).nostr.signEvent({ kind: 1, created_at: 1, tags: [], content: "locked" }).then(() => "signed", () => "refused"))).toBe("refused");
        await typePin("000000");
        await widget.locator(".notice.error", { hasText: "4 tries left" }).waitFor({ timeout: 60_000 });
        expect(await active()).toBeNull();
        await typePin("246810");
        await widget.locator(".pubkey").waitFor({ timeout: 60_000 });
        expect(await active()).toBe(me);

        // The device's own unlock, added, is offered first; and Lock now locks without a page load.
        await widget.locator('[data-action="goto-lock-settings"]').click();
        await widget.locator('[data-action="lock-device-add"]').click();
        await widget.locator('[data-action="lock-device-remove"]').waitFor({ timeout: 30_000 });
        await widget.locator('[data-action="goto-dashboard"]').click();
        await widget.locator('[data-action="lock-now"]').click();
        await widget.locator('[data-action="lock-device-open"]').waitFor({ timeout: 30_000 });
        expect(await active()).toBeNull();
        await widget.locator('[data-action="lock-device-open"]').click();
        await widget.locator(".pubkey").waitFor({ timeout: 60_000 });
        expect(await active()).toBe(me);

        // What is at rest is sealed twice: the cached session is not the ordinary record.
        const kept = await page.evaluate(
          () =>
            new Promise<string>((resolve) => {
              const open = indexedDB.open("bitlogin");
              open.onerror = () => resolve("no database");
              open.onsuccess = () => {
                const db = open.result;
                const names = Array.from(db.objectStoreNames);
                const out: string[] = [];
                let left = names.length;
                if (!left) resolve("empty");
                for (const name of names) {
                  const all = db.transaction(name).objectStore(name).getAll();
                  all.onsuccess = () => {
                    out.push(JSON.stringify(all.result));
                    if (--left === 0) resolve(out.join("\n"));
                  };
                  all.onerror = () => {
                    if (--left === 0) resolve(out.join("\n"));
                  };
                }
              };
            })
        );
        if (kept !== "no database" && kept !== "empty") {
          expect(kept).toContain('\\"v\\":3');
          expect(kept).not.toContain("246810");
        }

        // Too many wrong tries: the lock and what was kept are removed, and it is an ordinary sign-in again. Locked
        // first (opened by the device just above, it would be open after a page load, inside the keeper's window).
        await widget.locator('[data-action="lock-now"]').click();
        await widget.locator('[data-action="lock-device-open"]').waitFor({ timeout: 30_000 });
        await page.reload({ waitUntil: "domcontentloaded" });
        await widget.locator('form[data-form="lock-open"]').waitFor({ timeout: 30_000 });
        for (let left = 4; left >= 1; left--) {
          await typePin("111111");
          await widget.locator(".notice.error", { hasText: `${left} ${left === 1 ? "try" : "tries"} left` }).waitFor({ timeout: 60_000 });
        }
        await typePin("111111");
        await widget.locator(".notice.error", { hasText: "Too many wrong tries" }).waitFor({ timeout: 60_000 });
        expect(await widget.locator('form[data-form="lock-open"]').count()).toBe(0);
        await page.reload({ waitUntil: "domcontentloaded" });
        await widget.locator('[data-action="goto-login"]').waitFor({ timeout: 30_000 });
        expect(await widget.locator('form[data-form="lock-open"]').count()).toBe(0);
        expect(await active()).toBeNull();
        expect(errors).toEqual([]);
      } finally {
        await browser.close();
      }
    },
    300_000
  );

  /**
   * The panel in each engine, with a password account: the part a virtual passkey can't reach outside Chromium.
   * A client and a world on one site, BitLogin on another, as a browser counts them: so the panel's storage, its
   * worker and the hand-off to the world's signer are all those of a framed page of another site.
   */
  for (const engine of ["chromium", "firefox", "webkit"] as const) {
    const installed = (() => {
      try {
        const path = playwright?.[engine].executablePath();
        return !!path && existsSync(path);
      } catch {
        return false;
      }
    })();
    it.skipIf(!installed)(
      `the sign-in panel signs a password account in, allows a world, and remembers them (${engine}; sign-in-window.md §SW19)`,
      async () => {
        const start = (body: string) =>
          new Promise<{ server: Server; at: string }>((resolve) => {
            const server = createServer((_req, res) => {
              res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
              res.end(body);
            });
            server.listen(0, "127.0.0.1", () => {
              const a = server.address();
              resolve({ server, at: `http://127.0.0.1:${typeof a === "object" && a ? a.port : 0}` });
            });
          });
        const worldServer = await start(`<!doctype html><meta charset="utf-8"><title>a world</title>
<iframe id="signer" src="${origin}/signer/index.html" style="width:1px;height:1px;border:0;position:absolute;left:-9px"></iframe>
<script type="module">
  const SIGNIN = "${origin}";
  const frame = document.getElementById("signer");
  window.heard = [];
  addEventListener("message", (e) => window.heard.push({ origin: e.origin, data: e.data }));
  window.ask = (message, wait = 4000) => new Promise((done) => {
    const id = "q" + Math.random().toString(36).slice(2, 8);
    const on = (e) => { if (e.source === frame.contentWindow && e.origin === SIGNIN && e.data && e.data.id === id) { removeEventListener("message", on); done(e.data); } };
    addEventListener("message", on);
    frame.contentWindow.postMessage({ nswp: "nswp-signer", v: 1, id, ...message }, SIGNIN);
    setTimeout(() => done({ t: "no answer" }), wait);
  });
</script>`);
        const world = worldServer.at;
        const clientServer = await start(`<!doctype html><meta charset="utf-8"><title>a client</title>
<iframe id="world" src="${world}/" style="width:900px;height:300px;border:0"></iframe>
<div id="slot"></div>
<script type="module">
  const SIGNIN = "${origin}";
  window.said = [];
  addEventListener("message", (e) => { if (e.origin === SIGNIN && e.data && e.data.bitlogin === "bitlogin-panel") window.said.push(e.data); });
  window.showPanel = (hello) => {
    const panel = document.createElement("iframe");
    panel.id = "panel";
    panel.src = SIGNIN + "/connect/panel/";
    panel.style.cssText = "width:780px;height:640px;border:0";
    document.getElementById("slot").replaceChildren(panel);
    window.said = [];
    const again = setInterval(() => {
      if (window.said.some((m) => m.t === "ready")) return clearInterval(again);
      panel.contentWindow?.postMessage({ bitlogin: "bitlogin-panel", v: 1, t: "hello", ...hello }, SIGNIN);
    }, 200);
  };
</script>`);
        const browser = await playwright![engine].launch();
        try {
          const context = await browser.newContext();
          const page = await context.newPage();
          const errors: string[] = [];
          page.on("pageerror", (err) => errors.push(String(err)));
          const open = async () => {
            await page.goto(`${clientServer.at}/`);
            await page.waitForFunction(() => window.frames.length > 0);
            const frame = page.frames().find((f) => f.url().startsWith(world))!;
            await frame.waitForFunction(() => typeof (window as any).ask === "function", null, { timeout: 30_000 });
            return frame;
          };
          let worldFrame = await open();
          const ask = (message: Record<string, unknown>) => worldFrame.evaluate((m) => (window as any).ask(m), message) as Promise<Record<string, any>>;
          expect(await ask({ t: "state" })).toMatchObject({ unlocked: false });

          await page.evaluate((w) => (window as any).showPanel({ world: w }), world);
          await shownLongEnough(page); // a press in the panel's first 0.9 s after it is shown is ignored (§SW19.8)
          const panel = page.frameLocator("#panel");
          await panel.locator("#signin").waitFor({ state: "visible", timeout: 30_000 });
          // A password account, made in the panel: the generated password in a real field a manager can save from.
          const widget = panel.locator("#widget-slot bitlogin-auth");
          // A press in the panel's first 0.9 s after it is shown is ignored (§SW19.8): this one comes after, as a person's would.
          await page.waitForTimeout(1000);
          await widget.locator('[data-action="goto-create"]').click();
          await startPasswordSignUp(widget, `panel-${engine}`);
          await completeRecoveryCeremony(widget);
          await panel.locator("#allow").waitFor({ state: "visible", timeout: 120_000 });
          expect(await panel.locator("#site").textContent()).toBe(world);
          await page.waitForTimeout(1000);
          await panel.locator("#allow").click();
          await page.waitForFunction(() => (window as any).said.some((m: any) => m.t === "close" && m.allowed), null, { timeout: 30_000 });
          await worldFrame.waitForFunction(async () => (await (window as any).ask({ t: "state" })).unlocked === true, null, { timeout: 30_000, polling: 500 });
          const signed = await ask({ t: "sign", event: { kind: 1, content: `from ${engine}`, tags: [] } });
          expect(signed.t).toBe("signed");
          expect(verifyNostrEvent(signed.event)).toBe(true);

          // The client's page loaded again: the world is still allowed, and the panel still knows who is signed in
          // in it, so the next question comes with no password.
          worldFrame = await open();
          await worldFrame.waitForFunction(async () => (await (window as any).ask({ t: "state" })).unlocked === true, null, { timeout: 30_000, polling: 500 });
          await page.evaluate((w) => (window as any).showPanel({ world: w }), world);
          await shownLongEnough(page); // a press in the panel's first 0.9 s after it is shown is ignored (§SW19.8)
          await panel.locator("#allow").waitFor({ state: "visible", timeout: 30_000 });
          expect(await panel.locator("#signin").isVisible()).toBe(false);
          expect(context.pages().length).toBe(1);
          expect(errors).toEqual([]);
        } finally {
          await browser.close();
          worldServer.server.close();
          clientServer.server.close();
        }
      },
      300_000
    );
  }

  it.skipIf(!playwright)(
    "log out says so at once and doesn't wait on a slow profile read: press to sign-in screen, timed (2026-12-08)",
    async () => {
      const browser = await playwright!.chromium.launch();
      try {
        const page = await (await browser.newContext()).newPage();
        await page.goto(`${origin}/demo.html`, { waitUntil: "domcontentloaded" });
        const widget = page.locator("bitlogin-auth");
        await widget.locator('[data-action="goto-create"]').click();
        await widget.locator('form[data-form="create-name"] input[name="loginName"]').fill("slow-read-out");
        await widget.locator('form[data-form="create-name"] button[type="submit"]').click();
        await widget.locator("#saved-check").check();
        await widget.locator('form[data-form="create-credential"] button[type="submit"]').click();
        await completeRecoveryCeremony(widget);
        await widget.locator(".pubkey").waitFor({ timeout: 90_000 });
        // The relays now answer the profile read slowly: they never say they have sent all they have, so each of
        // its questions runs to its own time limit. Taken up again on a reload, the dashboard asks for the profile.
        for (const r of relays) r.eoseDelayMs = 60_000;
        try {
          await page.reload({ waitUntil: "domcontentloaded" });
          const out = widget.locator('[data-action="logout"]');
          await out.waitFor({ timeout: 60_000 });
          // "Signing out" is drawn at the press and gone as soon as the worker answers, often within a few
          // milliseconds: too soon for a wait from here to see. It is recorded in the page as it is drawn. (Waited for
          // from here up to 2 s, it was missed under load, and the wait itself made the sign-out look 2 s slow.)
          await page.evaluate(() => {
            const root = document.querySelector("bitlogin-auth")!.shadowRoot!;
            const seen = ((window as any).signingOut = { said: false, disabled: false });
            new MutationObserver(() => {
              const button = root.querySelector<HTMLButtonElement>('[data-action="logout"]');
              if (button?.textContent?.includes("Signing out") && !seen.said) Object.assign(seen, { said: true, disabled: button.disabled });
            }).observe(root, { childList: true, subtree: true, characterData: true });
          });
          const pressed = Date.now();
          await out.click();
          await widget.locator('[data-action="goto-login"]').waitFor({ timeout: 30_000 });
          const ms = Date.now() - pressed;
          console.log(JSON.stringify({ logoutPressToSignIn: ms }));
          // Said at once, and not pressed twice.
          expect(await page.evaluate(() => (window as any).signingOut)).toEqual({ said: true, disabled: true });
          // The profile read takes about 4 s here; the sign-out doesn't wait for it.
          expect(ms).toBeLessThan(2000);
        } finally {
          for (const r of relays) r.eoseDelayMs = 0;
        }
      } finally {
        await browser.close();
      }
    },
    180_000
  );

  /**
   * A browser's password manager saves from, and fills into, real form fields:
   * a login name marked `username` beside a field of type "password" marked
   * `new-password` or `current-password`, in a form that is submitted. This
   * checks that every screen which makes or takes a password is such a form,
   * in each engine. It cannot check the browser's own prompt: that is drawn
   * outside the page, and no test harness sees it.
   */
  for (const engine of ["chromium", "firefox", "webkit"] as const) {
    const installed = (() => {
      try {
        const path = playwright?.[engine].executablePath();
        return !!path && existsSync(path);
      } catch {
        return false;
      }
    })();
    it.skipIf(!installed)(
      `every password screen is a form a password manager can save from and fill (${engine})`,
      async () => {
        const browser = await playwright![engine].launch();
        try {
          const page = await (await browser.newContext()).newPage();
          const errors: string[] = [];
          page.on("pageerror", (err) => errors.push(String(err)));
          await page.goto(`${origin}/demo.html`, { waitUntil: "domcontentloaded" });
          const widget = page.locator("bitlogin-auth");
          const loginName = `saver-${engine}`;

          /** What a password manager reads off a form: the marked fields, in order. */
          const fieldsOf = (form: string): Promise<{ autocomplete: string; type: string; value: string; readOnly: boolean; visible: boolean }[]> =>
            widget.locator(`form[data-form="${form}"]`).evaluate((el) =>
              Array.from(el.querySelectorAll<HTMLInputElement>("input[autocomplete]")).map((input) => ({
                // The attribute as written: Firefox's `input.autocomplete` property is empty for these values.
                autocomplete: input.getAttribute("autocomplete") ?? "",
                type: input.type,
                value: input.value,
                readOnly: input.readOnly,
                visible: input.getClientRects().length > 0
              }))
            );

          // Sign-up: the generated password is in a real field, beside the login name.
          await widget.locator('[data-action="goto-create"]').click();
          await widget.locator('form[data-form="create-name"] input[name="loginName"]').fill(loginName);
          await widget.locator('form[data-form="create-name"] button[type="submit"]').click();
          const shown: string = ((await widget.locator("#credential-box").textContent()) ?? "").trim();
          expect(shown.length).toBeGreaterThan(20);
          expect(await fieldsOf("create-credential")).toEqual([
            { autocomplete: "username", type: "text", value: loginName, readOnly: true, visible: true },
            { autocomplete: "new-password", type: "password", value: shown, readOnly: false, visible: true }
          ]);
          // It cannot be made to differ from the password the account gets.
          const generated = widget.locator("#generatedPassword");
          await generated.fill("something else entirely");
          expect(await generated.inputValue()).toBe(shown);
          await generated.press("End");
          await generated.pressSequentially("xyz");
          expect(await generated.inputValue()).toBe(shown);
          // A different password is a different field value too.
          await widget.locator('[data-action="regenerate-credential"]').click();
          const password: string = ((await widget.locator("#credential-box").textContent()) ?? "").trim();
          expect(password).not.toBe(shown);
          expect(await generated.inputValue()).toBe(password);

          await widget.locator("#saved-check").check();
          await widget.locator('form[data-form="create-credential"] button[type="submit"]').click();
          const words = await completeRecoveryCeremony(widget);
          await widget.locator(".pubkey").waitFor({ timeout: 90_000 });

          // Sign-in: filled the way a password manager fills, then submitted.
          // This wait ran out once in Firefox (2026-12-21) with nothing to say why: a failure now says what was on screen
          // and which presses arrived.
          const pressedAt = Date.now();
          const state = () =>
            widget.evaluate((el) => {
              const root = el.shadowRoot ?? el;
              return {
                text: (root.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 600),
                buttons: Array.from(root.querySelectorAll<HTMLButtonElement>("[data-action]")).map((b) => `${b.dataset.action}${b.disabled ? " (disabled)" : ""}`),
                signedIn: Boolean(root.querySelector(".pubkey"))
              };
            });
          await widget.evaluate((el) => {
            const seen: string[] = ((window as any).signOutSeen = []);
            const from = performance.now();
            const note = (what: string) => seen.push(`${Math.round(performance.now() - from)}ms ${what}`);
            for (const type of ["pointerdown", "pointerup", "click"]) {
              el.addEventListener(type, (e) => note(`${type} on ${((e.composedPath()[0] as Element)?.closest?.("[data-action]") as HTMLElement | null)?.dataset.action ?? "no button"}`), true);
            }
            el.addEventListener("bitlogin-logout", () => note("bitlogin-logout"));
          });
          await widget.locator('[data-action="logout"]').click();
          await widget.locator('[data-action="goto-login"]').click().catch(async (err: unknown) => {
            console.log(`SIGNOUT-STATE ${engine} failed after ${Date.now() - pressedAt}ms`, JSON.stringify({ ...(await state()), seen: await page.evaluate(() => (window as any).signOutSeen), errors }));
            throw err;
          });
          expect((await fieldsOf("login")).map(({ autocomplete, type, readOnly, visible }) => ({ autocomplete, type, readOnly, visible }))).toEqual([
            { autocomplete: "username", type: "text", readOnly: false, visible: true },
            { autocomplete: "current-password", type: "password", readOnly: false, visible: true }
          ]);
          await widget.locator('form[data-form="login"]').evaluate(
            (el, [name, secret]) => {
              const set = (selector: string, value: string) => {
                const input = el.querySelector<HTMLInputElement>(selector)!;
                input.value = value;
                input.dispatchEvent(new Event("input", { bubbles: true }));
                input.dispatchEvent(new Event("change", { bubbles: true }));
              };
              set('input[autocomplete="username"]', name!);
              set('input[autocomplete="current-password"]', secret!);
            },
            [loginName, password]
          );
          await widget.locator('form[data-form="login"] button[type="submit"]').click();
          await widget.locator(".pubkey").waitFor({ timeout: 90_000 });

          // Rotation: the login name, the old password and the new one, as a change-password form.
          await widget.locator('[data-action="goto-change-password"]').click();
          const rotated: string = ((await widget.locator("#credential-box").textContent()) ?? "").trim();
          // The name is filled in, and can be typed since 2026-12-22 (it was read-only): after the page is opened again it
          // isn't known, and an empty field nobody could type in refused every change (changePassword.e2e.test.ts).
          expect(await fieldsOf("change-password")).toEqual([
            { autocomplete: "username", type: "text", value: loginName, readOnly: false, visible: true },
            { autocomplete: "current-password", type: "password", value: "", readOnly: false, visible: true },
            { autocomplete: "new-password", type: "password", value: rotated, readOnly: false, visible: true }
          ]);
          await widget.locator('[data-action="goto-dashboard"]').click();

          // Recovery: a new login name, typed, and the new password, as a sign-up form.
          await widget.locator('[data-action="logout"]').click();
          await widget.locator('[data-action="goto-login"]').click();
          await widget.locator('[data-action="goto-recover"]').click();
          await widget.locator('form[data-form="recover-phrase"] input[name="phrase"]').fill(words.join(" "));
          await widget.locator('form[data-form="recover-phrase"] button[type="submit"]').click();
          await widget.locator('form[data-form="recover-new-credentials"]').waitFor({ timeout: 90_000 });
          const recovered: string = ((await widget.locator("#credential-box").textContent()) ?? "").trim();
          expect(await fieldsOf("recover-new-credentials")).toEqual([
            { autocomplete: "username", type: "text", value: "", readOnly: false, visible: true },
            { autocomplete: "new-password", type: "password", value: recovered, readOnly: false, visible: true }
          ]);
          expect(errors).toEqual([]);
        } finally {
          await browser.close();
        }
      },
      300_000
    );
  }

  it(
    "says try again, never \"no account\", where the relays holding an account can't be reached, and signs in on Try again once they can (the record-not-found fault)",
    async () => {
      const browser = await playwright!.chromium.launch();
      const loginName = `held-two-${Date.now().toString(36)}`;
      const password = generatePassphrase().secret;
      // Held by two of the three relays; the third is empty for it.
      await registerAccount({ loginName, password, vaultRelayUrls: [relays[0]!.url, relays[1]!.url] });
      try {
        const page = await (await browser.newContext()).newPage();
        await page.goto(`${origin}/demo.html`, { waitUntil: "domcontentloaded" });
        const widget = page.locator("bitlogin-auth");
        for (const i of [0, 1]) relays[i]!.refuseConnections = true;
        await widget.locator('[data-action="goto-login"]').click();
        await widget.locator('form[data-form="login"] input[name="loginName"]').fill(loginName);
        await widget.locator('form[data-form="login"] input[name="password"]').fill(password);
        await widget.locator('form[data-form="login"] button[type="submit"]').click();
        await widget.locator('[data-action="relays-retry"]').waitFor({ timeout: 120_000 });
        expect(await widget.locator(".notice.warn").first().textContent()).toBe("Your account wasn't on the relays that answered, but 2 of your relays couldn't be reached. Try again.");
        // A password sign-in has no other way: only Try again.
        expect(await widget.locator('[data-action="relays-anyway"]').count()).toBe(0);
        for (const i of [0, 1]) relays[i]!.refuseConnections = false;
        await widget.locator('[data-action="relays-retry"]').click();
        await widget.locator(".pubkey").waitFor({ timeout: 120_000 });
      } finally {
        for (const i of [0, 1]) relays[i]!.refuseConnections = false;
        await browser.close();
      }
    },
    300_000
  );

  // Paused (the owner's "Yes, pause it now", 2026-11-25): this runs again once pairing is open again.
  it.skipIf(PAIRING_PAUSED)(
    "a headset is signed in from a phone: the number it shows is tapped on the phone, and a wrong one signs nothing in (pair-a-headset.md)",
    async () => {
      // Relays as real ones are: an ephemeral note is passed on to whoever listens, and kept by none.
      for (const relay of relays) relay.keepsEphemeral = false;
      const QUEST = "Mozilla/5.0 (X11; Linux x86_64; Quest 3) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/35.1 Chrome/126.0 VR Safari/537.36";
      const worldPage = `<!doctype html><meta charset="utf-8"><title>a world</title>
<iframe id="signer" src="${origin}/signer/index.html" style="width:1px;height:1px;border:0;position:absolute;left:-9px"></iframe>
<script type="module">
  const SIGNIN = "${origin}";
  const frame = document.getElementById("signer");
  window.heard = [];
  addEventListener("message", (e) => { if (e.source === frame.contentWindow && e.origin === SIGNIN) window.heard.push({ origin: e.origin, data: e.data }); });
  window.post = (message) => frame.contentWindow.postMessage({ nswp: "nswp-signer", v: 1, ...message }, SIGNIN);
  window.ask = (message, wait = 4000) => new Promise((done) => {
    const id = "q" + Math.random().toString(36).slice(2, 8);
    const on = (e) => { if (e.source === frame.contentWindow && e.origin === SIGNIN && e.data && e.data.id === id) { removeEventListener("message", on); done(e.data); } };
    addEventListener("message", on);
    window.post({ id, ...message });
    setTimeout(() => done({ t: "no answer" }), wait);
  });
</script>`;
      // The world's pages are "public" and BitLogin's this machine's: the check on that is off for the test only.
      const browser = await playwright!.chromium.launch({ args: ["--disable-features=LocalNetworkAccessChecks"] });
      try {
        // The phone: an account, signed in on BitLogin's own page.
        const phone = await browser.newContext();
        const account = await phone.newPage();
        await account.goto(`${origin}/demo.html`, { waitUntil: "domcontentloaded" });
        const widget = account.locator("bitlogin-auth");
        await widget.locator('[data-action="goto-create"]').click();
        await startPasswordSignUp(widget, `phone-${Date.now().toString(36)}`);
        await completeRecoveryCeremony(widget);
        await widget.locator(".pubkey").waitFor({ timeout: 120_000 });
        const npub = ((await widget.locator(".pubkey").textContent()) ?? "").trim();

        // The headset: a world, with nobody signed in, in a browser that says it is a Quest's.
        const headset = await browser.newContext({ userAgent: QUEST });
        await headset.route(/^https:\/\/[a-z0-9]+\.bitblocks\.network\//u, (route) => route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", headers: { "cache-control": "no-store" }, body: worldPage }));
        const world = async (host: string) => {
          const page = await headset.newPage();
          await page.goto(`https://${host}/`);
          await page.waitForFunction(() => (window as any).heard.some((m: any) => m.data?.t === "ready"), null, { timeout: 30_000 });
          return page;
        };
        const said = (page: import("playwright").Page, id: string) => page.evaluate((i) => (window as any).heard.map((m: any) => m.data).filter((d: any) => d.id === i), id) as Promise<Record<string, any>[]>;
        const waitSaid = (page: import("playwright").Page, id: string, t: string, more = "") =>
          page.waitForFunction(([i, k, m]) => (window as any).heard.some((h: any) => h.data?.id === i && h.data.t === k && (!m || h.data[m] !== undefined)), [id, t, more] as const, { timeout: 60_000 });

        const h1 = await world("h1.bitblocks.network");
        await h1.evaluate(() => (window as any).post({ t: "pair", id: "p1" }));
        await waitSaid(h1, "p1", "pairing");
        const shown = (await said(h1, "p1")).find((d) => d.t === "pairing")!;
        expect(shown.code).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}$/u);
        expect(shown.url).toBe(`${origin}/pair/#${shown.code}`);
        expect(shown.expires).toBeGreaterThan(Date.now() / 1000 + 200);

        // The phone opens the QR's address: asked first whether they hold the headset, and the code leaves the address.
        const pair = await phone.newPage();
        const pageErrors: string[] = [];
        pair.on("pageerror", (err) => pageErrors.push(String(err)));
        pair.on("console", (m) => m.type() === "error" && pageErrors.push(m.text()));
        await pair.goto(shown.url);
        await pair.locator("#step-holding").waitFor({ state: "visible", timeout: 30_000 }).catch((err) => {
          throw new Error(`no question on /pair: ${pageErrors.join(" | ").slice(0, 600)} | ${(err as Error).message.slice(0, 60)}`);
        });
        expect(await pair.locator("#step-holding").textContent()).toContain("on a device you are holding?");
        expect(new URL(pair.url()).hash).toBe("");
        await pair.waitForTimeout(1000);
        await pair.locator("#holding-yes").click();
        await pair.locator("#step-number").waitFor({ state: "visible", timeout: 60_000 });
        // The headset shows the number the phone sent, and the phone offers it among three.
        await waitSaid(h1, "p1", "pairing", "number");
        const number = (await said(h1, "p1")).find((d) => d.t === "pairing" && d.number !== undefined)!.number as number;
        const choices = (await pair.locator("#numbers button").allTextContents()).map(Number);
        expect(choices).toHaveLength(3);
        expect(choices).toContain(number);
        await pair.waitForTimeout(1000);
        await pair.locator("#numbers button", { hasText: String(number) }).click();
        await pair.locator("#step-ask").waitFor({ state: "visible", timeout: 30_000 });
        expect(await pair.locator("#ask-device").textContent()).toBe("A device (Meta Quest Browser)");
        expect(await pair.locator("#ask-site").textContent()).toBe("at https://h1.bitblocks.network");
        expect(await pair.locator("#ask-code").textContent()).toBe(`Code ${shown.code}`);
        expect(await pair.locator("#ask-family").textContent()).toBe("Stay signed in at every bitblocks.network site");
        expect(await pair.locator("#step-ask").textContent()).toContain("Only sign in a device you are holding.");
        await pair.waitForTimeout(1000);
        await pair.locator("#ask-site-only").click();
        await pair.locator("#said").filter({ hasText: "Sent." }).waitFor({ timeout: 60_000 });

        // The headset is signed in, as the phone's account, with nothing typed in it.
        await waitSaid(h1, "p1", "paired");
        const state = await h1.evaluate(() => (window as any).ask({ t: "state" }));
        expect(state).toMatchObject({ unlocked: true, remembered: true });
        expect(encodeNpub(state.pubkey)).toBe(npub);
        const note = await h1.evaluate(() => (window as any).ask({ t: "sign", event: { kind: 1, content: "from a headset", tags: [] } }));
        expect(note).toMatchObject({ t: "signed", event: { kind: 1, pubkey: state.pubkey } });
        // Kept, as an Allow is: loaded again, still signed in. And it can't be paired over now: an account is signed in.
        await h1.reload();
        await h1.waitForFunction(() => (window as any).heard.some((m: any) => m.data?.t === "ready"), null, { timeout: 30_000 });
        expect(await h1.evaluate(() => (window as any).ask({ t: "state" }))).toMatchObject({ unlocked: true, pubkey: state.pubkey });
        expect(await h1.evaluate(() => (window as any).ask({ t: "pair" }))).toMatchObject({ t: "refused" });

        // On the phone's list: that headset, signed out on its own.
        const sites = await phone.newPage();
        await sites.goto(`${origin}/sites/`);
        const row = sites.locator("#sites li", { hasText: "A device (Meta Quest Browser)" });
        await row.waitFor({ timeout: 30_000 });
        expect(await row.textContent()).toContain("BitLogin can't change an account's key yet.");
        expect(await row.locator("button").textContent()).toBe("Sign out this device");

        // Another headset world, its code typed in by hand (no question first), and the wrong number tapped.
        const h2 = await world("h2.bitblocks.network");
        await h2.evaluate(() => (window as any).post({ t: "pair", id: "p2" }));
        await waitSaid(h2, "p2", "pairing");
        const second = (await said(h2, "p2")).find((d) => d.t === "pairing")!;
        await pair.goto(`${origin}/pair/`);
        await typedCodeBox(pair);
        await pair.locator("#code").fill(second.code.toLowerCase().replace("-", " "));
        await pair.locator("#find").click();
        await pair.locator("#step-number").waitFor({ state: "visible", timeout: 60_000 });
        await waitSaid(h2, "p2", "pairing", "number");
        const right = (await said(h2, "p2")).find((d) => d.t === "pairing" && d.number !== undefined)!.number as number;
        const wrong = (await pair.locator("#numbers button").allTextContents()).map(Number).find((n) => n !== right)!;
        await pair.waitForTimeout(1000);
        await pair.locator("#numbers button", { hasText: String(wrong) }).click();
        await pair.locator("#said").filter({ hasText: "isn't the number the device shows" }).waitFor({ timeout: 30_000 });
        await waitSaid(h2, "p2", "pairing-expired");
        expect((await said(h2, "p2")).find((d) => d.t === "pairing-expired")).toMatchObject({ why: "refused" });
        expect(await h2.evaluate(() => (window as any).ask({ t: "state" }))).toMatchObject({ unlocked: false });

        // A code no headset shows: said plainly.
        await pair.goto(`${origin}/pair/`);
        await typedCodeBox(pair);
        await pair.locator("#code").fill("ZZZZ-ZZZZ");
        await pair.locator("#find").click();
        await pair.locator("#said").filter({ hasText: "No device is showing that code." }).waitFor({ timeout: 30_000 });

        // "Sign out this device": published, for that device alone.
        await sites.reload();
        await sites.locator("#sites li", { hasText: "A device (Meta Quest Browser)" }).locator("button").click();
        await sites.locator("#said").filter({ hasText: "Signed out: that device, and no other." }).waitFor({ timeout: 60_000 });
      } finally {
        for (const relay of relays) relay.keepsEphemeral = true;
        await browser.close();
      }
    },
    300_000
  );

  it(
    "in-world pairing stays paused: a headset's pair is answered at once, and the phone's worker answers no offer it didn't find",
    async () => {
      const worldPage = `<!doctype html><meta charset="utf-8"><title>a world</title>
<iframe id="signer" src="${origin}/signer/index.html" style="width:1px;height:1px;border:0;position:absolute;left:-9px"></iframe>
<script type="module">
  const SIGNIN = "${origin}";
  const frame = document.getElementById("signer");
  window.heard = [];
  addEventListener("message", (e) => { if (e.source === frame.contentWindow && e.origin === SIGNIN) window.heard.push(e.data); });
  window.post = (message) => frame.contentWindow.postMessage({ nswp: "nswp-signer", v: 1, ...message }, SIGNIN);
</script>`;
      const browser = await playwright!.chromium.launch({ args: ["--disable-features=LocalNetworkAccessChecks"] });
      try {
        const headset = await browser.newContext();
        await headset.route(/^https:\/\/[a-z0-9]+\.bitblocks\.network\//u, (route) => route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", headers: { "cache-control": "no-store" }, body: worldPage }));
        const world = await headset.newPage();
        await world.goto("https://h1.bitblocks.network/");
        await world.waitForFunction(() => (window as any).heard.some((m: any) => m.t === "ready"), null, { timeout: 30_000 });
        await world.evaluate(() => (window as any).post({ t: "pair", id: "p1" }));
        await world.waitForFunction(() => (window as any).heard.some((m: any) => m.id === "p1"), null, { timeout: 30_000 });
        const said = (await world.evaluate(() => (window as any).heard.filter((m: any) => m.id === "p1"))) as Record<string, unknown>[];
        // At once, and with no code: nothing is offered for a phone to answer.
        expect(said[0]).toMatchObject({ t: "pairing-expired", id: "p1", why: "paused" });
        expect(said.some((m) => m.t === "pairing")).toBe(false);

        // The phone: signed in, and opening a code from a link. Only the words, and no question.
        const phone = await browser.newContext();
        const account = await phone.newPage();
        await account.goto(`${origin}/demo.html`, { waitUntil: "domcontentloaded" });
        const widget = account.locator("bitlogin-auth");
        await widget.locator('[data-action="goto-create"]').click();
        await startPasswordSignUp(widget, `paused-${Date.now().toString(36)}`);
        await completeRecoveryCeremony(widget);
        await widget.locator(".pubkey").waitFor({ timeout: 120_000 });
        const pair = await phone.newPage();
        await pair.goto(`${origin}/pair/`);

        // The worker itself, asked by a script on BitLogin's own page, signed in: refused, whatever it is given.
        // As a string, so the test runner leaves its import() as the browser's own.
        const refusals = (await pair.evaluate(`(async () => {
          const { createHeadlessSigner } = await import("/vendor/bitlogin/bitlogin-headless.js");
          const list = (v) => (v || "").split(",").filter(Boolean);
          const s = await createHeadlessSigner({ vaultRelays: list(document.documentElement.dataset.vaultRelays), discoveryRelays: list(document.documentElement.dataset.discoveryRelays) });
          if (!(await s.restore())) return ["not signed in"];
          const out = [];
          for (const args of [["", 0], ["${"ab".repeat(32)}", 47], ["x", 47, "https://*.bitblocks.network"], [{}, "47"]]) {
            try {
              await s.pairAnswer(...args);
              out.push("answered");
            } catch (err) {
              out.push(String(err && err.message));
            }
          }
          try {
            await s.pairBegin("https://h1.bitblocks.network", "a browser");
            out.push("began");
          } catch (err) {
            out.push(String(err && err.message));
          }
          s.destroy();
          return out;
        })()`)) as string[];
        // An offer it never found is no offer (Way 1 lifts the pause only for offers BitLogin's own page makes), and an
        // in-world pairBegin stays paused.
        expect(refusals.slice(0, 4).every((r) => r !== "answered" && r.length > 0)).toBe(true);
        expect(refusals[4]).toBe(PAUSED_WORDS);
      } finally {
        await browser.close();
      }
    },
    240_000
  );

  it(
    "Way 1: a world opens BitLogin's own /headset/ page, the code and number are shown there only, and the phone signs the world in through it (pair-a-headset.md)",
    async () => {
      for (const relay of relays) relay.keepsEphemeral = false;
      const QUEST = "Mozilla/5.0 (X11; Linux x86_64; Quest 3) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/35.1 Chrome/126.0 VR Safari/537.36";
      const worldPage = `<!doctype html><meta charset="utf-8"><title>a world</title>
<iframe id="signer" src="${origin}/signer/index.html" style="width:1px;height:1px;border:0;position:absolute;left:-9px"></iframe>
<button id="phone">Sign In using Phone</button>
<script type="module">
  const SIGNIN = "${origin}";
  const frame = document.getElementById("signer");
  window.heard = [];
  addEventListener("message", (e) => { if (e.source === frame.contentWindow && e.origin === SIGNIN) window.heard.push(e.data); });
  // From the press, as the kit's outOfVr does: a window, with its link back.
  document.getElementById("phone").onclick = () => { window.opened = window.open(SIGNIN + "/headset/", "bitlogin-headset", "popup"); };
  window.ask = (message, wait = 4000) => new Promise((done) => {
    const id = "q" + Math.random().toString(36).slice(2, 8);
    const on = (e) => { if (e.source === frame.contentWindow && e.origin === SIGNIN && e.data && e.data.id === id) { removeEventListener("message", on); done(e.data); } };
    addEventListener("message", on);
    frame.contentWindow.postMessage({ nswp: "nswp-signer", v: 1, id, ...message }, SIGNIN);
    setTimeout(() => done({ t: "no answer" }), wait);
  });
</script>`;
      const browser = await playwright!.chromium.launch({ args: ["--disable-features=LocalNetworkAccessChecks"] });
      try {
        // The phone, signed in.
        const phone = await browser.newContext();
        const account = await phone.newPage();
        await account.goto(`${origin}/demo.html`, { waitUntil: "domcontentloaded" });
        const widget = account.locator("bitlogin-auth");
        await widget.locator('[data-action="goto-create"]').click();
        await startPasswordSignUp(widget, `way1-${Date.now().toString(36)}`);
        await completeRecoveryCeremony(widget);
        await widget.locator(".pubkey").waitFor({ timeout: 120_000 });
        const npub = ((await widget.locator(".pubkey").textContent()) ?? "").trim();

        // The headset: a world, nobody signed in, and its press.
        const headset = await browser.newContext({ userAgent: QUEST });
        await headset.route(/^https:\/\/[a-z0-9]+\.bitblocks\.network\//u, (route) => route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", headers: { "cache-control": "no-store" }, body: worldPage }));
        const world = await headset.newPage();
        await world.goto("https://w1.bitblocks.network/");
        await world.waitForFunction(() => (window as any).heard.some((m: any) => m.t === "ready"), null, { timeout: 30_000 });
        expect(await world.evaluate(() => (window as any).ask({ t: "state" }))).toMatchObject({ unlocked: false });
        const [page] = await Promise.all([headset.waitForEvent("page"), world.locator("#phone").click()]);
        // BitLogin's own page: the address-bar line first, the site the browser named, and the code.
        await page.locator("#code").filter({ hasText: /^[0-9A-Z]{4}-[0-9A-Z]{4}$/u }).waitFor({ timeout: 60_000 });
        expect(new URL(page.url()).origin).toBe(origin);
        expect(await page.locator("#check").textContent()).toContain("Check that the address bar says bitlogin.network.");
        expect(await page.locator("#site").textContent()).toBe("https://w1.bitblocks.network");
        expect(await page.locator("#qr svg").count()).toBe(1);
        // BitBrowser opens its window to the room by this title alone (2026-12-23).
        await page.waitForFunction((title) => document.title === title, "Code for your phone · BitLogin", { timeout: 10_000 });
        const code = ((await page.locator("#code").textContent()) ?? "").trim();
        // The world itself was told nothing of it.
        expect(JSON.stringify(await world.evaluate(() => (window as any).heard))).not.toContain(code);

        // The phone: asked about the address bar first, then the number the BitLogin page shows.
        const pair = await phone.newPage();
        await pair.goto(`${origin}/pair/#${code}`);
        await pair.locator("#step-holding").waitFor({ state: "visible", timeout: 30_000 });
        expect(await pair.locator("#step-holding").textContent()).toContain("Is the code on a page whose address bar says bitlogin.network, on a device you are holding?");
        // No default: two buttons of the same weight, and neither has the focus.
        expect(await pair.locator("#holding-yes").getAttribute("class")).toBe(await pair.locator("#holding-no").getAttribute("class"));
        expect(await pair.evaluate(() => document.activeElement?.id ?? "")).not.toMatch(/^holding-/u);
        await pair.waitForTimeout(1000);
        await pair.locator("#holding-yes").click();
        await pair.locator("#step-number").waitFor({ state: "visible", timeout: 60_000 });
        await page.locator("#number-line").waitFor({ state: "visible", timeout: 30_000 });
        const number = ((await page.locator("#number").textContent()) ?? "").trim();
        await pair.waitForTimeout(1000);
        await pair.locator("#numbers button", { hasText: number }).click();
        await pair.locator("#step-ask").waitFor({ state: "visible", timeout: 30_000 });
        expect(await pair.locator("#ask-site").textContent()).toBe("at https://w1.bitblocks.network");
        expect(await pair.locator("#ask-device").textContent()).toBe("A device (Meta Quest Browser)");
        // One scan does both (2026-12-15): the world, and BitLogin on the headset as the whole account, said before the press.
        expect(await pair.locator("#ask-title").textContent()).toBe("Sign in this device?");
        expect(await pair.locator("#ask-account").isVisible()).toBe(true);
        expect(await pair.locator("#ask-account-what").textContent()).toContain("is signed in to your whole account too");
        // How the headset uses BitLogin is asked at every pairing now (2026-11-30): no sign-in until one is pressed.
        expect(await pair.locator("#ask-site-only").isDisabled()).toBe(true);
        await pair.waitForTimeout(1000);
        await pair.locator("#vr-out").click();
        await pair.locator("#ask-site-only").click();
        await pair.locator("#said").filter({ hasText: "Sent." }).waitFor({ timeout: 60_000 });

        // BitLogin's page passes it to the world's signer, says so in large type, and closes at "Back into VR"; the world
        // is signed in as the phone's account. Stepping out each time is what a paired headset has always been: the
        // account's own key in the headset's BitLogin, with the careful things on BitLogin's own page, one press out.
        // No VR way, no device key.
        await page.locator("#back-button").waitFor({ state: "visible", timeout: 60_000 });
        expect(await page.locator("#title").textContent()).toBe("You're signed in");
        expect(await page.locator("#said").textContent()).toContain("BitLogin on this device is signed in too.");
        // Back into VR with no press (2026-12-16): the page says where it is going, then closes itself.
        expect(await page.locator("#lead").textContent()).toBe("Going back to where you were…");
        await page.waitForEvent("close", { timeout: 30_000 }).catch((error: unknown) => {
          if (!page.isClosed()) throw error;
        });
        await world.waitForFunction(() => (window as any).heard.some((m: any) => m.t === "state" && m.unlocked), null, { timeout: 30_000 });
        const state = await world.evaluate(() => (window as any).ask({ t: "state" }));
        expect(state).toMatchObject({ unlocked: true, remembered: true });
        // BitLogin on the headset itself: the whole account, with its wallet, from the same scan.
        const headsetOwn = await headset.newPage();
        await headsetOwn.goto(`${origin}/connect/`);
        const headsetWidget = headsetOwn.locator("#account-slot bitlogin-auth");
        await headsetWidget.locator(".pubkey").waitFor({ timeout: 60_000 });
        expect(((await headsetWidget.locator(".pubkey").textContent()) ?? "").trim()).toBe(npub);
        await headsetWidget.locator('[data-action="goto-vault-manage"]').waitFor({ state: "visible", timeout: 10_000 });
        await headsetOwn.close();
        expect(state.vr).toBeUndefined();
        expect(state.device).toBeUndefined();
        expect(encodeNpub(state.pubkey)).toBe(npub);
        expect(await world.evaluate(() => (window as any).ask({ t: "sign", event: { kind: 1, content: "from a headset", tags: [] } }))).toMatchObject({ t: "signed", event: { pubkey: state.pubkey } });
        // In-world pairing stays refused.
        expect(await world.evaluate(() => (window as any).ask({ t: "pair" }))).toMatchObject({ t: "pairing-expired", why: "paused" });

        // A typed code is asked about too.
        await pair.goto(`${origin}/pair/`);
        await typedCodeBox(pair);
        await pair.locator("#code").fill("ZZZZ-ZZZZ");
        await pair.locator("#find").click();
        await pair.locator("#step-holding").waitFor({ state: "visible", timeout: 30_000 });
      } finally {
        for (const relay of relays) relay.keepsEphemeral = true;
        await browser.close();
      }
    },
    300_000
  );

  it(
    "Sign in using phone on BitLogin's own account page (2026-12-15): beside the password on a computer, first in a headset; the code, its QR and the number; a wrong number ends it on both sides; the right one signs the page in as the phone's whole account, kept after a reload; a code asking the account for a page that isn't BitLogin's is refused; signed in, \"Sign in another device\" leads to /pair/",
    async () => {
      for (const relay of relays) relay.keepsEphemeral = false;
      const QUEST = "Mozilla/5.0 (X11; Linux x86_64; Quest 3) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/35.1 Chrome/126.0 VR Safari/537.36";
      const browser = await playwright!.chromium.launch({ args: ["--disable-features=LocalNetworkAccessChecks"] });
      try {
        // The phone, signed in.
        const phone = await browser.newContext();
        const account = await phone.newPage();
        await account.goto(`${origin}/demo.html`, { waitUntil: "domcontentloaded" });
        const made = account.locator("bitlogin-auth");
        await made.locator('[data-action="goto-create"]').click();
        await startPasswordSignUp(made, `onsite-${Date.now().toString(36)}`);
        await completeRecoveryCeremony(made);
        await made.locator(".pubkey").waitFor({ timeout: 120_000 });
        const npub = ((await made.locator(".pubkey").textContent()) ?? "").trim();

        // A computer, nobody signed in: the phone's way beside the password, after Sign in.
        const desk = await browser.newContext();
        const page = await desk.newPage();
        await page.goto(`${origin}/connect/`);
        const widget = page.locator("#account-slot bitlogin-auth");
        const phoneButton = widget.locator('[data-action="goto-phone"]');
        await phoneButton.waitFor({ state: "visible", timeout: 30_000 });
        expect((await phoneButton.textContent())?.trim()).toBe("Sign in using phone");
        expect(await phoneButton.getAttribute("class")).toBe("secondary");
        const order = await widget.locator('[data-action="goto-login"], [data-action="goto-phone"]').evaluateAll((els) => els.map((el) => el.getAttribute("data-action")));
        expect(order).toEqual(["goto-login", "goto-phone"]);
        // And on the password form.
        await widget.locator('[data-action="goto-login"]').click();
        await widget.locator('form[data-form="login"] ~ [data-action="goto-phone"]').waitFor({ state: "visible", timeout: 10_000 });
        await widget.locator('[data-action="goto-phone"]').click();

        // The code, its QR (the phone's /pair/ with the code), and what it says.
        const codeAt = widget.locator("[data-phone-code]");
        await codeAt.filter({ hasText: /^[0-9A-Z]{4}-[0-9A-Z]{4}$/u }).waitFor({ timeout: 60_000 });
        let code = ((await codeAt.textContent()) ?? "").trim();
        expect(await page.title()).toBe("Code for your phone · BitLogin");
        expect(await widget.locator(".qr-wrap svg").count()).toBe(1);
        expect(await widget.locator(".qr-wrap").getAttribute("data-phone-url")).toBe(`${origin}/pair/#${code}`);

        const pairWith = async (theCode: string) => {
          const pair = await phone.newPage();
          await pair.goto(`${origin}/pair/#${theCode}`);
          await pair.locator("#step-holding").waitFor({ state: "visible", timeout: 30_000 });
          await pair.waitForTimeout(1000);
          await pair.locator("#holding-yes").click();
          await pair.locator("#step-number").waitFor({ state: "visible", timeout: 60_000 });
          const numberAt = widget.locator("[data-phone-number]");
          await numberAt.waitFor({ state: "visible", timeout: 30_000 });
          return { pair, number: ((await numberAt.textContent()) ?? "").trim() };
        };

        // A number that isn't the one this page shows: nothing signed in, on either side, and a new code offered.
        const wrong = await pairWith(code);
        await wrong.pair.waitForTimeout(1000);
        await wrong.pair.locator("#numbers button").filter({ hasNotText: wrong.number }).first().click();
        await wrong.pair.locator("#said").filter({ hasText: "isn't the number" }).waitFor({ timeout: 30_000 });
        await widget.locator('p[role="status"]').filter({ hasText: "The phone said no, so nothing was signed in." }).waitFor({ timeout: 30_000 });
        // The code is gone, and so is its title.
        expect(await page.title()).not.toBe("Code for your phone · BitLogin");
        await widget.locator('[data-action="goto-phone"]', { hasText: "Show a new code" }).click();
        await codeAt.filter({ hasText: /^[0-9A-Z]{4}-[0-9A-Z]{4}$/u }).waitFor({ timeout: 60_000 });
        expect(((await codeAt.textContent()) ?? "").trim()).not.toBe(code);
        code = ((await codeAt.textContent()) ?? "").trim();

        // The right number: the phone asks about the whole account, in its own words, and the press signs this page in
        // as that account (the owner's "The whole account", 2026-12-15): its wallet and the rest, not a signer's.
        const right = await pairWith(code);
        await right.pair.waitForTimeout(1000);
        await right.pair.locator("#numbers button", { hasText: right.number }).click();
        await right.pair.locator("#step-ask").waitFor({ state: "visible", timeout: 30_000 });
        expect(await right.pair.locator("#ask-title").textContent()).toBe("Sign this device in to your whole BitLogin account?");
        expect(await right.pair.locator("#ask-account").isVisible()).toBe(true);
        expect(await right.pair.locator("#ask-vr").isVisible()).toBe(false);
        expect(await right.pair.locator("#ask-family").isVisible()).toBe(false);
        expect(await right.pair.locator("#ask-only").textContent()).toBe("Only sign in a device you are holding.");
        await right.pair.waitForTimeout(1000);
        await right.pair.locator("#ask-site-only").click();
        await widget.locator(".pubkey").waitFor({ timeout: 60_000 });
        expect(((await widget.locator(".pubkey").textContent()) ?? "").trim()).toBe(npub);
        await widget.locator('[data-action="goto-vault-manage"]').waitFor({ state: "visible", timeout: 10_000 });
        await right.pair.locator("#said").filter({ hasText: "Signed in on that device, as your whole account." }).waitFor({ timeout: 60_000 });
        // Kept, as a password sign-in is.
        await page.reload();
        await widget.locator(".pubkey").waitFor({ timeout: 60_000 });
        expect(((await widget.locator(".pubkey").textContent()) ?? "").trim()).toBe(npub);

        // A code asking for the whole account for a page that isn't BitLogin's: the phone refuses before the number, and
        // the asker never hears a number or an answer. Made here, as a hostile page's would be: BitLogin's worker never
        // makes one.
        const hostile = await startHeadsetPairing({ relayUrls: relays.map((r) => r.url), site: "https://bitlogin.network.evil.example", device: "a browser", republishMs: 300, account: { key: "ab".repeat(32), page: "https://bitlogin.network.evil.example" } });
        try {
          const pair = await phone.newPage();
          await pair.goto(`${origin}/pair/#${hostile.code}`);
          await pair.locator("#step-holding").waitFor({ state: "visible", timeout: 30_000 });
          await pair.waitForTimeout(1000);
          await pair.locator("#holding-yes").click();
          await pair.locator("#said").filter({ hasText: "isn't BitLogin's own, so nothing was sent." }).waitFor({ timeout: 60_000 });
          expect(await pair.locator("#step-number").isVisible()).toBe(false);
          await pair.waitForTimeout(3000);
          expect(hostile.state().status).toBe("waiting");
          expect(hostile.state().number).toBeUndefined();
          expect(hostile.state().account).toBeUndefined();
        } finally {
          hostile.cancel();
        }

        // In a headset, the phone comes first: above the password form, which a headset's account page opens at.
        const headset = await browser.newContext({ userAgent: QUEST });
        const inHeadset = await headset.newPage();
        await inHeadset.goto(`${origin}/connect/`);
        const headsetWidget = inHeadset.locator("#account-slot bitlogin-auth");
        const first = headsetWidget.locator('[data-action="goto-phone"]');
        await first.waitFor({ state: "visible", timeout: 30_000 });
        expect(await first.getAttribute("class")).toBe("primary");
        const headsetOrder = await headsetWidget.locator('[data-action="goto-phone"], [data-action="goto-login"], form[data-form="login"]').evaluateAll((els) => els.map((el) => el.getAttribute("data-action") ?? "form"));
        expect(headsetOrder[0]).toBe("goto-phone");

        // Signed in, on the phone's own account page: "Sign in another device" leads to /pair/.
        const own = await phone.newPage();
        await own.goto(`${origin}/connect/`);
        const row = own.locator('#account-slot bitlogin-auth [data-action="goto-pair"]');
        await row.waitFor({ state: "visible", timeout: 60_000 });
        expect((await row.textContent())?.trim()).toBe("Sign in another device");
        await Promise.all([own.waitForURL(`${origin}/pair/`, { timeout: 30_000 }), row.click()]);
      } finally {
        for (const relay of relays) relay.keepsEphemeral = true;
        await browser.close();
      }
    },
    300_000
  );

  it(
    "The phone shows the code, and BitLogin's own page reads it (docs/phone-shows-the-code.md Q1–Q5, Q9), with the browser's scan stood in: on /headset/ one scan signs the world in and BitLogin on the headset as the whole account, four digits on both screens; no code read, or text that isn't a BitLogin code, puts the press back; a code posted by the opener is ignored; on /connect/ the scan signs the page in as the whole account, and the typed code stays one press away; /headset/ opened on its own (BitBrowser's first page) shows only the scan and one line, and signs the browser in as the whole account",
    async () => {
      for (const relay of relays) relay.keepsEphemeral = false;
      const QUEST = "Mozilla/5.0 (X11; Linux x86_64; Quest 3) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/35.1 Chrome/126.0 VR Safari/537.36";
      // BitBrowser's own stand-in for its scan (Q9): the text the test puts there, or null, as a cancelled scan gives.
      const standIn = () => {
        (window as any).nswp = { scanCode: async () => (window as any).__qr ?? null };
      };
      const worldPage = `<!doctype html><meta charset="utf-8"><title>a world</title>
<iframe id="signer" src="${origin}/signer/index.html" style="width:1px;height:1px;border:0;position:absolute;left:-9px"></iframe>
<button id="phone">Sign In using Phone</button>
<script type="module">
  const SIGNIN = "${origin}";
  const frame = document.getElementById("signer");
  window.heard = [];
  addEventListener("message", (e) => { if (e.source === frame.contentWindow && e.origin === SIGNIN) window.heard.push(e.data); });
  document.getElementById("phone").onclick = () => { window.opened = window.open(SIGNIN + "/headset/", "bitlogin-headset", "popup"); };
  window.ask = (message, wait = 4000) => new Promise((done) => {
    const id = "q" + Math.random().toString(36).slice(2, 8);
    const on = (e) => { if (e.source === frame.contentWindow && e.origin === SIGNIN && e.data && e.data.id === id) { removeEventListener("message", on); done(e.data); } };
    addEventListener("message", on);
    frame.contentWindow.postMessage({ nswp: "nswp-signer", v: 1, id, ...message }, SIGNIN);
    setTimeout(() => done({ t: "no answer" }), wait);
  });
</script>`;
      const browser = await playwright!.chromium.launch({ args: ["--disable-features=LocalNetworkAccessChecks"] });
      try {
        // The phone, signed in.
        const phone = await browser.newContext();
        const account = await phone.newPage();
        await account.goto(`${origin}/demo.html`, { waitUntil: "domcontentloaded" });
        const made = account.locator("bitlogin-auth");
        await made.locator('[data-action="goto-create"]').click();
        await startPasswordSignUp(made, `qr-${Date.now().toString(36)}`);
        await completeRecoveryCeremony(made);
        await made.locator(".pubkey").waitFor({ timeout: 120_000 });
        const npub = ((await made.locator(".pubkey").textContent()) ?? "").trim();
        /** The phone's /pair/: Show a code for the headset to scan, and the QR's text. */
        const showQr = async () => {
          const pair = await phone.newPage();
          await pair.goto(`${origin}/pair/`);
          // QR first (2026-12-16): signed in, the page opens on the QR with no press, and no code box in front.
          await pair.locator("#step-qr").waitFor({ state: "visible", timeout: 60_000 });
          expect(await pair.locator("#code").isVisible()).toBe(false);
          expect(await pair.locator("#qr-type").isVisible()).toBe(false);
          expect(await pair.locator("#qr-box svg").count()).toBe(1);
          const text = (await pair.locator("#qr-box").getAttribute("data-qr")) ?? "";
          expect(text.startsWith(`${origin}/headset/#q1.`)).toBe(true);
          expect(text.slice(`${origin}/headset/#q1.`.length)).toMatch(/^[0-9a-f]{64}\.[A-Za-z0-9_-]{22}$/u);
          return { pair, text };
        };

        // The headset, with the browser's scan: a world, nobody signed in, and its press.
        const headset = await browser.newContext({ userAgent: QUEST });
        await headset.addInitScript(standIn);
        await headset.route(/^https:\/\/[a-z0-9]+\.bitblocks\.network\//u, (route) => route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", headers: { "cache-control": "no-store" }, body: worldPage }));
        const world = await headset.newPage();
        await world.goto("https://w1.bitblocks.network/");
        await world.waitForFunction(() => (window as any).heard.some((m: any) => m.t === "ready"), null, { timeout: 30_000 });
        const [page] = await Promise.all([headset.waitForEvent("page"), world.locator("#phone").click()]);
        // The page leads with the scan, and shows no code to type until asked (Q7).
        await page.locator("#step-scan").waitFor({ state: "visible", timeout: 60_000 });
        expect(await page.locator("#step-code").isVisible()).toBe(false);
        // Only the scan in front (QR first): the typed code is under "Other ways to sign in", closed.
        expect(await page.locator("#scan-typed").isVisible()).toBe(false);
        expect(await page.locator("#scan-other-ways summary").isVisible()).toBe(true);
        expect(await page.locator("#site").textContent()).toBe("https://w1.bitblocks.network");
        // No code read: the press is back, said plainly. Text that isn't a BitLogin code: not acted on.
        await page.locator("#scan-button").click();
        await page.locator("#said").filter({ hasText: "No code was read. Hold your phone's code in view, and press again." }).waitFor({ timeout: 30_000 });
        expect(await page.locator("#step-scan").isVisible()).toBe(true);
        await page.evaluate(() => ((window as any).__qr = "https://evil.example/headset/#q1.nothing"));
        await page.locator("#scan-button").click();
        await page.locator("#said").filter({ hasText: "That isn't a BitLogin code." }).waitFor({ timeout: 30_000 });

        const first = await showQr();
        // A code posted by the world that opened the page is never taken as a scan (Q2).
        // Sent to BitLogin's own origin, as a world that knows where it opened the page would.
        await world.evaluate(([text, to]) => (window as any).opened.postMessage(text, to), [first.text, origin] as const);
        await world.evaluate(([text, to]) => (window as any).opened.postMessage({ nswp: "scan", text }, to), [first.text, origin] as const);
        await page.waitForTimeout(2000);
        expect(await page.locator("#scan-number-line").isVisible()).toBe(false);
        expect(await first.pair.locator("#step-qr").isVisible()).toBe(true);

        // The scan: four digits on the headset, the same among three on the phone.
        await page.evaluate((text) => ((window as any).__qr = text), first.text);
        await page.locator("#scan-button").click();
        await page.locator("#scan-number-line").waitFor({ state: "visible", timeout: 60_000 });
        const number = ((await page.locator("#scan-number").textContent()) ?? "").trim();
        expect(number).toMatch(/^[0-9]{4}$/u);
        await first.pair.locator("#step-number").waitFor({ state: "visible", timeout: 60_000 });
        const choices = await first.pair.locator("#numbers button").allTextContents();
        expect(choices).toHaveLength(3);
        expect(choices).toContain(number);
        for (const choice of choices) expect(choice).toMatch(/^[0-9]{4}$/u);
        await first.pair.waitForTimeout(1000);
        await first.pair.locator("#numbers button", { hasText: number }).click();
        await first.pair.locator("#step-ask").waitFor({ state: "visible", timeout: 30_000 });
        expect(await first.pair.locator("#ask-title").textContent()).toBe("Sign in this device?");
        expect(await first.pair.locator("#ask-site").textContent()).toBe("at https://w1.bitblocks.network");
        expect(await first.pair.locator("#ask-account").isVisible()).toBe(true);
        expect(await first.pair.locator("#ask-code").textContent()).toBe("");
        await first.pair.waitForTimeout(1000);
        await first.pair.locator("#vr-out").click();
        await first.pair.locator("#ask-site-only").click();
        await page.locator("#back-button").waitFor({ state: "visible", timeout: 60_000 });
        expect(await page.locator("#said").textContent()).toContain("BitLogin on this device is signed in too.");
        await first.pair.locator("#said").filter({ hasText: "Signed in on the device at https://w1.bitblocks.network." }).waitFor({ timeout: 60_000 });
        await pressBackIntoVr(page, 30_000);
        await world.waitForFunction(() => (window as any).heard.some((m: any) => m.t === "state" && m.unlocked), null, { timeout: 30_000 });
        const state = await world.evaluate(() => (window as any).ask({ t: "state" }));
        expect(encodeNpub(state.pubkey)).toBe(npub);
        const headsetOwn = await headset.newPage();
        await headsetOwn.goto(`${origin}/connect/`);
        await headsetOwn.locator("#account-slot bitlogin-auth .pubkey").waitFor({ timeout: 60_000 });
        expect(((await headsetOwn.locator("#account-slot bitlogin-auth .pubkey").textContent()) ?? "").trim()).toBe(npub);

        // /connect/ on a computer with the scan: the typed code is one press away.
        const typed = await browser.newContext();
        await typed.addInitScript(standIn);
        const typedPage = await typed.newPage();
        await typedPage.goto(`${origin}/connect/`);
        const typedWidget = typedPage.locator("#account-slot bitlogin-auth");
        await typedWidget.locator('[data-action="goto-phone"]').click();
        // The scan in front; typing a code under "Other ways to sign in" (QR first).
        await typedWidget.locator('[data-action="phone-scan"]').waitFor({ timeout: 30_000 });
        expect(await typedWidget.locator('[data-action="phone-typed"]').isVisible()).toBe(false);
        await typedWidget.locator("[data-other-ways] summary").click();
        await typedWidget.locator('[data-action="phone-typed"]').click();
        await typedWidget.locator("[data-phone-code]").filter({ hasText: /^[0-9A-Z]{4}-[0-9A-Z]{4}$/u }).waitFor({ timeout: 60_000 });
        await typed.close();

        // And the scan there: the whole account, signed in.
        const desk = await browser.newContext();
        await desk.addInitScript(standIn);
        const deskPage = await desk.newPage();
        await deskPage.goto(`${origin}/connect/`);
        const widget = deskPage.locator("#account-slot bitlogin-auth");
        await widget.locator('[data-action="goto-phone"]').click();
        await widget.locator('[data-action="phone-scan"]').waitFor({ state: "visible", timeout: 30_000 });
        const second = await showQr();
        await deskPage.evaluate((text) => ((window as any).__qr = text), second.text);
        await widget.locator('[data-action="phone-scan"]').click();
        const numberAt = widget.locator("[data-phone-number]");
        await numberAt.waitFor({ state: "visible", timeout: 60_000 });
        const deskNumber = ((await numberAt.textContent()) ?? "").trim();
        expect(deskNumber).toMatch(/^[0-9]{4}$/u);
        await second.pair.locator("#step-number").waitFor({ state: "visible", timeout: 60_000 });
        await second.pair.waitForTimeout(1000);
        await second.pair.locator("#numbers button", { hasText: deskNumber }).click();
        await second.pair.locator("#step-ask").waitFor({ state: "visible", timeout: 30_000 });
        expect(await second.pair.locator("#ask-title").textContent()).toBe("Sign this device in to your whole BitLogin account?");
        await second.pair.waitForTimeout(1000);
        await second.pair.locator("#ask-site-only").click();
        await widget.locator(".pubkey").waitFor({ timeout: 60_000 });
        expect(((await widget.locator(".pubkey").textContent()) ?? "").trim()).toBe(npub);
        await second.pair.locator("#said").filter({ hasText: "Signed in on that device, as your whole account." }).waitFor({ timeout: 60_000 });

        // BitBrowser's first page (2026-12-16): /headset/ opened on its own, by a browser no one has signed in on. No
        // world to look for: only the scan and one short line, and success said plainly, with a way back.
        const fresh = await browser.newContext();
        await fresh.addInitScript(standIn);
        // BitBrowser's Settings line (chromium 0034, browserTold.ts): what each page tells it, kept to be read.
        await fresh.addInitScript(() => {
          (window as any).nswp.signedIn = async (who: unknown) => {
            ((window as any).__told ??= []).push(who);
            return true;
          };
        });
        const cold = await fresh.newPage();
        await cold.goto(`${origin}/headset/`);
        await cold.locator("#scan-button").waitFor({ state: "visible", timeout: 60_000 });
        expect(await cold.locator("#title").textContent()).toBe("Sign in with your phone");
        expect(await cold.locator("#lead").textContent()).toMatch(/^Open .+\/pair on your phone: it shows a code\. Scan it here, and this browser is signed in to BitLogin\.$/u);
        expect(await cold.locator("#scan-lines").isVisible()).toBe(false);
        expect(await cold.locator("#site-line").isVisible()).toBe(false);
        expect(await cold.locator("#scan-typed").isVisible()).toBe(false);
        expect(await cold.locator("#step-code").isVisible()).toBe(false);
        expect(await cold.locator("#said").textContent()).not.toContain("Finding the world");
        const third = await showQr();
        await cold.evaluate((text) => ((window as any).__qr = text), third.text);
        await cold.locator("#scan-button").click();
        await cold.locator("#scan-number-line").waitFor({ state: "visible", timeout: 60_000 });
        const firstNumber = ((await cold.locator("#scan-number").textContent()) ?? "").trim();
        await cold.waitForFunction((title) => document.title === title, "Code for your phone · BitLogin", { timeout: 10_000 });
        await third.pair.locator("#step-number").waitFor({ state: "visible", timeout: 60_000 });
        await third.pair.waitForTimeout(1000);
        await third.pair.locator("#numbers button", { hasText: firstNumber }).click();
        await third.pair.locator("#step-ask").waitFor({ state: "visible", timeout: 30_000 });
        expect(await third.pair.locator("#ask-title").textContent()).toBe("Sign this device in to your whole BitLogin account?");
        await third.pair.waitForTimeout(1000);
        await third.pair.locator("#ask-site-only").click();
        await cold.locator("#back-button").waitFor({ state: "visible", timeout: 60_000 });
        expect(await cold.locator("#title").textContent()).toBe("You're signed in");
        expect(await cold.title()).not.toBe("Code for your phone · BitLogin");
        expect(await cold.locator("#said").textContent()).toBe("Signed in. Worlds that use BitLogin know you now. Your browser may ask you once to let BitLogin keep you signed in across them.");
        expect(await cold.locator("#back-button").textContent()).toBe("Done");
        // Told before the page can close: the npub, and nothing else of the account. Then, once relays answer, its
        // public name (and picture, where it has one) for the same npub, once (BitBrowser, 2026-12-16): never a key.
        expect((await cold.evaluate(() => (window as any).__told))[0]).toEqual({ npub });
        await cold.waitForFunction(() => (window as any).__told.length >= 2, null, { timeout: 30_000 });
        const named = (await cold.evaluate(() => (window as any).__told)) as Record<string, unknown>[];
        expect(named).toHaveLength(2);
        // The npub and name, and a picture only where the profile has one (an https address): nothing else.
        for (const key of Object.keys(named[1]!)) expect(["npub", "name", "picture"]).toContain(key);
        expect(named[1]).toMatchObject({ npub, name: expect.stringMatching(/^qr-/u) });
        if ("picture" in named[1]!) expect(named[1]!.picture).toMatch(/^https:\/\//u);
        await third.pair.locator("#said").filter({ hasText: "Signed in on that device, as your whole account." }).waitFor({ timeout: 60_000 });
        const own = await fresh.newPage();
        await own.goto(`${origin}/connect/`);
        await own.locator("#account-slot bitlogin-auth .pubkey").waitFor({ timeout: 60_000 });
        expect(((await own.locator("#account-slot bitlogin-auth .pubkey").textContent()) ?? "").trim()).toBe(npub);
        // /connect/ says it again on load, so a stale line is put right; a name only where one is known.
        const told = (await own.evaluate(() => (window as any).__told)) as { npub: string; name?: string }[];
        expect(told.length).toBeGreaterThan(0);
        for (const who of told) expect(who.npub).toBe(npub);
        // Signed out on the account page: the browser is told no one is.
        await own.locator('#account-slot bitlogin-auth [data-action="logout"]').first().click();
        await own.waitForFunction(() => (window as any).__told.at(-1) === null, null, { timeout: 30_000 });
        await fresh.close();
      } finally {
        for (const relay of relays) relay.keepsEphemeral = true;
        await browser.close();
      }
    },
    300_000
  );

  it(
    "BitPortal's switch (2026-12-10): a headset at a bitportal.network world signs in from the phone through login.bitportal.network's /headset/, with the phone's existing account at bitlogin.network, and each page names the address it is at; the sign-in window there offers to bring the account",
    async () => {
      for (const relay of relays) relay.keepsEphemeral = false;
      const QUEST = "Mozilla/5.0 (X11; Linux x86_64; Quest 3) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/35.1 Chrome/126.0 VR Safari/537.36";
      const OLD_AT = "https://bitlogin.network";
      const NEW_AT = "https://login.bitportal.network";
      const relayList = relays.map((r) => r.url).join(",");
      // A bitportal.network world, with BitLogin's own client at login.bitportal.network, as BitPortal will have it.
      const worldPage = `<!doctype html><meta charset="utf-8"><title>a bitportal.network world</title>
<button id="phone">Sign In using Phone</button><button id="here">Sign in</button>
<script type="module">
  import { createBitLoginClient } from "/vendor/bitlogin/bitlogin-client.js";
  window.bl = createBitLoginClient({ at: "${NEW_AT}", permissions: { name: "BitPortal test", sign: [1] } });
  window.isReady = window.bl.ready();
  document.getElementById("phone").onclick = () => { const r = window.bl.signInFromPhone(); window.opened = r.opened; r.done.then((v) => { window.done = v; }); };
  document.getElementById("here").onclick = () => { window.bl.signIn().then((v) => { window.signedIn = v; }); };
</script>`;
      const browser = await playwright!.chromium.launch({ args: ["--disable-features=LocalNetworkAccessChecks"] });
      const served = async (context: import("playwright").BrowserContext) =>
        context.route(/^https:\/\/([a-z0-9]+\.)?(bitportal|bitlogin)\.network\//u, async (route) => {
          const url = new URL(route.request().url());
          if (url.origin === OLD_AT || url.origin === NEW_AT || url.pathname.startsWith("/vendor/")) {
            const relative = url.pathname.endsWith("/") ? `${url.pathname}index.html` : url.pathname;
            const file = join(DIST, normalize(relative).replace(/^(\.\.[/\\])+/u, ""));
            if (!existsSync(file)) return route.fulfill({ status: 404, body: "" });
            let body: string | Buffer = await readFile(file);
            if (relative.endsWith(".html")) body = body.toString("utf8").replace('<html lang="en">', `<html lang="en" data-vault-relays="${relayList}" data-discovery-relays="${relayList}">`);
            // The demo page's widget takes its relays from its own attributes, not the page's (2026-12-11: without these,
            // this sign-up went to the built-in public relays; the stand-in guard, e2e/standIns.ts, now stops that).
            if (relative === "/demo.html") body = body.toString("utf8").replace('<bitlogin-auth id="bitlogin-widget">', `<bitlogin-auth id="bitlogin-widget" vault-relays="${relayList}" discovery-relays="${relayList}">`);
            const headers = url.origin === OLD_AT || url.origin === NEW_AT ? liveHeaders(url.pathname) : {};
            return route.fulfill({ status: 200, headers: { ...headers, "content-type": MIME[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" }, body });
          }
          return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", headers: { "cache-control": "no-store" }, body: worldPage });
        });
      /** An account made at bitlogin.network, where the accounts people have are kept. */
      const accountAtOld = async (context: import("playwright").BrowserContext, name: string) => {
        const account = await context.newPage();
        await account.goto(`${OLD_AT}/demo.html`, { waitUntil: "domcontentloaded" });
        const widget = account.locator("bitlogin-auth");
        await widget.locator('[data-action="goto-create"]').click();
        await startPasswordSignUp(widget, `${name}-${Date.now().toString(36)}`);
        await completeRecoveryCeremony(widget);
        await widget.locator(".pubkey").waitFor({ timeout: 120_000 });
        const npub = ((await widget.locator(".pubkey").textContent()) ?? "").trim();
        await account.close();
        return npub;
      };
      try {
        // The phone, signed in at bitlogin.network.
        const phone = await browser.newContext();
        await served(phone);
        const npub = await accountAtOld(phone, "switch");

        // The headset: a bitportal.network world, nobody signed in, and its press.
        const headset = await browser.newContext({ userAgent: QUEST });
        await served(headset);
        const world = await headset.newPage();
        await world.goto("https://w1.bitportal.network/");
        expect(await world.evaluate(() => (window as any).isReady)).toMatchObject({ signedIn: false });
        const [page] = await Promise.all([headset.waitForEvent("page"), world.locator("#phone").click()]);
        expect(await world.evaluate(() => (window as any).opened)).toBe(true);
        // (a) BitLogin's /headset/ at login.bitportal.network, and (c) its first line names that address.
        await page.locator("#code").filter({ hasText: /^[0-9A-Z]{4}-[0-9A-Z]{4}$/u }).waitFor({ timeout: 60_000 });
        expect(new URL(page.url()).origin).toBe(NEW_AT);
        expect(new URL(page.url()).pathname).toBe("/headset/");
        expect(await page.locator("#check").textContent()).toContain("Check that the address bar says login.bitportal.network.");
        expect(await page.locator("#check").textContent()).not.toContain("says bitlogin.network");
        expect(await page.locator("#site").textContent()).toBe("https://w1.bitportal.network");
        // (b) The QR and the words point at bitlogin.network's /pair/, with this page's address after the code.
        const code = ((await page.locator("#code").textContent()) ?? "").trim();
        expect(await page.locator("#phone-at").textContent()).toBe("bitlogin.network/pair");
        const url = (await page.locator("#qr").getAttribute("data-url"))!;
        expect(url).toBe(`${OLD_AT}/pair/#${code}@${NEW_AT}`);
        expect(await page.locator("#qr svg").count()).toBe(1);

        // The phone, at bitlogin.network: (c) asked about the address the headset page is really at.
        const pair = await phone.newPage();
        await pair.goto(url);
        await pair.locator("#step-holding").waitFor({ state: "visible", timeout: 30_000 });
        expect(await pair.locator("#holding-ask").textContent()).toBe("Is the code on a page whose address bar says login.bitportal.network, on a device you are holding?");
        expect(new URL(pair.url()).hash).toBe("");
        await pair.waitForTimeout(1000);
        await pair.locator("#holding-yes").click();
        await pair.locator("#step-number").waitFor({ state: "visible", timeout: 60_000 });
        await page.locator("#number-line").waitFor({ state: "visible", timeout: 30_000 });
        const number = ((await page.locator("#number").textContent()) ?? "").trim();
        await pair.waitForTimeout(1000);
        await pair.locator("#numbers button", { hasText: number }).click();
        await pair.locator("#step-ask").waitFor({ state: "visible", timeout: 30_000 });
        expect(await pair.locator("#ask-site").textContent()).toBe("at https://w1.bitportal.network");
        await pair.waitForTimeout(1000);
        await pair.locator("#vr-out").click();
        await pair.locator("#ask-site-only").click();
        await pair.locator("#said").filter({ hasText: "Sent." }).waitFor({ timeout: 60_000 });
        // (b) The phone's answer signs in the world's signer at login.bitportal.network, as the phone's account.
        await page.locator("#back-button").waitFor({ state: "visible", timeout: 60_000 });
        await pressBackIntoVr(page, 30_000);
        await world.waitForFunction(() => (window as any).done !== undefined, null, { timeout: 60_000 });
        expect(await world.evaluate(() => (window as any).done)).toBe(true);
        const state = await world.evaluate(() => (window as any).bl.state());
        expect(state).toMatchObject({ signedIn: true });
        expect(encodeNpub(state.pubkey)).toBe(npub);

        // A typed code, at bitlogin.network: both of BitLogin's headset pages are named.
        await pair.goto(`${OLD_AT}/pair/`);
        await typedCodeBox(pair);
        await pair.locator("#code").fill("ZZZZ-ZZZZ");
        await pair.locator("#find").click();
        await pair.locator("#step-holding").waitFor({ state: "visible", timeout: 30_000 });
        expect(await pair.locator("#holding-ask").textContent()).toBe("Is the code on a page whose address bar says bitlogin.network or login.bitportal.network, on a device you are holding?");
        // A link naming an address that isn't BitLogin's is not believed: the phone names its own. (A page of its own:
        // the same page with only another fragment isn't loaded again.)
        const pairOdd = await phone.newPage();
        await pairOdd.goto(`${OLD_AT}/pair/#${code}@https://login.bitportal.network.evil.example`);
        await pairOdd.locator("#step-holding").waitFor({ state: "visible", timeout: 30_000 });
        expect(await pairOdd.locator("#holding-ask").textContent()).toBe("Is the code on a page whose address bar says bitlogin.network, on a device you are holding?");

        // (d) For BitBrowser: the sign-in window at login.bitportal.network, with nobody signed in there, offers to bring
        // the account from bitlogin.network, as the panel does. Brought, it asks the site's question as that account.
        const desk = await browser.newContext();
        await served(desk);
        const deskNpub = await accountAtOld(desk, "bring");
        const deskWorld = await desk.newPage();
        await deskWorld.goto("https://w2.bitportal.network/");
        expect(await deskWorld.evaluate(() => (window as any).isReady)).toMatchObject({ signedIn: false });
        const [signInWindow] = await Promise.all([desk.waitForEvent("page"), deskWorld.locator("#here").click()]);
        expect(new URL(signInWindow.url()).origin).toBe(NEW_AT);
        await signInWindow.locator("#bring-signin").waitFor({ state: "visible", timeout: 60_000 });
        expect(await signInWindow.locator("#bring-signin").textContent()).toContain("Already have a BitLogin account?");
        await signInWindow.waitForTimeout(1200);
        const [bringWindow] = await Promise.all([desk.waitForEvent("page"), signInWindow.locator("#bring-signin-go").click()]);
        expect(new URL(bringWindow.url()).origin).toBe(OLD_AT);
        await bringWindow.waitForEvent("close", { timeout: 120_000 });
        await signInWindow.locator("#allow-app").waitFor({ state: "visible", timeout: 60_000 });
        expect(await signInWindow.locator("#bring-signin").isVisible()).toBe(false);
        await signInWindow.waitForTimeout(1200);
        await signInWindow.locator("#allow-app").click();
        await deskWorld.waitForFunction(() => (window as any).signedIn !== undefined, null, { timeout: 60_000 });
        expect(await deskWorld.evaluate(() => (window as any).signedIn)).toBe(true);
        expect(encodeNpub((await deskWorld.evaluate(() => (window as any).bl.state())).pubkey)).toBe(deskNpub);
        // Brought once: the window doesn't offer it again.
        const again = await desk.newPage();
        await again.goto(`${NEW_AT}/connect/`);
        await again.waitForTimeout(1500);
        expect(await again.locator("#bring-signin").isVisible()).toBe(false);
      } finally {
        for (const relay of relays) relay.keepsEphemeral = true;
        await browser.close();
      }
    },
    600_000
  );

  it(
    "Way 2 (switch on in this test only): the headset holds a key of its own, signs passes with the account's grant beside them, refuses the rest in words, and is signed out on the account's list",
    async () => {
      for (const relay of relays) relay.keepsEphemeral = false;
      deviceKeysOn = true;
      const QUEST = "Mozilla/5.0 (X11; Linux x86_64; Quest 3) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/35.1 Chrome/126.0 VR Safari/537.36";
      const worldPage = `<!doctype html><meta charset="utf-8"><title>a world</title>
<iframe id="signer" src="${origin}/signer/index.html" style="width:1px;height:1px;border:0;position:absolute;left:-9px"></iframe>
<button id="phone">Sign In using Phone</button>
<script type="module">
  const SIGNIN = "${origin}";
  const frame = document.getElementById("signer");
  window.heard = [];
  addEventListener("message", (e) => { if (e.source === frame.contentWindow && e.origin === SIGNIN) window.heard.push(e.data); });
  document.getElementById("phone").onclick = () => { window.opened = window.open(SIGNIN + "/headset/", "bitlogin-headset", "popup"); };
  window.ask = (message, wait = 4000) => new Promise((done) => {
    const id = "q" + Math.random().toString(36).slice(2, 8);
    const on = (e) => { if (e.source === frame.contentWindow && e.origin === SIGNIN && e.data && e.data.id === id) { removeEventListener("message", on); done(e.data); } };
    addEventListener("message", on);
    frame.contentWindow.postMessage({ nswp: "nswp-signer", v: 1, id, ...message }, SIGNIN);
    setTimeout(() => done({ t: "no answer" }), wait);
  });
</script>`;
      const browser = await playwright!.chromium.launch({ args: ["--disable-features=LocalNetworkAccessChecks"] });
      try {
        const phone = await browser.newContext();
        const account = await phone.newPage();
        await account.goto(`${origin}/demo.html`, { waitUntil: "domcontentloaded" });
        const widget = account.locator("bitlogin-auth");
        await widget.locator('[data-action="goto-create"]').click();
        await startPasswordSignUp(widget, `way2-${Date.now().toString(36)}`);
        await completeRecoveryCeremony(widget);
        await widget.locator(".pubkey").waitFor({ timeout: 120_000 });
        const npub = ((await widget.locator(".pubkey").textContent()) ?? "").trim();

        const headset = await browser.newContext({ userAgent: QUEST });
        await headset.route(/^https:\/\/[a-z0-9]+\.bitblocks\.network\//u, (route) => route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", headers: { "cache-control": "no-store" }, body: worldPage }));
        const world = await headset.newPage();
        await world.goto("https://w2.bitblocks.network/");
        await world.waitForFunction(() => (window as any).heard.some((m: any) => m.t === "ready"), null, { timeout: 30_000 });
        const [page] = await Promise.all([headset.waitForEvent("page"), world.locator("#phone").click()]);
        await page.locator("#code").filter({ hasText: /^[0-9A-Z]{4}-[0-9A-Z]{4}$/u }).waitFor({ timeout: 60_000 });
        const code = ((await page.locator("#code").textContent()) ?? "").trim();
        const pair = await phone.newPage();
        await pair.goto(`${origin}/pair/#${code}`);
        await pair.locator("#step-holding").waitFor({ state: "visible", timeout: 30_000 });
        await pair.waitForTimeout(1000);
        await pair.locator("#holding-yes").click();
        await pair.locator("#step-number").waitFor({ state: "visible", timeout: 60_000 });
        await page.locator("#number-line").waitFor({ state: "visible", timeout: 30_000 });
        const number = ((await page.locator("#number").textContent()) ?? "").trim();
        await pair.waitForTimeout(1000);
        await pair.locator("#numbers button", { hasText: number }).click();
        await pair.locator("#step-ask").waitFor({ state: "visible", timeout: 30_000 });
        await pair.waitForTimeout(1000);
        await pair.locator("#vr-out").click();
        await pair.locator("#ask-site-only").click();
        await pair.locator("#said").filter({ hasText: "Sent." }).waitFor({ timeout: 60_000 });
        await pressBackIntoVr(page, 60_000);

        // Signed in as the account, holding a key of its own.
        await world.waitForFunction(() => (window as any).heard.some((m: any) => m.t === "state" && m.unlocked), null, { timeout: 30_000 });
        const state = await world.evaluate(() => (window as any).ask({ t: "state" }));
        expect(state).toMatchObject({ unlocked: true, device: true });
        expect(encodeNpub(state.pubkey)).toBe(npub);
        // A pass: signed by the headset's key, never the account's, with the account's grant for it beside it.
        const sessionKey = getPublicKeyHex(generatePrivateKey());
        const passed = await world.evaluate((k) => (window as any).ask({ t: "pass", session: k }), sessionKey);
        expect(passed.t).toBe("signed");
        expect(verifyNostrEvent(passed.event)).toBe(true);
        expect(passed.event.kind).toBe(27300);
        expect(passed.event.pubkey).not.toBe(state.pubkey);
        expect(passed.device.kind).toBe(27305);
        expect(checkDeviceGrant(passed.device, { device: passed.event.pubkey, site: "https://w2.bitblocks.network", now: Date.now() / 1000, identity: state.pubkey })).toMatchObject({ ok: true, origin: "https://w2.bitblocks.network" });
        // Everything else is the phone's, in words a world can show.
        for (const ask of [{ t: "sign", event: { kind: 1, content: "from a headset", tags: [] } }, { t: "save", slot: "s", data: "x" }, { t: "find", slot: "s" }, { t: "seal", to: "ab".repeat(32), text: "hello" }]) {
          expect(await world.evaluate((m) => (window as any).ask(m), ask)).toMatchObject({ t: "refused", words: FROM_PHONE });
        }
        // Loaded again: still the account, still its own key.
        await world.reload();
        await world.waitForFunction(() => (window as any).heard.some((m: any) => m.t === "ready"), null, { timeout: 30_000 });
        expect(await world.evaluate(() => (window as any).ask({ t: "state" }))).toMatchObject({ unlocked: true, device: true, pubkey: state.pubkey });

        // "Sign out this device", on the phone: the account's list of devices signed out names the headset's key.
        const sites = await phone.newPage();
        await sites.goto(`${origin}/sites/`);
        await sites.locator("#sites li", { hasText: "A device (Meta Quest Browser)" }).locator("button").click();
        await sites.locator("#said").filter({ hasText: "Signed out: that device" }).waitFor({ timeout: 60_000 });
        const lists = relays.flatMap((r) => [...((r as any).events as Map<string, NostrEvent>).values()]).filter((e) => e.kind === DEVICES_OUT_KIND && e.pubkey === state.pubkey);
        expect(lists.length).toBeGreaterThan(0);
        expect(readDevicesOut(lists[0], state.pubkey).map((d) => d.device)).toContain(passed.event.pubkey);
      } finally {
        deviceKeysOn = false;
        for (const relay of relays) relay.keepsEphemeral = true;
        await browser.close();
      }
    },
    300_000
  );

  it(
    "VR way (switch on in this test only): chosen on the phone at the pairing, the world's frame answers the wallet and files, reaches nothing else over https, and turns off in VR",
    async () => {
      for (const relay of relays) relay.keepsEphemeral = false;
      vrWayOn = true;
      const worldPage = `<!doctype html><meta charset="utf-8"><title>a world</title>
<iframe id="signer" src="${origin}/signer/index.html" style="width:1px;height:1px;border:0;position:absolute;left:-9px"></iframe>
<button id="phone">Sign In using Phone</button>
<script type="module">
  const SIGNIN = "${origin}";
  const frame = document.getElementById("signer");
  window.heard = [];
  addEventListener("message", (e) => { if (e.source === frame.contentWindow && e.origin === SIGNIN) window.heard.push(e.data); });
  document.getElementById("phone").onclick = () => { window.opened = window.open(SIGNIN + "/headset/", "bitlogin-headset", "popup"); };
  window.ask = (message, wait = 15000) => new Promise((done) => {
    const id = "q" + Math.random().toString(36).slice(2, 8);
    const on = (e) => { if (e.source === frame.contentWindow && e.origin === SIGNIN && e.data && e.data.id === id) { removeEventListener("message", on); done(e.data); } };
    addEventListener("message", on);
    frame.contentWindow.postMessage({ nswp: "nswp-signer", v: 1, id, ...message }, SIGNIN);
    setTimeout(() => done({ t: "no answer" }), wait);
  });
</script>`;
      const browser = await playwright!.chromium.launch({ args: ["--disable-features=LocalNetworkAccessChecks"] });
      try {
        const phone = await browser.newContext();
        const account = await phone.newPage();
        await account.goto(`${origin}/demo.html`, { waitUntil: "domcontentloaded" });
        const widget = account.locator("bitlogin-auth");
        await widget.locator('[data-action="goto-create"]').click();
        await startPasswordSignUp(widget, `vrway-${Date.now().toString(36)}`);
        await completeRecoveryCeremony(widget);
        await widget.locator(".pubkey").waitFor({ timeout: 120_000 });

        const headset = await browser.newContext();
        await headset.route(/^https:\/\/[a-z0-9]+\.bitblocks\.network\//u, (route) => route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", headers: { "cache-control": "no-store" }, body: worldPage }));
        // No test asks the real selling service anything: it is as if it didn't answer.
        await headset.route("https://api.bitunlock.network/**", (route) => route.abort());
        const world = await headset.newPage();
        await world.goto("https://w3.bitblocks.network/");
        await world.waitForFunction(() => (window as any).heard.some((m: any) => m.t === "ready"), null, { timeout: 30_000 });
        const [page] = await Promise.all([headset.waitForEvent("page"), world.locator("#phone").click()]);
        await page.locator("#code").filter({ hasText: /^[0-9A-Z]{4}-[0-9A-Z]{4}$/u }).waitFor({ timeout: 60_000 });
        // The headset's own page shows the two lines the phone asks about.
        expect(await page.locator("#vr-lines").textContent()).toContain(VR_CHOICES.inside.line);
        const code = ((await page.locator("#code").textContent()) ?? "").trim();
        const pair = await phone.newPage();
        await pair.goto(`${origin}/pair/#${code}`);
        await pair.locator("#step-holding").waitFor({ state: "visible", timeout: 30_000 });
        await pair.waitForTimeout(1000);
        await pair.locator("#holding-yes").click();
        await pair.locator("#step-number").waitFor({ state: "visible", timeout: 60_000 });
        await page.locator("#number-line").waitFor({ state: "visible", timeout: 30_000 });
        const number = ((await page.locator("#number").textContent()) ?? "").trim();
        await pair.waitForTimeout(1000);
        await pair.locator("#numbers button", { hasText: number }).click();
        await pair.locator("#step-ask").waitFor({ state: "visible", timeout: 30_000 });
        // The choice: two presses of equal weight, none chosen, and no sign-in until one is.
        expect(await pair.locator("#vr-inside").textContent()).toBe(VR_CHOICES.inside.label);
        expect(await pair.locator("#vr-out").textContent()).toBe(VR_CHOICES.out.label);
        expect(await pair.locator("#vr-inside").getAttribute("class")).toBe(await pair.locator("#vr-out").getAttribute("class"));
        expect(await pair.locator("#ask-family").isDisabled()).toBe(true);
        await pair.waitForTimeout(1000);
        await pair.locator("#vr-inside").click();
        expect(await pair.locator("#ask-family").isDisabled()).toBe(false);
        await pair.locator("#ask-family").click();
        await pair.locator("#said").filter({ hasText: "Sent." }).waitFor({ timeout: 60_000 });
        await pressBackIntoVr(page, 60_000);

        await world.waitForFunction(() => (window as any).heard.some((m: any) => m.t === "state" && m.unlocked), null, { timeout: 30_000 });
        expect(await world.evaluate(() => (window as any).ask({ t: "state" }))).toMatchObject({ unlocked: true, vr: ["wallet", "files", "buy", "post", "lists"] });
        // The wallet and files, answered from BitLogin's own code in the frame, for the kit to draw.
        expect(await world.evaluate(() => (window as any).ask({ t: "walletState" }))).toMatchObject({ t: "wallet-state", balance: 0, mints: [] });
        expect(await world.evaluate(() => (window as any).ask({ t: "walletReceive", sats: 21 }))).toMatchObject({ t: "refused", words: "Add a mint on BitLogin's own page first." });
        expect((await world.evaluate(() => (window as any).ask({ t: "filesList" }))).t).toBe("files");
        // A confirm the frame never made is no confirm.
        expect(await world.evaluate(() => (window as any).ask({ t: "confirmed", confirm: "ab".repeat(12), yes: true }))).toMatchObject({ t: "refused", words: "Nothing was done." });
        // The careful asks that are the wallet's and the files' are drawn here too, never put on BitLogin's page: a
        // purchase is run by the frame (this listing no relay knows of), and a file is picked from a confirm's list.
        expect(await world.evaluate((listing) => (window as any).ask({ t: "buy", listing }), `30078:${"ab".repeat(32)}:nothing`)).toMatchObject({ t: "refused", words: "This world asked to sell something no relay knows of. Nothing was spent." });
        const pick = await world.evaluate(() => (window as any).ask({ t: "file-pick" }));
        expect(pick).toMatchObject({ t: "confirm", what: "pick" });
        expect(Array.isArray(pick.files)).toBe(true);
        await world.waitForTimeout(1000);
        expect(await world.evaluate((confirm) => (window as any).ask({ t: "confirmed", confirm, yes: true, file: "not-listed" }), pick.confirm)).toMatchObject({ t: "refused", words: "Nothing was done." });
        // A note the world proposes is drawn in VR too, in BitLogin's own words; an ordinary note is no careful ask.
        const proposed = await world.evaluate(() => (window as any).ask({ t: "propose", event: { kind: 0, content: JSON.stringify({ name: "A world's idea" }), tags: [] } }));
        expect(proposed).toMatchObject({ t: "confirm", what: "sign" });
        expect(String(proposed.title)).toMatch(/your Nostr profile\?$/u);
        expect((await world.evaluate(() => (window as any).ask({ t: "propose", event: { kind: 1, content: "from a world", tags: [] } }))).t).toBe("refused");
        // A deletion naming a note nobody has deletes nothing: the worker fetches what it names, and found none. (One
        // naming a record by its address is refused before that: vrBuy.test.ts. A third ask here would be over the
        // pace asks are held to.)
        expect(await world.evaluate((id) => (window as any).ask({ t: "propose", event: { kind: 5, content: "", tags: [["e", id]] } }), "cd".repeat(32))).toMatchObject({ t: "refused", words: "Only notes you posted through this world can be deleted from here. Do this on BitLogin's own page." });
        // A world owner's lists are drawn in VR too. This page is no world by its own file, so nothing is changed; and
        // of the world's address the frame reaches that one file and nothing else.
        expect(await world.evaluate((w) => (window as any).ask({ t: "guests", world: w, list: null, change: "allow", key: "ef".repeat(32), none: true }), `37300:${"ab".repeat(32)}:home`)).toMatchObject({ t: "refused", words: "This site's own file doesn't say it is that world, so its list can't be changed from here. Nothing was changed." });
        // The frame reaches nothing over https but the person's own mints and servers.
        const signerFrame = world.frames().find((f) => f.url().startsWith(`${origin}/signer/`))!;
        expect(await signerFrame.evaluate(() => fetch("https://stranger.example/").then(() => "reached", (e) => String(e.message)))).toBe("That address isn't one of your mints or file servers.");
        // Every other way under connect-src: refused outright in the frame.
        const ways = await signerFrame.evaluate(() => {
          const tryIt = (f: () => unknown) => {
            try {
              f();
              return "reached";
            } catch (e) {
              return String((e as Error).message);
            }
          };
          return {
            xhr: tryIt(() => new XMLHttpRequest()),
            events: tryIt(() => new EventSource("https://stranger.example/")),
            socket: tryIt(() => new WebSocket("wss://stranger.example/")),
            beacon: navigator.sendBeacon("https://stranger.example/", "x")
          };
        });
        expect(ways).toEqual({ xhr: "XMLHttpRequest isn't used by BitLogin's signer.", events: "EventSource isn't used by BitLogin's signer.", socket: "WebSocket isn't used by BitLogin's signer.", beacon: false });
        // A payment made in VR: the account's mint and sats set up on BitLogin's own page (the phone), then paid from VR
        // at a confirm the kit presses. With no DM relays named, no notice is sent; the wallet's history names the world.
        const mint = await startMockMint();
        try {
          const mintUrl = mint.url;
          await pair.goto(`${origin}/pair/`);
          await pair.evaluate(`(async () => {
            const { createHeadlessSigner } = await import("/vendor/bitlogin/bitlogin-headless.js");
            const { createEcashWallet } = await import("/vendor/bitlogin/bitlogin-ecash.js");
            const list = (v) => (v || "").split(",").filter(Boolean);
            const s = await createHeadlessSigner({ vaultRelays: list(document.documentElement.dataset.vaultRelays), discoveryRelays: list(document.documentElement.dataset.discoveryRelays) });
            await s.restore();
            await s.ecash.setMints(["${mintUrl}"]);
            const w = createEcashWallet(s.ecash);
            await w.open();
            window.__w = w;
            window.__f = await w.fund("${mintUrl}", 100);
          })()`);
          mint.payAllFunding();
          expect(await pair.evaluate(`window.__w.claim(window.__f)`)).toBe(true);
          expect(await world.evaluate(() => (window as any).ask({ t: "walletState" }))).toMatchObject({ t: "wallet-state", balance: 100 });
          const asked = await world.evaluate((invoice) => (window as any).ask({ t: "walletSend", invoice }), mint.invoice(21));
          expect(asked).toMatchObject({ t: "confirm", what: "pay", sats: 21 });
          // Too soon, a press is not taken; a moment later it is.
          expect(await world.evaluate((c) => (window as any).ask({ t: "confirmed", confirm: c, yes: true }), asked.confirm)).toMatchObject({ t: "refused" });
          const again = await world.evaluate((invoice) => (window as any).ask({ t: "walletSend", invoice }), mint.invoice(21));
          await world.waitForTimeout(1100);
          expect(await world.evaluate((c) => (window as any).ask({ t: "confirmed", confirm: c, yes: true }), again.confirm)).toMatchObject({ t: "paid" });
          expect(mint.paid).toHaveLength(1);
          await world.waitForTimeout(1500);
          expect(relays.flatMap((r) => r.storedEventKinds()).filter((k) => k === 1059)).toHaveLength(0);
        } finally {
          await mint.close();
        }

        // The phone's list shows it, with its way to turn VR off, and the payment under "Payments made in VR".
        const sites = await phone.newPage();
        await sites.goto(`${origin}/sites/`);
        await sites.locator("#sites li button", { hasText: "Turn off BitLogin inside VR" }).waitFor({ timeout: 30_000 });
        // What left the wallet, fee and all, as its own history says it: 21 and the mint's fee of 1.
        await sites.locator("#vr-payments-list li").filter({ hasText: "22 sats in w3.bitblocks.network" }).waitFor({ timeout: 30_000 });
        // From a notice's link: brought to the press, and nothing is turned off without it.
        const takeBacksBefore = relays.flatMap((r) => r.storedEventKinds()).filter((k) => k === 30078).length;
        const fromNotice = await phone.newPage();
        await fromNotice.goto(`${origin}/sites/#vr-off`);
        await fromNotice.locator("#said").filter({ hasText: "Press Turn off BitLogin inside VR" }).waitFor({ timeout: 30_000 });
        expect(await fromNotice.evaluate(() => document.activeElement?.textContent ?? "")).toBe("Turn off BitLogin inside VR");
        expect(new URL(fromNotice.url()).hash).toBe("");
        await fromNotice.waitForTimeout(1500);
        expect(relays.flatMap((r) => r.storedEventKinds()).filter((k) => k === 30078).length).toBe(takeBacksBefore);
        // Off, pressed in VR: at once, and asked again it is refused in words.
        expect(await world.evaluate(() => (window as any).ask({ t: "vrOff" }))).not.toHaveProperty("vr");
        expect(await world.evaluate(() => (window as any).ask({ t: "walletState" }))).toMatchObject({ t: "refused", words: VR_REFUSED });
        // Loaded again, it stays off: still signed in.
        await world.reload();
        await world.waitForFunction(() => (window as any).heard.some((m: any) => m.t === "ready"), null, { timeout: 30_000 });
        const after = await world.evaluate(() => (window as any).ask({ t: "state" }));
        expect(after).toMatchObject({ unlocked: true });
        expect(after.vr).toBeUndefined();
      } finally {
        vrWayOn = false;
        for (const relay of relays) relay.keepsEphemeral = true;
        await browser.close();
      }
    },
    300_000
  );

  it(
    "Allow in VR (switch on in this test only): a family world paired with the VR way asks for more on BitLogin's card and is let do it at the press; a known application outside the families never sees allowInVr and gets nothing from a forged confirmed",
    async () => {
      for (const relay of relays) relay.keepsEphemeral = false;
      vrWayOn = true;
      const worldPage = `<!doctype html><meta charset="utf-8"><title>a world</title>
<iframe id="signer" src="${origin}/signer/index.html" style="width:1px;height:1px;border:0;position:absolute;left:-9px"></iframe>
<button id="phone">Sign In using Phone</button>
<script type="module">
  const SIGNIN = "${origin}";
  const frame = document.getElementById("signer");
  window.heard = [];
  addEventListener("message", (e) => { if (e.source === frame.contentWindow && e.origin === SIGNIN) window.heard.push(e.data); });
  document.getElementById("phone").onclick = () => { window.opened = window.open(SIGNIN + "/headset/", "bitlogin-headset", "popup"); };
  window.ask = (message, wait = 15000) => new Promise((done) => {
    const id = "q" + Math.random().toString(36).slice(2, 8);
    const on = (e) => { if (e.source === frame.contentWindow && e.origin === SIGNIN && e.data && e.data.id === id) { removeEventListener("message", on); done(e.data); } };
    addEventListener("message", on);
    frame.contentWindow.postMessage({ nswp: "nswp-signer", v: 1, id, ...message }, SIGNIN);
    setTimeout(() => done({ t: "no answer" }), wait);
  });
</script>`;
      const browser = await playwright!.chromium.launch({ args: ["--disable-features=LocalNetworkAccessChecks"] });
      try {
        const phone = await browser.newContext();
        const account = await phone.newPage();
        await account.goto(`${origin}/demo.html`, { waitUntil: "domcontentloaded" });
        const widget = account.locator("bitlogin-auth");
        await widget.locator('[data-action="goto-create"]').click();
        await startPasswordSignUp(widget, `allowvr-${Date.now().toString(36)}`);
        await completeRecoveryCeremony(widget);
        await widget.locator(".pubkey").waitFor({ timeout: 120_000 });

        const headset = await browser.newContext();
        const serveWorld = (route: import("playwright").Route) => route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", headers: { "cache-control": "no-store" }, body: worldPage });
        await headset.route(/^https:\/\/[a-z0-9]+\.bitblocks\.network\//u, serveWorld);
        // A known application that is in no family: the VR way can be chosen for it alone, and Allow in VR never.
        await headset.route("https://imsatisfied.app/**", serveWorld);
        await headset.route("https://api.bitunlock.network/**", (route) => route.abort());
        const ask = (page: import("playwright").Page, message: Record<string, unknown>) => page.evaluate((m) => (window as any).ask(m), message);
        // Signed in from the phone with "Use BitLogin inside VR" chosen: for the whole family, or for the site alone.
        const pairWorld = async (url: string, family: boolean) => {
          const world = await headset.newPage();
          await world.goto(url);
          await world.waitForFunction(() => (window as any).heard.some((m: any) => m.t === "ready"), null, { timeout: 30_000 });
          const [page] = await Promise.all([headset.waitForEvent("page"), world.locator("#phone").click()]);
          await page.locator("#code").filter({ hasText: /^[0-9A-Z]{4}-[0-9A-Z]{4}$/u }).waitFor({ timeout: 60_000 });
          const code = ((await page.locator("#code").textContent()) ?? "").trim();
          const pair = await phone.newPage();
          await pair.goto(`${origin}/pair/#${code}`);
          await pair.locator("#step-holding").waitFor({ state: "visible", timeout: 30_000 });
          await pair.waitForTimeout(1000);
          await pair.locator("#holding-yes").click();
          await pair.locator("#step-number").waitFor({ state: "visible", timeout: 60_000 });
          await page.locator("#number-line").waitFor({ state: "visible", timeout: 30_000 });
          const number = ((await page.locator("#number").textContent()) ?? "").trim();
          await pair.waitForTimeout(1000);
          await pair.locator("#numbers button", { hasText: number }).click();
          await pair.locator("#step-ask").waitFor({ state: "visible", timeout: 30_000 });
          await pair.waitForTimeout(1000);
          await pair.locator("#vr-inside").click();
          await pair.locator(family ? "#ask-family" : "#ask-site-only").click();
          await pair.locator("#said").filter({ hasText: "Sent." }).waitFor({ timeout: 60_000 });
          await pressBackIntoVr(page, 60_000);
          await pair.close();
          await world.waitForFunction(() => (window as any).heard.some((m: any) => m.t === "state" && m.unlocked), null, { timeout: 30_000 });
          return world;
        };

        // A world of the family: told it may be asked in VR, and only once something is asked is there a card.
        const world = await pairWorld("https://w3.bitblocks.network/", true);
        expect(await ask(world, { t: "state" })).toMatchObject({ unlocked: true, allowInVr: true });
        expect((await ask(world, { t: "allow" })).t).toBe("refused");
        await ask(world, { t: "want", more: ["follows"] });
        const card = await ask(world, { t: "allow" });
        expect(card).toMatchObject({ t: "confirm", what: "allow", site: "https://w3.bitblocks.network", lines: [{ group: "People", words: "Change who you follow" }], chosen: 1 });
        expect(card.accounts).toHaveLength(1);
        expect(card.accounts[0]).toMatchObject({ n: 1 });
        expect(String(card.accounts[0].short)).toMatch(/^npub1[0-9a-z]{7}…$/u);
        // The card carries nothing secret (VS3): no key, no phrase, no password.
        expect(JSON.stringify(card)).not.toMatch(/nsec1|password|phrase|[0-9a-f]{64}/u);
        // A press sooner than the guard: not taken, and the card stays up.
        expect((await ask(world, { t: "confirmed", confirm: card.confirm, yes: true, answer: "allow", account: 1 })).t).toBe("refused");
        // A confirm the frame never made is no confirm.
        expect(await ask(world, { t: "confirmed", confirm: "ab".repeat(12), yes: true, answer: "allow", account: 1 })).toMatchObject({ t: "refused", words: "Nothing was done." });
        // An account that wasn't offered: nothing is allowed, and the card is gone.
        await world.waitForTimeout(1000);
        const notOffered = await ask(world, { t: "confirmed", confirm: card.confirm, yes: true, answer: "allow", account: 2 });
        expect(notOffered).toMatchObject({ t: "state", unlocked: true });
        expect(notOffered.more).toBeUndefined();
        expect((await ask(world, { t: "confirmed", confirm: card.confirm, yes: true, answer: "allow", account: 1 })).more).toBeUndefined();
        // Asked again and pressed: let do exactly what the card showed, in VR, with no window.
        const again = await ask(world, { t: "allow" });
        expect(again).toMatchObject({ t: "confirm", what: "allow" });
        await world.waitForTimeout(1000);
        const allowed = await ask(world, { t: "confirmed", confirm: again.confirm, yes: true, answer: "allow", account: 1 });
        expect(allowed).toMatchObject({ t: "state", unlocked: true, more: ["follows"], allowInVr: true });
        expect(headset.pages().some((p) => p.url().includes("/connect/"))).toBe(false);
        // Kept as the window keeps it: loaded again, the world still may, and may still be asked in VR.
        await world.reload();
        await world.waitForFunction(() => (window as any).heard.some((m: any) => m.t === "state" && m.unlocked), null, { timeout: 30_000 });
        expect(await ask(world, { t: "state" })).toMatchObject({ unlocked: true, more: ["follows"], allowInVr: true });

        // An application's own client in the family (BitPortal's address), on the same paired headset: a set that
        // touches money is never put on the card; an ordinary one is, in the window's words, and the press makes the
        // application's own grant, taken up at once and kept after a reload.
        const client = await headset.newPage();
        await client.goto("https://portal.bitblocks.network/");
        await client.waitForFunction(() => (window as any).heard.some((m: any) => m.t === "state" && m.unlocked), null, { timeout: 30_000 });
        expect(await ask(client, { t: "want", permissions: { sign: [1, 9734] } })).toMatchObject({ taken: true });
        expect((await ask(client, { t: "allow" })).t).toBe("refused");
        expect(await ask(client, { t: "want", permissions: { sign: [1, 7] } })).toMatchObject({ taken: true, allowInVr: true });
        const appCard = await ask(client, { t: "allow" });
        expect(appCard).toMatchObject({ t: "confirm", what: "allow", site: "https://portal.bitblocks.network", lines: [{ group: "It may", words: "post notes" }, { group: "It may", words: "post reactions" }], chosen: 1 });
        await client.waitForTimeout(1000);
        const appAllowed = await ask(client, { t: "confirmed", confirm: appCard.confirm, yes: true, answer: "allow", account: 1 });
        expect(appAllowed).toMatchObject({ t: "state", unlocked: true, permissions: { sign: [1, 7] } });
        expect(appAllowed.allowInVr).toBeUndefined();
        await client.reload();
        await client.waitForFunction(() => (window as any).heard.some((m: any) => m.t === "ready"), null, { timeout: 30_000 });
        await ask(client, { t: "want", permissions: { sign: [1, 7] } });
        expect(await ask(client, { t: "state" })).toMatchObject({ unlocked: true, permissions: { sign: [1, 7] } });

        // The family's own guest, on a headset nobody paired (the one exception to the pairing's grant): its card names
        // the guest, its press widens only the guest's own, and a reload keeps it.
        const fresh = await browser.newContext();
        await fresh.route(/^https:\/\/[a-z0-9]+\.bitblocks\.network\//u, serveWorld);
        const guestWorld = await fresh.newPage();
        await guestWorld.goto("https://w5.bitblocks.network/");
        await guestWorld.waitForFunction(() => (window as any).heard.some((m: any) => m.t === "ready"), null, { timeout: 30_000 });
        expect(await ask(guestWorld, { t: "want", family: "https://*.bitblocks.network", guest: true })).toMatchObject({ unlocked: true, guest: true, allowInVr: true });
        await ask(guestWorld, { t: "want", more: ["follows"] });
        const guestCard = await ask(guestWorld, { t: "allow" });
        expect(guestCard).toMatchObject({ t: "confirm", what: "allow", site: "https://w5.bitblocks.network", lines: [{ group: "People", words: "Change who you follow" }], accounts: [{ n: 1, name: "Guest" }], chosen: 1 });
        await guestWorld.waitForTimeout(1000);
        expect(await ask(guestWorld, { t: "confirmed", confirm: guestCard.confirm, yes: true, answer: "allow", account: 1 })).toMatchObject({ t: "state", unlocked: true, guest: true, more: ["follows"] });
        await guestWorld.reload();
        await guestWorld.waitForFunction(() => (window as any).heard.some((m: any) => m.t === "state" && m.unlocked), null, { timeout: 30_000 });
        expect(await ask(guestWorld, { t: "state" })).toMatchObject({ unlocked: true, guest: true, more: ["follows"], allowInVr: true });

        // A known application outside the families, its VR way chosen at the pairing: no allowInVr, no card, and a
        // forged press (another frame's real confirm included) does nothing.
        const stranger = await pairWorld("https://imsatisfied.app/", false);
        const strangerState = await ask(stranger, { t: "state" });
        expect(strangerState).toMatchObject({ unlocked: true });
        expect(strangerState.vr).toBeDefined();
        expect(strangerState.allowInVr).toBeUndefined();
        expect(await stranger.evaluate(() => (window as any).heard.some((m: any) => m.allowInVr !== undefined))).toBe(false);
        await ask(stranger, { t: "want", more: ["follows"] });
        expect((await ask(stranger, { t: "allow" })).t).toBe("refused");
        expect(await ask(stranger, { t: "confirmed", confirm: again.confirm, yes: true, answer: "allow", account: 1 })).toMatchObject({ t: "refused", words: "Nothing was done." });
        const after = await ask(stranger, { t: "state" });
        expect(after.more).toBeUndefined();
        expect(after.allowInVr).toBeUndefined();
      } finally {
        vrWayOn = false;
        for (const relay of relays) relay.keepsEphemeral = true;
        await browser.close();
      }
    },
    400_000
  );

  it(
    "Create an account using Phone (switch on in this test only): a headset's guest is secured on a phone that typed the headset's own number, and the headset is signed in as that account, the same key",
    async () => {
      for (const relay of relays) relay.keepsEphemeral = false;
      vrWayOn = true;
      const worldPage = `<!doctype html><meta charset="utf-8"><title>a world</title>
<iframe id="signer" src="${origin}/signer/index.html" style="width:1px;height:1px;border:0;position:absolute;left:-9px"></iframe>
<button id="create">Create an account using Phone</button>
<script type="module">
  const SIGNIN = "${origin}";
  const frame = document.getElementById("signer");
  window.heard = [];
  addEventListener("message", (e) => { if (e.source === frame.contentWindow && e.origin === SIGNIN) window.heard.push(e.data); });
  document.getElementById("create").onclick = () => { window.opened = window.open(SIGNIN + "/headset/#create", "bitlogin-headset", "popup"); };
  window.ask = (message, wait = 8000) => new Promise((done) => {
    const id = "q" + Math.random().toString(36).slice(2, 8);
    const on = (e) => { if (e.source === frame.contentWindow && e.origin === SIGNIN && e.data && e.data.id === id) { removeEventListener("message", on); done(e.data); } };
    addEventListener("message", on);
    frame.contentWindow.postMessage({ nswp: "nswp-signer", v: 1, id, ...message }, SIGNIN);
    setTimeout(() => done({ t: "no answer" }), wait);
  });
</script>`;
      const browser = await playwright!.chromium.launch({ args: ["--disable-features=LocalNetworkAccessChecks"] });
      try {
        // The headset: a world of a family BitLogin knows, and its visitor a guest.
        const headset = await browser.newContext();
        await headset.route(/^https:\/\/[a-z0-9]+\.bitblocks\.network\//u, (route) => route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", headers: { "cache-control": "no-store" }, body: worldPage }));
        const world = await headset.newPage();
        await world.goto("https://w5.bitblocks.network/");
        await world.waitForFunction(() => (window as any).heard.some((m: any) => m.t === "ready"), null, { timeout: 30_000 });
        const guest = await world.evaluate(() => (window as any).ask({ t: "want", family: "https://*.bitblocks.network", guest: true }));
        expect(guest).toMatchObject({ unlocked: true, guest: true });
        const [page] = await Promise.all([headset.waitForEvent("page"), world.locator("#create").click()]);
        await page.locator("#code").filter({ hasText: /^[0-9A-Z]{4}-[0-9A-Z]{4}$/u }).waitFor({ timeout: 30_000 }).catch(async () => { throw new Error(`no code: ${await page.locator("#said").textContent()}`); });
        expect(await page.locator("#title").textContent()).toBe("Finish on your phone");
        expect(await page.locator("#lead").textContent()).toContain("back to where you were");
        const code = ((await page.locator("#code").textContent()) ?? "").trim();

        // The phone: nobody signed in. The address-bar question, then the number, which only the headset's page shows.
        const phone = await browser.newContext();
        const pair = await phone.newPage();
        await pair.goto(`${origin}/pair/#${code}`);
        await pair.locator("#step-holding").waitFor({ state: "visible", timeout: 30_000 });
        await pair.waitForTimeout(1000);
        await pair.locator("#holding-yes").click();
        await pair.locator("#step-type").waitFor({ state: "visible", timeout: 60_000 });
        await page.locator("#number-line").waitFor({ state: "visible", timeout: 30_000 });
        expect(await page.locator("#number-words").textContent()).toBe("Type this number on your phone:");
        const number = ((await page.locator("#number").textContent()) ?? "").trim();
        // The number went over no relay, and the world heard nothing of it or of the code.
        expect(JSON.stringify(await world.evaluate(() => (window as any).heard))).not.toContain(code);
        await pair.waitForTimeout(1000);
        await pair.locator("#typed").fill(number);
        await pair.locator('#step-type button[type="submit"]').click();
        await pair.locator("#step-create").waitFor({ state: "visible", timeout: 40_000 }).catch(async () => { throw new Error(`no create step: phone "${await pair.locator("#said").textContent()}" headset "${await page.locator("#said").textContent()}"`); });
        expect(await pair.locator("#step-create").textContent()).toContain("It keeps the device's guest account: the same key, and everything it has.");
        await page.locator("#said").filter({ hasText: "Finish on your phone" }).waitFor({ timeout: 30_000 });
        await pair.waitForTimeout(1000);
        await pair.locator("#create-yes").click();
        // The ordinary sign-up, on the phone: a login name, a generated password, the phrase shown and checked.
        const widget = pair.locator("bitlogin-auth");
        await startPasswordSignUp(widget, `fromvr-${Date.now().toString(36)}`);
        await completeRecoveryCeremony(widget);
        // Then the headset is signed in as it, as any headset is.
        await pair.locator("#step-ask").waitFor({ state: "visible", timeout: 120_000 });
        await pair.waitForTimeout(1000);
        await pair.locator("#vr-out").click();
        await pair.locator("#ask-family").click();
        await pair.locator("#said").filter({ hasText: "Sent." }).waitFor({ timeout: 60_000 });
        await page.locator("#back-button").waitFor({ state: "visible", timeout: 60_000 });
        await pressBackIntoVr(page, 30_000);

        // The world: the same key, an account now, and no longer a guest. Loaded again, the same.
        await world.waitForFunction(() => (window as any).heard.some((m: any) => m.t === "state" && m.unlocked && !m.guest), null, { timeout: 30_000 });
        const now = await world.evaluate(() => (window as any).ask({ t: "state" }));
        expect(now).toMatchObject({ unlocked: true, pubkey: guest.pubkey });
        expect(now.guest).toBeUndefined();
        await world.reload();
        await world.waitForFunction(() => (window as any).heard.some((m: any) => m.t === "ready"), null, { timeout: 30_000 });
        const again = await world.evaluate(() => (window as any).ask({ t: "want", family: "https://*.bitblocks.network", guest: true }));
        expect(again).toMatchObject({ unlocked: true, pubkey: guest.pubkey });
        expect(again.guest).toBeUndefined();
      } finally {
        vrWayOn = false;
        for (const relay of relays) relay.keepsEphemeral = true;
        await browser.close();
      }
    },
    300_000
  );

  // Each order the two signers' answers can reach BitLogin's page in, forced (2026-12-14, the desktop's gate at 521d2fd:
  // the client's first, so the page took it, and its key went with the worker it reloaded once its set was said).
  // And both ways a headset may use BitLogin (2026-12-22): with BitLogin inside VR, the one press on the phone gives the
  // world signer VR way and the application its set, each its own grant.
  for (const [first, inside] of [["client", false], ["world", false], ["world", true]] as const)
  it(
    `Create an account using Phone for an application's world, as BitPortal's: its set is allowed on the phone, and the world ends signed in with it, its client made anew and answering ${first === "client" ? "before" : "after"} the world signer (2026-12-14)${inside ? ", with BitLogin inside VR (2026-12-22)" : ""}`,
    async () => {
      for (const relay of relays) relay.keepsEphemeral = false;
      vrWayOn = true;
      // BitPortal's room: the kit's world signer, whose visitor is its guest before the press, and the application's own
      // client beside it, at the same address. The client is made anew (as a world loaded again makes it) and asks for
      // the application's set only after the press opens BitLogin's page: the page's first hello reaches it before its
      // world has said what it wants, and the page asks again before the offer goes out.
      const worldPage = `<!doctype html><meta charset="utf-8"><title>a world</title>
<iframe id="signer" name="signer" src="${origin}/signer/index.html" style="width:1px;height:1px;border:0;position:absolute;left:-9px"></iframe>
<iframe id="client" name="client" src="${origin}/signer/index.html" style="width:1px;height:1px;border:0;position:absolute;left:-19px"></iframe>
<button id="create">Create an account using Phone</button>
<script type="module">
  const SIGNIN = "${origin}";
  const frames = { signer: document.getElementById("signer"), client: document.getElementById("client") };
  window.heard = [];
  window.heardClient = [];
  addEventListener("message", (e) => {
    if (e.origin !== SIGNIN) return;
    if (e.source === frames.signer.contentWindow) window.heard.push(e.data);
    if (e.source === frames.client.contentWindow) window.heardClient.push(e.data);
  });
  const askOf = (which) => (message, wait = 8000) => new Promise((done) => {
    const frame = frames[which];
    const id = "q" + Math.random().toString(36).slice(2, 8);
    const on = (e) => { if (e.source === frame.contentWindow && e.origin === SIGNIN && e.data && e.data.id === id) { removeEventListener("message", on); done(e.data); } };
    addEventListener("message", on);
    frame.contentWindow.postMessage({ nswp: "nswp-signer", v: 1, id, ...message }, SIGNIN);
    setTimeout(() => done({ t: "no answer" }), wait);
  });
  window.ask = askOf("signer");
  window.askClient = askOf("client");
  document.getElementById("create").onclick = () => {
    window.opened = window.open(SIGNIN + "/headset/#create", "bitlogin-headset", "popup");
    window.setAsked = new Promise((done) => setTimeout(() => window.askClient({ t: "want", ${inside ? `family: "https://*.bitblocks.network", ` : ""}permissions: { sign: [1, 7] } }).then(done), 400));
  };
</script>`;
      const browser = await playwright!.chromium.launch({ args: ["--disable-features=LocalNetworkAccessChecks"] });
      try {
        // The headset: a world of a family BitLogin knows, and its visitor a guest.
        const headset = await browser.newContext();
        // The order forced: the other frame's answers to BitLogin's page's first hellos are held back 900 ms, so it
        // misses the moment the page gives a second signer. Only in this test's browser, and only for a hello.
        await headset.addInitScript((slow: string) => {
          if (window.name !== slow || !location.pathname.startsWith("/signer/")) return;
          let firstHello = 0;
          const add = window.addEventListener.bind(window);
          window.addEventListener = ((type: string, fn: EventListenerOrEventListenerObject, o?: boolean | AddEventListenerOptions) => {
            if (type !== "message" || typeof fn !== "function") return add(type, fn, o);
            return add(type, (e: Event) => {
              const d = (e as MessageEvent).data;
              if (d && d.nswp === "nswp-handoff" && d.t === "hello") {
                firstHello ||= Date.now();
                if (Date.now() - firstHello < 700) return void setTimeout(() => fn(e), 900);
              }
              fn(e);
            }, o);
          }) as typeof window.addEventListener;
        }, first === "client" ? "signer" : "client");
        await headset.route(/^https:\/\/[a-z0-9]+\.bitblocks\.network\//u, (route) => route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", headers: { "cache-control": "no-store" }, body: worldPage }));
        const world = await headset.newPage();
        await world.goto("https://w6.bitblocks.network/");
        await world.waitForFunction(() => (window as any).heard.some((m: any) => m.t === "ready") && (window as any).heardClient.some((m: any) => m.t === "ready"), null, { timeout: 30_000 });
        const guest = await world.evaluate(() => (window as any).ask({ t: "want", family: "https://*.bitblocks.network", guest: true }));
        expect(guest).toMatchObject({ unlocked: true, guest: true });
        const [page] = await Promise.all([headset.waitForEvent("page"), world.locator("#create").click()]);
        expect(await world.evaluate(() => (window as any).setAsked)).toMatchObject({ taken: true });
        await page.locator("#code").filter({ hasText: /^[0-9A-Z]{4}-[0-9A-Z]{4}$/u }).waitFor({ timeout: 30_000 }).catch(async () => { throw new Error(`no code: ${await page.locator("#said").textContent()}`); });
        expect(await page.locator("#title").textContent()).toBe("Finish on your phone");
        expect(await page.locator("#lead").textContent()).toContain("back to where you were");
        const code = ((await page.locator("#code").textContent()) ?? "").trim();

        // The phone: nobody signed in. The address-bar question, then the number, which only the headset's page shows.
        const phone = await browser.newContext();
        const pair = await phone.newPage();
        await pair.goto(`${origin}/pair/#${code}`);
        await pair.locator("#step-holding").waitFor({ state: "visible", timeout: 30_000 });
        await pair.waitForTimeout(1000);
        await pair.locator("#holding-yes").click();
        await pair.locator("#step-type").waitFor({ state: "visible", timeout: 60_000 });
        await page.locator("#number-line").waitFor({ state: "visible", timeout: 30_000 });
        expect(await page.locator("#number-words").textContent()).toBe("Type this number on your phone:");
        const number = ((await page.locator("#number").textContent()) ?? "").trim();
        // The number went over no relay, and the world heard nothing of it or of the code.
        expect(JSON.stringify(await world.evaluate(() => (window as any).heard))).not.toContain(code);
        await pair.waitForTimeout(1000);
        await pair.locator("#typed").fill(number);
        await pair.locator('#step-type button[type="submit"]').click();
        await pair.locator("#step-create").waitFor({ state: "visible", timeout: 40_000 }).catch(async () => { throw new Error(`no create step: phone "${await pair.locator("#said").textContent()}" headset "${await page.locator("#said").textContent()}"`); });
        expect(await pair.locator("#step-create").textContent()).toContain("It keeps the device's guest account: the same key, and everything it has.");
        await page.locator("#said").filter({ hasText: "Finish on your phone" }).waitFor({ timeout: 30_000 });
        await pair.waitForTimeout(1000);
        await pair.locator("#create-yes").click();
        // The ordinary sign-up, on the phone: a login name, a generated password, the phrase shown and checked.
        const widget = pair.locator("bitlogin-auth");
        await startPasswordSignUp(widget, `fromvr-${Date.now().toString(36)}`);
        await completeRecoveryCeremony(widget);
        // Then the headset is signed in as it, as any headset is.
        await pair.locator("#step-ask").waitFor({ state: "visible", timeout: 120_000 });
        // The world's set, shown on the phone before its press: that press is the Allow.
        expect(await pair.locator("#ask-app").isVisible()).toBe(true);
        await pair.waitForTimeout(1000);
        await pair.locator(inside ? "#vr-inside" : "#vr-out").click();
        if (inside) {
          // Both at once, said before the press; and one address can't keep both, so the site alone isn't offered.
          expect(await pair.locator("#vr-apps").textContent()).toContain(VR_WITH_SET.phone("w6.bitblocks.network", []).replace(/\.$/u, ""));
          expect(await pair.locator("#ask-site-only").isDisabled()).toBe(true);
        }
        await pair.locator("#ask-family").click();
        await pair.locator("#said").filter({ hasText: "Sent." }).waitFor({ timeout: 60_000 });
        await page.locator("#back-button").waitFor({ state: "visible", timeout: 60_000 }).catch(async () => { throw new Error(`no back button: headset "${await page.locator("#said").textContent()}" phone "${await pair.locator("#said").textContent()}" world ${JSON.stringify(await world.evaluate(() => (window as any).heard.slice(-4))).slice(0, 800)}`); });
        await pressBackIntoVr(page, 30_000);

        // The world signer: the same key, an account now, and no longer a guest. The application's client beside it: the
        // same key, with the application's set, allowed on the phone. Loaded again, the same.
        await world.waitForFunction(() => (window as any).heard.some((m: any) => m.t === "state" && m.unlocked && !m.guest), null, { timeout: 30_000 });
        const now = await world.evaluate(() => (window as any).ask({ t: "state" }));
        expect(now).toMatchObject({ unlocked: true, pubkey: guest.pubkey });
        expect(now.guest).toBeUndefined();
        expect(!!now.vr).toBe(inside);
        // The set is the application's, never the world signer's: not in any answer it gave, whichever took the hand-off.
        // The order that tells is "after", out of VR: there the world signer takes the hand-off that carries the set.
        expect(await world.evaluate(() => (window as any).heard.filter((m: any) => m.permissions))).toEqual([]);
        expect(now.permissions).toBeUndefined();
        await world.waitForFunction(() => (window as any).heardClient.some((m: any) => m.t === "state" && m.unlocked && m.permissions), null, { timeout: 30_000 }).catch(async () => { throw new Error(`client not signed in with its set: ${JSON.stringify(await world.evaluate(() => (window as any).heardClient.slice(-3))).slice(0, 800)}`); });
        const client = await world.evaluate(() => (window as any).askClient({ t: "state" }));
        expect(client).toMatchObject({ unlocked: true, pubkey: guest.pubkey, permissions: { sign: [1, 7] } });
        // VR way is the world signer's alone, and only where it was chosen; the set is the client's alone.
        expect(!!now.vr).toBe(inside);
        expect(now.permissions).toBeUndefined();
        expect(client.vr).toBeUndefined();
        // The press on the phone was the only one: nothing was put to the person in VR, and no Allow is left to offer.
        // (Until 2026-12-23 the set came with a second Allow, in VR; that card has a test of its own, above.)
        expect(client.allowInVr).toBeUndefined();
        expect(await world.evaluate(() => [...(window as any).heard, ...(window as any).heardClient].filter((m: any) => m.t === "confirm" || m.t === "asking"))).toEqual([]);
        await world.reload();
        await world.waitForFunction(() => (window as any).heard.some((m: any) => m.t === "ready") && (window as any).heardClient.some((m: any) => m.t === "ready"), null, { timeout: 30_000 });
        const again = await world.evaluate(() => (window as any).ask({ t: "want", family: "https://*.bitblocks.network", guest: true }));
        expect(again).toMatchObject({ unlocked: true, pubkey: guest.pubkey });
        expect(again.guest).toBeUndefined();
        expect(!!again.vr).toBe(inside);
        expect(await world.evaluate(() => (window as any).askClient({ t: "want", permissions: { sign: [1, 7] } }))).toMatchObject({ unlocked: true, pubkey: guest.pubkey, permissions: { sign: [1, 7] } });
        // Signed out in the world that asked for the guest: a guest at once, with no reload, and not the person's key.
        const signedOut = await world.evaluate(() => (window as any).ask({ t: "lock" }));
        expect(signedOut).toMatchObject({ unlocked: true, guest: true });
        expect(JSON.stringify(signedOut)).not.toContain(guest.pubkey);
      } finally {
        vrWayOn = false;
        for (const relay of relays) relay.keepsEphemeral = true;
        await browser.close();
      }
    },
    300_000
  );

  // The two real halves together (asked by the orchestrator, 2026-11-30): BitLogin's own signer and worker, and the
  // kit's own built signer client (NSWP's `createWorldSigner`), which until now had each met only a stand-in of the
  // other. Opt-in, as the kit is another repository's: bundle its SDK from a checkout of your own and name the file.
  //   npx esbuild packages/sdk/src/signer.ts --bundle --format=esm --platform=browser --outfile=<file>
  //   NSWP_SDK_BUNDLE=<file> npx vitest run packages/widget/src/e2e/passkey.e2e.test.ts -t "the kit's own signer client"
  it.skipIf(!process.env.NSWP_SDK_BUNDLE)(
    "VR way with the kit's own signer client (opt-in): paired on /headset/ with BitLogin inside VR, the wallet drawn, a payment at the kit's own confirm, and off from VR and from the phone",
    async () => {
      for (const relay of relays) relay.keepsEphemeral = false;
      vrWayOn = true;
      // The kit takes a sign-in address only over https. This copy of BitLogin is served to the browser under a name
      // that is this machine's own (.localhost), so its test switches still hold.
      const SIGNIN = "https://signin.localhost";
      const sdk = readFileSync(process.env.NSWP_SDK_BUNDLE!, "utf8");
      const worldPage = `<!doctype html><meta charset="utf-8"><title>a world, with the kit</title>
<button id="phone">Sign In using Phone</button>
<script type="module">
  import { createWorldSigner } from "/nswp-sdk.js";
  const signer = createWorldSigner({ at: { signer: "${SIGNIN}/signer/", window: "${SIGNIN}/connect/" } });
  window.kit = signer;
  window.words = [];
  signer.onRefusedWords((w) => window.words.push(w));
  document.getElementById("phone").onclick = () => { window.phoned = signer.signInFromPhone(); };
</script>`;
      const served = async (context: any) => {
        await context.route(`${SIGNIN}/**`, async (route: any) => {
          const url = new URL(route.request().url());
          const response = await route.fetch({ url: `${origin}${url.pathname}${url.search}` });
          await route.fulfill({ response });
        });
      };
      const browser = await playwright!.chromium.launch({ args: ["--disable-features=LocalNetworkAccessChecks"] });
      const mint = await startMockMint();
      try {
        // The phone: an account, with a mint and 100 sats, all on BitLogin's own pages.
        // No service worker: under an https name the site would install its own and load the page again mid sign-up.
        const phone = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block" });
        await served(phone);
        const account = await phone.newPage();
        await account.goto(`${SIGNIN}/demo.html`, { waitUntil: "domcontentloaded" });
        const widget = account.locator("bitlogin-auth");
        await widget.locator('[data-action="goto-create"]').click();
        await startPasswordSignUp(widget, `kit-${Date.now().toString(36)}`);
        await completeRecoveryCeremony(widget);
        await widget.locator(".pubkey").waitFor({ timeout: 120_000 });
        const funding = await phone.newPage();
        await funding.goto(`${SIGNIN}/pair/`);
        await funding.evaluate(`(async () => {
          const { createHeadlessSigner } = await import("/vendor/bitlogin/bitlogin-headless.js");
          const { createEcashWallet } = await import("/vendor/bitlogin/bitlogin-ecash.js");
          const list = (v) => (v || "").split(",").filter(Boolean);
          const s = await createHeadlessSigner({ vaultRelays: list(document.documentElement.dataset.vaultRelays), discoveryRelays: list(document.documentElement.dataset.discoveryRelays) });
          await s.restore();
          await s.ecash.setMints(["${mint.url}"]);
          const w = createEcashWallet(s.ecash);
          await w.open();
          window.__w = w;
          window.__f = await w.fund("${mint.url}", 100);
        })()`);
        mint.payAllFunding();
        expect(await funding.evaluate(`window.__w.claim(window.__f)`)).toBe(true);

        // The headset: a family world built on the kit. Its signer is the kit's; the frame it makes is BitLogin's.
        const headset = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block" });
        await served(headset);
        await headset.route(/^https:\/\/[a-z0-9]+\.bitblocks\.network\//u, (route: any) =>
          new URL(route.request().url()).pathname === "/nswp-sdk.js"
            ? route.fulfill({ status: 200, contentType: "text/javascript; charset=utf-8", body: sdk })
            : route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", headers: { "cache-control": "no-store" }, body: worldPage })
        );
        const world = await headset.newPage();
        await world.goto("https://w8.bitblocks.network/");
        await world.waitForFunction(() => (window as any).kit?.state === "locked", null, { timeout: 30_000 });
        const [page] = await Promise.all([headset.waitForEvent("page"), world.locator("#phone").click()]);
        expect(await world.evaluate(() => (window as any).phoned.opened)).toBe(true);
        await page.locator("#code").filter({ hasText: /^[0-9A-Z]{4}-[0-9A-Z]{4}$/u }).waitFor({ timeout: 60_000 });
        expect(await page.locator("#site").textContent()).toBe("https://w8.bitblocks.network");
        const code = ((await page.locator("#code").textContent()) ?? "").trim();
        const pair = await phone.newPage();
        await pair.goto(`${SIGNIN}/pair/#${code}`);
        await pair.locator("#step-holding").waitFor({ state: "visible", timeout: 30_000 });
        await pair.waitForTimeout(1000);
        await pair.locator("#holding-yes").click();
        await pair.locator("#step-number").waitFor({ state: "visible", timeout: 60_000 });
        await page.locator("#number-line").waitFor({ state: "visible", timeout: 30_000 });
        const number = ((await page.locator("#number").textContent()) ?? "").trim();
        await pair.waitForTimeout(1000);
        await pair.locator("#numbers button", { hasText: number }).click();
        await pair.locator("#step-ask").waitFor({ state: "visible", timeout: 30_000 });
        await pair.waitForTimeout(1000);
        await pair.locator("#vr-inside").click();
        await pair.locator("#ask-family").click();
        await pair.locator("#said").filter({ hasText: "Sent." }).waitFor({ timeout: 60_000 });
        await pressBackIntoVr(page, 60_000);
        // The kit's own answer to its press: signed in, and the parts BitLogin said it may draw.
        expect(await world.evaluate(() => (window as any).phoned.done)).toBe(true);
        // (`guest` is null, not false: BitLogin's state says `guest` only where it is one, and the kit reads silence as "doesn't say".)
        expect(await world.evaluate(() => ({ state: (window as any).kit.state, vr: [...(window as any).kit.vr], guest: (window as any).kit.guest, device: (window as any).kit.device }))).toEqual({ state: "unlocked", vr: ["wallet", "files", "buy", "post", "lists"], guest: null, device: false });

        // The wallet, as the kit reads it for its screens.
        const wallet = await world.evaluate(() => (window as any).kit.walletState());
        expect(wallet).toMatchObject({ balance: 100 });
        expect(JSON.stringify(wallet)).toContain(new URL(mint.url).host);
        // A payment: put to the kit as a question in BitLogin's own amounts, and made only at the kit's own confirm.
        const invoice = mint.invoice(21);
        await world.evaluate((i) => { (window as any).paying = (window as any).kit.walletSend(i); }, invoice);
        await world.waitForFunction(() => (window as any).kit.confirming !== null, null, { timeout: 30_000 });
        expect(await world.evaluate(() => (window as any).kit.confirming)).toMatchObject({ what: "pay", sats: 21 });
        // A press at once is not sent, by the kit's own guard; nothing is paid.
        expect(await world.evaluate(() => (window as any).kit.confirm(true))).toBe(false);
        expect(mint.paid).toHaveLength(0);
        await world.waitForTimeout(1100);
        expect(await world.evaluate(() => (window as any).kit.confirm(true))).toBe(true);
        expect(await world.evaluate(() => (window as any).paying)).not.toBeNull();
        expect(mint.paid).toEqual([invoice]);
        expect(await world.evaluate(() => (window as any).kit.walletState())).toMatchObject({ balance: 100 - 22 });
        // Over the person's limit, BitLogin says no in words, and the kit passes them on.
        expect(await world.evaluate((i) => (window as any).kit.walletSend(i), mint.invoice(2000))).toBeNull();
        expect(await world.evaluate(() => (window as any).words.at(-1))).toBe("That is over the 1,000 sats a site may ask for at once. Do this on BitLogin's own page.");

        // The phone's list shows the headset with its way to turn VR way off, and the payment made in VR.
        const sites = await phone.newPage();
        await sites.goto(`${SIGNIN}/sites/`);
        await sites.locator("#vr-payments-list li").filter({ hasText: "22 sats in w8.bitblocks.network" }).waitFor({ timeout: 30_000 });
        const off = sites.locator("#sites li button", { hasText: "Turn off BitLogin inside VR" });
        await off.waitFor({ timeout: 30_000 });
        // Off from VR, by the kit: at once, and the wallet is no longer the world's to draw.
        await world.evaluate(() => (window as any).kit.vrOff());
        expect(await world.evaluate(() => [...(window as any).kit.vr])).toEqual([]);
        expect(await world.evaluate(() => (window as any).kit.walletState())).toBeNull();
        // Loaded again: still signed in, still off.
        await world.reload();
        await world.waitForFunction(() => (window as any).kit?.state === "unlocked", null, { timeout: 30_000 });
        expect(await world.evaluate(() => [...(window as any).kit.vr])).toEqual([]);
        // And from the phone: the press is taken, and written down for every device.
        const before = relays.flatMap((r) => r.storedEventKinds()).filter((k) => k === 30078).length;
        await sites.waitForTimeout(1000);
        await off.first().click();
        await expect.poll(() => relays.flatMap((r) => r.storedEventKinds()).filter((k) => k === 30078).length, { timeout: 30_000 }).toBeGreaterThan(before);
      } finally {
        vrWayOn = false;
        for (const relay of relays) relay.keepsEphemeral = true;
        await mint.close();
        await browser.close();
      }
    },
    300_000
  );

  // The VR way in an application's own room (the owner's "Yes, build it", 2026-11-30): one page, two of BitLogin's
  // signers. BitLogin's application client has the application's set and never VR way; the kit's world signer beside
  // it has VR way and never the set. Opt-in, as the kit case above is: it needs the kit's bundle.
  it.skipIf(!process.env.NSWP_SDK_BUNDLE)(
    "an application's own room with the kit's signer beside its client (opt-in): VR way in one frame, the application's set in the other, never both in one; off and signed out reach both",
    async () => {
      for (const relay of relays) relay.keepsEphemeral = false;
      const SIGNIN = "https://signin.localhost";
      const PORTAL = "https://portal.bitblocks.network";
      const sdk = readFileSync(process.env.NSWP_SDK_BUNDLE!, "utf8");
      const roomPage = `<!doctype html><meta charset="utf-8"><title>an application's own room</title>
<button id="phone">Sign In using Phone</button><button id="here">Sign in here</button>
<script type="module">
  import { createBitLoginClient } from "/vendor/bitlogin/bitlogin-client.js";
  import { createWorldSigner } from "/nswp-sdk.js";
  window.bl = createBitLoginClient({ at: "${SIGNIN}", family: "https://*.bitblocks.network", permissions: { name: "BitPortal", sign: [1, 27300], read: [] } });
  window.blState = null;
  window.bl.onChange((state) => { window.blState = state; });
  window.kit = createWorldSigner({ at: { signer: "${SIGNIN}/signer/", window: "${SIGNIN}/connect/" } });
  document.getElementById("phone").onclick = () => { window.phoned = window.kit.signInFromPhone(); };
  document.getElementById("here").onclick = () => { window.here = window.bl.signIn(); };
  // Each of BitLogin's frames on this page, asked directly: what it says of itself, and of the wallet.
  window.frames2 = async (message) => {
    const out = [];
    for (const frame of document.querySelectorAll("iframe")) {
      out.push(await new Promise((done) => {
        const id = "q" + Math.random().toString(36).slice(2, 8);
        const on = (e) => { if (e.source === frame.contentWindow && e.data && e.data.id === id) { removeEventListener("message", on); done(e.data); } };
        addEventListener("message", on);
        frame.contentWindow.postMessage({ nswp: "nswp-signer", v: 1, id, ...message }, "${SIGNIN}");
        setTimeout(() => done({ t: "no answer" }), 8000);
      }));
    }
    return out;
  };
</script>`;
      const served = async (context: any) => {
        await context.route(`${SIGNIN}/**`, async (route: any) => {
          const url = new URL(route.request().url());
          await route.fulfill({ response: await route.fetch({ url: `${origin}${url.pathname}${url.search}` }) });
        });
      };
      const browser = await playwright!.chromium.launch({ args: ["--disable-features=LocalNetworkAccessChecks"] });
      try {
        // The phone: an account.
        const phone = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block" });
        await served(phone);
        const account = await phone.newPage();
        await account.goto(`${SIGNIN}/demo.html`, { waitUntil: "domcontentloaded" });
        const widget = account.locator("bitlogin-auth");
        await widget.locator('[data-action="goto-create"]').click();
        const loginName = `room-${Date.now().toString(36)}`;
        await widget.locator('form[data-form="create-name"] input[name="loginName"]').fill(loginName);
        await widget.locator('form[data-form="create-name"] button[type="submit"]').click();
        // The password is made just after its screen is drawn (#118): read once it is here, not before.
        await expect.poll(() => widget.locator("#generatedPassword").inputValue(), { timeout: 30_000 }).not.toBe("");
        const password: string = await widget.locator("#generatedPassword").inputValue();
        await widget.locator("#saved-check").check();
        await widget.locator('form[data-form="create-credential"] button[type="submit"]').click();
        await completeRecoveryCeremony(widget);
        await widget.locator(".pubkey").waitFor({ timeout: 120_000 });

        // The headset: the application's own room, with both signers.
        const headset = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block" });
        await served(headset);
        await headset.route(`${PORTAL}/**`, async (route: any) => {
          const path = new URL(route.request().url()).pathname;
          if (path === "/nswp-sdk.js") return route.fulfill({ status: 200, contentType: "text/javascript; charset=utf-8", body: sdk });
          if (path.startsWith("/vendor/")) return route.fulfill({ response: await route.fetch({ url: `${origin}${path}` }) });
          return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", headers: { "cache-control": "no-store" }, body: roomPage });
        });
        const room = await headset.newPage();
        await room.goto(`${PORTAL}/`);
        // Either start is right, once BitLogin's state is in: the kit still locked, or already unlocked as the family's
        // guest. Which comes first is a race (2026-12-09: under load the kit took up the guest before BitLogin's state
        // arrived in 6 of 38 runs, and waiting for "locked" alone then timed out).
        await room.waitForFunction(() => {
          const kit = (window as any).kit;
          return (window as any).blState !== null && (kit?.state === "locked" || (kit?.state === "unlocked" && (kit?.guest ?? kit?.account?.guest) === true));
        }, null, { timeout: 30_000 });
        const guestFirst: string | null = await room.evaluate(() => ((window as any).blState?.guest === true ? (window as any).blState.pubkey ?? null : null));
        const mine: string = await account.evaluate(() => (window as any).bitlogin.activeSession().publicKey);
        const both = (message: Record<string, unknown>) => room.evaluate((m) => (window as any).frames2(m), message) as Promise<Record<string, any>[]>;
        expect(await room.evaluate(() => document.querySelectorAll("iframe").length)).toBe(2);

        // Signed in from the phone, with BitLogin inside VR, for the family. BitLogin's page answers the family site's
        // signer (the kit's), though the application's client is on the page too.
        const [page] = await Promise.all([headset.waitForEvent("page"), room.locator("#phone").click()]);
        await page.locator("#code").filter({ hasText: /^[0-9A-Z]{4}-[0-9A-Z]{4}$/u }).waitFor({ timeout: 60_000 });
        const code = ((await page.locator("#code").textContent()) ?? "").trim();
        const pair = await phone.newPage();
        await pair.goto(`${SIGNIN}/pair/#${code}`);
        await pair.locator("#step-holding").waitFor({ state: "visible", timeout: 30_000 });
        await pair.waitForTimeout(1000);
        await pair.locator("#holding-yes").click();
        await pair.locator("#step-number").waitFor({ state: "visible", timeout: 60_000 });
        await page.locator("#number-line").waitFor({ state: "visible", timeout: 30_000 });
        const number = ((await page.locator("#number").textContent()) ?? "").trim();
        await pair.waitForTimeout(1000);
        await pair.locator("#numbers button", { hasText: number }).click();
        await pair.locator("#step-ask").waitFor({ state: "visible", timeout: 30_000 });
        await pair.waitForTimeout(1000);
        await pair.locator("#vr-inside").click();
        // The set is allowed by this very press, so the phone says both at once first, then the other applications there.
        expect(await pair.locator("#ask-app").isVisible()).toBe(true);
        expect(await pair.locator("#vr-apps").textContent()).toBe(VR_WITH_SET.phone("BitPortal", ["Tessera"]));
        expect(await pair.locator("#ask-site-only").isDisabled()).toBe(true);
        await pair.locator("#ask-family").click();
        await pair.locator("#said").filter({ hasText: "Sent." }).waitFor({ timeout: 60_000 });
        await pressBackIntoVr(page, 60_000);
        expect(await room.evaluate(() => (window as any).phoned.done)).toBe(true);
        expect(await room.evaluate(() => [...(window as any).kit.vr])).toEqual(["wallet", "files", "buy", "post", "lists"]);
        // As the person's own account, not the guest's (kit 0.141.0's fix), whichever start it had.
        expect(await room.evaluate(() => { const kit = (window as any).kit; return kit?.pubkey ?? kit?.account?.pubkey; })).toBe(mine);
        if (guestFirst) expect(guestFirst).not.toBe(mine);

        // Nothing left to allow in the headset (2026-12-22): the application's client is signed in with its set already.
        // One frame has the set and no VR way; the other has VR way and no set. Never both in one.
        await room.waitForFunction(() => (window as any).blState?.signedIn === true, null, { timeout: 30_000 });
        let states = await both({ t: "state" });
        const application = states.filter((state) => state.permissions);
        const familySite = states.filter((state) => state.vr);
        expect(application).toHaveLength(1);
        expect(familySite).toHaveLength(1);
        expect(application[0]!.vr).toBeUndefined();
        expect(familySite[0]!.permissions).toBeUndefined();
        expect(application[0]!.pubkey).toBe(familySite[0]!.pubkey);
        // The wallet is answered by the family site's signer only; the application's says it in words.
        const wallets = await both({ t: "walletState" });
        expect(wallets.map((reply) => reply.t).sort()).toEqual(["refused", "wallet-state"]);
        expect(wallets.find((reply) => reply.t === "refused")!.words).toBe(VR_REFUSED);
        expect(await room.evaluate(() => [...(window as any).kit.vr])).toEqual(["wallet", "files", "buy", "post", "lists"]);
        expect(await room.evaluate(() => (window as any).kit.walletState())).toMatchObject({ balance: 0 });
        // Loaded again: the same, each frame its own.
        await room.reload();
        await room.waitForFunction(() => (window as any).kit?.state === "unlocked" && (window as any).blState?.signedIn === true, null, { timeout: 30_000 });
        states = await both({ t: "state" });
        expect(states.filter((state) => state.permissions && !state.vr)).toHaveLength(1);
        expect(states.filter((state) => state.vr && !state.permissions)).toHaveLength(1);

        // VR way off, from the world: no frame here has it, and the application keeps its set.
        await room.evaluate(() => (window as any).kit.vrOff());
        await room.waitForTimeout(1500);
        states = await both({ t: "state" });
        expect(states.some((state) => state.vr)).toBe(false);
        expect(states.filter((state) => state.permissions)).toHaveLength(1);
        expect((await both({ t: "walletState" })).every((reply) => reply.t === "refused")).toBe(true);

        // Signed out, from the application: the account is gone from both. The kit then does what it does in any
        // world of the family with nobody signed in, and takes the family's guest: another key, no set, no VR way.
        const me = application[0]!.pubkey;
        await room.evaluate(() => (window as any).bl.signOut());
        await room.waitForFunction(() => (window as any).blState?.signedIn === false && ((window as any).kit.state === "locked" || (window as any).kit.guest === true), null, { timeout: 30_000 });
        const out = async () => {
          const now = await both({ t: "state" });
          expect(now.some((state) => state.pubkey === me)).toBe(false);
          expect(now.some((state) => state.permissions || state.vr)).toBe(false);
          expect(now.every((state) => !state.unlocked || state.guest === true)).toBe(true);
        };
        await out();
        await room.reload();
        await room.waitForFunction(() => (window as any).kit?.state !== undefined && (window as any).blState !== null, null, { timeout: 30_000 });
        await room.waitForTimeout(1500);
        await out();
      } finally {
        for (const relay of relays) relay.keepsEphemeral = true;
        await browser.close();
      }
    },
    300_000
  );

  // BitPortal's real room in place of the stand-in page above (asked by the orchestrator, 2026-11-30). Opt-in three
  // times over: it needs BitPortal's built room (sign-in address compiled to https://signin.localhost/), its checks
  // file, and somewhere to write what each step showed. It records every step and fails only at the end, so one
  // run says where each fault lies. Nothing but this machine is reached: every other host is unresolvable.
  //   BITPORTAL_ROOM_DIST=<dir> BITPORTAL_ROOM_CHECKS=<room-checks.mjs> BITPORTAL_ROOM_REPORT=<file.json> npx vitest run … -t "BitPortal's real room"
  it.skipIf(!process.env.BITPORTAL_ROOM_DIST || !process.env.BITPORTAL_ROOM_CHECKS)(
    "BitPortal's real room with both signers (opt-in): paired from the phone by the room's own row, Allow, reload, VR way off, sign out, and Create an account using Phone",
    async () => {
      for (const relay of relays) relay.keepsEphemeral = false;
      const SIGNIN = "https://signin.localhost";
      const PORTAL = "https://portal.bitblocks.network";
      const dist = process.env.BITPORTAL_ROOM_DIST!;
      const checks = await import(/* @vite-ignore */ pathToFileURL(process.env.BITPORTAL_ROOM_CHECKS!).href);
      const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".glb": "model/gltf-binary", ".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg", ".ogg": "audio/ogg", ".wav": "audio/wav", ".mp3": "audio/mpeg", ".wasm": "application/wasm", ".md": "text/markdown; charset=utf-8", ".txt": "text/plain; charset=utf-8" };
      const report: Record<string, unknown> = {};
      const failed: string[] = [];
      // BITPORTAL_ROOM_STEPS="0,6b": only these steps, so the account can be made by a newcomer who never signed in here.
      const only = (process.env.BITPORTAL_ROOM_STEPS ?? "").split(",").filter(Boolean);
      const step = async (name: string, run: () => Promise<unknown>) => {
        if (only.length > 0 && !only.includes(name.split(" ")[0]!)) return;
        try {
          report[name] = { ok: true, ...((await run()) as object) };
        } catch (err) {
          failed.push(name);
          report[name] = { ok: false, error: String((err as Error)?.message ?? err).slice(0, 900) };
        }
      };
      const served = async (context: any) => {
        await context.route(`${SIGNIN}/**`, async (route: any) => {
          const url = new URL(route.request().url());
          await route.fulfill({ response: await route.fetch({ url: `${origin}${url.pathname}${url.search}` }) });
        });
      };
      // Every name but this machine's own resolves to nothing: the room reaches no relay, feed or site of the real world.
      const browser = await playwright!.chromium.launch({ args: ["--disable-features=LocalNetworkAccessChecks", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE *.localhost, EXCLUDE 127.0.0.1", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--autoplay-policy=no-user-gesture-required"], ...(process.env.BITPORTAL_ROOM_CHROME ? { channel: "chrome" } : {}) });
      const mint = await startMockMint();
      try {
        const signUp = async (context: any, name: string): Promise<{ password: string }> => {
          const account = await context.newPage();
          await account.goto(`${SIGNIN}/demo.html`, { waitUntil: "domcontentloaded" });
          const widget = account.locator("bitlogin-auth");
          await widget.locator('[data-action="goto-create"]').click();
          await widget.locator('form[data-form="create-name"] input[name="loginName"]').fill(name);
          await widget.locator('form[data-form="create-name"] button[type="submit"]').click();
          // The password is made just after its screen is drawn (#118): read once it is here, not before.
          await expect.poll(() => widget.locator("#generatedPassword").inputValue(), { timeout: 30_000 }).not.toBe("");
          const password: string = await widget.locator("#generatedPassword").inputValue();
          await widget.locator("#saved-check").check();
          await widget.locator('form[data-form="create-credential"] button[type="submit"]').click();
          await completeRecoveryCeremony(widget);
          await widget.locator(".pubkey").waitFor({ timeout: 120_000 });
          return { password };
        };
        // The phone: an account with a mint and 100 sats.
        const phone = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block" });
        await served(phone);
        const loginName = `room-${Date.now().toString(36)}`;
        const { password } = await signUp(phone, loginName);
        const funding = await phone.newPage();
        await funding.goto(`${SIGNIN}/pair/`);
        await funding.evaluate(`(async () => {
          const { createHeadlessSigner } = await import("/vendor/bitlogin/bitlogin-headless.js");
          const { createEcashWallet } = await import("/vendor/bitlogin/bitlogin-ecash.js");
          const list = (v) => (v || "").split(",").filter(Boolean);
          const s = await createHeadlessSigner({ vaultRelays: list(document.documentElement.dataset.vaultRelays), discoveryRelays: list(document.documentElement.dataset.discoveryRelays) });
          await s.restore();
          await s.ecash.setMints(["${mint.url}"]);
          const w = createEcashWallet(s.ecash);
          await w.open();
          window.__w = w;
          window.__f = await w.fund("${mint.url}", 100);
        })()`);
        mint.payAllFunding();
        expect(await funding.evaluate(`window.__w.claim(window.__f)`)).toBe(true);

        // The headset: BitPortal's own room, as built.
        const headset = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block" });
        await served(headset);
        await headset.route(`${PORTAL}/**`, async (route: any) => {
          let path = decodeURIComponent(new URL(route.request().url()).pathname);
          if (path.endsWith("/")) path += "index.html";
          const file = join(dist, normalize(path).replace(/^(\.\.[/\\])+/u, ""));
          if (!file.startsWith(dist) || !existsSync(file)) return route.fulfill({ status: 404, contentType: "text/plain", body: "not found" });
          return route.fulfill({ status: 200, contentType: TYPES[extname(file)] ?? "application/octet-stream", headers: { "cache-control": "no-store" }, body: await readFile(file) });
        });
        const page = await headset.newPage();
        const errors: string[] = [];
        page.on("pageerror", (e: any) => errors.push(String(e).slice(0, 200)));
        const frames = async (message: Record<string, unknown>) => (await checks.roomFrames(page, SIGNIN, message)).map((f: any) => ({ which: f.which, ...f.answer, nswp: undefined, v: undefined, id: undefined, offers: undefined, until: undefined }));
        /** The pairing, on BitLogin's own page: the code, the number, the choice, the family. */
        const pairFrom = async (headsetPage: any, phoneContext: any, how: "inside" | "out") => {
          await headsetPage.locator("#code").filter({ hasText: /^[0-9A-Z]{4}-[0-9A-Z]{4}$/u }).waitFor({ timeout: 60_000 });
          const code = ((await headsetPage.locator("#code").textContent()) ?? "").trim();
          const pair = await phoneContext.newPage();
          await pair.goto(`${SIGNIN}/pair/#${code}`);
          await pair.locator("#step-holding").waitFor({ state: "visible", timeout: 30_000 });
          await pair.waitForTimeout(1000);
          await pair.locator("#holding-yes").click();
          return { pair, code, how };
        };
        const finishPair = async (pair: any, how: "inside" | "out") => {
          await pair.locator("#step-ask").waitFor({ state: "visible", timeout: 120_000 });
          await pair.waitForTimeout(1000);
          await pair.locator(how === "inside" ? "#vr-inside" : "#vr-out").click();
          const apps = (await pair.locator("#vr-apps").textContent()) ?? "";
          await pair.locator("#ask-family").click();
          await pair.locator("#said").filter({ hasText: "Sent." }).waitFor({ timeout: 60_000 });
          return apps;
        };

        /** The room's last words; where the room has loaded itself again, that is said, and it is waited for. */
        const lastSaid = async (): Promise<string[]> =>
          checks.roomSaid(page).then((all: string[]) => all.slice(-1), async () => {
            await checks.roomReady(page).catch(() => {});
            return ["(the room loaded itself again)"];
          });

        await step("0 the room, loaded", async () => {
          await page.goto(checks.ROOM_URL, { waitUntil: "domcontentloaded" });
          await checks.roomReady(page);
          await page.waitForTimeout(2500);
          return { url: checks.room(page).url(), menu: await checks.roomMenu(page), frames: await frames({ t: "state" }) };
        });

        await step("6a Sign In using Phone, by the room's own row", async () => {
          const inVr = await checks.enterVr(page);
          const menuInVr = await checks.roomMenu(page);
          const [headsetPage] = await Promise.all([headset.waitForEvent("page", { timeout: 30_000 }), checks.pressPhoneRow(page, "identity-phone")]);
          const opened = headsetPage.url();
          const { pair } = await pairFrom(headsetPage, phone, "inside");
          await pair.locator("#step-number").waitFor({ state: "visible", timeout: 60_000 });
          await headsetPage.locator("#number-line").waitFor({ state: "visible", timeout: 30_000 });
          const number = ((await headsetPage.locator("#number").textContent()) ?? "").trim();
          await pair.waitForTimeout(1000);
          await pair.locator("#numbers button", { hasText: number }).click();
          const apps = await finishPair(pair, "inside");
          // Signed in: the page says so in large type, and goes back to the world at the person's press.
          await headsetPage.locator("#back-button").waitFor({ state: "visible", timeout: 60_000 });
          expect(await headsetPage.locator("#title").textContent()).toBe("You're signed in");
          await pressBackIntoVr(headsetPage, 30_000);
          await page.waitForTimeout(4000);
          return { inVr, phoneRowsInVr: menuInVr.phoneRows, opened, phoneNamed: apps, ...(await checks.pairedBy(page, SIGNIN)) };
        });

        await step("1 paired, before the Allow", async () => checks.expectRoom(page, "paired", expect));

        await step("2 Sign in here, and Allow", async () => {
          // (The room draws in software here and leaves little of the machine: BitLogin's own page is given time.)
          const own = await headset.newPage();
          await own.goto(`${SIGNIN}/demo.html`, { waitUntil: "domcontentloaded", timeout: 120_000 });
          const there = own.locator("bitlogin-auth");
          // The pairing sent the whole account too, so this page takes it up by itself, a moment after its first screen.
          // Nothing is typed then: a form filled in meanwhile goes away under the press (2026-12-22).
          const tookUp = await there.locator(".pubkey").waitFor({ timeout: 60_000 }).then(() => true, () => false);
          if (!tookUp) {
            await there.locator('[data-action="goto-login"]').click({ timeout: 120_000 });
            await there.locator('form[data-form="login"] input[name="loginName"]').fill(loginName);
            await there.locator('form[data-form="login"] input[name="password"]').fill(password);
            await there.locator('form[data-form="login"] button[type="submit"]').click();
            await there.locator(".pubkey").waitFor({ timeout: 180_000 });
          }
          await own.close();
          // The room's own sign-in row. BitLogin's question may come in a window or in its panel inside the room. The
          // room says to press again where the panel didn't come up, so it is pressed up to three times.
          let allow: any = null;
          let where = "";
          const tries: unknown[] = [];
          for (let attempt = 1; attempt <= 3; attempt++) {
            const seen: string[] = [];
            const pagesBefore = headset.pages().length;
            const began = Date.now();
            const pressed = await checks.signOutHere(page);
            let found: any = null;
            for (let i = 0; i < 100 && !found; i++) {
              found = headset.pages().length > pagesBefore ? headset.pages().at(-1) : (page.frames().find((f: any) => f.url().startsWith(`${SIGNIN}/connect/`)) ?? null);
              if (!found) await page.waitForTimeout(200);
            }
            if (!found) {
              tries.push({ attempt, pressed, opened: null });
              continue;
            }
            where = found.url();
            let shown = false;
            for (let i = 0; i < 80; i++) {
              const now = await found.evaluate(() => `${[...document.querySelectorAll("section:not([hidden])")].map((x) => x.id).join(",")} | ${(document.getElementById("status")?.textContent ?? "").trim().slice(0, 120)}`).catch(() => "gone");
              if (seen.at(-1) !== now) seen.push(`${Math.round((Date.now() - began) / 100) / 10}s ${now}`.replace(/^[0-9.]+s (gone)$/u, `${Math.round((Date.now() - began) / 100) / 10}s gone`));
              if (now === "gone") break;
              if (now.startsWith("ask-app")) {
                shown = true;
                break;
              }
              // Its own sign-in, where this browser has no BitLogin session for it (a panel inside the room keeps its own).
              if (now.startsWith("signin") && !seen.includes("typed")) {
                const there = found.locator("bitlogin-auth");
                if (await there.locator('[data-action="goto-login"]').isVisible().catch(() => false)) {
                  seen.push("typed");
                  await there.locator('[data-action="goto-login"]').click();
                  await there.locator('form[data-form="login"] input[name="loginName"]').fill(loginName);
                  await there.locator('form[data-form="login"] input[name="password"]').fill(password);
                  await there.locator('form[data-form="login"] button[type="submit"]').click();
                }
              }
              await page.waitForTimeout(400);
            }
            tries.push({ attempt, pressed, opened: where, seen, said: await lastSaid() });
            if (shown) {
              allow = found;
              break;
            }
            await page.waitForTimeout(1500);
          }
          if (!allow) throw new Error(`BitLogin's Allow screen never showed: ${JSON.stringify(tries)}`);
          const line = { site: await allow.locator("#app-site").textContent(), shown: await allow.locator("#app-vr").isVisible(), words: await allow.locator("#app-vr").textContent(), buttons: [await allow.locator("#allow-app").textContent(), (await allow.locator("#allow-app-family").isVisible()) ? await allow.locator("#allow-app-family").textContent() : null] };
          await page.waitForTimeout(1000);
          await allow.locator("#allow-app").click();
          await page.waitForTimeout(5000);
          // The room may load itself again once it has its set.
          await checks.roomReady(page);
          await page.waitForTimeout(2500);
          const states = await frames({ t: "state" });
          const wallets = await frames({ t: "walletState" });
          return { askedIn: where, tries, allowScreen: line, frames: states, walletState: wallets, ...(await checks.expectRoom(page, "allowed", expect)) };
        });

        await step("3 reloaded", async () => {
          await page.reload({ waitUntil: "domcontentloaded" });
          await checks.roomReady(page);
          await page.waitForTimeout(4000);
          return { frames: await frames({ t: "state" }), ...(await checks.expectRoom(page, "reloaded", expect)) };
        });

        await step("4 VR way off, in the room", async () => {
          const pressed = await checks.vrOffHere(page);
          await page.waitForTimeout(3000);
          return { pressed, frames: await frames({ t: "state" }), ...(await checks.expectRoom(page, "vr-off", expect)) };
        });

        await step("5 signed out, from the room", async () => {
          const pressed = await checks.signOutHere(page);
          await page.waitForTimeout(5000);
          // The room may load itself again once nobody is signed in.
          await checks.roomReady(page);
          await page.waitForTimeout(3000);
          return { pressed, frames: await frames({ t: "state" }), ...(await checks.expectRoom(page, "signed-out", expect)) };
        });

        await step("6b Create an account using Phone, from the room's guest", async () => {
          await checks.roomReady(page);
          const before = await frames({ t: "state" });
          const inVr = await checks.enterVr(page);
          const menuInVr = await checks.roomMenu(page);
          const waiting = headset.waitForEvent("page", { timeout: 30_000 }).catch(() => null);
          const pressed = await checks.pressPhoneRow(page, "identity-phone-create");
          const headsetPage = await waiting;
          if (!headsetPage) throw new Error(`"Create an account using Phone" opened nothing (pressed: ${pressed}, in VR: ${inVr}); phone rows ${JSON.stringify(menuInVr.phoneRows)}; You ${JSON.stringify(menuInVr.you)}; card ${JSON.stringify(menuInVr.card)}; frames ${JSON.stringify(before.map((f: any) => ({ which: f.which, unlocked: f.unlocked, guest: f.guest ?? false, set: !!f.permissions })))}; said ${JSON.stringify((await checks.roomSaid(page)).slice(-2))}`);
          const opened = headsetPage.url();
          // Another phone, with nobody signed in: the account is made on it.
          const other = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block" });
          await served(other);
          const { pair } = await pairFrom(headsetPage, other, "inside");
          await pair.locator("#step-type").waitFor({ state: "visible", timeout: 60_000 });
          await headsetPage.locator("#number-line").waitFor({ state: "visible", timeout: 30_000 });
          const number = ((await headsetPage.locator("#number").textContent()) ?? "").trim();
          await pair.waitForTimeout(1000);
          await pair.locator("#typed").fill(number);
          await pair.locator('#step-type button[type="submit"]').click();
          await pair.locator("#step-create").waitFor({ state: "visible", timeout: 60_000 });
          await pair.waitForTimeout(1000);
          await pair.locator("#create-yes").click();
          const widget = pair.locator("bitlogin-auth");
          await startPasswordSignUp(widget, `made-${Date.now().toString(36)}`);
          await completeRecoveryCeremony(widget);
          await finishPair(pair, "inside");
          // Signed in: the page says so in large type, and goes back to the world at the person's press.
          await headsetPage.locator("#back-button").waitFor({ state: "visible", timeout: 60_000 });
          expect(await headsetPage.locator("#title").textContent()).toBe("You're signed in");
          await pressBackIntoVr(headsetPage, 30_000);
          await page.waitForTimeout(5000);
          await checks.roomReady(page);
          return { guestBefore: before, inVr, phoneRowsInVr: menuInVr.phoneRows, opened, ...(await checks.pairedBy(page, SIGNIN)) };
        });

        report.pageErrors = errors.slice(0, 12);
      } finally {
        if (process.env.BITPORTAL_ROOM_REPORT) writeFileSync(process.env.BITPORTAL_ROOM_REPORT, JSON.stringify(report, null, 1));
        for (const relay of relays) relay.keepsEphemeral = true;
        await mint.close();
        await browser.close();
      }
      expect(failed, `steps that failed: ${failed.join("; ")}`).toEqual([]);
    },
    900_000
  );

  it(
    "client.signInFromPhone() says whether the window opened, and settles once it closes (for the kit's outOfVr)",
    async () => {
      const appPage = `<!doctype html><meta charset="utf-8"><title>an application</title>
<button id="go">Sign In using Phone</button>
<script type="module">
  import { createBitLoginClient } from "/vendor/bitlogin/bitlogin-client.js";
  window.bl = createBitLoginClient({ at: "${origin}", permissions: { name: "Phone test", sign: [1] } });
  document.getElementById("go").onclick = () => {
    const r = window.bl.signInFromPhone();
    window.opened = r.opened;
    r.done.then((v) => { window.done = v; });
  };
</script>`;
      const browser = await playwright!.chromium.launch({ args: ["--disable-features=LocalNetworkAccessChecks"] });
      try {
        const context = await browser.newContext();
        await context.route(/^https:\/\/phone-app\.bitblocks\.network\//u, async (route) => {
          const url = new URL(route.request().url());
          if (url.pathname.startsWith("/vendor/")) {
            const file = join(DIST, normalize(url.pathname).replace(/^(\.\.[/\\])+/u, ""));
            return route.fulfill({ status: 200, contentType: "text/javascript; charset=utf-8", body: await readFile(file) });
          }
          return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", headers: { "cache-control": "no-store" }, body: appPage });
        });
        const app = await context.newPage();
        await app.goto("https://phone-app.bitblocks.network/");
        await app.waitForFunction(() => !!(window as any).bl, null, { timeout: 30_000 });
        // From the press: the window opens at BitLogin's /headset/, and `opened` says so at once.
        const [popup] = await Promise.all([context.waitForEvent("page"), app.locator("#go").click()]);
        expect(await app.evaluate(() => (window as any).opened)).toBe(true);
        await popup.waitForLoadState("domcontentloaded");
        expect(new URL(popup.url()).origin).toBe(origin);
        expect(new URL(popup.url()).pathname).toBe("/headset/");
        // Closed with nobody signed in: done is false.
        expect(await app.evaluate(() => (window as any).done)).toBeUndefined();
        await popup.close();
        await app.waitForFunction(() => (window as any).done !== undefined, null, { timeout: 30_000 });
        expect(await app.evaluate(() => (window as any).done)).toBe(false);
        // Where the browser refuses the window: opened is false, and done is false at once, so the kit offers its own press.
        const refused = await app.evaluate(async () => {
          window.open = () => null;
          const r = (window as any).bl.signInFromPhone();
          return { opened: r.opened, done: await r.done };
        });
        expect(refused).toEqual({ opened: false, done: false });
      } finally {
        await browser.close();
      }
    },
    120_000
  );
});
