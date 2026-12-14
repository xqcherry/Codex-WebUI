#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
version=codex-webui-1.0.0-linux-x64
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
dest="$stage/$version"
mkdir -p "$dest"/{apps/web,apps/bff,packages/protocol/src,deploy,docs} release
cp package.json pnpm-lock.yaml pnpm-workspace.yaml README.md "$dest/"
cp apps/bff/*.mts "$dest/apps/bff/"
cp -r apps/web/dist "$dest/apps/web/"
cp packages/protocol/src/*.mts "$dest/packages/protocol/src/"
cp -r packages/protocol/generated "$dest/packages/protocol/"
cp deploy/{service.mjs,codex-webui.service.in} "$dest/deploy/"
cp docs/*.md "$dest/docs/"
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
printf 'Version: 1.0.0\nCommit: %s\nNode: %s\npnpm: %s\nCodex CLI: 0.177.4\n' "$(git rev-parse HEAD)" "$(node -v)" "$(pnpm -v)" > "$dest/BUILD.txt"
(
 cd "$dest"
 pnpm install --prod --offline --ignore-scripts --frozen-lockfile
 rm -f node_modules/.modules.yaml node_modules/.pnpm-workspace-state*.json
 find . -type f ! -path ./SHA256SUMS -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS
)
tar -C "$stage" --owner=0 --group=0 -czf "release/$version.tar.gz" "$version"
(cd release; sha256sum "$version.tar.gz" > "$version.tar.gz.sha256")
