/**
 * Every e2e file goes through the stand-in guard (e2e/standIns.ts): the setup is wired in for every test file, and no
 * e2e file starts a browser any way the guard doesn't wrap.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import config from "../../../../vitest.config.js";
import { isLocal, standInArgs } from "./standIns.js";

const ROOT = join(import.meta.dirname, "../../../..");
const e2eFiles = (): string[] => {
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === "dist") continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith(".e2e.test.ts")) found.push(path);
    }
  };
  walk(join(ROOT, "packages"));
  return found;
};

describe("the stand-in guard for e2e browsers", () => {
  it("is set up for every test file", () => {
    const setup = [config.test?.setupFiles ?? []].flat();
    expect(setup).toContain("packages/widget/src/e2e/standIns.setup.ts");
    // Every e2e file is a test file vitest runs, so the setup reaches it.
    expect(config.test?.include).toContain("packages/*/src/**/*.test.ts");
  });

  it("is the only way an e2e file starts a browser", () => {
    const files = e2eFiles();
    expect(files.length).toBeGreaterThan(20);
    const wrong: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      const name = relative(ROOT, file);
      // Playwright only as "playwright", whose launchers the setup wraps; never its core, its test runner, or a
      // browser reached some other way.
      for (const m of text.matchAll(/(?:from\s+|import\()\s*["']([^"']*playwright[^"']*)["']/gu)) if (m[1] !== "playwright") wrong.push(`${name}: imports ${m[1]}`);
      // The guard's own proof names the ways it refuses, to show they're refused.
      if (name.endsWith("e2e/standIns.e2e.test.ts")) continue;
      for (const way of ["launchPersistentContext", "connectOverCDP", "_electron", "_android", "puppeteer", "chrome-remote-interface"]) if (text.includes(way)) wrong.push(`${name}: ${way}`);
      if (/\.connect\(\s*["'`]?(?:ws|wss|http)/u.test(text)) wrong.push(`${name}: a browser connected to`);
      // A browser's own binary run by hand (openssl for a test certificate is not one).
      if (/(?:spawn|execFile|execFileSync|exec|execSync|execa)\(\s*[^,)]*(?:chrom|firefox|webkit|executablePath|ms-playwright)/iu.test(text)) wrong.push(`${name}: a browser started by hand`);
    }
    expect(wrong).toEqual([]);
  });

  it("keeps a file's own names first, then nothing else resolves", () => {
    const { args, local } = standInArgs(["--ignore-certificate-errors", "--host-resolver-rules=MAP relay1.test.example 127.0.0.1,MAP *.w.example 127.0.0.1:8443"]);
    const rules = args.filter((a) => a.startsWith("--host-resolver-rules="));
    expect(rules).toHaveLength(1);
    expect(rules[0]).toBe("--host-resolver-rules=MAP relay1.test.example 127.0.0.1, MAP *.w.example 127.0.0.1:8443, MAP * ~NOTFOUND, EXCLUDE 127.*, EXCLUDE localhost, EXCLUDE *.localhost");
    expect(args).toContain("--ignore-certificate-errors");
    expect(isLocal("relay1.test.example", local)).toBe(true);
    expect(isLocal("a.w.example", local)).toBe(true);
    expect(isLocal("127.0.0.1", local)).toBe(true);
    expect(isLocal("127.0.0.3", local)).toBe(true);
    expect(isLocal("127.evil.example", local)).toBe(false);
    expect(isLocal("relay.damus.io", local)).toBe(false);
    expect(isLocal("w.example.evil", local)).toBe(false);
    // With none of its own, only loopback.
    const plain = standInArgs([]);
    expect(plain.args).toEqual(["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.*, EXCLUDE localhost, EXCLUDE *.localhost"]);
    expect(isLocal("nos.lol", plain.local)).toBe(false);
    expect(isLocal("x.localhost", plain.local)).toBe(true);
  });
});
