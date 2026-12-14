#!/bin/sh
# The repository's gate, which its test workflow runs before the specs, on each pull request and each
# push to main: formatted and typechecked.
set -eu
cd "$(dirname "$0")/.."

pnpm format:check
pnpm typecheck
echo "Gates: GREEN"
