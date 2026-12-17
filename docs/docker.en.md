# Docker Compose deployment

**English** · [简体中文](docker.md) · [Home](../README.md) · [Installation and maintenance](installation.en.md)

Use Docker Engine and Compose v2 on Linux x64 or ARM64. The image includes Node.js and Codex CLI.

## Quick start

Download the release configuration in an empty directory. It pins the image version and Docker selects the architecture.

```sh
curl -fL https://github.com/xqcherry/Codex-WebUI/releases/latest/download/compose.yaml -o compose.yaml
docker compose pull
docker compose run --rm --entrypoint codex codex-webui login --device-auth
docker compose up -d
docker compose exec codex-webui node apps/bff/open.mts --link
```

**Build from source:** To customize UID/GID or the CLI version, or if GHCR is unavailable, use the repository root. Optionally copy `.env.example` to `.env`, run `docker compose build`, then continue from the login command above.

If another instance uses port `43101`, set `CODEX_WEBUI_PORT=43102` in `.env`. The container listener, host port, pairing link and browser must use the same port. Don't change only the port mapping.

The device login command prints a URL and code. Complete authorization in any browser, then open the `http://127.0.0.1:43101/?token=…` link from the last command. It lasts 30 days. If you signed in after starting the service, run `docker compose restart codex-webui` and request a new link.

To sign in with an API key without an interactive browser:

```sh
printf '%s' "$OPENAI_API_KEY" | docker compose run --rm -T --entrypoint codex codex-webui login --with-api-key
```

Check status with `docker compose ps` and startup logs with `docker compose logs -f codex-webui`. The health check tests only the static page, not authentication or model access.

### Browser sign-in limitations

The CLI's OAuth callback listens on the container's own loopback interface. The host browser can't reach it automatically. Use `codex login --device-auth` as shown above for both initial sign-in and reauthentication. Don't rely on the ChatGPT sign-in button inside the Web UI. Pairing unlocks the Web UI but doesn't sign you in to Codex.

## Data and project directories

Compose creates two named volumes by default:

| Volume | Container path | Contents |
| --- | --- | --- |
| `webui-home` | `/home/node` | Codex login, native conversations and settings, Web UI projects and preferences, SSH keys and Git configuration |
| `codex-workspace` | `/home/node/workspace` | Project directories you can authorize in the Web UI |

Actual volume names include the Compose project prefix. Check them with `docker volume ls`. The project browser starts at `/home/node`. Select `workspace` directly, clone repositories into `/home/node/workspace` from the terminal or bind a host directory there:

```yaml
# compose.override.yaml
services:
  codex-webui:
    volumes:
      - type: bind
        source: /absolute/path/to/repositories
        target: /home/node/workspace
```

The bind mount replaces the default `codex-workspace` mount at that path. The container user needs read and write access. Its default UID/GID is `1000:1000`. If your host uses different IDs, set `PUID` and `PGID` in `.env` before the first build to match the directory owner, or rebuild with:

```sh
PUID=$(id -u) PGID=$(id -g) docker compose build
```

New volumes inherit ownership from the image. Changing IDs won't recursively change existing volumes. Adjust ownership or migrate the data yourself. The host's `~/.codex` isn't mounted by default. Don't share a single `CODEX_HOME` between host and container instances: they have separate `/tmp` directories, so their instance locks won't protect shared data.

## Remote access

Compose publishes only on `127.0.0.1`. From another computer, use local SSH forwarding instead of a public port, reverse proxy or `network_mode: host`:

```sh
ssh -N -L 127.0.0.1:43101:127.0.0.1:43101 user@server
```

On the server, run `docker compose exec codex-webui node apps/bff/open.mts --link`. Open the link in your local browser. If you change `CODEX_WEBUI_PORT`, change both ends of the SSH tunnel to match. Use `127.0.0.1`, not `localhost`. The service checks Host and Origin against `http://127.0.0.1:<port>` and rejects proxy forwarding headers.

## Upgrades and rollback

Wait for tasks and approvals to finish. Keep the old image and stop the service:

```sh
docker image tag "$(docker compose images -q codex-webui)" codex-webui:previous
docker compose stop codex-webui
```

Back up both volumes and any bind-mounted projects. Restrict access to backups: they can include credentials, SSH keys and private conversations. Back up and replace `compose.yaml` in the same directory, then run the following. For source builds, update the checkout and replace the first command with `docker compose build --pull`.

```sh
docker compose pull
docker compose up -d --force-recreate
```

Recreating the container preserves named volumes. Before rolling back, confirm that the previous version can read the current data:

```sh
docker compose stop codex-webui
CODEX_WEBUI_IMAGE=codex-webui:previous docker compose up -d --no-build --force-recreate
```

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| HTTP 403 | Use `127.0.0.1:<port>` and the matching Origin. Avoid `localhost`, reverse proxies and forwarding headers. Check `CODEX_WEBUI_PORT`. |
| Page unavailable or container restarting | Run `docker compose logs codex-webui`. Check volume permissions and choose a free port between 1024 and 65535. |
| Pairing command asks you to start the service | Run `docker compose up -d`, check `docker compose ps`, then retry `open.mts --link`. |
| Still signed out | Check `docker compose exec codex-webui codex login status`. Use device login instead of the browser callback and restart the service. |
| Expired link or too many sessions | Run `open.mts --link` again. Use `open.mts --rotate` to revoke old links and associated sessions. Keep tokens out of tickets and logs. |
| Git view unavailable | Check that the host kernel allows unprivileged user namespaces and that Compose retains `seccomp=unconfined` and `apparmor=unconfined`. Restricted runtimes may block the nested user and mount namespaces bubblewrap needs. |
| Project directory not writable | Match `PUID` and `PGID` to the host directory owner and rebuild. Adjust existing volume ownership and check for read-only mounts. |
| Images or fonts fail to load | Check for scripts injected by proxies or browser extensions. The app's content security policy allows only same-origin resources. |

## Security boundaries

The image runs as the non-root `node` user with all Linux capabilities dropped. Compose publishes only on host loopback. To support bubblewrap for Codex and Git, Compose disables Docker's default seccomp and AppArmor profiles, allowing more system calls. Use this setup on a trusted host. Don't mount the Docker socket or the host home directory, or broaden the port binding. Codex permissions and sandbox settings still govern model actions. Treat terminal access as access to the container user, not as an extra layer of isolation.
