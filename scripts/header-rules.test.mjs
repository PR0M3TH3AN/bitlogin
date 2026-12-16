import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sentUnnamed, underSource } from "./header-rules.mjs";
import { underSource as e2eReads } from "../packages/widget/src/e2e/liveHeaders.ts";

const vercel = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
const paths = ["/", "/index.html", "/.well-known/webauthn", "/.well-known/webauthn/x", "/.well-known/other", "/headset/", "/headset/index.html", "/connect/", "/connect/panel/", "/signer/", "/signer/index.html", "/vendor/bitlogin/cryptoWorker.js", "/vendor/bitlogin/bitlogin-lock-keeper.js", "/build.json", "/docs.html"];

describe("the release check reads vercel.json's header rules", () => {
  it("reads every rule vercel.json has, and as the e2e servers read it, path for path", () => {
    expect(vercel.headers.length).toBeGreaterThan(0);
    for (const rule of vercel.headers) for (const path of paths) expect(underSource(rule.source, path), `${rule.source} ${path}`).toBe(e2eReads(rule.source, path));
  });

  it("matches a rule named exactly only at that path (12-16: it stopped the release check)", () => {
    expect(vercel.headers.some((rule) => rule.source === "/.well-known/webauthn")).toBe(true);
    expect(underSource("/.well-known/webauthn", "/.well-known/webauthn")).toBe(true);
    expect(underSource("/.well-known/webauthn", "/.well-known/webauthn/x")).toBe(false);
    expect(underSource("/.well-known/webauthn", "/")).toBe(false);
  });

  it("still stops on a shape it doesn't read", () => {
    for (const source of ["/x/", "/x/(.+)", "/x/((?!a).*)", "x/(.*)", "/A b"]) expect(() => underSource(source, "/x/y"), source).toThrow(/not read here/u);
  });
});

describe("a header sent live that vercel.json gives the path none", () => {
  const rules = [
    { source: "/(.*)", headers: [{ key: "X-Frame-Options", value: "DENY" }] },
    { source: "/((?!headset/).*)", headers: [{ key: "Cross-Origin-Opener-Policy", value: "same-origin" }] },
    { source: "/.well-known/webauthn", headers: [{ key: "Content-Type", value: "application/json" }] }
  ];
  const sent = (...keys) => new Headers(keys.map((k) => [k, "x"]));

  it("is counted, as Cross-Origin-Opener-Policy on the headset page was (2026-12-07)", () => {
    const wanted = new Map([["x-frame-options", "DENY"]]);
    expect(sentUnnamed(rules, wanted, sent("X-Frame-Options", "Cross-Origin-Opener-Policy"))).toEqual(["cross-origin-opener-policy"]);
  });

  it("is not counted for Content-Type, which every response carries; named by a rule, it is still compared there", () => {
    const wanted = new Map([["x-frame-options", "DENY"], ["cross-origin-opener-policy", "same-origin"]]);
    expect(sentUnnamed(rules, wanted, sent("X-Frame-Options", "Cross-Origin-Opener-Policy", "Content-Type"))).toEqual([]);
    expect(vercel.headers.some((rule) => rule.headers.some((h) => h.key.toLowerCase() === "content-type"))).toBe(true);
  });
});
