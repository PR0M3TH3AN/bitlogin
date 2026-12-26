/**
 * A comment straight to the person's own agents (docs/agents-comment.md), as a person does it: BitLogin's built pages
 * with the live site's headers, a pretend Forge at its own address, a pretend computer that answers as its helper does.
 * A throwaway account, stand-in relays, and nothing leaves this machine.
 *
 * With BITLOGIN_SHOTS set, pictures of what asks: BitLogin's window, the phone's Allow, and Sites you allowed.
 */
import { createServer, type Server } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import type { Browser, BrowserContext, Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { registerAccount } from "../../../core/src/account/create.js";
import { NostrSigner } from "../../../core/src/account/signer.js";
import { generatePrivateKey } from "../../../core/src/crypto/index.js";
import { computeEventId, type NostrEvent } from "../../../core/src/nostr/event.js";
import { RelayConnection } from "../../../core/src/nostr/relay.js";
import { MockRelay } from "../../../core/src/test-support/mockRelay.js";
import { AGENTS_KIND, AGENTS_WORDS, COMPUTERS_D, COMPUTERS_KIND, sealCommand } from "../embedded/agents.js";
import { siteYesRecord } from "../worker/siteYes.js";
import { liveHeaders } from "./liveHeaders.js";

const DIST = fileURLToPath(new URL("../../../demo/dist/", import.meta.url));
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".wasm": "application/wasm", ".woff2": "font/woff2" };
const SHOTS = process.env.BITLOGIN_SHOTS ?? "";
const FORGE = "https://forge.bitblocks.network";
const FAMILY = "https://*.bitblocks.network";
const SESSION = "11111111-2222-4333-8444-555555555555";
const example = (JSON.parse(readFileSync(new URL("../embedded/spatial-comments.vectors.json", import.meta.url), "utf8")) as { reading: { comment: Record<string, unknown> }[] }).reading[0]!.comment;
const commentWith = (id: string) => ({ ...example, id, site: FORGE });
const now = () => Math.floor(Date.now() / 1000);

let playwright: typeof import("playwright") | null = null;
try {
  playwright = await import("playwright");
  if (!existsSync(playwright.chromium.executablePath())) playwright = null;
} catch {
  playwright = null;
}

/** A world as the kit makes one: its signer's frame, its own window for a question, and what it heard. */
const worldPage = (signIn: string) => `<!doctype html><meta charset="utf-8"><title>The Forge, pretend</title>
<iframe id="signer" src="${signIn}/signer/" style="width:1px;height:1px;border:0"></iframe>
<button id="in">Sign in</button><button id="phone">Sign In using Phone</button><button id="allow">Allow comments</button><button id="start">Start a new chat</button>
<script type="module">
  const SIGNIN = "${signIn}", frame = document.getElementById("signer");
  window.heard = [];
  window.windows = 0;
  let allowing = "";
  const open = (path, name) => { window.windows++; window.open(SIGNIN + path, name, "popup,width=460,height=660"); };
  addEventListener("message", (e) => {
    if (e.source !== frame.contentWindow || e.origin !== SIGNIN) return;
    window.heard.push(e.data);
    if (allowing && e.data.id === allowing && e.data.t === "asking") open("/connect/", "nswp-connect");
  });
  const post = (m) => frame.contentWindow.postMessage({ nswp: "nswp-signer", v: 1, ...m }, SIGNIN);
  let n = 0;
  // The first answer to a question. From a press, "asking" is only its beginning: BitLogin's window opens for it.
  window.ask = (m, pressed = false) => new Promise((done) => {
    const id = "q" + ++n;
    const on = (e) => {
      if (e.source !== frame.contentWindow || e.origin !== SIGNIN || !e.data || e.data.id !== id || (pressed && e.data.t === "asking")) return;
      removeEventListener("message", on);
      done(e.data);
    };
    addEventListener("message", on);
    if (pressed) allowing = id;
    post({ ...m, id });
  });
  document.getElementById("in").onclick = () => open("/connect/", "nswp-connect");
  document.getElementById("phone").onclick = () => open("/headset/", "bitlogin-headset");
  document.getElementById("allow").onclick = () => { window.allowed = window.ask({ t: "agentsAllow" }, true); };
  document.getElementById("start").onclick = () => { window.allowed = window.ask({ t: "agentsAllow", start: true }, true); };
</script>`;

describe.skipIf(!playwright)("a comment straight to the person's agents", () => {
  let relays: MockRelay[] = [];
  let server: Server;
  let origin = "";
  let browser: Browser;
  let account: { loginName: string; password: string; me: NostrSigner };
  let computer: { got: { tags: string[][]; content: string }[]; publish: (event: NostrEvent) => Promise<unknown>; stop: () => void };

  beforeAll(async () => {
    relays = await Promise.all([1, 2, 3].map(() => MockRelay.start()));
    const list = relays.map((r) => r.url).join(",");
    server = createServer(async (req, res) => {
      const url = new URL(req.url ?? "/", "http://x");
      const relative = url.pathname.endsWith("/") ? `${url.pathname}index.html` : url.pathname;
      const file = join(DIST, normalize(relative).replace(/^(\.\.[/\\])+/u, ""));
      if (!existsSync(file)) return void res.writeHead(404).end();
      let body: Buffer | string = await readFile(file);
      if (relative.endsWith(".html")) body = body.toString("utf8").replace('<html lang="en">', `<html lang="en" data-vault-relays="${list}" data-discovery-relays="${list}">`).replace('<bitlogin-auth id="bitlogin-widget">', `<bitlogin-auth id="bitlogin-widget" vault-relays="${list}" discovery-relays="${list}">`);
      res.writeHead(200, { ...liveHeaders(url.pathname), "content-type": MIME[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" }).end(body);
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    origin = `http://localhost:${(server.address() as { port: number }).port}`;
    browser = await playwright!.chromium.launch({ args: ["--disable-features=LocalNetworkAccessChecks"] });
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
    server?.close();
    await Promise.all(relays.map((r) => r.close()));
  });

  /** The person's computer: on the record BitPortal keeps, and answering what is sealed to it. */
  async function computerOf(me: NostrSigner) {
    const key = new NostrSigner(generatePrivateKey());
    const lines = relays.map((r) => new RelayConnection(r.url));
    const publish = (event: NostrEvent) => Promise.all(lines.map((l) => l.publish(event)));
    const computers = { v: 1, computers: [{ pubkey: key.getPublicKey(), name: "Laptop", relays: relays.map((r) => r.url), addedAt: now() }], forgotten: [] };
    await publish(me.signEvent({ kind: COMPUTERS_KIND, created_at: now(), tags: [["d", COMPUTERS_D], ["expiration", String(now() + 90 * 86_400)]], content: me.nip44Encrypt(me.getPublicKey(), JSON.stringify(computers)) }));
    const got: { tags: string[][]; content: string }[] = [];
    const seen = new Set<string>();
    const say = (verb: string, content: unknown, answers: string) => {
      const written = { kind: AGENTS_KIND, pubkey: key.getPublicKey(), created_at: now(), tags: [["p", me.getPublicKey()], ["v", "1"], ["verb", verb], ["nonce", "0".repeat(32)], ["e", answers]], content: JSON.stringify(content) };
      void publish(sealCommand(key, new NostrSigner(generatePrivateKey()), { ...written, id: computeEventId(written) }, { nowSeconds: now(), untilSeconds: now() + 1000, back: 0, words: false })!);
    };
    const hear = (wrap: NostrEvent) => {
      if (seen.has(wrap.id) || !wrap.tags.some((t) => t[0] === "p" && t[1] === key.getPublicKey())) return;
      seen.add(wrap.id);
      const seal = JSON.parse(key.nip44Decrypt(wrap.pubkey, wrap.content)) as NostrEvent;
      if (seal.pubkey !== me.getPublicKey()) return;
      const m = JSON.parse(key.nip44Decrypt(seal.pubkey, seal.content)) as { id: string; tags: string[][]; content: string };
      got.push(m);
      if (m.tags.some((t) => t[0] === "verb" && t[1] === "list")) return say("state", { host: "laptop", at: now(), starts: ["claude"], sessions: [{ id: SESSION, kind: "claude", title: "Forge work", folder: "/home/secret", preview: "private words", state: "idle", sent: now(), can: ["send"] }] }, m.id);
      say("result", { ok: true, comment: (JSON.parse(m.content) as { comment: { id: string } }).comment.id, step: "given" }, m.id);
    };
    await Promise.all(lines.map((l) => l.subscribeLive({ kinds: [1059], "#p": [key.getPublicKey()] }, hear)));
    return { got, publish, stop: () => lines.forEach((l) => l.close()) };
  }

  /** A browser with the account signed in on BitLogin's own page. */
  async function signedIn(options: Parameters<Browser["newContext"]>[0] = {}, who: { loginName: string; password: string } = account): Promise<BrowserContext> {
    const context = await browser.newContext({ serviceWorkers: "block", ...options });
    const page = await context.newPage();
    await page.goto(`${origin}/demo.html`, { waitUntil: "domcontentloaded" });
    const widget = page.locator("#bitlogin-widget");
    await widget.locator('[data-action="goto-login"]').first().click({ timeout: 60_000 });
    await widget.locator('form[data-form="login"] input[name="loginName"]').fill(who.loginName);
    await widget.locator('form[data-form="login"] input[name="password"]').fill(who.password);
    await widget.locator('form[data-form="login"] button[type="submit"]').click();
    await widget.locator(".pubkey").waitFor({ timeout: 120_000 });
    await page.close();
    return context;
  }
  async function forge(context: BrowserContext): Promise<Page> {
    await context.route(`${FORGE}/**`, (route) => route.fulfill({ contentType: MIME[".html"]!, headers: { "cache-control": "no-store" }, body: worldPage(origin) }));
    const page = await context.newPage();
    await page.goto(`${FORGE}/`);
    await heard(page, (m) => m.t === "ready");
    return page;
  }
  const heard = async (page: Page, is: (m: any) => boolean) => void (await expect.poll(async () => ((await page.evaluate(() => (window as any).heard)) as any[]).some(is), { timeout: 60_000 }).toBe(true));
  const ask = (page: Page, m: Record<string, unknown>): Promise<any> => page.evaluate((q) => (window as any).ask(q), m);
  const shots = async (page: Page, name: string, size: { width: number; height: number }, fullPage = false) => {
    if (!SHOTS) return;
    const before = page.viewportSize();
    await page.setViewportSize(size);
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await page.screenshot({ path: join(SHOTS, `agents-${name}-${colorScheme}.png`), fullPage, animations: "disabled" });
    }
    if (before) await page.setViewportSize(before);
  };
  /** Signed in to the world, through BitLogin's window where that is needed. */
  async function enter(context: BrowserContext, page: Page): Promise<void> {
    await ask(page, { t: "want", family: FAMILY });
    if (!(await ask(page, { t: "state" })).unlocked) {
      const [win] = await Promise.all([context.waitForEvent("page"), page.click("#in")]);
      await win.locator("#allow-family").waitFor({ state: "visible", timeout: 60_000 });
      await win.waitForTimeout(1200);
      await win.locator("#allow-family").click();
      await heard(page, (m) => m.t === "state" && m.unlocked);
      // The next question opens a window of the same name: a press while this one is still closing would only reuse it.
      await expect.poll(() => win.isClosed(), { timeout: 20_000 }).toBe(true);
    }
  }
  /** The one session a world is told of, by its handle. */
  async function session(page: Page): Promise<string> {
    let told: any;
    await expect.poll(async () => ((told = await ask(page, { t: "agents" })), told.computers?.[0]?.sessions?.length ?? told.why ?? 0), { timeout: 30_000, interval: 1000 }).toBe(1);
    expect(told.computers[0]).toMatchObject({ name: "Laptop", sessions: [{ name: "Forge work", kind: "claude", state: "idle" }] });
    // Names and a handle: no key, id, folder or words of a chat, and no relay.
    expect(JSON.stringify(told)).not.toMatch(/secret|private words|11111111|127\.0\.0\.1/u);
    return told.computers[0].sessions[0].id as string;
  }
  async function send(page: Page, id: string): Promise<void> {
    const to = await session(page);
    expect(await ask(page, { t: "agentsSend", to, comment: commentWith(id) })).toMatchObject({ t: "agents-sent", comment: { id } });
    await expect.poll(async () => (await ask(page, { t: "agentsComments", ids: [id] })).comments, { timeout: 30_000 }).toEqual([{ id, step: "given" }]);
    // Pressed again, the same comment: it stands where it stood, and reached the computer once.
    expect(await ask(page, { t: "agentsSend", to, comment: commentWith(id) })).toMatchObject({ comment: { id, step: "given" } });
    const came = computer.got.filter((m) => m.tags.some((t) => t[0] === "verb" && t[1] === "comment"));
    expect(came).toHaveLength(1);
    expect(came[0]!.tags).toEqual(expect.arrayContaining([["site", FORGE], ["by", "bitlogin"]]));
    expect((JSON.parse(came[0]!.content) as { session: string }).session).toBe(SESSION);
  }

  /** The phone's page, from the headset's press to its question before the one Allow. */
  async function untilAsked(phone: BrowserContext, headset: BrowserContext, page: Page): Promise<Page> {
    const [hs] = await Promise.all([headset.waitForEvent("page"), page.click("#phone")]);
    const code = hs.locator("#code").filter({ hasText: /^[0-9A-Z]{4}-[0-9A-Z]{4}$/u });
    await code.waitFor({ timeout: 60_000 });
    const pair = await phone.newPage();
    await pair.goto(`${origin}/pair/#${((await code.textContent()) ?? "").trim()}`);
    await pair.locator("#step-holding").waitFor({ state: "visible", timeout: 60_000 });
    await pair.waitForTimeout(1000);
    await pair.locator("#holding-yes").click();
    await pair.locator("#step-number").waitFor({ state: "visible", timeout: 60_000 });
    await hs.locator("#number-line").waitFor({ state: "visible", timeout: 30_000 });
    const number = ((await hs.locator("#number").textContent()) ?? "").trim();
    await pair.waitForTimeout(1000);
    await pair.locator("#numbers button", { hasText: number }).click();
    await pair.locator("#step-ask").waitFor({ state: "visible", timeout: 60_000 });
    return pair;
  }

  beforeEach(async () => {
    account = { loginName: `agents-${crypto.randomUUID().slice(0, 8)}`, password: `throwaway ${crypto.randomUUID()}`, me: null! };
    const made = await registerAccount({ loginName: account.loginName, password: account.password, vaultRelayUrls: relays.map((r) => r.url) });
    account.me = new NostrSigner(made.everydayPrivateKey);
    computer = await computerOf(account.me);
  }, 60_000);
  afterEach(() => computer?.stop());

  it("asked once in BitLogin's window, a comment gets there, and taken back on Sites you allowed it ends", async () => {
    const context = await signedIn();
    try {
      const page = await forge(context);
      await enter(context, page);
      expect(await ask(page, { t: "state" })).toMatchObject({ unlocked: true, agents: true, pubkey: account.me.getPublicKey() });
      // Before the yes nothing is told and nothing goes.
      expect(await ask(page, { t: "agents" })).toMatchObject({ t: "refused", why: "not-allowed" });

      const asked = async () => {
        const [win] = await Promise.all([context.waitForEvent("page"), page.click("#allow")]).catch(async (err) => {
          // No window: what the world was told instead, by kind and reason alone.
          const told = await page.evaluate(() => [(window as any).windows, ...(window as any).heard.map((m: any) => [m.t, m.id, m.why, m.words])]);
          throw new Error(`No window opened. The world heard: ${JSON.stringify(told)}`, { cause: err });
        });
        await win.locator("#confirm").waitFor({ state: "visible", timeout: 60_000 });
        expect(await win.locator("#confirm-title").innerText()).toBe(AGENTS_WORDS.line);
        expect(await win.locator("#confirm-warning").innerText()).toBe(AGENTS_WORDS.small);
        expect(await win.locator("#confirm-site").innerText()).toBe(FORGE);
        await win.waitForTimeout(1200);
        return win;
      };
      // "Not now" is a no for this press only.
      const first = await asked();
      await first.locator("#confirm-no").click();
      expect(await page.evaluate(() => (window as any).allowed)).toMatchObject({ t: "refused" });
      await expect.poll(() => first.isClosed(), { timeout: 20_000 }).toBe(true);
      expect(await ask(page, { t: "agents" })).toMatchObject({ t: "refused", why: "not-allowed" });
      const second = await asked();
      await shots(second, "window", { width: 460, height: 660 });
      await second.locator("#confirm-yes").click();
      expect(await page.evaluate(() => (window as any).allowed)).toMatchObject({ t: "agents-allowed" });
      await send(page, "a1".repeat(12));

      // Loaded again: no question, and the comment is found by its id.
      await page.reload();
      await heard(page, (m) => m.t === "ready");
      await ask(page, { t: "want", family: FAMILY });
      await heard(page, (m) => m.t === "state" && m.unlocked);
      expect(await ask(page, { t: "agentsAllow" })).toMatchObject({ t: "agents-allowed" });
      expect((await ask(page, { t: "agentsComments", ids: ["a1".repeat(12)] })).comments).toEqual([{ id: "a1".repeat(12), step: "given" }]);
      expect(await page.evaluate(() => (window as any).windows)).toBe(0);

      const sites = await context.newPage();
      await sites.goto(`${origin}/sites/`);
      const row = sites.locator(`#agents-list li[data-site="${FORGE}"]`);
      await row.waitFor({ state: "visible", timeout: 60_000 });
      expect(await sites.locator("#agents-title").innerText()).toBe(AGENTS_WORDS.line);
      await shots(sites, "sites", { width: 390, height: 844 }, true);
      await row.getByRole("button", { name: "Take it back" }).click();
      await row.getByRole("button", { name: "Allow", exact: true }).waitFor({ timeout: 60_000 });
      // The world reads the account's record again when it asks to be allowed: never a yes now, but a question, or
      // "slow" where two were put within the minute.
      expect(["asking", "refused"]).toContain((await ask(page, { t: "agentsAllow" })).t);
      expect(await ask(page, { t: "agents" })).toMatchObject({ t: "refused", why: "not-allowed" });
    } finally {
      await context.close();
    }
  }, 300_000);

  it("a yes from before new chats goes on for comments, and starting one is asked at its own press", async () => {
    // As it was kept until then: with no number of the line that was read.
    await computer.publish(siteYesRecord(account.me, { agents: { [FORGE]: { on: true, at: now() - 3600 } }, files: {} }, now() - 3600));
    const context = await signedIn();
    try {
      const page = await forge(context);
      await enter(context, page);
      const windows = () => page.evaluate(() => (window as any).windows as number);
      const before = await windows();
      const started = () => computer.got.filter((m) => m.tags.some((t) => t[0] === "verb" && t[1] === "comment") && (JSON.parse(m.content) as { session: string }).session === "new");
      /** What the world is told it can start: one kind, on the one computer. */
      const start = async () => (await ask(page, { t: "agents" })).computers[0].starts[0] as { id: string; kind: string; ask?: true };

      // Comments go as before, and nobody is asked.
      await send(page, "c1".repeat(12));
      expect(await ask(page, { t: "agentsAllow" })).toMatchObject({ t: "agents-allowed" });
      expect(await windows()).toBe(before);
      // A new chat isn't in that yes: said beside it, and refused where a world tries all the same.
      const kind = await start();
      expect(kind).toMatchObject({ kind: "claude", ask: true });
      expect(await ask(page, { t: "agentsSend", to: kind.id, comment: commentWith("c2".repeat(12)) })).toMatchObject({ t: "refused", why: "not-allowed" });

      // The press that starts one opens BitLogin's window. "Not now" there leaves everything as it was.
      const [win] = await Promise.all([context.waitForEvent("page"), page.click("#start")]);
      await win.locator("#confirm").waitFor({ state: "visible", timeout: 60_000 });
      expect(await win.locator("#confirm-title").innerText()).toBe(AGENTS_WORDS.line);
      expect(await win.locator("#confirm-warning").innerText()).toBe(AGENTS_WORDS.small);
      await shots(win, "start-window", { width: 460, height: 660 });
      await win.waitForTimeout(1200);
      await win.locator("#confirm-no").click();
      expect(await page.evaluate(() => (window as any).allowed)).toMatchObject({ t: "refused" });
      await expect.poll(() => win.isClosed(), { timeout: 20_000 }).toBe(true);
      expect(await windows()).toBe(before + 1);
      expect(await start()).toMatchObject({ ask: true });
      expect(await ask(page, { t: "agentsSend", to: await session(page), comment: commentWith("c3".repeat(12)) })).toMatchObject({ t: "agents-sent", comment: { id: "c3".repeat(12) } });
      expect(started()).toEqual([]);

      // Sites you allowed shows the yes as it was given, and offers the rest.
      const sites = await context.newPage();
      await sites.goto(`${origin}/sites/`);
      const row = sites.locator(`#agents-list li[data-site="${FORGE}"]`);
      await row.waitFor({ state: "visible", timeout: 60_000 });
      expect(await sites.locator("#agents-small").innerText()).toBe(AGENTS_WORDS.first);
      expect(await row.getByText(AGENTS_WORDS.notYet, { exact: true }).isVisible()).toBe(true);
      await shots(sites, "sites-older-yes", { width: 390, height: 844 }, true);
      await row.getByRole("button", { name: "Allow this too" }).click();
      await expect.poll(() => row.getByRole("button", { name: "Allow this too" }).count(), { timeout: 60_000 }).toBe(0);
      await row.getByRole("button", { name: "Take it back" }).waitFor({ timeout: 60_000 });
      expect(await sites.locator("#agents-small").innerText()).toBe(AGENTS_WORDS.small);

      // Then the same press asks nothing, and the comment starts one chat, once.
      expect(await ask(page, { t: "agentsAllow", start: true })).toMatchObject({ t: "agents-allowed" });
      const free = await start();
      expect(free).toEqual({ id: kind.id, kind: "claude" });
      const first = { t: "agentsSend", to: free.id, comment: commentWith("c4".repeat(12)) };
      expect(await ask(page, first)).toMatchObject({ t: "agents-sent", comment: { id: "c4".repeat(12) } });
      await expect.poll(() => started().length, { timeout: 30_000 }).toBe(1);
      expect(await ask(page, first)).toMatchObject({ t: "agents-sent", comment: { id: "c4".repeat(12) } });
      expect(started().map((m) => JSON.parse(m.content))).toMatchObject([{ session: "new", kind: "claude", comment: { id: "c4".repeat(12) } }]);
      expect(await windows()).toBe(before + 1);
    } finally {
      await context.close();
    }
  }, 300_000);

  it("allowed with the phone's one Allow, the headset asks nothing more", async () => {
    const phone = await signedIn();
    const headset = await browser.newContext({ serviceWorkers: "block" });
    try {
      const page = await forge(headset);
      await ask(page, { t: "want", family: FAMILY });
      const pair = await untilAsked(phone, headset, page);
      // Said before the press that gives it.
      expect(await pair.locator("#ask-agents").isVisible(), "the line is shown").toBe(true);
      expect(await pair.locator("#ask-agents-line").innerText()).toBe(AGENTS_WORDS.line);
      expect(await pair.locator("#ask-agents-small").innerText()).toBe(AGENTS_WORDS.small);
      await pair.waitForTimeout(1000);
      if (await pair.locator("#vr-out").isVisible()) await pair.locator("#vr-out").click();
      await shots(pair, "phone", { width: 375, height: 812 }, true);
      await pair.locator("#ask-family").click();
      await heard(page, (m) => m.t === "state" && m.unlocked);
      expect(await ask(page, { t: "state" })).toMatchObject({ unlocked: true, agents: true, pubkey: account.me.getPublicKey() });
      // The yes is written beside the sign-in: found within seconds, and no window opens for it.
      const windows = await page.evaluate(() => (window as any).windows);
      await expect.poll(async () => (await ask(page, { t: "agents" })).t, { timeout: 30_000, interval: 1000 }).toBe("agents");
      expect(await ask(page, { t: "agentsAllow" })).toMatchObject({ t: "agents-allowed" });
      expect(await page.evaluate(() => (window as any).windows)).toBe(windows);
      await send(page, "b2".repeat(12));
    } finally {
      await headset.close();
      await phone.close();
    }
  }, 300_000);

  it("someone with no computer for agents is asked nothing about them, on the phone or on Sites you allowed", async () => {
    // Another person, with an account and nothing more.
    const none = { loginName: `none-${crypto.randomUUID().slice(0, 8)}`, password: `throwaway ${crypto.randomUUID()}` };
    await registerAccount({ ...none, vaultRelayUrls: relays.map((r) => r.url) });
    const phone = await signedIn({}, none);
    const headset = await browser.newContext({ serviceWorkers: "block" });
    try {
      const page = await forge(headset);
      await ask(page, { t: "want", family: FAMILY });
      const pair = await untilAsked(phone, headset, page);
      expect(await pair.locator("#ask-agents").isVisible()).toBe(false);
      await pair.waitForTimeout(1000);
      if (await pair.locator("#vr-out").isVisible()) await pair.locator("#vr-out").click();
      await pair.locator("#ask-family").click();
      await heard(page, (m) => m.t === "state" && m.unlocked);
      // Nothing was allowed that wasn't shown. In a headset this answer is all a world needs: no window, no question.
      expect(await ask(page, { t: "agents" })).toMatchObject({ t: "refused", why: "not-allowed" });
      const sites = await phone.newPage();
      await sites.goto(`${origin}/sites/`);
      await sites.locator("#me-key").filter({ hasText: /^npub1/u }).waitFor({ timeout: 60_000 });
      await sites.waitForTimeout(8000);
      expect(await sites.locator("#agents").isVisible()).toBe(false);
    } finally {
      await headset.close();
      await phone.close();
    }
  }, 300_000);
});
