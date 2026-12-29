# Feature guide

**English** · [简体中文](features.md)

Walk through a reading progress bug: an empty document should show 0% progress, and scrolling past the end should show 100%.

## 1. Choose a project and permissions

Add a project from the sidebar. The directory is on the machine running the service. Check it with `/pwd`. To isolate the fix, use `/worktree` and choose a starting branch and a name for the new branch.

The sidebar follows the project order in Settings. Pinned projects come first, followed by other authorized projects, then directories found only in conversation history. New messages do not reorder authorized projects.

Click a folder or press Enter to expand or collapse it. Drag the folder icon, name or empty space on its button to reorder projects on the current page within the pinned or unpinned group. On touchscreens, press and hold the folder before dragging. With a keyboard, focus the folder, press Space, use Up or Down, then press Space to drop or Escape to cancel. Dragging is disabled while filtering. Use Settings to move projects across pages. Reordering does not move directories or change permissions.

Right-click a chat and choose **Pin chat** to put it at the top of its project without opening it. You can pin up to 200 chats, most recently pinned first. The server saves pins and project order. Favorites last only for this connection. A pinned favorite appears only in its project until you unpin it. Archiving hides the pin, restoring brings it back, and permanent deletion removes it.

Choose a model and reasoning effort in the composer. The lightning bolt next to the model shows the service tier: outlined for standard, filled for fast. Click it to inspect or change the tier. Click **Plan** to toggle plan mode without sending a message or changing permissions.

Click the shield button or use `/permissions` to inspect permissions. Standard choices apply immediately to this chat. Full Access, custom profiles and command presets require confirmation. CLI defaults stay unchanged.

Permission options blocked by project policy stay visible but disabled. If a feature is missing, check **Settings → Local diagnostics → Advanced diagnostics** for a missing method or incompatible field. After updating the CLI with its installer, wait for tasks and approvals to finish, then check and confirm the reload under **Settings → About & updates → CLI version & updates**. Web UI checks each feature again rather than relying on the version number.

Choose **Implement plan** in Plan mode to review or edit the new conversation name. It defaults to the original name, then the first useful plan heading or a summary of the first user message. Leave the field blank to use the suggestion. When you confirm, Codex starts a new conversation in Default mode in the same project. It keeps the model, reasoning effort, permissions and service tier. Only the approved plan carries over, not the message history, drafts, attachments or queued tasks. Once implementation starts, a clipboard marks the plan source and a hammer marks the implementation. You can rename either conversation independently.

The plan stays visible during submission. If the outcome is unknown, choose **Check implementation receipt** to check the original request instead of starting another conversation.

By default, Web UI does not limit concurrent tasks. In **Settings → Account & models → Task execution**, select **Custom**, enter a positive integer and save. Conversations, side questions, recaps and automations share the limit. Lowering it does not interrupt running tasks. If you reach the limit, wait for another task to finish and try again.

### Switch response styles

To explore an idea before editing, enable **Chat mode** under **Settings → Appearance & Interaction → Response style**. It's off by default. The composer now lets you switch between **Chat** and **Work**. This changes how Codex responds, **not the model, Plan mode, tools or approval policy**. Codex can still edit files and run commands in Chat.

- **Chat** offers adaptive, concise or detailed answers. With **Visual aids** on, answers can include math, diagrams, charts and interactive examples. Try “Explain compound interest with adjustable principal and interest rate.” Sliders run locally without another model request. Image previews use existing attachments and authorized project files, not image search.
- **Work** keeps the usual Codex responses. Switching preserves your draft and conversation and takes effect on the next turn. Additional guidance stays with the active turn. Native queues don't support separate Chat instructions, so wait for the current turn to finish or switch to Work before queuing a message.

Copy under your message preserves the original text and line breaks, without images. When supported by the CLI, **Fork from this reply** opens a new conversation with history up to and including that completed reply. The original conversation and workspace files stay unchanged.

If you stop a reply and the CLI does not save its last part, the page marks the fragment as temporary. Copy it before leaving the conversation if you want to keep it.

Turning the feature off displays past replies as ordinary Markdown. Turn it back on to restore their charts. If the switch is unavailable, check whether your CLI supports per-turn application context.

Select a footnote number to read the note in the same reply. Select ↩ to return to the corresponding reference. Wide tables scroll horizontally, and task list checkboxes are read-only.

## 2. Diagnose the problem before editing

In the project that calculates reading progress, send:

> Find the function that calculates reading progress. What does it return for an empty document, a negative offset and an offset past the end? List the steps to reproduce each case without editing files.

Sent messages appear immediately so you can start typing the next one. If delivery fails, the message returns to the composer. If you have already started typing, **Insert original message** puts the original text before your new draft and combines their attachments. If the combined files exceed the limit, both drafts stay intact. Remove some files and try inserting again. If the first message is confirmed unsent, review it and choose **Retry sending the first message**. If delivery is unverified, check the receipt or conversation history before sending again.

After checking the scope and write permissions, continue in the same conversation:

> Fix those three edge cases. Add and run tests for each one. Leave other modules unchanged.

The status line shows the current activity and, after five seconds, elapsed time. Open **Permissions** in the composer to check the sandbox and approval policy in effect for this turn.

After a model connection drops, the turn shows **Retrying** only when the CLI reports a retry. Waiting for output alone does not mean the turn failed. For a proxy authentication error (HTTP 407), select **Open proxy settings**. If the stream simply stopped, check both the network and the proxy. When the browser or local service goes offline, a notice appears at the top of the workspace. The page syncs automatically when the connection returns.

While Codex works, add instructions, respond to approvals or ask a separate question with `/btw Why isn't checking the offset enough?`. Use `/subagents` to inspect delegated work or `/agents` to switch between projects.

With `/side question` or `/btw question`, the side chat shows your question immediately. If the previous answer is still running, the new question sends automatically when it finishes. Choose **Cancel waiting** before it sends to remove it. Returning to the main chat does not stop the side chat.

![Task center with conversations, status and actions](screenshots/agents.png)

### Preview files in the sidebar

Select a file link in a reply to open it at the referenced lines. Configuration templates such as `.env.example` and development documents under `.git/local-docs/` open read-only. A lock in the file tree means you can open the template or copy its path, but not edit or download it. To read shared documents from a linked worktree, add both the main repository and the worktree as projects. Real `.env` files, keys and other Git internals stay protected.

For files outside projects, choose **Allow read-only access**, check the folder and scope, then confirm. Under **Settings → Projects & permissions → Read-only preview folders** you can also add an absolute folder path on the server or revoke access. A grant covers subfolders and applies to all paired devices on this instance. It does not add a project.

The page automatically retries transient read failures. If the file does not exist yet, open the original link again once it does. The sidebar does not poll protected paths or ask you to grant access to system folders.

## 3. Verify and commit

- Use `/diff` to inspect this turn's changes. Read the implementation in the editor and rerun the tests in the project terminal.
- Use `/review` with a specific question, such as “Can an empty document still cause division by zero?”
- Check the entire workspace in the Git panel. It may include earlier edits. Stage by file or hunk, review the staged changes, then commit and push.

![Line-by-line changes to the reading progress function](screenshots/review.png)

## 4. Continue or reuse your setup

If a setting changed elsewhere, compare the current value with your draft. Choose **Keep draft and use latest baseline**, review your changes and save, or choose **Discard draft and use current values** to drop your edits. If the connection drops after a write, wait for the page to check the actual value before submitting again. Settings drafts last only for the current unlocked workspace.

| Goal | Action |
| --- | --- |
| Return to this fix | Use `/rename Reading progress fix`, then find it later with `/resume Reading progress`. |
| Try another solution | Use `/fork` to branch the conversation. It preserves context but doesn't copy files. Use a worktree to isolate files. |
| Share results | Download Markdown with `/export`. Check the code, paths and conversation before sharing. |
| Reuse review instructions | Save a prompt or command with `/presets`. Compare the existing contents before overwriting a slot. |
| Schedule checks | Choose a project, task and schedule in `/automations`. Keep the service running and check the inbox for results. |
| Migrate from another tool | In `/import`, select Claude Code or Cursor. Scan and review categories, destinations and conflicts before confirming writes. |

[All commands](commands.en.md) · [Overview](overview.en.md)
