#!/usr/bin/env bash
# Sets up two fresh demo folders for recording the agents demo
# (docs/agents-demo-video.md): one for Claude Code, one for Gemini CLI, each
# with the demo article as post.md, and a script that starts the app there with
# this clone's build of Draftsman, and with your account name hidden. Installs
# nothing, changes no app's settings and never prints a key.
#
#   npm run build && bash scripts/setup-agents-demo.sh
#
# Everything goes in $DEMO_DIR, /var/tmp/draftsman-demo/agents by default:
# outside your home folder, so that no path on screen has your name in it. An
# existing one is moved aside to agents-old-<date-time>, never deleted.

set -euo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
demo="${DEMO_DIR:-/var/tmp/draftsman-demo/agents}"
# shellcheck source=scripts/demo-common.sh
source "$repo/scripts/demo-common.sh"

fresh_demo
write_server
mkdir -p "$demo/claude" "$demo/gemini/.gemini"
cp "$repo/demo/article.md" "$demo/claude/post.md"
cp "$repo/demo/article.md" "$demo/gemini/post.md"

# Claude Code: only Draftsman, none of your own settings, servers, plugins or
# CLAUDE.md, and demo mode, which hides your email (code.claude.com/docs/en/env-vars).
printf '{ "mcpServers": { "draftsman": { "command": "%s" } } }\n' "$demo/server.sh" >"$demo/claude-mcp.json"
cat >"$demo/claude.sh" <<EOF
#!/usr/bin/env bash
cd "$demo/claude" && clear
export IS_DEMO=1 CLAUDE_CODE_DISABLE_CLAUDE_MDS=1
exec claude --setting-sources project,local --strict-mcp-config --mcp-config "$demo/claude-mcp.json"
EOF

# Gemini CLI reads the folder's .gemini/settings.json once the folder is
# trusted. Trusted here for this session only, so your trust list stays as it is.
printf '{\n  "ui": { "showUserIdentity": false, "hideTips": true },\n  "mcpServers": { "draftsman": { "command": "%s" } }\n}\n' "$demo/server.sh" >"$demo/gemini/.gemini/settings.json"
cat >"$demo/gemini.sh" <<EOF
#!/usr/bin/env bash
cd "$demo/gemini" && clear
export GEMINI_CLI_TRUST_WORKSPACE=true
exec gemini
EOF
chmod +x "$demo/claude.sh" "$demo/gemini.sh"

echo
echo "Checks:"
check_common
# Each app's own "mcp list", in a throwaway home folder: no model runs and your settings aren't touched.
box="$(mktemp -d)"
trap 'rm -rf "$box"' EXIT
mkdir -p "$box/home" "$box/claude" "$box/tmp"
if command -v claude >/dev/null; then
  if (cd "$box/claude" && export HOME="$box/home" TMPDIR="$box/tmp" XDG_CACHE_HOME="$box/home/.cache" && claude mcp add draftsman -- "$demo/server.sh" >/dev/null 2>&1 && claude mcp list 2>/dev/null </dev/null) | grep -Eq '^draftsman: .*Connected'; then ok "Claude Code sees Draftsman" "yes"; else ok "Claude Code sees Draftsman" "NO: start $demo/claude.sh and type /mcp"; fi
else
  ok "Claude Code installed" "NO"
fi
if command -v gemini >/dev/null; then
  if (cd "$demo/gemini" && HOME="$box/home" TMPDIR="$box/tmp" GEMINI_CLI_TRUST_WORKSPACE=true gemini mcp list </dev/null 2>&1) | grep -Ei 'draftsman.*connected' | grep -Eiqv 'disconnected'; then ok "Gemini CLI sees Draftsman" "yes"; else ok "Gemini CLI sees Draftsman" "NO: start $demo/gemini.sh and type /mcp"; fi
else
  ok "Gemini CLI installed" "NO: npm install -g @google/gemini-cli, then run gemini once to sign in"
fi

echo
echo "Ready in $demo:"
echo "  claude.sh   starts Claude Code for clip A, in claude/"
echo "  gemini.sh   starts Gemini CLI for clip B, in gemini/"
