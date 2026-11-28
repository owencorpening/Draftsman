#!/usr/bin/env bash
# Pre-commit hook: the no-keys repo scan, run where the real keys are.
#
# CI has no keychain, so it can only look for things shaped like keys. Here
# the scan also looks for the exact keys Draftsman would use on this machine
# (environment, OS keychain, a generated built-in client) in every file git
# tracks or would track. It prints which files, never the key.
#
# Install (once per clone):
#   ln -s ../../scripts/pre-commit.sh .git/hooks/pre-commit
# If core.hooksPath is set globally, that hook runs only when the global
# pre-commit calls the repo's own .git/hooks/pre-commit.

set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

if [ ! -x node_modules/.bin/vitest ]; then
  echo "pre-commit: node_modules is missing; run npm ci so the no-keys scan can run." >&2
  exit 1
fi

out="$(mktemp)"
trap 'rm -f "$out"' EXIT
if ! node_modules/.bin/vitest run test/no-keys.test.ts -t 'the repo, test recordings included' >"$out" 2>&1; then
  echo "BLOCKED: the no-keys scan failed. Files holding a key, or something shaped like one:" >&2
  # The test reports file names only; show those lines, not the whole log.
  grep -E '^\s*[+-]\s+"' "$out" >&2 || tail -20 "$out" >&2
  exit 1
fi
