#!/bin/sh
# Remove the weekly name-watch launchd job.
set -e
LABEL="com.wellnamed.watch"
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
rm -f "$HOME/Library/LaunchAgents/$LABEL.plist"
echo "Removed the name watch job."
