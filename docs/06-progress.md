# 06 · 实施记录与发布证据

[规划基线](../README.md) · [验收门槛](04-delivery.md) · [离线入口](../tests/m0/run.sh)

## M0 · 进行中，未放行 M1

**基线**：Linux x86_64、Node 24、codex-cli 0.177.4。真实 CLI 子进程、独立测试 HOME A/B、同一临时项目、独立空白 CODEX_HOME，未使用现有登录。两个空间由同一个系统 UID 运行，不能证明不同用户间安全隔离。

**复现**：运行 `tests/m0/run.sh`，需 Linux 用户级 systemd、strace、Node 24、npm 安装的 Codex CLI、Python 3 和 pexpect。入口只对临时服务禁用 IPv4 和 IPv6，每项实际检查套接字被拒后才开始。已有独立断网沙箱时可用 --already-isolated，仍须满足该检查。临时目录位于用户主目录下，避免新建 Git 仓库触发项目根信任提示；子进程 HOME 与 CODEX_HOME 均指向独立空目录。常规 TUI 探针使用 --no-daemon，另有默认 daemon 专项。配置指向无服务的本机端口，主动中断请求；没有模型替身，没有模型回复。不要把该配置复制到真实用户环境。

**本轮结果**：schema、native、origins、legacy、locks、storage、network、daemon 八组离线验证完整入口退出 0，最后输出 “Offline probes passed. This is not the M0 release gate.” 下列是分项事实，不代表整个 T 编号通过。

| 探针 | 已实测 | 仍需补证 |
| --- | --- | --- |
| schema.py | 二进制与启动器指纹；稳定 TS 817 文件、JSON Schema 333 文件，含实验的分别 998、495；稳定请求 113、另有实验请求 84；重复生成摘要一致 | 升级需重新测，不自动接受差异 |
| native.py · T01 | TUI 新建 → stdio 恢复、追加 → 重启复读；stdio 新建 → TUI 按原生 ID 恢复、追加 → 重启复读。两方向用户输入顺序准确；分页、改名、归档恢复、分支通过 | 实际成功的模型轮次、工具结果及生产 BFF 复核 |
| origins.py · T02 | 两类客户端的真实原生分支交叉测试；TS 来源策略纳入 5 项正样本，排除 3 项外部客户端分支；缺父记录拒绝。B 空间同目录列表为空，按 A 的 ID 读返回 -32600 | 同一授权身份下不同空间、真实子代理与历史缺来源样本、桌面/IDE 样本、最终 API 全路径验证 |
| legacy.py · T01/T02 | 仅测试准备阶段启用实验能力创建真实 legacy 线程，之后稳定协议读取、核对首条输入、分页及恢复 | 不同历史发行版自然产生的旧记录仍需单测 |
| native.py · T03 | 无 IP 套接字可用时可启动、列表、读取和归档恢复，不依赖可用模型 | 尚缺授权模型运行期间的联网分类，不能据此断言从未尝试联网 |
| locks.py · T04 | 活跃 TUI 与另一 app-server 分别持锁时竞争者遭 -32600，匹配 active writer 错误；并行不同 ID 有独立历史；杀死专用写进程组后可恢复且无竞争输入 | 正式服务在真实模型任务中的互斥、写入中崩溃及恢复仍需复核 |

生成物索引：[版本能力和摘要](../tests/m0/protocol-0.177.4.json)。全量协议生成文件保留在每次测试临时目录的生命周期内。变更前可用 `python3 -B tests/m0/schema.py --print` 对比；不把方法存在当作允许调用。

## 决策记录 M0-01：列表不能充当来源证明

0.177.4 的本地 thread/list 拒绝非空 originators（-32602）。同一个原生线程在冷启动列表中 threadSource 和 forkedFromId 可能为空，thread/read 才有真实值。Web 和外部 app-server 客户端均可显示为 vscode；分支还会继承原线程 originator。仅看列表会把其他客户端从 Web 发起的分支误收进来。

- 候选列表使用 currentAccountOnly=false、modelProviders=[]，只把允许的交互来源作为初筛。列表不直接返回给浏览器；展示任何摘要前按 ID 读详情，按实例校验存储与执行位置，并验证分支祖先。索引字段缺失不作为详情字段缺失的证明。
- 稳定协议 thread/start 与 thread/fork 使用显式 threadSource=codex_webui_local，客户端同名；TUI 实测 source=cli、threadSource=user。仅接受通过 [来源策略](../packages/protocol/src/origin.mts) 的记录。未标记的 vscode 记录默认不展示；未认证的元数据不是对恶意同 UID 程序的安全边界。
- 分类不能替代本地存储、环境、会话与路径检查。跨进程冷启动重新验证，不建立持久 ID 清单。实际客户端预加载和批量详情查询开销列入 T19。
- thread/items/list 的元素为包含 turnId 和 item 的条目，不能直接取顶层 id；按 turnId 与 item.id 组合去重。thread/turns/list 则有轮次自身 id。

## 第二轮证据：权限开放后

- Git：原工作目录没有 .git。从已校验的 bundle 恢复 main，保留未提交文件；规划基线 538a1d5、首批探针 10968fb 已在工作区可追溯。原 bundle 仅为首批快照，不代表后续提交。
- T01：storage.py 在默认 CLI 选择器（未指定线程 ID）找到指定 Web 线程。移除隔离测试目录中的提供商配置后，默认未登录环境仍可列出并读取已有用户消息，恢复执行则返回 -32600、provider 不再配置。恢复测试配置后可正常 resume。UI 应保留历史，并提示恢复提供商配置，不能静默更换模型。
- T02：[原生读取边界](../packages/protocol/src/local-threads.mts) 已通过真实 stdio 测试。握手目录与预期目录必须一致，详情指向本用户单链接普通文件，真实路径位于 sessions 或 archived_sessions，校验来源和分支祖先，返回字段白名单。筛选、搜索、归档及直达都复用该判定。游标只在单个实例、过滤条件及排序下有效，原生游标不外发。测试验证跨实例及更改过滤条件被拒；同 cwd 的另一独立空间不可见。
- 冷读环境：未加载线程的 environments 实测为 null；只能作为历史阅读候选，不能据此允许执行。启动或恢复后还须验证目标 ID、唯一的 local 环境、cwd 和工作区根，再执行其他沙箱与审批检查。历史资格不等同于文件访问权。
- T03：网络权限和 strace 已可用。network.py 在单独受限的 systemd 用户服务中跟踪专用 app-server 进程树，仅记录 socket / connect 计数；临时原始跟踪在私有测试目录随测随删。一次复测中，启动、读取、归档恢复、resume、请求模型、退出六段 IP socket 尝试数为 5、0、0、0、1、0；全部 IP connect 为 0，因创建 IP 套接字被系统拒绝。不能用这些数字推断启动时尝试的具体业务，也不能代替联网审计。
- T04：Web 进程持锁时真实 TUI 提示会话已被其他应用打开。竞争输入未写入。反向竞争、不同线程并发和专用进程被终止后的恢复均有离线测试。

## 决策记录 M0-02：默认 daemon 和分支来源冲突

0.177.4 的默认 TUI 通过 daemon 创建的根线程实测为 vscode / codex-tui / user，不同于 --no-daemon 的 cli / codex-tui / user。三列依次是 source、originator、threadSource。已纳入前者无父分支的根线程，不能简单排除所有 vscode。

关键例外：daemon.py 实测默认 TUI 分支和其他客户端通过独立 app-server 从同一 CLI 父线程创建的 user 标签分支，重启后同时呈现 vscode / codex-tui / user，且 forkedFromId 相同。原生 UUID 只能区分记录，不证明是哪个客户端创建。遵循 1A，当前策略对这类有歧义分支拒绝展示，不能把拒绝误收等同于“支持所有 CLI 分支”。没有启用额外 ID 库或更改原生数据。需要明确产品决策后才能确认该边界的最终验收。

## 独立联网验收（未通过）

1. 在项目目录运行 `python3 -B tests/m0/live.py prepare`，仅创建 ~/.local/state/codex-webui/m0-live 下的专用 HOME 和空白项目，重复调用不重置数据。不要把日常登录文件或历史放入此目录。
2. 用户在本机交互终端运行 `python3 -B tests/m0/live.py login`，只使用获授权测试身份。用 `python3 -B tests/m0/live.py status` 查看是否已登录。脚本不输出令牌或账号信息。
3. 独立记录冷启动、读取、鉴权、显式模型请求及重读各时间窗的联网类别。经授权后运行 `python3 -B tests/m0/live.py run-one-turn`，该步骤会消耗模型额度。只在空白无历史的专用目录创建本地线程；检查只读沙箱及执行根后，要求模型用一次命令读取随机标记，核验命令退出码、工具结果、模型答复、TUI 恢复和冷启动后的轮次一致性。出现审批请求或不符合预期时停止，不自动批准或重发。
4. 仍需另一方向的成功轮次、独立登录空间交叉验证、真实子代理和其他客户端样本、实际网络分项证据。不得提交原始日志、路径明细、认证材料或真实对话。终端和测试客户端互通不替代后续生产前端端到端复核。

**进度口径**：T01–T04 部分证据齐备但未整体验收，M1–M5、GA 尚未完成。
