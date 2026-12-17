# Codex Web UI

**在浏览器里使用本机 Codex 的开发工作区。**

[![GitHub Releases](https://img.shields.io/badge/GitHub-Releases-24292f?logo=github)](https://github.com/xqcherry/Codex-WebUI/releases)
[![Platform: Linux x64](https://img.shields.io/badge/platform-Linux%20x64-2563eb?logo=linux&logoColor=white)](#快速开始)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](#许可证)

[English](README.md) · **简体中文**

Codex Web UI 是一个 Linux 客户端，直接连接你已安装的 Codex CLI。你可以在类似桌面端的界面里与 Codex 协作、审查改动和管理项目。任务仍由本机 CLI 执行，原生会话仍由同一个 `CODEX_HOME` 下的 Codex 管理。

## 界面截图

以下是在隔离示例项目中实拍的正式界面。

界面默认使用英文，可在 **Settings → Appearance & Interaction → Language** 中选择简体中文。

![Codex 对话、项目侧栏与消息输入区](docs/screenshots/workspace.png)

![Git 审查面板展示项目文件的变更行](docs/screenshots/review.png)

## 主要功能

- **与 Codex 协作：** 新建或恢复会话、审阅计划、处理审批，并将会话导出为 Markdown。
- **目标和权限：** 用 `/goal` 创建并管理会话目标；用 `/permissions` 选择已安装 CLI 支持的权限预设，或恢复项目默认。
- **并行开发：** 在浏览器里创建 Git 工作树、运行交互式终端、编辑项目文件。
- **审查与交付：** 查看差异，按文件或变更块暂存，再提交和推送。
- **定时任务：** 本机服务运行期间执行已安排的任务，结果可在收件箱查看。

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

### 从源码启动（开发用）

 使用日常运行 Codex 的 Linux 用户，在仓库根目录执行。源码启动另需 pnpm 12.9.1。

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

在同目录另开一个终端，运行 `pnpm open`。打开输出的本机链接（默认 `http://127.0.0.1:43101/?token=…`）。密钥自签发起有效 30 天，之后重新打开启动器即可获取新链接。使用「重置密钥」或 `pnpm open --rotate` 撤销旧链接和关联登录。此登录只连接本机服务，不等同于登录 Codex。添加项目并确认目录后即可开始工作。

## 文档与贡献

- [路线图](docs/00-roadmap.md)与[开发记录](docs/06-progress.md)：了解当前阶段和已验证的功能。
- [架构说明](docs/02-architecture.md)与[本地访问说明](docs/03-security.md)：了解浏览器、本机服务和 CLI 的关系。
- [运维指南](docs/05-operations.md)：安装、排障、升级与回滚。
- [交付检查](docs/04-delivery.md)：提交改动前应做哪些验证。

反馈问题时，建议附上应用和 Codex CLI 版本、Linux 发行版及复现步骤。请勿附上访问链接、密钥、凭据或私人会话内容。

## 许可证

本项目采用 [MIT 许可证](LICENSE)。
