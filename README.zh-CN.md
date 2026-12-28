<h1 align="center">Codex Web UI</h1>

<div align="center">

[English](README.md) | **简体中文**

**把本机的 Codex CLI 带进浏览器**<br>
复用已有的登录、配置和会话，随时在终端与浏览器之间切换

[![最新正式版](docs/release.svg)](https://github.com/xqcherry/Codex-WebUI/releases/latest)
[![服务端平台：Linux x64 / ARM64](https://img.shields.io/badge/server-Linux%20x64%20%2F%20ARM64-2563eb?logo=linux&logoColor=white)](#快速开始)
[![MIT 许可证](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

[快速开始](#快速开始) · [导览](#一分钟了解) · [功能](docs/features.md) · [隐私](docs/privacy.md) · [更新日志](CHANGELOG.md)

[![浏览器里的 Codex 对话与 Git 差异（回环模型示例，使用预置差异）](docs/screenshots/hero.png)](docs/screenshots/panorama.png)<br>
<sub>项目、对话与代码变更，尽在同一个工作区</sub>

</div>

---

<p align="center">
  <a href="https://origintech.live/products/codex-webui"><img src="https://origintech.live/badge.svg" alt="Featured on Origin Tech" width="150" height="33"></a><br>
  <sub>❤️ 感谢 <a href="https://origintech.live">Origin Tech</a> 将 Codex Web UI 收录至开发者工具目录。</sub>
</p>

---

## 一分钟了解

给仪表盘加个深色模式，从终端里的一个问题开始。

1. **接着聊。** 在 Codex CLI 里讨论方案，交接后在网页打开同一条会话，要求「只改 theme.js，记住用户的选择，然后运行测试」。
2. **审查修改。** 打开 Git 面板，检查主题切换和本地存储逻辑，只暂存这一个差异块。
3. **验证结果。** 切换到深色模式，刷新仪表盘确认设置仍然保留。手机上也能查看这条会话。
4. **回到终端。** [交还写入权](docs/privacy.md)，用 `codex resume` 继续这条会话。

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

## 四种用法

- **本机开发**：在对话旁打开文件，编辑后直接运行项目测试。在侧边栏右键点击文件可复制路径或下载文件。
- **远程开发**：通过 SSH 转发到 Linux 服务器，不必在笔记本上再克隆一份仓库。
- **手机跟进**：手机建立隧道后，查看任务、回复问题、处理审批或审查差异。
- **并行开发**：用 Git 工作树分开不同分支，在任务中心查看哪些会话需要你处理。

![阅读进度示例（回环模型）：电脑和手机](docs/screenshots/devices.png)

## 会话和隐私

原生安装复用同一 Linux 用户和 `CODEX_HOME` 下的 CLI 配置与历史。Docker 默认使用独立卷。自托管不等于离线推理，模型请求可能包含代码。请勿公开配对链接。[了解存储位置、写入交接与远程访问](docs/privacy.md)

**如何选择？** 偏好键盘和脚本，用 Codex CLI；习惯独立应用窗口，用桌面客户端；希望通过浏览器访问 Linux 上的项目、终端和 Git，用 Codex Web UI。这是独立开源项目，不是官方桌面客户端。

## 更多工具

可切换模型、管理权限、使用 Skills、MCP 和 54 项斜杠命令。

[项目介绍](docs/overview.md) · [功能](docs/features.md) · [命令](docs/commands.md) · [架构](docs/architecture.md) · [反馈问题](https://github.com/xqcherry/Codex-WebUI/issues)

<details>
<summary>更多实机截图</summary>

以下截图来自阅读进度示例，使用回环模型和预置差异。

![Git diff](docs/screenshots/git-detail.png)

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

</details>

---

[Docker 部署](docs/docker.md) · [安装与维护](docs/installation.md) · [MIT 许可证](LICENSE)
