# Codex Web UI

**在浏览器中使用本机 Codex CLI，管理会话、编辑代码、审查并提交改动。**

[![GitHub Releases](https://img.shields.io/badge/GitHub-Releases-24292f?logo=github)](https://github.com/xqcherry/Codex-WebUI/releases)
[![Platform: Linux x64](https://img.shields.io/badge/platform-Linux%20x64-2563eb?logo=linux&logoColor=white)](#快速开始)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

[English](README.md) · **简体中文**

输入 `/` 查看 54 项命令。用 `/agents` 跟踪并行任务，`/worktree` 隔离分支，`/automations` 安排定时任务。

[项目介绍](docs/overview.md) · [功能指南](docs/features.md) · [命令参考](docs/commands.md) · [技术架构](docs/architecture.md)

## 快速开始

**环境要求：** Linux x86_64、Node.js 24.12+、已登录的 Codex CLI、带 PyGObject 和 GTK 3 的系统 Python 3、`flock`、`curl` 和默认浏览器。Git 功能另需 Git、bubblewrap 和非特权用户命名空间。

使用当前用户安装，无需 sudo：

```sh
(tmp=$(mktemp) && trap 'rm -f -- "$tmp"' EXIT && curl -fsSL https://github.com/xqcherry/Codex-WebUI/releases/latest/download/install-codex-webui.sh -o "$tmp" && bash "$tmp")
```

从应用菜单启动 **Codex Web UI**。切换中文：**Settings → Appearance & Interaction → Language**。

**离线安装**：从[同一版本](https://github.com/xqcherry/Codex-WebUI/releases/latest)下载压缩包、SHA-256 文件和安装脚本，在下载目录执行 `bash install-codex-webui.sh --from-dir .`。

### Docker Compose

在源码根目录执行（Linux x64、Docker Engine、Compose v2）：

```sh
cp .env.example .env    # 可选
docker compose build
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
