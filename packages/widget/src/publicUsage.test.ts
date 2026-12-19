import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, it, vi } from "vitest";

const read = (name: string) => readFileSync(new URL("../../demo/public/assets/" + name, import.meta.url), "utf8");
const loader = read("public-usage.js");
const client = read("usage.js");

it("limits usage to both official public sites and rechecks eligibility at dispatch", () => {
  const origins = ["https://bitlogin.network", "https://login.bitblocks.network"];
  for (const origin of origins) {
    expect(client).toContain('"' + origin + '": ["bitlogin", "landing", "docs"]');
    for (const [pathname, surface] of [["/", "landing"], ["/index.html", "landing"], ["/docs.html", "docs"]]) {
      const install = vi.fn();
      const location = { origin, pathname, search: "" };
      runInNewContext(loader, { location, window: { BitPulseUsage: { install } } });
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
    runInNewContext(loader, { location: new URL(url), window: { BitPulseUsage: { install } } });
  }
  expect(install).not.toHaveBeenCalled();
});

it("keeps usage in the footer without injecting floating controls", () => {
  for (const page of ["index.html", "docs.html"]) {
    expect(read("../" + page)).toMatch(/<footer>[\s\S]*<summary>Privacy<\/summary>[\s\S]*id="usage-sharing"[\s\S]*<\/footer>/);
  }
  expect(client).not.toContain("Usage totals on");
  expect(client).not.toContain("document.body.append");
  expect(client).toContain("BitPulseUsage.bind(input");
});
