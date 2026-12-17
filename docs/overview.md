# Codex Web UI 是什么？

[English](overview.en.md) · **简体中文**

Codex Web UI 是面向 Linux 的开源浏览器客户端。它把 Codex 对话、项目文件、终端和 Git 放在同一个工作区。浏览器负责交互，运行项目的机器负责执行任务。

![项目侧栏、对话和输入区](screenshots/workspace.png)

## 什么时候适合用它？

- **本机开发**：复用已有的 Codex CLI 登录和会话，在浏览器里查看修改、运行测试、分块暂存。
- **远程开发**：把服务装在项目所在的 Linux 主机上，通过 SSH 端口转发访问。文件和终端留在远端，不需要把仓库复制到浏览器所在的电脑。
- **并行开发**：在不同 Git 工作树中处理不同分支，通过任务中心查看哪些对话还在运行、哪些需要回复。

## 与 Codex CLI 的关系

Web UI 使用 Codex CLI 的 `app-server`，不提供独立的模型或账号。使用同一 `CODEX_HOME` 时，CLI 与 Web UI 读取同一份原生配置和会话历史。切换到容器或另一个数据目录后，需要单独登录。

本机运行不等于离线推理。模型请求仍会发往 CLI 配置的提供商。模型、权限和扩展功能取决于当前账号、CLI 版本及项目状态。

## 从哪里开始？

| 使用环境 | 安装方式 |
| --- | --- |
| Linux 桌面，已安装 Codex CLI | [桌面安装](installation.md#桌面安装) |
| 无桌面的 Linux 主机 | [用户服务与前台运行](installation.md#无桌面环境) |
| 希望把运行环境和数据与宿主机分开 | [Docker Compose](docker.md) |

安装后，先[用一个小改动走完开发流程](features.md)，或按任务查阅[斜杠命令](commands.md)。服务与数据的边界见[技术架构](architecture.md)。
