# What the two recording setups share (setup-agents-demo.sh and
# setup-walkthroughs.sh): sourced, not run. Everything they write is under
# $demo; nothing in your home folder, and no app's settings, is changed.

server="${DRAFTSMAN_SERVER:-$repo/dist/server.js}"

ok() { printf '  %-34s %s\n' "$1" "$2"; }

# Moves an earlier demo folder aside, never deletes it, and makes a new one.
fresh_demo() {
  [[ -f "$server" ]] || { echo "No $server: run npm run build first." >&2; exit 2; }
  if [[ -e "$demo" ]]; then
    local old n=2
    old="$demo-old-$(date +%Y%m%d-%H%M%S)"
    while [[ -e "$old" ]]; do old="${old%.*}.$n"; n=$((n + 1)); done
    mv "$demo" "$old"
    echo "Moved the old demo folder to $old"
  fi
  mkdir -p "$demo"
  chmod 700 "$demo"
}

# server.sh starts this clone's build, with its cache and undo history in the
# demo folder. This build has no Google client of its own, so the client ID
# comes from the environment or the keychain when it starts; never printed.
write_server() {
  cat >"$demo/server.sh" <<EOF
#!/usr/bin/env bash
if [[ -z "\${DRAFTSMAN_GOOGLE_CLIENT_ID:-}" ]] && command -v secret-tool >/dev/null; then
  id="\$(secret-tool lookup service draftsman account google-client-id 2>/dev/null)"
  if [[ -n "\$id" ]]; then export DRAFTSMAN_GOOGLE_CLIENT_ID="\$id"; fi
fi
export DRAFTSMAN_CACHE_DIR="$demo/cache"
exec node "$server" "\$@"
EOF
  chmod +x "$demo/server.sh"
}

in_keychain() {
  secret-tool lookup service draftsman account "$1" >/dev/null 2>&1 || security find-generic-password -s draftsman -a "$1" >/dev/null 2>&1
}

check_common() {
  if node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 12) ? 0 : 1)'; then ok "Node 22.12 or later" "yes ($(node --version))"; else ok "Node 22.12 or later" "NO ($(node --version))"; fi
  local hello='{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"setup","version":"0"}}}'
  if (cd "$demo" && printf '%s\n' "$hello" | ./server.sh 2>/dev/null | grep -q '"serverInfo"'); then ok "Draftsman starts" "yes"; else ok "Draftsman starts" "NO: run $demo/server.sh to see why"; fi
  if [[ -n "${DRAFTSMAN_PIXABAY_KEY:-}" ]] || in_keychain pixabay; then ok "Pixabay key" "found"; else ok "Pixabay key" "not found: pictures come from Wikimedia Commons only"; fi
}
