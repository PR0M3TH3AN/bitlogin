// Lets browsers keep the files whose name changes with their content (vite names them: bitlogin-shared-<hash>.js), and
// only those. Run by scripts/deploy.sh on what `vercel build` made, before it is sent.
//
// Each file of this build is named one by one, never a folder or a pattern: a rule by pattern would also reach the
// answer "not found", and a browser that kept that for a year would miss the file once a release that has it is back.
// Pages, build.json, sw.js, the workers and everything else with a fixed name are asked for again, as before.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { underSource } from "./header-rules.mjs";

export const KEEP = "public, max-age=31536000, immutable";
const FOLDER = "vendor/bitlogin";
const HASHED = /^bitlogin-shared-[A-Za-z0-9_-]{8}\.js$/u;

export const hashedFiles = (names) => names.filter((name) => HASHED.test(name)).sort();

/**
 * The headers vercel.json gives these files, as one text. A browser that keeps a file keeps the headers it came with, so
 * they are part of what the name is made from (packages/widget/vite.config.ts): changed headers make new names.
 */
export function headersOfKept(vercel) {
  const path = `/${FOLDER}/bitlogin-shared-00000000.js`;
  const headers = vercel.headers.filter((rule) => underSource(rule.source, path)).flatMap((rule) => rule.headers.map((h) => [h.key.toLowerCase(), h.value]));
  if (headers.length === 0) throw new Error("vercel.json gives the files a browser keeps no headers");
  return JSON.stringify(headers);
}

/** For the build: every file with a hash in its name has these headers in that hash. */
export const headersInNames = (vercel) => ({ name: "bitlogin-headers-in-names", augmentChunkHash: () => headersOfKept(vercel) });

/** The build's config with one rule for each file, before the first `handle`, where the other headers are. */
export function withKept(config, names) {
  const files = hashedFiles(names);
  if (files.length === 0) throw new Error("the build has no file with a hash in its name");
  const rules = files.map((name) => ({ src: `^/${FOLDER}/${name.replace(".", "\\.")}$`, headers: { "Cache-Control": KEEP }, continue: true }));
  const at = config.routes.findIndex((route) => "handle" in route);
  if (at < 0) throw new Error("the built config is not of the shape read here");
  return { ...config, routes: [...config.routes.slice(0, at), ...rules, ...config.routes.slice(at)] };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const output = process.argv[2];
  const path = join(output, "config.json");
  const names = readdirSync(join(output, "static", FOLDER));
  writeFileSync(path, JSON.stringify(withKept(JSON.parse(readFileSync(path, "utf8")), names), null, 2));
  // One of them, for the deploy's own look at what is served.
  console.log(`/${FOLDER}/${hashedFiles(names)[0]}`);
}
