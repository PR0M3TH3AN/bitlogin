import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { build } from "vite";
import { hashedFiles, headersInNames, headersOfKept, KEEP, withKept } from "./keep-hashed.mjs";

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

describe("a file a browser keeps, with the headers it came with", () => {
  const vercel = () => JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
  const changed = (change) => {
    const v = vercel();
    change(v);
    return v;
  };
  const forAll = (v) => v.headers.find((rule) => rule.source.startsWith("/((?!signer/"));
  /** The same source, built with one vercel.json and another: what its shared file is called. */
  const nameWith = async (v) => {
    const modules = { "\0a.js": 'import "\0c.js"; export const a = 1;', "\0b.js": 'import "\0c.js"; export const b = 2;', "\0c.js": "globalThis.c = 3;" };
    const made = await build({
      configFile: false,
      logLevel: "silent",
      plugins: [{ name: "from-here", resolveId: (id) => (id in modules ? id : null), load: (id) => modules[id] ?? null }, headersInNames(v)],
      build: { write: false, rollupOptions: { input: ["\0a.js", "\0b.js"], preserveEntrySignatures: "strict", output: { entryFileNames: "[name].js", chunkFileNames: "bitlogin-shared-[hash].js" } } }
    });
    const names = hashedFiles(made.output.map((file) => file.fileName));
    expect(names).toHaveLength(1);
    return names[0];
  };

  it("gets a new name when a header is changed, added or taken away, and keeps it otherwise", async () => {
    const now = await nameWith(vercel());
    expect(await nameWith(vercel())).toBe(now);
    const others = [
      changed((v) => (forAll(v).headers.find((h) => h.key === "Cross-Origin-Resource-Policy").value = "cross-origin")),
      changed((v) => forAll(v).headers.push({ key: "Cross-Origin-Embedder-Policy", value: "require-corp" })),
      changed((v) => forAll(v).headers.pop()),
      changed((v) => v.headers.push({ source: "/vendor/(.*)", headers: [{ key: "Access-Control-Allow-Origin", value: "*" }] }))
    ];
    const names = [];
    for (const v of others) names.push(await nameWith(v));
    expect(new Set([now, ...names]).size).toBe(others.length + 1);
    // A rule for other pages alone changes nothing here.
    expect(await nameWith(changed((v) => (v.headers.find((rule) => rule.source === "/speed/(.*)").headers[0].value = "default-src 'none'")))).toBe(now);
  }, 60_000);

  it("the widget's build has it, and a file without headers of its own stops it", () => {
    expect(readFileSync(new URL("../packages/widget/vite.config.ts", import.meta.url), "utf8")).toContain("plugins: [headersInNames(");
    expect(() => headersOfKept({ headers: [] })).toThrow(/no headers/u);
  });

  it("is never started as a worker, where its own policy would count: those have fixed names", () => {
    const starts = [];
    for (const folder of ["../packages/widget/src/", "../packages/demo/public/"]) {
      const at = new URL(folder, import.meta.url);
      for (const file of readdirSync(at, { recursive: true })) {
        if (!/\.(?:ts|js|html)$/u.test(file) || /(?:^|\/)(?:e2e|vendor)\/|\.test\.ts$/u.test(file)) continue;
        for (const line of readFileSync(new URL(file, at), "utf8").split("\n")) if (/new (?:Shared)?Worker\(|\.addModule\(/u.test(line) && !/^\s*(?:\/\/|\*)/u.test(line)) starts.push(file);
      }
    }
    // cryptoWorker.js and bitlogin-lock-keeper.js by the first, bitlogin-speed.js by the second. Another one: look at its file's name.
    expect([...new Set(starts)].sort()).toEqual(["assets/speed.js", "worker/workerClient.ts"]);
  });
});
