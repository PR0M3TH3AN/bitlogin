#!/usr/bin/env bash
#
# Builds the site HERE and sends Vercel only the built files (the owner, 2026-12-15: "We should always build the
# sites ourselves. And send vercel only the publish version."). Vercel builds nothing: git pushes deploy nothing
# (vercel.json `git.deploymentEnabled: false`), and this runs `vercel build` locally, then `vercel deploy --prebuilt`.
#
#   npm run deploy:preview      a preview of the current branch, as pushed (bitlogin project, not production)
#   npm run deploy:production   main, as pushed, to bitlogin.network (the owner's word, as every main change)
#   npm run deploy:beta         beta, as pushed, to the beta site
#
# The served headers come from vercel.json, as before: `vercel build` writes them into .vercel/output/config.json,
# and only one is added here: which files a browser may keep (scripts/keep-hashed.mjs), as their names change per build.
#
# Needs the Vercel CLI, logged in. Run it from a clean checkout that matches GitHub, so what is deployed is always a
# commit anyone can look up.
set -euo pipefail
cd "$(dirname "$0")/.."

target="${1:-}"
refuse() { printf 'REFUSING TO DEPLOY %s: %s\n' "${target:-?}" "$1" >&2; exit 1; }

case "$target" in
  preview) project_file=scripts/vercel-project.json; prod=(); channel="" ;;
  production) project_file=scripts/vercel-project.json; prod=(--prod); channel="" ;;
  beta) project_file=scripts/beta-project.json; prod=(--prod); channel=beta ;;
  *) refuse "say preview, production or beta." ;;
esac

branch="$(git rev-parse --abbrev-ref HEAD)"
case "$target" in
  production) [ "$branch" = "main" ] || refuse "on branch '$branch', not main." ;;
  beta) [ "$branch" = "beta" ] || refuse "on branch '$branch', not beta." ;;
  preview) [ "$branch" != "HEAD" ] || refuse "not on a branch." ;;
esac
[ -z "$(git status --porcelain)" ] || refuse "the working tree has uncommitted changes."
git fetch --quiet origin "$branch"
[ "$(git rev-parse HEAD)" = "$(git rev-parse "origin/$branch")" ] || refuse "local $branch differs from origin/$branch. Push or pull first."

commit="$(git rev-parse --short HEAD)"
export VERCEL_ORG_ID="$(node -p "require('./$project_file').orgId")"
export VERCEL_PROJECT_ID="$(node -p "require('./$project_file').projectId")"
env_name=preview; [ "${#prod[@]}" -gt 0 ] && env_name=production

echo "→ installing exactly the lockfile's packages"
npm ci --ignore-scripts >/dev/null

echo "→ building $commit here (vercel build, $env_name)"
rm -rf .vercel/output
vercel pull --yes --environment="$env_name" >/dev/null
BITLOGIN_CHANNEL="$channel" vercel build --yes "${prod[@]}" >/dev/null
[ -z "$(git status --porcelain)" ] || refuse "the build changed tracked files (see git status)."
built=.vercel/output/static/vendor/bitlogin/bitlogin.js
[ -f "$built" ] || refuse "the build made no $built."
want="$(sha256sum "$built" | cut -d' ' -f1)"
grep -q '"Content-Security-Policy"' .vercel/output/config.json || refuse "the built config carries no Content-Security-Policy."
hashed="$(node scripts/keep-hashed.mjs .vercel/output)" || refuse "the files a browser may keep could not be listed."

echo "→ sending Vercel the built files only (--prebuilt)"
log="$(mktemp)"
if ! vercel deploy --prebuilt --yes "${prod[@]}" >"$log" 2>&1; then
  tail -n 15 "$log" >&2
  refuse "Vercel did not take the deployment (see above)."
fi
url="$(grep -oE 'https://[a-z0-9.-]+\.vercel\.app' "$log" | tail -1)"
[ "$target" = production ] && url=https://bitlogin.network
[ "$target" = beta ] && url="$(node -p "require('./$project_file').url.replace(/\/$/, '')")"
[ -n "$url" ] || refuse "Vercel gave no address (see $log)."

# A preview may sit behind Vercel's deployment protection: it is checked through `vercel curl`, which carries the
# CLI's own access, and never by turning the protection off.
fetch() { if [ "$target" = preview ]; then vercel curl "$1" --deployment "$url" -- -fsS "${@:2}" 2>/dev/null; else curl -fsS -m 20 "${@:2}" "$url$1"; fi; }

echo "→ checking $url"
got=""
for _ in 1 2 3 4 5 6 7 8 9 10; do
  got="$(fetch /vendor/bitlogin/bitlogin.js -L | sha256sum | cut -d' ' -f1 || true)"
  [ "$got" = "$want" ] && break
  sleep 6
done
[ "$got" = "$want" ] || refuse "deployed, but $url serves a different widget than $commit builds (got ${got:0:12}, want ${want:0:12})."
if [ "$target" = beta ]; then
  for page in / /account.html /connect/; do
    body="$(fetch "$page" -L)"
    case "$body" in *'data-channel="beta"'*) ;; *) refuse "deployed, but $url$page is not marked as beta." ;; esac
  done
fi
signer_headers="$(fetch /signer/ -I | tr 'A-Z' 'a-z')"
case "$signer_headers" in *content-security-policy:*frame-ancestors*) ;; *) refuse "deployed, but $url/signer/ lacks its frame-ancestors policy." ;; esac
connect_headers="$(fetch /connect/ -I | tr 'A-Z' 'a-z')"
case "$connect_headers" in *"x-frame-options: deny"*) ;; *) refuse "deployed, but $url/connect/ can be framed." ;; esac
# Kept for good: a file with a hash in its name. Never a page, a file with a fixed name, or "not found".
cache_of() { { fetch "$1" -I || true; } | tr 'A-Z' 'a-z' | grep '^cache-control:' || true; }
case "$(cache_of "$hashed")" in *immutable*) ;; *) refuse "deployed, but a browser doesn't keep $url$hashed." ;; esac
for path in / /connect/ /signer/ /build.json /sw.js /vendor/bitlogin/bitlogin.js /vendor/bitlogin/cryptoWorker.js; do
  case "$(cache_of "$path")" in *max-age=0*must-revalidate*) ;; *) refuse "deployed, but $url$path may be kept by a browser." ;; esac
done
# With the status, so that a look that failed isn't taken for a good answer.
gone=/vendor/bitlogin/bitlogin-shared-00000000.js
if [ "$target" = preview ]; then missing="$(vercel curl "$gone" --deployment "$url" -- -sS -I 2>/dev/null | tr 'A-Z' 'a-z' || true)"; else missing="$(curl -sS -m 20 -I "$url$gone" | tr 'A-Z' 'a-z' || true)"; fi
case "$missing" in *immutable*) refuse "deployed, but a browser may keep \"not found\" for good." ;; http*" 404"*) ;; *) refuse "deployed, but the answer for a missing file could not be read." ;; esac

echo "DEPLOYED: $url is running $commit, built here"
