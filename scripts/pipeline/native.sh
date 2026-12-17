#!/usr/bin/env bash
# Run after pnpm release on a native runner; never contact a user service.
set -euo pipefail
source deploy/checks.sh
arch=$(linux_arch)
version=$(node -p 'require("./package.json").version')
base=codex-webui-$version-linux-$arch
sha=$(git rev-parse HEAD)
(cd release && sha256sum --strict -c "$base.tar.gz.sha256")
tmp=$(mktemp -d)
trap 'rm -r -- "$tmp"' EXIT
mkdir -m 700 "$tmp/.codex"
installer=release/$base-install-codex-webui.sh
env -i PATH="$PATH" HOME="$tmp" XDG_RUNTIME_DIR="$tmp" DBUS_SESSION_BUS_ADDRESS="unix:path=$tmp/bus" \
  bash "$installer" --from-dir release --server
app=$tmp/.local/share/codex-webui/versions/$version
grep -Fx "Commit: $sha" "$app/BUILD.txt"
(cd "$app" && sha256sum --strict --quiet -c SHA256SUMS && node "$OLDPWD/tests/production-pty.mjs")
python3 .agents/skills/codex-webui-docs/scripts/check.py --package "$app"
if [[ $arch == x64 ]]; then
  browser=${CHROMIUM:-$(node -p 'require("playwright").chromium.executablePath()')}
  tests/load/candidate.sh "$app" "$browser" "$tmp/short.log" 15 || { tail -20 "$tmp/short.log"; exit 1; }
  node tests/delivery/release-gate.mjs "$sha" "$app" "$tmp/short.log" > release/gate.json
  jq -e '.ready == true' release/gate.json
fi
cp "$installer" release/install-codex-webui.sh
