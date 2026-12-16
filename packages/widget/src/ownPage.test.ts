import { afterEach, describe, expect, it, vi } from "vitest";
import { isOwnBitLoginPage } from "./ownPage.js";

/** BitLogin's own pages at a local address: their widget is never checked against "sign out of every site" (TB11). */
describe("BitLogin's own pages at a local address", () => {
  afterEach(() => vi.unstubAllGlobals());
  const at = (href: string) => {
    const url = new URL(href);
    vi.stubGlobal("location", { origin: url.origin, pathname: url.pathname });
  };

  it("counts the demo page, as the published addresses already do", () => {
    at("http://localhost:5173/demo.html");
    expect(isOwnBitLoginPage()).toBe(true);
  });

  it("counts BitLogin's own pages, and not an application's page at a local address", () => {
    at("http://127.0.0.1:4000/sites/");
    expect(isOwnBitLoginPage()).toBe(true);
    // The headset page at its second address (2026-12-16), as at its first.
    at("http://127.0.0.1:4000/headset/");
    expect(isOwnBitLoginPage()).toBe(true);
    at("http://127.0.0.1:4000/device/");
    expect(isOwnBitLoginPage()).toBe(true);
    at("http://127.0.0.1:4000/app.html");
    expect(isOwnBitLoginPage()).toBe(false);
  });

  it("never counts a page away from a local address", () => {
    at("https://example.com/demo.html");
    expect(isOwnBitLoginPage()).toBe(false);
  });
});
