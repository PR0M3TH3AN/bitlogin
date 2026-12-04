#!/usr/bin/env sh
# The release build, in bitlogin-main after a merge to main (docs/VENDOR-ROLLOUT.md), once the deployment is live:
#
#   npm run release
#
# 1. `npm ci`: node_modules is installed afresh from the lockfile, every package checked against its integrity hash.
#    Never a look at what is already there: on 2026-12-04 a file in an install made weeks before had one flipped bit,
#    and every release built on it carried that byte (scripts/check-release-live.mjs says more).
# 2. The demo and the release artifacts, built from that install.
# 3. Every file compared with the live site; a difference fails the release, and nothing is to be vendored from it.
# A heavy run: it takes the machine's lock (scripts/heavy.sh) unless it is held already.
set -eu
cd "$(dirname "$0")/.."
if [ -z "${BITBLOCKS_HEAVY_HELD:-}" ]; then exec sh scripts/heavy.sh sh "$0" "$@"; fi
npm ci --no-audit --no-fund
npm run build:demo
npm run release:artifacts
node scripts/check-release-live.mjs
