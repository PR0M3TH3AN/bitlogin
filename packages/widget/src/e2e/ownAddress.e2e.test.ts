/**
 * "My account" at bitlogin.network's own address (docs/account-at-its-own-address.md, 2026-12-08).
 *
 * Opened by its own address, with no site having opened it, `/connect/` is the panel's own account page: the same
 * widget and the same doors. It is not the "nothing to do here" it said before. A door opens straight from the address,
 * with the lock's PIN first where the lock is on. Whoever is signed in at the site's own storage (the demo, or the old
 * Try it page) is signed in there at once. The private key asks for a fresh proof, as in the panel. A window a site
 * opened is unchanged.
 *
 * Everything is on this machine: BitLogin's built pages and three stand-in relays. A throwaway account only; no mint is
 * asked anything.
 */
import { createServer, type Server } from "node:http";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MockRelay } from "../../../core/src/test-support/mockRelay.js";
import { startMockUnlock } from "../pay/mockUnlock.js";
import { liveHeaders } from "./liveHeaders.js";
import { ACCOUNT_NAME } from "../embedded/names.js";

const DIST = fileURLToPath(new URL("../../../demo/dist/", import.meta.url));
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

describe.skipIf(!playwright)("your account at BitLogin's own address", () => {
  const relays: MockRelay[] = [];
  let site: { server: Server; origin: string };

  beforeAll(async () => {
    // Three: an account is made only once enough relays hold it.
    for (let i = 0; i < 3; i++) relays.push(await MockRelay.start());
    site = await serveDist(relays.map((relay) => relay.url).join(","));
  }, 60_000);

  afterAll(async () => {
    site?.server.close();
    for (const relay of relays) await relay.close();
  });

  it("the public form only reviews a current menu draft and never publishes from the port", async () => {
    const browser = await playwright!.chromium.launch();
    try {
      const context = await browser.newContext({serviceWorkers:"block"});
      const page = await context.newPage();
      await page.goto(site.origin + "/connect/");
      // Import in the browser so Vite does not rewrite it as a server-side module.
      await page.evaluate('import("/assets/profile-editor.js").then(m => { window.testEditor=m.editProfile; })');
      const result = await page.evaluate(async () => {
        const editProfile = (window as any).testEditor;
        const root = document.body.appendChild(document.createElement("section"));
        let saves = 0;
        let same = true;
        const cancel = editProfile({
          root, account:{pubkey:"me",npub:"test"}, current:async()=>same, close:()=>{}, published:()=>{},
          worker:{
            publicProfileRead:async()=>({pubkey:"me",revision:"1",fields:{name:"First",display_name:"",about:""}}),
            publicProfileSave:async()=>{ saves++; return {accepted:2}; }
          }
        });
        await new Promise(done=>setTimeout(done,0));
        const updated=["Public","Second","About"];
        const stale=cancel.draft();
        const input=root.querySelector("input")!;
        input.value="Local";
        await stale.review(updated);
        const local=input.value;
        same=false;
        await cancel.draft().review(updated);
        const changed=input.value;
        same=true;
        await cancel.draft().review(updated);
        const preview=root.querySelector(".profile-after")?.textContent;
        const done=cancel.draft();
        cancel();
        return {local,changed,preview,reviewClosed:!done,saves,empty:!root.childElementCount};
      });
      expect(result).toEqual({local:"Local",changed:"Local",preview:"Public",reviewClosed:true,saves:0,empty:true});

      // An existing multi-line bio must survive both the headset's single-line
      // draft and a second trip through the page's own edit form.
      const about = "First line\r\nSecond line\nThird line";
      const lines = await page.evaluate(async bio => {
        const root = document.body.appendChild(document.createElement("section"));
        root.id = "bio-test";
        const editor = (window as any).testEditor({
          root, account:{pubkey:"me",npub:"test"}, current:async()=>true, close:()=>{}, published:()=>{},
          worker:{
            publicProfileRead:async()=>({pubkey:"me",revision:"1",fields:{name:"First",display_name:"",about:bio}}),
            publicProfileSave:async(draft:unknown)=>{ (window as any).savedDraft=draft; return {accepted:2}; }
          }
        });
        await new Promise(done=>setTimeout(done,0));
        const draft=editor.draft();
        await draft.review(["Updated","",draft.lines[2]]);
        return draft.lines;
      }, about);
      expect(lines[2]).toBe("First line Second line Third line");
      const form = page.locator("#bio-test");
      expect(await form.locator("strong").allTextContents()).toEqual(["Public username"]);
      await form.getByText("Keep editing").click();
      await form.getByLabel("Display name").fill("New display");
      await form.getByText("Review changes").click();
      expect(await form.locator("strong").allTextContents()).toEqual(["Public username","Display name"]);
      await page.waitForTimeout(550);
      await form.getByText("Publish public profile").click();
      await form.getByText("Done",{exact:true}).waitFor({timeout:3000});
      expect(await page.evaluate(()=>(window as any).savedDraft.fields))
        .toEqual({name:"Updated",display_name:"New display",about});

      // Where tips go: asked whether it answers before anything is shown for publishing, and never part of the headset's draft.
      await page.evaluate(async () => {
        const root = document.body.appendChild(document.createElement("section"));
        root.id = "address-test";
        (window as any).asked = [];
        (window as any).addressEditor = (window as any).testEditor({
          root, account:{pubkey:"me",npub:"test"}, current:async()=>true, close:()=>{}, published:()=>{},
          answers:async(address:string)=>{ (window as any).asked.push(address); if (address.startsWith("off@")) throw new TypeError("offline"); return address === "me@wallet.example"; },
          worker:{
            publicProfileRead:async()=>({pubkey:"me",revision:"1",older:true,fields:{name:"First",display_name:"",about:"",lud16:"old@wallet.example"}}),
            publicProfileSave:async(draft:unknown)=>{ (window as any).savedAddress=draft; return {accepted:2}; }
          }
        });
        await new Promise(done=>setTimeout(done,0));
      });
      const tips = page.locator("#address-test");
      expect(await page.evaluate(()=>(window as any).addressEditor.draft().lines)).toEqual(["First","",""]);
      const address = tips.getByLabel("Lightning address for tips");
      for (const [typed, said] of [["nobody@wallet.example","didn't answer as a Lightning address"],["off@wallet.example","couldn't be checked just now"]] as const) {
        await address.fill(typed);
        await tips.getByText("Review changes").click();
        await tips.locator('[role="alert"]', {hasText:said}).waitFor({timeout:3000});
        expect(await tips.getByText("Publish public profile").count()).toBe(0);
        expect(await address.inputValue()).toBe(typed);
      }
      await address.fill("Me@Wallet.example");
      await tips.getByText("Review changes").click();
      await tips.getByText("From now on, tips to you go to this address.").waitFor({timeout:3000});
      expect(await tips.getByText("An older payment address in your profile is taken out too").count()).toBe(1);
      expect(await tips.locator(".profile-after").allTextContents()).toEqual(["me@wallet.example"]);
      await page.waitForTimeout(550);
      await tips.getByText("Publish public profile").click();
      await tips.getByText("Done",{exact:true}).waitFor({timeout:3000});
      expect(await page.evaluate(()=>[(window as any).asked,(window as any).savedAddress.fields.lud16]))
        .toEqual([["nobody@wallet.example","off@wallet.example","me@wallet.example"],"me@wallet.example"]);
    } finally { await browser.close(); }
  },30000);

  it(
    "is the account page, signed out and signed in, with its doors, the lock and a fresh proof for the key",
    async () => {
      const browser = await playwright!.chromium.launch();
      try {
        const context = await browser.newContext({ serviceWorkers: "block" });
        const page = await context.newPage();
        const errors: string[] = [];
        page.on("pageerror", (e) => errors.push(String(e).slice(0, 300)));

        // ---- Signed out, at its own address: the account page, offering sign-in, never "nothing to do here".
        await page.goto(`${site.origin}/connect/`, { waitUntil: "domcontentloaded" });
        const own = page.locator("#account-slot bitlogin-auth");
        await own.locator('[data-action="goto-create"]').waitFor({ timeout: 60_000 });
        expect(await page.locator("#account h1").textContent()).toBe(ACCOUNT_NAME);
        for (const door of ["#open-files", "#open-library", "#open-ecash"]) expect(await page.locator(door).isVisible()).toBe(true);
        expect(await page.locator("#account-back").isVisible()).toBe(false);
        expect(await page.locator("nav .links a.active").textContent()).toBe(ACCOUNT_NAME);
        expect(await page.locator("#status").textContent()).not.toContain("nothing to do here");
        expect(await page.title()).toBe(`BitLogin — ${ACCOUNT_NAME}`);
        expect(await own.getAttribute("fresh-secrets")).toBe("");

        // ---- A door from the address, signed out: the account page, saying to sign in first.
        await page.goto(`${site.origin}/connect/#purchases`, { waitUntil: "domcontentloaded" });
        await page.locator("#status", { hasText: "Sign in first, below. Then open Purchases." }).waitFor({ timeout: 60_000 });
        expect(await page.locator("#account").isVisible()).toBe(true);

        // ---- A throwaway account, made at the demo: the site's own storage, as the old Try it page had it.
        await page.goto(`${site.origin}/demo.html`, { waitUntil: "domcontentloaded" });
        const demo = page.locator("#bitlogin-widget");
        await demo.locator('[data-action="goto-create"]').click({ timeout: 60_000 });
        await demo.locator('form[data-form="create-name"] input[name="loginName"]').fill(`own-${Date.now().toString(36)}`);
        await demo.locator('form[data-form="create-name"] button[type="submit"]').click();
        await demo.locator("#credential-box").waitFor({ timeout: 60_000 });
        await demo.locator("#saved-check").check();
        await demo.locator('form[data-form="create-credential"] button[type="submit"]').click();
        await demo.locator(".phrase-word").first().waitFor({ timeout: 120_000 }).catch(async (error) => {
          throw new Error(`No recovery phrase came. The demo said: ${((await demo.evaluate((e) => e.shadowRoot?.textContent ?? "").catch(() => "")) as string).replace(/\s+/gu, " ").slice(0, 600)}`, { cause: error });
        });
        const words = (await demo.locator(".phrase-word").allTextContents()).map((c) => c.replace(/^\s*\d+\.\s*/u, "").trim());
        await demo.locator('[data-action="goto-verify-phrase"]').click();
        const inputs = demo.locator('form[data-form="verify-phrase"] input');
        for (let i = 0; i < (await inputs.count()); i++) await inputs.nth(i).fill(words[Number((await inputs.nth(i).getAttribute("name"))!.replace("confirm-", ""))]!);
        await demo.locator('form[data-form="verify-phrase"] button[type="submit"]').click();
        const npub = ((await demo.locator(".pubkey").first().textContent({ timeout: 120_000 })) ?? "").trim();
        expect(npub).toMatch(/npub1/u);

        // The public profile uses a separate review and a real user click on the account page.
        await page.setViewportSize({width:480,height:760});
        await page.goto(`${site.origin}/connect/#profile`, { waitUntil: "domcontentloaded" });
        const editor=page.locator("#public-profile");
        await page.evaluate(() => {
          (window as any).nswp = { signedIn: async (info: { name?: string }) => { (window as any).seenName = info?.name; } };
        });
        await editor.getByLabel("Public username").waitFor({timeout:15000});
        await editor.getByLabel("Public username").fill("guest-sample");
        await editor.getByLabel("Display name").fill("Sample Visitor");
        await editor.getByLabel("About you").fill("Building a little world.");
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        if (process.env.PROFILE_SHOTS) await editor.screenshot({ path:join(process.env.PROFILE_SHOTS,"edit.png") });
        await editor.getByText("Review changes").click();
        await editor.getByText("Keep editing").click();
        expect(await editor.getByLabel("Display name").inputValue()).toBe("Sample Visitor");
        await editor.getByText("Review changes").click();
        const published=()=>relays.filter(r=>r.storedEvents().some(e=>e.kind===0 && JSON.parse(e.content).name==="guest-sample"));
        const publish = editor.getByText("Publish public profile");
        await publish.evaluate(el => (el as HTMLButtonElement).click());
        expect(published()).toHaveLength(0);
        if (process.env.PROFILE_SHOTS) await editor.screenshot({ path:join(process.env.PROFILE_SHOTS,"review.png") });
        // An existing profile and its replacement must be in distinct seconds.
        await page.waitForTimeout(1100);
        await publish.click();
        await editor.getByText("Done",{exact:true}).waitFor({timeout:15000});
        expect(published().length).toBeGreaterThanOrEqual(2);
        expect(await page.evaluate(() => (window as any).seenName)).toBe("Sample Visitor");
        await page.reload();
        await editor.getByLabel("Display name").waitFor({timeout:15000});
        expect(await editor.getByLabel("Display name").inputValue()).toBe("Sample Visitor");
        expect(await editor.getByLabel("About you").inputValue()).toBe("Building a little world.");
        // The address for tips, from the page's own check to the signed profile: one that answers, and one that doesn't.
        const payee = await startMockUnlock({ invoice: () => "", paid: () => false });
        try {
          await editor.getByLabel("Lightning address for tips").fill("nobody@127.0.0.1:1");
          await editor.getByText("Review changes").click();
          await editor.locator('[role="alert"]', { hasText: "didn't answer as a Lightning address" }).waitFor({ timeout: 30_000 });
          if (process.env.PROFILE_SHOTS) await editor.screenshot({ path: join(process.env.PROFILE_SHOTS, "tips-no-answer.png") });
          await editor.getByLabel("Lightning address for tips").fill(payee.address("ada"));
          await editor.getByText("Review changes").click();
          await editor.getByText("From now on, tips to you go to this address.").waitFor({ timeout: 30_000 });
          if (process.env.PROFILE_SHOTS) await editor.screenshot({ path: join(process.env.PROFILE_SHOTS, "tips-review.png") });
          await page.waitForTimeout(1100);
          await editor.getByText("Publish public profile").click();
          await editor.getByText("Done", { exact: true }).waitFor({ timeout: 15_000 });
          expect(relays.filter((r) => r.storedEvents().some((e) => e.kind === 0 && JSON.parse(e.content).lud16 === payee.address("ada"))).length).toBeGreaterThanOrEqual(2);
          await page.reload();
          await editor.getByLabel("Display name").waitFor({ timeout: 15_000 });
          expect(await editor.getByLabel("Lightning address for tips").inputValue()).toBe(payee.address("ada"));
        } finally {
          await payee.close();
        }
        // A door opened by its address says who is signed in too, though the account page is never drawn (2026-12-23):
        // BitBrowser holds its window to the room open until somebody is.
        for (const door of ["files", "wallet"]) {
          const direct = await context.newPage();
          await direct.addInitScript(() => {
            (window as any).told = [];
            (window as any).nswp = { signedIn: async (info: unknown) => void (window as any).told.push(info) };
          });
          await direct.goto(`${site.origin}/connect/#${door}`, { waitUntil: "domcontentloaded" });
          await direct.waitForFunction(() => (window as any).told.length > 0, null, { timeout: 30_000 });
          expect(((await direct.evaluate(() => (window as any).told)) as { npub: string }[]).map((one) => one?.npub), door).toEqual([npub]);
          expect(await direct.locator("#account").isVisible(), door).toBe(false);
          await direct.close();
        }
        // Another tab switches the public session after the page's own check but before signing.
        const other = await context.newPage();
        await other.goto(site.origin + "/assets/profile-editor.js");
        const replacePublic = (restore: boolean) => other.evaluate(async restore => {
          const key = "bitlogin:session-public:v1";
          const db = await new Promise<IDBDatabase>((resolve,reject) => {
            const r = indexedDB.open("bitlogin");
            r.onsuccess = () => resolve(r.result);
            r.onerror = () => reject(r.error);
          });
          try {
            await new Promise<void>((resolve,reject) => {
              const tx = db.transaction("kv","readwrite");
              const kv = tx.objectStore("kv");
              const get = kv.get(key);
              get.onsuccess = () => {
                if (!restore) (window as any).originalPublic = get.result;
                kv.put(restore ? (window as any).originalPublic : JSON.stringify({pubkey:"b".repeat(64),npub:"stand-in"}),key);
              };
              tx.oncomplete = () => resolve();
              tx.onabort = () => reject(tx.error);
            });
          } finally { db.close(); }
        },restore);
        await page.bringToFront();
        await editor.getByLabel("Public username").fill("must-not-publish");
        await editor.getByText("Review changes").click();
        await page.waitForTimeout(1100);
        // The mock relay consults its EOSE delay only after receiving a query.
        let started = false;
        for (const relay of relays) Object.defineProperty(relay,"eoseDelayMs",{configurable:true,get(){ started=true; return 750; }});
        try {
          await publish.click();
          await expect.poll(() => started,{timeout:3000,interval:10}).toBe(true);
          await replacePublic(false);
          await editor.getByText("Couldn’t confirm publication.",{exact:false}).waitFor({timeout:10000});
          expect(relays.some(r=>r.storedEvents().some(e=>e.kind===0 && JSON.parse(e.content).name==="must-not-publish"))).toBe(false);
        } finally {
          for (const relay of relays) Object.defineProperty(relay,"eoseDelayMs",{configurable:true,writable:true,value:0});
          if (await other.evaluate(() => Boolean((window as any).originalPublic))) await replacePublic(true);
          await other.close();
        }
        await page.reload();
        await editor.getByText("Cancel").click();
        expect(new URL(page.url()).hash).toBe("");
        await page.setViewportSize({width:1280,height:720});
        await page.goto(`${site.origin}/demo.html`, { waitUntil:"domcontentloaded" });

        // ---- At its own address: signed in at once, as the same account, with no second sign-in.
        await page.goto(`${site.origin}/connect/`, { waitUntil: "domcontentloaded" });
        await own.locator(".pubkey").first().waitFor({ timeout: 60_000 });
        expect(((await own.locator(".pubkey").first().textContent()) ?? "").trim()).toBe(npub);
        // Taken up from what the browser kept is no proof: the key is not shown (§SW19.7, the same as the panel).
        await own.locator('[data-action="goto-export"]').first().click();
        await own.locator('[data-action="reveal-nsec"]').click();
        await own.locator("[data-reveal-needs-proof]").waitFor({ timeout: 30_000 });
        expect(await own.locator("#credential-box").count()).toBe(0);

        // ---- The wallet's door, from the address: the wallet, signed in.
        await page.goto(`${site.origin}/connect/#wallet`, { waitUntil: "domcontentloaded" });
        await page.locator('[data-ecash="setup"], [data-ecash="home"]').filter({ visible: true }).first().waitFor({ timeout: 60_000 });
        expect(await page.locator("#account").isVisible()).toBe(false);

        // BitBrowser routes by the current address, including after returning from a deep link.
        const historyLength = await page.evaluate(() => history.length);
        expect(new URL(page.url()).hash).toBe("#wallet");
        await page.locator("#ecash-back").click();
        await page.locator("#account").waitFor();
        expect(new URL(page.url()).hash).toBe("");
        for (const [button, section, hash, back] of [
          ["open-files", "files", "files", "files-back"],
          ["open-library", "library", "purchases", "library-back"],
          ["open-ecash", "ecash", "wallet", "ecash-back"]
        ]) {
          await page.locator("#" + button).click();
          await page.locator("#" + section).waitFor();
          expect(new URL(page.url()).hash).toBe("#" + hash);
          await page.locator("#" + back).click();
          await page.locator("#account").waitFor();
          expect(new URL(page.url()).hash).toBe("");
        }
        expect(await page.evaluate(() => history.length)).toBe(historyLength);
        await page.locator("#open-profile").click();
        await editor.waitFor();
        expect(new URL(page.url()).hash).toBe("#profile");
        await editor.getByText("Cancel").click();
        expect(new URL(page.url()).hash).toBe("");

        // ---- With the lock on, the PIN comes first, then the wallet.
        await page.goto(`${site.origin}/demo.html`, { waitUntil: "domcontentloaded" });
        // The demo, an integrator's page, stays as it was: no fresh proof asked there.
        expect(await demo.getAttribute("fresh-secrets", { timeout: 60_000 })).toBeNull();
        await demo.locator('[data-action="goto-lock-settings"]').click({ timeout: 60_000 });
        await demo.locator('form[data-form="lock-enable"] input[name="newLockPin"]').fill("246810");
        await demo.locator('form[data-form="lock-enable"] input[name="newLockPinAgain"]').fill("246810");
        await demo.locator('form[data-form="lock-enable"] button[type="submit"]').click();
        await demo.locator('[data-action="lock-off"]').waitFor({ timeout: 60_000 });
        // Turned on, the lock is open in this browser for now (the lock-keeper, docs/storage-access.md SA-D5): Lock now
        // is what locks it, here and in every other BitLogin page.
        await demo.locator('[data-action="goto-dashboard"]').first().click();
        await demo.locator('[data-action="lock-now"]').click();
        await demo.locator('form[data-form="lock-open"]').waitFor({ timeout: 30_000 });
        await page.goto(`${site.origin}/connect/#wallet`, { waitUntil: "domcontentloaded" });
        await page.locator("#unlock").waitFor({ state: "visible", timeout: 60_000 });
        expect(await page.locator('[data-ecash="setup"], [data-ecash="home"]').filter({ visible: true }).count()).toBe(0);
        await page.locator("#unlock-pin").fill("246810");
        await page.locator("#unlock-go").click();
        await page.locator('[data-ecash="setup"], [data-ecash="home"]').filter({ visible: true }).first().waitFor({ timeout: 60_000 });

        expect(errors).toEqual([]);
        await context.close();
      } finally {
        await browser.close();
      }
    },
    300_000
  );

  it(
    "is unchanged as a window a site opened, and as the panel opened on its own",
    async () => {
      const browser = await playwright!.chromium.launch();
      try {
        const context = await browser.newContext({ serviceWorkers: "block" });
        const page = await context.newPage();
        // A page opens it, as a site would: it looks for a signer there and finds none. (A blank page, with no
        // opener policy of its own: BitLogin's own pages cut the link to any window they open.)
        const [popup] = await Promise.all([context.waitForEvent("page"), page.evaluate((url) => void window.open(url, "bitlogin"), `${site.origin}/connect/`)]);
        await popup.locator("#status", { hasText: "No BitLogin signer was found" }).waitFor({ timeout: 60_000 });
        expect(await popup.locator("#account").isVisible()).toBe(false);
        expect(await popup.locator("nav .links").isVisible()).toBe(false);
        expect(await popup.title()).not.toBe(`BitLogin — ${ACCOUNT_NAME}`);

        // The panel's own address, with no client: still says where it is shown, and is not the account page.
        await page.goto(`${site.origin}/connect/panel/`, { waitUntil: "domcontentloaded" });
        await page.locator("#status", { hasText: "There is nothing to do here on its own." }).waitFor({ timeout: 60_000 });
        expect(await page.locator("#account").isVisible()).toBe(false);
        await page.evaluate(() => { location.hash = "files"; });
        expect(new URL(page.url()).hash).toBe("#files");
        expect(await page.locator("#files").isVisible()).toBe(false);
        await context.close();
      } finally {
        await browser.close();
      }
    },
    120_000
  );
});
