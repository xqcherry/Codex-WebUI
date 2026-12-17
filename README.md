# Codex Web UI

**An open-source web workspace for Codex CLI.**

[![GitHub Releases](https://img.shields.io/badge/GitHub-Releases-24292f?logo=github)](https://github.com/xqcherry/Codex-WebUI/releases)
[![Platform: Linux x64](https://img.shields.io/badge/platform-Linux%20x64-2563eb?logo=linux&logoColor=white)](#quick-start)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

**English** · [简体中文](README.zh-CN.md)

Codex Web UI brings Codex CLI to the browser on Linux. Chat with Codex, edit files, run tests, review diffs and commit changes without leaving the workspace.

The service runs on the Linux machine that hosts your project and uses its existing Codex CLI login, configuration and conversation history. For remote development, connect through SSH port forwarding while your code and terminal stay on the server.

- **Development tools** — Browse and edit files, run an interactive terminal, review Git diffs and stage individual hunks.
- **Parallel work** — Manage conversations and subagents, isolate changes with Git worktrees and schedule recurring tasks.
- **Models and extensions** — Switch models, manage permissions, use Skills and MCP, and browse 54 slash commands.

[Overview](docs/overview.en.md) · [Features](docs/features.en.md) · [Commands](docs/commands.en.md) · [Architecture](docs/architecture.en.md)

## Quick start

**Requirements:** Linux x86_64, Node.js 24.12+, an authenticated Codex CLI, system Python 3, `flock`, and `curl`. Desktop installs also need PyGObject, GTK 3, and a browser. Git integration also needs Git, bubblewrap, and unprivileged user namespaces.

Install as your regular user, without sudo:

```sh
(tmp=$(mktemp) && trap 'rm -f -- "$tmp"' EXIT && curl -fsSL https://github.com/xqcherry/Codex-WebUI/releases/latest/download/install-codex-webui.sh -o "$tmp" && bash "$tmp")
```

On desktop, open **Codex Web UI** from the application menu. Change the language in **Settings → Appearance & Interaction → Language**.

**Headless server:** Follow the [server setup guide](docs/installation.en.md#headless-server).

**Offline:** Download the archive, SHA-256 file and installer from [one release](https://github.com/xqcherry/Codex-WebUI/releases/latest). Run `bash install-codex-webui.sh --from-dir .` in the download directory.

### Docker Compose

Run from the repository root on Linux x64 with Docker Engine and Compose v2:

```sh
cp .env.example .env    # optional
docker compose build
docker compose run --rm --entrypoint codex codex-webui login --device-auth
docker compose up -d
docker compose exec codex-webui node apps/bff/open.mts --link
```

Open the local URL printed by the last command. Set `CODEX_WEBUI_PORT` in `.env` to override port `43101`.

## Screenshots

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

---

[Docker](docs/docker.en.md) · [Installation and maintenance](docs/installation.en.md) · [MIT License](LICENSE)
