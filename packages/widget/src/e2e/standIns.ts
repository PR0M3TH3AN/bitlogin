/**
 * Stand-in relays only (the owner's rule; 2026-12-11). Every browser an e2e file starts reaches nothing outside this
 * machine: a test that would publish to a public relay fails instead. Applied to every e2e file by the vitest setup
 * (standIns.setup.ts), which wraps Playwright's launchers, so a new file cannot forget it; standIns.test.ts checks that
 * every e2e file goes through it.
 *
 * Asked after headsetWindow.e2e.test.ts made throwaway accounts at demo.html against BitLogin's built-in public relays
 * (2026-12-10/11): page routes don't see WebSockets, and the demo widget's relays come from its own attributes.
 *
 * - Chromium: no name resolves but loopback and the names a file itself maps to loopback (its own
 *   `--host-resolver-rules`, kept and put first). In pages and workers alike, where the relays are spoken to.
 * - WebKit and Firefox: everything but loopback goes to a proxy that isn't there.
 * - Every engine: a WebSocket to anything else is closed at once and kept; the test that opened it fails (the
 *   setup's afterEach). A file's own WebSocket route, made later, is heard first (kitworld sends a world's outside
 *   relays to a stand-in), as Playwright hears the newest route first.
 * - Requests answered by a file's own routes never reach the network, so served pages are unchanged.
 */
import type { Browser, BrowserContext, BrowserType, LaunchOptions } from "playwright";

const outside: string[] = [];
/** The outside relays reached since last asked, and forgotten. */
export const takeOutside = (): string[] => outside.splice(0);

const RULES = "--host-resolver-rules=";
/** Always this machine's own. */
const LOOPBACK = ["127.*", "localhost", "*.localhost", "[::1]"];
/**
 * Where everything but loopback is sent in WebKit and Firefox: a port nothing listens on, refused at once. Each engine
 * is given loopback the way it reads it (2026-12-11): WebKit takes the range; Firefox only exact addresses, so the
 * loopback addresses e2e files serve from are named (127.0.0.2–.4 are storageAccess's).
 */
export const NOWHERE_PROXY = {
  webkit: { server: "http://127.0.0.1:9", bypass: "127.0.0.0/8,localhost,.localhost,[::1]" },
  firefox: { server: "http://127.0.0.1:9", bypass: "127.0.0.1,127.0.0.2,127.0.0.3,127.0.0.4,localhost,.localhost,[::1]" }
} as const;

/**
 * A Chromium launch's arguments, with one `--host-resolver-rules`: the file's own rules first (a rule that matches
 * first is the one used), then every other name not found. And the names the file maps to loopback, as local.
 */
export function standInArgs(args: readonly string[]): { args: string[]; local: string[] } {
  const theirs = args
    .filter((a) => a.startsWith(RULES))
    .flatMap((a) => a.slice(RULES.length).split(","))
    .map((r) => r.trim())
    .filter(Boolean);
  const local = theirs.map((r) => /^MAP\s+(\S+)\s+(?:127(?:\.\d{1,3}){3}|localhost|\[::1\])(?::\d+)?$/u.exec(r)?.[1]).filter((h): h is string => !!h);
  const rules = [...theirs, "MAP * ~NOTFOUND", "EXCLUDE 127.*", "EXCLUDE localhost", "EXCLUDE *.localhost"];
  return { args: [...args.filter((a) => !a.startsWith(RULES)), `${RULES}${rules.join(", ")}`], local: [...LOOPBACK, ...local] };
}

/** Whether a host is one of these: `*` any, `*.name` any under it, `127.*` any loopback address, else exactly. */
export function isLocal(host: string, local: readonly string[]): boolean {
  const h = host.toLowerCase();
  return local.some((p) => {
    const q = p.toLowerCase();
    if (q === "*") return true;
    if (q === "127.*") return /^127(?:\.\d{1,3}){3}$/u.test(h);
    if (q.startsWith("*.")) return h.endsWith(q.slice(1)) || h === q.slice(2);
    return h === q;
  });
}

async function guardContext(context: BrowserContext, local: readonly string[]): Promise<void> {
  await context.routeWebSocket(
    (url) => !isLocal(url.hostname, local),
    (ws) => {
      outside.push(ws.url());
      void ws.close({ code: 1008, reason: "Outside the stand-in relays (e2e/standIns.ts)." });
    }
  );
}

function guardBrowser(browser: Browser, local: readonly string[]): Browser {
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (options) => {
    const context = await newContext(options);
    await guardContext(context, local);
    return context;
  };
  // Its own context, guarded, and closed with the page, as Playwright's newPage does.
  browser.newPage = async (options) => {
    const context = await browser.newContext(options);
    const page = await context.newPage();
    page.once("close", () => void context.close().catch(() => {}));
    return page;
  };
  return browser;
}

const GUARDED = Symbol.for("bitlogin.e2e.standIns");
const refuse = (what: string) => () => {
  throw new Error(`${what} is not used in e2e: launch a browser and make contexts, so the stand-in guard applies (e2e/standIns.ts).`);
};

/** Wraps Playwright's three launchers, once per worker. Every e2e file's browsers are then guarded. */
export async function guardPlaywright(): Promise<void> {
  const playwright = await import("playwright");
  for (const name of ["chromium", "firefox", "webkit"] as const) {
    const type = playwright[name] as BrowserType & { [GUARDED]?: true };
    if (type[GUARDED]) continue;
    const launch = type.launch.bind(type);
    type.launch = async (options: LaunchOptions = {}) => {
      if (name === "chromium") {
        const { args, local } = standInArgs(options.args ?? []);
        return guardBrowser(await launch({ ...options, args }), local);
      }
      if (options.proxy) throw new Error("An e2e browser's proxy is the stand-in guard's (e2e/standIns.ts).");
      return guardBrowser(await launch({ ...options, proxy: NOWHERE_PROXY[name] }), LOOPBACK);
    };
    // A server, only to read Playwright's own switches (storageAccess): started with the same guard. Nothing may
    // connect to it from a test.
    const launchServer = type.launchServer.bind(type);
    type.launchServer = async (options = {}) =>
      name === "chromium" ? launchServer({ ...options, args: standInArgs(options.args ?? []).args }) : launchServer({ ...options, proxy: NOWHERE_PROXY[name] });
    type.launchPersistentContext = refuse("launchPersistentContext");
    type.connect = refuse("connect");
    type.connectOverCDP = refuse("connectOverCDP");
    type[GUARDED] = true;
  }
}
