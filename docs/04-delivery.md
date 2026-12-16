# 04 · 结果驱动的阶段交付

按[总路线](00-roadmap.md)实施。先实现用户可操作的功能，再验证刚改的路径。旧版验收矩阵只作排查参考。

## 什么时候进入下一阶段

阶段清单已落实，入口可找到，真实后端可用，失败有反馈，主要流程无阻断，必要构建和验证通过，即标 DONE 并继续。仅有页面、接口、假数据、模拟通过、不可用按钮或手动 CLI 替代都不算交付。验证受阻时记录未证实的具体结果，不虚报完成，不阻塞无依赖工作。

| 变更 | 最小必要检查 |
| --- | --- |
| 文档、样式 | 分别核对链接或实际渲染，不启动无关服务 |
| 界面、业务逻辑 | 操作变更路径；代码阶段收尾执行 pnpm build（含类型检查） |
| 后端 | 真实调用及最可能的失败路径，复用已有针对性检查 |
| 聊天 | 实际配置发送、追问、刷新恢复；模拟只用于补充错误场景 |
| 文件、Git、Worktree | 临时目录或仓库验证目标操作和未选数据保护；推送使用测试远端 |
| 终端 | 实际运行交互程序，检查输入、中断与会话生命周期 |

避免每次修改都跑全量回归、长测、多浏览器矩阵、批量截图、升级演练或发行打包。遇到数据损坏、越权、重复执行风险，立即验证并修复相关路径。

## S11 集中交付

从图形启动、配对、真实对话、计划与审批，到两个 Worktree 并行、终端构建、编辑审查、提交推送、退出重进续聊。核对安装、升级和回滚不损坏已有数据。归档真实与模拟结果的区别。

固定机器和历史样本，记录输入、面板及缓存会话切换 P95，目标分别为 50、100、150 ms 以内；分离网络耗时。两小时连续使用检查资源异常增长、断线及滚动跳动。发布前核对视觉和功能缺口，阻断问题解决后再交付正式包。


用同一离线安装目录运行短测和长测。命令仅使用隔离的合成协议流，不替代真实联网模型验收。将 `APP_ROOT` 与 `CHROMIUM` 设为已校验的安装目录和 Chromium 可执行文件绝对路径；日志必须是新文件。

```sh
tests/load/candidate.sh "$APP_ROOT" "$CHROMIUM" "$PWD/short.log" 15
tests/load/candidate.sh "$APP_ROOT" "$CHROMIUM" "$PWD/soak.log" 7200
node tests/load/audit-hour.mjs --delivery soak.log
```

长测可由独立用户单元托管。核对其终态（正常退出、状态码 0）、日志中完整的 13 次采样及审计结果；仅有部分采样或尚未退出时仍为待验。不要拼接多个运行的日志，也不沿用旧版本的结果。


### 已安装候选包：真实模型网页验收

用独立测试登录，不复制日常账号的凭据、配置或历史。将 `APP_ROOT` 和 `CHROMIUM` 分别设为已安装候选目录和 Chromium 可执行文件的绝对路径。只有获准消耗测试账号额度后才执行 `webui-run`：

```sh
python3 -B tests/m0/live.py prepare
python3 -B tests/m0/live.py webui-login
python3 -B tests/m0/live.py webui-check --app-root "$APP_ROOT" --chromium "$CHROMIUM"
python3 -B tests/m0/live.py webui-run --app-root "$APP_ROOT" --chromium "$CHROMIUM" --log "$PWD/online-acceptance.log"
```

`webui-check` 只校验安装包和专用登录；退出码 3 表示尚未登录，不发送请求。实际运行检查原生配置选中的默认 OpenAI 提供商和只读权限，不自动批准、重试或覆盖之前的验收日志。浏览器发送随机回显、刷新打开同一会话、追问上一回复并再次刷新；首轮和追问都要在原生历史中完成，最后两条回复仍可读。保留专用验收历史和私有日志作证；回环夹具结果不计为在线验收。

### GitHub 自动发包

打标签前，在源码仓库用完整的待发布提交核对同一已安装候选包、长测单元及在线回执：

```sh
node tests/delivery/release-gate.mjs "$TARGET_COMMIT" "$APP_ROOT" "$SOAK_LOG" "$SOAK_UNIT" "$ONLINE_RECEIPT"
```

只在 `ready: true`、退出码 0 时进入发布。退出码 2 会列出不匹配或仍待满足的条件；运行中单元的 `ExecMainStatus=0` 不等于已退出。若目标改为更新的提交，即使版本号相同，也要用匹配的候选重新验收。本命令只读，不创建标签、不推送、不切换日常服务。发行构建要求 Git 工作树干净；`BUILD.txt` 记录完整提交，带标签或不带标签时使用同一标识。

维护者提交版本变更（`package.json`）后，推送与版本完全匹配的 `vX.Y.Z` 标签。普通分支推送不发包。GitHub Actions 在 Linux x64 构建并审计发行包；成功后单独的发布任务自动创建 GitHub Release，附上压缩包、SHA-256 与固定名称的 `install-codex-webui.sh`。构建任务只有读权限；仅发布任务有写权限。已存在的 Release 不覆盖；重新发包请使用新版本号。

本地候选包使用 `pnpm release`，再用生成的版本化安装脚本和 `--from-dir release` 在隔离用户配置中离线安装。发布后从 Releases 下载，按 README 实测公开入口。更新截图可在构建后运行 `node tests/readme-screenshots.mjs`；提交前检查画面只包含隔离示例。按 S11 单独记录哪些真实工作流已验证。
