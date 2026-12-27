#!/usr/bin/env bash
# Starts Draftsman from real MCP apps and asks each whether it connected.
# Uses only each app's own "mcp list" command, so no model runs, no key or
# account is needed, and nothing is charged.
#
#   npm run build && bash scripts/check-clients.sh
#
# Each app runs with a throwaway home folder and project folder, so your own
# settings are never read or changed. An app that isn't installed is skipped,
# unless REQUIRE_CLIENTS names it (space-separated: claude gemini codex), as CI
# does for claude.
#
# Checked by hand so far: Claude Code 2.1.354 (2026-12-21) and Gemini CLI
# 0.74.1 (2026-12-27). The Codex step follows its docs but hasn't been run
# yet; if an app reports something unexpected, its full output is printed for
# a look.

set -u

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
server="$repo/dist/server.js"
if [[ ! -f "$server" ]]; then
  echo "No $server: run npm run build first." >&2
  exit 2
fi

required=" ${REQUIRE_CLIENTS:-} "
failed=0
results=()

# A fresh home and project folder for one app. Echoes the project folder.
sandbox() {
  local dir
  dir="$(mktemp -d "${TMPDIR:-/tmp}/draftsman-$1-XXXXXX")"
  mkdir -p "$dir/home" "$dir/project"
  echo "$dir"
}

report() { # app, verdict (connected | configured | failed | missing), detail
  results+=("$(printf '%-12s %-11s %s' "$1" "$2" "$3")")
  if [[ "$2" == failed ]]; then failed=1; fi
  if [[ "$2" == missing && "$required" == *" $1 "* ]]; then failed=1; fi
}

# Claude Code: `claude mcp list` connects to each server and prints
# "<name>: <command> - ✔ Connected" (docs: code.claude.com/docs/en/mcp).
check_claude() {
  if ! command -v claude >/dev/null; then report claude missing "not installed"; return; fi
  local box out
  box="$(sandbox claude)"
  out="$(cd "$box/project" && HOME="$box/home" claude mcp add draftsman -- node "$server" 2>&1 \
    && cd "$box/project" && HOME="$box/home" timeout 120 claude mcp list 2>&1)"
  if grep -Eq '^draftsman: .*Connected' <<<"$out"; then
    report claude connected "$(claude --version 2>/dev/null | head -1)"
  else
    report claude failed "see output below"
    printf '\n--- claude ---\n%s\n' "$out"
  fi
  rm -rf "$box"
}

# Gemini CLI: a project's .gemini/settings.json; `gemini mcp list` shows a
# stdio server as Connected only in a trusted folder (docs:
# geminicli.com/docs/tools/mcp-server/). `gemini trust` wants a sign-in, so
# the folder is trusted for this one run with GEMINI_CLI_TRUST_WORKSPACE,
# which Gemini CLI reads; nothing is written to a trust list.
check_gemini() {
  if ! command -v gemini >/dev/null; then report gemini missing "not installed"; return; fi
  local box out
  box="$(sandbox gemini)"
  mkdir -p "$box/project/.gemini"
  printf '{ "mcpServers": { "draftsman": { "command": "node", "args": ["%s"] } } }\n' "$server" >"$box/project/.gemini/settings.json"
  out="$(cd "$box/project" && HOME="$box/home" GEMINI_CLI_TRUST_WORKSPACE=true \
    timeout 120 gemini mcp list </dev/null 2>&1)"
  if grep -Eiq 'draftsman.*connected' <<<"$out" && ! grep -Eiq 'draftsman.*disconnected' <<<"$out"; then
    report gemini connected "$(gemini --version 2>/dev/null | head -1)"
  else
    report gemini failed "see output below"
    printf '\n--- gemini ---\n%s\n' "$out"
  fi
  rm -rf "$box"
}

# Codex CLI: `codex mcp add` writes ~/.codex/config.toml (CODEX_HOME here).
# Its docs say `codex mcp list` shows configured servers; they don't say it
# connects, so this only shows Codex took the entry.
check_codex() {
  if ! command -v codex >/dev/null; then report codex missing "not installed"; return; fi
  local box out
  box="$(sandbox codex)"
  out="$(cd "$box/project" && HOME="$box/home" CODEX_HOME="$box/home/.codex" codex mcp add draftsman -- node "$server" </dev/null 2>&1; \
    cd "$box/project" && HOME="$box/home" CODEX_HOME="$box/home/.codex" timeout 60 codex mcp list </dev/null 2>&1)"
  if grep -q 'draftsman' <<<"$out"; then
    report codex configured "listed; Codex doesn't test the connection here"
  else
    report codex failed "see output below"
    printf '\n--- codex ---\n%s\n' "$out"
  fi
  rm -rf "$box"
}

check_claude
check_gemini
check_codex

printf '\n%-12s %-11s %s\n' app result detail
printf '%s\n' "${results[@]}"
exit "$failed"
