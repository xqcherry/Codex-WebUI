# Codex Web UI

**在浏览器里使用本机 Codex 的开发工作区。**

[![GitHub Releases](https://img.shields.io/badge/GitHub-Releases-24292f?logo=github)](https://github.com/xqcherry/Codex-WebUI/releases)
[![Platform: Linux x64](https://img.shields.io/badge/platform-Linux%20x64-2563eb?logo=linux&logoColor=white)](#快速开始)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](#许可证)

[English](README.md) · **简体中文**

Codex Web UI 是一个 Linux 客户端，直接连接你已安装的 Codex CLI。你可以在类似桌面端的界面里与 Codex 协作、审查改动和管理项目。任务仍由本机 CLI 执行，原生会话仍由同一个 `CODEX_HOME` 下的 Codex 管理。

## 界面截图

在一个独立的示例仓库中，先请 Codex 检查阅读进度的边界条件，再打开 Git 面板审查修改。以下是 2.2.0 的实际界面，示例回复由本地回环服务提供。点击图片可查看大图。

![项目侧栏、对话与模型选择](docs/screenshots/workspace.png)

| Git 逐行审查 | 输入 `/` 浏览命令 |
| :---: | :---: |
| ![Git 逐行审查](docs/screenshots/review.png) | ![输入 `/` 浏览命令](docs/screenshots/commands.png) |

### 任务与项目工具

| 任务中心 · `/agents` | 代码配色预览 · `/theme` |
| :---: | :---: |
| ![任务中心 · `/agents`](docs/screenshots/agents.png) | ![代码配色预览 · `/theme`](docs/screenshots/theme.png) |

| 迁移来源 · `/import` | 新建预设 · `/presets` |
| :---: | :---: |
| ![迁移来源 · `/import`](docs/screenshots/import.png) | ![新建预设 · `/presets`](docs/screenshots/presets.png) |

### 移动端 · 深色模式

| 标题字段排序 | 分步迁移 | 代码主题 |
| :---: | :---: | :---: |
| ![标题字段排序](docs/screenshots/title-mobile.png) | ![分步迁移](docs/screenshots/import-mobile.png) | ![代码主题](docs/screenshots/theme-mobile.png) |

界面默认使用英文。在 **Settings → Appearance & Interaction → Language** 中选择简体中文。

## 主要功能

- **与 Codex 协作：** 新建或恢复会话、审阅计划、处理审批，并将会话导出为 Markdown。
- **目标和权限：** 用 `/goal` 创建并管理会话目标；用 `/permissions` 选择已安装 CLI 支持的权限预设，或恢复项目默认。
- **并行开发：** 在浏览器里创建 Git 工作树、运行交互式终端、编辑项目文件。
- **审查与交付：** 查看差异，按文件或变更块暂存，再提交和推送。
- **定时任务：** 本机服务运行期间执行已安排的任务，结果可在收件箱查看。

## 2.2.0 更新

输入 `/` 查看六组共 54 项命令。任务中心可跟踪并行工作，`/side` 和 `/btw` 可在主任务运行时旁问。用 `/worktree` 隔离分支，或用 `/import` 预览并迁移 Claude Code、Cursor 的配置与会话。

`/presets` 支持按槽位预览覆盖，`/automations` 可编辑已有计划。支持 Fast 的模型旁会显示闪电。命令可用性取决于本机 CLI、项目与会话状态。目录切换请使用项目入口；不再提供 `/cd`、`/vim` 和 `/keymap`。

## 快速开始

### 安装预构建版（推荐）

**环境要求：** Linux x86_64、Node.js 24.12+、已登录的 Codex CLI、带 PyGObject 和 GTK 3 的系统 Python 3、`flock`、`curl` 和默认浏览器。Git 功能另需 Git、bubblewrap 和非特权用户命名空间。

用日常运行 Codex 的 Linux 用户执行，不需要 sudo：

```sh
(tmp=$(mktemp) && trap 'rm -f -- "$tmp"' EXIT && curl -fsSL https://github.com/xqcherry/Codex-WebUI/releases/latest/download/install-codex-webui.sh -o "$tmp" && bash "$tmp")
```

安装脚本校验预构建包并注册应用菜单。从应用菜单打开 **Codex Web UI** 即可启动并连接浏览器。不用克隆源码、不用装 pnpm，也不用自己构建。继续使用本机 Codex CLI 和已有登录。

**手动或离线安装：** 在同一个 [GitHub Release](https://github.com/xqcherry/Codex-WebUI/releases) 下载 `.tar.gz`、`.tar.gz.sha256` 与 `install-codex-webui.sh`，在下载目录运行 `bash install-codex-webui.sh --from-dir .`。也可手动校验并解压，按随包的 `START.md` 操作。无桌面环境的 systemd 部署、升级和回滚见[运维指南](docs/05-operations.md)。

### Docker Compose（从源码构建）

适用于 Linux x86_64、Docker Engine 和 Compose v2。镜像内包含 Node.js 24 和 Codex CLI，不占用宿主机的 Node 或 Codex 环境。数据卷、宿主机目录、SSH 转发和升级回滚见 [Docker 部署](docs/12-docker.md)。

```sh
cp .env.example .env    # 可选
docker compose build
docker compose run --rm --entrypoint codex codex-webui login --device-auth
docker compose up -d
docker compose exec codex-webui node apps/bff/open.mts --link
```

打开最后一条命令打印的 `http://127.0.0.1:43101/?token=…`。端口只发布在 `127.0.0.1`；远程使用请通过 SSH 转发该端口。数据保存在 `webui-home` 和 `codex-workspace` 卷中。默认 Codex CLI 版本为 `0.178.0`，可用 `CODEX_VERSION` 调整。

若本机 `43101` 已被其他实例占用，先在 `.env` 中设置 `CODEX_WEBUI_PORT`（例如 `43102`）；构建后的启动、配对和浏览器访问都使用该端口。

### 从源码启动（开发版，与正式版隔离）

适用于 `dev` 分支。使用日常运行 Codex 的 Linux 用户，在仓库根目录执行；源码启动另需 pnpm 12.9.1。开发实例与已安装正式版使用不同的端口、数据目录和服务名，可以同时运行：

| 项目 | 开发版 | 已安装正式版 |
| --- | --- | --- |
| 监听端口 | `43103` | `43101` |
| Codex 数据 | `~/.codex-webui-dev` | `~/.codex` |
| 用户服务 | `codex-webui-dev.service` | `codex-webui.service` |

不要把开发版指向正式版的端口或 `CODEX_HOME`；同一 `CODEX_HOME` 只允许一个 Web UI 实例。首次使用开发数据目录时，先单独登录 Codex CLI（也可以之后在开发版界面登录）：

```sh
pnpm install --frozen-lockfile
mkdir -p -m 700 "$HOME/.codex-webui-dev"
CODEX_HOME="$HOME/.codex-webui-dev" codex login --device-auth
pnpm dev:instance
```

在另一个终端运行 `pnpm dev:open`，打开输出的本机链接（`http://127.0.0.1:43103/?token=…`）。密钥自签发起有效 30 天；使用 `pnpm dev:open` 重新签发，或在开发版「设置」中重置。开发版只监听本机回环地址，远程使用请通过 SSH 转发 `43103`。可通过 `CODEX_WEBUI_DEV_PORT`、`CODEX_WEBUI_DEV_HOME` 覆盖默认值。

需要后台运行时，先停止前台开发实例，再执行 `pnpm dev:service:install`，然后执行 `systemctl --user enable --now codex-webui-dev.service`。更新代码后执行 `pnpm build` 和 `systemctl --user restart codex-webui-dev.service`。卸载服务使用 `pnpm dev:service:uninstall`，开发数据目录保留。不要把开发实例接入正式版使用的网关或公网域名。完整说明见[运维指南](docs/05-operations.md#开发版部署)。

## 文档与贡献

- [路线图](docs/00-roadmap.md)与[开发记录](docs/06-progress.md)：了解当前阶段和已验证的功能。
- [架构说明](docs/02-architecture.md)与[本地访问说明](docs/03-security.md)：了解浏览器、本机服务和 CLI 的关系。
- [运维指南](docs/05-operations.md)：安装、排障、升级与回滚。
- [交付检查](docs/04-delivery.md)：提交改动前应做哪些验证。

反馈问题时，建议附上应用和 Codex CLI 版本、Linux 发行版及复现步骤。请勿附上访问链接、密钥、凭据或私人会话内容。

## 许可证

本项目采用 [MIT 许可证](LICENSE)。
