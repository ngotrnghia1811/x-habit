#!/bin/bash
set -euo pipefail
# WHY: a check must never use the live data paths of another tool.
# It runs the command with a fresh temp folder and no X_HABIT_ variables.
base="${TMPDIR:-/private/var/folders/sz/2hvwvpb16c77mfzqnvkb5gbc0000gn/T/opencode}"
space="$(mktemp -d "${base%/}/x-habit-cleanenv.XXXXXX")"
trap 'rm -rf "$space"' EXIT
while IFS= read -r name; do
  case "$name" in
    X_HABIT_*) unset "$name" ;;
  esac
done < <(compgen -e)
export X_HABIT_TMP_DIR="$space"
"$@"
