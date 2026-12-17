# Codex Web UI

**A browser workspace for your local Codex CLI.**

[![GitHub Releases](https://img.shields.io/badge/GitHub-Releases-24292f?logo=github)](https://github.com/xqcherry/Codex-WebUI/releases)
[![Platform: Linux x64](https://img.shields.io/badge/platform-Linux%20x64-2563eb?logo=linux&logoColor=white)](#quick-start)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](#license)

**English** · [简体中文](README.zh-CN.md)

Codex Web UI is a Linux client for the Codex CLI already installed on your machine. Use a desktop-inspired interface to work with Codex, review changes, and manage projects. The CLI remains the execution engine and manages native conversations under the same `CODEX_HOME`.

## Screenshots

Follow a reading-progress review from chat to the Git diff. These are real 2.2.0 screens from an isolated project with a local example response. Click any image to enlarge it.

![Project sidebar, conversation and model picker](docs/screenshots/workspace.png)

| Review the Git diff | Browse commands with `/` |
| :---: | :---: |
| ![Review the Git diff](docs/screenshots/review.png) | ![Browse commands with `/`](docs/screenshots/commands.png) |

### Tasks and project tools

| Task center · `/agents` | Syntax preview · `/theme` |
| :---: | :---: |
| ![Task center · `/agents`](docs/screenshots/agents.png) | ![Syntax preview · `/theme`](docs/screenshots/theme.png) |

| Migration sources · `/import` | Create a preset · `/presets` |
| :---: | :---: |
| ![Migration sources · `/import`](docs/screenshots/import.png) | ![Create a preset · `/presets`](docs/screenshots/presets.png) |

### Mobile · Dark mode

| Arrange title fields | Migration steps | Code themes |
| :---: | :---: | :---: |
| ![Arrange title fields](docs/screenshots/title-mobile.png) | ![Migration steps](docs/screenshots/import-mobile.png) | ![Code themes](docs/screenshots/theme-mobile.png) |

The interface defaults to English. Choose Simplified Chinese under **Settings → Appearance & Interaction → Language**.

## What you can do

- **Work with Codex:** start or resume conversations, review plans, respond to approval requests, and export conversations as Markdown.
- **Goals and permissions:** use `/goal` to manage a conversation goal and `/permissions` to choose a preset supported by the installed CLI or restore your project defaults.
- **Develop side by side:** create Git worktrees, run interactive terminals, and edit project files without leaving the browser.
- **Review and ship:** inspect diffs, stage whole files or individual hunks, commit, and push.
- **Automate recurring tasks:** schedule work and review results in the inbox while the local service is running.

## What's new in 2.2.0

Type `/` to browse 54 commands in six groups. Track parallel work in the task center, ask a follow-up with `/side` or `/btw` while a task runs, isolate changes with `/worktree`, or preview settings and conversation imports from Claude Code and Cursor with `/import`.

Preview slot replacements in `/presets` and edit existing schedules in `/automations`. A lightning icon appears next to models that support Fast. Availability depends on the CLI, project and session. Use the project switcher for directories; `/cd`, `/vim` and `/keymap` are not included.

## Quick start

### Install the prebuilt Linux app

**Requirements:** Linux x86_64, Node.js 24.12+, an authenticated Codex CLI, system Python 3 with PyGObject and GTK 3, `flock`, `curl`, and a default browser. Git integration also needs Git, bubblewrap, and unprivileged user namespaces.

Run this as the Linux user who runs Codex, without sudo:

```sh
(tmp=$(mktemp) && trap 'rm -f -- "$tmp"' EXIT && curl -fsSL https://github.com/xqcherry/Codex-WebUI/releases/latest/download/install-codex-webui.sh -o "$tmp" && bash "$tmp")
```

The installer verifies the prebuilt package and adds **Codex Web UI** to your application menu. Open it from there to start the service and pair your browser. No Git clone, pnpm, or build step is needed. Codex CLI and its existing login are reused.

**Manual or offline install:** Download the `.tar.gz`, `.tar.gz.sha256`, and `install-codex-webui.sh` from the same [GitHub Release](https://github.com/xqcherry/Codex-WebUI/releases), then run `bash install-codex-webui.sh --from-dir .` in the download directory. You can also verify and unpack the archive manually and follow its `START.md`. For headless systemd setup, upgrade, or rollback, see the [operations guide](docs/05-operations.md).

### Docker Compose (build from source)

For Linux x86_64 with Docker Engine and Compose v2. The image carries Node.js 24 and the Codex CLI; it does not use the host's Node or Codex installation. Volumes, host directories, SSH forwarding, upgrades, and rollback are covered in the [Docker deployment guide](docs/12-docker.md).

```sh
cp .env.example .env    # optional
docker compose build
docker compose run --rm --entrypoint codex codex-webui login --device-auth
docker compose up -d
docker compose exec codex-webui node apps/bff/open.mts --link
```

Open the printed `http://127.0.0.1:43101/?token=…` URL. The port is published only on `127.0.0.1`; for remote use, forward it over SSH. Data persists in the `webui-home` and `codex-workspace` volumes. The default Codex CLI version is `0.178.0`; set `CODEX_VERSION` to change it.

If another instance already uses `43101`, set `CODEX_WEBUI_PORT` in `.env` (for example, `43102`) before starting; use that same port for pairing and browser access.

### Build from source (dev branch, isolated from the installed release)

In the repository root, run as the same Linux user who runs Codex. This path also requires pnpm 12.9.1. A development instance uses its own port, data directory, and service name so it can run alongside an installed release:

| Setting | Development | Installed release |
| --- | --- | --- |
| Listen port | `43103` | `43101` |
| Codex data | `~/.codex-webui-dev` | `~/.codex` |
| User service | `codex-webui-dev.service` | `codex-webui.service` |

Never point the development build at the release port or `CODEX_HOME`: one `CODEX_HOME` allows only one Web UI instance. Sign in the Codex CLI for the development data directory first (or sign in later from the development UI):

```sh
pnpm install --frozen-lockfile
mkdir -p -m 700 "$HOME/.codex-webui-dev"
CODEX_HOME="$HOME/.codex-webui-dev" codex login --device-auth
pnpm dev:instance
```

In a second terminal run `pnpm dev:open` and open the private link it prints (`http://127.0.0.1:43103/?token=…`). The link expires 30 days after issue; use `pnpm dev:open` to issue a new one or reset it in the development build's settings. The development build listens only on loopback; forward `43103` over SSH for remote access. Set `CODEX_WEBUI_DEV_PORT` or `CODEX_WEBUI_DEV_HOME` to override the defaults.

To run it as a user service, stop the foreground development instance, run `pnpm dev:service:install`, then `systemctl --user enable --now codex-webui-dev.service`. After updating the code, run `pnpm build` and `systemctl --user restart codex-webui-dev.service`. Remove the service with `pnpm dev:service:uninstall`; the development data directory is kept. Do not attach the development instance to the release gateway or public hostname. See the [operations guide](docs/05-operations.md#开发版部署) for full details.

## Documentation and contributing

- [Roadmap](docs/00-roadmap.md) and [progress](docs/06-progress.md): development status and what has actually been verified.
- [Architecture](docs/02-architecture.md) and [local access model](docs/03-security.md): how the browser, local service, and CLI work together.
- [Operations](docs/05-operations.md): setup, troubleshooting, upgrades, and rollback.
- [Delivery checks](docs/04-delivery.md): how to verify a change before submitting it.

When reporting an issue, include the app and Codex CLI versions, your Linux distribution, and the steps to reproduce it. Leave out access links, tokens, credentials, and private conversation content.

## License

Licensed under the [MIT License](LICENSE).
