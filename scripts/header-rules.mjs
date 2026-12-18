// Whether a path is under a vercel.json header rule's source, for scripts/check-release-live.mjs. The same reading as
// packages/widget/src/e2e/liveHeaders.ts, held in step with it by header-rules.test.mjs. No regular expression is built
// from the file: the shapes vercel.json uses are read one by one, and any other shape stops the check.
//
//   "/.well-known/webauthn"  one file, named exactly (12-09: the related-origins list for passkeys)
//   "/x/(.*)"                everything under /x/
//   "/x/((?!a/|b/).*)"       everything under /x/ but what starts with a/ or b/
//
// The exact shape was missing here until 12-16, so the release check stopped on it while the e2e read it.

const odd = (source) => {
  throw new Error(`A header rule of a shape not read here: ${source}`);
};

export function underSource(source, path) {
  if (source === "/") return path === "/";
  if (!source.includes("(")) {
    if (!/^\/[a-z0-9./-]+$/u.test(source) || source.endsWith("/")) odd(source);
    return path === source;
  }
  const open = source.indexOf("(");
  const prefix = source.slice(0, open);
  const rest = source.slice(open);
  if (open < 1 || !prefix.startsWith("/") || !prefix.endsWith("/")) odd(source);
  if (!path.startsWith(prefix)) return false;
  if (rest === "(.*)") return true;
  if (!rest.startsWith("((?!") || !rest.endsWith(").*)")) odd(source);
  const except = rest.slice("((?!".length, -").*)".length).split("|");
  if (except.some((name) => !/^[a-z0-9-]+\/$/u.test(name))) odd(source);
  return !except.some((name) => path.slice(prefix.length).startsWith(name));
}

// Sent on every response, by file type, whatever vercel.json says: a rule names it only to set it for one path
// (/.well-known/webauthn, which has no extension). Where a rule names it, it is still compared; elsewhere it is not
// counted as sent against vercel.json. (12-16: once the webauthn rule named Content-Type, every other path was counted.)
export const ALWAYS_SENT = new Set(["content-type"]);

/**
 * The headers the site sends for a path that vercel.json names for other paths but not this one: Cross-Origin-Opener-
 * Policy on a page exempted from it. `wanted` is this path's headers from vercel.json, `got` the live response's.
 */
export function sentUnnamed(rules, wanted, got) {
  const named = new Set(rules.flatMap((rule) => rule.headers.map((h) => h.key.toLowerCase())));
  return [...named].filter((key) => !ALWAYS_SENT.has(key) && !wanted.has(key) && got?.has(key));
}
