---
name: codex-webui-development
description: Codex Web UI 功能、修复和分阶段开发。按改动选择本地验证、检查文档和暂存快照，按用户要求提交或同步开发分支。
---

核对工作树和任务起点，保护已有修改。日常从 dev 开始，按用户要求分阶段提交。先看 `pnpm check --plan`，用 `pnpm check` 检查当前差异；已提交的范围使用 `pnpm check --base 起点SHA`（对比至 HEAD）。范围不明确运行 `pnpm check:full`。
前端另查实际界面，后端实测相关成功和失败路径。自动检查需要 Python 3.10+；按组准备 Node、pnpm、Playwright 双浏览器、actionlint 1.7.9（或 Go 按固定版本运行）及 Docker。浏览器缺失时用 `pnpm exec playwright install chromium firefox` 准备对应版本；已有兼容 Chromium 可显式指定 `CHROMIUM`。
执行[文档检查](../codex-webui-docs/SKILL.md)，只暂存本次范围，复核 diff 后运行 `pnpm check:staged`（隔离导出整个索引）。失败先定位，不跳过。未经明确要求不推送、不发包。

收到推送指令后先核对远端，按范围合入 dev 并复验，不把 dev 整体合入 main。推送后使用 `gh run list --commit 完整SHA` 识别本次 Development checks，检查成功、失败和被取消的区别。没有对应运行时如实报告。只有明确发布才转交[发布 Skill](../codex-webui-release/SKILL.md)。
