import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
// The demo build helper is plain ESM because the static demo has no TypeScript build.
// @ts-expect-error no declaration file is needed for this build-only module.
import { renderServiceWorker } from "../../../demo/swBuild.mjs";

describe("demo service-worker generation", () => {
  const template =
    'const CACHE_NAME = "release-__BITLOGIN_BUILD_HASH__";\nconst FILES = ["__BITLOGIN_PRECACHE_MANIFEST__"];';

  it("changes the cache version when any release artifact changes", () => {
    const first = renderServiceWorker(template, [
      { path: "app.js", content: Buffer.from("one") },
    ]);
    const second = renderServiceWorker(template, [
      { path: "app.js", content: Buffer.from("two") },
    ]);
    expect(first).not.toBe(second);
    expect(first).not.toContain("__BITLOGIN_");
  });

  it("includes the complete artifact graph in deterministic order", () => {
    const output = renderServiceWorker(template, [
      { path: "vendor/worker.js", content: Buffer.from("worker") },
      { path: "index.html", content: Buffer.from("html") },
    ]);
    expect(output.indexOf("./index.html")).toBeLessThan(
      output.indexOf("./vendor/worker.js"),
    );
  });

  it("takes over only once its whole release is cached, and every top-level page is loaded again when hidden (2026-12-16)", () => {
    // Until 12-16 a release waited for every tab to close, and a phone kept an old one for days. Now it takes over at
    // once, but only after its complete cache is in (skipWaiting chained after cache.addAll), and a page of the
    // release before is reloaded when hidden (assets/release.js). swRelease.e2e runs it in a browser.
    const serviceWorker = readFileSync(
      new URL("../../../demo/public/sw.js", import.meta.url),
      "utf8",
    );
    expect(serviceWorker).toMatch(/cache\.addAll\([\s\S]*?\)\s*,?\s*\)\s*\.then\(\(\) => self\.skipWaiting\(\)\)/u);
    expect(serviceWorker).toContain(".then(() => self.clients.claim())");
    expect(serviceWorker).toContain("navigationForThisRelease");
    expect(serviceWorker).toContain(
      "event.respondWith(cacheFirst(event.request))",
    );
    const release = readFileSync(new URL("../../../demo/public/assets/release.js", import.meta.url), "utf8");
    expect(release).toContain("window.top === window");
    expect(release).toContain("controllerchange");
    for (const [page, src] of [
      ["index.html", "assets/release.js"],
      ["demo.html", "assets/release.js"],
      ["docs.html", "assets/release.js"],
      ["connect/index.html", "../assets/release.js"],
      ["pair/index.html", "../assets/release.js"],
      ["headset/index.html", "../assets/release.js"],
      ["sites/index.html", "../assets/release.js"],
      ["speed/index.html", "../assets/release.js"],
    ]) {
      expect(readFileSync(new URL(`../../../demo/public/${page}`, import.meta.url), "utf8"), page).toContain(`<script type="module" src="${src}"></script>`);
    }
    // A world's signer frame is never reloaded by a release: the world would lose it.
    expect(readFileSync(new URL("../../../demo/public/signer/index.html", import.meta.url), "utf8")).not.toContain("release.js");
  });
});
