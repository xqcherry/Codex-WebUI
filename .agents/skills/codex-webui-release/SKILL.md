---
name: codex-webui-release
description: 管理 Codex Web UI 的版本评估和标准发布。用于从 dev 选取已验收变更、判断 PATCH 或 MINOR、创建功能与发行分支、验证并合入 main、回流 dev 和同步远端。不用于日常开发或单纯启动服务。
---

# Codex Web UI 发布

先读 AGENTS.md、中英文 README 和相关部署指南。询问版本、审查或演练不改正式仓库；写入演练只用隔离测试仓库。请求同步 dev 不等于发布。用户明确要求正式发布后，默认包括临时候选分支、main/dev 同步、正式标签、GitHub Release 和 GHCR；不部署服务器。若指定更小范围，不运行会超出范围的命令。

## 1. 划定范围

- 核对 git status -sb、git branch -vv、origin 地址、工作树及暂存区。实际发布先 git fetch origin，记录本地和远端 main、dev 的 SHA。落后的分支只快进；分叉时停下核对。审查两个分支所有待推提交，尤其是 main 上未推送的改动。
- 从 dev 开发并实际验收。用 git log --cherry-pick --right-only --no-merges main...dev 和 git diff main dev 交叉检查，逐项列出纳入、排除、依赖及证据。未确认的功能留在 dev；范围不明先询问。无新增发布内容就结束。
- 在 dev 按功能选择路径或补丁块暂存，复查 git diff --cached 后分别提交。混合提交只提取已验收部分并记录来源 SHA。保留用户暂存、未提交代码和运行实例；有无关修改时隔离工作树，无法隔离则停止，不自动 stash、清理或重置。

## 2. 决定版本

以 main 的 package.json 正式版本为基准，结合发布记录、可达标签交叉核对；无需每次都有标签。检查自上一正式版以来将进入 main 的全部净变化，不计 dev 独有项。基准不一致先查清原因。

| 类型 | 判断 | 示例 |
| --- | --- | --- |
| PATCH | 修复、性能与体验优化、部署改进或局部增强，未形成明显的新工作流 | 仅新增 Docker Compose 部署：2.1.0 → 2.1.1 |
| MINOR | 一个重要新模块、完整用户工作流，或多项独立增强累计构成明显能力升级 | 新增完整审查工作流：2.1.3 → 2.2.0 |
| MAJOR | 架构代际变化或破坏兼容性 | 明确确认后 2.3.5 → 3.0.0 |

依据用户影响、功能广度和兼容性判断，不按提交数或代码行数计分。小修复再多也不自动升 MINOR。优先采用用户明确指定的有效递增版本；疑似破坏兼容性先说明迁移影响并确认。发布前报告旧版、目标版本和理由，检查本地及远端同名分支、标签；已有候选只在确认属于同一次发布后续作，不覆盖。

## 3. 本地准备

- 先按[开发 Skill](../codex-webui-development/SKILL.md)完成必要测试，检查 `pnpm release:status` 和目标开发提交 CI。需要 Git、gh、Node 24、项目指定 pnpm、Playwright Chromium/Firefox、actionlint 1.7.9 及 Python 3.10+。确认已登录正确仓库，检查可用磁盘。不要切换用户正在使用的其他工作树。
- 对照完整净变化，用英文写面向用户的变更说明，保存为仓库外临时文件。每行以 `- ` 开头，用动词说明具体变化，例如 `- Keep drafts when switching projects.`。至少一条，按实际变化决定数量，不加标题、版本号、编号、空行、提交清单或占位符。逐条人工复核英文表述。
- 每次发布只维护一份说明：`.github/releases/vX.Y.Z.md`。带注释的 Git 标签和 GitHub Release 正文只使用本版的英文条目。准备命令自动按版本从新到旧生成根目录 `CHANGELOG.md`，区块标题为 `## X.Y.Z`。手动校对历史条目后运行 `python3 scripts/pipeline/notes.py --write`，不移动或重写已发布的标签。
- 在干净的 dev 上运行 `pnpm release:prepare --bump patch --notes 说明文件 --pick SHA1 SHA2`，按评估替换 bump 和已验收的非合并提交，按依赖顺序传入，避免直接合入 dev。命令从 main 隔离挑选、同步版本和 Compose、独立提交并创建本地 release/X.Y.Z；不带 --publish 不推送。
- 对照 main 与候选完整 diff，执行[文档检查](../codex-webui-docs/SKILL.md)，核对双语说明、版本、发行范围及分支差异。正式版 showDeferred=false、43101、~/.codex；dev 保留全部入口、独立服务、43103 和 ~/.codex-webui-dev。不要为通过测试放宽断言。发现遗漏先在开发分支修复，保留已有候选，不覆盖同名分支。

## 4. 验收与交付

1. 范围确认后执行 `pnpm release:resume X.Y.Z --publish`，同一次发布无需再次询问。若全量审查已提前完成，也可在 prepare 时传入 --publish。只有该路径允许远端写入。
2. 临时分支触发候选流水线。云端双架构原生打包、隔离安装、PTY、容器健康/配对/重建验收；x64 另跑双浏览器和同一安装目录 15 秒短测，要求 release-gate ready=true。长测和真实模型专用账号对话均非默认门槛。
3. 审核通过后脚本在隔离工作树回流并复验 dev，核对远端未变化，原子提交 main、dev 和带说明的标签。标签流程只提升对应提交的成功制品，禁止重建替代。镜像和草稿附件核对后公开，匿名复验通过才清理对应远端临时分支。
4. 复核远端双分支、标签、Release 正文及六个附件、公开下载、SHA-256、安装与双架构索引。停在 dev，报告版本依据、纳入和排除范围、SHA、运行链接及剩余问题。

## 中断与恢复

- 先查看 `pnpm release:status` 和对应 Actions 日志。网络中断核实远端实际状态，再用同版本 resume；本地分支落后仅快进。不要重复准备、强推、移动标签或覆盖冲突制品。
- 可恢复的任务失败，定位原因后使用 `pnpm release:resume X.Y.Z --publish --retry-failed`；标签前制品过期使用 --rebuild 重做完整候选验收（保留期七天）。发布后公开验证失败只重跑失败任务，不重发已有版本。
- 分叉、合并冲突、身份不符、摘要冲突、过期且已打标签等异常停止并报告。保留失败证据和候选；已发布错误走新的修复版本。
