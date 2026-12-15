#!/usr/bin/env bash
# Private display, D-Bus and home. Never replace the desktop's screen reader.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${CHROMIUM:?set CHROMIUM to the Chromium executable}"
for bin in Xvfb xvfb-run metacity orca dbus-run-session; do
  command -v "$bin" >/dev/null || { echo "missing $bin" >&2; exit 1; }
done
home=$(mktemp -d)
trap 'rm -rf -- "$home"' EXIT
env -i PATH="$PATH" HOME="$home" XDG_RUNTIME_DIR="$home" LANG=C.UTF-8 \
  CHROMIUM="$CHROMIUM" TEST_APP_ROOT="${TEST_APP_ROOT:-$PWD}" \
  GIO_USE_VFS=local GVFS_DISABLE_FUSE=1 GSETTINGS_BACKEND=memory PULSE_SERVER=unix:"$home"/no-audio \
  xvfb-run -a -s '-screen 0 1440x900x24 -nolisten tcp' dbus-run-session -- bash -eu -c '
  metacity --compositor=off >"$HOME/wm.log" 2>&1 &
  wm=$!
  orca --disable=speech,braille --debug-file="$HOME/orca.log" >"$HOME/stderr" 2>&1 &
  reader=$!
  cleanup(){
    kill "$reader" "$wm" 2>/dev/null || :
    wait "$reader" "$wm" 2>/dev/null || :
  }
  trap cleanup EXIT
  if ! node tests/orca.mjs; then
    tail -n 5 "$HOME/wm.log" "$HOME/stderr"
    exit 1
  fi
  # Orca buffers debug output; verify the complete utterance stream after exit.
  cleanup
  trap - EXIT
  node tests/orca.mjs --check'
