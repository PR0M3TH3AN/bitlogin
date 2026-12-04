#!/usr/bin/env bash
# Refresh the pinned Semgrep community rules (2026-12-04). Run on Mondays, on a branch of its own, and opened as its
# own PR: it changes only .semgrep/community.sha256, and prints how many rules were added, removed and changed since
# the set last pinned, then scans packages/ with the new set. A refresh that brings findings is fixed or explained in
# that PR before it merges. Nothing of the rules is committed.
#
#   scripts/refresh-semgrep-rules.sh
set -euo pipefail
cd "$(dirname "$0")/.."
cache="${SEMGREP_RULES_CACHE:-$HOME/.cache/bitlogin/semgrep}"
mkdir -p "$cache"
old=$(tr -d ' \n' < .semgrep/community.sha256)
tmp=$(mktemp "$cache/fetch.XXXXXX")
curl -fsSL https://semgrep.dev/c/p/default -o "$tmp"
grep -q '^rules:' "$tmp" || { echo "Not a rules file: nothing changed." >&2; exit 1; }
new=$(sha256sum "$tmp" | cut -c1-64)
mv "$tmp" "$cache/p-default-$new.yml"
if [ "$new" = "$old" ]; then
  echo "Unchanged since it was pinned ($old)."
  exit 0
fi
if [ -f "$cache/p-default-$old.yml" ]; then
  # Each rule as one line of its own text, keyed by its id, to count what was added, removed and changed.
  rules() { python3 -I -c 'import sys, json, yaml
for r in yaml.safe_load(open(sys.argv[1]))["rules"]: print(r["id"] + "\t" + json.dumps(r, sort_keys=True))' "$1" | sort; }
  rules "$cache/p-default-$old.yml" > "$cache/old.tsv"
  rules "$cache/p-default-$new.yml" > "$cache/new.tsv"
  echo "Rules added:   $(comm -13 <(cut -f1 "$cache/old.tsv" | sort) <(cut -f1 "$cache/new.tsv" | sort) | wc -l)"
  echo "Rules removed: $(comm -23 <(cut -f1 "$cache/old.tsv" | sort) <(cut -f1 "$cache/new.tsv" | sort) | wc -l)"
  echo "Rules changed: $(comm -13 "$cache/old.tsv" "$cache/new.tsv" | cut -f1 | sort | comm -12 - <(cut -f1 "$cache/old.tsv" | sort) | wc -l)"
else
  echo "No copy of the old set here ($old), so the added, removed and changed counts can't be given."
fi
echo "$new" > .semgrep/community.sha256
echo "Pinned $new."
semgrep scan --config "$cache/p-default-$new.yml" --error --timeout 0 packages
