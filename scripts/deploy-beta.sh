#!/usr/bin/env bash
# Kept for the name: beta is deployed by scripts/deploy.sh, built here and sent prebuilt.
exec bash "$(dirname "$0")/deploy.sh" beta
