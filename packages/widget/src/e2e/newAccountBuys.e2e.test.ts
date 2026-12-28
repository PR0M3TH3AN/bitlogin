/**
 * Someone new, in a world: they make their account in the panel, allow the world, and buy, on one page with no reload
 * (2026-12-21: BitUnlock's session could not buy in the Gallery until the page was reloaded). The panel is kept by its
 * client between openings, hidden and shown, as BitPortal's shell keeps it: a panel loaded afresh for each question
 * hides the fault. And each pair of questions a visitor may meet one after the other, in both orders, for a new account
 * and for one that was already there: a worker ended by one answer must never be handed to the next question.
 * Stand-in relays, BitUnlock's API stood in with pretend sats, and a throwaway account.
 */
import { createServer, type Server } from "node:http";
import { appendFile, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Browser, BrowserContext, FrameLocator, Page } from "playwright";
import { MockRelay } from "../../../core/src/test-support/mockRelay.js";
import { startMockMint, type MockMint } from "../ecash/mockMint.js";
import { startMockUnlock, type MockUnlock } from "../pay/mockUnlock.js";
import { askedToPay } from "./askedToPay.js";
import { endingSaid } from "./endingSaid.js";
import { readQr, squaresOf } from "./readQr.js";

const DIST = process.env.BITLOGIN_PANEL_DIST ?? fileURLToPath(new URL("../../../demo/dist/", import.meta.url));
const SHOTS = process.env.BITLOGIN_SHOTS ?? "";
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml" };

let playwright: typeof import("playwright") | null = null;
try {
  playwright = await import("playwright");
  if (!existsSync(playwright.chromium.executablePath())) playwright = null;
} catch {
  playwright = null;
}

const worldPage = (signIn: string) => `<!doctype html><meta charset="utf-8"><title>a world</title>
<iframe id="signer" src="${signIn}/signer/index.html" style="width:1px;height:1px;border:0"></iframe>
<script type="module">
  const SIGNIN = "${signIn}";
  window.heard = [];
  addEventListener("message", (e) => { if (e.origin === SIGNIN && e.data) window.heard.push(e.data); });
  window.ask = (id, m) => document.getElementById("signer").contentWindow.postMessage({ nswp: "nswp-signer", v: 1, id, ...m }, SIGNIN);
</script>`;

/** A client as BitPortal's shell: one panel, loaded once, hidden when it is done with and shown for the next question. */
const shellPage = (signIn: string, world: string) => `<!doctype html><meta charset="utf-8"><title>a shell</title>
<iframe id="world" src="${world}/" style="width:600px;height:120px;border:0"></iframe><div id="slot"></div>
<script type="module">
  const SIGNIN = "${signIn}";
  window.said = [];
  window.loads = 0;
  const say = (m) => document.getElementById("panel").contentWindow.postMessage({ bitlogin: "bitlogin-panel", v: 1, ...m }, SIGNIN);
  addEventListener("message", (e) => { if (e.origin === SIGNIN && e.data && e.data.bitlogin === "bitlogin-panel") window.said.push(e.data); });
  // Through a door: another world in the same frame. The shell's page, and its panel, stay.
  window.goTo = (at) => { document.getElementById("world").src = at + "/"; };
  window.hidePanel = () => { say({ t: "hide" }); document.getElementById("panel").style.visibility = "hidden"; };
  window.showPanel = (hello) => {
    window.said = [];
    const kept = document.getElementById("panel");
    if (kept) { kept.style.visibility = ""; return void say({ t: "show", ...hello }); }
    const panel = document.createElement("iframe");
    panel.id = "panel";
    panel.src = SIGNIN + "/connect/panel/";
    panel.style.cssText = "width:780px;height:560px;border:0";
    panel.onload = () => window.loads++;
    document.getElementById("slot").replaceChildren(panel);
    const again = setInterval(() => {
      if (window.said.some((m) => m.t === "ready")) return clearInterval(again);
      say({ t: "hello", ...hello });
    }, 100);
  };
</script>`;

describe.skipIf(!playwright)("a new account, made in a world, buys on the same page", () => {
  const servers: Server[] = [];
  /** Three, as BitLogin asks more than one relay to keep a new account before it goes on. */
  let relays: MockRelay[] = [];
  let relayUrls = "";
  let unlock: MockUnlock;
  /** The service BitLogin's pages are told of: `unlock`, but where a test pays with a stand-in mint. */
  let selling: MockUnlock;
  let signIn = "";
  let world = "";
  let shell = "";
  /** Another world, at an address of its own that nothing was ever allowed at. */
  const freshWorld = () => listen("127.0.0.1", async () => ({ type: MIME[".html"]!, body: worldPage(signIn) }));

  const listen = (host: string, body: (path: string) => Promise<{ type: string; body: Buffer | string } | null>) =>
    new Promise<string>((done) => {
      const server = createServer(async (req, res) => {
        const found = await body(new URL(req.url ?? "/", "http://x").pathname);
        if (!found) return void res.writeHead(404).end();
        res.writeHead(200, { "content-type": found.type, "cache-control": "no-store" }).end(found.body);
      });
      servers.push(server);
      server.listen(0, host === "localhost" ? "127.0.0.1" : host, () => done(`http://${host}:${(server.address() as { port: number }).port}`));
    });

  beforeAll(async () => {
    relays = await Promise.all([MockRelay.start(), MockRelay.start(), MockRelay.start()]);
    relayUrls = relays.map((r) => r.url).join(",");
    unlock = await startMockUnlock({ invoice: () => "", paid: () => false }, { sandbox: true });
    selling = unlock;
    signIn = await listen("localhost", async (path) => {
      const relative = path.endsWith("/") ? `${path}index.html` : path;
      const file = join(DIST, normalize(relative).replace(/^(\.\.[/\\])+/u, ""));
      if (!existsSync(file)) return null;
      let body: Buffer | string = await readFile(file);
      if (["/connect/index.html", "/connect/panel/index.html", "/signer/index.html"].includes(relative)) body = body.toString("utf8").replace('<html lang="en">', `<html lang="en" data-vault-relays="${relayUrls}" data-discovery-relays="${relayUrls}" data-listing-relays="${relayUrls}" data-unlock-service="${selling.named}">`);
      return { type: MIME[extname(file)] ?? "application/octet-stream", body };
    });
    world = await freshWorld();
    shell = await listen("127.0.0.1", async () => ({ type: MIME[".html"]!, body: shellPage(signIn, world) }));
  }, 60_000);

  afterAll(async () => {
    for (const s of servers) s.close();
    await unlock?.close();
    await Promise.all(relays.map((r) => r.close()));
  });

  const publish = (event: unknown) =>
    Promise.all(
      relays.map(
        ({ url }) =>
          new Promise<void>((resolve, reject) => {
            const socket = new WebSocket(url);
            socket.onerror = () => reject(new Error("the stand-in relay refused a connection"));
            socket.onopen = () => socket.send(JSON.stringify(["EVENT", event]));
            socket.onmessage = () => (socket.close(), resolve());
          })
      )
    );

  /** The throwaway account made last: its name and password, made up here and known to these stand-in relays alone. */
  let lastMade = { name: "", password: "" };
  /** A throwaway account, made in the panel's own widget. */
  const signUp = async (page: Page, slot: "#widget-slot" | "#account-slot") => {
    const w = page.frameLocator("#panel").locator(`${slot} bitlogin-auth`);
    await w.locator('[data-action="goto-create"]').first().waitFor();
    await page.waitForTimeout(1000);
    await w.locator('[data-action="goto-create"]').first().click();
    await w.locator('form[data-form="create-name"] input[name="loginName"]').fill((lastMade = { name: `buyer-${crypto.randomUUID().slice(0, 8)}`, password: "" }).name);
    await w.locator('form[data-form="create-name"] button[type="submit"]').click();
    // Not expect.poll: this runs in a hook too, where vitest doesn't allow it.
    for (const until = Date.now() + 30_000; (await w.locator("#generatedPassword").inputValue()) === ""; await page.waitForTimeout(100)) if (Date.now() > until) throw new Error("no password was offered");
    lastMade.password = await w.locator("#generatedPassword").inputValue();
    await w.locator("#saved-check").check();
    await w.locator('form[data-form="create-credential"] button[type="submit"]').click();
    await w.locator(".phrase-word").first().waitFor({ timeout: 120_000 });
    const words = (await w.locator(".phrase-word").allTextContents()).map((c) => c.replace(/^\s*\d+\.\s*/u, "").trim());
    await w.locator('[data-action="goto-verify-phrase"]').click();
    const inputs = w.locator('form[data-form="verify-phrase"] input');
    await inputs.first().waitFor();
    for (let i = 0; i < (await inputs.count()); i++) await inputs.nth(i).fill(words[Number((await inputs.nth(i).getAttribute("name"))!.replace("confirm-", ""))]!);
    await w.locator('form[data-form="verify-phrase"] button[type="submit"]').click();
  };

  it("makes the account, allows the world, and buys twice, with no reload; a service that didn't answer is tried again", async () => {
    const browser = await playwright!.chromium.launch();
    try {
      const context = await browser.newContext({ serviceWorkers: "block" });
      context.setDefaultTimeout(60_000);
      const page: Page = await context.newPage();
      await page.goto(`${shell}/`);
      const panel = page.frameLocator("#panel");
      const inWorld = () => page.frames().find((f) => f.url().startsWith(world))!;
      const heard = async (id: string, settled: boolean) =>
        (await inWorld().waitForFunction(({ i, s }) => (window as any).heard.find((m: any) => m.id === i && (m.t !== "asking") === s), { i: id, s: settled })).jsonValue() as Promise<Record<string, any>>;
      const closed = () => page.waitForFunction(() => (window as any).said.some((m: any) => m.t === "close"));
      /** A press in the panel's first 0.9 s after it is shown is ignored, and so is one in a question's first moments. */
      const press = async (id: string) => {
        await panel.locator(id).waitFor({ state: "visible" });
        await page.waitForTimeout(1000);
        await panel.locator(id).click();
      };
      const ask = async (id: string, listing: string) => {
        await inWorld().evaluate(({ i, l }) => (window as any).ask(i, { t: "buy", listing: l }), { i: id, l: listing });
        await heard(id, false);
        await page.evaluate((w) => (window as any).showPanel({ world: w }), world);
        await panel.locator('[data-shop="confirm"], [data-shop="done"]').filter({ visible: true }).first().waitFor();
      };
      const ended = async () => ((await panel.locator('[data-shop="done"]').isVisible()) ? await panel.locator("#shop-done").textContent() : "");

      await inWorld().waitForFunction(() => (window as any).heard.some((m: any) => m.t === "ready"));
      await page.evaluate((w) => (window as any).showPanel({ world: w }), world);

      // ---- The account, made in the panel.
      await page.waitForFunction(() => (window as any).said.some((m: any) => m.t === "ready"), undefined, { timeout: 60_000 });
      await signUp(page, "#widget-slot");

      // ---- The world is allowed, and the client hides the panel.
      await press("#allow");
      await closed();
      await page.evaluate(() => (window as any).hidePanel());
      await inWorld().waitForFunction(() => (window as any).heard.some((m: any) => m.t === "state" && m.unlocked));

      // ---- And they buy, in the same panel.
      const first = unlock.listing({ d: "a-lamp", priceSats: 500, title: "A lamp" });
      const second = unlock.listing({ d: "a-chair", priceSats: 700, title: "A chair" });
      await publish(first.event);
      await publish(second.event);
      await ask("b1", first.coordinate);
      expect(await ended(), "the purchase opens").toBe("");
      expect(await panel.locator("#shop-title").textContent()).toBe("A lamp");
      await press("#shop-yes");
      expect(await heard("b1", true)).toMatchObject({ t: "bought", receipt: { pubkey: unlock.pubkey } });
      await closed();
      await page.evaluate(() => (window as any).hidePanel());

      // ---- The next one, while the seller's service doesn't answer: it says so, in the panel's own letters, and is
      // tried again from there. The world hears nothing until it is over.
      await context.route(`${unlock.url}/**`, (route) => route.abort("connectionrefused"));
      await ask("b2", second.coordinate);
      expect(await ended()).toContain("Nothing was spent.");
      const font = (id: string) => panel.locator(id).evaluate((el) => getComputedStyle(el).fontFamily);
      expect(await font("#shop-done")).toBe(await font("#shop"));
      if (SHOTS) await page.locator("#panel").screenshot({ path: join(SHOTS, "buy-try-again.png") });
      await context.unroute(`${unlock.url}/**`);
      await press("#shop-again");
      await panel.locator('[data-shop="confirm"]').waitFor({ state: "visible" });
      expect(await inWorld().evaluate(() => (window as any).heard.some((m: any) => m.id === "b2" && m.t !== "asking"))).toBe(false);
      await press("#shop-yes");
      expect(await heard("b2", true)).toMatchObject({ t: "bought" });

      expect(await page.evaluate(() => (window as any).loads), "one panel, loaded once").toBe(1);
    } finally {
      await browser.close();
    }
  }, 300_000);

  type Step = "allow" | "post" | "buy" | "profile" | "look" | "follow" | "wallet" | "another world";
  const PAIRS: Step[][] = [
    ["allow", "post"],
    ["post", "allow"],
    ["allow", "buy"],
    ["buy", "allow"],
    ["profile", "post"],
    ["post", "profile"],
    ["look", "follow"],
    ["follow", "look"],
    // A yes in one world, and the first post in the next: the panel is the shell's, and is the same one in both.
    ["allow", "another world", "post"],
    ["post", "another world", "post"],
    ["allow", "another world", "allow"],
    ["look", "look"],
    // Not a world's question: the person opens their own wallet, from the client's menu.
    ["allow", "wallet"],
    ["post", "wallet"]
  ];

  /** What each step presses, in BitLogin's own panel. */
  const YES = { post: "#confirm-yes", buy: "#shop-yes", profile: "#confirm-yes", look: "#look-yes", follow: "#confirm-yes" } as const;

  /** Takes the steps on one page, never loading it again, and says what each came to. */
  const walk = async (page: Page, steps: Step[], follows: { list: unknown }) => {
    const panel = page.frameLocator("#panel");
    let at = "";
    const enter = async () => {
      at = await freshWorld();
      await page.evaluate((to) => (window as any).goTo(to), at);
      await expect.poll(() => page.frames().some((f) => f.url().startsWith(at))).toBe(true);
      // Signed in means signed in: the world knows them without being allowed.
      await inWorld().waitForFunction(() => (window as any).heard?.some((m: any) => m.t === "ready"), undefined, { timeout: 30_000 });
      await inWorld().evaluate(() => (window as any).ask("who", { t: "state" }));
      const state = (await (await inWorld().waitForFunction(() => (window as any).heard.find((m: any) => m.id === "who"), undefined, { timeout: 30_000 })).jsonValue()) as Record<string, unknown>;
      expect(state, `the world knows them: ${JSON.stringify(state)}`).toMatchObject({ unlocked: true });
    };
    const inWorld = () => page.frames().find((f) => f.url().startsWith(at))!;
    const show = () => page.evaluate((w) => (window as any).showPanel({ world: w }), at);
    const press = async (id: string) => {
      await panel.locator(id).waitFor({ state: "visible", timeout: 30_000 });
      await page.waitForTimeout(1000);
      await panel.locator(id).click();
    };
    const putAway = async () => {
      await page.waitForFunction(() => (window as any).said.some((m: any) => m.t === "close"), undefined, { timeout: 30_000 });
      await page.evaluate(() => (window as any).hidePanel());
    };
    const came: string[] = [];
    await enter();
    for (const [n, step] of steps.entries()) {
      if (step === "another world") {
        await enter();
        came.push(`${step}: entered`);
        continue;
      }
      if (step === "allow") {
        await show();
        await press("#allow");
        // Closed as allowed, or what the panel said instead.
        const allowed = await page.waitForFunction(() => (window as any).said.some((m: any) => m.t === "close" && m.allowed === true), undefined, { timeout: 15_000 }).then(() => true, () => false);
        came.push(`${step}: ${allowed ? "yes" : `failed (${(await panel.locator("#status").textContent())?.trim()})`}`);
        await page.evaluate(() => (window as any).hidePanel());
        continue;
      }
      if (step === "wallet") {
        await page.evaluate(() => (window as any).showPanel({ mode: "wallet" }));
        const opened = await panel.locator("#ecash").waitFor({ state: "visible", timeout: 30_000 }).then(() => true, () => false);
        came.push(`${step}: ${opened ? "yes" : `failed (${(await panel.locator("#status").textContent())?.trim()})`}`);
        await page.evaluate(() => (window as any).hidePanel());
        continue;
      }
      const id = `q${n}`;
      let message: Record<string, unknown>;
      if (step === "post") message = { t: "sign", event: { kind: 1, content: `hello ${n}`, tags: [] } };
      else if (step === "profile") message = { t: "propose", event: { kind: 0, content: JSON.stringify({ name: "Ada", about: crypto.randomUUID() }), tags: [] } };
      else if (step === "look") message = { t: "look", look: { head: "tall" } };
      else if (step === "follow") message = { t: "follow", list: follows.list, add: crypto.randomUUID().replaceAll("-", "").repeat(2) };
      else {
        const lamp = unlock.listing({ d: `lamp-${crypto.randomUUID()}`, priceSats: 500, title: "A lamp" });
        await publish(lamp.event);
        message = { t: "buy", listing: lamp.coordinate };
      }
      const said = (settled: boolean) =>
        inWorld()
          .waitForFunction(({ i, s }) => (window as any).heard.find((m: any) => m.id === i && (s ? m.t !== "asking" : true)), { i: id, s: settled }, { timeout: 30_000 })
          .then((h) => h.jsonValue() as Promise<Record<string, any>>);
      await inWorld().evaluate(({ i, m }) => (window as any).ask(i, m), { i: id, m: message });
      if ((await said(false)).t === "asking") {
        await show();
        if (step === "buy") {
          // The purchase opens, or the panel says why not.
          await panel.locator('[data-shop="confirm"], [data-shop="done"]').filter({ visible: true }).first().waitFor({ timeout: 30_000 });
          if (await panel.locator('[data-shop="done"]').isVisible()) {
            came.push(`${step}: failed (${(await panel.locator("#shop-done").textContent())?.trim()})`);
            await press("#shop-close");
            await page.evaluate(() => (window as any).hidePanel());
            continue;
          }
        }
        await press(YES[step]);
        const answer = await said(true);
        came.push(`${step}: ${answer.t === "signed" || answer.t === "bought" ? "yes" : `failed (${answer.t})`}`);
        if (step === "follow" && answer.event) follows.list = answer.event;
        await putAway();
      } else came.push(`${step}: ${(await said(true)).t === "signed" ? "yes" : "failed (refused with no question)"}`);
    }
    expect(await page.evaluate(() => (window as any).loads), "one panel, loaded once").toBe(1);
    return came;
  };
  const wanted = (steps: Step[]) => steps.map((step) => `${step}: ${step === "another world" ? "entered" : "yes"}`);

  /** A page at the shell, with the account made in its panel, and the panel put away. */
  const made = async (context: BrowserContext) => {
    context.setDefaultTimeout(60_000);
    const page = await context.newPage();
    await page.goto(`${shell}/`);
    await page.evaluate(() => (window as any).showPanel({ mode: "account" }));
    await page.waitForFunction(() => (window as any).said.some((m: any) => m.t === "ready"), undefined, { timeout: 60_000 });
    await signUp(page, "#account-slot");
    await page.frameLocator("#panel").locator("#account-slot bitlogin-auth .pubkey").first().waitFor({ timeout: 120_000 });
    await page.evaluate(() => (window as any).hidePanel());
    return page;
  };

  /** A wallet with 2000 pretend sats, or as many as said, made on BitLogin's own page. `another`: at a second mint. */
  const fundWallet = async (context: BrowserContext, mint: MockMint, sats = 2000, another = false) => {
    const own = await context.newPage();
    await own.goto(`${signIn}/connect/#wallet`);
    if (another) await own.locator("#ecash-go-mint").click();
    await own.locator('[data-ecash="setup"]').waitFor({ state: "visible" });
    await own.locator("#ecash-mint").fill(mint.url);
    await own.locator('#ecash-mint-form button[type="submit"]').click();
    await own.locator('[data-ecash="home"]').waitFor({ state: "visible" });
    await own.locator("#ecash-go-fund").click();
    if (another) await own.locator("#ecash-fund-mint").selectOption(mint.url);
    await own.locator("#ecash-fund-amount").fill(String(sats));
    await own.locator('#ecash-fund-form button[type="submit"]').click();
    await own.locator("#ecash-qr svg").waitFor();
    mint.payAllFunding();
    await own.locator("#ecash-note").filter({ hasText: `Added ${sats.toLocaleString("en")} sats` }).waitFor();
    await own.close();
  };

  it.each(["exactly 1,000 sats", "no wallet yet", "sats at two mints"] as const)("%s, and a thing for 1,000: \"Add sats\" has what is missing filled in, leads back to the purchase, and it is bought", async (holds) => {
    const mint = await startMockMint();
    const other = await startMockMint();
    const shop = await startMockUnlock({ invoice: (sats) => mint.invoice(sats), paid: (invoice) => mint.paid.includes(invoice) });
    selling = shop;
    const browser = await playwright!.chromium.launch({ channel: "chromium" });
    try {
      const context = await browser.newContext({ serviceWorkers: "block" });
      const page = await made(context);
      if (holds === "exactly 1,000 sats") await fundWallet(context, mint, 1000);
      // 1,300 in all, and only the 700 at the mint that pays can be used.
      if (holds === "sats at two mints") {
        await fundWallet(context, mint, 700);
        await fundWallet(context, other, 600, true);
      }
      const lamp = shop.listing({ d: "a-lamp-for-all", priceSats: 1000, title: "A lamp" });
      await publish(lamp.event);
      const at = await freshWorld();
      await page.evaluate((to) => (window as any).goTo(to), at);
      await expect.poll(() => page.frames().some((f) => f.url().startsWith(at)), { timeout: 30_000 }).toBe(true);
      const inWorld = () => page.frames().find((f) => f.url().startsWith(at))!;
      await inWorld().waitForFunction(() => (window as any).heard?.some((m: any) => m.t === "ready"));
      const heard = () => inWorld().evaluate(() => (window as any).heard.filter((m: any) => m.id === "full"));
      await inWorld().evaluate((l) => (window as any).ask("full", { t: "buy", listing: l }), lamp.coordinate);
      await expect.poll(async () => (await heard()).length, { timeout: 30_000 }).toBe(1);
      await page.evaluate((w) => (window as any).showPanel({ world: w }), at);
      const panel = page.frameLocator("#panel");
      const wide = holds === "no wallet yet" ? 340 : holds === "sats at two mints" ? 375 : 780;
      await page.locator("#panel").evaluate((el, w) => ((el as HTMLElement).style.width = `${w}px`), wide);
      const picture = async (name: string) => SHOTS && (await page.locator("#panel").screenshot({ path: join(SHOTS, `add-missing-${name}-${wide}.png`) }));
      const words = (id: string) => panel.locator(id).textContent();

      // ---- Too few: it says how many are missing, and offers no Pay.
      const add = panel.locator("#shop-wallet");
      await add.waitFor({ state: "visible", timeout: 60_000 });
      expect(await add.textContent()).toBe("Add sats");
      expect(await panel.locator("#shop-yes").isVisible()).toBe(false);
      expect(await words("#shop-short")).toBe(
        holds === "no wallet yet"
          ? 'You have no ecash wallet yet. Press "Add sats" to start one. This needs 1,000 sats and a little more for fees, and the exact sum is filled in there. Then you come back here.'
          : holds === "sats at two mints"
            ? `312 sats are missing. With fees this needs up to 1,012 sats, and you hold 700 sats at ${new URL(mint.url).host}.`
          : "12 sats are missing. With fees this needs up to 1,012 sats, and you hold 1,000 sats."
      );
      await picture("short");
      await page.waitForTimeout(1000);
      await add.click();
      if (holds === "no wallet yet") {
        await panel.locator('[data-ecash="setup"]').waitFor({ state: "visible" });
        expect(await words("#ecash-back")).toBe("Back to what you're buying");
        await panel.locator("#ecash-mint").fill(mint.url);
        await panel.locator('#ecash-mint-form button[type="submit"]').click();
      }
      // ---- The sum is filled in, from the mint's own answer, and said.
      const missing = holds === "no wallet yet" ? "1012" : holds === "sats at two mints" ? "312" : "12";
      const amount = panel.locator("#ecash-fund-amount");
      await expect.poll(() => amount.inputValue(), { timeout: 30_000 }).toBe(missing);
      expect(await words("#ecash-fund-why")).toBe(
        `A lamp needs 1,000 and up to 12 for sending. ${holds === "no wallet yet" ? "So 1,012 sats are missing." : holds === "sats at two mints" ? "You hold 700 there, so 312 sats are missing." : "You hold 1,000 there, so 12 sats are missing."} You can change the sum. What is left over stays yours.`
      );
      expect(await words("#ecash-back")).toBe("Back to what you're buying");
      await picture("sum");
      // Back with nothing added: the purchase again, still short, and nothing was said to the world.
      await panel.locator("#ecash-back").click();
      await add.waitFor({ state: "visible", timeout: 60_000 });
      expect(await heard()).toHaveLength(1);
      await page.waitForTimeout(1000);
      await add.click();
      await expect.poll(() => amount.inputValue(), { timeout: 30_000 }).toBe(missing);
      if (holds === "sats at two mints") {
        // Less than what is missing, by the person's own hand: back at the purchase, which says what is missing still.
        await amount.fill("100");
        await panel.locator('#ecash-fund-form button[type="submit"]').click();
        await panel.locator("#ecash-qr svg").waitFor();
        mint.payAllFunding();
        await panel.locator("#shop-short", { hasText: `212 sats are missing. With fees this needs up to 1,012 sats, and you hold 800 sats at ${new URL(mint.url).host}.` }).waitFor({ timeout: 60_000 });
        expect([await add.isVisible(), await add.textContent(), await panel.locator("#shop-yes").isVisible()]).toEqual([true, "Add sats", false]);
        await picture("still-short");
        await page.waitForTimeout(1000);
        await add.click();
        await expect.poll(() => amount.inputValue(), { timeout: 30_000 }).toBe("212");
      }
      await panel.locator('#ecash-fund-form button[type="submit"]').click();
      await panel.locator("#ecash-qr svg").waitFor();
      await picture("invoice");
      // The price runs out while they are away: the same order gets new invoices, and the old ones are never paid.
      const orders = () => [...shop.orders.values()].filter((o) => o.productCoordinate === lamp.coordinate);
      const invoices = () => orders().flatMap((o) => o.legs.map((leg) => leg.paymentRequest));
      const old = invoices();
      if (holds === "exactly 1,000 sats") shop.expire(orders()[0]!.orderId);

      // ---- Paid: back at the purchase by itself, which still waits for a press.
      mint.payAllFunding();
      const pay = panel.locator("#shop-yes");
      await pay.waitFor({ state: "visible", timeout: 60_000 });
      expect(await pay.textContent()).toBe("Pay 1,000 sats");
      expect(await add.isVisible()).toBe(false);
      expect(mint.paid, "nothing is paid without the press").toHaveLength(0);
      // The sum is what it was, so nothing is said of it.
      expect(await panel.locator("#shop-short").isVisible()).toBe(false);
      await picture("enough");
      await page.waitForTimeout(1200);
      await pay.click();
      await expect.poll(async () => (await heard()).at(-1), { timeout: 90_000 }).toMatchObject({ t: "bought", receipt: { pubkey: shop.pubkey } });
      expect(mint.paid).toHaveLength(2);
      // However often the person went for sats and came back, the shop has one order: a seller sees every one quoted.
      expect(orders().map((o) => o.state)).toEqual(["fulfilled"]);
      expect([...mint.paid].sort()).toEqual(invoices().sort());
      if (holds === "exactly 1,000 sats") expect(mint.paid.filter((paid) => old.includes(paid))).toEqual([]);
    } finally {
      selling = unlock;
      await browser.close();
      await shop.close();
      await mint.close();
      await other.close();
    }
  }, 300_000);

  it("a limit raised in the wallet, with the password asked for, on the way to more sats: back at the purchase, and it is bought", async () => {
    const mint = await startMockMint();
    const shop = await startMockUnlock({ invoice: (sats) => mint.invoice(sats), paid: (invoice) => mint.paid.includes(invoice) });
    selling = shop;
    const browser = await playwright!.chromium.launch({ channel: "chromium" });
    try {
      const context = await browser.newContext({ serviceWorkers: "block" });
      await made(context);
      const who = { ...lastMade };
      await fundWallet(context, mint);
      /** Asked from a new world, in BitLogin's own window. */
      const asks = async (d: string, priceSats: number) => {
        const listing = shop.listing({ d, priceSats, title: "A lamp" });
        await publish(listing.event);
        const at = await freshWorld();
        const world = await context.newPage();
        await world.goto(`${at}/`);
        await world.waitForFunction(() => (window as any).heard?.some((m: any) => m.t === "ready"));
        await world.evaluate((l) => (window as any).ask("s1", { t: "buy", listing: l }), listing.coordinate);
        const opened = context.waitForEvent("page");
        await world.evaluate((to) => void window.open(`${to}/connect/`, "bitlogin-connect", "popup"), signIn);
        const answers = () => world.evaluate(() => (window as any).heard.filter((m: any) => m.id === "s1" && m.t !== "asking"));
        return { listing, view: await opened, answers };
      };
      const press = async (view: Page, id: string) => {
        await view.locator(id).waitFor({ state: "visible", timeout: 60_000 });
        await view.waitForTimeout(1200);
        await view.locator(id).click();
      };
      // An earlier payment that hasn't ended holds 7 of the 2,000: the shop's own part is paid first, 5 sats and 2 for sending.
      mint.nextMelt = "cut";
      const first = await asks("a-lamp-on-its-way", 500);
      await press(first.view, "#shop-yes");
      await first.view.locator("#shop-done").filter({ hasText: "Your mint didn't say whether this was paid." }).waitFor({ timeout: 120_000 });
      await press(first.view, "#shop-close");
      // The purchase stopped there: the seller's part was never asked of the mint, and what it holds is all that waits.
      expect(mint.requests.filter((r) => r === "POST /v1/melt/bolt11")).toHaveLength(1);
      const holds = mint.heldSats();
      expect(holds).toBe(7);

      // So a thing for 1,975 can't be paid yet, though 2,000 are there and it needs 1,997 with sending: the purchase opens the whole wallet.
      const second = await asks("a-lamp-for-more", 1975);
      const view = second.view;
      const open = view.locator("#shop-wallet");
      await view.locator("#shop-yes, #shop-wallet").filter({ visible: true }).first().waitFor({ timeout: 60_000 });
      if (SHOTS) await view.screenshot({ path: join(SHOTS, "raised-limit-asked.png"), fullPage: true });
      expect(await view.locator("#shop-short").textContent()).toBe(`This needs up to 1,997 sats. Of the 2,000 you hold, ${holds} wait on an earlier payment. Ask again once that is settled.`);
      await open.filter({ hasText: "Open my wallet" }).waitFor({ state: "visible", timeout: 5000 });
      await press(view, "#shop-wallet");
      await view.locator('[data-ecash="home"]').waitFor({ state: "visible", timeout: 60_000 });
      expect(await view.locator("#ecash-back").textContent()).toBe("Back to what you're buying");
      // The limit is raised there, and the person says who they are.
      await view.locator("#ecash-limit-form button:enabled").waitFor({ timeout: 30_000 });
      await view.locator("#ecash-limit").selectOption("10000");
      await view.locator('#ecash-limit-form button[type="submit"]').click();
      await view.locator("#prove").waitFor({ state: "visible", timeout: 30_000 });
      await view.locator("#prove-name").fill(who.name);
      await view.locator("#prove-password").fill(who.password);
      await view.locator('#prove-form button[type="submit"]').click();
      await view.locator("#ecash-limit-note").filter({ hasText: "at most 10,000 sats" }).waitFor({ timeout: 60_000 });
      expect(await second.answers(), "the world still waits").toEqual([]);
      // More sats, and back.
      await view.locator("#ecash-go-fund").click();
      await view.locator("#ecash-fund-amount").fill("1500");
      await view.locator('#ecash-fund-form button[type="submit"]').click();
      await view.locator("#ecash-qr svg").waitFor();
      mint.payAllFunding();
      await view.locator("#ecash-note").filter({ hasText: "Added 1,500 sats" }).waitFor({ timeout: 60_000 });
      expect(await view.locator("#ecash-back").textContent()).toBe("Back to what you're buying");
      await view.locator("#ecash-back").click();
      await view.locator("#shop-yes").filter({ hasText: "Pay 1,975 sats" }).waitFor({ state: "visible", timeout: 60_000 });
      expect(await second.answers()).toEqual([]);
      expect(mint.paid, "nothing is paid without the press").toEqual([]);
      await press(view, "#shop-yes");
      await expect.poll(async () => (await second.answers()).at(-1), { timeout: 90_000 }).toMatchObject({ t: "bought", receipt: { pubkey: shop.pubkey } });
      const orders = [...shop.orders.values()].filter((o) => o.productCoordinate === second.listing.coordinate);
      expect(orders.map((o) => o.state)).toEqual(["fulfilled"]);
      expect([...mint.paid].sort()).toEqual(orders[0]!.legs.map((leg) => leg.paymentRequest).sort());
    } finally {
      selling = unlock;
      await browser.close();
      await shop.close();
      await mint.close();
    }
  }, 300_000);

  it("once the site has stopped waiting, Pay goes away by itself; and back from \"Add sats\" too late, the sats are here and nothing is asked of the shop", async () => {
    const mint = await startMockMint();
    const shop = await startMockUnlock({ invoice: (sats) => mint.invoice(sats), paid: (invoice) => mint.paid.includes(invoice) });
    selling = shop;
    const browser = await playwright!.chromium.launch({ channel: "chromium" });
    try {
      const context = await browser.newContext({ serviceWorkers: "block" });
      const page = await made(context);
      await fundWallet(context, mint, 1000);
      const lamp = shop.listing({ d: "a-lamp-too-late", priceSats: 500, title: "A lamp" });
      const chair = shop.listing({ d: "a-chair-too-late", priceSats: 1000, title: "A chair" });
      await publish(lamp.event);
      await publish(chair.event);
      const at = await freshWorld();
      await page.evaluate((to) => (window as any).goTo(to), at);
      await expect.poll(() => page.frames().some((f) => f.url().startsWith(at)), { timeout: 30_000 }).toBe(true);
      const inWorld = () => page.frames().find((f) => f.url().startsWith(at))!;
      await inWorld().waitForFunction(() => (window as any).heard?.some((m: any) => m.t === "ready"));
      const panel = page.frameLocator("#panel");
      const heard = (id: string) => inWorld().evaluate((i) => (window as any).heard.filter((m: any) => m.id === i).map((m: any) => m.t), id);
      const ask = async (id: string, listing: string) => {
        await inWorld().evaluate(({ i, l }) => (window as any).ask(i, { t: "buy", listing: l }), { i: id, l: listing });
        await expect.poll(() => heard(id), { timeout: 30_000 }).toEqual(["asking"]);
        await page.evaluate((w) => (window as any).showPanel({ world: w }), at);
      };
      /** The panel's clock, five minutes on from the true one, or true again. Its timers run as ever. */
      const clock = (ahead: number) =>
        page.frames().find((f) => new URL(f.url()).pathname === "/connect/panel/")!.evaluate((ms) => {
          const w = window as any;
          w.trueNow ??= Date.now.bind(Date);
          Date.now = () => w.trueNow() + ms;
        }, ahead);
      const picture = async (name: string) => {
        if (!SHOTS) return;
        const width = (to: string) => page.evaluate((w) => { const { style } = document.getElementById("panel")!; const was = style.width; style.width = w; return was; }, to);
        await page.locator("#panel").screenshot({ path: join(SHOTS, `too-late-${name}.png`) });
        const was = await width("355px");
        await expect.poll(() => panel.locator("body").evaluate(() => window.innerWidth), { timeout: 10_000 }).toBe(355);
        await page.locator("#panel").screenshot({ path: join(SHOTS, `too-late-${name}-355.png`) });
        await width(was);
      };
      /**
       * The same world, opened again. A site may put two purchases a minute to the person (ASK_LIMITS). Truly, minutes
       * go by before a site has stopped waiting; here the panel's clock is only set on, so the count starts anew.
       */
      const reopened = async () => {
        await inWorld().evaluate(() => void ((window as any).before = true));
        await page.evaluate((to) => (window as any).goTo(to), at);
        await expect.poll(() => inWorld()?.evaluate(() => !(window as any).before && !!(window as any).heard?.some((m: any) => m.t === "ready")).catch(() => false), { timeout: 30_000 }).toBe(true);
      };
      const ends = async (words: string) => {
        await panel.locator("#shop-done", { hasText: words }).waitFor({ state: "visible", timeout: 30_000 });
        expect(await panel.locator("#shop-done").textContent()).toBe(words);
        expect([await panel.locator("#shop-yes").isVisible(), await panel.locator("#shop-again").isVisible(), await panel.locator("#shop-close").isVisible()]).toEqual([false, false, true]);
      };

      // ---- Read for too long: no press, and Pay goes.
      await ask("read", lamp.coordinate);
      await panel.locator("#shop-yes", { hasText: "Pay 500 sats" }).waitFor({ state: "visible", timeout: 60_000 });
      await clock(5 * 60_000);
      await ends("The site has stopped waiting, so nothing was paid just now. Go back to it and press Buy again.");
      await picture("read");
      await panel.locator("#shop-close").click();
      await expect.poll(() => heard("read"), { timeout: 30_000 }).toEqual(["asking", "refused"]);
      await clock(0);
      await page.evaluate(() => (window as any).hidePanel());

      // ---- Some of it was paid in another browser, then all of it: never "buy again", and the next Buy is that same order.
      const lamps = () => [...shop.orders.values()].filter((o) => o.productCoordinate === lamp.coordinate);
      expect(lamps()).toHaveLength(1);
      const { orderId, legs } = lamps()[0]!;
      const tooLate = async (id: string, offers: string | RegExp, words: string) => {
        await ask(id, lamp.coordinate);
        await panel.locator("#shop-yes", { hasText: offers }).waitFor({ state: "visible", timeout: 60_000 });
        await clock(5 * 60_000);
        await ends(words);
        await picture(id);
        await panel.locator("#shop-close").click();
        await expect.poll(() => heard(id), { timeout: 30_000 }).toEqual(["asking", "refused"]);
        await clock(0);
        await page.evaluate(() => (window as any).hidePanel());
      };
      legs[0]!.status = "settled";
      await tooLate("part", /^Pay the [\d,]+ sats? that is left$/u, "The site has stopped waiting. What you paid before still counts: go back to it and press Buy to pay the rest.");
      for (const leg of legs) leg.status = "settled";
      await reopened();
      await tooLate("whole", "Finish, nothing more to pay", "You've already paid for this. The site has stopped waiting, so go back to it and press Buy again. You won't pay twice.");
      await ask("finish", lamp.coordinate);
      await panel.locator("#shop-yes", { hasText: "Finish, nothing more to pay" }).waitFor({ state: "visible", timeout: 60_000 });
      await page.waitForTimeout(1200);
      await panel.locator("#shop-yes").click();
      await expect.poll(() => heard("finish"), { timeout: 60_000 }).toEqual(["asking", "bought"]);
      expect([lamps().map((o) => [o.orderId, o.state]), mint.paid], "the same order, and nothing more was paid").toEqual([[[orderId, "fulfilled"]], []]);
      await page.evaluate(() => (window as any).hidePanel());

      // ---- Too long at the wallet: the sats arrive, and the shop isn't asked again.
      await reopened();
      await ask("added", chair.coordinate);
      const add = panel.locator("#shop-wallet");
      await add.waitFor({ state: "visible", timeout: 60_000 });
      await page.waitForTimeout(1000);
      await add.click();
      await expect.poll(() => panel.locator("#ecash-fund-amount").inputValue(), { timeout: 30_000 }).toBe("12");
      await panel.locator('#ecash-fund-form button[type="submit"]').click();
      await panel.locator("#ecash-qr svg").waitFor();
      const before = JSON.stringify([...shop.orders.values()]);
      await clock(5 * 60_000);
      mint.payAllFunding();
      await ends("Your sats are here. The site has stopped waiting, so go back to it and press Buy again.");
      await picture("added");
      expect(JSON.stringify([...shop.orders.values()]), "nothing was asked of the shop").toBe(before);
      expect(mint.paid, "nothing was paid").toEqual([]);
      await panel.locator("#shop-close").click();
      await expect.poll(() => heard("added"), { timeout: 30_000 }).toEqual(["asking", "refused"]);
      await clock(0);
      await page.evaluate(() => (window as any).hidePanel());

      // ---- Asked again: the sats are there, and it is bought.
      await ask("again", chair.coordinate);
      await panel.locator("#shop-yes", { hasText: "Pay 1,000 sats" }).waitFor({ state: "visible", timeout: 60_000 });
      await page.waitForTimeout(1200);
      await panel.locator("#shop-yes").click();
      await expect.poll(() => heard("again"), { timeout: 90_000 }).toEqual(["asking", "bought"]);
      expect(mint.paid).toHaveLength(2);
    } finally {
      selling = unlock;
      await browser.close();
      await shop.close();
      await mint.close();
    }
  }, 300_000);

  it("\"Add sats\" on a phone: the invoice opens in a wallet app there; on a computer only the code and the copy are offered", async () => {
    const mint = await startMockMint();
    const browser = await playwright!.chromium.launch({ channel: "chromium" });
    try {
      for (const phone of [true, false]) {
        const context = await browser.newContext({ serviceWorkers: "block", viewport: { width: 390, height: 844 }, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
        await made(context);
        const own = await context.newPage();
        await own.goto(`${signIn}/connect/#wallet`);
        await own.locator('[data-ecash="setup"]').waitFor({ state: "visible" });
        await own.locator("#ecash-mint").fill(mint.url);
        await own.locator('#ecash-mint-form button[type="submit"]').click();
        await own.locator("#ecash-go-fund").click();
        await own.locator("#ecash-fund-amount").fill("510");
        await own.locator('#ecash-fund-form button[type="submit"]').click();
        await own.locator("#ecash-qr svg").waitFor();
        const open = own.locator("#ecash-invoice-open");
        expect(await open.isVisible(), phone ? "a phone" : "a computer").toBe(phone);
        expect(await own.locator("#ecash-invoice-copy").isVisible()).toBe(true);
        if (phone) {
          expect(await open.getAttribute("href")).toBe(`lightning:${await own.locator("#ecash-invoice-text").textContent()}`);
          if (SHOTS) await own.screenshot({ path: join(SHOTS, "add-sats-phone-390.png"), fullPage: true });
        }
        await context.close();
      }
    } finally {
      await browser.close();
      await mint.close();
    }
  }, 300_000);

  it("an invoice as long as a real one: its code whole and square on a low, narrow screen, with the words around it", async () => {
    const mint = await startMockMint({ invoiceChars: 330 });
    const browser = await playwright!.chromium.launch({ channel: "chromium" });
    try {
      const context = await browser.newContext({ serviceWorkers: "block", viewport: { width: 340, height: 560 } });
      await made(context);
      const own = await context.newPage();
      await own.goto(`${signIn}/connect/#wallet`);
      await own.locator('[data-ecash="setup"]').waitFor({ state: "visible" });
      await own.locator("#ecash-mint").fill(mint.url);
      await own.locator('#ecash-mint-form button[type="submit"]').click();
      await own.locator("#ecash-go-fund").click();
      await own.locator("#ecash-fund-amount").fill("510");
      await own.locator('#ecash-fund-form button[type="submit"]').click();
      const code = own.locator("#ecash-qr svg");
      await code.waitFor();
      const invoice = (await own.locator("#ecash-invoice-text").textContent())!;
      expect(invoice).toHaveLength(330);
      // What stands on the page reads back as this very invoice.
      expect(readQr(squaresOf(await code.evaluate((svg) => svg.outerHTML))).text).toBe(`LIGHTNING:${invoice.toUpperCase()}`);
      await code.evaluate((svg) => svg.scrollIntoView({ block: "center" }));
      const at = (await code.boundingBox())!;
      if (SHOTS) {
        await own.screenshot({ path: join(SHOTS, "invoice-long-340x560.png") });
        await own.locator("#ecash-invoice").screenshot({ path: join(SHOTS, "invoice-long-340-whole.png") });
      }
      expect(Math.abs(at.width - at.height)).toBeLessThan(1);
      // As wide as its box and in capitals: over three and a half points to a square, so that a camera can tell them apart.
      const squares = await code.evaluate((svg) => (svg as SVGSVGElement).viewBox.baseVal.width);
      expect(at.width / squares, `${squares} squares`).toBeGreaterThan(3.5);
      expect(at.x >= 0 && at.x + at.width <= 340 && at.y >= 0 && at.y + at.height <= 560, JSON.stringify(at)).toBe(true);
      expect(await own.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(340);
    } finally {
      await browser.close();
      await mint.close();
    }
  }, 120_000);

  it("sats added by invoice arrive though the page was closed, or asleep, while it was paid", async () => {
    const mint = await startMockMint();
    const browser = await playwright!.chromium.launch({ channel: "chromium" });
    try {
      const context = await browser.newContext({ serviceWorkers: "block", viewport: { width: 390, height: 844 } });
      await made(context);
      const total = (page: Page) => page.locator("#ecash-total").textContent();
      const asksFor = async (page: Page, sats: number) => {
        await page.locator("#ecash-go-fund").click();
        await page.locator("#ecash-fund-amount").fill(String(sats));
        await page.locator('#ecash-fund-form button[type="submit"]').click();
        await page.locator("#ecash-qr svg").waitFor();
      };
      // ---- Closed before it is paid.
      const own = await context.newPage();
      await own.goto(`${signIn}/connect/#wallet`);
      await own.locator('[data-ecash="setup"]').waitFor({ state: "visible" });
      await own.locator("#ecash-mint").fill(mint.url);
      await own.locator('#ecash-mint-form button[type="submit"]').click();
      await own.locator('[data-ecash="home"]').waitFor({ state: "visible" });
      await asksFor(own, 1000);
      // Only this browser knows of the invoice: said before they leave.
      await own.getByText("You can leave this page. Once it's paid, open your BitLogin wallet in this browser again, and the sats arrive. Only this browser can collect them, so don't clear its data before then. In a private window, keep this page open.").waitFor();
      if (SHOTS) await own.screenshot({ path: join(SHOTS, "invoice-leave.png") });
      await own.close();
      mint.payAllFunding();
      const back = await context.newPage();
      await back.goto(`${signIn}/connect/#wallet`);
      await back.locator("#ecash-arrived").filter({ hasText: /^1,000 sats arrived\.$/u }).waitFor();
      expect(await total(back)).toBe("1,000");
      if (SHOTS) await back.screenshot({ path: join(SHOTS, "sats-arrived.png") });

      // ---- Put to sleep with the invoice on screen, past its end by its own clock, and paid meanwhile.
      await asksFor(back, 500);
      const cdp = await context.newCDPSession(back);
      await cdp.send("Page.setWebLifecycleState", { state: "frozen" });
      mint.payAllFunding();
      await new Promise((done) => setTimeout(done, 3000));
      // Its network isn't there yet when it wakes: the first asking fails, and it is asked again.
      let failing = true;
      await context.route((url) => url.href.startsWith(mint.url), (route) => (failing ? route.abort() : route.continue()));
      await cdp.send("Page.setWebLifecycleState", { state: "active" });
      await back.waitForTimeout(3000);
      failing = false;
      await back.locator("#ecash-note").filter({ hasText: /^Added 500 sats/u }).waitFor();
      expect(await total(back)).toBe("1,500");

      // ---- Elsewhere in the wallet, with the page in the background: taken when it comes back to the front.
      await asksFor(back, 200);
      await back.locator("#ecash-back").click();
      await back.locator('[data-ecash="home"]').waitFor({ state: "visible" });
      mint.payAllFunding();
      await back.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
      await back.locator("#ecash-arrived").filter({ hasText: /^200 sats arrived\.$/u }).waitFor();
      expect(await total(back)).toBe("1,700");
    } finally {
      await browser.close();
      await mint.close();
    }
  }, 240_000);

  it("back after an invoice's end, paid meanwhile, with two asking at once: never said to have run out, and added once", async () => {
    const mint = await startMockMint();
    const browser = await playwright!.chromium.launch({ channel: "chromium" });
    try {
      const context = await browser.newContext({ serviceWorkers: "block" });
      await made(context);
      const own = await context.newPage();
      // The page's clock can be put forward, and every word its two lines ever say is kept.
      await own.addInitScript(() => {
        const real = Date.now.bind(Date);
        const w = window as any;
        w.ahead = 0;
        Date.now = () => real() + w.ahead;
        w.said = [];
        document.addEventListener("DOMContentLoaded", () => {
          for (const id of ["ecash-fund-status", "ecash-arrived", "ecash-note"]) {
            const line = document.getElementById(id)!;
            new MutationObserver(() => w.said.push(line.textContent)).observe(line, { childList: true, characterData: true, subtree: true });
          }
        });
      });
      await own.goto(`${signIn}/connect/#wallet`);
      await own.locator('[data-ecash="setup"]').waitFor({ state: "visible" });
      await own.locator("#ecash-mint").fill(mint.url);
      await own.locator('#ecash-mint-form button[type="submit"]').click();
      await own.locator('[data-ecash="home"]').waitFor({ state: "visible" });
      await own.locator("#ecash-go-fund").click();
      await own.locator("#ecash-fund-amount").fill("1000");
      await own.locator('#ecash-fund-form button[type="submit"]').click();
      await own.locator("#ecash-qr svg").waitFor();

      // Out of sight: the invoice screen asks nothing. Its look of a moment ago is let finish.
      await own.evaluate(() => (document.documentElement.dataset.panelHidden = "1"));
      await own.waitForTimeout(2000);
      mint.payAllFunding();
      // Back after its end. The page's own look goes first, and its answer is held while the screen asks too.
      let go = () => {};
      const answer = new Promise<void>((done) => (go = done));
      let asked = 0;
      const reached = new Promise<void>((there) => {
        void context.route(/\/v1\/mint\/quote\/bolt11\/[^/]+$/u, async (route) => {
          asked++;
          there();
          await answer;
          await route.continue();
        });
      });
      await own.evaluate(() => {
        (window as any).ahead = 3600_000;
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await reached;
      await own.evaluate(() => delete document.documentElement.dataset.panelHidden);
      await own.waitForTimeout(3500);
      expect(asked, "the screen waits for the look under way").toBe(1);
      expect(await own.locator('[data-ecash="fund"]').isVisible()).toBe(true);
      go();
      await own.locator('[data-ecash="home"]').waitFor({ state: "visible" });
      await own.locator("#ecash-note").filter({ hasText: /^Added 1,000 sats/u }).waitFor();
      expect(await own.locator("#ecash-total").textContent()).toBe("1,000");
      await own.waitForTimeout(2500);
      const said: string[] = await own.evaluate(() => (window as any).said);
      expect(said.filter((line) => /ran out|Nothing was added/u.test(line))).toEqual([]);
      expect(said.filter((line) => /arrived/u.test(line)), "said as added, and not a second time as arrived").toEqual([]);
      expect(await own.locator("#ecash-total").textContent()).toBe("1,000");
    } finally {
      await browser.close();
      await mint.close();
    }
  }, 240_000);

  it.each([
    ["collected by itself", "static"],
    ["its listing withdrawn since, a provider's work to start: at a press, which says so", "execution"]
  ] as const)("every part paid and the page closed before the receipt came: %s, and nothing more is paid", async (_how, mode) => {
    const mint = await startMockMint();
    const shop = await startMockUnlock({ invoice: (sats) => mint.invoice(sats), paid: (invoice) => mint.paid.includes(invoice) });
    selling = shop;
    const browser = await playwright!.chromium.launch({ channel: "chromium" });
    try {
      const context = await browser.newContext({ serviceWorkers: "block" });
      const page = await made(context);
      await fundWallet(context, mint);
      const lamp = shop.listing({ d: "a-lamp-all-paid", priceSats: 500, title: "A lamp", mode });
      await publish(lamp.event);
      const at = await freshWorld();
      await page.evaluate((to) => (window as any).goTo(to), at);
      await expect.poll(() => page.frames().some((f) => f.url().startsWith(at)), { timeout: 30_000 }).toBe(true);
      const inWorld = () => page.frames().find((f) => f.url().startsWith(at))!;
      await inWorld().waitForFunction(() => (window as any).heard?.some((m: any) => m.t === "ready"));
      await inWorld().evaluate((l) => (window as any).ask("p1", { t: "buy", listing: l }), lamp.coordinate);
      await expect.poll(() => inWorld().evaluate(() => (window as any).heard.filter((m: any) => m.id === "p1").map((m: any) => m.t)), { timeout: 30_000 }).toEqual(["asking"]);
      // The receipt is asked for, and never comes: the page is closed first.
      const asked = new Promise<void>((there) => void context.route(/\/v1\/orders\/[^/]+\/unlock$/u, () => there()));
      await page.evaluate((w) => (window as any).showPanel({ world: w }), at);
      const panel = page.frameLocator("#panel");
      await askedToPay(panel).waitFor({ state: "visible" });
      // The most it can cost stands beside the price: what the mint keeps ready for each of the two parts.
      expect(await panel.locator("#shop-foot #shop-fees").innerText()).toBe("and at most 7 in fees");
      await page.waitForTimeout(1200);
      await panel.locator("#shop-yes").click();
      await asked;
      const order = [...shop.orders.values()].find((o) => o.productCoordinate === lamp.coordinate)!;
      expect(mint.paid).toHaveLength(order.legs.length);
      await page.close();
      await context.unroute(/\/v1\/orders\/[^/]+\/unlock$/u);

      const unlocks = () => shop.requests.filter((r) => r.endsWith("/unlock")).length;
      const later = await context.newPage();
      if (mode === "execution") {
        shop.withdraw(lamp.coordinate);
        await publish(lamp.seller.signEvent({ kind: 30078, created_at: lamp.event.created_at + 1, content: lamp.event.content, tags: lamp.event.tags.map((t) => (t[0] === "status" ? ["status", "withdrawn"] : t)) }));
        const looked = later.waitForResponse((r) => /\/v1\/orders\/[^/]+$/u.test(r.url()) && r.request().method() === "GET");
        await later.goto(`${signIn}/connect/#purchases`);
        await looked;
        await later.waitForTimeout(2000);
        expect(unlocks(), "no work is started by itself").toBe(0);
        await later.locator("#library-open li").filter({ hasText: "A lamp" }).getByRole("button", { name: "Finish" }).click();
        const yes = later.locator("#shop-collect-yes");
        await yes.waitFor({ state: "visible" });
        expect(await yes.innerText()).toBe("Finish, nothing more to pay");
        expect(await later.locator("#shop-collect-words").innerText()).toBe("This starts the work you paid for.");
        if (SHOTS) await later.screenshot({ path: join(SHOTS, "finish-paid.png") });
        await later.waitForTimeout(1200);
        expect(unlocks()).toBe(0);
        await yes.click();
      } else await later.goto(`${signIn}/connect/#purchases`);
      await later.locator("#library-list li").filter({ hasText: "A lamp" }).waitFor({ timeout: 60_000 });
      await expect.poll(() => later.locator("#library-open li").count(), { timeout: 30_000 }).toBe(0);
      expect(order.state).toBe("fulfilled");
      expect(mint.paid, "nothing more was paid").toHaveLength(order.legs.length);
    } finally {
      selling = unlock;
      await browser.close();
      await shop.close();
      await mint.close();
    }
  }, 300_000);

  it("a part that was paid and not counted, whose invoice was then replaced: it is never offered again, and the rest is paid once it counts", async () => {
    const mint = await startMockMint();
    /** The invoices the service sees as paid: at first none, though the mint paid one. */
    const counted = new Set<string>();
    const shop = await startMockUnlock({ invoice: (sats) => mint.invoice(sats), paid: (invoice) => counted.has(invoice) });
    selling = shop;
    const browser = await playwright!.chromium.launch({ channel: "chromium" });
    try {
      const context = await browser.newContext({ serviceWorkers: "block" });
      const page = await made(context);
      await fundWallet(context, mint);
      const lamp = shop.listing({ d: "a-lamp-uncounted", priceSats: 500, title: "A lamp" });
      await publish(lamp.event);
      const at = await freshWorld();
      await page.evaluate((to) => (window as any).goTo(to), at);
      await expect.poll(() => page.frames().some((f) => f.url().startsWith(at)), { timeout: 30_000 }).toBe(true);
      const inWorld = () => page.frames().find((f) => f.url().startsWith(at))!;
      await inWorld().waitForFunction(() => (window as any).heard?.some((m: any) => m.t === "ready"));
      const heard = (id: string) => inWorld().evaluate((i) => (window as any).heard.filter((m: any) => m.id === i).map((m: any) => m.t), id);
      await inWorld().evaluate((l) => (window as any).ask("p1", { t: "buy", listing: l }), lamp.coordinate);
      await expect.poll(() => heard("p1"), { timeout: 30_000 }).toEqual(["asking"]);
      await page.evaluate((w) => (window as any).showPanel({ world: w }), at);
      const panel = page.frameLocator("#panel");
      await askedToPay(panel).waitFor({ state: "visible" });
      await page.waitForTimeout(1200);
      await panel.locator("#shop-yes").click();
      await panel.locator("#shop-done").filter({ hasText: "of this was paid" }).waitFor({ timeout: 90_000 });
      await page.waitForTimeout(1200);
      await panel.locator("#shop-close").click();
      await expect.poll(() => heard("p1"), { timeout: 30_000 }).toEqual(["asking", "unconfirmed"]);
      expect(mint.paid).toHaveLength(1);
      const order = [...shop.orders.values()].find((o) => o.productCoordinate === lamp.coordinate)!;

      // ---- Its invoices run out and are replaced. Purchases says it was paid already, and offers no Pay.
      shop.expire(order.orderId);
      const later = await context.newPage();
      const finish = async () => {
        await later.goto("about:blank");
        await later.goto(`${signIn}/connect/#purchases`);
        await later.locator("#library-open li").filter({ hasText: "A lamp" }).getByRole("button", { name: "Finish" }).click();
      };
      await finish();
      await later.locator("#shop-done").filter({ hasText: "You've already paid" }).waitFor({ timeout: 60_000 });
      expect(await later.locator("#shop-yes").isVisible()).toBe(false);
      const fee = order.legs.find((leg) => leg.role === "bitunlock")!;
      expect(mint.paid, "the invoice is a new one").not.toContain(fee.paymentRequest);
      expect(mint.paid, "and nothing more was paid").toHaveLength(1);

      // ---- The service counts it after all: only the rest is asked for, and paid.
      counted.add(fee.paymentRequest);
      const rest = order.legs.find((leg) => leg !== fee)!;
      await finish();
      await later.locator("#shop-yes").filter({ hasText: "that is left" }).waitFor({ state: "visible", timeout: 60_000 });
      await later.waitForTimeout(1200);
      await later.locator("#shop-yes").click();
      await expect.poll(() => mint.paid.length, { timeout: 60_000 }).toBe(2);
      expect(mint.paid[1]).toBe(rest.paymentRequest);
      counted.add(rest.paymentRequest);
      await later.locator("#library-list li").filter({ hasText: "A lamp" }).waitFor({ timeout: 60_000 });
      expect([...shop.orders.values()].filter((o) => o.productCoordinate === lamp.coordinate).map((o) => o.state)).toEqual(["fulfilled"]);
    } finally {
      selling = unlock;
      await browser.close();
      await shop.close();
      await mint.close();
    }
  }, 300_000);

  it.each(["the panel", "BitLogin's window"] as const)("a mint that doesn't say whether it paid, in %s: the purchase is kept, a second press makes no second order, and a late payment is counted", async (where) => {
    const mint = await startMockMint();
    const shop = await startMockUnlock({ invoice: (sats) => mint.invoice(sats), paid: (invoice) => mint.paid.includes(invoice) });
    selling = shop;
    const browser = await playwright!.chromium.launch({ channel: "chromium" });
    try {
      const context = await browser.newContext({ serviceWorkers: "block" });
      const shellTab = await made(context);

      await fundWallet(context, mint);

      // ---- A world that asks to buy, in the shell or in a tab of its own.
      const lamp = shop.listing({ d: "a-lamp", priceSats: 500, title: "A lamp" });
      await publish(lamp.event);
      const at = await freshWorld();
      const inPanel = where === "the panel";
      const page = inPanel ? shellTab : await context.newPage();
      if (inPanel) await page.evaluate((to) => (window as any).goTo(to), at);
      else await page.goto(`${at}/`);
      await expect.poll(() => page.frames().some((f) => f.url().startsWith(at)), { timeout: 30_000 }).toBe(true);
      const inWorld = () => page.frames().find((f) => f.url().startsWith(at))!;
      await inWorld().waitForFunction(() => (window as any).heard?.some((m: any) => m.t === "ready"));
      const answer = async (id: string, settled: boolean) =>
        (await inWorld().waitForFunction(({ i, s }) => (window as any).heard.find((m: any) => m.id === i && (m.t !== "asking") === s), { i: id, s: settled })).jsonValue() as Promise<Record<string, any>>;
      /** Asks, and gives BitLogin's own page for it, with the purchase open. */
      const ask = async (id: string): Promise<Page | FrameLocator> => {
        await inWorld().evaluate(({ i, l }) => (window as any).ask(i, { t: "buy", listing: l }), { i: id, l: lamp.coordinate });
        await answer(id, false);
        let view: Page | FrameLocator;
        if (inPanel) {
          await page.evaluate((w) => (window as any).showPanel({ world: w }), at);
          view = page.frameLocator("#panel");
        } else {
          const opened = context.waitForEvent("page");
          await page.evaluate((to) => void window.open(`${to}/connect/`, "bitlogin-connect", "popup"), signIn);
          view = await opened;
        }
        await view.locator('[data-shop="confirm"], [data-shop="done"]').filter({ visible: true }).first().waitFor();
        return view;
      };
      /** Past the first 0.9 s, in which a press is ignored. */
      const press = async (view: Page | FrameLocator, id: string) => {
        await view.locator(id).waitFor({ state: "visible" });
        await page.waitForTimeout(1200);
        await view.locator(id).click();
      };
      const orders = () => [...shop.orders.values()].filter((o) => o.productCoordinate === lamp.coordinate);
      /** Pays, is told it isn't known, closes: and the world hears "unconfirmed", with the order, never "no". */
      const paysUnclear = async (id: string) => {
        const view = await ask(id);
        await press(view, "#shop-yes");
        await view.locator("#shop-done").filter({ hasText: "Your mint didn't say whether this was paid. Don't pay for it again now." }).waitFor({ timeout: 120_000 });
        expect(await view.locator("#shop-again").isVisible(), "nothing offers to try again").toBe(false);
        if (SHOTS) await view.locator("#shop").screenshot({ path: join(SHOTS, `unclear-${inPanel ? "panel" : "window"}-${id}.png`) });
        await press(view, "#shop-close");
        expect(await answer(id, true)).toMatchObject({ t: "unconfirmed", order: orders()[0]!.orderId });
        if (inPanel) {
          await page.waitForFunction(() => (window as any).said.some((m: any) => m.t === "close"));
          await page.evaluate(() => (window as any).hidePanel());
        } else await expect.poll(() => (view as Page).isClosed(), { timeout: 30_000 }).toBe(true);
      };

      // ---- The first payment gets no answer: the line held open in the panel, dropped in the window.
      mint.nextMelt = inPanel ? "silent" : "cut";
      await paysUnclear("b1");
      expect(orders()).toHaveLength(1);
      expect(mint.paid, "still on its way").toEqual([]);

      // ---- Asked for again while it is on its way, its invoice run out: the mint is asked first, so the service isn't
      // asked to look, no invoice is replaced, and nothing is offered. The world hears that it isn't known, never "no".
      shop.expire(orders()[0]!.orderId);
      const before = shop.requests.length;
      const waiting = await ask("b2");
      await waiting.locator("#shop-done").filter({ hasText: "Your mint is still sending a payment of" }).waitFor({ timeout: 60_000 });
      expect(await waiting.locator("#shop-yes").isVisible()).toBe(false);
      expect(await waiting.locator("#shop-done").innerText()).toContain("write to the seller");
      expect(shop.requests.slice(before).some((r) => r.endsWith("/refresh"))).toBe(false);
      await press(waiting, "#shop-close");
      expect(await answer("b2", true)).toMatchObject({ t: "unconfirmed", order: orders()[0]!.orderId });
      if (inPanel) await page.evaluate(() => (window as any).hidePanel());
      expect(orders(), "no second order").toHaveLength(1);
      expect(shop.requests.filter((r) => r === "POST /v1/quotes"), "no second one was asked for").toHaveLength(1);
      expect(mint.paid).toEqual([]);

      // ---- It arrives late. Purchases lists it as not finished, counts it, and asks for the rest alone.
      mint.settlePending();
      expect(mint.paid).toHaveLength(1);
      const later = await context.newPage();
      await later.goto(`${signIn}/connect/#purchases`);
      await later.locator("#library-open li").filter({ hasText: "A lamp" }).getByRole("button", { name: "Finish" }).click();
      await later.locator("#shop-yes").filter({ hasText: "that is left" }).waitFor({ state: "visible" });
      await press(later, "#shop-yes");
      await later.locator("#library-list li").filter({ hasText: "A lamp" }).waitFor({ timeout: 60_000 });
      await expect.poll(() => later.locator("#library-open li").count(), { timeout: 30_000 }).toBe(0);

      // ---- One order, each of its parts paid once.
      expect(orders().map((o) => o.state)).toEqual(["fulfilled"]);
      expect([...mint.paid].sort()).toEqual(orders()[0]!.legs.map((leg) => leg.paymentRequest).sort());
    } finally {
      selling = unlock;
      await browser.close();
      await shop.close();
      await mint.close();
    }
  }, 420_000);

  const FINISHING = "Finishing your payment, then signing you out.";
  /** A world asks to buy a new listing, in BitLogin's own window. The mint's answer to the payment waits for `answer`. */
  /** `notAs`: several accounts are kept, so a new site asks which one; the other than this one is taken. */
  const beginsPaying = async (context: BrowserContext, shop: MockUnlock, d: string, notAs = "") => {
    const listing = shop.listing({ d, priceSats: 500, title: "A lamp" });
    await publish(listing.event);
    const at = await freshWorld();
    const world = await context.newPage();
    await world.goto(`${at}/`);
    await world.waitForFunction(() => (window as any).heard?.some((m: any) => m.t === "ready"));
    await world.evaluate((l) => (window as any).ask("s1", { t: "buy", listing: l }), listing.coordinate);
    const opened = context.waitForEvent("page");
    await world.evaluate((to) => void window.open(`${to}/connect/`, "bitlogin-connect", "popup"), signIn);
    const view = await opened;
    if (notAs) {
      const row = view.locator(`#accounts button:not([data-pubkey="${notAs}"])`);
      await row.waitFor();
      expect(await view.locator("#accounts button").filter({ hasText: "signed in now" }).count(), "one is marked").toBe(1);
      expect(await row.innerText()).toContain("signed in now");
      await row.click();
    }
    await askedToPay(view).waitFor({ state: "visible" });
    let answer = () => {};
    const gate = new Promise<void>((done) => (answer = done));
    const asked = new Promise<void>((reached) => {
      // Its page may be gone by the time it is answered: that is what some of these try.
      void context.route(/\/melt\/bolt11$/u, async (route) => (reached(), await gate, route.continue().catch(() => undefined)));
    });
    return { world, view, answer, asked, listing, pay: async () => (await view.waitForTimeout(1200), await view.locator("#shop-yes").click(), await asked) };
  };
  const ownPage = async (context: BrowserContext) => {
    const page = await context.newPage();
    await page.goto(`${signIn}/connect/`);
    const signOut = page.locator('bitlogin-auth [data-action="logout"]').first();
    await signOut.waitFor({ state: "visible" });
    return { page, signOut, finishing: page.getByText(FINISHING).first(), out: page.locator('bitlogin-auth [data-action="goto-login"]').first() };
  };

  it("a mint that answers too late, with BitLogin's window left open: it says how it ended, the rest is paid at a press, and a purchase paid whole ends by itself", async () => {
    const mint = await startMockMint();
    const shop = await startMockUnlock({ invoice: (sats) => mint.invoice(sats), paid: (invoice) => mint.paid.includes(invoice) });
    selling = shop;
    const browser = await playwright!.chromium.launch({ channel: "chromium" });
    try {
      const context = await browser.newContext({ serviceWorkers: "block" });
      await made(context);
      await fundWallet(context, mint);
      const bought = async (world: Page) => ((await (await world.waitForFunction(() => (window as any).heard.find((m: any) => m.id === "s1" && m.t !== "asking"), undefined, { timeout: 120_000 })).jsonValue()) as Record<string, any>).t;
      const onlyAsking = (world: Page) => world.evaluate(() => (window as any).heard.filter((m: any) => m.id === "s1").map((m: any) => m.t));
      const orders = (coordinate: string) => [...shop.orders.values()].filter((o) => o.productCoordinate === coordinate);
      const picture = async (view: Page, name: string) => SHOTS && (await view.screenshot({ path: join(SHOTS, `late-${name}.png`) }));

      // ---- The answer about the first part comes after the window has stopped waiting for it.
      const first = await beginsPaying(context, shop, "a-lamp-late");
      await first.pay();
      const says = first.view.locator("#shop-done");
      await says.filter({ hasText: "Your mint didn't say whether this was paid." }).waitFor({ timeout: 120_000 });
      expect(await first.view.locator("#shop-again").isVisible(), "nothing offers to try again").toBe(false);
      await picture(first.view, "not-known");
      first.answer();
      await says.filter({ hasText: /^\d+ sats? of this was paid, and it still counts\. The rest isn't paid yet\.$/u }).waitFor({ timeout: 60_000 });
      await picture(first.view, "part-counted");
      expect(mint.paid, "nothing more by itself").toHaveLength(1);
      expect(await onlyAsking(first.world)).toEqual(["asking"]);
      await first.view.waitForTimeout(1200);
      await first.view.locator("#shop-again").click();
      await first.view.locator("#shop-yes").filter({ hasText: "that is left" }).waitFor({ state: "visible", timeout: 60_000 });
      await first.view.waitForTimeout(1200);
      await first.view.locator("#shop-yes").click();
      expect(await bought(first.world)).toBe("bought");
      expect(orders(first.listing.coordinate).map((o) => o.state), "one order").toEqual(["fulfilled"]);
      expect([...mint.paid].sort()).toEqual(orders(first.listing.coordinate)[0]!.legs.map((leg) => leg.paymentRequest).sort());

      // ---- The first part is paid, and the answer about the last one comes too late: then it is bought, with no press.
      await context.unroute(/\/melt\/bolt11$/u);
      const second = await beginsPaying(context, shop, "a-lamp-late-whole");
      await context.unroute(/\/melt\/bolt11$/u);
      let parts = 0;
      let answer = () => {};
      const gate = new Promise<void>((done) => (answer = done));
      await context.route(/\/melt\/bolt11$/u, async (route) => (++parts === 2 && (await gate), route.continue().catch(() => undefined)));
      const ended = await endingSaid(second.view);
      await second.view.waitForTimeout(1200);
      await second.view.locator("#shop-yes").click();
      await second.view.locator("#shop-done").filter({ hasText: /^\d+ sats? of this was paid, and your mint didn't say whether the rest was\./u }).waitFor({ timeout: 150_000 });
      expect(await second.view.locator("#shop-again").isVisible()).toBe(false);
      await picture(second.view, "rest-not-known");
      expect(await onlyAsking(second.world)).toEqual(["asking"]);
      const gone = second.view.isClosed() ? Promise.resolve() : second.view.waitForEvent("close", { timeout: 90_000 });
      answer();
      expect(await bought(second.world)).toBe("bought");
      await gone;
      expect(ended.at(-1)).toMatchObject({ tick: true, said: expect.stringMatching(/^Paid 500 sats/u) });
      expect(orders(second.listing.coordinate).map((o) => o.state)).toEqual(["fulfilled"]);
      expect(new Set(mint.paid).size, "each part once").toBe(mint.paid.length);
      expect(mint.paid).toHaveLength(4);
    } finally {
      selling = unlock;
      await browser.close();
      await shop.close();
      await mint.close();
    }
  }, 600_000);

  it("BitLogin's window sent to an empty page, as BitBrowser's Close does, while a part is paid and once every part is: finished under Purchases, each part paid once", async () => {
    const mint = await startMockMint();
    const shop = await startMockUnlock({ invoice: (sats) => mint.invoice(sats), paid: (invoice) => mint.paid.includes(invoice) });
    selling = shop;
    const browser = await playwright!.chromium.launch({ channel: "chromium" });
    try {
      const context = await browser.newContext({ serviceWorkers: "block" });
      await made(context);
      await fundWallet(context, mint);
      const order = (coordinate: string) => {
        const all = [...shop.orders.values()].filter((o) => o.productCoordinate === coordinate);
        expect(all, "one order").toHaveLength(1);
        return all[0]!;
      };
      /** The browser asks whether to leave, and the person says yes. */
      const sentAway = async (view: Page) => {
        const asked: string[] = [];
        view.on("dialog", (dialog) => (asked.push(dialog.type()), void dialog.accept()));
        await view.goto("about:blank");
        expect(asked).toEqual(["beforeunload"]);
      };
      const neverNo = async (world: Page) => expect((await world.evaluate(() => (window as any).heard.filter((m: any) => m.id === "s1").map((m: any) => m.t))).filter((t: string) => t !== "asking" && t !== "unconfirmed")).toEqual([]);

      // ---- The mint has the first part and hasn't answered.
      const paying = await beginsPaying(context, shop, "a-lamp-sent-away");
      mint.nextMelt = "silent";
      paying.answer();
      await paying.pay();
      await expect.poll(() => mint.onItsWay(), { timeout: 30_000 }).toBe(1);
      await sentAway(paying.view);
      mint.settlePending();
      const later = await context.newPage();
      await later.goto(`${signIn}/connect/#purchases`);
      await later.locator("#library-open li").filter({ hasText: "A lamp" }).getByRole("button", { name: "Finish" }).click();
      await later.locator("#shop-yes").filter({ hasText: "that is left" }).waitFor({ state: "visible", timeout: 60_000 });
      await later.waitForTimeout(1200);
      await later.locator("#shop-yes").click();
      await later.locator("#library-list li").filter({ hasText: "A lamp" }).waitFor({ timeout: 60_000 });
      expect(order(paying.listing.coordinate).state).toBe("fulfilled");
      expect([...mint.paid].sort()).toEqual(order(paying.listing.coordinate).legs.map((leg) => leg.paymentRequest).sort());
      await neverNo(paying.world);
      await later.close();
      await paying.view.close();

      // ---- Every part is paid, and the receipt hasn't come.
      const whole = await beginsPaying(context, shop, "a-lamp-sent-away-paid");
      const fetched = new Promise<void>((there) => void context.route(/\/v1\/orders\/[^/]+\/unlock$/u, () => there()));
      whole.answer();
      await whole.pay();
      await fetched;
      expect(mint.paid).toHaveLength(4);
      await sentAway(whole.view);
      await context.unroute(/\/v1\/orders\/[^/]+\/unlock$/u);
      const after = await context.newPage();
      await after.goto(`${signIn}/connect/#purchases`);
      await expect.poll(() => after.locator("#library-list li").filter({ hasText: "A lamp" }).count(), { timeout: 60_000 }).toBe(2);
      await expect.poll(() => after.locator("#library-open li").count(), { timeout: 30_000 }).toBe(0);
      expect(order(whole.listing.coordinate).state).toBe("fulfilled");
      expect(mint.paid, "nothing more was paid").toHaveLength(4);
      expect(new Set(mint.paid).size).toBe(4);
      await neverNo(whole.world);
    } finally {
      selling = unlock;
      await browser.close();
      await shop.close();
      await mint.close();
    }
  }, 420_000);

  it("closed after a payment nobody is sure of, with a site that says nothing: the window closes at that one press; and \"Finish this purchase?\" put away is never told as a no", async () => {
    const mint = await startMockMint();
    const shop = await startMockUnlock({ invoice: (sats) => mint.invoice(sats), paid: (invoice) => mint.paid.includes(invoice) });
    selling = shop;
    const browser = await playwright!.chromium.launch({ channel: "chromium" });
    try {
      const context = await browser.newContext({ serviceWorkers: "block" });
      await made(context);
      await fundWallet(context, mint);
      // In every page before its own code: a site's frame can be made to hear nothing from BitLogin's window.
      await context.addInitScript(() => {
        window.addEventListener("message", (e) => {
          if ((window as any).asleep && e.origin === location.origin) e.stopImmediatePropagation();
        });
      });
      /** But for the line a window shows that its browser is slow to close. */
      const cards = (end: { said: string }) => !end.said.startsWith("Close this window yourself");
      const buying = await beginsPaying(context, shop, "a-lamp-silent");
      const { world, view } = buying;
      const heard = async (id: string) => (await world.evaluate((i) => (window as any).heard.filter((m: any) => m.id === i && m.t !== "asking"), id)) as Record<string, any>[];
      const asleep = (on: boolean) => world.frames().find((f) => f.url().includes("/signer/"))!.evaluate((o) => void ((window as any).asleep = o), on);
      mint.nextMelt = "cut";
      buying.answer();
      await buying.pay();
      await view.locator("#shop-done").filter({ hasText: "Your mint didn't say whether this was paid." }).waitFor({ timeout: 120_000 });
      const ended = await endingSaid(view);
      await asleep(true);
      await view.waitForTimeout(1200);
      await view.locator("#shop-close").click();
      await view.locator("#status").filter({ hasText: "One moment…" }).waitFor({ state: "visible", timeout: 7000 });
      expect(await view.locator("#shop").isVisible(), "no button is left to press twice").toBe(false);
      await expect.poll(() => view.isClosed(), { timeout: 15_000 }).toBe(true);
      expect(ended.filter(cards), "no second card").toEqual([]);
      // The window's word was lost here for good. A closed window alone is no answer once Pay was pressed: never "no".
      await world.waitForTimeout(3000);
      expect(await heard("s1"), "nothing is guessed").toEqual([]);

      // ---- Every part is paid by now. Asked again, it can be finished, and says where it stays. Escape is no "no".
      await asleep(false);
      mint.settlePending();
      const order = [...shop.orders.values()].find((o) => o.productCoordinate === buying.listing.coordinate)!;
      for (const leg of order.legs) leg.status = "settled";
      const paid = [...mint.paid];
      await world.evaluate((l) => (window as any).ask("s2", { t: "buy", listing: l }), buying.listing.coordinate);
      // The next question ends the one before, with what is known of it.
      await expect.poll(() => heard("s1"), { timeout: 20_000 }).toMatchObject([{ t: "refused", why: "unclear" }]);
      const opened = context.waitForEvent("page");
      await world.evaluate((to) => void window.open(`${to}/connect/`, "bitlogin-connect", "popup"), signIn);
      const again = await opened;
      await again.locator("#shop-collect-yes").waitFor({ state: "visible", timeout: 60_000 });
      expect(await again.locator("#shop-collect-stays").innerText()).toBe("Not now? It stays under Purchases.");
      if (SHOTS) await again.screenshot({ path: join(SHOTS, "finish-not-now.png") });
      const endedAgain = await endingSaid(again);
      await again.waitForTimeout(1200);
      await again.keyboard.press("Escape");
      await expect.poll(() => heard("s2"), { timeout: 20_000 }).toMatchObject([{ t: "unconfirmed", order: order.orderId }]);
      await expect.poll(() => again.isClosed(), { timeout: 15_000 }).toBe(true);
      expect(endedAgain.filter(cards), "no second card").toEqual([]);
      expect(mint.paid, "nothing more was paid").toEqual(paid);

      // ---- Under Purchases it is finished by itself: the same order, once, and nothing more is paid.
      const later = await context.newPage();
      await later.goto(`${signIn}/connect/#purchases`);
      await later.locator("#library-list li").filter({ hasText: "A lamp" }).waitFor({ timeout: 60_000 });
      await expect.poll(() => later.locator("#library-open li").count(), { timeout: 30_000 }).toBe(0);
      const all = [...shop.orders.values()].filter((o) => o.productCoordinate === buying.listing.coordinate);
      expect(all.map((o) => [o.orderId, o.state]), "one order").toEqual([[order.orderId, "fulfilled"]]);
      expect(shop.requests.filter((r) => r === "POST /v1/quotes"), "no second one was asked for").toHaveLength(1);
      expect(mint.paid, "no second payment").toEqual(paid);
    } finally {
      selling = unlock;
      await browser.close();
      await shop.close();
      await mint.close();
    }
  }, 300_000);

  it("signing out in another tab while a purchase is being paid: it is finished first, then signed out; the window asks before it is closed, only then", async () => {
    const mint = await startMockMint();
    const shop = await startMockUnlock({ invoice: (sats) => mint.invoice(sats), paid: (invoice) => mint.paid.includes(invoice) });
    selling = shop;
    const browser = await playwright!.chromium.launch({ channel: "chromium" });
    try {
      const context = await browser.newContext({ serviceWorkers: "block" });
      await made(context);
      await fundWallet(context, mint);
      const buying = await beginsPaying(context, shop, "a-lamp-signed-out");
      const own = await ownPage(context);
      const asksBeforeLeaving = () => buying.view.evaluate(() => !window.dispatchEvent(new Event("beforeunload", { cancelable: true })));
      expect(await asksBeforeLeaving(), "nothing is being paid yet").toBe(false);
      await buying.pay();
      expect(await asksBeforeLeaving(), "a payment is going").toBe(true);

      await own.signOut.click();
      await own.finishing.waitFor();
      if (SHOTS) await own.page.screenshot({ path: join(SHOTS, "finishing-payment.png") });
      await own.page.waitForTimeout(3000);
      expect(await own.finishing.isVisible(), "still signed in while it is paid").toBe(true);
      expect(mint.paid).toEqual([]);

      // ---- It answers: both parts are paid, the world has the receipt, and then the account is signed out.
      buying.answer();
      const told = (await (await buying.world.waitForFunction(() => (window as any).heard.find((m: any) => m.id === "s1" && m.t !== "asking"), undefined, { timeout: 120_000 })).jsonValue()) as Record<string, any>;
      expect(told.t).toBe("bought");
      await own.out.waitFor({ timeout: 60_000 });
      const orders = [...shop.orders.values()].filter((o) => o.productCoordinate === buying.listing.coordinate);
      expect(orders.map((o) => o.state)).toEqual(["fulfilled"]);
      expect([...mint.paid].sort()).toEqual(orders[0]!.legs.map((leg) => leg.paymentRequest).sort());
    } finally {
      selling = unlock;
      await browser.close();
      await shop.close();
      await mint.close();
    }
  }, 420_000);

  it("a tab closed or crashed while paying holds no sign-out; two tabs signing out at once both do; what was left unsent goes to its own account at its next sign-in", async () => {
    const mint = await startMockMint();
    const shop = await startMockUnlock({ invoice: (sats) => mint.invoice(sats), paid: (invoice) => mint.paid.includes(invoice) });
    selling = shop;
    const browser = await playwright!.chromium.launch({ channel: "chromium" });
    const SETTINGS = "bitlogin-pay-settings";
    const kept = () => relays.flatMap((relay) => relay.storedEvents()).filter((event) => event.tags.some((tag) => tag[0] === "d" && tag[1] === SETTINGS));
    const before = new Set(kept().map((event) => event.id));
    const fresh = () => kept().filter((event) => !before.has(event.id));
    try {
      const context = await browser.newContext({ serviceWorkers: "block" });
      await made(context);
      const first = lastMade;
      await fundWallet(context, mint);
      // No relay takes this account's unfinished purchases for now.
      for (const relay of relays) relay.refusePublishDTags.add(SETTINGS);

      // ---- Two tabs sign out at once, during a payment. Then the paying window is closed.
      const buying = await beginsPaying(context, shop, "a-lamp-closed");
      const tabs = [await ownPage(context), await ownPage(context)];
      await buying.pay();
      await Promise.all(tabs.map((tab) => tab.signOut.click()));
      await Promise.all(tabs.map((tab) => tab.finishing.waitFor()));
      const closedAt = Date.now();
      await buying.view.close();
      await Promise.all(tabs.map((tab) => tab.out.waitFor({ timeout: 40_000 })));
      expect(Date.now() - closedAt, "not held for the full 90 seconds").toBeLessThan(40_000);
      buying.answer();
      expect(fresh()).toEqual([]);
      const buyer = [...shop.orders.values()].find((o) => o.productCoordinate === buying.listing.coordinate)!.buyerPubkey;

      // ---- Another account signs in here: nothing of the first one's is sent.
      for (const relay of relays) relay.refusePublishDTags.delete(SETTINGS);
      await made(context);
      const second = await ownPage(context);
      await second.page.waitForTimeout(8000);
      expect(fresh()).toEqual([]);
      await second.signOut.click();
      await second.out.waitFor();

      // ---- The first account again: its unfinished purchase is sent, as its own.
      await second.out.click();
      const form = second.page.locator('bitlogin-auth form[data-form="login"]').first();
      await form.locator('input[name="loginName"]').fill(first.name);
      await form.locator('input[name="password"]').fill(first.password);
      await form.locator('button[type="submit"]').click();
      await second.signOut.waitFor({ state: "visible", timeout: 120_000 });
      await expect.poll(() => [...new Set(fresh().map((event) => event.pubkey))], { timeout: 30_000 }).toEqual([buyer]);

      // ---- A window that crashes while paying.
      await context.unroute(/\/melt\/bolt11$/u);
      const again = await beginsPaying(context, shop, "a-lamp-crashed");
      const last = await ownPage(context);
      await again.pay();
      await last.signOut.click();
      await last.finishing.waitFor();
      const crashedAt = Date.now();
      const crashed = again.view.waitForEvent("crash");
      const cdp = await context.newCDPSession(again.view);
      void cdp.send("Page.crash").catch(() => undefined);
      await crashed;
      await last.out.waitFor({ timeout: 40_000 });
      expect(Date.now() - crashedAt, "not held for the full 90 seconds").toBeLessThan(40_000);
      again.answer();
    } finally {
      for (const relay of relays) relay.refusePublishDTags.delete(SETTINGS);
      selling = unlock;
      await browser.close();
      await shop.close();
      await mint.close();
    }
  }, 480_000);

  it("switching account in another tab while a purchase is being paid: it is finished first, then switched", async () => {
    const mint = await startMockMint();
    const shop = await startMockUnlock({ invoice: (sats) => mint.invoice(sats), paid: (invoice) => mint.paid.includes(invoice) });
    selling = shop;
    const browser = await playwright!.chromium.launch({ channel: "chromium" });
    try {
      // ---- Two accounts kept in this browser: the second one buys.
      const context = await browser.newContext({ serviceWorkers: "block" });
      await made(context);
      const adding = await ownPage(context);
      await adding.page.locator('bitlogin-auth [data-action="goto-accounts"]').first().click();
      await adding.page.locator('bitlogin-auth [data-action="account-add"]').click();
      await adding.out.waitFor();
      await adding.page.close();
      await made(context);
      await fundWallet(context, mint);
      const own = await ownPage(context);
      await own.page.locator('bitlogin-auth [data-action="goto-accounts"]').first().click();
      const other = own.page.locator('bitlogin-auth [data-action="account-switch"]');
      const first = await other.getAttribute("data-pubkey");
      const buying = await beginsPaying(context, shop, "a-lamp-switched", first!);
      await buying.pay();

      await other.click();
      const words = own.page.getByText("Finishing your payment, then switching you.").first();
      await words.waitFor();
      if (SHOTS) await own.page.screenshot({ path: join(SHOTS, "finishing-then-switching.png") });
      await own.page.waitForTimeout(3000);
      expect(await words.isVisible(), "not switched while it is paid").toBe(true);
      expect(mint.paid).toEqual([]);

      buying.answer();
      const told = (await (await buying.world.waitForFunction(() => (window as any).heard.find((m: any) => m.id === "s1" && m.t !== "asking"), undefined, { timeout: 120_000 })).jsonValue()) as Record<string, any>;
      expect(told.t).toBe("bought");
      await words.waitFor({ state: "hidden", timeout: 60_000 });
      await own.page.locator('bitlogin-auth [data-action="goto-accounts"]').first().click();
      await own.page.locator(`bitlogin-auth .account-row.current[data-account="${first}"]`).waitFor();
      const orders = [...shop.orders.values()].filter((o) => o.productCoordinate === buying.listing.coordinate);
      expect(orders.map((o) => o.state)).toEqual(["fulfilled"]);
      expect(orders[0]!.buyerPubkey, "bought by the one who paid").not.toBe(first);
      expect([...mint.paid].sort()).toEqual(orders[0]!.legs.map((leg) => leg.paymentRequest).sort());
    } finally {
      selling = unlock;
      await browser.close();
      await shop.close();
      await mint.close();
    }
  }, 420_000);

  /** BitLogin's own page, with a PIN lock turned on. */
  const withLock = async (context: BrowserContext, PIN: string) => {
    const own = await ownPage(context);
    const widget = own.page.locator("bitlogin-auth").first();
    await widget.locator('[data-action="goto-lock-settings"]').click();
    await widget.locator('input[name="newLockPin"]').fill(PIN);
    await widget.locator('input[name="newLockPinAgain"]').fill(PIN);
    await widget.locator('form[data-form="lock-enable"] button[type="submit"]').click();
    await widget.locator('[data-action="lock-off"]').waitFor();
    await widget.locator('[data-action="goto-dashboard"]').first().click();
    return { own, widget };
  };

  it("\"Wait\", at \"Lock now\" during a purchase: it is finished first, and then BitLogin locks by itself", async () => {
    const mint = await startMockMint();
    const shop = await startMockUnlock({ invoice: (sats) => mint.invoice(sats), paid: (invoice) => mint.paid.includes(invoice) });
    selling = shop;
    const browser = await playwright!.chromium.launch({ channel: "chromium" });
    try {
      const context = await browser.newContext({ serviceWorkers: "block" });
      await made(context);
      await fundWallet(context, mint);
      const { widget } = await withLock(context, "pin-428517");
      const buying = await beginsPaying(context, shop, `a-lamp-waits-${crypto.randomUUID().slice(0, 8)}`);
      await buying.pay();
      await widget.locator('[data-action="lock-now"]').click();
      await widget.locator('[data-action="lock-now-wait"]').click();
      await widget.getByText("Your payment is being finished first. Then BitLogin locks.").waitFor();
      expect(await widget.locator('form[data-form="lock-open"]').count()).toBe(0);
      buying.answer();
      await widget.locator('form[data-form="lock-open"]').waitFor({ timeout: 60_000 });
      const orders = [...shop.orders.values()].filter((o) => o.productCoordinate === buying.listing.coordinate);
      expect(orders.map((o) => o.state)).toEqual(["fulfilled"]);
      expect(mint.paid).toHaveLength(orders[0]!.legs.length);
    } finally {
      selling = unlock;
      await browser.close();
      await shop.close();
      await mint.close();
    }
  }, 240_000);

  /** Where a purchase is when BitLogin is locked: which request, and whether before it leaves or after its answer. */
  it.each([
    ["before the mint is asked", /\/v1\/swap$/u, false, 0],
    ["after the mint split, before it is kept", /\/v1\/swap$/u, true, 0],
    ["after the mint is asked to pay, before it answers", /\/v1\/melt\/bolt11$/u, false, 1],
    ["after the mint has paid, before the order is saved", /\/v1\/melt\/bolt11$/u, true, 1],
    ["with all of it paid, before the service is asked to count it", /\/v1\/orders\/[^/]+\/refresh$/u, false, 2],
    ["with all of it paid, before the receipt is kept", /\/v1\/orders\/[^/]+\/unlock$/u, true, 2]
  ] as const)("locked during a purchase, %s: finished after the unlock, each part paid once, every sat there", async (_where, request, answered, paidFirst) => {
    const PIN = "pin-428517";
    const mint = await startMockMint();
    const shop = await startMockUnlock({ invoice: (sats) => mint.invoice(sats), paid: (invoice) => mint.paid.includes(invoice) });
    selling = shop;
    const browser = await playwright!.chromium.launch({ channel: "chromium" });
    try {
      const context = await browser.newContext({ serviceWorkers: "block" });
      await made(context);
      await fundWallet(context, mint);
      const { own, widget } = await withLock(context, PIN);

      const buying = await beginsPaying(context, shop, `a-lamp-locked-${crypto.randomUUID().slice(0, 8)}`);
      buying.answer();
      await context.unroute(/\/melt\/bolt11$/u);
      // The first such request alone: held here until BitLogin is locked, before it goes or with its answer in hand.
      let go = () => {};
      const locked = new Promise<void>((done) => (go = done));
      let first = true;
      const reached = new Promise<void>((there) => {
        void context.route(request, async (route) => {
          // With all of it paid: not the look after its first part.
          if (!first || mint.paid.length < (paidFirst === 2 ? 2 : 0)) return route.continue();
          first = false;
          const response = answered ? await route.fetch() : null;
          there();
          await locked;
          await (response ? route.fulfill({ response }) : route.continue()).catch(() => undefined);
        });
      });
      await buying.view.waitForTimeout(1200);
      await buying.view.locator("#shop-yes").click();
      await reached;

      // ---- "Lock now" asks first, and then locks at once.
      await widget.locator('[data-action="lock-now"]').click();
      await widget.getByText("A payment is still going. It will be finished after you unlock.").waitFor();
      expect(await widget.locator('[data-action="lock-now-wait"]').innerText()).toBe("Wait");
      if (SHOTS) await own.page.screenshot({ path: join(SHOTS, "lock-asks.png") });
      await widget.locator('[data-action="lock-now-anyway"]').click();
      await widget.locator('form[data-form="lock-open"]').waitFor();
      go();
      await expect.poll(() => mint.paid.length, { timeout: 30_000 }).toBeGreaterThanOrEqual(paidFirst);
      await own.page.waitForTimeout(3000);
      expect(mint.paid.length, "nothing more is paid while locked").toBeLessThanOrEqual(Math.max(1, paidFirst));
      await buying.view.close();
      await context.unroute(request);

      // ---- Unlocked: Purchases has it as not finished, and finishes it. A mint's "not paid" counts after a minute.
      await widget.locator('input[name="lockPin"]').fill(PIN);
      await widget.locator('form[data-form="lock-open"] button[type="submit"]').click();
      await widget.locator('[data-action="lock-now"]').waitFor({ timeout: 60_000 });
      await own.page.waitForTimeout(61_000);
      const later = await context.newPage();
      await later.goto(`${signIn}/connect/#purchases`);
      if (paidFirst === 2) {
        // Paid in full: the service had finished it, or it is collected by itself. Nothing is left to press.
        await later.locator("#library-list li").filter({ hasText: "A lamp" }).waitFor();
        await expect.poll(() => later.locator("#library-open li").count(), { timeout: 30_000 }).toBe(0);
        await later.reload();
      } else {
        await later.locator("#library-open li").filter({ hasText: "A lamp" }).getByRole("button", { name: "Finish" }).click();
        const yes = later.locator("#shop-yes");
        await yes.waitFor({ state: "visible" });
        await later.waitForTimeout(1200);
        await yes.click();
      }
      await later.locator("#library-list li").filter({ hasText: "A lamp" }).waitFor({ timeout: 60_000 });
      await expect.poll(() => later.locator("#library-open li").count(), { timeout: 30_000 }).toBe(0);
      const orders = [...shop.orders.values()].filter((o) => o.productCoordinate === buying.listing.coordinate);
      expect(orders.map((o) => o.state)).toEqual(["fulfilled"]);
      expect([...mint.paid].sort(), "each part once").toEqual(orders[0]!.legs.map((leg) => leg.paymentRequest).sort());

      // ---- 2000 sats, less the price and the one sat each part's routing cost.
      const left = 2000 - orders[0]!.legs.reduce((sum, leg) => sum + leg.amountSats + 1, 0);
      const wallet = await context.newPage();
      await wallet.goto(`${signIn}/connect/#wallet`);
      await wallet.locator('[data-ecash="home"]').waitFor({ state: "visible" });
      await expect.poll(async () => Number((await wallet.locator("#ecash-total").innerText()).replace(/\D/gu, "")), { timeout: 30_000 }).toBe(left);
    } finally {
      selling = unlock;
      await browser.close();
      await shop.close();
      await mint.close();
    }
  }, 420_000);

  it("the panel put away before paying, and while paying: the payment goes on", async () => {
    const mint = await startMockMint();
    const shop = await startMockUnlock({ invoice: (sats) => mint.invoice(sats), paid: (invoice) => mint.paid.includes(invoice) });
    selling = shop;
    const browser = await playwright!.chromium.launch({ channel: "chromium" });
    try {
      const context = await browser.newContext({ serviceWorkers: "block" });
      const page = await made(context);
      await fundWallet(context, mint);
      const things = Object.fromEntries(["A lamp", "A chair", "A table"].map((title) => [title, shop.listing({ d: title.slice(2), priceSats: 500, title })]));
      for (const { event } of Object.values(things)) await publish(event);
      const panel = page.frameLocator("#panel");
      let at = "";
      const inWorld = () => page.frames().find((f) => f.url().startsWith(at))!;
      const enter = async () => {
        at = await freshWorld();
        await page.evaluate((to) => (window as any).goTo(to), at);
        await expect.poll(() => page.frames().some((f) => f.url().startsWith(at)), { timeout: 30_000 }).toBe(true);
        await inWorld().waitForFunction(() => (window as any).heard?.some((m: any) => m.t === "ready"));
      };
      const heard = async (id: string, settled: boolean) =>
        (await inWorld().waitForFunction(({ i, s }) => (window as any).heard.find((m: any) => m.id === i && (m.t !== "asking") === s), { i: id, s: settled })).jsonValue() as Promise<Record<string, any>>;
      const ask = async (id: string, title: string) => {
        await inWorld().evaluate(({ i, l }) => (window as any).ask(i, { t: "buy", listing: l }), { i: id, l: things[title]!.coordinate });
        await heard(id, false);
        await page.evaluate((w) => (window as any).showPanel({ world: w }), at);
        await panel.locator('[data-shop="confirm"]').waitFor({ state: "visible" });
        expect(await panel.locator("#shop-title").textContent()).toBe(title);
      };
      const putAway = () => page.evaluate(() => (window as any).hidePanel());
      /** What the panel told the page showing it about being under way, since it was last shown. */
      const busy = () => page.evaluate(() => (window as any).said.filter((m: any) => m.t === "busy").map(({ bitlogin: _b, v: _v, ...rest }: any) => rest));
      const order = (title: string) => [...shop.orders.values()].filter((o) => o.productCoordinate === things[title]!.coordinate);
      /** Each payment waits at the mint's door until it is let through. */
      let letThrough = () => {};
      let waiting = 0;
      let gate: Promise<void> = Promise.resolve();
      const close = () => ((waiting = 0), (gate = new Promise((done) => (letThrough = done))));
      await context.route(`${mint.url}/v1/melt/bolt11`, async (route) => {
        waiting++;
        await gate;
        await route.continue();
      });
      const pay = async () => {
        close();
        await page.waitForTimeout(1200);
        await panel.locator("#shop-yes").click();
        await expect.poll(() => waiting, { timeout: 30_000 }).toBe(1);
      };

      // ---- Before paying: a plain no, and nothing was paid.
      await enter();
      await ask("q1", "A lamp");
      await putAway();
      expect((await heard("q1", true)).t).toBe("refused");
      expect(mint.paid).toEqual([]);
      expect(await busy()).toEqual([]);

      // ---- While paying: "unconfirmed", said at once. It is then paid, and its world can be told it has it.
      await ask("q2", "A lamp");
      await pay();
      await putAway();
      expect(await heard("q2", true)).toMatchObject({ t: "unconfirmed", order: order("A lamp").at(-1)!.orderId });
      expect(await busy(), "said at the press, and not over yet").toEqual([{ t: "busy", busy: true }]);
      letThrough();
      await expect.poll(() => order("A lamp").at(-1)!.state, { timeout: 60_000 }).toBe("fulfilled");
      let n = 0;
      await expect
        .poll(
          async () => {
            const id = `h${++n}`;
            await inWorld().evaluate(({ i, l }) => (window as any).ask(i, { t: "have", listing: l }), { i: id, l: things["A lamp"]!.coordinate });
            return (await heard(id, true)).t;
          },
          { timeout: 30_000, interval: 1000 }
        )
        .toBe("receipt");
      await expect.poll(busy, { timeout: 30_000 }).toEqual([{ t: "busy", busy: true }, { t: "busy", busy: false }]);

      // ---- While paying, and then the next question.
      await enter();
      await ask("q3", "A chair");
      await pay();
      await putAway();
      expect((await heard("q3", true)).t).toBe("unconfirmed");
      await enter();
      await ask("q4", "A table");
      letThrough();
      await expect.poll(() => order("A chair").at(-1)!.state, { timeout: 60_000 }).toBe("fulfilled");
      // Past the moment the first purchase ends, 1.4 s after its receipt.
      await page.waitForTimeout(3000);
      expect(await panel.locator('[data-shop="confirm"]').isVisible(), "the second question is still on screen").toBe(true);
      expect(await panel.locator("#shop-title").textContent()).toBe("A table");
      expect(await inWorld().evaluate(() => (window as any).heard.filter((m: any) => m.id === "q4").map((m: any) => m.t))).toEqual(["asking"]);
      expect(await inWorld().evaluate((l) => JSON.stringify((window as any).heard).includes(l), things["A chair"]!.coordinate)).toBe(false);
      await panel.locator("#shop-no").click();
      expect((await heard("q4", true)).t).toBe("refused");

      // ---- Each thing bought was paid for once, and its receipt is kept.
      const bought = [...order("A lamp"), ...order("A chair")].filter((o) => o.state === "fulfilled");
      expect(bought).toHaveLength(2);
      expect([...mint.paid].sort()).toEqual(bought.flatMap((o) => o.legs.map((leg) => leg.paymentRequest)).sort());
      const later = await context.newPage();
      await later.goto(`${signIn}/connect/#purchases`);
      for (const title of ["A lamp", "A chair"]) await later.locator("#library-list li").filter({ hasText: title }).waitFor({ timeout: 60_000 });
    } finally {
      selling = unlock;
      await browser.close();
      await shop.close();
      await mint.close();
    }
  }, 420_000);

  it("a payment a site asked for: hidden or on screen, a clear failure is a no, and one nobody knows of is not", async () => {
    const mint = await startMockMint();
    const browser = await playwright!.chromium.launch({ channel: "chromium" });
    try {
      const context = await browser.newContext({ serviceWorkers: "block" });
      const page = await made(context);
      await fundWallet(context, mint);
      // The wallet's own code, but each payment waits to be let through, and may be told there isn't enough: the one
      // way it stops before the mint is asked, which can't be brought about from outside after the press.
      let go: (what: "pay" | "not-enough") => void = () => {};
      let waiting = 0;
      await context.route("**/held-payment", async (route) => {
        const said = new Promise<string>((done) => (go = done));
        waiting++;
        await route.fulfill({ body: await said });
      });
      await context.route("**/vendor/bitlogin/bitlogin-ecash.js*", (route) =>
        route.request().url().includes("real")
          ? route.continue()
          : route.fulfill({
              contentType: "text/javascript",
              body: `export * from "./bitlogin-ecash.js?real"; import { createEcashWallet as real } from "./bitlogin-ecash.js?real";
export const createEcashWallet = (...a) => { const w = real(...a); return { ...w, pay: async (q) => {
  if ((await (await fetch("/held-payment")).text()) === "not-enough") throw Object.assign(new Error("Not enough."), { name: "EcashError", code: "not-enough" });
  return w.pay(q); } }; };`
            })
      );
      const panel = page.frameLocator("#panel");
      let at = "";
      const inWorld = () => page.frames().find((f) => f.url().startsWith(at))!;
      const heard = (id: string) => inWorld().evaluate((i) => (window as any).heard.filter((m: any) => m.id === i).map((m: any) => m.t), id);
      const busy = () => page.evaluate(() => (window as any).said.filter((m: any) => m.t === "busy").map((m: any) => m.busy));
      const putAway = () => page.evaluate(() => (window as any).hidePanel());
      /** A world of its own asks for 40 sats, and Pay is pressed: the payment is then waiting to be let through. */
      const pressed = async () => {
        at = await freshWorld();
        await page.evaluate((to) => (window as any).goTo(to), at);
        await expect.poll(() => page.frames().some((f) => f.url().startsWith(at)), { timeout: 30_000 }).toBe(true);
        await inWorld().waitForFunction(() => (window as any).heard?.some((m: any) => m.t === "ready"));
        const invoice = mint.invoice(40);
        await inWorld().evaluate((i) => (window as any).ask("p", { t: "pay", invoice: i }), invoice);
        await expect.poll(() => heard("p"), { timeout: 30_000 }).toEqual(["asking"]);
        await page.evaluate((w) => (window as any).showPanel({ world: w }), at);
        await panel.locator('[data-ecash="confirm"]').waitFor({ state: "visible", timeout: 60_000 });
        await page.waitForTimeout(1200);
        const before = waiting;
        await panel.locator("#ecash-pay-yes").click();
        await expect.poll(() => waiting, { timeout: 30_000 }).toBe(before + 1);
        expect(await busy()).toEqual([true]);
        return invoice;
      };

      // ---- Closed while the wallet's own code was still on its way (2026-12-22): a no, and when the file comes after
      // all it opens nothing, asks nothing and pays nothing. First here, as the panel fetches that file once.
      let bring = () => {};
      let fetching = 0;
      const late = new Promise<void>((done) => (bring = done));
      await context.route("**/assets/ecash-ui.js*", async (route) => {
        fetching++;
        await late;
        await route.continue();
      });
      at = await freshWorld();
      await page.evaluate((to) => (window as any).goTo(to), at);
      await expect.poll(() => page.frames().some((f) => f.url().startsWith(at)), { timeout: 30_000 }).toBe(true);
      await inWorld().waitForFunction(() => (window as any).heard?.some((m: any) => m.t === "ready"));
      await inWorld().evaluate((i) => (window as any).ask("p", { t: "pay", invoice: i }), mint.invoice(40));
      await expect.poll(() => heard("p"), { timeout: 30_000 }).toEqual(["asking"]);
      await page.evaluate((w) => (window as any).showPanel({ world: w }), at);
      await expect.poll(() => fetching, { timeout: 60_000 }).toBe(1);
      expect(await panel.locator("#status").textContent()).toBe("A site is asking to be paid from your ecash wallet.");
      await putAway();
      await expect.poll(() => heard("p"), { timeout: 30_000 }).toEqual(["asking", "refused"]);
      const came = page.waitForResponse((r) => r.url().includes("/assets/ecash-ui.js"), { timeout: 30_000 });
      bring();
      await came;
      await page.waitForTimeout(2000);
      expect(await panel.locator("#ecash").evaluate((el) => (el as HTMLElement).hidden)).toBe(true);
      expect(await heard("p")).toEqual(["asking", "refused"]);
      expect([waiting, mint.paid.length]).toEqual([0, 0]);

      // ---- Hidden, and the mint was never asked: a plain no, and busy is over.
      await pressed();
      await putAway();
      expect(await heard("p"), "nothing is said while it isn't known").toEqual(["asking"]);
      go("not-enough");
      await expect.poll(() => heard("p"), { timeout: 30_000 }).toEqual(["asking", "refused"]);
      await expect.poll(busy, { timeout: 30_000 }).toEqual([true, false]);
      expect(mint.paid).toEqual([]);

      // ---- Hidden, and paid: its site hears so.
      const invoice = await pressed();
      await putAway();
      go("pay");
      await expect.poll(() => heard("p"), { timeout: 60_000 }).toEqual(["asking", "paid"]);
      expect(mint.paid).toEqual([invoice]);
      await expect.poll(busy, { timeout: 30_000 }).toEqual([true, false]);

      // ---- Hidden, and nobody knows: nothing is said.
      await pressed();
      await putAway();
      mint.nextMelt = "cut";
      go("pay");
      await expect.poll(busy, { timeout: 60_000 }).toEqual([true, false]);
      expect(await heard("p")).toEqual(["asking"]);

      // ---- On screen, and nobody knows: said so, with Close alone, and Close says nothing to the site.
      await pressed();
      mint.nextMelt = "cut";
      go("pay");
      await panel.locator("#ecash-error").filter({ hasText: "Check your wallet in a few minutes before you pay again." }).waitFor({ timeout: 60_000 });
      expect(await panel.locator("#ecash-confirm-title").textContent()).toBe("This may have been paid");
      expect(await panel.locator("#ecash-pay-yes").isVisible(), "not offered again").toBe(false);
      expect(await panel.locator("#ecash-pay-no").textContent()).toBe("Close");
      if (SHOTS) await page.locator("#panel").screenshot({ path: join(SHOTS, "unclear-payment.png") });
      await panel.locator("#ecash-pay-no").click();
      await page.waitForFunction(() => (window as any).said.some((m: any) => m.t === "close"));
      await putAway();
      await expect.poll(busy, { timeout: 30_000 }).toEqual([true, false]);
      expect(await heard("p")).toEqual(["asking"]);
    } finally {
      await browser.close();
      await mint.close();
    }
  }, 300_000);

  it.each(["a payment", "a purchase"] as const)("a mint that says it paid only after the screen has stopped waiting, for %s: the change is kept, and only then is it over", async (what) => {
    const mint = await startMockMint();
    const shop = await startMockUnlock({ invoice: (sats) => mint.invoice(sats), paid: (invoice) => mint.paid.includes(invoice) });
    selling = shop;
    const browser = await playwright!.chromium.launch({ channel: "chromium" });
    try {
      const context = await browser.newContext({ serviceWorkers: "block" });
      const page = await made(context);
      await fundWallet(context, mint);
      // A payment's screen waits 3 s here in place of 90. A purchase's limit is inside the built code: it is waited out.
      await context.route("**/assets/ecash-ui.js*", async (route) => {
        const response = await route.fetch();
        const body = await response.text();
        expect(body).toContain("const PAY_WAIT_MS = 90_000;");
        await route.fulfill({ response, body: body.replace("const PAY_WAIT_MS = 90_000;", "const PAY_WAIT_MS = 3_000;") });
      });
      let letThrough = () => {};
      let waiting = 0;
      await context.route(`${mint.url}/v1/melt/bolt11`, async (route) => {
        const gate = new Promise<void>((done) => (letThrough = done));
        waiting++;
        await gate;
        await route.continue();
      });
      const panel = page.frameLocator("#panel");
      let at = "";
      const inWorld = () => page.frames().find((f) => f.url().startsWith(at))!;
      const heard = (id: string) => inWorld().evaluate((i) => (window as any).heard.filter((m: any) => m.id === i).map((m: any) => m.t), id);
      const busy = () => page.evaluate(() => (window as any).said.filter((m: any) => m.t === "busy").map((m: any) => m.busy));
      const putAway = () => page.evaluate(() => (window as any).hidePanel());
      /** What a page opened afresh says the wallet holds. */
      const holds = async (sats: number) => {
        const own = await context.newPage();
        await own.goto(`${signIn}/connect/#wallet`);
        await own.locator('[data-ecash="home"]').waitFor({ state: "visible" });
        await expect.poll(() => own.locator("#ecash-total").textContent(), { timeout: 30_000 }).toBe(sats.toLocaleString("en-US"));
        await own.close();
      };
      const pressed = async (question: Record<string, unknown>, yes: string) => {
        at = await freshWorld();
        await page.evaluate((to) => (window as any).goTo(to), at);
        await expect.poll(() => page.frames().some((f) => f.url().startsWith(at)), { timeout: 30_000 }).toBe(true);
        await inWorld().waitForFunction(() => (window as any).heard?.some((m: any) => m.t === "ready"));
        await inWorld().evaluate((q) => (window as any).ask("p", q), question);
        await expect.poll(() => heard("p"), { timeout: 30_000 }).toEqual(["asking"]);
        await page.evaluate((w) => (window as any).showPanel({ world: w }), at);
        await panel.locator(yes).waitFor({ state: "visible", timeout: 60_000 });
        await page.waitForTimeout(1200);
        const before = waiting;
        await panel.locator(yes).click();
        await expect.poll(() => waiting, { timeout: 30_000 }).toBe(before + 1);
      };
      /** The screen has stopped waiting, and the payment hasn't ended: nothing says it has. */
      const stillGoing = async () => {
        await page.waitForTimeout(2500);
        expect(await busy()).toEqual([true]);
        expect(mint.paid).toHaveLength(paidBefore);
      };
      let paidBefore = 0;

      if (what === "a payment") {
        const unclear = panel.locator("#ecash-error").filter({ hasText: "Your mint didn't say whether it was paid." });
        // ---- The screen still up when it is known: it says so, and so does the site's answer.
        await pressed({ t: "pay", invoice: mint.invoice(40) }, "#ecash-pay-yes");
        await unclear.waitFor({ timeout: 30_000 });
        await stillGoing();
        letThrough();
        await panel.locator("#ended-said").filter({ hasText: /^Paid 40 sats(, and \d+ in fees)?\.$/u }).waitFor({ timeout: 30_000 });
        await expect.poll(() => heard("p"), { timeout: 30_000 }).toEqual(["asking", "paid"]);
        await expect.poll(busy, { timeout: 30_000 }).toEqual([true, false]);
        await putAway();
        // 40, and the one sat routing cost: the other sat of the two set aside came back as change.
        await holds(2000 - 41);

        // ---- Closed and hidden before it is known: its site is told all the same.
        paidBefore = 1;
        await pressed({ t: "pay", invoice: mint.invoice(40) }, "#ecash-pay-yes");
        await unclear.waitFor({ timeout: 30_000 });
        await panel.locator("#ecash-pay-no").click();
        await page.waitForFunction(() => (window as any).said.some((m: any) => m.t === "close"));
        await putAway();
        await stillGoing();
        expect(await heard("p")).toEqual(["asking"]);
        letThrough();
        await expect.poll(() => heard("p"), { timeout: 30_000 }).toEqual(["asking", "paid"]);
        await expect.poll(busy, { timeout: 30_000 }).toEqual([true, false]);
        await holds(2000 - 82);
      } else {
        const lamp = shop.listing({ d: "late", priceSats: 500, title: "A late lamp" });
        await publish(lamp.event);
        await pressed({ t: "buy", listing: lamp.coordinate }, "#shop-yes");
        await panel.locator("#shop-done").filter({ hasText: "Your mint didn't say whether this was paid." }).waitFor({ timeout: 120_000 });
        await panel.locator("#shop-close").click();
        await expect.poll(() => heard("p"), { timeout: 30_000 }).toEqual(["asking", "unconfirmed"]);
        await page.waitForFunction(() => (window as any).said.some((m: any) => m.t === "close"));
        await putAway();
        await stillGoing();
        letThrough();
        await expect.poll(busy, { timeout: 30_000 }).toEqual([true, false]);
        const legs = [...shop.orders.values()].flatMap((order) => order.legs).filter((leg) => mint.paid.includes(leg.paymentRequest));
        expect(legs).toHaveLength(1);
        await holds(2000 - legs[0]!.amountSats - 1);
      }
    } finally {
      selling = unlock;
      await browser.close();
      await shop.close();
      await mint.close();
    }
  }, 420_000);

  it("a panel put away holds up the next question only while money is on its way (embedded/openAsk.ts)", async () => {
    const mint = await startMockMint();
    const browser = await playwright!.chromium.launch({ channel: "chromium" });
    try {
      const context = await browser.newContext({ serviceWorkers: "block" });
      // A page that sleeps hears what was said to it when it wakes. Before its own code: listeners are called in order.
      await context.addInitScript(() => {
        const w = window as any;
        w.held = [];
        window.addEventListener("message", (e) => {
          if (!w.asleep || e.origin !== location.origin) return;
          e.stopImmediatePropagation();
          w.held.push(e);
        });
        // In a site's signer: each time it asks its window how the question stands, and when that was answered.
        if (!location.pathname.startsWith("/signer/")) return;
        w.asked = [];
        const wait = window.setTimeout.bind(window);
        w.setTimeout = (run: any, ms?: number, ...rest: any[]) => {
          if (ms === 700) w.asked.push({ at: performance.now(), answered: null, how: null });
          return wait(run, ms, ...rest);
        };
        window.addEventListener("message", (e) => {
          const last = w.asked.at(-1);
          if (e.origin === location.origin && e.data?.t === "there" && last && last.answered === null) Object.assign(last, { answered: Math.round(performance.now() - last.at), how: e.data.how });
        });
      });
      const page = await made(context);
      await fundWallet(context, mint);
      const panel = page.frameLocator("#panel");
      let at = "";
      const inWorld = () => page.frames().find((f) => f.url().startsWith(at))!;
      const heard = (id: string) => inWorld().evaluate((i) => (window as any).heard.filter((m: any) => m.id === i).map((m: any) => ({ t: m.t, why: m.why, words: m.words })), id);
      const kinds = async (id: string) => (await heard(id)).map((m) => m.t);
      const putAway = () => page.evaluate(() => (window as any).hidePanel());
      const asks = (id: string, sats: number) => inWorld().evaluate(([i, invoice]) => (window as any).ask(i, { t: "pay", invoice }), [id, mint.invoice(sats)] as const);
      const shows = async (sats: number) => {
        await page.evaluate((w) => (window as any).showPanel({ world: w }), at);
        await panel.locator('[data-ecash="confirm"]').waitFor({ state: "visible", timeout: 60_000 });
        await expect.poll(() => panel.locator("#ecash-pay-amount").textContent(), { timeout: 20_000 }).toBe(String(sats));
      };
      /** In a world of its own, which may ask twice a minute: a first payment of 10 sats, pressed. */
      const pressed = async () => {
        at = await freshWorld();
        await page.evaluate((to) => (window as any).goTo(to), at);
        await expect.poll(() => page.frames().some((f) => f.url().startsWith(at)), { timeout: 30_000 }).toBe(true);
        await inWorld().waitForFunction(() => (window as any).heard?.some((m: any) => m.t === "ready"));
        await asks("one", 10);
        await expect.poll(() => kinds("one"), { timeout: 30_000 }).toEqual(["asking"]);
        await shows(10);
        await page.waitForTimeout(1200);
        const before = mint.requests.filter((r) => /melt\/bolt11/u.test(r)).length;
        await panel.locator("#ecash-pay-yes").click();
        await expect.poll(() => mint.requests.filter((r) => /melt\/bolt11/u.test(r)).length, { timeout: 30_000 }).toBeGreaterThan(before);
      };
      const nextIsPut = async () => {
        await asks("two", 11);
        await expect.poll(() => kinds("two"), { timeout: 10_000 }).toEqual(["asking"]);
        expect((await heard("one")).at(-1)).toMatchObject({ t: "refused", why: "unclear" });
        await shows(11);
        await putAway();
      };

      // ---- Put away after the press, before its site's page answered: nothing is paid, then or later.
      at = await freshWorld();
      await page.evaluate((to) => (window as any).goTo(to), at);
      await expect.poll(() => page.frames().some((f) => f.url().startsWith(at)), { timeout: 30_000 }).toBe(true);
      await inWorld().waitForFunction(() => (window as any).heard?.some((m: any) => m.t === "ready"));
      await asks("one", 10);
      await expect.poll(() => kinds("one"), { timeout: 30_000 }).toEqual(["asking"]);
      await shows(10);
      await page.waitForTimeout(1200);
      const signer = page.frames().find((f) => f.url().includes("/signer/") && f.parentFrame() === inWorld())!;
      await signer.evaluate(() => { (window as any).asleep = true; });
      await panel.locator("#ecash-pay-yes").click();
      await page.waitForTimeout(500);
      await putAway();
      await signer.evaluate(() => {
        const w = window as any;
        w.asleep = false;
        for (const e of w.held.splice(0)) window.dispatchEvent(new MessageEvent("message", { data: e.data, origin: e.origin, source: e.source }));
      });
      await expect.poll(() => kinds("one"), { timeout: 30_000 }).toEqual(["asking", "refused"]);
      await page.waitForTimeout(3000);
      expect(mint.requests.filter((r) => /melt\/bolt11/u.test(r))).toEqual([]);

      // ---- Nobody knows how it ended, and Close: the next is put.
      mint.nextMelt = "cut";
      await pressed();
      await panel.locator("#ecash-error").filter({ hasText: "Check your wallet in a few minutes before you pay again." }).waitFor({ timeout: 60_000 });
      await panel.locator("#ecash-pay-no").click();
      await page.waitForFunction(() => (window as any).said.some((m: any) => m.t === "close"));
      await putAway();
      expect(await kinds("one"), "nothing is said while nothing else is asked").toEqual(["asking"]);
      await nextIsPut();

      // ---- Put away while it pays: held up, and told why. Once the wait is over with no word from the mint, it isn't.
      // The one before is settled first, so this one is really on its way: the mint says so.
      // BITLOGIN_TRIAL=as-before leaves out both that and the slow panel, as this case was until 2026-12-22.
      const asBefore = process.env.BITLOGIN_TRIAL === "as-before";
      if (!asBefore) {
        mint.settlePending();
        expect(mint.onItsWay()).toBe(0);
      }
      mint.nextMelt = "silent";
      await pressed();
      if (!asBefore) await expect.poll(() => mint.onItsWay(), { timeout: 5000 }).toBe(1);
      await putAway();
      // The panel is slow: it hears nothing for a second and a half after it is first asked. It still holds the next up.
      const slow = page.frames().find((f) => f.url().includes("/connect/panel/"))!;
      if (!asBefore) await slow.evaluate(() => {
        const w = window as any;
        w.asleep = true;
        const wakes = setInterval(() => {
          if (!w.held.length) return;
          clearInterval(wakes);
          setTimeout(() => {
            w.asleep = false;
            for (const e of w.held.splice(0)) window.dispatchEvent(new MessageEvent("message", { data: e.data, origin: e.origin, source: e.source }));
          }, 1500);
        }, 20);
      });
      /** What the paying screen says, how many payments the mint has on their way, and how each question went. */
      const seen = async () => ({
        title: await slow.evaluate(() => document.getElementById("ecash-confirm-title")?.textContent),
        error: await slow.evaluate(() => document.getElementById("ecash-error")?.textContent),
        onItsWay: mint.onItsWay(),
        asked: await page.frames().find((f) => f.url().includes("/signer/") && f.parentFrame() === inWorld())!.evaluate(() => (window as any).asked.map(({ answered, how }: any) => ({ answered, how })))
      });
      const atFirst = await seen();
      await asks("early", 11);
      const early = await expect
        .poll(() => heard("early"), { timeout: 10_000 })
        .toEqual([{ t: "refused", why: "open", words: "A payment is still on its way. Try again in a moment." }])
        .then(() => null, (error: unknown) => ({ error }));
      const how = JSON.stringify({ early: early ? "red" : "green", before: atFirst, after: await seen() });
      if (process.env.BITLOGIN_TIMES) await appendFile(process.env.BITLOGIN_TIMES, `${how}\n`);
      if (early) throw new Error(`The next question was not held up. ${how}`, { cause: early.error });
      expect(await kinds("one")).toEqual(["asking"]);
      await page.waitForTimeout(95_000);
      await nextIsPut();
      mint.settlePending();

      // ---- Put away while it pays, and it goes through: its site hears so.
      let answers = () => {};
      const gate = new Promise<void>((done) => (answers = done));
      await context.route(/\/melt\/bolt11$/u, async (route) => {
        const response = await route.fetch();
        await gate;
        await route.fulfill({ response }).catch(() => undefined);
      });
      await pressed();
      await putAway();
      expect(await kinds("one")).toEqual(["asking"]);
      answers();
      await expect.poll(() => kinds("one"), { timeout: 60_000 }).toEqual(["asking", "paid"]);
    } finally {
      await browser.close();
      await mint.close();
    }
  }, 420_000);

  describe("one question after another, on one page", () => {
    let browser: Browser;
    let kept: BrowserContext;
    /** The account's newest follow list: a world hands it over with each change. */
    const keptFollows = { list: null as unknown };
    beforeAll(async () => {
      // The full Chromium, which gives BitLogin's frames their own storage with no press, as BitBrowser does: there a
      // world knows who is signed in without an Allow, and asks at the first post (docs/no-allow.md).
      browser = await playwright!.chromium.launch({ channel: "chromium" });
      kept = await browser.newContext({ serviceWorkers: "block" });
      await (await made(kept)).close();
    }, 180_000);
    afterAll(() => browser?.close());

    it.each(PAIRS.map((steps) => [steps.join(", then "), steps] as const))("an account just made: %s", async (_name, steps) => {
      const context = await browser.newContext({ serviceWorkers: "block" });
      try {
        expect(await walk(await made(context), steps, { list: null })).toEqual(wanted(steps));
      } finally {
        await context.close();
      }
    }, 240_000);

    it.each(PAIRS.map((steps) => [steps.join(", then "), steps] as const))("an account that was already there: %s", async (_name, steps) => {
      const page = await kept.newPage();
      try {
        await page.goto(`${shell}/`);
        expect(await walk(page, steps, keptFollows)).toEqual(wanted(steps));
      } finally {
        await page.close();
      }
    }, 120_000);
  });
});
