# Codex Web UI

**A browser workspace for your local Codex CLI.**

**在浏览器里使用本机 Codex 的开发工作区。**

[![GitHub Releases](https://img.shields.io/badge/GitHub-Releases-24292f?logo=github)](https://github.com/xqcherry/Codex-WebUI/releases)
[![Platform: Linux x64](https://img.shields.io/badge/platform-Linux%20x64-2563eb?logo=linux&logoColor=white)](#quick-start)
[![License: not specified](https://img.shields.io/badge/license-not%20specified-lightgrey)](#license)

[English](#english) · [简体中文](#简体中文)

## English

Codex Web UI is a Linux client for the Codex CLI already installed on your machine. Use a desktop-inspired interface to work with Codex, review changes, and manage projects. The CLI remains the execution engine and manages native conversations under the same `CODEX_HOME`.

### What you can do

- **Work with Codex:** start or resume conversations, review plans, respond to approval requests, and export conversations as Markdown.
- **Develop side by side:** create Git worktrees, run interactive terminals, and edit project files without leaving the browser.
- **Review and ship:** inspect diffs, stage whole files or individual hunks, commit, and push.
- **Automate recurring tasks:** schedule work and review results in the inbox while the local service is running.

### Quick start

**Requirements:** Linux x64, Node.js 24.12+, an authenticated Codex CLI, `flock`, and system Python 3. Git integration also requires Git, bubblewrap, and unprivileged user namespaces.

**Release packages.** Check [GitHub Releases](https://github.com/xqcherry/Codex-WebUI/releases) for available packages. Verify the SHA-256 checksum and extract to a new directory. If the package includes the **Codex Web UI** launcher, use it to open the workspace. The launcher needs PyGObject, GTK 3, and a default browser. Follow the bundled `START.md` for setup or the [operations guide](docs/05-operations.md) for older packages.

**From source.** In the repository root, run as the same Linux user who runs Codex. This path also requires pnpm 12.9.1.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

In a second terminal in the same directory, run `pnpm open`. Open the address it prints (default: `http://127.0.0.1:43101`) and enter the one-time pairing code within 60 seconds. Pairing connects the browser to the local service; it does not sign in to Codex. Add a project and confirm its directory before starting work.

### Documentation and contributing

- [Roadmap](docs/00-roadmap.md) and [progress](docs/06-progress.md): development status and what has actually been verified.
- [Architecture](docs/02-architecture.md) and [local access model](docs/03-security.md): how the browser, local service, and CLI work together.
- [Operations](docs/05-operations.md): setup, troubleshooting, upgrades, and rollback.
- [Delivery checks](docs/04-delivery.md): how to verify a change before submitting it.

When reporting an issue, include the app and Codex CLI versions, your Linux distribution, and the steps to reproduce it. Leave out pairing codes, credentials, and private conversation content.

### License

No project license has been specified in this repository.

---

## 简体中文

Codex Web UI 是一个 Linux 客户端，直接连接你已安装的 Codex CLI。你可以在类似桌面端的界面里与 Codex 协作、审查改动和管理项目。任务仍由本机 CLI 执行，原生会话仍由同一个 `CODEX_HOME` 下的 Codex 管理。

### 主要功能

- **与 Codex 协作：** 新建或恢复会话、审阅计划、处理审批，并将会话导出为 Markdown。
- **并行开发：** 在浏览器里创建 Git 工作树、运行交互式终端、编辑项目文件。
- **审查与交付：** 查看差异，按文件或变更块暂存，再提交和推送。
- **定时任务：** 本机服务运行期间执行已安排的任务，结果可在收件箱查看。

### 快速开始

**环境要求：** Linux x64、Node.js 24.12+、已登录的 Codex CLI、`flock` 和系统 Python 3。Git 功能另需 Git、bubblewrap 和非特权用户命名空间。

**使用发行包。** 在 [GitHub Releases](https://github.com/xqcherry/Codex-WebUI/releases) 查看可用发行包。核对 SHA-256 后解压到新目录。如果包内有 **Codex Web UI** 启动器，可用它打开工作区。图形启动器需要 PyGObject、GTK 3 和默认浏览器；安装步骤见随包的 `START.md`，旧包见[运维指南](docs/05-operations.md)。

**从源码启动。** 使用日常运行 Codex 的 Linux 用户，在仓库根目录执行。源码启动另需 pnpm 12.9.1。

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

在同目录另开一个终端，运行 `pnpm open`。打开命令输出的地址（默认 `http://127.0.0.1:43101`），在 60 秒内输入一次性配对码。配对只连接浏览器和本机服务，不等同于登录 Codex。添加项目并确认目录后即可开始工作。

### 文档与贡献

- [路线图](docs/00-roadmap.md)与[开发记录](docs/06-progress.md)：了解当前阶段和已验证的功能。
- [架构说明](docs/02-architecture.md)与[本地访问说明](docs/03-security.md)：了解浏览器、本机服务和 CLI 的关系。
- [运维指南](docs/05-operations.md)：安装、排障、升级与回滚。
- [交付检查](docs/04-delivery.md)：提交改动前应做哪些验证。

反馈问题时，建议附上应用和 Codex CLI 版本、Linux 发行版及复现步骤。请勿附上配对码、凭据或私人会话内容。

### 许可证

本仓库尚未指定项目许可证。
