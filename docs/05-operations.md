# 05 · 运维、升级与回滚

> 图形启动优先使用 README 的预构建安装入口，详情见解压包根目录 `START.md`。本页也覆盖无桌面环境的部署和维护。
>
> Docker Compose 部署见 [12 · Docker Compose 部署](12-docker.md)。

[总览](../README.md) · [安全边界](03-security.md) · [发布验收](04-delivery.md)

### 当前运行入口

Linux x86_64，普通用户，Node 24.12+，Codex CLI，util-linux 的 flock、系统 Python 3（/usr/bin/python3，仅标准库，用于 Linux 对端 UID 校验）。Git 工作区需要 /usr/bin/git 和 /usr/bin/bwrap 可用，且允许非特权用户命名空间；不满足时只关闭 Git 视图。项目预览依赖 Linux /proc/self/fd。请先在同一系统用户下完成正常的 CLI 登录。

从 [GitHub Releases](https://github.com/xqcherry/Codex-WebUI/releases) 下载同一版本的 Linux 压缩包和校验文件，不需要 pnpm。无桌面环境或希望手动部署时，在下载目录执行下列命令，把 `X.Y.Z` 换成所下载的版本号：

```sh
version=X.Y.Z
name="codex-webui-$version-linux-x64"
sha256sum -c "$name.tar.gz.sha256" &&
  dir=$(mktemp -d "$HOME/codex-webui.XXXXXXXX") &&
  tar -xzf "$name.tar.gz" -C "$dir" &&
  cd "$dir/$name" &&
  sha256sum --strict -c --quiet SHA256SUMS
```

确认校验和解压成功后，再选择以下一条启动路径：前台运行 `node apps/bff/main.mts`，或按下节配置用户级 systemd。从解压目录运行 `node apps/bff/open.mts --link` 获取本机私有访问链接。无桌面服务器可经 SSH 本地端口转发访问（浏览器使用同一端口，例如 `ssh -N -L 127.0.0.1:43101:127.0.0.1:43101 user@host`），不需要将 Web UI 监听到公网。链接等同于访问凭据，不要转发给他人。

服务与终端共用一个 Codex。按 `CODEX_BIN`（绝对路径）或 PATH 查找，systemd 生成器记录入口而不展开版本链接，推荐 `CODEX_BIN="$HOME/.local/bin/codex" node deploy/service.mjs print`。原服务若指向 nvm，按相同方式重新 install 并重启。Web UI 不复制或更新 CLI。官方独立安装使用 `codex update` 更新，重启服务后核对实际版本。

每次启动或重连均执行 --version、app-server generate-json-schema（临时目录用后删除）、stdio 初始化、版本与 CODEX_HOME 核对、thread/loaded/list 只读探测。初始失败仅提供配对和诊断；重连失败暂停原生请求。未知来源线程继续隐藏。

发行包无需安装 pnpm 或 npm 依赖。默认端口 43101；同机第二个系统用户必须选另一端口，示例见下。每人独立安装并执行自己的启动器。不要将票据复制到 URL、脚本或日志。

```sh
# 先结束前台进程；以下命令仅在希望持久部署时执行
PORT=43102 node deploy/service.mjs print
PORT=43102 node deploy/service.mjs install
systemctl --user enable --now codex-webui.service
systemctl --user status codex-webui.service
PORT=43102 node apps/bff/open.mts --link
```

升级前停止接收新任务，待界面中运行数归零后执行 `systemctl --user stop codex-webui.service`。只备份 Web UI 自有的 projects.json、preferences.json（如存在）。按上述步骤解包新目录，运行新目录的 install 和 start。回滚时停服务，回到保留的旧目录重新执行 install，保持相同 PORT 与 CODEX_HOME，执行 `systemctl --user start codex-webui.service`。卸载执行 `node deploy/service.mjs uninstall`，核实已停止后仅移除该版本解包目录。不修改原生会话、账号文件、项目和偏好。

以下保留原运行规范；当前实测以 06 为准。

## 1. 构建与交付物

- 支持 Linux 普通用户、Node.js 24、固定 pnpm 版本、已通过能力矩阵的本机 Codex CLI。Git 只作为仓库视图依赖。生产包携带前端静态资产和运行依赖，不要求运行时联网安装或下载字体。
- 规划命令：pnpm dev（同源开发）、pnpm verify（类型、检查、单测及契约）、pnpm test:e2e（隔离浏览器测试）、pnpm build（生产构建）、pnpm start（前台生产服务）、pnpm open（配对已有实例）。
- 发行包包括锁文件、构建摘要、启动能力说明、许可证清单、用户级 systemd 模板、安装与卸载步骤、故障排查和变更记录。仅包含已经复核的隔离示例截图，不包含用户配置、历史、认证或原始协议抓包。
- 默认使用当前用户 CODEX_HOME，未设置时取 HOME/.codex。应用启动时固定 CLI 绝对路径、根目录真实路径与端口，显式配置优先于启动环境，最后取默认值。相对路径、所有权冲突或多重实例直接报错；浏览器不能覆盖。

## 2. 数据生命周期

| 数据 | 位置与生命周期 | 恢复方式 |
| --- | --- | --- |
| 原生线程、索引、配置、认证 | Codex 自行维护，Web UI 卸载保留 | 由 CLI 自身管理，禁止 Web UI 改写或降级 |
| 项目注册与排序 | CODEX_HOME/webui/projects.json | 版本化、原子写、保留上一版；可从可见线程重新发现部分目录 |
| 主题、面板、非敏感偏好 | CODEX_HOME/webui/preferences.json | 版本化、原子写；损坏时明确提示并使用默认值，不覆盖原件 |
| 附件暂存 | CODEX_HOME/webui 下隔离子目录 | 引用释放后回收；重启仅清理已确认不再依赖的暂存 |
| 草稿、增量事件、待审批映射 | 浏览器或 BFF 内存 | 不备份；重连重新读取权威状态，未保存草稿可能丢失 |
| 实例锁和控制套接字 | 当前 UID 运行时目录 | 退出释放，检查现有进程后才处理残留 |
| 诊断 | 默认仅本机标准错误，服务模式可进入用户日志 | 只记录版本、阶段、错误码、耗时和随机关联号；无外送 |

偏好文件权限 0600，目录 0700。同目录临时文件写入、同步后原子替换，单实例串行写入。未知更高格式版本只读，不能静默重置。诊断不含路径、标题、输入、输出、附件、原始 ID 或访问凭据。

## 3. 启动、运行与停止

1. 安装前检查 Node、CLI 版本、用户 UID、真实路径、访问权限、磁盘可用性、端口与原生配置。报告问题而不是自动重装 CLI、改权限或重写 config.toml。
2. 前台方式启动并配对，确认本机空间与预期路径，试读一条已知线程。首次升级或新机器先在隔离空间验证，再接入已有 CODEX_HOME。
3. 可选安装用户级服务，不以 root 运行。指定明确的 Node、Codex 和工作目录，不依赖交互 shell 的 nvm 初始化；限制重启频率。服务不自动弹浏览器，由当前用户执行打开入口。
4. 浏览器退出不停止服务。用户注销是否结束任务由系统用户服务生命周期决定，不默认开启驻留。支持手动锁定及注销浏览器会话，不触发 CLI 账号退出。
5. 停止服务前展示活动任务与待审批数，停止接收新写入。交互式停止默认等待或由用户明确取消；服务收到终止信号后最多等待 30 秒，必要时请求中断并标记未知状态。只回收本进程树，不终止独立 CLI。下次启动先对账。

## 4. 版本兼容与回滚

应用升级与 Codex CLI 升级分开进行。保留当前和上一份已验证应用发行包，记录各自实测的 CLI 版本及偏好格式。

| 条件 | 行为 |
| --- | --- |
| 版本可识别、稳定协议和实时握手均通过 | 开放已验证功能 |
| 版本不可识别、必要能力缺失或存储不可确认 | 仅显示本机诊断，不请求历史，不写入 |
| 更新后发生历史、权限或执行异常 | 立即停止新写入，保留脱敏证据，回滚应用并复核 CLI |

升级步骤：冻结写入并排空运行任务 → 备份 Web UI 自有偏好 → 在隔离空间验证新版本与真实 CLI → 切换发行目录 → 验证身份、历史、配对、审批和事件流 → 恢复写入。CLI 更新另跑 M0、兼容测试与端到端测试；如涉及原生格式迁移，先按 Codex 支持方式安排独立备份和恢复演练。

回滚步骤：停新服务 → 选回与当前 CLI 兼容的上一发行包 → 仅在格式不兼容时恢复自有偏好并保留新版副本 → 重新配对 → 只读核对升级前后线程 → 在隔离空间验证写入。无兼容组合时保留 CLI 独立使用，禁止盲目降级 CLI、覆盖原生目录或回放旧消息。

## 5. 运维观察与排障

| 症状 | 排查顺序 | 禁止动作 |
| --- | --- | --- |
| 列表为空 | UID、实际 CODEX_HOME、版本、过滤条件、归档、来源资格、原生列表可见性 | 自动清库或导入桌面记录 |
| 线程只读 | 外部 CLI 占用、原生权限、工作路径有效性、能力矩阵 | 删除原生锁、强抢线程 |
| 无法继续 | 判断上次发送是否已落盘，再查认证、模型、额度、网络与运行状态 | 自动重复提交 |
| 配对失败 | 端口归属、票据寿命、浏览器来源、会话过期、实例换代 | 关闭认证、开放公网 |
| 无法预览 | 项目是否授权、文件类型与大小、链接及权限、Git 是否可用 | 放开整个 HOME |
| 进程反复退出 | 查本地错误码、版本和资源，停止自动重启后人工诊断 | 保存原始会话或上传日志 |

本地诊断页提供版本、能力、连接代次、最后一次同步时间、在途请求数、重连次数和失败类别。默认不启用外部遥测。发布后首轮检查真实使用中的重连、锁冲突和历史差异，发现阻断问题即执行上节流程。

卸载默认只停用并删除本应用服务、发行文件和运行时资源；用户另行确认后才清理本应用偏好和无引用暂存。绝不递归删除 CODEX_HOME、项目文件、原生历史或认证。卸载后以独立 CLI 恢复隔离测试线程作为退出验收。

## 开发版部署

开发分支的源码实例与正式版严格分开，避免端口、实例锁、会话和偏好混用。

| 项目 | 开发版（dev） | 正式版 |
| --- | --- | --- |
| 运行目录 | 源码仓库根目录 | 发行包解压目录 |
| 监听 | `127.0.0.1:43103` | `127.0.0.1:43101`（示例） |
| CODEX_HOME | `~/.codex-webui-dev` | `~/.codex` |
| 用户服务 | `codex-webui-dev.service` | `codex-webui.service` |

默认值可用 `CODEX_WEBUI_DEV_PORT` 和 `CODEX_WEBUI_DEV_HOME` 覆盖。开发版只在回环地址提供访问，不接入正式版网关或公网域名；远程使用 SSH 转发，例如 `ssh -N -L 127.0.0.1:43103:127.0.0.1:43103 user@host`。

首次准备并前台启动：

```sh
pnpm install --frozen-lockfile
pnpm build
mkdir -p -m 700 "$HOME/.codex-webui-dev"
CODEX_HOME="$HOME/.codex-webui-dev" codex login --device-auth
pnpm dev:instance
```

另开终端执行 `pnpm dev:open`，打开输出的本机链接。`pnpm dev:instance` 先构建再以 `--watch` 前台运行 BFF，适合边改边测。

后台用户服务：

```sh
pnpm dev:service:install
systemctl --user enable --now codex-webui-dev.service
systemctl --user status codex-webui-dev.service --no-pager
pnpm dev:open
```

`pnpm dev:service:install` 构建前端、创建 0700 的 CODEX_HOME，并生成 `~/.config/systemd/user/codex-webui-dev.service`，描述为 Codex Web UI (dev)。更新后执行 `pnpm build` 和 `systemctl --user restart codex-webui-dev.service`。前台与后台开发实例不能同时运行；同一 CODEX_HOME 只允许一个实例。`pnpm dev:service:uninstall` 只卸载用户服务，保留数据目录和正式版服务。

开发版使用独立 CODEX_HOME，不复制、不共享正式版的会话、项目和偏好。不要用默认的 `pnpm start`、`pnpm dev` 或 `pnpm open`（43101 与 `~/.codex`）与正式版并行。

如果手动迁移了 `config.toml`，同时检查其中引用的文件。例如，相对的 `model_instructions_file` 随配置位置解析，单独复制 TOML 可能导致发送前读取配置失败。需要保留自定义指令时，把对应文件放到开发实例的配置所引用的位置；不需要时，只移除开发实例中的这项设置。WebUI 会提示该字段，不在页面上显示原生错误中的本机路径。
