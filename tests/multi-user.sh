#!/usr/bin/env bash
# Offline T14. No host user changes, published ports, home mounts or daemon socket.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${TEST_APP_ROOT:?Set TEST_APP_ROOT to a verified, extracted release}"
pkg=$(realpath "$TEST_APP_ROOT")
(cd "$pkg"; sha256sum --quiet --strict -c SHA256SUMS)
image=$(docker image inspect python:3.10-slim --format '{{.Id}}')
echo "offline image $image"
# Only the ephemeral supervisor switches UID and stops its own children.
# Container /usr/bin/python3 is a link to the base image interpreter.
docker run --rm --pull never --network none --pids-limit 512 --cpus 2 --memory 1536m \
  --cap-drop ALL --cap-add SETUID --cap-add SETGID --cap-add KILL \
  --security-opt no-new-privileges --tmpfs /home:rw,nosuid,nodev,mode=1777,size=512m --tmpfs /tmp:rw,nosuid,nodev,mode=1777,size=512m \
  -v "$pkg:/candidate:ro" -w /candidate \
  -v "$(realpath "$(command -v node)"):/usr/local/bin/node:ro" \
  -v "$(realpath "${CODEX_BIN:-$(command -v codex)}"):/usr/local/bin/codex:ro" \
  -v "$(command -v setfacl):/usr/local/bin/setfacl:ro" \
  -v "$PWD/tests/multi-user.py:/test.py:ro" \
  "$image" sh -ec 'ln -s /usr/local/bin/python3 /usr/bin/python3; exec python3 -I -B -u /test.py'
