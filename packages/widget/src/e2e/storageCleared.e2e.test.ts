/**
 * A panel kept open while the browser clears its site's storage under it (2026-12-03: in a BitPortal tab open a long
 * while, signed out, then signed in below, the wallet said "Sign in first" until a reload). The panel's worker kept one
 * IndexedDB connection for its life; when the browser closed it, every read through it failed, and was read as "no
 * session". Here the panel is framed cross-site as a shell frames it, kept between openings, and its partitioned
 * storage is cleared through DevTools' own command, as clearing a site's data does.
 *
 * Runs where Playwright's Chromium is installed. Throwaway accounts made here, and stand-in relays; no mint is asked.
 * Another build's pages can be served instead, to watch what it does (nothing is then asserted):
 *
 *   BITLOGIN_CLEARED_DIST=<dist> BITLOGIN_CLEARED_OBSERVE=1 BITLOGIN_CLEARED_OUT=/tmp/cleared.json npx vitest run packages/widget/src/e2e/storageCleared.e2e.test.ts
 */
import { createServer, type Server } from "node:http";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MockRelay } from "../../../core/src/test-support/mockRelay.js";
import { startMockMint } from "../ecash/mockMint.js";
import { decodeNpub } from "@bitlogin/core/nostr";

const DIST = process.env.BITLOGIN_CLEARED_DIST ?? fileURLToPath(new URL("../../../demo/dist/", import.meta.url));
const OBSERVE = process.env.BITLOGIN_CLEARED_OBSERVE === "1";
const OUT = process.env.BITLOGIN_CLEARED_OUT ?? "";
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json" };

let playwright: typeof import("playwright") | null = null;
try {
  playwright = await import("playwright");
  if (!existsSync(playwright.chromium.executablePath())) playwright = null;
} catch {
  playwright = null;
}
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

function serveDist(relays: string): Promise<{ server: Server; origin: string }> {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    const relative = url.pathname.endsWith("/") ? `${url.pathname}index.html` : url.pathname;
    const file = join(DIST, normalize(relative).replace(/^(\.\.[/\\])+/u, ""));
    if (!existsSync(file)) return void res.writeHead(404).end();
    let body: Buffer | string = await readFile(file);
    if (["/connect/index.html", "/connect/panel/index.html"].includes(relative)) body = body.toString("utf8").replace('<html lang="en">', `<html lang="en" data-vault-relays="${relays}" data-discovery-relays="${relays}">`);
    res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" }).end(body);
  });
  return new Promise((done) => server.listen(0, "127.0.0.1", () => done({ server, origin: `http://localhost:${(server.address() as { port: number }).port}` })));
}

describe.skipIf(!playwright)("a kept panel whose site storage is cleared under it", () => {
  const relays: MockRelay[] = [];
  let signIn: { server: Server; origin: string };
  let client: { server: Server; origin: string };

  beforeAll(async () => {
    for (let i = 0; i < 3; i++) relays.push(await MockRelay.start());
    signIn = await serveDist(relays.map((r) => r.url).join(","));
    client = await new Promise((done) => {
      const server = createServer((_req, res) => {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
        res.end(`<!doctype html><meta charset="utf-8"><title>a shell</title>
<button id="open" style="position:absolute;left:0;top:0;width:120px;height:40px">Open</button>
<div id="slot" style="position:absolute;top:50px"></div>
<script type="module">
  const SIGNIN = "${signIn.origin}";
  window.said = [];
  addEventListener("message", (e) => { if (e.origin === SIGNIN && e.data && e.data.bitlogin === "bitlogin-panel") window.said.push({ ...e.data, at: Date.now() }); });
  window.nextMode = "account";
  document.getElementById("open").addEventListener("click", () => {
    const kept = document.getElementById("panel");
    if (kept) {
      kept.style.display = "";
      kept.contentWindow.postMessage({ bitlogin: "bitlogin-panel", v: 1, t: "show", mode: window.nextMode }, SIGNIN);
      return;
    }
    const panel = document.createElement("iframe");
    panel.id = "panel";
    panel.src = SIGNIN + "/connect/panel/";
    panel.style.cssText = "width:780px;height:1100px;border:0";
    document.getElementById("slot").replaceChildren(panel);
    const again = setInterval(() => {
      if (window.said.some((m) => m.t === "ready")) return clearInterval(again);
      panel.contentWindow?.postMessage({ bitlogin: "bitlogin-panel", v: 1, t: "hello", mode: window.nextMode }, SIGNIN);
    }, 50);
  });
</script>`);
      });
      server.listen(0, "127.0.0.1", () => done({ server, origin: `http://127.0.0.1:${(server.address() as { port: number }).port}` }));
    });
  }, 60_000);

  afterAll(async () => {
    signIn?.server.close();
    client?.server.close();
    for (const r of relays) await r.close();
  });

  it(
    "signed in again below, the wallet opens: no reload",
    async () => {
      const browser = await playwright!.chromium.launch();
      const results: Record<string, unknown>[] = [];
      try {
        const context = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1280, height: 1200 } });
        // On the test's word, a worker's restore answers as one whose storage connection is dead: nothing read, and why.
        await context.addInitScript(() => {
          if (!location.pathname.startsWith("/connect/")) return;
          const Real = window.Worker;
          // Every worker of the page, to ask each one directly what it does while signed out by clearing.
          const workers: { worker: Worker; send: (message: unknown) => void }[] = [];
          (window as any).askWorkers = (action: string, payload: unknown) =>
            Promise.all(
              workers.map(
                ({ worker, send }) =>
                  new Promise((done) => {
                    const id = `probe-${crypto.randomUUID()}`;
                    const on = (e: MessageEvent) => {
                      if (e.data?.id !== id) return;
                      worker.removeEventListener("message", on);
                      done({ ok: e.data.ok === true, error: e.data.ok ? undefined : String(e.data.error).slice(0, 160) });
                    };
                    worker.addEventListener("message", on);
                    setTimeout(() => (worker.removeEventListener("message", on), done({ ok: false, error: "no answer" })), 4000);
                    send({ id, action, payload });
                  })
              )
            );
          (window as any).Worker = class extends Real {
            constructor(url: string | URL, options?: WorkerOptions) {
              super(url, options);
              const send = this.postMessage.bind(this);
              workers.push({ worker: this, send });
              this.postMessage = (message: any, ...rest: any[]) => {
                // Sats in hand are kept for 8 s after a sign-out by clearing, not an hour: a test's switch, taken only
                // where BitLogin runs at a local address.
                if (message?.action === "configure") message = { ...message, payload: { ...message.payload, keepOnlyMs: 8000 } };
                if (message?.action === "ecashLoad" && (window as any).ecashAsDead) {
                  setTimeout(() => this.dispatchEvent(new MessageEvent("message", { data: { id: message.id, ok: false, error: "Failed to execute 'transaction' on 'IDBDatabase': The database connection is closing.", errorName: "InvalidStateError" } })), 50);
                  return;
                }
                if (message?.action === "restoreSession" && (window as any).restoreAsDead) {
                  setTimeout(() => this.dispatchEvent(new MessageEvent("message", { data: { id: message.id, ok: true, result: { restored: false, why: "InvalidStateError" } } })), 50);
                  return;
                }
                return (send as any)(message, ...rest);
              };
            }
          };
        });
        const page = await context.newPage();
        const warnings: string[] = [];
        page.on("console", (m) => m.type() === "warning" && /BitLogin panel/u.test(m.text()) && warnings.push(m.text()));
        const walletErrors: string[] = [];
        page.on("console", (m) => m.type() === "error" && /the wallet couldn't be opened/u.test(m.text()) && walletErrors.push(m.text()));
        await page.goto(`${client.origin}/`);
        const frame = () => page.frameLocator("#panel");
        const panelFrame = () => page.frames().find((f) => f.url().startsWith(`${signIn.origin}/connect/panel/`))!;
        const widget = () => frame().locator("#account-slot bitlogin-auth");

        /** A press in the panel's first 0.9 s after it is shown is ignored (§SW19.8). */
        const pressable = async () => {
          await page.waitForFunction(() => (window as any).said.some((m: { t: string }) => m.t === "ready"), undefined, { timeout: 120_000 });
          const last = (await page.evaluate(() => Math.max(0, ...(window as any).said.filter((m: { t: string }) => m.t === "ready" || m.t === "size").map((m: { at: number }) => m.at)))) as number;
          const wait = last + 1100 - Date.now();
          if (wait > 0) await sleep(wait);
        };
        /** The shell's button, for a mode: the kept frame is hidden, then shown in that mode, as BitPortal's shell does. */
        const press = async (mode: string) => {
          if (await page.locator("#panel").count()) {
            await page.evaluate((signin) => {
              const kept = document.getElementById("panel") as HTMLIFrameElement;
              kept.contentWindow!.postMessage({ bitlogin: "bitlogin-panel", v: 1, t: "hide" }, signin);
              kept.style.display = "none";
            }, signIn.origin);
            await sleep(300);
          }
          await page.evaluate((m) => ((window as any).nextMode = m), mode);
          await page.mouse.click(60, 20);
        };
        /**
         * What the wallet's door showed, and how long it took from the press: the wallet's screen, "Sign in first", or,
         * where neither came, what the panel was showing when the wallet said it couldn't be opened, or at 30 s.
         */
        const door = async (step: string) => {
          await press("wallet");
          const at = Date.now();
          let seen: { wallet: boolean; status: string; text: string } | null = null;
          while (Date.now() - at < 30_000) {
            seen = await panelFrame()
              .evaluate(() => {
                const visible = (sel: string) => {
                  const e = document.querySelector(sel) as HTMLElement | null;
                  return !!e && !e.closest("[hidden]") && e.offsetParent !== null;
                };
                return { wallet: visible('[data-ecash="setup"]') || visible('[data-ecash="home"]'), status: document.getElementById("status")?.textContent?.trim() ?? "", text: document.body.innerText.replace(/\s+/gu, " ").slice(0, 300) };
              })
              .catch(() => null);
            if (seen && (seen.wallet || /^Sign in first/u.test(seen.status) || /couldn't be opened/u.test(seen.text))) break;
            await sleep(50);
          }
          const tookMs = Date.now() - at;
          const opened = !!seen?.wallet;
          const status = seen?.status ?? "";
          const result = { step, opened, status, tookMs, ...(opened || status ? {} : { showing: seen?.text ?? "" }) };
          results.push(result);
          if (OUT) await writeFile(OUT, JSON.stringify(results, null, 2));
          return result;
        };
        /**
         * Press, and press again until what it opens is there: a press in the panel's first moments after a showing is
         * dropped (§SW19.8), and the box below may draw its first screen again as its first look finishes.
         */
        const pressUntil = async (button: ReturnType<typeof widget>, opens: ReturnType<typeof widget>) => {
          for (let tries = 0; ; tries++) {
            await button.click();
            if (await opens.waitFor({ timeout: 3000 }).then(() => true, () => false)) return;
            if (tries >= 3) throw new Error(`a press below opened nothing: ${await boxSays()}`);
            await sleep(500);
          }
        };
        /** What the account box below says, for a step that waited for it in vain. */
        const boxSays = () =>
          panelFrame().evaluate(() => {
            const box = document.querySelector("#account-slot bitlogin-auth");
            return `boxes:${document.querySelectorAll("#account-slot bitlogin-auth").length} box:${(box?.shadowRoot?.textContent ?? "").replace(/\s+/gu, " ").slice(0, 400)} status:${document.getElementById("status")?.textContent}`;
          });
        const makeAccount = async () => {
          await widget()
            .locator('[data-action="goto-create"]')
            .waitFor({ timeout: 60_000 })
            .catch(async (err) => {
              throw new Error(`no new account below: ${await boxSays()} (${err})`);
            });
          await pressable();
          await pressUntil(widget().locator('[data-action="goto-create"]'), widget().locator('form[data-form="create-name"] input[name="loginName"]'));
          const loginName = `cleared-${Date.now().toString(36)}`;
          await widget().locator('form[data-form="create-name"] input[name="loginName"]').fill(loginName);
          await widget().locator('form[data-form="create-name"] button[type="submit"]').click();
          const password = ((await widget().locator("#credential-box").textContent()) ?? "").trim();
          await widget().locator("#saved-check").check();
          await widget().locator('form[data-form="create-credential"] button[type="submit"]').click();
          await widget().locator(".phrase-word").first().waitFor({ timeout: 120_000 });
          const words = (await widget().locator(".phrase-word").allTextContents()).map((c) => c.replace(/^\s*\d+\.\s*/u, "").trim());
          await widget().locator('[data-action="goto-verify-phrase"]').click();
          const inputs = widget().locator('form[data-form="verify-phrase"] input');
          for (let i = 0; i < (await inputs.count()); i++) await inputs.nth(i).fill(words[Number((await inputs.nth(i).getAttribute("name"))!.replace("confirm-", ""))]!);
          await widget().locator('form[data-form="verify-phrase"] button[type="submit"]').click();
          await widget().locator(".pubkey").waitFor({ timeout: 120_000 });
          return { loginName, password };
        };
        const signInBelow = async (who: { loginName: string; password: string }) => {
          await widget()
            .locator('[data-action="goto-login"]')
            .waitFor({ timeout: 60_000 })
            .catch(async (err) => {
              throw new Error(`no sign-in below: ${await boxSays()} (${err})`);
            });
          await pressUntil(widget().locator('[data-action="goto-login"]'), widget().locator('form[data-form="login"] input[name="loginName"]'));
          await widget().locator('form[data-form="login"] input[name="loginName"]').fill(who.loginName);
          await widget().locator('form[data-form="login"] input[name="password"]').fill(who.password);
          await widget().locator('form[data-form="login"] button[type="submit"]').click();
          await widget().locator(".pubkey").waitFor({ timeout: 120_000 });
        };
        /** Clear the panel's own storage, partitioned under the shell's site, as clearing a site's data does. */
        const clearPanelStorage = async () => {
          const cdp = await context.newCDPSession(page);
          const { frameTree } = (await cdp.send("Page.getFrameTree")) as { frameTree: { frame: { id: string }; childFrames?: { frame: { id: string; url: string } }[] } };
          const child = frameTree.childFrames?.find((f) => f.frame.url.startsWith(`${signIn.origin}/connect/panel/`));
          const { storageKey } = (await cdp.send("Storage.getStorageKeyForFrame", { frameId: child!.frame.id })) as { storageKey: string };
          await cdp.send("Storage.clearDataForStorageKey", { storageKey, storageTypes: "indexeddb" });
          await cdp.detach();
          results.push({ step: "the panel's storage cleared", storageKey });
          await sleep(500);
        };
        /** The account page's Back: its box below goes, so the next showing of the account page makes a new one. */
        const back = async () => {
          for (let tries = 0; ; tries++) {
            await frame().locator("#account-back").click();
            const gone = await panelFrame()
              .waitForFunction(() => document.getElementById("account-slot")!.childElementCount === 0, undefined, { timeout: 3000 })
              .then(() => true)
              .catch(() => false);
            if (gone) break;
            // A press the panel dropped, as it drops one in its first moments after a showing (§SW19.8).
            if (tries >= 3) throw new Error(`Back left the account box: ${await boxSays()}`);
            await sleep(1000);
          }
          await sleep(300);
        };
        /** A new account box below: the account page shown, left with Back, and shown again. */
        const freshBoxBelow = async () => {
          await press("account");
          await pressable();
          await back();
          await press("account");
          await pressable();
        };
        const CLEARED = /BitLogin data was cleared, so you're signed out here/u;
        /** Hidden, as the shell hides it between openings. */
        const hidePanel = async () => {
          await page.evaluate((signin) => {
            const kept = document.getElementById("panel") as HTMLIFrameElement;
            kept.contentWindow!.postMessage({ bitlogin: "bitlogin-panel", v: 1, t: "hide" }, signin);
            kept.style.display = "none";
          }, signIn.origin);
          await sleep(300);
        };

        // ---- As he found it: signed in, the wallet used, the panel left open and hidden. The browser lets the panel's
        // storage go meanwhile; nobody presses Sign out. Shown again: signed out. Then his sequence.
        await page.mouse.click(60, 20);
        const first = await makeAccount();
        await pressable();
        await back();
        await door("he: signed in, the wallet opened");
        await hidePanel();
        await clearPanelStorage();
        const foundOut = await door("he: shown again, found signed out, Ecash wallet pressed");
        await pressable();
        await signInBelow(first);
        const sameAccount = await door("he: signed in below, Ecash wallet pressed again");

        // ---- Signed out by clearing (2026-12-03, the owner: "Yes, sign it out for bitlogin clear data"; on sats in hand:
        // "Yes, save them first"), under an open wallet with an invoice to add sats waiting.
        const mint = await startMockMint();
        let walletKept: Record<string, unknown> = {};
        let probes: Record<string, unknown> = {};
        let afterGrace: Record<string, unknown> = {};
        let notKept: Record<string, unknown> = {};
        let another: Record<string, unknown> = {};
        const panelText = async () => (await panelFrame().evaluate(() => document.body.innerText.replace(/\s+/gu, " "))) as string;
        const panelSays = async (re: RegExp, ms: number) => {
          for (const until = Date.now() + ms; Date.now() < until; await sleep(200)) if (re.test(await panelText())) return true;
          return false;
        };
        const kinds = () => relays.flatMap((r) => r.storedEventKinds());
        const count = (list: number[], kind: number) => list.filter((k) => k === kind).length;
        const invoiceThenClear = async () => {
          await pressUntil(frame().locator("#ecash-go-fund") as never, frame().locator("#ecash-fund-amount") as never);
          await frame().locator("#ecash-fund-amount").fill("20");
          await frame().locator('#ecash-fund-form button[type="submit"]').click();
          await frame().locator("#ecash-qr svg").waitFor({ timeout: 30_000 });
          const at = Date.now();
          await clearPanelStorage();
          await frame().locator("#status").filter({ hasText: CLEARED }).waitFor({ timeout: 30_000 });
          return { at, saidInMs: Date.now() - at };
        };
        const signInAgain = async () => {
          await press("account");
          await pressable();
          const boxSaid = await widget().locator(".notice.error").filter({ hasText: CLEARED }).count();
          await signInBelow(first);
          return boxSaid;
        };
        const total = async () => {
          await frame().locator("#ecash-total").waitFor({ state: "visible", timeout: 60_000 }).catch(() => undefined);
          return ((await frame().locator("#ecash-total").textContent().catch(() => "")) ?? "").trim();
        };
        try {
          await frame().locator("#ecash-mint").fill(mint.url);
          await pressable();
          await frame().locator('#ecash-mint-form button[type="submit"]').click();
          await frame().locator('[data-ecash="home"]').waitFor({ state: "visible", timeout: 60_000 });
          const me = decodeNpub(((await widget().locator(".who .pubkey").textContent()) ?? "").trim());

          // 1. Paid within the grace: kept, to relays only, as a keep alone (no deletion, no history), and said so.
          const one = await invoiceThenClear();
          const before = kinds();
          mint.payAllFunding();
          const added = await panelSays(/Added 20 sats\. Sats received just now were saved to your account\./u, 60_000);
          const after = kinds();
          // Nothing but a keep passes while signed out this way: asked of every worker of the page, directly.
          const ask = (action: string, payload: unknown) => panelFrame().evaluate(([a, p]) => (window as any).askWorkers(a, p), [action, payload] as const) as Promise<{ ok: boolean; error?: string }[]>;
          const fakeKeep = [{ mint: mint.url, proofs: [{ id: "00ad268c4d1f5826", amount: 1, secret: "probe", C: `02${"c".repeat(64)}` }] }];
          probes = {
            spend: await ask("ecashLoad", {}),
            destroyOnly: await ask("ecashRoll", { destroy: ["a-record-on-relays"], keep: [] }),
            historyOnly: await ask("ecashRoll", { destroy: [], keep: [], history: { direction: "in", amount: 5 } }),
            sign: await ask("signEvent", { kind: 1, content: "after the clear", tags: [] }),
            trial: await ask("ecashKeepTrial", { trial: { mint: mint.url, keysetId: "00ad268c4d1f5826", outcome: "passed" } })
          };
          // 2. Past the grace: not even a keep.
          await sleep(Math.max(0, one.at + 11_000 - Date.now()));
          const keepAfterGrace = await ask("ecashRoll", { destroy: [], keep: fakeKeep });
          const boxSaid = await signInAgain();
          const opened = (await door("signed in again after the clear: the wallet")).opened;
          walletKept = {
            step: "cleared under an open wallet, an invoice paid within the grace",
            saidInMs: one.saidInMs,
            added,
            tokensWritten: count(after, 7375) - count(before, 7375),
            historyWritten: count(after, 7376) - count(before, 7376),
            deletionsWritten: count(after, 5) - count(before, 5),
            boxSaid,
            opened,
            total: await total(),
            keepAfterGrace
          };
          results.push(walletKept, { step: "asked of every worker while signed out by clearing", ...probes });

          // 3. Paid after the grace: the mint isn't asked, the invoice waits on screen, and signing in again claims it.
          const two = await invoiceThenClear();
          await sleep(Math.max(0, two.at + 11_000 - Date.now()));
          const signedBefore = mint.signedCount();
          mint.payAllFunding();
          const waiting = await panelSays(/Your invoice is paid and its sats are waiting at the mint/u, 30_000);
          const signedWhileOut = mint.signedCount() - signedBefore;
          await signInAgain();
          let claimedAfter = false;
          for (const until = Date.now() + 30_000; Date.now() < until && !claimedAfter; await sleep(500)) claimedAfter = mint.signedCount() > signedBefore;
          await door("signed in again after the grace: the wallet");
          afterGrace = { step: "an invoice paid after the grace", waiting, signedWhileOut, claimedAfter, total: await total() };
          results.push(afterGrace);

          // 4. No relay takes the keep: said with the amount, and never that it was saved.
          for (const relay of relays) relay.refusePublishFrom.add(me);
          await invoiceThenClear();
          mint.payAllFunding();
          const told = await panelSays(/No relay took the 20 sats just received/u, 60_000);
          const text = await panelText();
          for (const relay of relays) relay.refusePublishFrom.delete(me);
          notKept = { step: "no relay takes the keep", told, restore: /Restore from the mints/u.test(text), saidSaved: /were saved to your account/u.test(text) };
          results.push(notKept);
          await signInAgain();
          await door("signed in again after no relay took the keep");

          // 5. Another account signs in below while the first one's invoice is open, and then it is paid: nothing of it
          // goes to the other account, and the mint isn't asked for it.
          const three = await invoiceThenClear();
          await press("account");
          await pressable();
          await makeAccount();
          const theirs = decodeNpub(((await widget().locator(".who .pubkey").textContent()) ?? "").trim());
          await sleep(Math.max(0, three.at + 11_000 - Date.now()));
          const signedBeforeAnother = mint.signedCount();
          mint.payAllFunding();
          await sleep(6000);
          const to = (who: string) => relays.flatMap((r) => r.storedEvents()).filter((e) => e.pubkey === who && (e.kind === 7375 || e.kind === 7376)).length;
          another = { step: "an invoice paid with another account signed in below", differs: theirs !== me, toTheOther: to(theirs), signed: mint.signedCount() - signedBeforeAnother, saidAdded: /Added 20 sats/u.test(await panelText()) };
          results.push(another);
          await clearPanelStorage();
          await freshBoxBelow();
          await signInBelow(first);
          await door("signed in again as the first account");
          if (OUT) await writeFile(OUT, JSON.stringify(results, null, 2));
        } finally {
          await mint.close();
        }
        // ---- The console line on the other path: the same account, already taken up by the panel's worker, so the
        // door goes in, and the wallet's own read fails as a dead connection's does. Its error is named.
        await panelFrame().evaluate(() => ((window as any).ecashAsDead = true));
        const walletDead = await door("the wallet's read made to fail as a dead connection's, same account");
        // A wallet with a balance shows it from this browser at once, then says it couldn't be opened: the line follows.
        for (let i = 0; i < 100 && walletErrors.length === 0; i++) await sleep(100);
        await panelFrame().evaluate(() => ((window as any).ecashAsDead = false));

        // ---- Cleared under the account box mid-rotation: the rotation finishes on relays, and nothing of the session is
        // written back here. The box says so; the new password signs in again.
        await press("account");
        await pressable();
        await pressUntil(widget().locator('[data-action="goto-change-password"]'), widget().locator("#oldPassword"));
        await widget().locator("#oldPassword").fill(first.password);
        // The new password is made just after its screen is drawn (#118): read once it is here, not before.
        await expect.poll(() => widget().locator("#generatedPassword").inputValue(), { timeout: 30_000 }).not.toBe("");
        const newPassword = await widget().locator("#generatedPassword").inputValue();
        await widget().locator('form[data-form="change-password"] button[type="submit"]').click();
        await clearPanelStorage();
        await widget().locator(".notice.error").filter({ hasText: CLEARED }).waitFor({ timeout: 180_000 });
        const keysAfterRotation = (await panelFrame().evaluate(async () => {
          if (!(await indexedDB.databases()).some((d) => d.name === "bitlogin")) return [];
          const db = await new Promise<IDBDatabase>((ok, no) => {
            const r = indexedDB.open("bitlogin");
            r.onsuccess = () => ok(r.result);
            r.onerror = () => no(r.error);
          });
          if (!db.objectStoreNames.contains("kv")) return (db.close(), []);
          const keys = await new Promise<string[]>((ok) => {
            const r = db.transaction("kv").objectStore("kv").getAllKeys();
            r.onsuccess = () => ok(r.result.map(String));
          });
          db.close();
          return keys;
        })) as string[];
        const rotation = { step: "cleared under the account box mid-rotation", sessionWrittenBack: keysAfterRotation.some((k) => k === "bitlogin:session:v1" || k.startsWith("bitlogin:kept-session:v1:") || k === "bitlogin:session-public:v1"), signedInBelow: await widget().locator(".who .pubkey").count() };
        results.push(rotation);
        first.password = newPassword;
        await signInBelow(first);

        // ---- Cleared again, and another account made below, in a new account box. Then the wallet.
        await clearPanelStorage();
        await freshBoxBelow();
        await makeAccount();
        const otherAccount = await door("signed in below as another account, after a second clear");
        // ---- The console line: a restore that read nothing, for a reason, while this browser says someone is
        // signed in. Cleared once more, signed in below as the first account, and the panel's worker made to fail.
        await clearPanelStorage();
        await freshBoxBelow();
        await signInBelow(first);
        await panelFrame().evaluate(() => ((window as any).restoreAsDead = true));
        const deadWorker = await door("the panel's worker made to read nothing, signed in below");
        await panelFrame().evaluate(() => ((window as any).restoreAsDead = false));
        results.push({ warnings, walletErrors });

        if (OUT) await writeFile(OUT, JSON.stringify(results, null, 2));
        if (!OBSERVE) {
          expect(foundOut.status).toMatch(/^Sign in first/u);
          expect(sameAccount.opened, JSON.stringify(sameAccount)).toBe(true);
          expect(walletKept).toMatchObject({ added: true, historyWritten: 0, deletionsWritten: 0, boxSaid: 1, opened: true });
          expect(walletKept.tokensWritten).toBeGreaterThan(0);
          expect((walletKept.keepAfterGrace as { ok: boolean }[]).some((a) => a.ok)).toBe(false);
          for (const [what, answers] of Object.entries(probes)) {
            const list = answers as { ok: boolean; error?: string }[];
            expect(list.some((a) => a.ok), what).toBe(false);
            expect(list.some((a) => a.error !== "no answer"), what).toBe(true);
          }
          expect(afterGrace).toMatchObject({ waiting: true, signedWhileOut: 0, claimedAfter: true });
          expect(String(afterGrace.total)).toMatch(/\b40\b/u);
          expect(notKept).toMatchObject({ told: true, restore: true, saidSaved: false });
          expect(another).toMatchObject({ differs: true, toTheOther: 0, signed: 0, saidAdded: false });
          expect(rotation).toMatchObject({ sessionWrittenBack: false, signedInBelow: 0 });
          expect(String(walletKept.total)).toMatch(/\b20\b/u);
          expect(walletDead.status).toBe("");
          expect(walletErrors).toHaveLength(1);
          expect(walletErrors[0]).toContain("the wallet couldn't be opened (InvalidStateError)");
          expect(otherAccount.opened, JSON.stringify(otherAccount)).toBe(true);
          expect(deadWorker.opened).toBe(false);
          expect(warnings).toHaveLength(1);
          expect(warnings[0]).toContain("(InvalidStateError)");
          // No key, no account: nothing that names who.
          expect(warnings[0]).not.toMatch(/[0-9a-f]{64}|npub1|cleared-/u);
        }
      } finally {
        await browser.close();
      }
    },
    600_000
  );
});
