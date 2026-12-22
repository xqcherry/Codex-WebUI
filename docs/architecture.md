# 技术架构

[English](architecture.en.md) · **简体中文**

Codex Web UI 由浏览器前端、本机 Web 服务和 Codex CLI 组成。对话和模型调用由 CLI 执行；文件、Git 和交互式终端由本机服务直接处理。

```mermaid
flowchart TD
    Browser["浏览器 · React"] -->|HTTP 请求| BFF["本机服务 · Fastify"]
    BFF -->|事件流与响应| Browser
    BFF <-->|标准输入输出| CLI["Codex CLI · app-server"]
    CLI <-->|模型请求与回复| Provider["配置的模型提供商"]
    CLI <-->|原生配置与会话| Home["CODEX_HOME"]
    BFF <-->|项目列表与偏好| WebData["CODEX_HOME/webui"]
    BFF <-->|文件与 Git| Repo["项目工作区"]
    BFF <-->|node-pty| Shell["交互式终端"]
    CLI -->|在授权范围内执行任务| Repo
```

## 组件分工

| 组件 | 主要技术 | 职责 |
| --- | --- | --- |
| `apps/web` | React、TypeScript、Vite、xterm.js | 展示会话和变更，处理草稿、命令选择、审批交互与终端显示。 |
| `apps/bff` | Node.js、Fastify、Zod、node-pty | 提供静态页面和同源接口，校验请求与项目路径，管理 CLI 进程、事件流和本机工具。 |
| `packages/protocol` | TypeScript | 共享协议类型、字段解析规则和服务端报告的能力状态。 |

## 一条消息如何完成

1. **连接**：本机服务启动 `codex app-server --stdio`，核对数据目录并逐项检查协议和配置能力。浏览器通过访问链接配对，获取网页会话。模型提供商的登录由 CLI 管理。
2. **提交**：浏览器向 `/api/v1/action` 提交消息。本机服务核对项目和会话，调用 `thread/start` 或 `thread/resume`，再通过 `turn/start` 启动本轮执行。
3. **反馈**：服务把 CLI 通知转成事件，通过 `/api/v1/events` 的 `text/event-stream` 响应传回页面。需要审批或补充输入时，用户的答复经 `/api/v1/answer` 返回。
4. **恢复**：短暂断线后，客户端可用事件代次和序号请求补发。若服务已重启或事件超出缓存窗口，服务返回当前状态快照。重新打开对话时，页面从原生历史读取消息，不依赖事件缓存保存全文。

每次连接或重连时，服务检查 RPC 参数和响应结构，读取当前配置，并在临时的 `HOME` 和 `CODEX_HOME` 中验证配置写入、版本冲突和回读。探测不会改写用户配置。浏览器使用服务报告的能力状态；执行操作时，服务还会核对当前策略和实际返回值。

上述接口用于 Web UI 内部通信。斜杠命令是界面入口，不一定对应同名的 CLI 方法。例如，`/density` 调整浏览器显示间距，`/diff` 打开变更视图。

启用聊天模式并选择「聊天」时，服务通过 `turn/start` 的 `additionalContext` 传递仅适用于本轮的表达偏好，不改写用户消息，也不额外请求模型。切回工作后不再添加该偏好；先前轮次的上下文仍属于原生历史。`CODEX_HOME/webui/expressions.json` 只保存偏好、会话选择和轮次展示标记，不保存消息正文。

## 数据与权限边界

- **浏览器**保存语言、明暗主题、显示间距等界面偏好。清除站点数据与删除原生对话是不同操作。
- **本机服务**默认监听 `127.0.0.1:43101`，检查 Host、Origin、会话和页面凭据。配对链接可授予工作区访问权，不应写入日志或公开分享。
- **Codex CLI** 使用 `CODEX_HOME` 管理原生历史和配置。Web UI 自有数据位于该目录的 `webui/` 子目录。同一数据目录只运行一个 Web UI 实例。
- **只读预览目录**独立于项目，授权保存在服务端的 `CODEX_HOME/webui/preview-roots.json`，同一实例的已配对设备共享。每次预览都核对目录身份；此授权不授予项目、编辑、下载或终端权限，也不会将内容发送给模型。
- **项目与终端**使用服务所在主机或容器的文件系统。模型的审批策略不等同于交互式终端权限；手动执行的命令使用服务账号的系统权限。

远程访问使用 [SSH 端口转发](installation.md#访问与数据)。容器的目录映射、持久化与隔离限制见 [Docker 部署](docker.md)。
