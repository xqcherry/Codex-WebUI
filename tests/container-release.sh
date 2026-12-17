#!/usr/bin/env bash
set -euo pipefail
: "${CODEX_WEBUI_IMAGE:?provide the local test image}"
export CODEX_WEBUI_IMAGE
tmp=$(mktemp -d)
export COMPOSE_PROJECT_NAME=webui-test-$(cat /proc/sys/kernel/random/uuid)
export CODEX_WEBUI_PORT=$(python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1])')
cp compose.release.yaml "$tmp/compose.yaml"
cd "$tmp"
trap 'docker compose down -v; unlink compose.yaml; cd /; rmdir "$tmp"' EXIT
[[ $(docker compose config --images) == "$CODEX_WEBUI_IMAGE" ]]
docker compose up --pull never --no-build -d --wait --wait-timeout 90
service() { docker compose exec -T codex-webui "$@"; }
service codex --version
service node apps/bff/open.mts --link | grep -q "^http://127.0.0.1:$CODEX_WEBUI_PORT/?token="
service sh -c 'test "$(id -u)" = 1000 && touch ~/workspace/probe ~/.codex/probe'
docker compose up --force-recreate --pull never --no-build -d --wait --wait-timeout 90
service sh -c 'test -f ~/workspace/probe && test -f ~/.codex/probe'
