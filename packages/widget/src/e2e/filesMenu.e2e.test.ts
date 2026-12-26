/** Actual Files markup and rendering, with a synthetic file index. No worker, signatures or file I/O. */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { expect, it } from "vitest";

const root = join(import.meta.dirname, "../../../demo/public");
const html = readFileSync(join(root, "connect/index.html"), "utf8");
// To its own end, at the depth it began: there are sections inside it.
const start = html.indexOf('  <section id="files"');
const section = html.slice(start, html.indexOf("\n  </section>", start) + "\n  </section>".length);

it.skipIf(!existsSync(chromium.executablePath()))("navigates Files without sending, fetching or changing a file", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("download", () => errors.push("download"));
    await page.route("**/*", route => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/") return route.fulfill({ contentType: "text/html", body: section });
      if (path === "/vendor/bitlogin/bitlogin-files.js") return route.fulfill({
        contentType: "application/javascript",
        body: "export const createFiles = store => store, sizeWords = n => n + ' B';"
      });
      if (/^\/assets\/(files-ui|files-menu|page-actions|profile-editor|holds|menu-steps)\.js$/u.test(path))
        return route.fulfill({ path: join(root, path), contentType: "application/javascript" });
      errors.push(path);
      return route.abort();
    });
    await page.goto("https://files.test/");
    await page.evaluate(`(async () => {
      const {openFiles} = await import("/assets/files-ui.js");
      const {createFilesMenu} = await import("/assets/files-menu.js");
      const {offer} = await import("/assets/page-actions.js");
      const files = {id:"root", name:"Files", files:[]};
      const docs = {id:"hidden-folder-id", name:"Documents", files:[
        {id:"hidden-private-id",name:"Letter.txt",size:3,key:"secret-key"},
        {id:"hidden-public-id",name:"Photo.jpg",size:8}
      ]};
      const drive = {
        folder: id => id==="root" ? files : docs,
        path: id => id==="root" ? [files] : [files,docs],
        children: id => id==="root" ? [docs] : [],
        shown: id => [...(id==="root" ? files : docs).files],
        ownSize: () => null,
        hiddenSize: () => 0,
        removedWorlds: () => []
      };
      // Files asks whose they are: a file still in hand is shown only to the account it was chosen in (26 Dec 2026).
      const worker = {getPublicKey:async()=>"a1".repeat(32), drive:{
        peek:async()=>null, open:async()=>{}, loadServers:async()=>{}, serversRead:()=>true, servers:()=>["https://example.test"],
        state:()=>({}), drive:()=>drive, usage:()=>[]
      }};
      const menu = createFilesMenu(async()=>true);
      window.start = (request) => openFiles({worker,menu,request,resize(){},done(){window.finished = true;}});
      window.ask = () => {
        const {port1,port2} = new MessageChannel();
        window.sent = [];
        window.select = index => port2.postMessage(String(index));
        return new Promise(resolve => {
          port2.onmessage = e => {window.sent.push(e.data); resolve(e.data);};
          menu.offer(port1,()=>true,offer);
        });
      };
      await window.start();
    })()`);
    const ask = () => page.evaluate<string>("ask()");
    expect(await ask()).toBe("Files\tCurrent folder · 1–1 of 1\nBack to account\tLeave Files\nDocuments\tFolder · 2 items");
    await page.evaluate(`(() => {
      const channel = new BroadcastChannel("bitlogin-signer:v1");
      channel.postMessage({account:true});
      channel.close();
    })()`);
    await page.waitForFunction("sent.at(-1) === ''");
    await page.evaluate("select(2)");
    expect(await page.locator("#files-path").innerText()).toBe("Files");
    await ask();
    await page.evaluate("select(2)");
    await page.waitForSelector("#files-list [data-file]");
    expect(await ask()).toBe("Documents\tCurrent folder · 1–2 of 2\nFiles\tUp one folder\nLetter.txt\tPrivate file · 3 B\nPhoto.jpg\tPublic file · 8 B");
    await page.evaluate("select(2)");
    await page.waitForSelector(".files-acts");
    expect(await page.locator(".files-open:focus .files-name").textContent()).toBe("Letter.txt");
    expect(await page.locator(".files-acts").innerText()).not.toContain("Copy link");
    await ask();
    await page.evaluate("select(3)");
    await page.getByText("Copy link", { exact: true }).waitFor();
    expect(await page.locator(".files-open:focus .files-name").textContent()).toBe("Photo.jpg");
    await ask();
    await page.locator("#files-new-folder").click();
    await page.waitForFunction("sent.at(-1) === ''");
    expect(await ask()).toBe("");
    await page.locator("#files-ask-no").click();
    await ask();
    await page.evaluate("select(1)");
    await page.waitForSelector("#files-list [data-folder]");
    await ask();
    await page.locator(".files-name").evaluate(node => { node.textContent = "Changed"; });
    await page.waitForFunction("sent.at(-1) === ''");
    await page.evaluate("select(2)");
    expect(await page.locator("#files-path").innerText()).toBe("Files");
    expect(await ask()).toBe("");
    await page.evaluate("start({site:'https://example.test',pick:true})");
    expect(await ask()).toBe("");
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
  }
}, 60_000);
