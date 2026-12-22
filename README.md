# Codex Web UI

**Your Codex CLI, with a desktop-like experience.**

[![Latest release](https://img.shields.io/github/v/release/xqcherry/Codex-WebUI?display_name=tag&label=release&logo=github)](https://github.com/xqcherry/Codex-WebUI/releases/latest)
[![Server platform: Linux x64 / ARM64](https://img.shields.io/badge/server-Linux%20x64%20%2F%20ARM64-2563eb?logo=linux&logoColor=white)](#quick-start)
[![MIT license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

Run the workspace beside your code on Linux. Pick up a CLI conversation in your browser and review the patch next to the discussion that led to it.

[Quick start](#quick-start) · [One-minute tour](#one-minute-tour) · [Sessions and privacy](docs/privacy.en.md) · [Features](docs/features.en.md) · [Changelog](CHANGELOG.md) · [简体中文](README.zh-CN.md)

[![8-second loop: from CLI chat to a dark mode preview](docs/screenshots/workflow.gif)](docs/screenshots/workflow.gif)

**Local sessions · Native CLI · Self-hosted · Cross-device access**

## One-minute tour

Here's how a dashboard gets dark mode without starting a second conversation.

1. **Pick up the thread.** Plan the change in Codex CLI. After handoff, open the same chat in the browser and ask Codex to edit only `theme.js`, remember the setting and run the tests.
2. **Review the patch.** Check the toggle and storage logic in the Git panel. Stage just that hunk.
3. **Check the result.** Switch to dark mode and reload the dashboard to check that the setting sticks. You can also follow the conversation on your phone.
4. **Return to the CLI.** [Release write access](docs/privacy.en.md) and pick up the conversation with `codex resume`.

The loop shows a real model and Git working in a disposable project. Waits are shortened, terminal text is typeset from the transcript, and the phone view uses a mobile viewport.

## Quick start

Use the native installer to reuse your Codex CLI login and sessions, or [Docker Compose](#docker-compose) for a separate environment.

### Native installation

**Requirements:** Linux x64 or ARM64, Node.js 24.12+, an authenticated Codex CLI, system Python 3, `flock`, and `curl`. Desktop installs also need PyGObject, GTK 3, and a browser. Git integration also needs Git, bubblewrap, and unprivileged user namespaces.

The installer detects your architecture. Run as your regular user without sudo:

```sh
(tmp=$(mktemp) && trap 'rm -f -- "$tmp"' EXIT && curl -fsSL https://github.com/xqcherry/Codex-WebUI/releases/latest/download/install-codex-webui.sh -o "$tmp" && bash "$tmp")
```

On desktop, open **Codex Web UI** from the application menu. Change the language in **Settings → Appearance & Interaction → Language**.

**Headless server:** Follow the [server setup guide](docs/installation.en.md#headless-server).

**Offline:** Download the archive for your architecture, SHA-256 file and installer from [one release](https://github.com/xqcherry/Codex-WebUI/releases/latest). Run `bash install-codex-webui.sh --from-dir .` in the download directory.

**Maintenance:** Run `codex-webui doctor` for diagnostics, `codex-webui update` to upgrade or `codex-webui rollback` to revert.

### Docker Compose

With Docker Engine and Compose v2, run in an empty directory. Docker selects the image for your architecture; no clone required:

```sh
curl -fL https://github.com/xqcherry/Codex-WebUI/releases/latest/download/compose.yaml -o compose.yaml
docker compose pull
docker compose run --rm --entrypoint codex codex-webui login --device-auth
docker compose up -d
docker compose exec codex-webui node apps/bff/open.mts --link
```

Open the local URL printed by the last command. Set `CODEX_WEBUI_PORT` in `.env` to override port `43101`.

## Four ways to work

- **On your workstation:** Edit a file alongside the conversation, then run tests in the project terminal. Right-click a file in the sidebar to copy its path or download it.
- **On a server:** Forward the port over SSH instead of cloning the repository onto your laptop.
- **On your phone:** Connect through a tunnel to check tasks, reply, handle approvals or inspect diffs.
- **Across branches:** Keep changes in separate Git worktrees and use the task center to see which sessions need attention.

![Reading progress example (loopback model) on desktop and mobile](docs/screenshots/devices.png)

## Sessions and privacy

A native installation uses the CLI configuration and history for the same Linux user and `CODEX_HOME`. Docker uses separate volumes by default. Self-hosting doesn't mean offline inference: model requests may include code. Keep pairing links private. [Read about storage, handoff and remote access](docs/privacy.en.md).

**Which interface fits?** Use Codex CLI for shell workflows and scripts, a desktop client for a dedicated app window, or Codex Web UI for browser access to your Linux project, terminal and Git tools. This is an independent open-source project, not the official desktop client.

## More tools

Switch models, manage permissions, use Skills and MCP, and explore 54 slash commands.

[Overview](docs/overview.en.md) · [Features](docs/features.en.md) · [Commands](docs/commands.en.md) · [Architecture](docs/architecture.en.md) · [Report an issue](https://github.com/xqcherry/Codex-WebUI/issues)

<details>
<summary>More screenshots</summary>

This separate reading progress example uses a loopback model and a prepared diff.

[![A Codex conversation alongside the Git diff](docs/screenshots/hero.png)](docs/screenshots/panorama.png)

![Git diff](docs/screenshots/git-detail.png)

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

</details>

---

[Docker](docs/docker.en.md) · [Installation and maintenance](docs/installation.en.md) · [MIT License](LICENSE)
