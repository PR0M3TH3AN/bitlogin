import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string): string => readFileSync(new URL(`../../demo/public/${path}`, import.meta.url), "utf8");

describe("BitLogin's name at the top of its pages, in the dark", () => {
  it("is the same drawing, with the letters in the dark page's own text colour", () => {
    const fg = /:root \{[^}]*?--fg: (#[0-9a-f]{6});/u.exec(read("assets/site.css"))?.[1];
    expect(fg).toBe("#f4f1ea");
    const light = read("assets/lockup.svg");
    expect(light).toContain('fill="currentColor"');
    expect(read("assets/lockup-dark.svg")).toBe(light.replaceAll("currentColor", fg!));
  });

  it("is chosen in the stylesheet every page with the picture has", () => {
    expect(read("assets/site.css")).toMatch(/@media \(prefers-color-scheme: dark\) \{\s*\.nav \.brand img\.lockup \{ content: url\("\.\/lockup-dark\.svg"\); \}\s*\}/u);
    for (const page of ["connect", "pair", "sites", "speed"]) {
      const html = read(`${page}/index.html`);
      expect(html, page).toContain('<img class="lockup" src="../assets/lockup.svg" alt="BitLogin" />');
      expect(html, page).toContain('href="../assets/site.css"');
    }
    // Inline there, where it takes the text colour by itself.
    for (const page of ["index.html", "docs.html", "demo.html"]) expect(read(page), page).toContain('<svg class="lockup"');
  });

  it("turns white by a filter only where the plain word stands without its seal", () => {
    const css = read("assets/approval.css");
    expect(css.match(/brightness\(0\) invert\(1\)/gu)).toHaveLength(1);
    const window = css.indexOf('& .nav .lockup { content: url("./wordmark.svg")');
    const filter = css.indexOf("filter: brightness(0) invert(1)");
    expect(window).toBeGreaterThan(-1);
    expect(filter).toBeGreaterThan(window);
    expect(css.slice(window, filter)).not.toMatch(/^\}/mu);
  });
});
