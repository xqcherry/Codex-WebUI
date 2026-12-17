# Installation and maintenance

**English** · [简体中文](installation.md) · [Home](../README.md) · [Docker deployment](docker.en.md) · [Downloads](https://github.com/xqcherry/Codex-WebUI/releases)

Use Linux x64 (x86_64) or ARM64 (aarch64), Node.js 24.12+, an authenticated Codex CLI, system Python 3 and `flock`. Online installation requires `curl`. Desktop installation also requires PyGObject, GTK 3 and a browser. Git integration needs Git, bubblewrap and unprivileged user namespaces.

## Desktop installation

Follow the [quick start](../README.md#quick-start) as the regular user who runs Codex. Launch **Codex Web UI** from the application menu and open the workspace.

For offline installation, put the archive, checksum file and installer from one release in the same directory. Run:

```sh
bash install-codex-webui.sh --from-dir .
```

## Headless server

Download the installer from the [latest release](https://github.com/xqcherry/Codex-WebUI/releases/latest). If `bash install-codex-webui.sh --help` lists `--server`, install without GTK:

```sh
bash install-codex-webui.sh --server
~/.local/bin/codex-webui open    # Get the link after startup
```

On first install, the script starts the systemd user service if the environment checks pass. If it doesn't start, run `~/.local/bin/codex-webui doctor`. Without systemd, run `~/.local/bin/codex-webui start --foreground` and get the link in another terminal.

**Older installers or manual installation:** Download the Linux archive and its matching `.sha256` file. Substitute the version you downloaded and run these commands in the download directory:

```sh
version=2.3.1
arch=x64    # ARM64: arch=arm64
name="codex-webui-$version-linux-$arch"
sha256sum --strict -c "$name.tar.gz.sha256" &&
  dir=$(mktemp -d "$HOME/codex-webui.XXXXXXXX") &&
  tar -xzf "$name.tar.gz" -C "$dir" &&
  cd "$dir/$name" &&
  sha256sum --strict --quiet -c SHA256SUMS
```

After verification, install the user service and get an access link from the extracted directory:

```sh
node deploy/service.mjs install
systemctl --user enable --now codex-webui.service
node apps/bff/open.mts --link
```

Without systemd, run `node apps/bff/main.mts` in the foreground. Get the link from the same directory in another terminal.

## Run from source

Use pnpm 12.9.1 in the repository root:

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

Run `pnpm open` in another terminal. The default port is `43101` and the data directory is `~/.codex`. For multiple instances, assign a distinct `PORT` and `CODEX_HOME` to each. Use the matching data directory when requesting a link.

## Access and data

- Access links last 30 days. Keep them private. If a link leaks, reset the key in the launcher or run `node apps/bff/open.mts --rotate` to revoke the link and associated sessions.
- For remote access, forward the port over SSH and open the server-generated link locally. Don't expose the service to the public internet.
- Codex CLI manages authentication and native conversations. The Web UI stores its project list and preferences in `$CODEX_HOME/webui/`. Project files stay in place.

```sh
ssh -N -L 127.0.0.1:43101:127.0.0.1:43101 user@server
```

## Updates, rollback and removal

Save your work, wait for tasks and approvals to finish, and back up project files and Web UI settings.

**Script installation:** If you have `~/.local/bin/codex-webui`, run `codex-webui update --check` to check for updates. Use `update` to upgrade, `rollback` to revert or `uninstall` to remove the application. Use the full path if the command isn't on your `PATH`.

**Manual or older installations:**

1. Stop the service and keep the old application directory.
2. Extract and verify the new version in a separate directory. On desktop, select it in the launcher's service management panel. For a manually installed user service, run `systemctl --user stop codex-webui.service` and repeat the install and start steps from the new directory.
3. Keep the original port and data directory. Reconnect and check projects and history. To roll back, stop the service and switch back to the old directory.
4. To uninstall, remove the user service and menu entry in the launcher. For a command-line installation, run `node deploy/service.mjs uninstall` from the application directory. Delete only unused application directories. Keep your projects and Codex data.
