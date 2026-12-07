// Compares what was built here with what the live site serves, file by file (2026-12-04). Run after the release's
// deployment is live, as the last step of `npm run release`:
//
//   node scripts/check-release-live.mjs
//
// Every file of packages/demo/dist is fetched from the live site and must be byte-identical; every file of
// release/bitlogin-widget-v<version>/ must be byte-identical to the live vendor/bitlogin/ copy. Any difference, or any
// file the site doesn't serve, fails the run. Only on a pass is LIVE-CHECK.txt written into the release folder: an app
// vendors only from a release that has one (docs/VENDOR-ROLLOUT.md). A rebuild empties the folder, so a pass can't
// outlive the files it was for.
//
// Every page and file must also come with the headers vercel.json gives its path, word for word (2026-12-07): the
// headset page was served with Cross-Origin-Opener-Policy: same-origin from 2026-11-25 to 2026-12-07, which cut its
// link to the world that opened it, and its bytes were the same as the build's all that time.
//
// Why: on 2026-12-04 one flipped bit in this machine's installed @lightninglabs/lnc-web made every release built here
// since 2026-11-21 differ from the live site by one byte, and apps vendored it. The live site, built by a fresh install,
// never had it.
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

// The checkout to compare: this one, or BITLOGIN_ROOT (to check bitlogin-main's build from another worktree).
const root = process.env.BITLOGIN_ROOT ?? join(dirname(fileURLToPath(import.meta.url)), "..");
const base = (process.env.BITLOGIN_LIVE ?? "https://bitlogin.network").replace(/\/+$/u, "");
const dist = join(root, "packages", "demo", "dist");
const version = JSON.parse(readFileSync(join(root, "packages", "widget", "package.json"), "utf8")).version;
const release = join(root, "release", `bitlogin-widget-v${version}`);

const filesBelow = (dir) =>
  readdirSync(dir)
    .flatMap((name) => (statSync(join(dir, name)).isDirectory() ? filesBelow(join(dir, name)) : [join(dir, name)]))
    .sort();

const live = new Map();
const liveHeadersOf = new Map();
const fetchLive = async (path) => {
  if (!live.has(path)) {
    const res = await fetch(`${base}/${path}`, { redirect: "error", cache: "no-store" });
    live.set(path, res.ok ? Buffer.from(await res.arrayBuffer()) : res.status);
    liveHeadersOf.set(path, res.headers);
  }
  return live.get(path);
};

// The headers vercel.json gives a path: every rule whose source matches it, later ones winning, as Vercel applies them.
// The two shapes vercel.json uses, "/x/(.*)" and "/x/((?!a/|b/).*)", read as packages/widget/src/e2e/liveHeaders.ts
// reads them; any other shape stops the check. No regular expression is built from the file.
const underSource = (source, path) => {
  const open = source.indexOf("(");
  const prefix = source.slice(0, open);
  const rest = source.slice(open);
  const odd = () => {
    throw new Error(`A header rule of a shape not read here: ${source}`);
  };
  if (open < 1 || !prefix.startsWith("/") || !prefix.endsWith("/")) odd();
  if (!path.startsWith(prefix)) return false;
  if (rest === "(.*)") return true;
  if (!rest.startsWith("((?!") || !rest.endsWith(").*)")) odd();
  const except = rest.slice("((?!".length, -").*)".length).split("|");
  if (except.some((name) => !/^[a-z0-9-]+\/$/u.test(name))) odd();
  return !except.some((name) => path.slice(prefix.length).startsWith(name));
};
const rules = JSON.parse(readFileSync(join(root, "vercel.json"), "utf8")).headers;
const wantedHeaders = (path) => {
  const out = new Map();
  for (const rule of rules) if (underSource(rule.source, path)) for (const { key, value } of rule.headers) out.set(key.toLowerCase(), value);
  return out;
};
const headersDiffer = (path) => {
  const got = liveHeadersOf.get(path);
  const wanted = wantedHeaders(`/${path}`);
  const lines = [];
  for (const [key, value] of wanted) if (got?.get(key) !== value) lines.push(`${path || "/"}: ${key} is ${JSON.stringify(got?.get(key) ?? null)} live, ${JSON.stringify(value)} in vercel.json`);
  // A header the site sends and vercel.json doesn't name, where another rule names it: Cross-Origin-Opener-Policy on a page exempted from it.
  for (const key of new Set(rules.flatMap((rule) => rule.headers.map((h) => h.key.toLowerCase())))) {
    if (!wanted.has(key) && got?.has(key)) lines.push(`${path || "/"}: ${key} is sent live, and vercel.json gives this path none`);
  }
  return lines;
};

const differ = [];
const distFiles = filesBelow(dist).map((file) => relative(dist, file));
for (const path of distFiles) {
  const got = await fetchLive(path);
  if (typeof got === "number") differ.push(`${path}: the live site answers ${got}`);
  else if (!got.equals(readFileSync(join(dist, path)))) differ.push(`${path}: differs from the live site`);
  if (typeof got !== "number") differ.push(...headersDiffer(path));
}
// Each page as a visitor opens it, by its folder (/headset/, /connect/): the headers that matter most are on these.
const pages = distFiles.filter((path) => path.endsWith("/index.html")).map((path) => path.slice(0, -"index.html".length));
for (const path of ["", ...pages]) {
  const got = await fetchLive(path);
  if (typeof got === "number") differ.push(`${path || "/"}: the live site answers ${got}`);
  else differ.push(...headersDiffer(path));
}
const releaseFiles = readdirSync(release).filter((name) => name.endsWith(".js")).sort();
for (const name of releaseFiles) {
  const got = await fetchLive(`vendor/bitlogin/${name}`);
  if (typeof got === "number") differ.push(`release ${name}: the live site answers ${got}`);
  else if (!got.equals(readFileSync(join(release, name)))) differ.push(`release ${name}: differs from the live site`);
}

const commit = JSON.parse(readFileSync(join(release, "integrity.json"), "utf8")).commit;
console.log(`dist: ${distFiles.length} files and ${pages.length + 1} pages, headers too; release: ${releaseFiles.length} files; against ${base}; ${differ.length} differ`);
if (differ.length) {
  for (const line of differ) console.error(`  ${line}`);
  console.error("Not a release to vendor from. Find the cause before anything is vendored (docs/VENDOR-ROLLOUT.md).");
  process.exit(1);
}
writeFileSync(
  join(release, "LIVE-CHECK.txt"),
  `Compared with ${base} on ${new Date().toISOString()}: ${distFiles.length} dist files and ${releaseFiles.length} release files, 0 differ.\nCommit ${commit}.\n`
);
console.log(`Wrote ${relative(root, join(release, "LIVE-CHECK.txt"))}.`);
