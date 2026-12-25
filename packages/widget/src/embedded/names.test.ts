/** The account page's name is said the same everywhere (the owner, 2026-12-10: "My account"). */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ACCOUNT_NAME, ACCOUNT_OPEN } from "./names.js";

const PAGES = ["index.html", "docs.html", "demo.html", "connect/index.html", "sites/index.html", "speed/index.html"];
const read = (name: string) => readFileSync(new URL(`../../../demo/public/${name}`, import.meta.url), "utf8");
const marked = (html: string, which: string) =>
  [...html.matchAll(/<(a|h1|button)\b[^>]*data-bitlogin-name="([a-z]+)"[^>]*>([^<]*)<\/\1>/gu)].filter((m) => m[2] === which).map((m) => m[3]);

describe("the account page's name", () => {
  it("is the menu's word on every page of the site, the page's own title, and the panel's door to it", () => {
    for (const page of PAGES) {
      const html = read(page);
      const names = marked(html, "account");
      expect(names.length, page).toBeGreaterThan(0);
      for (const name of names) expect(name, page).toBe(ACCOUNT_NAME);
      // Every link to the account page from a menu is marked, so none can be left saying something else.
      for (const link of html.matchAll(/<a\b[^>]*href="(?:\.\/|\.\.\/)(?:connect\/)?"[^>]*>/gu)) {
        if (page !== "connect/index.html" || link[0].includes('class="active"')) expect(link[0], page).toMatch(/data-bitlogin-name="(account|open)"/u);
      }
    }
    const account = read("connect/index.html");
    expect(account).toMatch(/<h1 data-bitlogin-name="account">/u);
    expect(account).toMatch(/<button id="advanced"[^>]*data-bitlogin-name="account"/u);
  });

  it("is on the home page's button", () => {
    expect(marked(read("index.html"), "open")).toEqual([ACCOUNT_OPEN]);
  });

  it("leaves no old name behind, and no button that says only \"Try it\"", () => {
    for (const page of PAGES) {
      const html = read(page);
      expect(html, page).not.toMatch(/>\s*(Your account|Your BitLogin account|Account and more|Try it)\s*</u);
    }
    expect(read("assets/ecash-ui.js")).not.toMatch(/"Try it"/u);
    expect(read("assets/connect.js")).not.toContain('"BitLogin — your account"');
  });
});

describe("the card several questions share, in a panel kept between them", () => {
  it("starts each one with none of the last one's lines, and only there", () => {
    const page = read("assets/connect.js");
    const begins = page.indexOf("\nconst ask = () => {");
    const ask = page.slice(begins, page.indexOf("\n};", begins));
    const hides = 'for (const id of ["confirm-server", "confirm-files"]) $(id).hidden = true;';
    expect(ask).toContain(hides);
    // Before the question is put on it, whichever it is.
    expect(ask.indexOf(hides)).toBeLessThan(ask.indexOf("if (found.ask) return"));
    // And every one is put there by `ask` alone.
    for (const card of ["askPostOrFollow(", "askStanding(", "askUnseal(", "askBacklog(", "askSign("]) expect(page.split(card).length, card).toBe(ask.split(card).length);
  });
});
