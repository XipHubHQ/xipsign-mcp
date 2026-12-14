#!/bin/sh
# The repository's gate, which its test workflow runs before the specs, on each pull request and each
# push to main: formatted and typechecked, and the publish script read by bash, which runs none of it.
set -eu
cd "$(dirname "$0")/.."

pnpm format:check
pnpm typecheck
bash -n scripts/publish.sh
echo "Gates: GREEN"
