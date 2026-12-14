#!/bin/sh
# No credentials, synthetic model server, or inherited CODEX_HOME.
set -eu
cd "$(dirname "$0")/../.."
# The transient unit restricts only its children, never the user's session.
if [ "${1-}" != "--already-isolated" ]; then
  exec systemd-run --user --quiet --wait --pipe --collect --working-directory="$PWD" \
    -p 'RestrictAddressFamilies=AF_UNIX AF_NETLINK' -p UMask=0077 \
    /usr/bin/env -i PATH="$PATH" LANG=C.UTF-8 /bin/sh tests/m0/run.sh --already-isolated
fi
for suite in schema native origins legacy locks storage network daemon; do
  echo "=== $suite ==="
  python3 -B -u "tests/m0/$suite.py"
done
echo 'Offline probes passed. This is not the M0 release gate.'
