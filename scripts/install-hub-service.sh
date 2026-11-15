#!/usr/bin/env bash
set -euo pipefail

# Installs the x-habit hub as a macOS background service (Q-A 4.4).
# Adapted from x-editor scripts/install-hub-service.sh.
#
#   scripts/install-hub-service.sh             build the app, install and start the service
#   scripts/install-hub-service.sh --dry-run   print the plist and the steps, change nothing
#   scripts/install-hub-service.sh --uninstall stop and remove the service
#
# WHY an agent, not a daemon: a launchd agent runs as the logged-in user from
# ~/Library/LaunchAgents, needs no sudo, and reads this repository with no
# permission problem. It starts at login.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
TEMPLATE_PATH="$SCRIPT_DIR/com.x-habit.hub.plist.template"

LABEL="com.x-habit.hub"
PLIST_DEST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG_PATH="$HOME/Library/Logs/x-habit-hub.log"
HUB_PORT=17037

DOMAIN_TARGET="gui/$(id -u)"
SERVICE_TARGET="$DOMAIN_TARGET/$LABEL"

ACTION="install"
for arg in "$@"; do
  case "$arg" in
    --dry-run) ACTION="dry-run" ;;
    --uninstall) ACTION="uninstall" ;;
    *)
      echo "Unknown argument: $arg" >&2
      echo "Usage: scripts/install-hub-service.sh [--dry-run | --uninstall]" >&2
      exit 1
      ;;
  esac
done

if [ "$ACTION" = "uninstall" ]; then
  echo "Uninstall the $LABEL service."
  if launchctl print "$SERVICE_TARGET" > /dev/null 2>&1; then
    echo "Run: launchctl bootout $SERVICE_TARGET"
    launchctl bootout "$SERVICE_TARGET"
  else
    echo "The service is not loaded."
  fi
  if [ -f "$PLIST_DEST" ]; then
    rm -f "$PLIST_DEST"
    echo "Removed $PLIST_DEST"
  else
    echo "No plist at $PLIST_DEST"
  fi
  echo "The log $LOG_PATH and the hub data folder stay in place."
  exit 0
fi

# WHY absolute paths: launchd gives the service a minimal PATH.
if ! command -v node > /dev/null 2>&1; then
  echo "node is not on PATH. Install Node.js, then run this script again." >&2
  exit 1
fi
NODE_PATH="$(command -v node)"
# WHY the path through node_modules/tsx: pnpm links it to the current tsx
# version, so the plist stays right after a tsx update.
TSX_FILE="$REPO_ROOT/node_modules/tsx/dist/loader.mjs"
TSX_URL="file://$TSX_FILE"
if [ ! -f "$TSX_FILE" ]; then
  echo "tsx is missing in $REPO_ROOT/node_modules. Run: pnpm install" >&2
  exit 1
fi

PLIST_TEXT="$(sed \
  -e "s#__NODE_PATH__#$NODE_PATH#g" \
  -e "s#__TSX_URL__#$TSX_URL#g" \
  -e "s#__REPO_ROOT__#$REPO_ROOT#g" \
  -e "s#__LOG_PATH__#$LOG_PATH#g" \
  "$TEMPLATE_PATH")"

echo "Label:   $LABEL"
echo "Plist:   $PLIST_DEST"
echo "Repo:    $REPO_ROOT"
echo "Node:    $NODE_PATH"
echo "tsx:     $TSX_URL"
echo "Log:     $LOG_PATH"

if [ "$ACTION" = "dry-run" ]; then
  echo
  echo "Dry run. Nothing changes. The install does these steps:"
  echo "  1. Build the app: pnpm build (in $REPO_ROOT)"
  echo "  2. Stop the old service, if one is loaded: launchctl bootout $SERVICE_TARGET"
  echo "  3. Write the plist below to $PLIST_DEST"
  echo "  4. Load it: launchctl bootstrap $DOMAIN_TARGET $PLIST_DEST"
  echo "  5. Start it now: launchctl kickstart -p $SERVICE_TARGET"
  echo "  6. Wait until port $HUB_PORT listens"
  echo
  echo "$PLIST_TEXT"
  exit 0
fi

echo
echo "-- Build the app --"
# WHY a build here: the service serves packages/app/dist and does not build it.
(cd "$REPO_ROOT" && pnpm build)

echo
echo "-- Write the plist --"
mkdir -p "$(dirname "$PLIST_DEST")" "$(dirname "$LOG_PATH")"
if launchctl print "$SERVICE_TARGET" > /dev/null 2>&1; then
  echo "Run: launchctl bootout $SERVICE_TARGET"
  launchctl bootout "$SERVICE_TARGET"
fi
printf '%s\n' "$PLIST_TEXT" > "$PLIST_DEST"
echo "Wrote $PLIST_DEST"

echo
echo "-- Load and start the service --"
# WHY bootstrap and kickstart: `launchctl load` is a legacy command.
echo "Run: launchctl bootstrap $DOMAIN_TARGET $PLIST_DEST"
launchctl bootstrap "$DOMAIN_TARGET" "$PLIST_DEST"
echo "Run: launchctl kickstart -p $SERVICE_TARGET"
launchctl kickstart -p "$SERVICE_TARGET"

echo
echo "-- Wait for the hub --"
# WHY a loop: tsx compiles the hub at each start, so the port opens after a few seconds.
for _ in 1 2 3 4 5 6 7 8 9 10; do
  if lsof -nP -iTCP:"$HUB_PORT" -sTCP:LISTEN > /dev/null 2>&1; then
    echo "The hub listens on port $HUB_PORT."
    echo "Status:    launchctl print $SERVICE_TARGET"
    echo "Log:       tail -f $LOG_PATH"
    echo "Uninstall: scripts/install-hub-service.sh --uninstall"
    exit 0
  fi
  sleep 1
done
echo "The hub does not listen on port $HUB_PORT. Read the log: $LOG_PATH" >&2
exit 1
