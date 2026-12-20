import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createFilesMenu } from "../packages/demo/public/assets/files-menu.js";
import { offer, pageActions } from "../packages/demo/public/assets/page-actions.js";

let signal;
beforeEach(() => {
  vi.stubGlobal("BroadcastChannel", class {
    constructor(topic) {
      expect(topic).toBe("bitlogin-signer:v1");
      signal = this;
    }
    close() { this.onmessage = null; }
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const settle = () => new Promise(resolve => queueMicrotask(() => queueMicrotask(resolve)));
function setup(count, current = async () => true) {
  const menu = createFilesMenu(current);
  const clicked = vi.fn();
  const entries = Array.from({ length: count }, (_, i) => ({
    title: "File " + i, detail: "Private file · 3 B", open: () => clicked(i)
  }));
  const view = {
    folder: { name: "Reports", id: "secret" }, parent: { name: "Files", id: "parent-id" },
    entries, focus: vi.fn(), go: vi.fn(), back: vi.fn(), visible: () => true, watch: () => () => {}
  };
  menu.draw(view);
  const begin = () => {
    const calls = [];
    const port = { postMessage: s => calls.push(s), close: () => calls.push(null), onmessage: null };
    const stop = menu.offer(port, () => true, offer);
    return { calls, port, stop };
  };
  return { menu, view, begin, clicked };
}

it("keeps folders navigable and all rows reachable within the v1 limits", async () => {
  for (const count of [0, 1, 22, 23, 40, 41, 100]) {
    const { begin, view } = setup(count);
    const seen = [];
    for (let n = 0; n < 6; n++) {
      const { calls, port, stop } = begin();
      await settle();
      const lines = calls[0].split("\n");
      expect(lines.length).toBeLessThanOrEqual(24);
      expect(calls[0].length).toBeLessThanOrEqual(4096);
      expect(lines[0]).toMatch(/^Reports\tCurrent folder · /u);
      expect(lines[1]).toBe("Files\tUp one folder");
      expect(calls[0]).not.toMatch(/secret|parent-id/u);
      seen.push(...lines.filter(x => x.startsWith("File ")).map(x => x.split("\t")[0]));
      if (!lines.at(-1).startsWith("Next items\t")) { stop(); break; }
      port.onmessage({ data: String(lines.length - 1) });
      await settle();
      expect(view.focus).toHaveBeenLastCalledWith(seen.length);
    }
    expect(seen).toEqual(view.entries.map(e => e.title));
  }
});

it("pages back, preserves suffixes and selects the right entry after paging", async () => {
  const { begin, view, clicked } = setup(43);
  view.entries[20].title = "start\u202e\t\n" + "🗂".repeat(80) + "\ud800-final.pdf";
  const first = begin();
  await settle();
  first.port.onmessage({ data: "22" });
  await settle();
  const next = begin();
  await settle();
  const lines = next.calls[0].split("\n");
  expect(lines[2]).toMatch(/^Previous items/u);
  expect(lines[3].split("\t")[0]).toMatch(/^start .*….*-final\.pdf$/u);
  expect(lines[3].split("\t")[0].length).toBeLessThanOrEqual(96);
  expect(lines[3]).not.toMatch(/[\p{Cf}\p{Cs}]/u);
  next.port.onmessage({ data: "3" });
  await settle();
  expect(clicked).toHaveBeenCalledWith(20);
  const again = begin();
  await settle();
  again.port.onmessage({ data: "2" });
  await settle();
  expect(view.focus).toHaveBeenLastCalledWith(0);
});

it("revokes before closing and rejects even a captured callback on switch, redraw or replacement", async () => {
  for (const reason of ["switch", "redraw", "replace", "dismiss", "timeout"]) {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { menu, begin, clicked, view } = setup(1);
    const { calls, port, stop } = begin();
    await settle();
    const send = port.onmessage;
    if (reason === "switch") signal.onmessage({ data: { account: true } });
    if (reason === "redraw") menu.draw({ ...view });
    if (reason === "replace") begin().stop();
    if (reason === "dismiss") stop();
    if (reason === "timeout") vi.advanceTimersByTime(30_001);
    expect(calls.slice(1)).toEqual(["", null]);
    send({ data: "2" });
    await settle();
    expect(clicked).not.toHaveBeenCalled();
    vi.useRealTimers();
  }
});

it("checks the account before disclosure and again before navigation", async () => {
  for (const read of [async () => false, async () => { throw Error("no session"); }]) {
    const { calls } = setup(1, read).begin();
    await settle();
    expect(calls).toEqual(["", null]);
  }
  let owner = true;
  const { begin, clicked } = setup(1, async () => owner);
  const { port } = begin();
  await settle();
  owner = false;
  port.onmessage({ data: "2" });
  await settle();
  expect(clicked).not.toHaveBeenCalled();
});

it("invalidates an account check in flight before offering or selecting", async () => {
  for (const delay of ["offer", "select"]) {
    let finish;
    let pending = delay === "offer";
    const { begin, clicked, menu } = setup(1, async () => pending ? new Promise(resolve => { finish = resolve; }) : true);
    const { port, calls } = begin();
    await settle();
    if (delay === "select") {
      pending = true;
      port.onmessage({ data: "2" });
    }
    menu.invalidate();
    finish(true);
    await settle();
    if (delay === "offer") expect(calls).toEqual(["", null]);
    expect(clicked).not.toHaveBeenCalled();
  }
});

it("routes only a native request to Files and revokes it when the page hides", async () => {
  const listeners = {};
  const page = { addEventListener: (key, fn) => { listeners[key] = fn; } };
  page.top = page;
  vi.stubGlobal("window", page);
  vi.stubGlobal("document", page);
  const { menu, clicked } = setup(1);
  const calls = [];
  const port = { postMessage: s => calls.push(s), close: () => calls.push(null) };
  pageActions(() => menu);
  const event = { isTrusted: true, source: null, origin: "https://menu.bitbrowser.invalid", data: "page-actions/1", ports: [port] };
  listeners.message({ ...event, isTrusted: false });
  expect(calls).toEqual([]);
  listeners.message(event);
  await settle();
  expect(calls[0]).toContain("File 0");
  const choose = port.onmessage;
  page.hidden = true;
  listeners.visibilitychange();
  page.hidden = false;
  choose({ data: "2" });
  await settle();
  expect(calls.slice(1)).toEqual(["", null]);
  expect(clicked).not.toHaveBeenCalled();
});

it("withdraws a stale account without a broadcast channel and times out a stalled first check", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("BroadcastChannel", undefined);
  let current = true;
  const { calls } = setup(1, async () => current).begin();
  await vi.advanceTimersByTimeAsync(1);
  current = false;
  await vi.advanceTimersByTimeAsync(500);
  expect(calls.slice(1)).toEqual(["", null]);
  const stalled = setup(1, () => new Promise(() => {})).begin();
  await vi.advanceTimersByTimeAsync(2001);
  expect(stalled.calls).toEqual(["", null]);
});
