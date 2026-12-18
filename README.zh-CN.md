# Codex Web UI

**为 Codex CLI 打造的开源 Web 工作区。**

[![GitHub Releases](https://img.shields.io/badge/GitHub-Releases-24292f?logo=github)](https://github.com/xqcherry/Codex-WebUI/releases)
[![Platform: Linux x64 / ARM64](https://img.shields.io/badge/platform-Linux%20x64%20%2F%20ARM64-2563eb?logo=linux&logoColor=white)](#快速开始)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

[English](README.md) · **简体中文**

Codex Web UI 是面向 Linux 的浏览器客户端。你可以在同一个工作区里与 Codex 对话、编辑代码、运行测试，审查并提交变更。

服务运行在项目所在的 Linux 电脑或服务器上，复用该环境中的 Codex CLI 登录、配置和会话历史。远程开发时，通过 SSH 端口转发访问工作区，代码和终端留在远端。

- **开发工作区** — 右键文件可复制路径或下载，支持代码编辑、交互式终端、Git 差异审查与分块暂存。
- **多任务协作** — 并行会话、子代理、独立 Git 工作树和定时任务。
- **模型与扩展** — 模型切换、权限管理、Skills、MCP 和 54 项斜杠命令。

[项目介绍](docs/overview.md) · [功能指南](docs/features.md) · [命令参考](docs/commands.md) · [技术架构](docs/architecture.md)

## 快速开始

已有 Codex CLI 登录和会话，选原生安装；希望独立运行，选 [Docker Compose](#docker-compose)。

### 原生安装

**环境要求：** Linux x64 或 ARM64、Node.js 24.12+、已登录的 Codex CLI、系统 Python 3、`flock` 和 `curl`。桌面安装另需 PyGObject、GTK 3 和浏览器。Git 功能另需 Git、bubblewrap 和非特权用户命名空间。

安装脚本自动识别架构。使用普通用户执行，无需 sudo：

```sh
(tmp=$(mktemp) && trap 'rm -f -- "$tmp"' EXIT && curl -fsSL https://github.com/xqcherry/Codex-WebUI/releases/latest/download/install-codex-webui.sh -o "$tmp" && bash "$tmp")
```

桌面用户从应用菜单启动 **Codex Web UI**。切换中文：**Settings → Appearance & Interaction → Language**。

**无桌面服务器**：见[服务器安装与启动](docs/installation.md#无桌面环境)。

**离线安装**：从[同一版本](https://github.com/xqcherry/Codex-WebUI/releases/latest)下载对应架构的压缩包、SHA-256 文件和安装脚本，在下载目录执行 `bash install-codex-webui.sh --from-dir .`。

**维护**：用 `codex-webui doctor` 诊断，`codex-webui update` 升级，`codex-webui rollback` 回退。

### Docker Compose

在空目录执行。Docker Engine 和 Compose v2 会按架构拉取镜像，无需克隆仓库：

```sh
curl -fL https://github.com/xqcherry/Codex-WebUI/releases/latest/download/compose.yaml -o compose.yaml
docker compose pull
docker compose run --rm --entrypoint codex codex-webui login --device-auth
docker compose up -d
docker compose exec codex-webui node apps/bff/open.mts --link
```

打开命令输出的本机链接。默认端口 `43101`，可在 `.env` 中设置 `CODEX_WEBUI_PORT`。

## 界面截图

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

---

[Docker 部署](docs/docker.md) · [安装与维护](docs/installation.md) · [MIT 许可证](LICENSE)
