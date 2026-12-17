---
name: codex-webui-development
description: Codex Web UI 功能、修复和分阶段开发。按改动选择本地验证、检查文档和暂存快照，按用户要求提交或同步开发分支。
---

核对工作树和任务起点，保护已有修改。日常从 dev 开始，按用户要求分阶段提交。先看 `pnpm check --plan`，用 `pnpm check` 检查当前差异；已提交的范围使用 `pnpm check --base 起点SHA`（对比至 HEAD）。范围不明确运行 `pnpm check:full`。
前端另查实际界面，后端实测相关成功和失败路径。自动检查需要 Python 3.10+；按组准备 Node、pnpm、Playwright 双浏览器、actionlint 及 Docker。
执行[文档检查](../codex-webui-docs/SKILL.md)，只暂存本次范围，复核 diff 后运行 `pnpm check:staged`（隔离导出整个索引）。失败先定位，不跳过。未经明确要求不推送、不发包。
