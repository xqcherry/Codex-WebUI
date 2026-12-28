#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
source_root=$PWD
source_commit=$(git rev-parse --verify HEAD)
[[ -z "$(git status --porcelain)" ]] || { echo "发行包要求干净的 Git 工作树" >&2; exit 1; }
source deploy/checks.sh
arch=$(linux_arch)
[[ "$(node -p 'process.platform+"-"+process.arch')" == "linux-$arch" ]]
ui_version=$(node -p 'require("./package.json").version')
[[ "$ui_version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
python3 scripts/pipeline/notes.py
version=codex-webui-$ui_version-linux-$arch
installer=install-codex-webui.sh
for file in "release/$version.tar.gz"{,.sha256} "release/$version-$installer"; do
  if [[ -e "$file" || -L "$file" ]]; then
    echo "已有同版本产物，请选择新版本：$file" >&2
    exit 1
  fi
done
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
dest="$stage/$version"
mkdir -p "$dest"/{apps/web,apps/bff,packages/protocol/src,deploy,docs} release
cp package.json pnpm-lock.yaml pnpm-workspace.yaml README.md README.zh-CN.md CHANGELOG.md LICENSE "$dest/"
cp apps/bff/*.mts "$dest/apps/bff/"
cp -r apps/web/dist "$dest/apps/web/"
cp packages/protocol/src/*.mts "$dest/packages/protocol/src/"
cp -r packages/protocol/generated "$dest/packages/protocol/"
cp deploy/{codex-webui,checks.sh,maintenance.py,service.mjs,codex-webui.service.in,desktop.py} "$dest/deploy/"
ln -s deploy/desktop.py "$dest/Codex Web UI"
cp deploy/START.md "$dest/START.md"
# Publish only reviewed docs, not internal handoff paths or temporary unit names.
cp docs/release.svg "$dest/docs/"
cp docs/{overview,features,commands,architecture,installation,docker,privacy}{,.en}.md "$dest/docs/"
mkdir -p "$dest/docs/third-party"
cp docs/third-party/syntax-themes.md "$dest/docs/third-party/"
mkdir -p "$dest/docs/screenshots"
cp docs/screenshots/{workspace,review,commands,agents,theme,import,presets,title-mobile,import-mobile,theme-mobile}.png "$dest/docs/screenshots/"
cp docs/screenshots/{devices,git-detail,hero,panorama}.png docs/screenshots/workflow.gif "$dest/docs/screenshots/"
python3 .agents/skills/codex-webui-docs/scripts/check.py --package "$dest"
sed -e "s/@VERSION@/$ui_version/g" -e '/^# EMBED_CHECKS$/r deploy/checks.sh'  deploy/install.sh > "$stage/$installer"
chmod 0755 "$stage/$installer"
bash -n "$stage/$installer"
pnpm licenses list --json > "$stage/licenses.json"
node --input-type=module - "$stage/licenses.json" "$dest" <<'JS'
import {readFileSync,writeFileSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
const [, ,licenses,dest]=process.argv
const rows=Object.values(JSON.parse(readFileSync(licenses))).flat()
const notices=rows.map(r=>{
  const path=r.paths[0]
  const files=readdirSync(path).filter(n=>/^(license|licence|copying|notice)(\..*)?$/i.test(n))
  return [r.name+' '+r.versions.join(', ')+' · '+r.license,...files.flatMap(f=>{try{return [readFileSync(join(path,f),'utf8')]}catch{return []}})].join('\n')
})
writeFileSync(join(dest,'THIRD_PARTY_NOTICES.txt'),notices.join('\n\n'))
JS
printf 'Version: %s\nCommit: %s\nNode: %s\npnpm: %s\nCodex CLI: local (CODEX_BIN or PATH); capabilities checked at startup\n' "$ui_version" "$source_commit" "$(node -v)" "$(pnpm -v)" > "$dest/BUILD.txt"
(
 cd "$dest"
 pnpm install --prod --offline --ignore-scripts --frozen-lockfile
 # The offline install skips build scripts. Carry just the compiled Linux
 # binding from the matching locked dependency, then exercise the staged PTY.
 cmp "$source_root/node_modules/node-pty/package.json" node_modules/node-pty/package.json
 install -D -m 0755 "$source_root/node_modules/node-pty/build/Release/pty.node" node_modules/node-pty/build/Release/pty.node
 node "$source_root/tests/production-pty.mjs"
 rm -f node_modules/.modules.yaml node_modules/.pnpm-workspace-state*.json
 find . -type f ! -path ./SHA256SUMS -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS
)
tar -C "$stage" --owner=0 --group=0 -czf "$stage/$version.tar.gz" "$version"
(cd "$stage"; sha256sum "$version.tar.gz" > "$version.tar.gz.sha256")
python3 -B tests/release.py "$stage/$version.tar.gz" "$dest"
cp --no-clobber "$stage/$version.tar.gz"{,.sha256} release/
cmp "$stage/$version.tar.gz" "release/$version.tar.gz"
cmp "$stage/$version.tar.gz.sha256" "release/$version.tar.gz.sha256"
cp --no-clobber "$stage/$installer" "release/$version-$installer"
cmp "$stage/$installer" "release/$version-$installer"
