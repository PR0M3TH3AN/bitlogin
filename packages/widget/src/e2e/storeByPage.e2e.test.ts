/** In Safari's engine the page carries out its worker's reads and writes (docs/storage-access.md, "Safari"). */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import type { createHeadlessSigner } from "../headless.js";
import { MockRelay } from "../../../core/src/test-support/mockRelay.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const DIST = join(fileURLToPath(new URL(".", import.meta.url)), "../../../demo/dist");
const MIME: Record<string, string> = { ".js": "text/javascript", ".wasm": "application/wasm" };
const playwright = await import("playwright").catch(() => null);
const has = !!playwright && existsSync(playwright.webkit.executablePath()) && existsSync(join(DIST, "vendor/bitlogin/bitlogin-headless.js"));

/** A page of BitLogin's address whose worker reads its store without pause. */
const READER = `<!doctype html><script type="module">
import { createHeadlessSigner } from "/vendor/bitlogin/bitlogin-headless.js";
const signer = await createHeadlessSigner();
let read = 0;
const go = async () => { for (;;) { await signer.accounts(); if (++read === 3) parent.reading(); } };
for (let i = 0; i < 4; i++) void go();
</script>`;

/** One whose worker writes down one payment after another, as the wallet does before it asks a mint (ecashBegun.ts). */
const PAYER = `<!doctype html><script type="module">
import { createHeadlessSigner } from "/vendor/bitlogin/bitlogin-headless.js";
const signer = await createHeadlessSigner();
if (!(await signer.restore())) parent.told("not signed in");
for (let i = 0; i < 40; i++) {
  const id = crypto.randomUUID();
  parent.asked(id);
  await signer.ecash.begun({ add: { id, mint: "https://mint.example", at: Math.floor(Date.now() / 1000), outputs: Array.from({ length: 100 }, (_, n) => ({ n, id })) } });
  // Only now would a mint be asked.
  parent.written(id);
}
</script>`;
const HOST = (relays: string) => `<!doctype html><script type="module" src="/vendor/bitlogin/bitlogin.js"></script><script type="module">import { createHeadlessSigner } from "/vendor/bitlogin/bitlogin-headless.js"; window.startSigner = createHeadlessSigner;</script><bitlogin-auth id="widget" vault-relays="${relays}" discovery-relays="${relays}"></bitlogin-auth>`;

describe.skipIf(!has)("a worker's store in Safari's engine", () => {
  let server: Server;
  let at = "";
  let relays: MockRelay[] = [];
  beforeAll(async () => {
    relays = await Promise.all([1, 2, 3].map(() => MockRelay.start()));
    const pages: Record<string, string> = { "/": "<!doctype html><p>a page", "/reader": READER, "/payer": PAYER, "/host": HOST(relays.map((r) => r.url).join(",")) };
    server = createServer(async (req, res) => {
      const path = new URL(req.url ?? "/", "http://x").pathname;
      if (pages[path]) return void res.writeHead(200, { "content-type": "text/html" }).end(pages[path]);
      const file = join(DIST, normalize(path).replace(/^(\.\.[/\\])+/u, ""));
      if (!existsSync(file)) return void res.writeHead(404).end();
      res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" }).end(await readFile(file));
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    at = `http://localhost:${(server.address() as { port: number }).port}/`;
  });
  afterAll(async () => {
    server.close();
    await Promise.all(relays.map((r) => r.close()));
  });

  it("a frame removed while its worker reads: the next write goes through, every time", async () => {
    const browser = await playwright!.webkit.launch();
    try {
      const page = await (await browser.newContext()).newPage();
      await page.goto(at);
      // Eighty rounds, or as many as a busy machine makes in a minute and a half, and never fewer than twenty.
      const began = Date.now();
      let round = 0;
      for (; round < 80 && (round < 20 || Date.now() - began < 90_000); round++) {
        const wrote = await page.evaluate(
          (wait) =>
            new Promise<string>((done) => {
              const frame = document.createElement("iframe");
              frame.src = "/reader";
              const silent = setTimeout(() => done("the frame's worker read nothing in 20 s"), 20_000);
              (window as unknown as { reading: () => void }).reading = () =>
                setTimeout(() => {
                  clearTimeout(silent);
                  frame.remove();
                  const stuck = setTimeout(() => done("still waiting after 5 s"), 5000);
                  const opening = indexedDB.open("bitlogin");
                  opening.onsuccess = () => {
                    const db = opening.result;
                    const tx = db.transaction("kv", "readwrite");
                    tx.objectStore("kv").put("1", "trial");
                    tx.oncomplete = () => (clearTimeout(stuck), db.close(), done("written"));
                  };
                }, wait);
              document.body.append(frame);
            }),
          round % 5
        );
        expect(wrote, `round ${round}`).toBe("written");
      }
      process.stderr.write(`a worker's store, Safari's engine: ${round} rounds, every write went through, in ${Math.round((Date.now() - began) / 1000)} s\n`);
    } finally {
      await browser.close();
    }
  }, 300_000);

  it("removed while payments are being written down: each is there whole or not at all, and none goes on without its record", async () => {
    const browser = await playwright!.webkit.launch();
    try {
      const page = await (await browser.newContext()).newPage();
      await page.goto(`${at}host`);
      await page.waitForFunction(() => !!(document.getElementById("widget") as unknown as { worker?: unknown } | null)?.worker, undefined, { timeout: 20_000 });
      // The step with the 12 words ended, as a person would: until then the account opens nowhere but there.
      const made = await page.evaluate(() => {
        const { worker } = document.getElementById("widget") as unknown as { worker: { register(p: object): Promise<unknown>; wordsSaved(): Promise<unknown> } };
        return worker
          .register({ loginName: "store-by-page", password: "a throwaway password for one test 7" })
          .then(() => worker.wordsSaved())
          .then(() => "made", (e: Error) => e.message);
      });
      expect(made).toBe("made");
      let writtenInAll = 0;
      let cutShort = 0;
      for (let round = 0; round < 25; round++) {
        const { asked, written } = await page.evaluate(
          (wait) =>
            new Promise<{ asked: string[]; written: string[] }>((done, fail) => {
              const asked: string[] = [];
              const written: string[] = [];
              const w = window as unknown as Record<string, (id: string) => void>;
              const frame = document.createElement("iframe");
              const stuck = setTimeout(() => fail(new Error(`nothing was written in 10 s, ${asked.length} asked`)), 10_000);
              w.told = (what) => fail(new Error(what));
              w.asked = (id) => void asked.push(id);
              w.written = (id) => {
                if (written.push(id) === 2) setTimeout(() => (clearTimeout(stuck), frame.remove(), done({ asked, written })), wait);
              };
              frame.src = "/payer";
              document.body.append(frame);
            }),
          round % 9
        );
        // Opened again: what is kept now, in a worker of its own; then settled, so the next round has room.
        const kept = await page.evaluate(async () => {
          const signer = await (window as unknown as { startSigner: typeof createHeadlessSigner }).startSigner();
          await signer.restore();
          const begun = await signer.ecash.begun({});
          await signer.ecash.begun({ done: begun.map((b) => b.id) });
          signer.destroy();
          return begun.map((b) => ({ id: b.id, whole: b.outputs.length === 100 && b.outputs.every((o, n) => (o as { n: number }).n === n && (o as { id: string }).id === b.id) }));
        });
        const ids = kept.map((k) => k.id);
        expect(kept.every((k) => k.whole), `round ${round}: whole`).toBe(true);
        expect(written.filter((id) => !ids.includes(id)), `round ${round}: said to be written, and not there`).toEqual([]);
        expect(ids.filter((id) => !asked.includes(id)), `round ${round}: never asked for`).toEqual([]);
        writtenInAll += written.length;
        if (asked.length > written.length) cutShort++;
      }
      // Else the frames were removed between payments, and the test says nothing.
      expect(writtenInAll).toBeGreaterThanOrEqual(50);
      expect(cutShort).toBeGreaterThan(5);
    } finally {
      await browser.close();
    }
  }, 180_000);
});
