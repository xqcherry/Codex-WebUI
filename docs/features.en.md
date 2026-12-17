# Feature guide

**English** · [简体中文](features.md)

Walk through a reading progress bug: an empty document should show 0% progress, and scrolling past the end should show 100%.

## 1. Choose a project and permissions

Add a project from the sidebar. The directory is on the machine running the service. Check it with `/pwd`. To isolate the fix, use `/worktree` and choose a starting branch and a name for the new branch.

Choose a model and reasoning effort in the composer. The lightning bolt next to the model shows the service tier: outlined for standard, filled for fast. Click it to inspect or change the tier. Check `/permissions` and start with read-only access if you just want to investigate.

## 2. Diagnose the problem before editing

In the project that calculates reading progress, send:

> Find the function that calculates reading progress. What does it return for an empty document, a negative offset and an offset past the end? List the steps to reproduce each case without editing files.

After checking the scope and write permissions, continue in the same conversation:

> Fix those three edge cases. Add and run tests for each one. Leave other modules unchanged.

The status line shows the current activity and, after five seconds, elapsed time. Open **Mode & permissions** in the composer to check the sandbox and approval policy in effect for this turn.

While Codex works, add instructions, respond to approvals or ask a separate question with `/btw Why isn't checking the offset enough?`. Use `/subagents` to inspect delegated work or `/agents` to switch between projects.

![Task center with conversations, status and actions](screenshots/agents.png)

## 3. Verify and commit

- Use `/diff` to inspect this turn's changes. Read the implementation in the editor and rerun the tests in the project terminal.
- Use `/review` with a specific question, such as “Can an empty document still cause division by zero?”
- Check the entire workspace in the Git panel. It may include earlier edits. Stage by file or hunk, review the staged changes, then commit and push.

![Line-by-line changes to the reading progress function](screenshots/review.png)

## 4. Continue or reuse your setup

| Goal | Action |
| --- | --- |
| Return to this fix | Use `/rename Reading progress fix`, then find it later with `/resume Reading progress`. |
| Try another solution | Use `/fork` to branch the conversation. It preserves context but doesn't copy files. Use a worktree to isolate files. |
| Share results | Download Markdown with `/export`. Check the code, paths and conversation before sharing. |
| Reuse review instructions | Save a prompt or command with `/presets`. Compare the existing contents before overwriting a slot. |
| Schedule checks | Choose a project, task and schedule in `/automations`. Keep the service running and check the inbox for results. |
| Migrate from another tool | In `/import`, select Claude Code or Cursor. Scan and review categories, destinations and conflicts before confirming writes. |

[All commands](commands.en.md) · [Overview](overview.en.md)
