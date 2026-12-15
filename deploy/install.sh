#!/usr/bin/env bash
# The release build replaces this value. Keep installer and package on the same tag.
set -euo pipefail
umask 077
version='@VERSION@'
repo=https://github.com/xqcherry/Codex-WebUI
die() { printf '%s\n' "$*" >&2; exit 1; }
usage() { printf '%s\n' 'Usage: bash install-codex-webui.sh [--from-dir DIRECTORY]'; }

case "${1:-}" in
  --help|-h) usage; exit 0 ;;
  --from-dir) [[ $# == 2 ]] || die 'Expected a directory after --from-dir.'; local_assets=$2 ;;
  '') [[ $# == 0 ]] || die 'Unexpected arguments.' ;;
  *) usage >&2; exit 2 ;;
esac

[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die 'Run the installer from GitHub Releases, not the source template.'
[[ $EUID != 0 ]] || die 'Install as the Linux user who runs Codex (no sudo).'
[[ $(uname -s) == Linux && $(uname -m) == x86_64 ]] || die 'This package supports Linux x86_64 only.'
for cmd in tar sha256sum flock; do
  command -v "$cmd" >/dev/null || die "Missing dependency: $cmd"
done
[[ -x /usr/bin/python3 ]] || die 'Missing system Python 3 (/usr/bin/python3).'
if [[ ! -v local_assets ]]; then
  command -v curl >/dev/null || die 'Missing dependency: curl'
fi

name=codex-webui-$version-linux-x64
archive=$name.tar.gz
data=${XDG_DATA_HOME:-$HOME/.local/share}
[[ $data == /* ]] || die 'XDG_DATA_HOME must be an absolute path.'
versions=$data/codex-webui/versions
install_dir=$versions/$version
mkdir -p -- "$versions"
[[ -O "$versions" && ! -L "$versions" ]] || die 'Installation directory must belong to your user and not be a symlink.'
exec {lock}<"$versions"
flock -x "$lock"

stage=$(mktemp -d -- "$versions/.install.XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT
if [[ -v local_assets ]]; then
  cp -- "$local_assets/$archive" "$local_assets/$archive.sha256" "$stage/"
else
  for asset in "$archive" "$archive.sha256"; do
    curl --proto '=https' --proto-redir '=https' -fsSL --retry 2 \
      --output "$stage/$asset" "$repo/releases/download/v$version/$asset"
  done
fi
(cd "$stage"; sha256sum -- "$archive" | cmp -s -- - "$archive.sha256") ||
  die 'Release SHA-256 mismatch. No application files or menu entry were changed.'

if [[ -e "$install_dir" || -L "$install_dir" ]]; then
  [[ -d "$install_dir" && -O "$install_dir" && ! -L "$install_dir" ]] ||
    die "Existing installation path is not a directory owned by you: $install_dir"
  # Verify against the downloaded package, not an installed checksum file alone.
  tar -xOzf "$stage/$archive" -- "$name/SHA256SUMS" > "$stage/expected"
  cmp -s -- "$stage/expected" "$install_dir/SHA256SUMS" &&
    (cd "$install_dir"; sha256sum --strict --quiet -c "$stage/expected") ||
    die "Existing installation differs; it was left unchanged: $install_dir"
else
  tar --no-same-owner --no-same-permissions -xzf "$stage/$archive" -C "$stage"
  (cd "$stage/$name"; sha256sum --strict --quiet -c SHA256SUMS)
  mv -T -- "$stage/$name" "$install_dir"
fi
printf 'Package directory: %s\n' "$install_dir"
if ! /usr/bin/python3 -I "$install_dir/deploy/desktop.py" --install-menu; then
  printf 'The verified files were kept. After fixing the error, rerun this installer or open "%s/Codex Web UI".\n' "$install_dir" >&2
  exit 1
fi
printf '%s\n' 'Open Codex Web UI from your application menu.'
