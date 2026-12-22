/**
 * Your relays (docs/relays.md): the page, and copies topped up by themselves. BitLogin's built pages, throwaway
 * accounts and stand-in relays on this machine; no real relay is reached.
 */
import { createServer, type Server } from "node:http";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BrowserContext } from "playwright";
import { MockRelay } from "../../../core/src/test-support/mockRelay.js";
import { registerAccount } from "../../../core/src/account/create.js";
import { derivePasswordKeys, normalizeLoginName } from "../../../core/src/account/normalize.js";
import { getPublicKeyHex } from "../../../core/src/crypto/secp256k1.js";
import { liveHeaders } from "./liveHeaders.js";

const DIST = fileURLToPath(new URL("../../../demo/dist/", import.meta.url));
const SHOTS = process.env.BITLOGIN_SHOTS ?? "";
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json" };

let playwright: typeof import("playwright") | null = null;
try {
  playwright = await import("playwright");
  if (!existsSync(playwright.chromium.executablePath())) playwright = null;
} catch {
  playwright = null;
}

describe.skipIf(!playwright)("your relays", () => {
  const relays: MockRelay[] = [];
  /** Six that work, one that will lose its copies, one that takes nobody's, and one that is down. */
  let forgets: MockRelay;
  let refuses: MockRelay;
  let own: MockRelay;
  let down = "";
  let site: { server: Server; origin: string };
  const hold = (relay: MockRelay) => relay.storedEvents().filter((e) => e.kind === 30078).length;

  beforeAll(async () => {
    for (let i = 0; i < 8; i++) relays.push(await MockRelay.start());
    forgets = relays[6]!;
    refuses = relays[7]!;
    own = await MockRelay.start();
    const gone = await MockRelay.start();
    down = gone.url;
    await gone.close();
    const list = [...relays.map((r) => r.url), down].join(",");
    const server = createServer(async (req, res) => {
      const url = new URL(req.url ?? "/", "http://x");
      const relative = url.pathname.endsWith("/") ? `${url.pathname}index.html` : url.pathname;
      const file = join(DIST, normalize(relative).replace(/^(\.\.[/\\])+/u, ""));
      if (!existsSync(file)) return void res.writeHead(404).end();
      let body: Buffer | string = await readFile(file);
      const quiet = url.searchParams.has("quiet") ? " data-quiet-copies" : "";
      if (relative === "/demo.html") body = body.toString("utf8").replace('<bitlogin-auth id="bitlogin-widget">', `<bitlogin-auth id="bitlogin-widget"${quiet} vault-relays="${list}" discovery-relays="${list}">`);
      res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream", "cache-control": "no-store", ...liveHeaders(url.pathname) }).end(body);
    });
    site = await new Promise((done) => server.listen(0, "127.0.0.1", () => done({ server, origin: `http://localhost:${(server.address() as { port: number }).port}` })));
  }, 60_000);
  afterAll(async () => {
    site?.server.close();
    for (const relay of [...relays, own]) await relay.close();
  });

  const account = async (name: string) => {
    const loginName = `${name}-${crypto.randomUUID().slice(0, 8)}`;
    const password = `throwaway ${crypto.randomUUID()}`;
    const made = await registerAccount({ loginName, password, vaultRelayUrls: relays.slice(0, 7).map((r) => r.url) });
    return { loginName, password, made };
  };
  const signIn = async (context: BrowserContext, who: { loginName: string; password: string }, query = "") => {
    const page = await context.newPage();
    await page.goto(`${site.origin}/demo.html${query}`, { waitUntil: "domcontentloaded" });
    const widget = page.locator("#bitlogin-widget");
    await widget.locator('[data-action="goto-login"]').first().click({ timeout: 60_000 });
    await widget.locator('form[data-form="login"] input[name="loginName"]').fill(who.loginName);
    await widget.locator('form[data-form="login"] input[name="password"]').fill(who.password);
    await widget.locator('form[data-form="login"] button[type="submit"]').click();
    await widget.locator('[data-action="goto-health"]').waitFor({ timeout: 120_000 });
    return { page, widget };
  };
  /**
   * Pictures only, where BITLOGIN_SHOTS names a folder: the real page with real relays' names, and a look written
   * here in place of the worker's. A person's mix as the owner's was: thirteen shipped, five bad, BitRelay without a
   * copy, and two of their own.
   */
  it.skipIf(!SHOTS)("pictures of the page", async () => {
    const who = await account("shots");
    const browser = await playwright!.chromium.launch();
    try {
      const { page, widget } = await signIn(await browser.newContext({ serviceWorkers: "block", deviceScaleFactor: 2 }), who);
      await page.locator("#bitlogin-widget").evaluate((host) => {
        const kept = ["nos.lol", "relay.primal.net", "nostr-01.yakihonne.com", "relay.nostr.wirednet.jp", "nostr.sathoarder.com", "relay.nostr.net", "relay.one-of-mine.example", "relay.friends.example"];
        const state = (url: string, credential: string, recovery = credential) => ({ relayUrl: `wss://${url}`, credential, recovery, ...(credential === "unreachable" ? { error: "WebSocket error connecting to relay" } : {}) });
        let rows = [
          state("relay.bitblocks.network", "missing"),
          ...kept.map((url) => state(url, "current")),
          state("offchain.pub", "current", "missing"),
          state("nostr.mom", "missing"),
          state("relay.snort.social", "missing"),
          state("nostr.bitcoiner.social", "missing"),
          state("relay.damus.io", "unreachable"),
          state("relay.mostr.pub", "unreachable"),
          state("nostr-pub.wellorder.net", "unreachable")
        ];
        let stopped: string[] = [];
        const silent = { why: "silent", since: Date.UTC(2026, 10, 18, 12) / 1000 };
        const look = () => {
          const count = (key: "credential" | "recovery") => rows.filter((r) => r[key] === "current").length;
          return {
            relays: rows, totalCount: rows.length, reachableCount: rows.length, credentialCurrentCount: count("credential"), recoveryCurrentCount: count("recovery"), checkedAt: Date.now() / 1000,
            advice: { "wss://relay.mostr.pub": silent, "wss://nostr-pub.wellorder.net": silent, "wss://nostr.bitcoiner.social": { why: "refuses", said: "blocked: pubkey is not in our web of trust" } },
            added: ["wss://relay.one-of-mine.example", "wss://relay.friends.example"], stopped
          };
        };
        const w = (host as unknown as { worker: Record<string, unknown> }).worker;
        let first: (() => void) | null = null;
        (window as unknown as { firstLook: () => void }).firstLook = () => first?.();
        w.checkReplicaHealth = () => (first ? Promise.resolve(look()) : new Promise((done) => (first = () => done(look()))));
        w.repairReplicas = async (to: string[]) => {
          rows = rows.map((r) => (to.includes(r.relayUrl) && r.relayUrl !== "wss://relay.snort.social" ? { ...r, credential: "current", recovery: "current" } : r));
          return { relays: to.map((relayUrl) => ({ relayUrl, credential: { ok: true, message: "" }, recovery: { ok: true, message: "" } })) };
        };
        w.relaysChange = async ({ stop = [] }: { stop?: string[] }) => {
          stopped = [...stopped, ...stop];
          rows = rows.filter((r) => !stop.includes(r.relayUrl));
          return { stopped, added: [] };
        };
        w.publicRelays = async () => ({ id: "x", now: rows.map((r) => r.relayUrl), short: ["wss://relay.bitblocks.network", ...kept.slice(0, 3).map((u) => `wss://${u}`), ...kept.slice(6).map((u) => `wss://${u}`)], yours: 2 });
      });
      const picture = async (name: string) => {
        for (const [size, width] of [["phone", 390], ["desktop", 1100]] as const)
          for (const scheme of ["light", "dark"] as const) {
            await page.setViewportSize({ width, height: 900 });
            await page.emulateMedia({ colorScheme: scheme });
            await page.locator("#bitlogin-widget").screenshot({ path: join(SHOTS, `relays-${name}-${size}-${scheme}.png`) });
          }
      };
      await widget.locator('[data-action="goto-health"]').click();
      await widget.getByText("Asking each relay for your account…").waitFor();
      await page.waitForTimeout(3000);
      await picture("1-checking");
      await page.evaluate(() => (window as unknown as { firstLook: () => void }).firstLook());
      await widget.locator('[data-action="relays-tidy"]').waitFor();
      // The tick of a sign-in is over the page for a moment.
      await page.waitForTimeout(3000);
      await picture("2-first");
      await widget.locator('[data-action="relays-tidy"]').click();
      await widget.locator(".relays-said", { hasText: "You stopped using" }).waitFor();
      await picture("3-after-tidy");
      // Sent once more to the one that took it and didn't keep it.
      await widget.locator('[data-action="relays-send"]').click();
      await widget.getByText("Took it twice, but didn't keep it. We suggest you stop using it.").waitFor();
      await picture("3b-second-send");
      await widget.locator('[data-action="relays-public"]').evaluate((b) => b.closest("details")!.setAttribute("open", ""));
      await widget.locator('[data-action="relays-public"]').click();
      await widget.getByText("2 you added stay.").waitFor();
      expect(await widget.locator(".card").innerText()).toMatch(/Other Nostr apps read this to find your posts[^]*Now \(13\):[^]*Shorter list \(6\):[^]*harder to find\.\s+Publish the shorter list/u);
      for (const fold of await widget.locator(".relay-fold").all()) await fold.evaluate((d) => d.setAttribute("open", ""));
      await picture("4-all-open");
    } finally {
      await browser.close();
    }
  }, 180_000);

  it("the answer first; sends to those missing a copy; stops one that refuses, on every device; and adds one's own", async () => {
    const who = await account("relays");
    refuses.refusePublishFrom.add(who.made.recoveryPublicKey);
    refuses.refusePublishFrom.add(who.made.locatorPublicKey);
    const browser = await playwright!.chromium.launch();
    try {
      const context = await browser.newContext({ serviceWorkers: "block" });
      const { page, widget } = await signIn(context, who);
      // The re-send of the sign-in itself, over before one relay loses what it had.
      await expect.poll(() => refuses.sentTimes, { timeout: 30_000 }).toBeGreaterThanOrEqual(2);
      await page.waitForTimeout(2000);
      forgets.wipeAllData();

      await widget.locator('[data-action="goto-health"]').click();
      const answer = widget.locator(".relays-answer");
      await answer.waitFor({ timeout: 60_000 });
      expect(await answer.innerText()).toMatch(/^Your account is safe\.\s+6 relays keep a copy\.$/u);
      const missing = widget.locator(".relay-group", { hasText: "Missing a copy" });
      const notWorking = widget.locator(".relay-group", { hasText: "Trouble right now" });
      expect(await missing.locator(".relay-row").count()).toBe(2);
      expect(await notWorking.locator(".relay-row").count()).toBe(1);
      expect(await notWorking.innerText()).toContain("Didn't answer just now.");
      expect(await notWorking.locator(".relay-act:visible").count(), "one bad look is no reason to stop").toBe(0);
      expect(await widget.locator(".card").innerText()).not.toContain("WebSocket");

      // ---- Sent to both: one keeps it, one won't, and only now is there something to advise.
      await widget.locator('[data-action="relays-send"]').click();
      await widget.getByText("Sent your account to 2. 1 of them keeps it now.").waitFor({ timeout: 60_000 });
      expect(await notWorking.innerText()).toContain("Won't take your account. We suggest you stop using it.");
      expect(await answer.innerText()).toContain("7 relays keep a copy.");

      // ---- One press for both kinds of thing.
      forgets.wipeAllData();
      await widget.locator('[data-action="health-recheck"]').click();
      const tidy = widget.locator('[data-action="relays-tidy"]');
      await tidy.waitFor({ timeout: 60_000 });
      expect(await tidy.innerText()).toBe("Tidy up: stop using 1, send to 1");
      const before = refuses.sentTimes;
      await tidy.click();
      await widget.locator(".relays-said", { hasText: "You stopped using" }).waitFor({ timeout: 60_000 });
      expect(hold(forgets)).toBeGreaterThanOrEqual(2);
      expect(await tidy.count()).toBe(0);
      // The choice itself, and nothing of the account.
      expect(refuses.sentTimes - before).toBeLessThanOrEqual(1);

      // ---- Another device: the same choice; a sign-in there sends it no copies.
      const sentBefore = refuses.sentTimes;
      const copiesSent = () => refuses.sent.slice(sentBefore).filter((e) => e.pubkey !== who.made.everydayPublicKey);
      const phone = await signIn(await browser.newContext({ serviceWorkers: "block" }), who);
      await phone.widget.locator('[data-action="goto-health"]').click();
      const stopped = phone.widget.locator(".relay-fold", { hasText: "You stopped using" });
      await stopped.waitFor({ timeout: 60_000 });
      expect(refuses.storedEvents().some((e) => e.pubkey === who.made.recoveryPublicKey)).toBe(false);
      // The account's copies are each signed by a key of their own; its other records, such as this device's, still go.
      expect(copiesSent()).toEqual([]);
      await stopped.locator("summary").first().click();
      await stopped.locator('[data-action="relays-use"]').click();
      await phone.widget.locator(".relay-fold", { hasText: "You stopped using" }).waitFor({ state: "detached", timeout: 60_000 });

      // ---- One of their own: not an address, then one that takes nobody's, then one that keeps it.
      const add = phone.widget.locator(".relay-fold", { hasText: "Add a relay" });
      const tryOne = async (address: string) => {
        if (!(await add.locator("form").isVisible())) await add.locator("summary").click();
        await add.locator('input[name="relay-address"]').fill(address);
        await add.locator('button[type="submit"]').click();
      };
      await tryOne("http://not-a-relay.example");
      await phone.widget.locator(".notice.error", { hasText: "That isn't a relay's address." }).waitFor();
      own.asksSignIn = "blocked: members only";
      await tryOne(own.url);
      await phone.widget.locator(".notice.error", { hasText: "won't take an account's copies" }).waitFor({ timeout: 60_000 });
      expect(hold(own)).toBe(0);
      own.asksSignIn = "";
      await tryOne(own.url);
      await phone.widget.getByText("Added. It passed the test, and keeps your copies now.").waitFor({ timeout: 60_000 });
      expect(own.storedEvents().some((e) => e.pubkey === who.made.recoveryPublicKey)).toBe(true);
      expect(await phone.widget.locator(".relays-answer").innerText()).toContain("8 relays keep a copy.");
      // The test records, taken or refused, leave nothing: every one taken was asked to be deleted.
      const tests = own.storedEvents().filter((e) => e.kind === 5);
      expect(tests).toHaveLength(1);
      expect(tests[0]!.pubkey).not.toBe(who.made.everydayPublicKey);

      // ---- Never below four good shipped ones: their own is one more, and doesn't make it up.
      const keeping = phone.widget.locator(".relay-fold", { hasText: "Keeping your account" });
      for (let left = 7; left >= 4; left--) {
        await keeping.locator("summary").first().click();
        const row = keeping.locator(".relay-row").first();
        await row.locator(".relay-more summary").click();
        await row.locator('[data-action="relays-stop"]').click();
        if (left >= 5) await phone.widget.locator(".relays-answer", { hasText: `${left} relays keep a copy.` }).waitFor({ timeout: 60_000 });
        else await phone.widget.locator(".notice.error", { hasText: "fewer than four of BitLogin's own relays" }).waitFor({ timeout: 60_000 });
      }
    } finally {
      await browser.close();
    }
  }, 420_000);

  it("a password change that only one's own relays took fails, and a new device still signs in with the old password", async () => {
    const who = await account("own-only");
    const second = await MockRelay.start();
    const browser = await playwright!.chromium.launch();
    try {
      const { page, widget } = await signIn(await browser.newContext({ serviceWorkers: "block" }), who);
      await widget.locator('[data-action="goto-health"]').click();
      const add = widget.locator(".relay-fold", { hasText: "Add a relay" });
      await add.waitFor({ timeout: 60_000 });
      for (const relay of [own, second]) {
        if (!(await add.locator("form").isVisible())) await add.locator("summary").click();
        expect(await add.innerText()).toContain("A new device doesn't look there when you sign in, so it counts as an extra copy.");
        await add.locator('input[name="relay-address"]').fill(relay.url);
        await add.locator('button[type="submit"]').click();
        await expect.poll(() => relay.storedEvents().some((e) => e.pubkey === who.made.locatorPublicKey), { timeout: 60_000 }).toBe(true);
        await widget.getByText("Added. It passed the test, and keeps your copies now.").waitFor({ timeout: 60_000 });
        await expect.poll(() => widget.locator('[data-action="health-recheck"]').isEnabled(), { timeout: 60_000 }).toBe(true);
      }
      await widget.locator('[data-action="goto-dashboard"]').first().click();
      await widget.locator('[data-action="goto-change-password"]').click();
      await expect.poll(() => widget.locator("#generatedPassword").inputValue(), { timeout: 30_000 }).not.toBe("");
      const next = await widget.locator("#generatedPassword").inputValue();
      const locator = getPublicKeyHex((await derivePasswordKeys(next, normalizeLoginName(who.loginName))).locatorPrivateKey);
      for (const relay of relays) relay.refusePublishFrom.add(locator);
      await widget.locator("#oldPassword").fill(who.password);
      await widget.locator('form[data-form="change-password"] button[type="submit"]').click();
      await widget.locator(".notice.error", { hasText: "Your existing password still works" }).waitFor({ timeout: 90_000 });
      expect(second.storedEvents().some((e) => e.pubkey === locator), "their own did take it").toBe(true);
      await signIn(await browser.newContext({ serviceWorkers: "block" }), who);
    } finally {
      await browser.close();
      await second.close();
    }
  }, 300_000);

  it("copies are topped up by themselves at an opening, once", async () => {
    const who = await account("quiet");
    const browser = await playwright!.chromium.launch();
    try {
      const context = await browser.newContext({ serviceWorkers: "block" });
      const { page, widget } = await signIn(context, who);
      const theirs = (relay: MockRelay) => relay.storedEvents().filter((e) => e.pubkey === who.made.recoveryPublicKey || e.pubkey === who.made.locatorPublicKey).length;
      await expect.poll(() => theirs(refuses), { timeout: 30_000 }).toBe(2);
      await page.waitForTimeout(2000);
      forgets.wipeAllData();
      await page.goto(`${site.origin}/demo.html?quiet`, { waitUntil: "domcontentloaded" });
      await widget.locator('[data-action="goto-health"]').waitFor({ timeout: 60_000 });
      await expect.poll(() => theirs(forgets), { timeout: 60_000 }).toBe(2);
      await page.waitForTimeout(2000);

      // Once: a relay that loses it afterwards is for the page, or the next sign-in.
      forgets.wipeAllData();
      await page.reload({ waitUntil: "domcontentloaded" });
      await widget.locator('[data-action="goto-health"]').waitFor({ timeout: 60_000 });
      await page.waitForTimeout(12_000);
      expect(theirs(forgets)).toBe(0);
    } finally {
      await browser.close();
    }
  }, 240_000);
});
