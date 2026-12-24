import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { hashedFiles, KEEP, withKept } from "./keep-hashed.mjs";

const fixed = ["bitlogin.js", "cryptoWorker.js", "bitlogin-lock-keeper.js", "bitlogin-headless.js", "bitlogin-passphrase.js", "integrity.json", "bitlogin-shared-.js", "bitlogin-shared-abc.js", "bitlogin-shared-C8BCVZwz.js.map"];
const first = ["bitlogin-shared-C8BCVZwz.js", "bitlogin-shared-BVdRCG-3.js"];
const built = () => ({ version: 3, routes: [{ src: "^/(.*)$", headers: { "X-Frame-Options": "DENY" }, continue: true }, { handle: "error" }, { status: 404, src: "^.*$", dest: "/404.html" }] });
/** Each added rule names one file and nothing wider: a whole path, its one dot escaped. */
const ONE_FILE = /^\^\/vendor\/bitlogin\/bitlogin-shared-[A-Za-z0-9_-]{8}\\\.js\$$/u;
const kept = (config, path) => {
  const rule = config.routes.find((r) => r.headers?.["Cache-Control"] && r.src.slice(1, -1).replace("\\.", ".") === path);
  return rule ? rule.headers["Cache-Control"] : null;
};

describe("which files a browser may keep", () => {
  it("is each file of this build with a hash in its name, and no other", () => {
    expect(hashedFiles([...fixed, ...first])).toEqual([...first].sort());
    const config = withKept(built(), [...fixed, ...first]);
    const rules = config.routes.filter((r) => r.headers?.["Cache-Control"]);
    expect(rules).toHaveLength(first.length);
    for (const rule of rules) expect(rule.src).toMatch(ONE_FILE);
    for (const name of first) expect(kept(config, `/vendor/bitlogin/${name}`)).toBe(KEEP);
    for (const path of ["/", "/index.html", "/connect/", "/signer/", "/build.json", "/sw.js", ...fixed.map((name) => `/vendor/bitlogin/${name}`)]) expect(kept(config, path), path).toBe(null);
  });

  it("never the answer for a file this build doesn't have: after going back, the older release's file is found", () => {
    const newer = withKept(built(), ["bitlogin-shared-NEWnew12.js"]);
    for (const name of first) expect(kept(newer, `/vendor/bitlogin/${name}`)).toBe(null);
  });

  it("leaves the build's other rules as they are, and stops where it can't read the build", () => {
    const config = withKept(built(), first);
    expect(config.routes.filter((r) => !r.headers?.["Cache-Control"])).toEqual(built().routes);
    expect(config.routes.findIndex((r) => "handle" in r)).toBe(3);
    expect(() => withKept(built(), fixed)).toThrow(/no file/u);
    expect(() => withKept({ version: 3, routes: [] }, first)).toThrow(/shape/u);
  });

  it("is named as the build names them", () => {
    expect(readFileSync(new URL("../packages/widget/vite.config.ts", import.meta.url), "utf8")).toContain('chunkFileNames: "bitlogin-shared-[hash].js"');
  });
});
