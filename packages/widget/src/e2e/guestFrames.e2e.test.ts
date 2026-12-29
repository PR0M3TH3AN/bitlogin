/**
 * A guest and the frames of one page (docs/guest-accounts.md G2), in a real browser: three pages framed in one, each
 * with BitLogin's own signer frame, ask for the family's guest in the same moment on an empty profile. They are given
 * one guest, the one that is kept, and are given it again when the page is loaded again. The same where one of them is
 * at the owner's other family, which is one place with it for a guest.
 *
 * In Chromium the frames keep to the store the page gives them. In Google Chrome, where it is installed, they run on
 * BitLogin's own storage (docs/storage-access.md): once with storage split by site, as Chrome ships, and once without,
 * as Playwright starts it, where a world's store and BitLogin's own are one.
 *
 * Everything is on this machine: BitLogin's built pages and the worlds come from one https server the browser takes for
 * their addresses (a SharedWorker's imports never reach Playwright's routes), beside three stand-in relays. No account
 * is made.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Browser, Page } from "playwright";
import { MockRelay } from "../../../core/src/test-support/mockRelay.js";
import { liveHeaders } from "./liveHeaders.js";

const DIST = fileURLToPath(new URL("../../../demo/dist/", import.meta.url));
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml" };
const AT = "https://bitlogin.network";
const TOP = "https://portal.bitblocks.network";
/** Rounds on an empty profile each: what this is about needs frames that ask within a few milliseconds. */
const ROUNDS = 5;
const CHROME = "/opt/google/chrome/chrome";

let playwright: typeof import("playwright") | null = null;
try {
  playwright = await import("playwright");
  if (!existsSync(playwright.chromium.executablePath())) playwright = null;
} catch {
  playwright = null;
}

/** A world: BitLogin's signer frame, asked for the guest when the page around it says so. */
const world = `<!doctype html><meta charset="utf-8"><title>a world</title>
<iframe id="signer" src="${AT}/signer/"></iframe>
<script type="module">
  const family = "https://*." + location.hostname.split(".").slice(-2).join(".");
  const send = (m) => document.getElementById("signer").contentWindow.postMessage({ nswp: "nswp-signer", v: 1, ...m }, "${AT}");
  addEventListener("message", (e) => {
    if (e.origin === "${AT}" && e.data?.nswp === "nswp-signer") {
      if (e.data.t === "ready") parent.postMessage({ world: "ready" }, "*");
      if (e.data.id === "guest1") parent.postMessage({ world: "answer", state: e.data }, "*");
    } else if (e.source === parent && e.data === "ask") send({ t: "want", id: "guest1", family, guest: true });
  });
</script>`;
/** The page around them: it lets all three ask at once, when all three are ready. */
const around = (worlds: readonly string[]) => `<!doctype html><meta charset="utf-8"><title>a page of worlds</title>
<script>
  window.answers = [];
  const ready = new Set();
  addEventListener("message", (e) => {
    if (e.data?.world === "answer") window.answers.push(e.data.state);
    if (e.data?.world !== "ready" || ready.has(e.source)) return;
    ready.add(e.source);
    if (ready.size === ${worlds.length}) for (const frame of document.querySelectorAll("iframe")) frame.contentWindow.postMessage("ask", "*");
  });
</script>
${worlds.map((at) => `<iframe src="${at}/"></iframe>`).join("\n")}`;

const HOSTS = ["bitlogin.network", "*.bitblocks.network", "*.bitportal.network"];
const PLACES = [
  ["one family", ["https://w1.bitblocks.network", "https://w2.bitblocks.network", "https://w3.bitblocks.network"]],
  ["the two families that are one place", ["https://w1.bitportal.network", "https://w2.bitblocks.network", "https://w3.bitportal.network"]]
] as const;
const BROWSERS = [
  ["Chromium", "chromium", true],
  ["Google Chrome, storage split by site", "chrome", true],
  ["Google Chrome, storage not split", "chrome", false]
] as const;

describe.skipIf(!playwright)("a guest and the frames of one page", () => {
  const relays: MockRelay[] = [];
  const dir = mkdtempSync(join(tmpdir(), "bitlogin-guest-frames-"));
  let server: Server;
  let worlds: readonly string[] = [];
  /** What Playwright switches off in the browser it starts, read from its own launch so that nothing else differs. */
  let off = "";

  beforeAll(async () => {
    for (let i = 0; i < 3; i++) relays.push(await MockRelay.start());
    const relayList = relays.map((r) => r.url).join(",");
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=bitlogin.network", "-addext", `subjectAltName=${HOSTS.map((h) => `DNS:${h}`).join(",")}`, "-keyout", join(dir, "key.pem"), "-out", join(dir, "cert.pem")], { stdio: "ignore" });
    server = createServer({ key: readFileSync(join(dir, "key.pem")), cert: readFileSync(join(dir, "cert.pem")) }, (req, res) => {
      const at = `https://${req.headers.host}`;
      const page = (body: string) => void res.writeHead(200, { "content-type": MIME[".html"]!, "cache-control": "no-store" }).end(body);
      if (at === TOP) return page(around(worlds));
      if (at !== AT) return page(world);
      const { pathname } = new URL(req.url ?? "/", AT);
      const relative = pathname.endsWith("/") ? `${pathname}index.html` : pathname;
      const file = join(DIST, normalize(relative).replace(/^(\.\.[/\\])+/u, ""));
      if (!existsSync(file)) return void res.writeHead(404).end();
      void readFile(file).then((bytes) => {
        const body = relative.endsWith(".html") ? bytes.toString("utf8").replace('<html lang="en">', `<html lang="en" data-vault-relays="${relayList}" data-discovery-relays="${relayList}">`) : bytes;
        res.writeHead(200, { ...liveHeaders(pathname), "content-type": MIME[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" }).end(body);
      });
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const probe = await playwright!.chromium.launchServer();
    off = readFileSync(`/proc/${probe.process().pid}/cmdline`, "utf8").split(/[\0 ]/u).find((a) => a.startsWith("--disable-features=")) ?? "";
    await probe.close();
    if (!off.includes("ThirdPartyStoragePartitioning")) throw new Error(`Playwright's switches changed: ${off}`);
  }, 60_000);
  afterAll(async () => {
    server?.close();
    rmSync(dir, { recursive: true, force: true });
    for (const relay of relays) await relay.close();
  });

  const launch = (channel: "chromium" | "chrome", split: boolean): Promise<Browser> => {
    const features = off.slice("--disable-features=".length).split(",").filter((f) => f && !(split && f === "ThirdPartyStoragePartitioning"));
    const { port } = server.address() as AddressInfo;
    return playwright!.chromium.launch({
      ...(channel === "chrome" ? { channel } : {}),
      ignoreDefaultArgs: [off],
      args: [`--disable-features=${[...features, "LocalNetworkAccessChecks"].join(",")}`, `--host-resolver-rules=${HOSTS.map((h) => `MAP ${h} 127.0.0.1:${port}`).join(",")}`, "--ignore-certificate-errors"]
    });
  };
  const answers = async (page: Page, count: number): Promise<{ unlocked?: boolean; guest?: boolean; pubkey?: string }[]> => {
    await page.waitForFunction((n) => (window as any).answers.length >= n, count, { timeout: 60_000 });
    return page.evaluate(() => (window as any).answers);
  };

  for (const [which, channel, split] of BROWSERS)
    for (const [what, places] of PLACES)
      it.skipIf(channel === "chrome" && !existsSync(CHROME))(`three frames that ask at once are given one guest, and the same one when the page is loaded again: ${which}, ${what}`, async () => {
        worlds = places;
        const browser = await launch(channel, split);
        try {
          for (let round = 1; round <= ROUNDS; round++) {
            const context = await browser.newContext({ serviceWorkers: "block" });
            const page = await context.newPage();
            await page.goto(`${TOP}/`);
            const first = await answers(page, places.length);
            for (const one of first) expect(one, `round ${round}`).toMatchObject({ unlocked: true, guest: true });
            const names = new Set(first.map((one) => one.pubkey));
            expect(names.size, `round ${round}: one guest for all three`).toBe(1);
            await page.reload();
            const again = await answers(page, places.length);
            expect(new Set(again.map((one) => one.pubkey)), `round ${round}: the same one afterwards`).toEqual(names);
            await context.close();
          }
        } finally {
          await browser.close();
        }
      }, 300_000);
});
