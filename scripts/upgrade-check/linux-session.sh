#!/usr/bin/env bash
# Runs a command on a headless Linux CI machine with a display and an unlocked GNOME keyring of its
# own. Without the keyring the app waits for someone to answer the keyring's password question.
#   scripts/upgrade-check/linux-session.sh node some-check.mjs
set -euo pipefail
export XDG_CURRENT_DESKTOP=GNOME
exec xvfb-run -a dbus-run-session -- bash -c '
  eval "$(printf ci | gnome-keyring-daemon --unlock --components=secrets)"
  exec "$@"' _ "$@"
