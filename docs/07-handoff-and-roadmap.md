> 1.x 历史快照，仅供回查。当前开发按[2.0 总路线](00-roadmap.md)执行。

# Codex Web UI｜当前结果与分阶段完善计划

交接时间：2026-12-15 08:48（北京时间）｜任务已暂停，等待新会话接手。本文是当时的快照，不是最终验收结论。

**下一步先修复“查看更早的消息”双击发出两次请求。** 已留下可复现的失败测试。另有一个独立的一小时长测正在运行，可并行开发，不需要等它结束。不要把日常运行版当成最新构建。

## 一、当前状态

| 对象 | 已核实的状态 |
| --- | --- |
| 工作区 | `/home/xqcherry/rep/codex-webui`，分支 `main`，HEAD `081086b`。有大量未提交和未跟踪文件，包含新增源码与测试。保留原工作区；仅靠重新 clone 或 `git diff` 不能还原全部成果。 |
| 日常 Web UI | **1.0.2**，用户级临时服务 `codex-webui-1-0-local.service`，`http://127.0.0.1:43101`。交接时正常，未切换到候选版。不要占用该端口、领取它的配对码或主动停服。 |
| 最新候选包 | **1.5.1**，`release/codex-webui-1.5.1-linux-x64.tar.gz`，已解压校验。长测所用解压路径见 `release/contracts/hour-dir`。后续测试改动不在包内。 |
| 本机 Codex | 官方独立入口 `~/.local/bin/codex` → `~/.codex/packages/standalone/current/bin/codex`。实测 `codex-cli 0.177.4`，这是当时版本而非最低或指定版本。无 Node 的 PATH 验证通过；`codex update` 已成功执行。Web UI 自身仍需 Node.js。 |
| 交接时未完成 | 长测最终结论、翻页与草稿竞态修复、后续完整发布验收、日常版升级。未要求提交 Git、上线或清理环境。 |

候选包 SHA-256：`c2cc306d76d3e2aaa7e87b42b6b6158913a6196d1434eff17f8b55e9a2074bfa`。

### 已实现的功能

- **本机接入**：优先使用绝对路径 `CODEX_BIN`，未设置时从 PATH 查找。显式入口无效不回退。启动和重连检查实际版本、稳定协议、stdio 握手、CODEX_HOME 和只读能力。失败只开放配对与诊断，不复制、不自动更新 CLI。
- **会话与阅读**：内存草稿、选区与阅读位置、跳至最新、长列表虚拟化、对话内查找、Markdown 导出、搜索筛选、收藏与最近访问、提示词模板、多任务状态和审批。收藏及草稿不是跨重启持久存储。
- **日常工具**：文件树、路径插入、Git 状态与差异块、代码高亮与折叠、模型和推理强度、上下文用量、Skills/MCP、本地通知、独立窗口、移动布局和快捷键。
- **1.5.1 修复**：横屏与 200% 缩放下审批内容单独滚动，操作按钮保持可见。原生取消订阅不保证立即释放写入锁；增加「对话操作 → 交还终端」。仅经用户确认且原生线程全部可确认空闲时释放本实例 stdio，所有 Web 标签会短暂重连，不删除锁文件。

### 实测与证据边界

| 项目 | 结果 | 本机证据 |
| --- | --- | --- |
| 构建和自动化 | 最近一次 `pnpm verify` 22 项通过，0 失败。较早的候选包记录为 20 项，后加两项项目测试。**不包含下面的失败用例。** | `release/audit/verify.log` |
| 真实 CLI 互通 | 三页面、20 次独立 app-server 恢复，P95 2,408 ms，最大 2,418 ms，恢复阶段自动写入 0 次。Web 与 TUI 双向续写、文本附件、改名、分支、归档恢复通过。使用独立 HOME 和离线模型地址，不代表线上推理成功。 | `release/contracts/hour-recovery.log` |
| 界面与兼容 | Chromium、Firefox 阅读主流程通过；Chromium 六类状态、六种视口/缩放组合共 36 张合成基线。独立窗口安装、启动、卸载通过。模拟触摸与无障碍树检查不能代替真机和人工读屏。 | `release/contracts/verified/`、`verified.log`、`reading-*.log`、`mobile.log`、`standalone.log` |
| 访问与部署 | 配对失效、跨会话、事件重放、审批竞态、重复写入、启动故障与诊断隔离、临时服务升级和旧版复读通过。包内文件清单及链接已检查。 | `release/contracts/VERIFICATION.txt`、`release/audit/VERIFICATION.txt` |
| 仍在验证 | 1,000 个合成线程中首屏列表 P95 218 ms；10,000 项历史 P95 267 ms，各 30 次。不是一次渲染全部线程的耗时。小时级堆增长和增量绘制 P95 以结束日志为准。 | `release/contracts/hour.log` |

`release/` 是本机产物目录，换机器时可能不存在。历次变更见 [06 实施记录](06-progress.md)，产品与验收要求见 [01 产品定义](01-product.md)、[04 验收矩阵](04-delivery.md)。不要把历史记录当作当前版本的全量通过证明。

## 二、长测交接（与开发并行）

用户已将时长改为 **1 小时**。两个旧版 2 小时任务已停止，部分样本不拼接。当前仅跟踪 `codex-webui-hour-1797294775.service`，启动时 PID 为 1286481。约 08:33:47 开始正式采样，预计 **09:34 左右**结束。08:48 复核时仍运行，已记录 0 和 10 分钟两组样本。

```bash
cd /home/xqcherry/rep/codex-webui
unit="$(cat release/contracts/hour-unit).service"
systemctl --user show "$unit" -p ActiveState -p SubState -p MainPID -p Result -p ExecMainStatus
tail -20 release/contracts/hour.log
journalctl --user -u "$unit" --no-pager -n 15
```

- 仍在运行：**不要重启**，继续后续阶段。观察超时不是测试失败。临时 unit 结束后可能被回收，应联查 journal 和完整日志。运行中的 `Result=success` 也不是最终结论。
- 验收：30 秒预热后，0、10、20、30、40、50、60 分钟共 7 次采样；末次 `measuredMs >= 3600000`。浏览器三页总堆与 BFF 堆分别按 `末次 / 首次 - 1` 计算，均不超过 20%；增量绘制 P95 ≤ 150 ms。核对三个标签、三个任务的进度、无串线或重复、正常结束及 `3600s soak passed`。
- 结束后：把实测时间、样本、增长率、延迟、退出状态和版本补录到 `docs/06-progress.md` 与 `release/contracts/VERIFICATION.txt`。未通过则保留失败现场，定位原因，不把短测当作长测。结果只属于此次 1.5.1 候选包。

## 三、后续阶段与完成标准

### 阶段 A｜优先修复会话连续性（下一会话直接开始）

**现状：只写了失败测试，尚未修复产品代码。** `tests/continuity.mjs` 已在工作区，未纳入 `pnpm verify`。第一次运行断言 `double-click must not submit a second read`，实际 2 次、预期 1 次，退出码 1。见 `release/continuity/baseline.log`。脚本在首个断言即停止，后续用例尚未证实通过或失败。

1. **历史翻页**：修改 `apps/web/src/main.tsx` 的 `earlier()`，单个会话和游标同一时刻只发一次请求。加载中禁用按钮并给出反馈；切换会话、断开或卸载时取消读取，忽略迟到结果。拒绝错线程、循环游标及不明顺序；边界重叠按 turn ID 合并，保留已展示的新内容。导出仍须严格校验快照。
2. **阅读锚点**：结合 `timeline.tsx` 记录首条可见消息的稳定 ID 与相对位置，覆盖从普通列表跨到虚拟列表、Markdown 二次测量、后台刷新。不要仅依赖总高度差。翻页后同一可见消息偏移小于 4 px。
3. **草稿和附件**：检查 `main.tsx` 的 `action()` 以及 `attachments.tsx`。读取失败不发送、不丢草稿；请求在途时用户继续输入，失败回执不得覆盖新文字。切换线程不串附件。区分“明确拒绝可重试”与“结果未知只核对回执”。
4. **断流对账**：检查 `api.ts` 的 `listen()`、`writeAction()` 与 `apps/bff/events.mts`。断流、序号缺口、实例换代后核对状态，旧审批失效。只按原请求键查询回执，禁止自动重发。

**验收**：Chromium 和 Firefox 跑完整连续性脚本；加测双击、迟到响应、边界重复、循环游标、断线和切换线程。原有阅读、移动端、工作区、审批和真实 CLI 测试不回退。修复后再把新脚本加入正式回归入口。

### 阶段 B｜桌面与移动端细节

- 统一历史加载、断线、只读、占用和首轮失败的状态提示；给出明确的恢复入口，不用颜色单独表达状态。
- 复核双抽屉互斥、关闭后焦点归还、长命令和多问题审批、软键盘遮挡、图片预览及粘贴失败。复测 320 px 窄屏、568×320 横屏、平板、桌面和 200% 缩放。
- 固化六类脱敏基线：空白、长对话、执行、审批、Diff、设置。有条件时补真机软键盘和实际读屏，未做的单列说明。

**验收**：键盘可达、焦点不丢、审批按钮在聚焦前已可见；无未经用户操作的发送和外部资源请求。截图和日志按构建分别归档。

### 阶段 C｜稳定性与发布验收

- 对照 T01–T22 建立证据表，区分真实 CLI、合成故障、浏览器模拟及人工验证；优先补齐多用户隔离、安装卸载、真实工具结果等证据缺口。未经明确许可不使用日常登录发起计费推理。
- 针对最终代码复跑构建、浏览器主流程、启动异常、升级和恢复。性能回归先跑 30 秒；需要正式长测时按最新要求跑 1 小时，不恢复两小时门槛，也不与现有任务重复启动。
- 用新版本号独立打包，校验外部 SHA-256 和包内 SHA256SUMS，保留 1.5.1 与日常版。**未经用户确认不替换日常服务。**

**验收**：无数据串线、审批绕过、静默重发、历史损坏等阻断问题；逐项列清未验证边界。若用户决定上线，按 [05 运维说明](05-operations.md) 先核实空闲并安排切换窗口，保留旧版入口和设置备份。

## 四、新会话起步命令

```bash
cd /home/xqcherry/rep/codex-webui
git status --short
command -v codex
codex --version
export CHROMIUM="$HOME/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome"
test -x "$CHROMIUM" && "$CHROMIUM" --version
unset TEST_APP_ROOT  # 测当前源码，不要误测正在长测的旧包
pnpm build
node tests/continuity.mjs
# 修复后分别运行：
TEST_BROWSER=firefox node tests/continuity.mjs
pnpm verify
pnpm test:reading
pnpm test:mobile
pnpm test:workspace
pnpm test:standalone
node tests/startup.mjs
pnpm test:recovery
```

注意：`pnpm test:e2e` 会领取配对码，仅对独立测试实例运行。不要清理其他 nvm 版本、CLI、登录、配置或历史；不要重置工作区。对无法区分来源的 daemon 分支，继续默认隐藏。不得放宽来源校验、审批、沙箱、项目授权或访问控制。

## 五、可直接发给下一会话的指令

> 请先阅读 docs/07-handoff-and-roadmap.md，保留全部已有改动和未跟踪文件。核对一小时长测的真实进程和日志，不重启、不等它结束再开发。先复现 tests/continuity.mjs，按阶段 A 修复翻页、锚点、草稿和断流对账，跑完回归后再推进 B、C。只在隔离环境验证，不动 43101 日常服务。报告已完成、未通过、未验证和下一步，不把旧版成绩算作新版通过。
