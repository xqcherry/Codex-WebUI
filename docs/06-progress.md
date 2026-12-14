# 06 · 实施记录与发布证据

[规划基线](../README.md) · [验收门槛](04-delivery.md) · [离线入口](../tests/m0/run.sh)

## M0 · 进行中，未放行 M1

**基线**：Linux x86_64、Node 24、codex-cli 0.177.4。真实 CLI 子进程、独立测试 HOME A/B、同一临时项目、独立空白 CODEX_HOME，未使用现有登录。两个空间由同一个系统 UID 运行，不能证明不同用户间安全隔离。

**复现**：在禁止 IPv4 和 IPv6 套接字的隔离环境运行 `tests/m0/run.sh`，需 Node 24、npm 安装的 Codex CLI、Python 3 和 pexpect。入口会先检查网络隔离，临时数据只在工作区随机私有目录内创建，退出自动清理。TUI 使用 --no-daemon；标准 stdio 直连，不启动 Web 服务。配置指向无服务的本机端口，主动中断请求；没有模型替身，没有模型回复。不要把该配置复制到真实用户环境。

**本轮结果**：完整入口退出 0，最后输出 “Offline probes passed. This is not the M0 release gate.” 下列是分项事实，不代表整个 T 编号通过。

| 探针 | 已实测 | 仍需补证 |
| --- | --- | --- |
| schema.py | 二进制与启动器指纹；稳定 TS 817 文件、JSON Schema 333 文件，含实验的分别 998、495；稳定请求 113、另有实验请求 84；重复生成摘要一致 | 升级需重新测，不自动接受差异 |
| native.py · T01 | TUI 新建 → stdio 恢复、追加 → 重启复读；stdio 新建 → TUI 按原生 ID 恢复、追加 → 重启复读。两方向用户输入顺序准确；分页、改名、归档恢复、分支通过 | 实际成功的模型轮次、工具结果、CLI 默认选择器、默认 daemon 路径及生产 BFF 复核 |
| origins.py · T02 | 两类客户端的真实原生分支交叉测试；TS 来源策略纳入 5 项正样本，排除 3 项外部客户端分支；缺父记录拒绝。B 空间同目录列表为空，按 A 的 ID 读返回 -32600 | 同一授权身份下不同空间、真实子代理与历史缺来源样本、桌面/IDE 样本、最终 API 全路径验证 |
| legacy.py · T01/T02 | 仅测试准备阶段启用实验能力创建真实 legacy 线程，之后稳定协议读取、核对首条输入、分页及恢复 | 不同历史发行版自然产生的旧记录仍需单测 |
| native.py · T03 | 无 IP 套接字可用时可启动、列表、读取和归档恢复，不依赖可用模型 | 不能据此断言未尝试联网。strace 的 ptrace 被拒；尚缺独立外部网络观测、受控联网鉴权与最小推理验证 |
| locks.py · T04 | 活跃 TUI 与另一 app-server 分别持锁时竞争者遭 -32600，匹配 active writer 错误；并行不同 ID 有独立历史；杀死专用写进程组后可恢复且无竞争输入 | daemon 与正式服务在实际任务中的互斥、写入中崩溃及恢复仍需复核 |

生成物索引：[版本能力和摘要](../tests/m0/protocol-0.177.4.json)。全量协议生成文件保留在每次测试临时目录的生命周期内。变更前可用 `python3 -B tests/m0/schema.py --print` 对比；不把方法存在当作允许调用。

## 决策记录 M0-01：列表不能充当来源证明

0.177.4 的本地 thread/list 拒绝非空 originators（-32602）。同一个原生线程在冷启动列表中 threadSource 和 forkedFromId 可能为空，thread/read 才有真实值。Web 和外部 app-server 客户端均可显示为 vscode；分支还会继承原线程 originator。仅看列表会把其他客户端从 Web 发起的分支误收进来。

- 候选列表使用 currentAccountOnly=false、modelProviders=[]，只把允许的交互来源作为初筛。列表不直接返回给浏览器；展示任何摘要前按 ID 读详情，按实例校验存储与执行位置，并验证分支祖先。索引字段缺失不作为详情字段缺失的证明。
- 稳定协议 thread/start 与 thread/fork 使用显式 threadSource=codex_webui_local，客户端同名；TUI 实测 source=cli、threadSource=user。仅接受通过 [来源策略](../packages/protocol/src/origin.mts) 的记录。未标记的 vscode 记录默认不展示；未认证的元数据不是对恶意同 UID 程序的安全边界。
- 分类不能替代本地存储、环境、会话与路径检查。跨进程冷启动重新验证，不建立持久 ID 清单。实际客户端预加载和批量详情查询开销列入 T19。
- thread/items/list 的元素为包含 turnId 和 item 的条目，不能直接取顶层 id；按 turnId 与 item.id 组合去重。thread/turns/list 则有轮次自身 id。

## 外部条件与后续验证

1. 本环境创建 AF_INET/AF_INET6 套接字被拒，无法用它验证真实模型和 localhost 浏览器。需要额外的隔离测试环境，具备回环监听、原生用户服务、独立网络观测与授权测试身份。不得借用真实用户 auth.json，也不在本仓库记录凭据。
2. 在该环境复跑冷启动、纯历史读取与明确触发的推理三段，独立记录请求类别和时间窗，不记录请求正文。测试任务在临时项目内读取一次无敏感内容的标记文件，核对成功轮次、真实工具结果、线程 ID 及另一客户端恢复后的顺序。非必要远程同步或云端任务一律阻断。
3. 工作区 .git 为只读空挂载，git status 不识别原仓库，git init 写入被拒。使用独立临时 Git 元数据记录收到的规划快照及 M0 变动，提供可校验的完整 Git bundle。该记录不是原分支提交，接入原仓库时只拣取规划基线后的变动，不覆盖原历史。

**进度口径**：T01–T04 部分证据齐备但未整体验收，T05–T22 未放行。M1–M5、GA 尚未完成。
