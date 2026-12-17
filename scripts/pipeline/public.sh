#!/usr/bin/env bash
set -euo pipefail
v=$(node -p 'require("./package.json").version')
[[ ${RELEASE_TAG:-$GITHUB_REF_NAME} == "v$v" ]]
commit=${RELEASE_COMMIT:-$GITHUB_SHA}
tmp=$(mktemp -d)
trap 'rm -r -- "$tmp"' EXIT
mkdir -m700 "$tmp/home" "$tmp/home/.codex"
root=$PWD
cd "$tmp"
fetch() { curl -q -fsSL --retry 2 --retry-all-errors --connect-timeout 15 --max-time 300 --retry-max-time 360 "$1" -o "$2"; }
for asset in codex-webui-"$v"-linux-{x64,arm64}.tar.gz{,.sha256} install-codex-webui.sh compose.yaml; do
  fetch "https://github.com/$GITHUB_REPOSITORY/releases/download/v$v/$asset" "$asset"
done
cmp compose.yaml "$root/compose.release.yaml"
sha256sum --strict -c ./*.sha256
for name in install-codex-webui.sh compose.yaml; do
  fetch "https://github.com/$GITHUB_REPOSITORY/releases/latest/download/$name" latest
  cmp "$name" latest
done
env -i PATH="$PATH" HOME="$tmp/home" XDG_RUNTIME_DIR="$tmp/home" DBUS_SESSION_BUS_ADDRESS="unix:path=$tmp/bus" \
  bash install-codex-webui.sh --server --from-dir .
(cd "home/.local/share/codex-webui/versions/$v" && grep -Fx "Commit: $commit" BUILD.txt && node "$root/tests/production-pty.mjs")
image=$(docker compose config --images)
[[ $image == "ghcr.io/${GITHUB_REPOSITORY,,}:$v" ]]
repo=${GITHUB_REPOSITORY,,}
fetch "https://ghcr.io/token?service=ghcr.io&scope=repository:$repo:pull" auth.json
printf 'Authorization: Bearer %s\n' "$(jq -er .token auth.json)" |
  curl -q -fsS --max-time 60 -H @- \
    -H 'Accept: application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json' \
    "https://ghcr.io/v2/$repo/manifests/$v" |
  jq -e '[.manifests[].platform | select(.os == "linux").architecture] | sort == ["amd64","arm64"]'
echo "Verified v$v ($commit): 6 public assets, isolated installation, amd64 + arm64" >> "$GITHUB_STEP_SUMMARY"
