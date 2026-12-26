import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { runInNewContext } from "node:vm";
import { expect, it, vi } from "vitest";

const read = (name: string) => readFileSync(new URL("../../demo/public/assets/" + name, import.meta.url), "utf8");
const loader = read("public-usage.js");
const client = read("usage.js");
/** A page with no switch on it. */
const document = { getElementById: () => null };

it("limits usage to both official public sites and rechecks eligibility at dispatch", () => {
  const origins = ["https://bitlogin.network", "https://login.bitblocks.network"];
  for (const origin of origins) {
    expect(client).toContain('"' + origin + '": ["bitlogin", "landing", "docs"]');
    for (const [pathname, surface] of [["/", "landing"], ["/index.html", "landing"], ["/docs.html", "docs"]]) {
      const install = vi.fn();
      const location = { origin, pathname, search: "" };
      runInNewContext(loader, { document, location, window: { BitPulseUsage: { install } } });
      expect(install).toHaveBeenCalledExactlyOnceWith({ app: "bitlogin", surface, eligible: expect.any(Function) });
      const { eligible } = install.mock.calls[0]![0];
      expect(eligible()).toBe(true);
      location.search = "?private";
      expect(eligible()).toBe(false);
      location.search = "";
      location.pathname = "/signer/";
      expect(eligible()).toBe(false);
    }
  }
  const install = vi.fn();
  for (const url of ["https://login.bitblocks.network.example.org/", "https://bitlogin-beta.vercel.app/",
    ...origins.flatMap(origin => ["/signer/", "/speed/", "/demo.html", "/connect/", "/?secret"].map(p => origin + p))]) {
    runInNewContext(loader, { document, location: new URL(url), window: { BitPulseUsage: { install } } });
  }
  expect(install).not.toHaveBeenCalled();
});

it("keeps usage in the footer without injecting floating controls", () => {
  for (const page of ["index.html", "docs.html"]) {
    expect(read("../" + page)).toMatch(/<footer>[\s\S]*<summary>Privacy<\/summary>[\s\S]*id="usage-sharing"[\s\S]*<\/footer>/);
  }
  expect(client).not.toContain("Usage totals on");
  expect(client).not.toContain("document.body.append");
  expect(loader).toContain("BitPulseUsage.bind(input");
});

it("is BitPulse's own file, byte for byte", () => {
  expect(createHash("sha256").update(client).digest("hex")).toBe("71de682fc753a93caa19901318d4ec74cc459702d3124af41b6867516be6ef25");
});

/** One page with the switch, in a browser that asks sites not to count, or doesn't. */
function pageAt(origin: string, asksNot: boolean) {
  const listeners: Record<string, () => void> = {};
  const input = { type: "checkbox", checked: false, disabled: true, addEventListener: (what: string, run: () => void) => void (listeners[what] = run), closest: () => section };
  const section = { hidden: true };
  const across = { hidden: true };
  const note = { hidden: true, textContent: "" };
  const kept = new Map<string, string>();
  const jar = new Map<string, string>();
  const cookies = {
    get: () => [...jar].map(([name, value]) => `${name}=${value}`).join("; "),
    set: (line: string) => {
      const [name, value] = line.split(";")[0]!.split("=") as [string, string];
      if (line.endsWith("Max-Age=0")) jar.delete(name);
      else jar.set(name, value);
    }
  };
  const navigator = { globalPrivacyControl: asksNot, doNotTrack: null, userActivation: { isActive: false } };
  const parts: Record<string, unknown> = { "usage-sharing": input, "usage-across": across, "usage-note": note };
  const window: Record<string, unknown> = { addEventListener: () => {} };
  window.top = window;
  const fetch = vi.fn(() => Promise.resolve());
  const url = new URL(origin + "/");
  const context = {
    window, navigator, fetch, AbortController, setTimeout, clearTimeout, setInterval: () => 0, clearInterval: () => {}, performance, HTMLElement: class {},
    location: { origin: url.origin, hostname: url.hostname, pathname: "/", search: "" },
    localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) },
    document: { body: {}, visibilityState: "visible", addEventListener: () => {}, getElementById: (id: string) => parts[id] ?? null }
  };
  Object.defineProperty(context.document, "cookie", cookies);
  runInNewContext(client, context);
  runInNewContext(loader, context);
  const press = (on: boolean, byHand: boolean) => {
    navigator.userActivation.isActive = byHand;
    input.checked = on;
    listeners.change!();
  };
  return { input, section, across, note, press, fetch };
}

it("lets a person whose browser asks sites not to count turn totals on, by their own press alone", () => {
  for (const origin of ["https://bitlogin.network", "https://login.bitblocks.network"]) {
    const page = pageAt(origin, true);
    expect(page.section.hidden).toBe(false);
    expect(page.input).toMatchObject({ checked: false, disabled: false });
    expect(page.note).toMatchObject({ hidden: false, textContent: "Your browser asks sites not to count you, so counting is off here. You can turn it on for this site." });
    // Code can't: the browser says nobody pressed.
    page.press(true, false);
    expect(page.input.checked).toBe(false);
    page.press(true, true);
    expect(page.input.checked).toBe(true);
    expect(page.note.textContent).toBe("Your browser asks sites not to count you. You turned counting on for this site.");
    page.press(false, true);
    expect(page.input.checked).toBe(false);
    expect(page.fetch).not.toHaveBeenCalled();
  }
});

it("says nothing more where the browser doesn't ask, and names bitblocks.network only on its own address", () => {
  const own = pageAt("https://bitlogin.network", false);
  expect(own.input).toMatchObject({ checked: true, disabled: false });
  expect(own.note.hidden).toBe(true);
  expect(own.across.hidden).toBe(true);
  expect(pageAt("https://login.bitblocks.network", false).across.hidden).toBe(false);
});
