#!/usr/bin/env bash
# Sets up fresh demo folders for recording the three walkthroughs
# (docs/recording.md): VS Code, Word and Google Docs. VS Code gets settings,
# extensions and a sign-in of its own, and Draftsman comes from this clone's
# build, as a plugin folder to install. Installs nothing, changes no app's
# settings and never prints a key.
#
#   npm run build && bash scripts/setup-walkthroughs.sh
#
# Everything goes in $DEMO_DIR, /var/tmp/draftsman-demo/walkthroughs by
# default: outside your home folder, so that no path on screen has your name in
# it. An existing one is moved aside to walkthroughs-old-<date-time>, never
# deleted.

set -euo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
demo="${DEMO_DIR:-/var/tmp/draftsman-demo/walkthroughs}"
# shellcheck source=scripts/demo-common.sh
source "$repo/scripts/demo-common.sh"

fresh_demo
write_server
mkdir -p "$demo/vscode" "$demo/word" "$demo/google-docs" "$demo/upload" "$demo/plugin/.claude-plugin" "$demo/vscode-data/User" "$demo/vscode-extensions"
cp "$repo/demo/article.md" "$demo/vscode/article.md"
cp "$repo/demo/article.docx" "$demo/word/article.docx"
cp "$repo/demo/article.docx" "$demo/upload/article.docx"

# A clean commit to start from, by nobody in particular and past any hooks of yours.
for dir in vscode word; do
  git -C "$demo/$dir" -c init.defaultBranch=main init -q
  git -C "$demo/$dir" add -A
  git -C "$demo/$dir" -c user.name=Demo -c user.email=demo@example.com -c commit.gpgsign=false -c core.hooksPath=/dev/null commit -q -m "Draft"
done

# The plugin as people install it, but starting this clone's build.
cp "$repo/.claude-plugin/plugin.json" "$demo/plugin/.claude-plugin/plugin.json"
cp -R "$repo/skills" "$demo/plugin/skills"
printf '{ "mcpServers": { "draftsman": { "command": "%s" } } }\n' "$demo/server.sh" >"$demo/plugin/.mcp.json"

cat >"$demo/vscode-data/User/settings.json" <<'EOF'
{
  "window.zoomLevel": 2,
  "editor.fontSize": 18,
  "editor.wordWrap": "on",
  "editor.minimap.enabled": false,
  "breadcrumbs.enabled": false,
  "markdown.preview.fontSize": 18,
  "workbench.startupEditor": "none",
  "workbench.tips.enabled": false,
  "window.restoreWindows": "none",
  "git.openRepositoryInParentFolders": "never",
  "update.mode": "none",
  "telemetry.telemetryLevel": "off"
}
EOF
cat >"$demo/open-vscode.sh" <<EOF
#!/usr/bin/env bash
# open-vscode.sh vscode | word | google-docs
case "\${1:-}" in vscode | word | google-docs) ;; *) echo "usage: open-vscode.sh vscode | word | google-docs" >&2; exit 2 ;; esac
exec code --user-data-dir "$demo/vscode-data" --extensions-dir "$demo/vscode-extensions" --new-window "$demo/\$1"
EOF
chmod +x "$demo/open-vscode.sh"

echo
echo "Checks:"
check_common
if command -v code >/dev/null; then ok "VS Code installed" "yes"; else ok "VS Code installed" "NO"; fi
browser=''
for b in google-chrome google-chrome-stable microsoft-edge chromium chromium-browser; do if command -v "$b" >/dev/null; then browser="$b"; break; fi; done
for b in "/Applications/Google Chrome.app" "/Applications/Microsoft Edge.app"; do if [[ -z "$browser" && -d "$b" ]]; then browser="$b"; fi; done
if [[ -n "$browser" ]]; then ok "Chrome or Edge" "yes ($(basename "$browser"))"; else ok "Chrome or Edge" "NOT FOUND"; fi
if in_keychain google; then ok "Google sign-in" "stored"; else ok "Google sign-in" "NOT STORED: the page says how"; fi
if [[ -n "${DRAFTSMAN_GOOGLE_CLIENT_ID:-}" ]] || in_keychain google-client-id; then ok "Google client ID for this build" "found"; else ok "Google client ID for this build" "NOT FOUND: see \"Google Sheets for tables\" in the README"; fi
if [[ -d "/Applications/Microsoft Word.app" ]]; then ok "Microsoft Word" "yes"; else ok "Microsoft Word" "NOT HERE: record the Word walkthrough on a computer that has it"; fi

echo
echo "Ready in $demo:"
echo "  open-vscode.sh vscode | word | google-docs   opens VS Code for that walkthrough"
echo "  plugin/                                      Draftsman, to install in that VS Code once"
echo "  upload/article.docx                          the article to put in Google Docs"
