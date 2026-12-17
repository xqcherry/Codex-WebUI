# 10 · 本机 Codex CLI 能力映射

**分支范围：** dev 分支已取消全部隐藏，开放现行 54 项命令；目录选择沿用项目入口，编辑器沿用标准输入。v2.1.0 发行版仅开放[手动验收清单](11-command-acceptance.md)第一、二组（01～16），第三组起（17～57）在该发行版中隐藏。

以安装版本、原生协议及实际生效结果为准。以下是实现起点，不假定 CLI 文本命令都有同名 RPC。参考[原生协议](https://developers.openai.com/codex/app-server/)。在对应阶段记录版本、界面入口、适配方式、验证结果和剩余差异。逐项清单见 [0.177.4 本机审计](audits/cli-0.177.4.md)。

| 用户能力 | 入口及执行方式 | 初始差距 |
| --- | --- | --- |
| 创建、恢复、追问 | 新会话 → thread/start 或 thread/resume → turn/start | 0.177.4 实测首轮、追问和刷新重开后续聊通过 |
| 模型、推理 | /model 与工具栏共享 model/list，核对 turn/start 参数 | 输入区与命令共享无聚焦框浮层，保留键盘导航；CLI 0.177.4 项目默认 medium，选择 low 后原生 turn_context 已核实 |
| 推理摘要默认值 | `/config` → 账号与模型 → 推理摘要设置；原生 `config/read`、`config/batchWrite` | 支持继承、自动、简洁、详细或不请求，区分用户默认与授权项目实际值。隔离真实 CLI 核对模型请求，不读取原始推理内容 |
| Fast 服务档位 | `/fast` 与模型旁闪电共用档位面板（支持时标准空心、快速实心）；默认模型与权限保存 `service_tier` | 打开时选中当前会话已应用值，未指定时沿用 CLI；三档说明共用固定区域，沿用 CLI 展示实际默认档位，快速说明取自模型目录；真实 CLI 回环请求验证 Fast 为 priority，标准省略档位；未验证云端加速或计费 |
| 状态、变更 | /status 概览、配置、会话；标题栏复制、刷新状态与额度、打开设置；/diff 本轮变更面板 | 原生状态、用量、权限及根目录已接通；显示项目默认和已观测轮次的区别，未观测的历史数据不猜填 |
| 计划、权限、审查、压缩、恢复 | /plan、/permissions、/review、/compact、/resume 复用实际原生能力或本地操作 | 已接入 /resume、/plan、/compact、/review（原生 review/start）；/permissions 已接本机四种交互预设及受允许的自定义 profile；默认设置可编辑命名 profile 和审批者 |
| 窗口标题 | `/title`、设置 → 通知与桌面；`config/read`、`config/batchWrite` | 通过自定义字段菜单选排并预览浏览器标签及独立窗口的字段并回读原生用户 `tui.terminal_title`；带字段或 `--clear` 是当前标签临时设置。支持 CLI 旧字段名，缺数据字段不渲染，不改原生会话名 |
| CLI 状态栏 | `/statusline`、设置 → 通知与桌面；`config/read`、`config/batchWrite` | 与标题共用字段菜单、排序和预览；仅显式配置或临时指定时在输入区下方显示按用户 `tui.status_line` 排序的实际会话、Git、模型和用量；`tui.status_line_use_colors` 控制主题色。带参只覆盖当前标签，清空不影响发送和项目入口；保留但不显示未观测字段 |
| 语法主题 | `/theme`、设置 → 外观与交互；`config/read`、`config/batchWrite` | 六张快捷卡片，可预览 JavaScript、Python、Go。GitHub Dark 仅保存在当前浏览器，不写 CLI；其余使用原生主题。支持 38 个内置配色和本机所有、非链接的 XML `.tmTheme`；浏览器即时预览、取消、确认写入用户 `tui.theme` 并回读，也可清除配置恢复自动配色。不影响整体应用深浅色。发布包包含[配色许可](third-party/syntax-themes.md) |
| CLI 警告 | `/warnings`、设置 → 本机诊断；原生警告通知 | 有界保留启动与运行诊断，当前会话只显示匹配的授权范围；重复诊断合并并保留次数，跨原生重连可查看。列表可展开，单项菜单复制只包含脱敏文字，隐藏和恢复仅影响当前浏览器标签 |
| Goal | `/goal [<objective>\|clear\|edit\|pause\|resume]`；原生 `thread/goal/{get,set,clear}` 及 updated/cleared 通知 | 已接 WebUI；隔离 Chromium + 真实 CLI 验证创建、暂停、编辑目标、恢复、原生续跑、完成和清除 |
| Review 审查目标 | `/review` 调用独立只读原生 `review/start` | 已验证未提交改动、基准分支、指定提交及自定义要求；支持搜索分支、已加载提交及 SHA；基准或 HEAD 移动后需刷新确认，不会改工作树 |
| 追加、停止、审批、问题 | 任务控件绑定真实轮次和待办请求 | 已验证排队、停止、刷新、手动继续、拒绝与单次批准、问题回答 |
| Skills、MCP、附件 | 命令、补全及设置共用目录和能力查询 | 已接入 @ 路径、$ 技能及 /skills 参数；本机 CLI 请求已核验路径、技能正文。已接入项目目录安装、原生技能启停、HTTP MCP 配置、显式握手和可展开工具清单 |
| 提供商、登录、配置、Hooks | 图形设置 → 本机支持的配置及认证通道 | 已显示生效提供商和模型，接通原生浏览器登录与取消；已核验全局/项目默认配置、恢复、AGENTS.md、hooks/list 和 plugin/installed 启停。查看 Hook 详情与启停不改变信任；项目 `.codex/hooks.json` 与用户 `CODEX_HOME/hooks.json` 中的非托管条目可核对命令、单独确认或撤销其信任。安装器负责 CLI 更新，设置检查安装版本、协议并空闲重载 |
| 本机插件市场 | `/plugins`、设置 → 技能与扩展 → 插件市场；`plugin/list`、`plugin/read`、`plugin/install`、`plugin/uninstall` | 浏览 CLI 已配置的[用户级本机市场](https://developers.openai.com/plugins/build/plugins#install-a-local-plugin-manually)，搜索并查看插件详情。安装和卸载需确认并回读，受管插件不可从本页变更；受信项目市场可[设置项目启停覆盖](https://developers.openai.com/plugins/build/plugins#enable-or-disable-a-plugin-for-a-repo)或恢复继承，不写用户配置，不替代在线目录或应用连接流程 |
| 本机市场来源 | `/plugins` → 管理市场来源；`marketplace/add`、`marketplace/remove` | 选择主目录下已有 `.agents/plugins/marketplace.json` 的本机市场，预览并确认登记或移除；保留原目录，移除前拦截已安装或仍引用该来源的插件。对应 [CLI 来源管理](https://developers.openai.com/plugins/build/plugins#add-a-marketplace-from-the-cli)，Git 和在线来源另行验收 |
| 退出 Codex 账号 | `/logout`、设置 → 账号与模型 → 确认 → `account/logout` 和 `account/read` | 仅在 WebUI 原生任务空闲时执行。保留项目、历史、当前标签页草稿和 WebUI 配对；与锁定 WebUI 独立 |
| 终端、文件、Git、Worktree | 本地服务执行，不依赖模型代操作 | 已接入独立 PTY、文件读写和选区发送；Git 已支持同步、提交、分支及冲突处理，Worktree 关联真实目录与独立索引，支持并行任务及转移最新提交 |
| CLI 实验选项 | `/experimental`、设置 → 技能与扩展；`experimentalFeature/list` | 按可调整和策略管理分组搜索，展示原生 beta 项；保存到 CLI 用户配置，需确认并回读，过期或受管理选项不写入，不自动重启 |
| 本机记忆 | `/memories`、设置 → 技能与扩展；`config/batchWrite`、`thread/memoryMode/set`、`memory/reset` | 显示各开关配置来源，首次启用需确认；使用从下次新建会话起生效，生成设置可同时更新当前未归档会话。保留受管或项目覆盖。清空是本机配置级操作，核对原生状态及记忆目录，保留历史和项目文件 |
| 工作树 | `/worktree` → 工作树清单、创建表单、操作预览 | 按分支或路径搜索，区分当前与其他目录，折叠初始化与关联会话；保留 Git 状态、终端和草稿移除保护 |
| 任务动态 | `/tasks` → 实时轮次、审批和未读结果 | 待处理优先，支持子代理跳转、标为已读及进入任务中心 |
| Agent 任务中心 | `/agents`、侧栏；`thread/list` 与 `thread/read` | 无匹配时居中显示，支持清除筛选；刷新时保留列表，详情底栏常驻打开对话和工作树，重命名等收纳于更多操作。已加载范围内按项目筛选、按更新时间或名称排序；按项目、目录、状态或已观测模型分组；搜索、打开、新建、停止 WebUI 发起的轮次、归档。支持原生重命名、从末尾创建会话分支、所选项目工作树预览及确认入口；只列获授权的本机项目，多服务器与其他动作待对照 |
| MCP 服务清单 | `/mcp` → `mcpServerStatus/list` 的工具与认证摘要；`/mcp verbose` → 原生完整目录 | 支持当前授权会话与 CLI 全局两种范围。仅发现服务、工具与资源，不调用工具、不下载资源、不改配置 |
| 会话恢复 | `/resume` → 会话列表 | 默认不列命令；输入 `>` 按需查找，前六项可展开 |
| 查找与输入历史 | `/find`、`/history` | 查找仅高亮结果，跳转不框选消息；输入历史可键盘选择回填，不发送 |
| 复制回复 | `/copy` → 当前会话最近已结束的原生回复 → 浏览器剪贴板 | 预览后按原始顺序选择完整 Markdown、围栏代码块或外层引文；不启动模型回合 |
| 导出对话 | `/export`、会话菜单 → 原生历史分页 → 剪贴板或指定文件名下载 | 显示文件信息与读取进度，两种出口共用 Markdown 正文；不包括工具记录、审批、草稿与可识别附件内容 |
| 原生预设 | `/presets`、侧栏 → `config/read` / `config/batchWrite` | 0–9 用户槽位，新建优先空槽，覆盖前可对照原内容，按命令分类和搜索，预览后使用 CLI 版本保护写入并回读；数字调用按 WebUI 已支持命令/发送规则执行，不附带当前草稿附件。当前模型、推理强度和服务档位可生成原生 `/model` 命令并按会话调用；当前权限也可生成原生 `/permissions` 命令（profile、完整 granular/常规审批策略和审批者），经会话确认、原生回读后执行。标题和状态栏可按当前字段顺序、空布局及配色生成原生命令，召回仅修改当前标签 |
| 生成项目指令 | `/init` → 原生独立只读轮次 → 核对历史预览 → 确认创建 | 不修改已存在的 `AGENTS.md` 或 `AGENTS.override.md`，也不带入原会话的未发送草稿；创建时原子检查目标仍不存在 |
| 摘要当前对话 | `/recap` → 原生临时只读轮次 → 摘要与可选下一步 | 只取近期消息正文，排除工具记录、附件和草稿；Markdown 阅读、复制、重新生成与取消，不追加或压缩源历史 |
| 临时旁问 | `/side` / `/btw` → 原生临时 `thread/fork` → 独立问题、追问和停止 | 分段切换临时与保存旁问，独立滚动和输入；沿用原生来源上下文但加旁问边界；支持附件、返回主对话再打开。临时会话不落盘，不发送主输入区未提交内容 |
| 已保存旁问 | `/side` → 已保存旁问；`thread/fork.attachToSource`、`thread/list.attachedToThreadId`、原生分页与恢复 | 原生侧聊独立保存、刷新续聊，不进入普通会话列表；仅在验证主线程关系和旁问检查点后操作，确认后只删除所选旁问 |
| 永久删除会话 | `/delete`、会话菜单 → `thread/list`、`thread/read`、`thread/delete` | 已授权本机会话（含归档）；预览级联的已保存旁问和子代理，明确确认后检查原生清单和历史文件。保留依赖其历史的独立分支及原会话，不改项目文件 |
| 项目迁移 | `/import`、设置 → 项目迁移；`externalAgentConfig/detect`、`externalAgentConfig/import` | 按来源卡片、扫描、分类选择、预览、结果分步操作。隔离 CLI 转换 Claude Code / Cursor 项目指令、技能、命令、子代理和 Hooks；项目设置及 MCP 仅补缺失值并保留注释。迁移预览隐藏凭据，MCP 默认停用；Hooks 按事件导入，保留现有目标，CLI 回读校验仍未信任 |
| 用户设置迁移 | `/import` → 用户设置迁移；`externalAgentConfig/detect`、`externalAgentConfig/import`、`config/read` | 从 Claude Code / Cursor 用户目录隔离转换设置及 MCP。用户 `config.toml` 只补缺失项、保留注释；拒绝把项目 MCP 导成全局，预览隐藏凭据，CLI 回读用户层和实际生效配置，MCP 默认停用 |
| 用户指令及能力文件迁移 | `/import` → 用户设置迁移；原生发现和转换、`skills/list` | CLI 支持迁移 Claude Code 用户指令及 Claude Code / Cursor 用户技能、命令与子代理。技能和命令写到 `CODEX_HOME` 上级的 `.agents/skills`，子代理写到 `CODEX_HOME/agents`；Claude 同步技能保留目录层级。逐项预览，不替换已有文件或覆盖指令 |
| 用户 Hooks 迁移 | `/import` → 用户设置迁移；`hooks/list`、`/hooks` → 全局 | Claude Code / Cursor 按事件预览，原生转换用户 `hooks.json` 并复制所需脚本目录；已有目标保留，回读确认未信任。可在 Hooks 页另行确认或撤销用户级信任 |
| 项目记忆迁移 | `/import` → 项目记忆迁移；`externalAgentConfig/import`、`externalAgentConfig/import/readHistories` | CLI 0.177.4 的此路径仅支持 Claude Code Markdown 记忆。隔离验证资源归属当前授权项目；预览文件清单，更新前备份已有外部记忆副本，确认后写入原生记忆工作区并入整合队列。只在迁移进程开启原生迁移开关，不改变长期记忆设置或导入会话 |
| 历史会话迁移 | `/import` → 历史会话迁移；`externalAgentConfig/detect`、`externalAgentConfig/import`、`externalAgentConfig/import/readHistories` | Claude Code / Cursor 按当前已授权目录扫描、分项预览和确认。原生去重；只把可验证的后续源记录追加到原导入线程，不覆盖已分叉的历史。原生导入台账、完成记录和本机线程共同确认后才可在网页打开续聊 |
| 用户插件迁移 | 设置 → 技能与扩展 → 用户插件迁移；`externalAgentConfig/detect`、`externalAgentConfig/import`、`plugin/installed` | 从 Claude Code / Cursor 用户目录扫描，逐个预览市场及安装位置，明确确认安装并启用；不接受项目插件来源，原生结果及已安装状态均须核对。未覆盖一般市场搜索、任意插件安装和卸载 |
| 子代理 | `/subagents`、会话菜单；按父线程查询原生后代和历史 | 桌面分栏、窄屏列表与详情切换，按代理保留草稿。已验证层级导航、只读追问、停止自发轮次及重启恢复。子代理不进入普通会话列表，校验父链、项目和本地环境 |
| 原生后台终端 | 当前会话 `/ps`、`/stop` → `thread/backgroundTerminals/{list,terminate,clean}` | 0.177.4、0.178.0 经过实验协议探测；单项停止与全部停止均核对清单版本，`/stop` 直接展示确认清单。原生清单不提供历史输出，不用独立 PTY 代替 |
| 自动化和后台任务 | `/automations` 本地调度并关联原生线程 | 编辑校验原计划快照，保留暂停状态与历史； 已接入运行记录、收件箱和提醒，重启不重复提交 |

原生服务缺少能力时优先提供本地等效工作流。明确说明不可用原因，保留缺口，禁止伪造成功或默默改变模型、权限及工作目录。

### Plan 协议例外（2026-12-15）

仅 0.177.4 在 initialize 声明 experimentalApi，核对 collaborationMode/list 同时返回 plan、default 后开放切换。turn/start.collaborationMode.settings 传入模型、强度和 null developer_instructions，明确切回 default；其他版本保持稳定协议。

`/plan <提示语>` 可直接提交原生 Plan 回合，保留多行提示和附件，拒绝后保留原草稿；不带参数仍切换模式。只读选项在 thread/start 或 thread/resume 请求 read-only，并在发起轮次前核对沙箱。当时只实现只读覆盖；当前权限选项以本页后面的 Permissions 接入记录为准。

确认「在新会话实施计划」时，服务从原生历史重新读取最新已完成的计划，拒绝已变化的预览。确认后调用 `thread/prepareApprovedPlan`，用 CLI 返回的首轮提示在同项目新会话的默认协作模式启动；原始聊天上下文和草稿不随计划转移，不继承单次完全访问确认。隔离验证见 `node tests/plan-approval-browser.mjs`。

`node tests/modes.mjs` 使用隔离配置、真实浏览器和 CLI、本地回环模型，核对两轮原生 turn_context（模式、模型、强度、只读沙箱）及模型请求内文件路径和技能正文。非云端推理效果测试。

### 轮次队列与压缩（2026-12-15）

仅 CLI 0.177.4 使用上述实验握手开放 thread/queue/{add,list,delete,start}。追加指导仍走 turn/steer；队列由 CLI 在本轮成功后自动消费，中断后须手动继续，Web 不重发消息。浏览器只读取当前项目已授权线程的队列预览。稳定协议另行探测 thread/compact/start，压缩须确认，轮次 ID 取自原生开始事件。


## 0.177.4 补批核对

- 在独立终端和临时配置实测 `/permissions`：Ask for approval、Approve for me、Full Access、Read Only，另显示已配置的自定义 profile。Full Access 二次确认包含「Apply full access for this session」和取消；原配置未修改。
- `permissionProfile/list` 返回 profile ID、描述和 `allowed`。默认可发现 `:read-only`、`:workspace`、`:danger-full-access`；同一 workspace profile 的人工审批与原生自动审批是不同菜单选项，不能只按 profile ID 生成全套选择器。显式传 `thread/start.permissions` 需协商 `experimentalApi`；成功后回读 `activePermissionProfile.id`，不能只判断旧 `sandbox.type`。隔离 RPC 已核对工作区 `on-request` 分别搭配 `user` 与 `auto_review`、完全访问搭配 `never`，返回值保持所选策略和审批者。
- `/goal` 空状态显示命令用法。普通原生协议可读、设、清目标；显式用户变更带 `origin: "user"`。第一批协议回归覆盖编辑、暂停、恢复状态和通知；Goal 接入后的执行验证见下。
- 复验：`node tests/native-parity.mjs`。这是第一批协议基线，尚未完成其他命令或功能开关的全量盘点。


### Permissions 交互接入

- `/permissions` 与输入区共用选择器。说明随选项常驻，完全访问、自定义配置与命令预设在同一弹窗内单独确认。点击应用只更改当前对话的发轮权限；选「沿用 CLI」可恢复项目默认。切换时读回原生 profile、审批策略和审批者，显示在运行状态中。自定义名称、说明及是否可选由 CLI 返回，不从浏览器接收任意权限参数。
- 设置页可预览、保存并回读全局/项目默认 profile 和审批者，也可清除本层覆盖以继承，现有只读/拒绝额外授权保存不变。默认审阅者用于后续 WebUI 交互轮次；完全访问仍须在 WebUI 对话显式确认。
- 交互选择不写配置文件，刷新或重开页面后不自动重复使用已确认的放宽选项。独立审查、自动化沿用各自只读路径。


### Goal 交互接入

- `/goal <目标>` 创建并启动；空命令打开面板，`edit`、`pause`、`resume`、`clear` 分别进入编辑、暂停、继续和清除确认。会话标题下方单行显示状态和目标摘要；详情显示完整正文和运行时长，编辑、清除确认在同一窗口内切换。已有目标时输入新正文先进入编辑，不直接覆盖。
- 目标存储、指标和续跑由 CLI 处理；WebUI 仅提交一次原生状态变更，接收回合事件并沿用审批和停止机制。暂停阻止后续回合，不冒充中断当前回合。应用服务重启后从历史读取目标，不自动重放写请求。
- 隔离回归 `tests/goals-browser.mjs` 使用真实 CLI 和本地模型响应夹具，覆盖暂停后重启服务、重开历史、续跑和清除后刷新；不代表所有模型的实际目标能力已实测。
