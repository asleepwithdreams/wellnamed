#!/bin/sh
# Install (or update) the weekly name-watch launchd job.
# Usage: sh scripts/install-watch.sh      — installs, Mondays 9:17am
#        sh scripts/uninstall-watch.sh    — removes it
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_DIR="$(cd "$DIR/.." && pwd)"
NODE_BIN="$(command -v node)"
LABEL="com.wellnamed.watch"
TEMPLATE="$DIR/$LABEL.plist.template"
DEST="$HOME/Library/LaunchAgents/$LABEL.plist"

if [ -z "$NODE_BIN" ]; then
  echo "Error: node not found on PATH" >&2
  exit 1
fi

mkdir -p "$HOME/Library/LaunchAgents" "$REPO_DIR/reports"
sed \
  -e "s|__NODE_BIN__|$NODE_BIN|g" \
  -e "s|__REPO_DIR__|$REPO_DIR|g" \
  "$TEMPLATE" > "$DEST"

launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$DEST"
echo "Installed: name watch runs Mondays 9:17am (missed runs fire on wake)."
echo "Logs: $REPO_DIR/reports/watch.log · Remove with: sh scripts/uninstall-watch.sh"
