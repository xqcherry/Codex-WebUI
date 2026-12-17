---
name: codex-webui-release
description: 管理 Codex Web UI 的版本评估和标准发布。用于从 dev 选取已验收变更、判断 PATCH 或 MINOR、创建功能与发行分支、验证并合入 main、回流 dev 和同步远端。不用于日常开发或单纯启动服务。
---

# Codex Web UI 发布

先读 AGENTS.md、中英文 README 与相关安装部署指南。以用户本次指定的范围为准。只问版本或要求演练时不修改实际仓库或远端。标准发布包含推送 main、dev；未明确要求时，不推其他分支、不打标签、不创建 GitHub Release、不打包或部署。测试远端写入只用临时仓库。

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

## 3. 集成并验收

1. 从核对后的 main 创建 feature/<短名>，按依赖顺序 git cherry-pick -x 已验收提交；多个功能分别建分支。从同一 main 创建 release/<版本号>，依次合入功能分支。单功能 PATCH 可直接挑入发行分支。禁止将 dev 整体合入 main。
2. 核对候选相对 main 的完整差异，排除开发开关和无关改动。更新根 package.json 的 version，保留历史版本示例，同步发行版 Compose 镜像版本，执行[文档检查 Skill](../codex-webui-docs/SKILL.md) 对照上一正式版与候选的完整差异审查双语文档，确认静态检查通过后再继续。发布说明写入 GitHub Release。按仓库约定独立提交版本变更。
3. 检查 apps/web/src/release-scope.ts 和实际界面，保留对应分支的 tests/continuity.mjs 断言，不为通过测试放宽要求。按当前发布范围验证：

| 项目 | main / 发行候选 | dev |
| --- | --- | --- |
| showDeferred | false，隐藏尚未开放入口 | true，显示全部入口 |
| 默认实例 | 43101、~/.codex | pnpm dev:instance 使用 43103、~/.codex-webui-dev |
| 版本与本次功能 | 目标版本、已验收功能 | 同版本同功能，保留开发专属项 |

4. 运行 git diff --check main HEAD、pnpm build、pnpm test:continuity 和本次功能的真实操作验证。Docker 改动另用独立项目名、镜像名、空闲回环端口和测试卷验证 Compose 配置、构建、健康检查、配对、重建后数据保留。只清理本次测试资源。
5. 候选通过后在 main 执行 git merge --ff-only release/<版本号>，核对 main 与已测候选 SHA 一致。若 main 已变化，重新集成验证，不跳过检查。

## 4. 回流与同步

- 在 dev 执行 git merge main，逐块解决重复挑选及冲突，保留 dev 的开关、测试、独立部署和未发布功能。禁止整树选 ours/theirs。重跑构建、连续性和受影响路径验证。
- 用 git merge-base --is-ancestor main dev、git diff main dev 和两侧版本声明检查回流。只允许预期的开发差异。检查工作树及待推提交，记录已测 SHA。
- 再查 git ls-remote origin refs/heads/main refs/heads/dev。与起始远端记录不同则停止，获取并复核变化、重新验证。确认本地仍是已测提交后执行 git push --atomic --no-follow-tags origin main:main dev:dev。远端不支持原子推送时先征求分步推送确认；不得强推。
- 再次读取远端两个 SHA，分别与本地比较，不要求 main 和 dev 彼此同 SHA。最终停在 dev。报告版本理由、纳入和排除项、验证结果、剩余差异、本地及远端 SHA 和阻塞。

## 明确要求发包时

- 在目标提交的干净工作树运行 `pnpm release`，核对压缩包、校验文件、安装脚本和 `BUILD.txt`，用 `--from-dir` 隔离安装。不得覆盖已有产物。
- 每次发布必须在 `.github/releases/vX.Y.Z.md` 写简短的中文用户可见变化，从 `1. ` 开始逐行连续编号，至少一条，按实际内容决定条数，不凑数、不设固定上限，不用提交列表、占位符或自动生成说明。打包前检查，发布后核对 GitHub Release 正文与文件一致。
- 对同一安装目录运行 `tests/load/candidate.sh "$APP_ROOT" "$CHROMIUM" "$SHORT_LOG" 15`，使用全新日志。打标签前执行 `node tests/delivery/release-gate.mjs "$TARGET_COMMIT" "$APP_ROOT" "$SHORT_LOG"`，要求 ready 为 true 且退出码为 0。长测和专用账号在线对话不属于发布门槛，仅在用户另行要求时执行。
- 核对远端 main、版本和标签未被占用，推送指向已验提交的 `vX.Y.Z` 标签。检查 GitHub Actions、公开下载、SHA-256 和隔离安装。禁止移动已发布标签。

## 中断与恢复

任一关键验证失败、依赖缺失或冲突归属不明时停止推进，不推送；保留候选和失败证据。仅中止本次发起且尚未完成的合并或挑选。网络失败先核对远端实际状态再决定是否重试。已发布错误用单独的 revert 修复提交走同一验证流程，不改写公共历史。
