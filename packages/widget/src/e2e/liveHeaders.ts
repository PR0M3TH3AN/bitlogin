/**
 * The headers the live site sends for a path, read from vercel.json itself, for the e2e servers (2026-12-07).
 *
 * The headset page was served with Cross-Origin-Opener-Policy: same-origin from 2026-11-25 to 2026-12-07. That cut its
 * link to the world that opened it, and no phone could sign a headset in on the live site. The e2e server served no
 * headers, so every browser test passed. Serving them here makes a browser test fail where the live site would.
 *
 * Every header but the Content-Security-Policy: that one allows `wss:` relays only, and the tests' stand-in relays are
 * `ws://127.0.0.1`. Its rules are pinned by securityPolicy.test.ts instead.
 */
import { readFileSync } from "node:fs";

const vercel = JSON.parse(readFileSync(new URL("../../../../vercel.json", import.meta.url), "utf8")) as {
  headers: { source: string; headers: { key: string; value: string }[] }[];
};
/**
 * Whether a path is under a rule's source, for the two shapes vercel.json uses: "/x/(.*)", and "/x/((?!a/|b/).*)"
 * (everything under /x/ but what starts with a/ or b/). Any other shape is refused, so a new kind of rule is seen here
 * rather than matched wrongly. (No regular expression is built from the file: the pinned rules forbid one.)
 */
export function underSource(source: string, path: string): boolean {
  // One file, named exactly (the related-origins list for passkeys, /.well-known/webauthn).
  if (source === "/") return path === "/";
  if (!source.includes("(")) {
    if (!/^\/[a-z0-9./-]+$/u.test(source) || source.endsWith("/")) throw new Error(`A header rule of a shape not read here: ${source}`);
    return path === source;
  }
  const open = source.indexOf("(");
  const prefix = source.slice(0, open);
  const rest = source.slice(open);
  if (open < 1 || !prefix.startsWith("/") || !prefix.endsWith("/")) throw new Error(`A header rule of a shape not read here: ${source}`);
  if (!path.startsWith(prefix)) return false;
  if (rest === "(.*)") return true;
  if (!rest.startsWith("((?!") || !rest.endsWith(").*)")) throw new Error(`A header rule of a shape not read here: ${source}`);
  const except = rest.slice("((?!".length, -").*)".length).split("|");
  if (except.some((name) => !/^[a-z0-9-]+\/$/u.test(name))) throw new Error(`A header rule of a shape not read here: ${source}`);
  return !except.some((name) => path.slice(prefix.length).startsWith(name));
}
/**
 * The Content-Security-Policy as well, for a test that shows what each page may reach. Two things are added, for the
 * stand-ins on this machine: where the live rule allows `wss:`, relays here; and where it allows every `https:` address, servers
 * here. So what the live rule turns down is turned down here too. `upgrade-insecure-requests` is left out: nothing here is https.
 */
export function livePolicy(pathname: string): string {
  let policy = "";
  for (const rule of rules) if (underSource(rule.source, pathname)) policy = rule.headers.find((h) => h.key === "Content-Security-Policy")?.value ?? policy;
  return policy
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part !== "upgrade-insecure-requests")
    .map((part) => {
      if (!part.startsWith("connect-src ")) return part;
      const words = part.split(" ");
      return [...words, ...(words.includes("wss:") ? ["ws://127.0.0.1:*"] : []), ...(words.includes("https:") ? ["http://127.0.0.1:*"] : [])].join(" ");
    })
    .join("; ");
}
const rules = vercel.headers.map((rule) => ({ source: rule.source, headers: rule.headers }));

/** As Vercel applies them: every rule whose source matches the path, later ones winning. */
export function liveHeaders(pathname: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rule of rules) {
    if (!underSource(rule.source, pathname)) continue;
    for (const { key, value } of rule.headers) if (key !== "Content-Security-Policy") out[key.toLowerCase()] = value;
  }
  return out;
}
