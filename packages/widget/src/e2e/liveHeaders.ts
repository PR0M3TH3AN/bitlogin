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
const rules = vercel.headers.map((rule) => ({ match: new RegExp(`^${rule.source}$`, "u"), headers: rule.headers }));

/** As Vercel applies them: every rule whose source matches the path, later ones winning. */
export function liveHeaders(pathname: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rule of rules) {
    if (!rule.match.test(pathname)) continue;
    for (const { key, value } of rule.headers) if (key !== "Content-Security-Policy") out[key.toLowerCase()] = value;
  }
  return out;
}
