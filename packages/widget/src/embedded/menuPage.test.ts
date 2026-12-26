/**
 * BitLogin's page inside BitBrowser's menu (docs/files.md, "Inside BitBrowser"): what closing it would lose, one step
 * back at a time, and that the address changes the layout alone.
 */
import { readFileSync, readdirSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ASSETS = new URL("../../../demo/public/assets/", import.meta.url);
const read = (name: string) => readFileSync(new URL(name, ASSETS), "utf8");
// Plain page scripts, with no types of their own.
const load = (name: string): Promise<any> => import(/* @vite-ignore */ new URL(name, ASSETS).href);

describe("what a menu page says before it is closed", () => {
  let heard: (event: unknown) => void;
  let page: Record<string, unknown>;
  beforeEach(() => {
    vi.resetModules();
    page = {};
    page.top = page;
    page.opener = null;
    vi.stubGlobal("window", page);
    vi.stubGlobal("addEventListener", (_type: string, on: typeof heard) => (heard = on));
  });
  afterEach(() => vi.unstubAllGlobals());

  const ask = (over: Record<string, unknown> = {}) => {
    const said: unknown[] = [];
    heard({ origin: "https://menu.bitbrowser.invalid", source: null, isTrusted: true, data: "agents-holds/1", ports: [{ postMessage: (m: unknown) => said.push(m) }], ...over });
    return said;
  };

  it("one word for what is under way, the most important first, and nothing once it is over", async () => {
    const { answerHolds, paysWhile, typedWhile, sendingUntil } = await load("holds.js");
    answerHolds();
    expect(ask()).toEqual([""]);
    let paying = false;
    let typed = true;
    paysWhile(() => paying);
    typedWhile(() => typed);
    expect(ask()).toEqual(["words"]);
    let end!: () => void;
    let fail!: (e: Error) => void;
    sendingUntil(new Promise<void>((done) => (end = done)));
    const failing = sendingUntil(new Promise<void>((_done, no) => (fail = no)));
    expect(ask()).toEqual(["sending"]);
    paying = true;
    expect(ask()).toEqual(["paying"]);
    paying = false;
    end();
    await Promise.resolve();
    expect(ask()).toEqual(["sending"]);
    fail(new Error("no answer"));
    await expect(failing).rejects.toThrow("no answer");
    expect(ask()).toEqual(["words"]);
    typed = false;
    expect(ask()).toEqual([""]);
  });

  it("answers only the browser itself, only at the top, and only a page nobody opened", async () => {
    const { answerHolds } = await load("holds.js");
    answerHolds();
    expect(ask({ origin: "https://evil.example" })).toEqual([]);
    expect(ask({ source: {} })).toEqual([]);
    expect(ask({ isTrusted: false })).toEqual([]);
    expect(ask({ data: "page-actions/1" })).toEqual([]);
    page.opener = {};
    expect(ask()).toEqual([]);
    page.opener = null;
    page.top = {};
    expect(ask()).toEqual([]);
  });
});

describe("a new release, on a page of BitLogin's own", () => {
  beforeEach(() => (vi.resetModules(), void vi.useFakeTimers()));
  afterEach(() => (vi.useRealTimers(), vi.unstubAllGlobals()));
  const make = async (hidden: boolean) => {
    const heard: Record<string, () => void> = {};
    const reload = vi.fn();
    const page: Record<string, unknown> = {};
    page.top = page;
    const document = { hidden, addEventListener: (_t: string, on: () => void) => (heard.seen = on), removeEventListener: () => delete heard.seen };
    vi.stubGlobal("window", page);
    vi.stubGlobal("document", document);
    vi.stubGlobal("location", { reload });
    vi.stubGlobal("navigator", { serviceWorker: { controller: {}, addEventListener: (_t: string, on: () => void) => (heard.release = on) } });
    const holds = await load("holds.js");
    await load("release.js");
    return { holds, reload, release: () => heard.release!(), look: (now: boolean) => ((document.hidden = now), heard.seen?.()) };
  };

  it("loads it anew once it is hidden and nothing would be lost, and once only", async () => {
    const { holds, reload, release, look } = await make(false);
    let typed = true;
    holds.typedWhile(() => typed);
    release();
    expect(reload).not.toHaveBeenCalled();
    look(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(reload).not.toHaveBeenCalled();
    typed = false;
    await vi.advanceTimersByTimeAsync(5000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("waits two hours out of sight at the most, counted anew where it was seen, and for a payment as long as that takes", async () => {
    const { holds, reload, release, look } = await make(true);
    let paying = false;
    holds.typedWhile(() => true);
    holds.paysWhile(() => paying);
    release();
    await vi.advanceTimersByTimeAsync(110 * 60_000);
    look(false);
    look(true);
    await vi.advanceTimersByTimeAsync(110 * 60_000);
    expect(reload).not.toHaveBeenCalled();
    paying = true;
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(reload).not.toHaveBeenCalled();
    paying = false;
    await vi.advanceTimersByTimeAsync(5000);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

/** A browser's history of one page: entries, `popstate` a moment after a move, and none past either end. */
const fakeHistory = () => {
  const entries: unknown[] = [null];
  let i = 0;
  let on: ((e: { state: unknown }) => void) | null = null;
  const go = (by: number) => {
    if (!entries.hasOwnProperty(i + by)) return;
    i += by;
    setTimeout(() => on?.({ state: entries[i] }), 5);
  };
  return {
    past: {
      get state() { return entries[i]; },
      pushState: (s: unknown) => (entries.splice(i + 1), entries.push(structuredClone(s)), i++),
      replaceState: (s: unknown) => (entries[i] = structuredClone(s)),
      go, back: () => go(-1)
    },
    on: { addEventListener: (_t: string, f: typeof on) => (on = f), removeEventListener: () => (on = null) },
    at: () => i,
    length: () => entries.length
  };
};

describe("Back, one step at a time", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const make = async () => {
    const { createSteps } = await load("menu-steps.js");
    const h = fakeHistory();
    const shown: any[] = [];
    let busy = false;
    let refused = 0;
    const steps = createSteps({ show: (s: unknown) => shown.push(s), busy: () => busy, form: () => refused++, on: h.on, past: h.past });
    return { h, steps, shown, refused: () => refused, busy: (b: boolean) => (busy = b) };
  };
  const later = () => vi.advanceTimersByTimeAsync(20);

  it("goes out of each folder in turn, and the first entry is the browser's to leave", async () => {
    const { h, steps, shown } = await make();
    steps.to({ at: "a" });
    steps.to({ at: "b" });
    steps.to({ at: "b", view: "servers" });
    for (let i = 0; i < 3; i++) (h.past.back(), await later());
    expect(shown.map((s) => [s.at, s.view])).toEqual([["b", undefined], ["a", undefined], ["root", undefined]]);
    expect(h.at()).toBe(0);
  });

  it("goes out of a form as its no; a form answered on the page leaves no step behind", async () => {
    const { h, steps, shown, refused } = await make();
    steps.to({ at: "a" });
    steps.openForm();
    steps.openForm();
    expect(h.at()).toBe(2);
    h.past.back();
    await later();
    expect([refused(), shown.length, h.at()]).toEqual([1, 0, 1]);
    steps.openForm();
    const closed = steps.closeForm();
    expect(steps.moving()).toBe(true);
    await later();
    await closed;
    expect([refused(), h.at(), steps.here().at, steps.moving()]).toEqual([1, 1, "a", false]);
    h.past.back();
    await later();
    expect(shown.map((s) => s.at)).toEqual(["root"]);
    // Forward, into the form that is over: not shown as a folder, and gone back out of.
    h.past.go(1);
    await later();
    h.past.go(1);
    await later();
    await later();
    expect(h.at()).toBe(1);
    expect(shown.map((s) => s.at)).toEqual(["root", "a"]);
  });

  it("stays where it is while something is being saved", async () => {
    const { h, steps, shown, busy } = await make();
    steps.to({ at: "a" });
    busy(true);
    h.past.back();
    await later();
    await later();
    expect([shown.length, h.at(), steps.here().at]).toEqual([0, 1, "a"]);
    busy(false);
    h.past.back();
    await later();
    expect(shown.map((s) => s.at)).toEqual(["root"]);
  });

  it("a jump over several steps ends where it says, also while something is saved and out of a form", async () => {
    const { h, steps, shown, busy, refused } = await make();
    for (const at of ["a", "b", "c"]) steps.to({ at });
    busy(true);
    h.past.go(-3);
    await later();
    await later();
    expect([shown.length, h.at(), steps.here().at]).toEqual([0, 3, "c"]);
    busy(false);
    steps.openForm();
    h.past.go(-3);
    await later();
    expect([refused(), h.at(), steps.here().at, shown.map((s) => s.at)]).toEqual([2, 1, "a", ["a"]]);
    // Forward over two folders into the form that is over: back to where it was.
    h.past.go(3);
    await later();
    await later();
    expect([h.at(), steps.here().at, shown.length]).toEqual([1, "a", 1]);
  });

  it("a page loaded again is in the folder it was in; an entry holds no name", async () => {
    const { createSteps } = await load("menu-steps.js");
    const h = fakeHistory();
    h.past.replaceState({ files: { n: 2, at: "a", form: true } });
    const steps = createSteps({ show: () => {}, busy: () => false, form: () => {}, on: h.on, past: h.past });
    expect(steps.here()).toEqual({ n: 2, at: "a" });
    expect(h.past.state).toEqual({ files: { n: 2, at: "a" } });
  });
});

describe("the menu's address", () => {
  const mark = (page: { href: string; opener?: unknown; framed?: boolean }) => {
    const classes: string[] = [];
    const window: Record<string, unknown> = { opener: page.opener ?? null };
    window.top = page.framed ? {} : window;
    new Function("window", "location", "document", read("in-menu.js"))(window, new URL(page.href), { documentElement: { classList: { add: (c: string) => classes.push(c) } } });
    return classes;
  };

  it("is the page's own, at the top, opened by nobody", () => {
    expect(mark({ href: "https://bitlogin.network/connect/?in=menu#files" })).toEqual(["in-menu"]);
    expect(mark({ href: "https://bitlogin.network/connect/#files" })).toEqual([]);
    expect(mark({ href: "https://bitlogin.network/connect/?in=other#files" })).toEqual([]);
    expect(mark({ href: "https://bitlogin.network/connect/panel/?in=menu" })).toEqual([]);
    expect(mark({ href: "https://bitlogin.network/connect/?in=menu", opener: {} })).toEqual([]);
    expect(mark({ href: "https://bitlogin.network/connect/?in=menu", framed: true })).toEqual([]);
  });

  it("changes how the page is laid out, and nothing that is decided", () => {
    // Every place that reads it, whole. A new line here is a decision: it may lay out, and never allow or ask less.
    // "Get more storage" isn't shown in the menu, which has no account page for it to lead to: there the sentence says
    // where it is (2026-12-25).
    const uses = readdirSync(ASSETS).filter((name) => name.endsWith(".js") && name !== "in-menu.js").flatMap((name) =>
      read(name).split("\n").filter((line) => /\binMenu\b|\binOwnMenu\b|in-menu["')]/u.test(line) && !/^\s*(\/\/|\*|\/\*)/u.test(line)).map((line) => `${name}: ${line.trim()}`));
    expect(uses).toMatchInlineSnapshot(`
      [
        "connect.js: if (inHeadset && !document.documentElement.classList.contains("in-menu")) document.documentElement.classList.add("headset");",
        "connect.js: const inMenu = atOwnAddress && document.documentElement.classList.contains("in-menu");",
        "connect.js: if (inMenu && mode === "account") return;",
        "connect.js: await openFiles({ worker: session, prove: proveOn("files"), menu: filesMenu, largest: atOwnAddress && location.hash === "#files-largest", resize: (size) => toClient({ t: "size", size }), done: () => showAccount(), framedBySite: !!client && panelFramedBySite(client), pays: settling, inMenu });",
        "connect.js: if (inMenu && who && location.hash) return void openFromButton(DOORS[location.hash.slice(1)] ?? "files");",
        "files-ui.js: export async function openFiles({ worker, resize, request, done, prove = async () => false, framedBySite = false, menu = null, pays = (work) => work, inMenu = false, largest = false }) {",
        "files-ui.js: const inOwnMenu = inMenu && !request && !framedBySite;",
        "files-ui.js: const steps = (lastSteps = inOwnMenu",
        "files-ui.js: $("files-unsaved-more").hidden = !unsaved.more || inOwnMenu;",
        "files-ui.js: if (!more || !inOwnMenu) return why;",
        "files-ui.js: if (inOwnMenu) $("files-nav").hidden = name !== "servers" || !files?.servers().length;",
        "files-ui.js: if (!inOwnMenu) return;",
        "files-ui.js: if (inOwnMenu) return location.reload();",
        "files-ui.js: if (inOwnMenu) $("files-back").textContent = "Try again";",
      ]
    `);
    // Nor is it known to the worker, the signer or any code of ours outside the page.
    expect(read("in-menu.js").match(/classList\.add/gu)).toHaveLength(1);
  });

  it("is marked before anything is drawn", () => {
    const html = readFileSync(new URL("../connect/index.html", ASSETS), "utf8");
    // A plain script: a module, or one marked async or defer, would run after the first drawing.
    const sources = [...html.matchAll(/(?:src|href)="\.\.\/assets\/([^"]+\.(?:js|css))"/gu)].map((one) => one[1]);
    expect(sources[0]).toBe("in-menu.js");
    expect(html).not.toMatch(/(?:async|defer|module)[^>]*in-menu\.js|in-menu\.js"[^>]*(?:async|defer|module)/u);
  });
});
