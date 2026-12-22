# What is Codex Web UI?

**English** · [简体中文](overview.md)

Codex Web UI is an open-source browser workspace for Linux. It brings Codex conversations, project files, a terminal and Git together. You interact through the browser; tasks run on the machine that hosts your project.

![Project sidebar, conversation and composer](screenshots/workspace.png)

## When to use it

- **Local development:** Reuse your Codex CLI login and conversations. Review changes, run tests and stage individual hunks in the browser.
- **Remote development:** Run the service on your Linux server and connect through SSH port forwarding. Files and terminals stay on the server. You don't need a local clone.
- **Parallel work:** Use separate Git worktrees for different branches. Open the task center to see which conversations are running or waiting for you.
- **Explore an idea:** Enable optional [Chat mode](features.en.md#switch-response-styles) for diagrams and interactive examples, then switch back to Work in the same conversation.

## How it works with Codex CLI

The Web UI uses the Codex CLI `app-server`. It doesn't provide a separate account or model. With the same `CODEX_HOME`, both clients share configuration and native history. Sign in separately if you switch to a container or a different data directory.

Running locally doesn't mean inference happens offline. The CLI sends model requests to its configured provider. Available models, permissions and extensions depend on your account, the capabilities of the installed CLI and project policy.

## Getting started

| Environment | Installation |
| --- | --- |
| Linux desktop with Codex CLI | [Desktop installation](installation.en.md#desktop-installation) |
| Headless Linux host | [User service or foreground process](installation.en.md#headless-server) |
| Runtime and data separate from the host | [Docker Compose](docker.en.md) |

After installation, [work through a small fix](features.en.md) or browse the [slash commands](commands.en.md). See [Architecture](architecture.en.md) for how the service handles data and permissions.
