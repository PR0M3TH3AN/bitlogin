/**
 * Sign-up with the recovery phrase saved as a text file (docs/spec.md §3.1, the owner, 2026-12-23), as a person does it:
 * - the file holds the words on the screen, in order, with the account's login name and npub;
 * - nothing goes on without the press that says they can be read, and a double press on "Download" isn't that press;
 * - writing them down and typing three still finishes, also after a download;
 * - an imported key is still shown and confirmed after the file; a passkey's file names the passkey;
 * - the file's numbered lines, copied and pasted into "Forgot password?", bring the same account back;
 * - in a headset's browser, writing down is offered first;
 * - the words end up in no storage and no address of the page.
 * In each of Playwright's engines that is installed, for the password way: Safari's engine reads a file later.
 * Stand-in relays and throwaway accounts. Pictures where BITLOGIN_SHOTS names a folder.
 */
import { createServer, type Server } from "node:http";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Browser, BrowserContextOptions, Page } from "playwright";
import { MockRelay } from "../../../core/src/test-support/mockRelay.js";
import { generatePrivateKey, getPublicKeyHex } from "../../../core/src/crypto/secp256k1.js";
import { encodeNpub, encodeNsec } from "../../../core/src/nostr/nip19.js";
import { liveHeaders } from "./liveHeaders.js";
import { buildRecoveryPhraseText } from "../recoveryFile.js";

const SHOTS = process.env.BITLOGIN_SHOTS ?? "";
const DIST = process.env.BITLOGIN_PANEL_DIST ?? fileURLToPath(new URL("../../../demo/dist/", import.meta.url));
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml" };
const ENGINES = ["chromium", "firefox", "webkit"] as const;

let playwright: typeof import("playwright") | null = null;
try {
  playwright = await import("playwright");
  if (!existsSync(playwright.chromium.executablePath())) playwright = null;
} catch {
  playwright = null;
}
const installed = (name: (typeof ENGINES)[number]) => !!playwright && existsSync(playwright[name].executablePath());

describe.skipIf(!playwright)("the recovery phrase as a text file, at sign-up", () => {
  let relays: MockRelay[] = [];
  let server: Server;
  let at = "";
  const browsers: Browser[] = [];

  beforeAll(async () => {
    relays = await Promise.all([MockRelay.start(), MockRelay.start(), MockRelay.start()]);
    const list = relays.map((r) => r.url).join(",");
    server = createServer(async (req, res) => {
      const url = new URL(req.url ?? "/", "http://localhost");
      const file = join(DIST, normalize(url.pathname).replace(/^(\.\.[/\\])+/u, ""));
      if (url.pathname.endsWith("/") || !existsSync(file)) return void res.writeHead(404).end();
      let body: Buffer | string = await readFile(file);
      if (url.pathname === "/demo.html") body = body.toString("utf8").replace('<bitlogin-auth id="bitlogin-widget">', `<bitlogin-auth id="bitlogin-widget" vault-relays="${list}" discovery-relays="${list}">`);
      res.writeHead(200, { ...liveHeaders(url.pathname), "content-type": MIME[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" }).end(body);
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    at = `http://localhost:${(server.address() as { port: number }).port}`;
  }, 60_000);

  afterAll(async () => {
    for (const browser of browsers) await browser.close();
    server?.close();
    await Promise.all(relays.map((r) => r.close()));
  });

  const open = async (engine: (typeof ENGINES)[number] = "chromium", options: BrowserContextOptions = {}) => {
    const browser = await playwright![engine].launch();
    browsers.push(browser);
    const context = await browser.newContext({ serviceWorkers: "block", acceptDownloads: true, ...options });
    const page = await context.newPage();
    await page.goto(`${at}/demo.html`, { waitUntil: "domcontentloaded" });
    return page;
  };
  const w = (page: Page) => page.locator("bitlogin-auth");
  const act = (page: Page, action: string) => w(page).locator(`[data-action="${action}"]`);
  /** From the name to the screen with the words. */
  const nameAndPassword = async (page: Page, name: string) => {
    await w(page).locator('form[data-form="create-name"] input[name="loginName"]').fill(name);
    await w(page).locator('form[data-form="create-name"] button[type="submit"]').click();
    await w(page).locator("#saved-check").check();
    await w(page).locator('form[data-form="create-credential"] button[type="submit"]').click();
  };
  const wordsShown = async (page: Page) => {
    await w(page).locator(".phrase-word").first().waitFor({ timeout: 120_000 });
    return (await w(page).locator(".phrase-word").allTextContents()).map((c) => c.replace(/^\s*\d+\.\s*/u, "").trim());
  };
  const save = async (page: Page, press: () => Promise<unknown> = () => act(page, "download-phrase").click()) => {
    const [download] = await Promise.all([page.waitForEvent("download", { timeout: 30_000 }), press()]);
    expect(download.suggestedFilename()).toBe("bitlogin-recovery-phrase.txt");
    return readFile((await download.path())!, "utf8");
  };
  const wordsIn = (text: string) => [...text.matchAll(/^\s*\d+\. ([a-z]+)\r$/gmu)].map((m) => m[1]);
  const typeThree = async (page: Page, words: string[]) => {
    const inputs = w(page).locator('form[data-form="verify-phrase"] input');
    expect(await inputs.count()).toBe(3);
    for (let i = 0; i < 3; i++) await inputs.nth(i).fill(words[Number((await inputs.nth(i).getAttribute("name"))!.replace("confirm-", ""))]!);
    await w(page).locator('form[data-form="verify-phrase"] button[type="submit"]').click();
  };
  const signedIn = async (page: Page) => (await w(page).locator(".pubkey").waitFor({ timeout: 60_000 }), (await w(page).locator(".pubkey").textContent())!.trim());
  const nobodyYet = async (page: Page) => expect(await page.evaluate(() => (window as any).bitlogin?.activeSession() ?? null)).toBeNull();
  /** Long enough after the file that a press counts as the person's own. */
  const readIt = async (page: Page) => {
    await page.waitForTimeout(1200);
    await act(page, "phrase-file-read").click();
  };
  const shoot = async (page: Page, name: string) => {
    if (SHOTS) await page.screenshot({ path: join(SHOTS, `recovery-file-${name}.png`), fullPage: true });
  };

  for (const engine of ENGINES) {
    it.skipIf(!installed(engine))(`${engine}: the file holds the words shown, and one press then finishes`, async () => {
      const page = await open(engine);
      const name = `file-${engine}`;
      await act(page, "goto-create").click();
      await nameAndPassword(page, name);
      const words = await wordsShown(page);
      expect(words).toHaveLength(12);
      const text = await save(page);
      expect(wordsIn(text)).toEqual(words);
      expect(text).toContain(`Login name:  ${name}`);
      await nobodyYet(page);
      // Saved again, a moment later: the same words, and still no further by itself.
      expect(wordsIn(await save(page))).toEqual(words);
      await nobodyYet(page);
      await readIt(page);
      expect(text).toContain(await signedIn(page));
      // The words are in no address and nothing the page keeps as text.
      const kept = await page.evaluate(() => location.href + JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
      expect(kept).not.toContain(words.join(" "));
      expect(await w(page).locator(".phrase-word").count()).toBe(0);
    }, 240_000);
  }

  it("a double press on Download goes no further, and writing down still asks for three words", async () => {
    const page = await open();
    await act(page, "goto-create").click();
    await nameAndPassword(page, "file-double");
    const words = await wordsShown(page);
    const box = (await act(page, "download-phrase").boundingBox())!;
    await save(page, () => page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2));
    // And a press at once on the button that came.
    await act(page, "phrase-file-read").click();
    expect(await w(page).locator(".phrase-word").count()).toBe(12);
    await nobodyYet(page);
    await act(page, "goto-verify-phrase").click();
    await nobodyYet(page);
    await typeThree(page, words);
    await signedIn(page);
  }, 240_000);

  it("an imported key is still shown and confirmed after the file, which says the words don't hold it", async () => {
    const page = await open();
    const key = generatePrivateKey();
    await act(page, "toggle-more").click();
    await act(page, "goto-import").click();
    await w(page).locator("#importKey").fill(encodeNsec(key));
    await w(page).locator('form[data-form="import-key"] button[type="submit"]').click();
    await w(page).locator("#import-ack-check").check();
    await act(page, "import-continue").click();
    await nameAndPassword(page, "file-imported");
    const words = await wordsShown(page);
    const text = await save(page);
    expect(wordsIn(text)).toEqual(words);
    expect(text).toContain(encodeNpub(getPublicKeyHex(key)));
    expect(text).toContain("these words don't contain");
    expect(text).not.toContain("nsec1");
    await readIt(page);
    await w(page).locator('form[data-form="save-key"]').waitFor({ timeout: 30_000 });
    await nobodyYet(page);
    await w(page).locator("#key-saved-check").check();
    await w(page).locator('form[data-form="save-key"] button[type="submit"]').click();
    expect(await signedIn(page)).toBe(encodeNpub(getPublicKeyHex(key)));
  }, 240_000);

  /** The page as this browser opens it again: loaded afresh, or in a new tab after the last one was closed. */
  const reopened = async (page: Page, how: "reload" | "new tab") => {
    if (how === "reload") return void (await page.reload({ waitUntil: "domcontentloaded" })), page;
    const context = page.context();
    await page.close();
    const next = await context.newPage();
    await next.goto(`${at}/demo.html`, { waitUntil: "domcontentloaded" });
    return next;
  };
  const first = (page: Page) => w(page).locator("[data-words-first]");

  for (const how of ["reload", "new tab"] as const) {
    it(`closed before the words were saved, the step is there again (${how}), and only once more`, async () => {
      let page = await open();
      const name = how === "reload" ? "words-reload" : "words-tab";
      await act(page, "goto-create").click();
      await nameAndPassword(page, name);
      const words = await wordsShown(page);
      expect(await first(page).count()).toBe(0);
      page = await reopened(page, how);
      expect(await wordsShown(page)).toEqual(words);
      expect((await first(page).textContent())!.trim()).toBe("Save your 12 words first. If you lose your password, they're the only way back in.");
      await nobodyYet(page);
      expect(await page.evaluate(() => (window as any).bitlogin.readCachedSession())).toBeNull();
      await shoot(page, `again-${how.replace(" ", "-")}`);
      // Asked to sign out, it says what that would lose, and stays.
      await page.evaluate(() => (document.querySelector("bitlogin-auth") as any).logout());
      expect(await w(page).locator("[data-leave-said]").textContent()).toContain("Your 12 words aren't saved yet, and signing out would take them off this browser for good.");
      expect(await wordsShown(page)).toEqual(words);
      await shoot(page, `again-signout-${how.replace(" ", "-")}`);
      const text = await save(page);
      expect(wordsIn(text)).toEqual(words);
      expect(text).toContain(`Login name:  ${name}`);
      await readIt(page);
      const npub = await signedIn(page);
      page = await reopened(page, how);
      expect(await signedIn(page)).toBe(npub);
      expect(await w(page).locator(".phrase-word").count()).toBe(0);
      expect(await page.evaluate(() => (window as any).bitlogin.readCachedSession())).toMatchObject({ npub });
    }, 240_000);
  }

  it("somebody who has to go can sign out of the step: said once, done at the next press, and the words are gone", async () => {
    let page = await open();
    await act(page, "goto-create").click();
    await nameAndPassword(page, "words-leave");
    await wordsShown(page);
    const out = act(page, "logout");
    // A double press is one press: it says what signing out loses, and the words stay.
    await out.dblclick();
    expect(await w(page).locator("[data-leave-said]").textContent()).toContain("If you don't want this account, press sign out again.");
    expect(await wordsShown(page)).toHaveLength(12);
    await shoot(page, "leave");
    // Another way taken meanwhile, it is asked anew.
    await act(page, "goto-verify-phrase").click();
    await act(page, "goto-confirm-phrase").click();
    await page.waitForTimeout(1200);
    await out.click();
    expect(await wordsShown(page)).toHaveLength(12);
    await page.waitForTimeout(1200);
    await out.click();
    await act(page, "goto-create").waitFor({ timeout: 30_000 });
    await nobodyYet(page);
    page = await reopened(page, "reload");
    await act(page, "goto-create").waitFor({ timeout: 30_000 });
    expect(await w(page).locator(".phrase-word").count()).toBe(0);
  }, 240_000);

  it("typing three of them after the page was closed finishes too", async () => {
    let page = await open();
    await act(page, "goto-create").click();
    await nameAndPassword(page, "words-typed");
    const words = await wordsShown(page);
    page = await reopened(page, "reload");
    await wordsShown(page);
    await act(page, "goto-verify-phrase").click();
    await typeThree(page, words);
    await signedIn(page);
  }, 240_000);

  it("a passkey's file names the passkey", async () => {
    const page = await open();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("WebAuthn.enable");
    await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", ctap2Version: "ctap2_1", transport: "internal", hasResidentKey: true, hasUserVerification: true, hasPrf: true, isUserVerified: true, automaticPresenceSimulation: true } });
    await act(page, "toggle-more").click();
    await act(page, "goto-passkey").click();
    await act(page, "passkey-register").click();
    await act(page, "passkey-new").click({ timeout: 60_000 });
    const words = await wordsShown(page);
    const text = await save(page);
    expect(wordsIn(text)).toEqual(words);
    expect(text).toContain("You sign in with:  a passkey");
    expect(text).not.toContain("Login name:");
    // Its page closed here, a passkey's words are there again too, and its file still names the passkey.
    await page.reload({ waitUntil: "domcontentloaded" });
    expect(await wordsShown(page)).toEqual(words);
    expect(await first(page).textContent()).toContain("If you lose your passkey, they're the only way back in.");
    expect(await save(page)).toContain("You sign in with:  a passkey");
    await readIt(page);
    await signedIn(page);
  }, 240_000);

  it("the file's lines, copied and pasted, bring the same account back, by the presses the file names", async () => {
    const page = await open();
    await act(page, "goto-create").click();
    await nameAndPassword(page, "file-back");
    await wordsShown(page);
    const all = (await save(page)).split("\r\n");
    const from = all.findIndex((line) => line.startsWith(" 1. "));
    await readIt(page);
    const npub = await signedIn(page);

    // Another browser, that has never seen the account.
    const later = await open();
    await w(later).locator("button", { hasText: /^\s*Sign in\s*$/u }).click();
    await w(later).locator("button", { hasText: "Forgot password?" }).click();
    await later.evaluate((lines) => {
      const notes = document.body.appendChild(document.createElement("textarea"));
      notes.id = "the-file";
      notes.value = lines;
    }, all.slice(from, from + 12).join("\r\n"));
    await later.locator("#the-file").focus();
    await later.keyboard.press("ControlOrMeta+a");
    await later.keyboard.press("ControlOrMeta+c");
    const field = w(later).locator('form[data-form="recover-phrase"] input[name="phrase"]');
    await field.focus();
    await later.keyboard.press("ControlOrMeta+v");
    // As the field gets it: numbered, on one line.
    expect(await field.inputValue()).toMatch(/1\. [a-z]+.*12\. [a-z]+$/u);
    await w(later).locator('form[data-form="recover-phrase"] button[type="submit"]').click();
    await w(later).locator("#newLoginName").fill("file-back-again", { timeout: 120_000 });
    await w(later).locator('form[data-form="recover-new-credentials"] button[type="submit"]:enabled').click({ timeout: 60_000 });
    expect(await signedIn(later)).toBe(npub);
  }, 300_000);

  it("the file itself, chosen under \"Restore from an export file\", fills in its words, and brings the same account back", async () => {
    const page = await open();
    await act(page, "goto-create").click();
    await nameAndPassword(page, "file-chosen");
    await wordsShown(page);
    const text = await save(page);
    const phrase = wordsIn(text).join(" ");
    expect(phrase.split(" ")).toHaveLength(12);
    await readIt(page);
    const npub = await signedIn(page);

    const later = await open();
    await act(later, "toggle-more").click();
    await act(later, "goto-restore-file").click();
    await w(later).locator("#restoreFile").setInputFiles({ name: "bitlogin-recovery-phrase.txt", mimeType: "text/plain", buffer: Buffer.from(text) });
    const field = w(later).locator('form[data-form="recover-phrase"] input[name="phrase"]');
    await expect.poll(() => field.inputValue()).toBe(phrase);
    expect(await w(later).locator("[data-phrase-read]").isVisible()).toBe(true);
    // In the field, as typed words are, and not in the page's own markup, its address or its storage.
    expect(await later.evaluate((words) => [document.querySelector("bitlogin-auth")!.shadowRoot!.innerHTML, location.href, JSON.stringify({ ...localStorage }), JSON.stringify({ ...sessionStorage })].some((place) => place.includes(words)), phrase)).toBe(false);
    // An export file chosen beside them, even a wrong one, leaves them there.
    await w(later).locator("#offlineExportFile").setInputFiles({ name: "other.json", mimeType: "application/json", buffer: Buffer.from("{}") });
    await w(later).getByText("Couldn't read that file").waitFor();
    expect(await field.inputValue()).toBe(phrase);
    await w(later).locator('form[data-form="recover-phrase"] button[type="submit"]').click();
    await w(later).locator("#newLoginName").fill("file-chosen-again", { timeout: 120_000 });
    await w(later).locator('form[data-form="recover-new-credentials"] button[type="submit"]:enabled').click({ timeout: 60_000 });
    expect(await signedIn(later)).toBe(npub);
  }, 300_000);

  it("under \"Forgot password?\", the saved file is read into the field by its own button, and another file says where it goes", async () => {
    const page = await open();
    await act(page, "goto-create").click();
    await nameAndPassword(page, "file-forgot");
    await wordsShown(page);
    const text = await save(page);
    const phrase = wordsIn(text).join(" ");
    await readIt(page);
    const npub = await signedIn(page);

    const later = await open();
    await w(later).locator("button", { hasText: /^\s*Sign in\s*$/u }).click();
    await w(later).locator("button", { hasText: "Forgot password?" }).click();
    const field = w(later).locator('form[data-form="recover-phrase"] input[name="phrase"]');
    const line = w(later).locator("[data-phrase-read]");
    const choose = async (name: string, content: string) => {
      const [picker] = await Promise.all([later.waitForEvent("filechooser", { timeout: 30_000 }), act(later, "words-file").click()]);
      await picker.setFiles({ name, mimeType: "text/plain", buffer: Buffer.from(content) });
    };
    // Field, its button, Continue, and the optional export file last.
    const tops: number[] = [];
    for (const what of ['input[name="phrase"]', '[data-action="words-file"]', 'button[type="submit"]', "#offlineExportFile"]) tops.push((await w(later).locator(`form[data-form="recover-phrase"] ${what}`).boundingBox())!.y);
    expect(tops).toEqual([...tops].sort((a, b) => a - b));

    // Another file changes nothing of what is typed.
    await field.fill("typed by hand");
    await choose("notes.txt", "just some notes");
    await expect.poll(() => line.textContent()).toContain("bitlogin-recovery-phrase.txt");
    expect(await field.inputValue()).toBe("typed by hand");
    await choose("bitlogin-recovery-phrase.txt", text);
    await expect.poll(() => field.inputValue()).toBe(phrase);
    expect(await line.textContent()).toBe("Your 12 words were read from the file. Press Continue.");
    // Nothing is sent on before the person's own press.
    expect(await w(later).locator("#newLoginName").count()).toBe(0);
    await field.press("Enter");
    await w(later).locator("#newLoginName").fill("file-forgot-again", { timeout: 120_000 });
    await w(later).locator('form[data-form="recover-new-credentials"] button[type="submit"]:enabled').click({ timeout: 60_000 });
    expect(await signedIn(later)).toBe(npub);
  }, 300_000);

  it.skipIf(!SHOTS)("pictures of the page for the words, with words made up for them", async () => {
    // The list's own words, in an order nobody was given: no account has them.
    const phrase = "abandon ability able about above absent absorb abstract absurd abuse access accident";
    const text = buildRecoveryPhraseText({ phrase, npub: "npub1example", loginName: "ada", imported: false, savedOn: new Date(2026, 11, 23) });
    for (const [size, viewport] of [["phone", { width: 375, height: 650 }], ["computer", { width: 1280, height: 800 }]] as const) {
      const page = await open("chromium", { viewport });
      await w(page).locator("button", { hasText: /^\s*Sign in\s*$/u }).click();
      await w(page).locator("button", { hasText: "Forgot password?" }).click();
      const line = w(page).locator("[data-phrase-read]");
      for (const [step, content, says] of [["empty", "", ""], ["other", "just some notes", "bitlogin-recovery-phrase.txt"], ["read", text, "Press Continue"]] as const) {
        if (content) {
          await w(page).locator('input[name="wordsFile"]').setInputFiles({ name: "file.txt", mimeType: "text/plain", buffer: Buffer.from(content) });
          await expect.poll(() => line.textContent()).toContain(says);
        }
        for (const colorScheme of ["light", "dark"] as const) {
          await page.emulateMedia({ colorScheme });
          await shoot(page, `recover-${step}-${size}-${colorScheme}`);
        }
      }
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(wide, `${size}: nothing past the edge`).toBeLessThanOrEqual(0);
    }
  }, 240_000);

  it("in a headset's browser, writing down comes first, and it says where a file would stay", async () => {
    const page = await open("chromium", { userAgent: "Mozilla/5.0 (X11; Linux x86_64; Quest 3) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/41.0 Chrome/140.0.0.0 VR Safari/537.36" });
    await act(page, "goto-create").click();
    await nameAndPassword(page, "file-headset");
    await wordsShown(page);
    expect(await act(page, "goto-verify-phrase").getAttribute("class")).toBe("primary");
    expect(await act(page, "download-phrase").getAttribute("class")).toBe("secondary");
    expect((await act(page, "goto-verify-phrase").boundingBox())!.y).toBeLessThan((await act(page, "download-phrase").boundingBox())!.y);
    expect(await w(page).getByText("stays in this headset").isVisible()).toBe(true);
    await shoot(page, "headset");
  }, 240_000);

  it("keeps each word on one line, the longest ones too, on phones, on a computer and in larger text", async () => {
    const page = await open("chromium", { viewport: { width: 1280, height: 800 } });
    await act(page, "goto-create").click();
    await nameAndPassword(page, "file-lines");
    await wordsShown(page);
    // The list's longest words have eight letters: every box is given one, so it doesn't hang on the draw.
    const columns: number[] = [];
    for (const [width, letters] of [[1280, ""], [375, ""], [320, ""], [320, "20px"]] as const) {
      await page.setViewportSize({ width, height: 800 });
      await w(page).locator(".phrase-grid").evaluate((grid: HTMLElement, size: string) => void (grid.style.fontSize = size), letters);
      const boxes = await w(page)
        .locator(".phrase-word")
        .evaluateAll((all: Element[]) =>
          all.map((box) => {
            box.lastChild!.textContent = "midnight";
            const own = box.getBoundingClientRect();
            // The two texts alone, the number and the word: the box around the number is taller than its line.
            const texts = [box.querySelector("span")!.firstChild!, box.lastChild!].flatMap((text) => {
              const range = document.createRange();
              range.selectNodeContents(text);
              return [...range.getClientRects()];
            });
            return { left: Math.round(own.left), texts: texts.length, lines: new Set(texts.map((r) => Math.round(r.top))).size, over: texts.some((r) => r.right > own.right) };
          })
        );
      expect(boxes).toHaveLength(12);
      for (const box of boxes) expect(box).toMatchObject({ texts: 2, lines: 1, over: false });
      columns.push(new Set(boxes.map((box) => box.left)).size);
    }
    expect(columns).toEqual([3, 2, 2, 1]);
  }, 240_000);

  it.skipIf(!SHOTS)("pictures of both screens, on a phone and on a computer, light and dark", async () => {
    for (const [size, viewport] of [["phone", { width: 375, height: 650 }], ["computer", { width: 1280, height: 800 }]] as const) {
      const page = await open("chromium", { viewport });
      await act(page, "goto-create").click();
      await nameAndPassword(page, `file-${size}`);
      await wordsShown(page);
      for (const step of ["words", "saved"]) {
        if (step === "saved") await save(page);
        for (const colorScheme of ["light", "dark"] as const) {
          await page.emulateMedia({ colorScheme });
          await shoot(page, `${step}-${size}-${colorScheme}`);
        }
      }
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(wide, `${size}: nothing past the edge`).toBeLessThanOrEqual(0);
    }
  }, 300_000);
});
