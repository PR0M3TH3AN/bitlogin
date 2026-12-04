#!/usr/bin/env bash
# The community rules the blocking scan uses, pinned by hash (2026-12-04, the orchestrator). Prints the path of a
# file holding exactly the set whose sha256 is in .semgrep/community.sha256: the registry's p/default, which is what
# --config auto resolves to. Nothing of the rules is kept in the repository, only their hash, so the scan changes only
# by a commit that is read.
#
#   semgrep scan --config "$(scripts/semgrep-rules.sh)" --error --timeout 0 packages
#
# A copy already checked is used first (the cache: $SEMGREP_RULES_CACHE, else ~/.cache/bitlogin/semgrep; in CI the
# Actions cache keyed by the hash fills it). So on a day the registry's set has moved on, a scan still runs against the
# pinned set wherever a copy of it survives. Otherwise it fetches. If what it fetches has another hash, it stops with
# a line saying the set has changed and the refresh is due (scripts/refresh-semgrep-rules.sh), and exits 3.
set -euo pipefail
cd "$(dirname "$0")/.."
want=$(tr -d ' \n' < .semgrep/community.sha256)
case "$want" in *[!0-9a-f]* | "") echo "semgrep rules: .semgrep/community.sha256 is not a sha256." >&2; exit 2 ;; esac
[ ${#want} -eq 64 ] || { echo "semgrep rules: .semgrep/community.sha256 is not a sha256." >&2; exit 2; }
cache="${SEMGREP_RULES_CACHE:-$HOME/.cache/bitlogin/semgrep}"
mkdir -p "$cache"
file="$cache/p-default-$want.yml"
if [ -f "$file" ] && [ "$(sha256sum "$file" | cut -c1-64)" = "$want" ]; then
  echo "$file"
  exit 0
fi
tmp=$(mktemp "$cache/fetch.XXXXXX")
curl -fsSL https://semgrep.dev/c/p/default -o "$tmp"
got=$(sha256sum "$tmp" | cut -c1-64)
if [ "$got" != "$want" ]; then
  mv "$tmp" "$cache/p-default-$got.yml"
  echo "semgrep rules: the community set (p/default) has changed since it was pinned: pinned $want, served $got." >&2
  echo "semgrep rules: the weekly refresh PR is due (scripts/refresh-semgrep-rules.sh). No copy of the pinned set is cached here." >&2
  exit 3
fi
mv "$tmp" "$file"
echo "$file"
