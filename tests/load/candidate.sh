#!/usr/bin/env bash
# Record a candidate run exactly once. This launches only the synthetic
# protocol fixture; the installed package is read but never updated.
set -euo pipefail
umask 077
if [[ $# != 4 || ( "$4" != 15 && "$4" != 7200 ) ]]; then
  echo 'Usage: tests/load/candidate.sh INSTALLED_PACKAGE CHROMIUM NEW_LOG {15|7200}' >&2
  exit 2
fi
app=$(realpath -e -- "$1")
browser=$(realpath -e -- "$2")
log=$(realpath -m -- "$3")
seconds=$4
[[ -x "$browser" && -f "$app/BUILD.txt" && -f "$app/SHA256SUMS" ]]
node=$(command -v node)
work=$(cd "$(dirname "$0")/../.." && pwd)
cd "$work"
set -o noclobber
exec 3>"$log"
set +o noclobber

tmp=$(mktemp -d /tmp/webui-load-env.XXXXXXXX)
trap 'rm -rf -- "$tmp"' EXIT
{
  printf 'candidate: %s\n' "$app"
  cat "$app/BUILD.txt"
  printf 'machine: '; uname -smr
  printf 'node: '; "$node" --version
  printf 'browser: '; "$browser" --version
  printf 'fixture files:\n'
  sha256sum tests/load/{cli,run,server,audit-hour}.mjs
  printf 'manifest: '; sha256sum "$app/SHA256SUMS"
} >&3
if ! (cd "$app" && sha256sum --strict --quiet -c SHA256SUMS) >&3 2>&1; then
  echo 'candidate manifest failed' >&3
  exit 1
fi
printf 'verified candidate manifest; duration=%ss, projects=1000\n' "$seconds" >&3
status=0
env -i HOME="$tmp" PATH="$PATH" LANG=C.UTF-8 \
  TEST_APP_ROOT="$app" CHROMIUM="$browser" LOAD_PROJECTS=1000 \
  "$node" tests/load/run.mjs "$seconds" >&3 2>&1 || status=$?
printf 'exit=%s\n' "$status" >&3
if (( status != 0 )); then
  exit "$status"
fi
if [[ "$seconds" == 7200 ]]; then
  "$node" tests/load/audit-hour.mjs --delivery "$log"
fi
