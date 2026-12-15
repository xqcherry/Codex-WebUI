> 1.x 历史快照，仅供回查。当前开发按[2.0 总路线](00-roadmap.md)执行。

# 1.5.4 候选验收 · 2026-12-15

本次变更限于小屏布局、测试和发布信息。1.5.3 的 320 px 基线中任务计数与连接状态相挤，审批期间底部操作被裁切。新增检查覆盖任务按钮的文字宽度以及停止和追加指导按钮的下边界。1.5.4 的独立构建和验收记录位于本机 release/approval/；不将下文旧版结果计入新版。

## 1.5.4 · T01–T22 复测索引

2026-12-15，Linux Mint、Node 24.22.1、Codex CLI 0.177.4。发行包 SHA-256：`8fdf68c239a1071cf1d305f2bf96004b624581f2caf4f25cec7678c60e14f16d`。本表在打包后补录，未覆盖归档。除另注外，日志位于本机 `release/approval/`，下表略去 .log；双浏览器后缀分别是 -chromium、-firefox。verify4 使用源码，浏览器和服务复测使用解包目录；CLI 独立探测不计为发行包测试。

|编号|可复核证据|未验边界|
|---|---|---|
|T01|tool4：两种起点，真实 Web 与 TUI 交替续写各三轮，原线程、命令、随机值冷读一致|回环合成模型|
|T02|verify4 来源及祖先；recovery4 排除外部客户端；另见 release/accessibility/m0.log 原生来源碰撞|不可区分的 daemon 分支继续排除|
|T03|dual4 禁外网容器；install4 禁 IP 前后读取；m0 独立网络计数|非联网抓包|
|T04|recovery4 真实交还和接续，verify4 空闲核对；m0 独立并行、锁及退出|非所有故障组合|
|T05|startup4 真实入口和端口，合成协议与握手故障|仅临时实例|
|T06|verify4 配对、隔离及过期，install4 双页注销恢复|过期时钟模拟|
|T07|verify4 真实临时目录、路径别名及项目偏好|非日常配置|
|T08|continuity4、reading4 双浏览器分页、虚拟阅读、搜索及导出，recovery4 归档恢复|万项历史为合成数据|
|T09|recovery4 原生改名、分支、归档、原始输入和项目复查|离线样本|
|T10|tool4 真实首轮、追问和工具；mobile4、reading4 输入法与用量界面|非在线额度和推理|
|T11|continuity4、verify4 请求键、重复操作、拒绝、断流与迟到回执；recovery4 真实停止|超时与网络错误为注入|
|T12|approvals4 双浏览器真实双页命令审批；verify4 文件、提问、无人响应、编号复用|后三类请求用合成事件|
|T13|recovery4 真实原生进程重连；continuity4 与 verify4 模拟缺口、换代；approvals4 迟到答复|未做整机断电|
|T14|profiles4、dual4 双 UID、端口复用、控制入口、权限提示及交叉访问|离线容器，非宿主登录|
|T15|verify4 临时 Git 与路径边界；mobile4 Diff 界面|非全部仓库类型|
|T16|recovery4 真实文本及 PNG 复读；workspace4、continuity4 超限、失败及切换|非所有文件格式|
|T17|workspace4、mobile4 外链、脚本、缓存与通知|未审计全部系统日志|
|T18|screens4/ 六类共 42 图，workspace4 焦点、抽屉和几何；reader4 Orca；standalone4 安装卸载|未做真机软键盘和人工听测|
|T19|short4、cold4、recovery4 分项见 [06](06-progress.md)；原生握手独立测量|本版未启动小时任务，1.5.1 另记|
|T20|install4 私有 HOME 安装、unit 解析、真实前台服务、卸载前后 CLI 原 ID|安装器调用的管理器为替身，未做新用户系统注销|
|T21|upgrade4 真实临时用户服务 1.5.3 → 1.5.4 → 1.5.3、备份和异常配置保护|不降级原生数据库|
|T22|release4、package4、manifest4 归档、内部摘要、链接与解包；dual4 容器启动|未做全新物理机在线工作流|

### T12/T13 · 真实命令审批复测方法

沿用下文的隔离环境，TEST_APP_ROOT 指向待验的解包目录。使用 CLI 0.177.4、Bash、Python 3、Playwright 和本地回环模型。仅在一次性 HOME 中启用只读沙箱、on-request 和对 python3 强制询问的规则，测试项目为空。模拟模型只返回固定算式，无日常登录。

```sh
python3 -B tests/m0/approvals.py
TEST_BROWSER=firefox python3 -B tests/m0/approvals.py
```

- 两个标签同时拒绝同一审批，只接受一次。第二轮由一页允许一次，另一页的拒绝延迟到第三轮审批出现后才送达，旧答复须返回 409。第三轮相同命令仍需单独决定。
- 停止独立服务后用新 CLI 读取同一线程。三轮必须依次为拒绝、成功输出 42、拒绝，两次拒绝均无退出码和命令输出。另在 tests/chat.mjs 模拟换代后请求编号与线程、轮次、项目 ID 全部复用，旧键仍须失效。
- 文件审批、提问与十分钟无人响应仍使用合成原生事件或模拟时钟。非线上模型验证。

## 1.5.3 历史候选验收

1.5.3 沿用下表 T01–T22 的验收标准，不沿用旧包通过结论。本机 `release/receipt/` 单独记录本版构建、包摘要与复测。新增重点：

- T11/T13：首轮明确拒绝、原线程拒绝、追加超时、502、回执查询失败、切换期间的迟到确认。待核对时禁用发送及回车，允许继续编辑；查询仅携带原请求键。核对历史后解除提示本身不触发发送。
- T16/T18：首次发送结果未知时保留原草稿，不把附件转移到返回的线程；回执成功仅清除原输入和原附件。检查 320 px 下的核对操作。
- T22：1.5.2 曾包含内部交接文件及本机构建路径，保留为本地复测样本，不建议分发。1.5.3 的发布脚本仅打包指定文档，发布前校验归档文件与清单，拒绝覆盖已有同版本文件。仓库内可运行 `python3 -B tests/release.py ARCHIVE EXTRACTED_DIRECTORY` 再校验新解压目录。

## 1.5.3 本次验收

外部 SHA-256：`b7282ba6b71bbd41fe4a08c9391a43d776f48f081ee09f11fa0c68f551cc5dbf`。Linux Mint、Node 24.22.1、Codex CLI 0.177.4。表内默认是本机 `release/receipt/` 下的同名 .log；带 + 的在 `release/accessibility/`。verify3 是源码构建、24 项 Node 测试及双浏览器连续性回归；+m0、+handshake 独立测 CLI 与源码契约。其余应用复测指向独立解包目录。表中列的是实际证据，不是整项签署。

|编号|已核对的场景与日志|边界|
|---|---|---|
|T01|+both-1、native-recovery：真实 Web、TUI 双向续写，逐轮冷读核对唯一线程、轮次 ID、输入顺序及命令输出|模型响应为本地合成|
|T02|+m0、verify3：真实来源碰撞、隔离空间、分支及未知祖先过滤|不可区分的 daemon 分支保持隐藏|
|T03|+m0：禁 IP 环境下读历史，记录联网尝试|非联网抓包|
|T04|+m0、native-recovery：原生锁冲突、退出恢复、交还终端|非全部异常退出方式|
|T05|startup：真实入口与冲突、模拟握手和能力异常|独立端口|
|T06|verify3、+install：临时控制入口与跨实例隔离，双页恢复及注销|过期时钟为模拟|
|T07|verify3：临时目录注册、别名、排序和持久化|非个人设置|
|T08|continuity、reading 及对应 -firefox：翻页竞态、重叠、锚点、搜索导出；+m0 原生分页|大列表为合成数据|
|T09|native-recovery：CLI 核验改名、分支、归档、恢复和项目未改动|隔离项目|
|T10|+both-1：命令详情、退出码、随机输出；mobile、reading：输入法和用量显示|未验证在线额度及模型服务|
|T11|continuity、verify3：双击、追加中断、明确拒绝、结果未知与回执；native-recovery：发送与停止|网络故障注入|
|T12|verify3、workspace：并发审批、过期、长命令及多问题|合成审批事件|
|T13|verify3、continuity、native-recovery：窗口耗尽、换代、旧审批失效与三页恢复|未模拟断电|
|T14|profiles、multi-user：离线容器双 UID、交叉访问拒绝、端口复用、ACL 提示|非宿主多用户登录|
|T15|verify3：临时 Git、文件树及路径限制；mobile：模拟 Diff|非全部仓库组合|
|T16|native-recovery、continuity、workspace：真实文本与 PNG 恢复、图片字节、预览及失败保留|未遍历所有格式|
|T17|workspace、mobile：Markdown、外部加载、存储、缓存与通知|非全系统日志审计|
|T18|+workspace、+screens/：七组各六张；+reader-a/b/c：Orca 生成朗读文本；standalone、mobile：独立窗口和触屏模拟|未做人工听测、真机软键盘|
|T19|cold、short、native-recovery、+handshake：分项 P95 见 [06](06-progress.md)|仅短测；1.5.1 小时结果不转移|
|T20|+install：临时 HOME 安装、systemd 离线校验、真实前台进程、双浏览器、卸载前后 TUI 恢复同一 ID|管理器调用为替身，未做宿主新用户注销|
|T21|upgrade：临时用户服务 1.5.2 → 1.5.3 → 1.5.2 复读，备份、未知和损坏配置保护|未降级原生数据库|
|T22|package-audit、manifest、negative-audit：归档及解包清单、链接和反例；multi-user：离线容器启动|非全新物理机完整在线工作流|

### 追加复测方法

从源码根目录设置 `TEST_APP_ROOT` 为校验过的 1.5.3 解包绝对路径、`CHROMIUM` 为浏览器绝对路径。使用测试机上的 CLI、python3-pexpect 和 Playwright。

- `python3 -B tests/m0/web-tool.py`：两组独立 HOME，每组在 Web 与终端间交替三轮。模型仅对预定输入返回固定的只读命令；另行处理终端标题请求。每轮替换临时文件中的随机值，分别核对工具原文和助手回复。终端先建的项目须从 Web 显式确认目录。
- `tests/orca.sh`：需要 Xvfb、xvfb-run、Metacity、D-Bus、Orca。临时桌面内读取真实 Orca 的文本输出，校验配对、编辑、搜索、返回编辑及审批焦点顺序。关闭语音合成，不接管桌面会话。
- `node tests/isolated.mjs`：需要 systemd-analyze，解析临时 unit。真实临时用户服务升级另见 upgrade。

## 1.5.2 历史证据（以下均为旧版）

Linux Mint 22.3，Node 24.22.1，CLI 0.177.4，基于 081086b 脏工作树。以下包括源码回归和已解包候选版复测，日志位于本机构建目录 release/next；包摘要、解包复测和未决项以该目录 VERIFICATION.txt 为准。不是 GA 签署。完整标准见 [04](04-delivery.md)。

|编号|当前证据（真实、合成或模拟）|边界或待补|
|---|---|---|
|T01|t14/final-recovery.log 真实双向续写、图片及文本附件；pack/loopback.log 真实只读命令、TUI 与 BFF 冷复读|模型响应由回环服务合成，不是付费推理|
|T02|m0.log 真实来源碰撞、异空间隔离；verify.log 来源单测|不能区分的 daemon 分支继续隐藏|
|T03|m0.log 禁 IP 的原生读取与网络尝试计数|非联网流量审计|
|T04|m0.log 真实 TUI 抢占、并行、进程退出；verify.log 交还检查|不等同所有异常退出组合|
|T05|startup.log 真实入口、占用冲突和合成协议故障|隔离环境|
|T06|verify.log 临时控制套接字、注入、时钟；isolated.log 真实双页退出|过期使用模拟时钟|
|T07|verify.log 临时项目、同名、别名、顺序、重启|非真实用户配置|
|T08|verify.log 双浏览器分页竞态；reading.log、firefox.log 虚拟搜索、导出；m0.log 原生过滤|大量新增造成无交集需重新读页|
|T09|native-recovery.log 真实改名、分支、归档复读和项目检查|离线样本|
|T10|mobile.log、reading.log 合成模型、用量、输入法；真实离线启动|在线工具与额度未核实|
|T11|verify.log 重复键、拒绝、断流、回执；native-recovery.log 真实发送、停止|未测试在线模型超时|
|T12|verify.log 原 BFF + 合成原生审批；workspace.log 多问题及长命令|非在线模型触发|
|T13|verify.log 重放窗口、缺口、审批过期；native-recovery.log 真实三页恢复|不含主机断电|
|T14|pack/profiles.log 同 UID 双配置及可公开写入目录拒绝；t14/dual.log 容器 UID 33 和 65534 双服务、端口复用、控制入口及跨用户凭据拒绝、ACL 提示|容器内真实 Linux UID；未覆盖宿主登录会话和所有默认 ACL 组合|
|T15|verify.log 真实临时 Git 和路径；mobile.log 合成 Diff|非所有仓库类型|
|T16|verify.log 文件失败；t14/final-recovery.log 文本及 PNG 原生复读、TUI 续写、分支和归档后图片校验；workspace.log 预览|原生复读未遍历所有图片格式|
|T17|workspace.log 外部请求阻断、存储与 Markdown；mobile.log 通知和缓存|未审计全部系统日志|
|T18|workspace/ 42 图与可访问名称，mobile.log 模拟键盘，standalone.log 安装启动卸载|缺真机软键盘、人工读屏|
|T19|t14/final-recovery.log 真实恢复；t14/cold.log 独立配对；t14/handshake.log 原生握手；short.log 合成负载|短测不代替小时测试，旧版成绩不转移|
|T20|t14/install.log 临时 HOME 安装卸载，双浏览器查看原线程，前后 TUI 恢复；管理器模拟，前台启动真实|未做新系统用户注销全流程|
|T21|pack/upgrade.log 真实临时用户服务升级、配置备份、旧版复读及损坏保护|不降级数据库|
|T22|manifest.log 核对 3829 个文件和包外摘要；t14/dual.log 无外网容器启动|全新机器及在线工作流待验|

未授权日常账号推理、替换服务或变更系统用户。复测用独立 HOME、端口和离线测试数据。长测仅查交接指定 unit 和日志。

## 1.5.2 解包复测

外部 SHA-256：`739001fec238b9b72c0dc3adffd3cae8967e3f163b43e89afac58dd9539d6d5f`。测试和本文增补晚于打包，未覆盖原包。以下命令在源码根目录执行，目标是已独立解压、校验过的发行目录，**不是工作中的服务目录**：

```sh
export TEST_APP_ROOT="$PWD/release/next/codex-webui-1.5.2-linux-x64"
(cd "$TEST_APP_ROOT" && sha256sum --strict --quiet -c SHA256SUMS)
# 按本机 Playwright 安装设置 CHROMIUM。需要 systemd 用户会话和 python3-pexpect。
node tests/isolated.mjs
node tests/native-recovery.mjs
python3 -B tests/m0/loopback.py
node tests/load/handshake.mjs
node tests/load/cold.mjs
# 可选：本机已有 python:3.10-slim 镜像、Docker、setfacl、独立 Node 和 Codex。
tests/multi-user.sh
```

- T14 容器不拉取镜像，不映射宿主端口，不挂载个人配置。两套原生 CLI 与服务使用不同 UID、HOME 和控制套接字。服务各自保存不同主题，交叉读、写、恢复均拒绝；停止后用另一 UID 复用原端口，旧会话失效。命名 ACL 仅开放目录穿越权限，状态报告权限偏宽，服务退出后仍为 0710。
- T20 安装和卸载使用临时用户目录与记录调用的 systemctl 替身。Linux 用户临时服务的真实启动、停止与旧版复读另由 T21 覆盖，未替换宿主现有 unit。
- T19 配对采样每轮新建 BFF 进程、临时 HOME 和浏览器上下文，共用 Chromium 进程。合成 1000 线程，计时从点击配对到首线程可见后两帧。真实 CLI 单独在禁 IP 环境启动 30 个进程，计时从启动到初始化及 thread/loaded/list 返回，不含退出。两组耗时不相加。
