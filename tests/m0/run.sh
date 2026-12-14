#!/bin/sh
# No credentials, synthetic model server, or inherited CODEX_HOME.
set -eu
cd "$(dirname "$0")/../.."
for suite in schema native origins legacy locks; do
  echo "=== $suite ==="
  python3 -B -u "tests/m0/$suite.py"
done
echo 'Offline probes passed. This is not the M0 release gate.'
