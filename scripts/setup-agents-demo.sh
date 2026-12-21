#!/usr/bin/env bash
# Sets up two fresh demo folders for recording the agents demo
# (docs/agents-demo-video.md): one for Claude Code, one for Gemini CLI, each
# with the demo article as post.md and Draftsman connected to this clone's
# build. Installs nothing and never prints a key.
#
#   npm run build && bash scripts/setup-agents-demo.sh
#
# Folders go in $DEMO_DIR, ~/draftsman-demo/agents by default. An existing one
# is moved aside to agents-old-<date-time>, never deleted.

set -euo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
server="$repo/dist/server.js"
demo="${DEMO_DIR:-$HOME/draftsman-demo/agents}"

[[ -f "$server" ]] || { echo "No $server: run npm run build first." >&2; exit 2; }

if [[ -e "$demo" ]]; then
  old="$demo-old-$(date +%Y%m%d-%H%M%S)"
  mv "$demo" "$old"
  echo "Moved the old demo folder to $old"
fi
mkdir -p "$demo/claude" "$demo/gemini/.gemini"
cp "$repo/demo/article.md" "$demo/claude/post.md"
cp "$repo/demo/article.md" "$demo/gemini/post.md"

# Gemini CLI reads the project's .gemini/settings.json.
printf '{\n  "mcpServers": {\n    "draftsman": {\n      "command": "node",\n      "args": ["%s"]\n    }\n  }\n}\n' "$server" >"$demo/gemini/.gemini/settings.json"

ok() { printf '  %-34s %s\n' "$1" "$2"; }
echo
echo "Checks:"
if node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 12) ? 0 : 1)'; then ok "Node 22.12 or later" "yes ($(node --version))"; else ok "Node 22.12 or later" "NO ($(node --version))"; fi

if command -v claude >/dev/null; then
  # Local scope: only this folder sees it.
  (cd "$demo/claude" && claude mcp add draftsman -- node "$server" >/dev/null)
  if (cd "$demo/claude" && claude mcp list 2>/dev/null | grep -Eq '^draftsman: .*Connected'); then ok "Claude Code sees Draftsman" "yes"; else ok "Claude Code sees Draftsman" "NO: run claude mcp list in $demo/claude"; fi
else
  ok "Claude Code installed" "NO"
fi

if command -v gemini >/dev/null; then
  ok "Gemini CLI installed" "yes ($(gemini --version 2>/dev/null | head -1))"
else
  ok "Gemini CLI installed" "NO: npm install -g @google/gemini-cli, then run gemini once to sign in"
fi

if [[ -n "${DRAFTSMAN_PIXABAY_KEY:-}" ]] || secret-tool lookup service draftsman account pixabay >/dev/null 2>&1; then
  ok "Pixabay key" "found"
else
  ok "Pixabay key" "NOT FOUND (see the README's Keys section)"
fi

echo
echo "Ready in $demo:"
echo "  claude/  post.md, Draftsman connected for this folder only"
echo "  gemini/  post.md and .gemini/settings.json; run 'gemini trust' there once"
