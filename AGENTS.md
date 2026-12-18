# Codex Web UI 开发规则

- 本机 Codex CLI 是执行内核，Codex Desktop 是交互参照。复用现有能力，接通真实前后端，不另做 Demo。
- 从中英文 README 和相关代码了解当前行为。优先完成用户指定的任务，避免无关重构。
- 本地开发计划、设计评审和分阶段验收文档统一存放在 `$(git rev-parse --path-format=absolute --git-common-dir)/local-docs/<主题>/`（主工作树即 `.git/local-docs/<主题>/`）。先查已有主题，分阶段文档用 `00-index.md` 串联。不要放进 `docs/`、正式提交或发行包。
- 保护已有改动、配置、会话和运行服务。使用隔离目录验收；远端写入测试只用测试仓库。
- 按实际操作验证变更。前端改动执行 `pnpm build` 并检查相关界面；后端验证真实调用与失败路径。区分真实模型验收和回环测试。
- 开发收尾和每次提交前执行[文档检查 Skill](.agents/skills/codex-webui-docs/SKILL.md)，分别核对工作区和暂存区。仅在用户可见行为、安装部署方式变化或现有说明确实失实时同步相关中英文文档。不要提交内部进度、临时清单和测试日志。
- 日常开发遵循[开发 Skill](.agents/skills/codex-webui-development/SKILL.md)，从 `dev` 开始；用户要求推送才同步，检查对应 GitHub Actions 结果。
- 仅明确要求正式发布时执行[发布 Skill](.agents/skills/codex-webui-release/SKILL.md)。只发布已验收的候选制品，不自行部署。
