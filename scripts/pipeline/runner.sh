#!/usr/bin/env bash
# Only for disposable GitHub-hosted Ubuntu VMs. Keep host-wide restrictions intact.
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted ]]
sudo apt-get update
sudo apt-get install -y bubblewrap
probe() { /usr/bin/bwrap --unshare-all --ro-bind /usr /usr --ro-bind /lib /lib --ro-bind-try /lib64 /lib64 /usr/bin/true; }
if ! probe; then
  [[ $(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns) == 1 ]]
  # Permit namespace creation only for the distro sandbox helper.
  sudo apparmor_parser -r <<'PROFILE'
abi <abi/4.0>,
profile webui-ci-bwrap /usr/bin/bwrap flags=(unconfined) {
  userns,
}
PROFILE
  probe
fi
