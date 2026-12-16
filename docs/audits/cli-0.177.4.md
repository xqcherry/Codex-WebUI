# Codex CLI 0.177.4 · 本机能力审计

依据：[CLI 命令参考](https://developers.openai.com/codex/cli/slash-commands/)、[App Server 协议](https://developers.openai.com/codex/app-server/)、本机隔离运行、当前 WebUI 路由与对应测试。文档可能涵盖不同 CLI 版本、平台或账号选项；本表不把参考文档等同于安装版实测。

- 复现：`node scripts/audit-cli.mjs`（需本机 Codex、tmux）。脚本在独立临时 HOME 内读取 `--help`、`features list`、原生协议，并在真实 TUI 补全菜单逐项滚动；模型端点是本机无服务地址，不发起模型回合。
- [原始清单](cli-0.177.4.inventory.json)包含 25 个顶级子命令、54 个默认可见斜杠项、249 个功能开关、110 个稳定 RPC 与 84 个仅在实验 schema 可见的 RPC。对照实验禁用 `goals` 和 `fast_mode`，同时启用 `tui_workspace` 与 `multi_agent_v2`，菜单减少 `/goal` 和 `/fast`；不代表其他账号、项目和平台的组合都被验证。
- 「已验证」表示已有原生或 WebUI 对应工作流且有针对性证据，不表示 UI 逐项相同；「部分实现」明确差异；「未实现」不把手动 CLI 或未验证等效项算完成；「外部阻塞」只在可说明缺少的依赖时使用；「不适用」用于终端/平台专用行为。测试引用是证据位置，不表示本批重跑每个测试。

## 默认可见斜杠项

| CLI 命令 | 状态 | WebUI 入口或证据 | 原生接口 / 剩余差距 |
| --- | --- | --- | --- |
| `/agents` | 部分实现 | /agents、侧栏任务中心；tests/agent-tasks-browser.mjs 与 tests/m0/storage.py | 本机跨项目搜索、四类分组、筛选、详情、打开、恢复历史入口、新建、停止 WebUI 发起的轮次、归档已接入。任务详情新增原生重命名、从末尾创建会话分支及所选项目工作树入口；丢失回执只查询、不重发。可预览并确认原生删除选中会话，保护该会话与关联会话的草稿；不切换其他当前会话。多服务器、原生隐藏和固定直达动作仍待验收 |
| `/approve` | 未实现 | 现有按钮只处理正在等待的审批 | thread/approveGuardianDeniedAction 是另一个操作，不能用一次批准冒充 |
| `/archive` | 已验证 | /archive、会话菜单归档/恢复；tests/modes.mjs | thread/archive 与 thread/unarchive |
| `/cd` | 已验证 | /cd、项目选择器；tests/cd-browser.mjs | 隔离 TUI 实测切目录（含同目录）后下一轮属于新线程。WebUI 对绝对、相对与 ~/ 路径按授权切换，未授权须确认；不带参数打开项目选择器而不是默认授权整个主目录 |
| `/clear` | 已验证 | /clear、新对话；tests/modes.mjs | 保留旧会话，不清除浏览器历史 |
| `/compact` | 已验证 | /compact 和会话菜单；tests/modes.mjs | thread/compact/start |
| `/config` | 部分实现 | /config、设置页；tests/defaults-browser.mjs、tests/reasoning-summary-browser.mjs | 加入原生 `model_reasoning_summary` 用户默认、授权项目实际值和移除覆盖；隔离真实 CLI 验证新对话请求。外观可设置原生 `tui.session_picker_view`，紧凑、宽松和恢复默认会影响网页实际搜索／恢复列表；仍未覆盖完整原生终端配置面板 |
| `/copy` | 已验证 | /copy、消息/代码块复制；tests/copy-options.mjs、tests/copy-browser.mjs | 隔离 TUI 和真实浏览器核对完整回复、围栏代码块及外层引文的顺序和剪贴板文本；空对话、跨会话隔离、无需模型回合 |
| `/daemon` | 部分实现 | 本机服务诊断与应用启动器 | 管理的是 WebUI 服务，不是原生 daemon 各项操作 |
| `/delete` | 已验证 | /delete、会话菜单、/agents 任务详情；tests/thread-delete-browser.mjs、tests/agent-tasks-browser.mjs | thread/delete；预览已保存旁问和子代理，确认后核对原生清单和历史文件消失。独立分支依赖、活跃任务、过期确认或当前标签的目标及关联草稿阻止提交 |
| `/diff` | 已验证 | /diff、变更面板；tests/git-browser.mjs | 追加显示 Git 及轮次变更入口，具体展示不同 |
| `/exit` | 不适用 | 浏览器/窗口关闭与服务退出分离 | 不能把关闭标签页等同于终止本机服务 |
| `/experimental` | 已验证 | /experimental、设置 → 技能与扩展；tests/experimental-browser.mjs | 原生 beta 目录、全局配置预览保存与回读；不热重载或启用内部旗标 |
| `/export` | 已验证 | /export、会话菜单；tests/export-browser.mjs、tests/reading.mjs | 原生 TUI 验证复制完整 Markdown、默认会话文件名和另存为；WebUI 通过浏览器下载自定义文件名，两个出口共用原生分页正文并继续排除工具、审批与草稿 |
| `/fast` | 已验证 | /fast、输入区档位、默认设置；tests/fast-browser.mjs | 原生目录按模型开放；会话选择和 CLI 默认分开确认，快速请求为 priority |
| `/feedback` | 未实现 | 本机诊断 | 本地诊断不是原生反馈上传，需单独核对确认与数据范围 |
| `/fork` | 已验证 | /fork、从末尾创建分支；tests/modes.mjs | thread/fork |
| `/goal` | 已验证 | /goal；tests/goals-browser.mjs | thread/goal/get、set、clear 及更新通知；模型为本地响应夹具 |
| `/hooks` | 部分实现 | /hooks、设置 → Hooks 与扩展；tests/extensions-browser.mjs、tests/project-hooks-import-browser.mjs、tests/user-hooks-import-browser.mjs | 原生清单、详情及启停；项目 `.codex/hooks.json` 与用户 `CODEX_HOME/hooks.json` 的非托管条目可核对命令、确认或撤销原生哈希信任。其他位置的信任管理待核对 |
| `/ide` | 未实现 | 文件及选区可从 WebUI 发送 | 没有 IDE 会话和打开文件上下文桥接 |
| `/import` | 已实现主要流程 | /import、设置 → 项目迁移／用户设置迁移／项目记忆迁移／历史会话迁移；技能与扩展 → 用户插件迁移 | 项目及用户级的指令、技能、命令、子代理、设置、MCP、Hooks，以及用户插件、Claude Code 项目记忆、Claude Code / Cursor 历史会话。历史经原生导入去重，限当前授权目录，可打开并续聊；参见 tests/session-import-browser.mjs。未接入 CLI 首启自动提示或跨项目一次确认 |
| `/init` | 已验证 | /init、草稿预览、项目指令；tests/init-guide-browser.mjs、tests/instructions-browser.mjs | 原生 CLI 启动独立只读生成；复核原生历史后仅创建缺失的 AGENTS.md，已有文件在启动前跳过，预览后并发创建也不覆盖 |
| `/keymap` | 已验证原生用户配置 | /keymap、设置 → 外观与交互 → CLI 快捷键；tests/keymap-browser.mjs | 目录来自 CLI 0.177.4 的 TuiKeymap schema：12 个场景、187 个动作。隔离 TUI 校验语法和冲突，原生用户层版本化保存并回读。缺少覆盖时显示继承，不推测内置按键；不热改运行中的其他终端或浏览器的快捷键 |
| `/logout` | 已验证 | /logout、设置 → 账号与模型；tests/logout-browser.mjs | 确认后调用 account/logout，再以 account/read 核对；拒绝进行中任务，保留 WebUI 配对和历史。TUI 退出进程，WebUI 保持可浏览，不把锁定 WebUI 当成退出账号 |
| `/mcp` | 已验证 | /mcp、/mcp verbose、配置入口；tests/mcp-browser.mjs | 原生服务摘要与完整工具/资源/模板目录；当前授权会话和 CLI 全局显式区分。不调用工具或读取资源内容，不展示原始资源 URI 或配置端点 |
| `/memories` | 已验证 | /memories、设置 → 技能与扩展 → 本机记忆；tests/memories-browser.mjs | CLI 0.177.4 原生启用、使用与生成设置、当前会话的生成模式及全局记忆清空；已归档会话不改模式。项目覆盖保留，清空需单独确认 |
| `/mention` | 已验证 | @ 路径补全、文件选区；tests/modes.mjs | 等效入口不是 /mention |
| `/model` | 已验证 | /model 与工具栏；tests/model-picker-browser.mjs、tests/modes.mjs | model/list；精确模型 ID 和原生 --reasoning / --speed 参数；部分 ID 仍可搜索 |
| `/new` | 已验证 | /new、快捷键、项目新对话；tests/modes.mjs | 新对话保持项目授权 |
| `/permissions` | 已验证 | /permissions、输入区、默认权限设置；tests/modes.mjs、tests/defaults-browser.mjs | 原生 profile、审批者及 granular 策略回读；WebUI 权限命令预设仍需逐对话确认 |
| `/pets` | 未实现 | 无客户端展示 | 没有验证与原生宠物选取、隐藏及自定义互通 |
| `/plan` | 已验证 | /plan、模式面板、计划确认；tests/modes.mjs、tests/plan-command-browser.mjs、tests/plan-approval-browser.mjs | 支持切换、内联提交和附件；确认后由原生协议在同项目新会话实施，不复制原会话历史 |
| `/plugins` | 部分实现 | /plugins 插件市场、Hooks 与扩展、用户插件迁移；tests/plugin-catalog-browser.mjs、tests/extensions-browser.mjs、tests/plugin-import-browser.mjs | CLI 已配置的用户级本机市场可搜索、预览、安装和卸载，写入后核对用户配置及原生清单；保留本地启停和迁移入口。新增已授权、CLI 受信项目的本机市场浏览和项目配置启停／恢复继承（tests/project-plugin-catalog-browser.mjs）；支持登记和移除用户级本机市场来源，移除前检查引用（tests/marketplace-sources-browser.mjs）；已接通 HTTP(S) Git 来源及 GitHub 简写，单独指定 ref 和稀疏路径，确认后由 CLI 登记、更新选定市场或移除，仅移除本机副本（tests/git-marketplace-browser.mjs）；SSH 来源、在线目录、应用连接和分享仍待独立对照 |
| `/presets` | 部分实现 | /presets、侧栏；tests/presets-browser.mjs、tests/layout-presets-browser.mjs、tests/layout-presets-tui.mjs | 原生 `tui.presets.0–9` 用户槽位增删改、数字调用和互通已验；提示词与已支持的 WebUI 斜杠命令分别进入既有链路，保留草稿。已支持从当前模型、推理强度、档位与权限设置生成；权限预设经确认后回读完整策略。可从实际标题和状态栏生成原生布局预设，支持空布局及主题色，调用只改变当前标签；其他尚无 WebUI 入口的命令仍待接入 |
| `/ps` | 部分实现 | /ps、会话菜单；tests/background-terminals-browser.mjs | 原生清单已接；只显示当前回合已收到的输出，清单协议本身不返回历史输出 |
| `/pwd` | 已验证 | /pwd、/cwd、会话项目路径；tests/modes.mjs | 从已选线程或项目读取，不发模型请求 |
| `/raw` | 不适用 | Web 已分块显示消息，独立 PTY 另行渲染 | 仅 TUI 原始滚屏，不对应原生聊天数据切换 |
| `/rc` | 未实现 | WebUI 自有配对/连接 | 未接入原生远控命令，两个配对系统不是同一协议 |
| `/recap` | 已验证 | /recap、摘要卡片；tests/recap-browser.mjs | 隔离 TUI 核对结构化摘要与下一步；WebUI 使用原生临时只读轮次，支持重试和取消，不写入或压缩源历史 |
| `/rename` | 已验证 | /rename、会话菜单重命名；tests/modes.mjs | thread/name/set |
| `/resume` | 已验证 | /resume、搜索及恢复；tests/modes.mjs、tests/session-picker-browser.mjs | thread/list、thread/read、thread/resume；按 CLI 布局显示，原生按更新／创建时间分页并保留 Web 最近打开顺序，游标与排序绑定；保留键盘搜索与打开，不启动新轮次 |
| `/review` | 已验证 | /review 与 Git 侧栏；tests/review-browser.mjs | 四类目标走 review/start；校验基准引用、当前 HEAD 和提交对象，独立只读审查 |
| `/side`、`/btw` | 已验证 | 临时旁问、已保存旁问；tests/side-browser.mjs、tests/saved-side-browser.mjs | 原生临时或附属 thread/fork 与上下文边界。已保存旁问按主线程列出，重启后独立续聊，可单独确认删除。WebUI 旁问保持只读，不写入主历史 |
| `/skills` | 部分实现 | /skills、$ 补全、设置管理；tests/skills-browser.mjs、tests/plugin-catalog-browser.mjs | 原生 skills/list 的来源和 pluginId 保留在管理、对话选择及补全；插件技能由插件管理，禁止直接改写该技能启停。已验证本机用户技能及插件技能卸载回读；外部来源发现仍待逐项核对 |
| `/status` | 已验证 | /status 会话面板；tests/session-status-browser.mjs | 区分当前轮次、服务已观测的上一轮、CLI 默认配置；重启后对未观测的历史值标明未知，不回读原始 rollout |
| `/statusline` | 已验证 | /statusline、设置 → 通知与桌面 → CLI 状态栏；tests/status-line-browser.mjs | 与 CLI 共用 `tui.status_line` 和 `tui.status_line_use_colors`；从真实 Git、会话和 CLI 用量显示已知值。支持字段参数、`--clear`、`--colors`、`--no-colors` 的标签内覆盖。保留未获原生数据的字段但不显示，例如 PR、企业计费和 Daybreak |
| `/stop` | 已验证 | /stop、/ps 面板；tests/background-terminals-browser.mjs | 原生单项或批量终止，限制在当前线程；不关闭独立 PTY |
| `/subagents` | 部分实现 | /subagents、会话菜单、任务动态；tests/subagents-browser.mjs | 可在父会话内查看层级和历史并只读追问；不把子代理提升为普通会话，不接管其他客户端原生轮次 |
| `/theme` | 已验证 | /theme、设置 → 外观与交互 → 语法主题；tests/syntax-theme-browser.mjs、tests/syntax-palettes.mjs | CLI 0.177.4 的 38 个内置配色，以及本机合规的 XML TextMate 主题。影响浏览器代码块和源文件预览、保留应用深浅色；实时预览可取消，原生 `tui.theme` 写回和回读。浏览器用 Shiki，ANSI 索引用浏览器色表，不假定终端像素一致 |
| `/title` | 已验证 | /title、设置 → 通知与桌面 → 窗口标题；tests/window-title-browser.mjs | 字段顺序共享用户 `tui.terminal_title`，带参和 `--clear` 只影响当前浏览器标签，不改会话名；未观测字段保留但不显示（含 Daybreak 和企业计费） |
| `/tui` | 不适用 | Web 页面布局由产品设置管理 | 仅切换终端滚屏/全屏渲染模式 |
| `/vim` | 主要交互已验证 | /vim、设置 → 外观与交互 → Vim 输入模式；tests/vim-browser.mjs、tests/vim-tui.mjs | 当前标签开关、Normal/Insert/Replace、计数、移动、删除/更改/复制/粘贴、撤销/重做、部分文本对象及草稿搜索。与 CLI 共用 `tui.vim_mode_default`，新标签初始 Insert、显式启用进入 Normal。未复用终端全量键表、富内容寄存器及 Vim 扩展 |
| `/warnings` | 已验证 | /warnings、本机诊断；tests/warnings-browser.mjs、tests/warnings.mjs | 保留本服务收到的原生 `configWarning`、`warning`、`deprecationNotice`、`guardianWarning` 及 MCP 启动失败。按当前授权项目／主会话读取，脱敏后可复制、隐藏和恢复。跨原生重连保留，不读取其他客户端历史或导出原始日志 |
| `/worktree` | 已验证 | /worktree、工作树面板；tests/worktrees-browser.mjs、tests/modes.mjs | 复用真实 Git 工作树和独立对话 |


## 默认补全之外

- 文档列出别名 `/quit`、`/btw`、`/cwd`、`/pet`；对应 `/exit`、`/side`、`/pwd`、`/pets`，本地未把隐式别名列作默认补全项。
- `/apps`、`/daybreak`、`/usage`、`/debug-config` 未在隔离菜单观测到。当前 WebUI 有额度页和部分配置诊断，但没有 Apps 选择器或原生项目资格切换；账户/项目条件需另验。`/setup-default-sandbox` 与 `/app` 属于其他平台桌面/终端启动行为，本机 Linux 默认流程不适用。
- 已观测的 25 个顶级命令按交互类别归列：会话（`agents`、`archive`、`delete`、`fork`、`queue`、`resume`、`unarchive`）；执行/审查（`exec`、`review`、`sandbox`）；账户和扩展（`features`、`login`、`logout`、`mcp`、`plugin`）；运维（`app-server`、`completion`、`debug`、`doctor`、`exec-server`、`help`、`migrate-nfs-db`、`migrate-rollouts`、`remote-control`、`update`）。其中管理命令和 CI/非交互形式不算 WebUI 正常会话的等效入口；诊断与更新仅覆盖现有安装器/设置工作流，数据库迁移和原生远控未接入。

## 功能开关与交互覆盖

| 分组 | WebUI 现状与需补齐的验证 |
| --- | --- |
| 会话、权限与模式 | `goals`、`defer_goal_tools`、`guardian_approval`、模型推理和原生 Plan 走现有协议；已验证 Goal、权限及队列。实验握手只开放经验证版本。 |
| 推理与工具执行 | `fast_mode` 的 Fast/Standard 已验证；`ultrafast_mode` 的独立产品支持仍未验证；原生子代理导航、历史与只读追问已用 `multi_agent_v1` 测试夹具验证；`multi_agent_v2` 尚待单独验收；终端 PTY 和 CLI 的后台命令会话分别管理。 |
| 扩展和集成 | hooks、plugins、skills、MCP 有部分入口；本机记忆设置和主要导入流程已接入；Apps、工具连接器发现和语音等仍未对齐。不把由 CLI 内部执行的工具能力标为 Web 客户端提供了 UI。 |
| 全量旗标 | 原始清单按项保留成熟度和实测开关值：82 stable、7 experimental、105 under development、4 deprecated、51 removed。引擎级、已移除、内部协议与平台旗标不对应通用浏览器开关。面向用户的 beta 选项已按原生目录接入与验证保存；其余旗标不出现在实验面板。 |
| 状态与交接 | 普通回合、审批、停止、恢复、会话分支已验；/status 已聚合本次服务观测的配置与用量；供应商向导、跨客户端命令中心仍待独立验证。 |

会话和设置快捷入口已补首批。Fast、Review 目标与实验功能视图已接入，原生子代理导航已接入，会话状态、Plan 内联提交与确认后新会话实施已接入；接下来核对其余交互缺口，永久删除及历史迁移已有独立验证，外部上传与远控仍单独验收，不因标明协议方法就算交付。


后台终端输出验证（0.177.4）：隔离的实际 `exec_command` 后台进程仍在运行时，`thread/backgroundTerminals/list` 仅返回命令和进程元数据；`thread/turns/list` 与按它的 itemId 调用 `thread/items/read` 均未返回该进程的输出。后台输出仍缺少可复用的原生读取接口，不把新建独立 PTY 或让模型再调用命令当作读取现有输出。
