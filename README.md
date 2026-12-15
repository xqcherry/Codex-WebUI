# Codex Web UI

**A browser workspace for your local Codex CLI.**

[![GitHub Releases](https://img.shields.io/badge/GitHub-Releases-24292f?logo=github)](https://github.com/xqcherry/Codex-WebUI/releases)
[![Platform: Linux x64](https://img.shields.io/badge/platform-Linux%20x64-2563eb?logo=linux&logoColor=white)](#quick-start)
[![License: not specified](https://img.shields.io/badge/license-not%20specified-lightgrey)](#license)

**English** · [简体中文](README.zh-CN.md)

Codex Web UI is a Linux client for the Codex CLI already installed on your machine. Use a desktop-inspired interface to work with Codex, review changes, and manage projects. The CLI remains the execution engine and manages native conversations under the same `CODEX_HOME`.

## What you can do

- **Work with Codex:** start or resume conversations, review plans, respond to approval requests, and export conversations as Markdown.
- **Develop side by side:** create Git worktrees, run interactive terminals, and edit project files without leaving the browser.
- **Review and ship:** inspect diffs, stage whole files or individual hunks, commit, and push.
- **Automate recurring tasks:** schedule work and review results in the inbox while the local service is running.

## Quick start

**Requirements:** Linux x64, Node.js 24.12+, an authenticated Codex CLI, `flock`, and system Python 3. Git integration also requires Git, bubblewrap, and unprivileged user namespaces.

**Release packages.** Check [GitHub Releases](https://github.com/xqcherry/Codex-WebUI/releases) for available packages. Verify the SHA-256 checksum and extract to a new directory. If the package includes the **Codex Web UI** launcher, use it to open the workspace. The launcher needs PyGObject, GTK 3, and a default browser. Follow the bundled `START.md` for setup or the [operations guide](docs/05-operations.md) for older packages.

**From source.** In the repository root, run as the same Linux user who runs Codex. This path also requires pnpm 12.9.1.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

In a second terminal in the same directory, run `pnpm open`. Open the private link it prints (default: `http://127.0.0.1:43101/?token=…`). The link expires 30 days after issue. Use the launcher or `pnpm open --rotate` to revoke it and associated logins. This connects the browser to the local service; it does not sign in to Codex. Add a project and confirm its directory before starting work.

## Documentation and contributing

- [Roadmap](docs/00-roadmap.md) and [progress](docs/06-progress.md): development status and what has actually been verified.
- [Architecture](docs/02-architecture.md) and [local access model](docs/03-security.md): how the browser, local service, and CLI work together.
- [Operations](docs/05-operations.md): setup, troubleshooting, upgrades, and rollback.
- [Delivery checks](docs/04-delivery.md): how to verify a change before submitting it.

When reporting an issue, include the app and Codex CLI versions, your Linux distribution, and the steps to reproduce it. Leave out access links, tokens, credentials, and private conversation content.

## License

No project license has been specified in this repository.
