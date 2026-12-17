#!/usr/bin/env bash
# The release build replaces this value. Keep installer and package on the same tag.
set -euo pipefail
umask 077
version='@VERSION@'
repo=https://github.com/xqcherry/Codex-WebUI
die() { printf '%s\n' "$*" >&2; exit 1; }
usage() { echo 'Usage: bash install-codex-webui.sh [--desktop|--server] [--from-dir DIRECTORY] [--check]'; }
# EMBED_CHECKS
if ! declare -F preflight >/dev/null; then source "$(dirname "$0")/checks.sh"; fi
mode=
check_only=no
while (( $# )); do
  case $1 in
    --help|-h) usage; exit 0 ;;
    --desktop|--server) [[ -z $mode ]] || die 'Choose one mode'; mode=${1#--} ;;
    --from-dir) (( $# >= 2 )) || die 'Expected directory'; local_assets=$2; shift ;;
    --check) check_only=yes ;;
    *) usage >&2; exit 2 ;;
  esac
  shift
done
mode=${mode:-$(detect_mode)}
echo "Mode: $mode"
service_state
ready=yes
if ! preflight "$mode"; then
  ready=no
  if [[ -r /etc/os-release ]]; then
    case $(. /etc/os-release; echo "$ID") in
      ubuntu|debian|linuxmint) echo 'apt: python3 util-linux git bubblewrap; desktop: python3-gi gir1.2-gtk-3.0' ;;
      fedora) echo 'dnf: python3 util-linux git bubblewrap; desktop: python3-gobject gtk3' ;;
      arch) echo 'pacman: python util-linux git bubblewrap; desktop: python-gobject gtk3' ;;
    esac
  fi
fi
[[ $EUID != 0 ]] || die 'Install as the Linux user who runs Codex (no sudo).'
[[ $(uname -s) == Linux && $(uname -m) == x86_64 ]] || die 'This package supports Linux x86_64 only.'
for cmd in tar sha256sum flock cmp; do
  command -v "$cmd" >/dev/null || die "Missing dependency: $cmd"
done
[[ -x /usr/bin/python3 ]] || die 'Missing system Python 3 (/usr/bin/python3).'
if [[ ! -v local_assets ]]; then
  command -v curl >/dev/null || die 'Missing dependency: curl'
fi

if [[ $check_only == yes ]]; then [[ $ready == yes ]]; exit; fi
[[ $version =~ ^[0-9]+[.][0-9]+[.][0-9]+$ ]] || die 'Use the installer from GitHub Releases'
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
entry=$HOME/.local/bin/codex-webui
target=$install_dir/deploy/codex-webui
[[ -x $target ]] || die 'Missing management command'
if [[ -e $entry || -L $entry ]]; then
  [[ -L $entry && $(readlink "$entry") == "$target" ]] || die "Existing entry preserved: $entry. Use codex-webui update for upgrades."
fi
if [[ $state != absent ]]; then
  grep -Fxq "WorkingDirectory=$install_dir" "$file" || die 'Existing service preserved; use update instead'
fi
mkdir -p -- "$(dirname "$entry")"
created=no
if [[ ! -L $entry ]]; then
  ln -sT -- "$target" "$entry"
  created=yes
fi
undo_entry() {
  if [[ $created == yes && $(readlink "$entry") == "$target" ]]; then unlink "$entry"; fi
}
trap 'undo_entry; exit 1' ERR
if [[ $mode == desktop ]]; then
  /usr/bin/python3 -I "$install_dir/deploy/desktop.py" --install-menu
  echo 'Open Codex Web UI from your application menu.'
elif [[ $state == absent && $ready == yes ]] && user_bus; then
  node "$install_dir/deploy/service.mjs" install
  if ! systemctl --user start "$unit"; then
    node "$install_dir/deploy/service.mjs" uninstall || echo 'Check user service' >&2
    undo_entry
    die 'Service start failed'
  fi
  echo "Service started. Run: $entry open"
elif [[ $state != absent ]]; then
  echo "Service unchanged: $state. Run: $entry status"
else
  echo "Service not started. Check: $entry doctor; then: $entry start --foreground"
fi
trap - ERR
printf 'Command: %s\n' "$entry"
