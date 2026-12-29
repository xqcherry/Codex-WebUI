# Changelog

All notable changes to this project are documented here.
This project follows [Semantic Versioning](https://semver.org/).

## 3.3.1

- Drag project folders directly in the sidebar to reorder them without a separate handle.
- Make release publishing more reliable when GitHub is slow to show drafts or uploaded files.

## 3.3.0

- Pin conversations within each project and keep pins across restarts.
- Reorder projects with a mouse, touch or keyboard and share the order between the sidebar and settings.
- Keep typing while a message is being sent, restore rejected messages with attachments and check uncertain submissions without sending them twice.
- Queue side questions while an answer is in progress and cancel them before they are sent.
- Keep the plan preview and edited title visible while starting an implementation and check its receipt if the connection drops.
- Show actionable errors in English and Chinese and distinguish automatic retries from failed tasks.
- Keep session controls accessible in narrow windows and show full project paths and conversation titles on hover or keyboard focus.

## 3.2.0

- Toggle Plan mode separately from permissions and review permission changes from the shield menu.
- Name the implementation conversation before starting an approved plan and distinguish it from the source conversation with separate icons.
- Keep plan approval actions visible while scrolling through long plans.
- Run tasks without a Web UI concurrency limit by default, or set a shared limit in Settings without interrupting active tasks.
- Follow footnotes within the same reply and return to the original reference, even when a streamed reply starts with a footnote definition.
- Scroll wide Markdown tables horizontally and keep read-only task lists aligned across views.
- Show the copy button as soon as a sent message appears.

## 3.1.4

- Copy the original text and line breaks from your own messages without including images.
- Start a new conversation from a completed reply when supported by the CLI, keeping the original conversation and workspace files unchanged.
- Open frequently used panels faster by preloading data and reusing recent results.
- Keep expanded task pages visible during refresh and reduce duplicate reads when loading related tasks.
- Prevent repeated reconnects during long-running tasks and keep slow clients from interrupting updates in other tabs.

## 3.1.3

- Keep the selected model, reasoning effort, permissions and service tier when implementing a plan in a new conversation. The new conversation starts in Default mode, and the original stays in Plan mode.
- Find release notes for current and past versions in the English changelog.

## 3.1.2

- Fix a bug that hid sandbox permissions, memory, plugins and appearance settings after a Codex CLI upgrade. Check each feature when the CLI connects or reconnects instead of relying on its version number.
- Check sandbox permissions and default permissions separately. Show options blocked by project policy as disabled.
- Let users change the session picker layout and reasoning summaries independently when the CLI supports them.
- Show missing methods and incompatible fields in **Settings → Local diagnostics → Advanced diagnostics**. Reload the CLI under **Settings → About & updates** to check again after an upgrade.

## 3.1.1

- Show full project paths on hover or keyboard focus in the sidebar. Wrap long paths in both light and dark themes.
- Fix excess spacing around tables and misaligned task checkboxes in plan cards. Let wide tables scroll horizontally on narrow screens.

## 3.1.0

- Show sent messages immediately and track progress on the active reply. Recover a failed message and its attachments without overwriting a newer draft.
- Start implementation directly from the latest plan card and prevent older plans from triggering it.
- Open file links at the referenced line in the sidebar. Grant or revoke read-only access to folders outside a project.
- Group Git actions in the sidebar and let users right-click files to copy their paths. Improve keyboard focus in dialogs and keep controls within reach on smaller screens.
- Add a CLI session handoff demo and explain workspace privacy in both guides.

## 3.0.0

- Add an optional Chat mode under **Settings → Appearance & Interaction → Response style**. Switch between Chat and Work in the same conversation without losing drafts or changing tool permissions.
- Choose adaptive, concise or detailed replies. Enable visual aids to display formulas, diagrams, charts and interactive examples, including in saved replies.
- Reduce scroll jumps in long streaming replies and mark content that was not saved when a response was interrupted.
- Keep the Send button accessible on narrow phone screens.

## 2.3.3

- Keep plan mode, plan approvals and queued messages available after Codex CLI upgrades by checking the interfaces the CLI actually supports.
- Show the current activity below the conversation and elapsed time after five seconds. Highlight requests for approval or input separately.
- Show the active sandbox and approval policy under **Mode & permissions**.

## 2.3.2

- Publish the exact Linux archives and Docker images tested on x64 and ARM64 instead of rebuilding them after verification.
- Check both language guides, installation commands and package contents before release.
- Verify public downloads, offline installation and access to both Docker architectures after publication.

## 2.3.1

- Ship native Linux ARM64 packages alongside x64 packages. One installer selects and verifies the archive for your architecture.
- Publish Docker images for both architectures so you can deploy with the supplied `compose.yaml` instead of building from source.
- Simplify installation, upgrade and rollback instructions in the English and Chinese guides.

## 2.3.0

- Detect desktop and headless installations automatically. Servers no longer need GTK.
- Add the `codex-webui` command to start and stop the service, inspect logs and diagnose setup issues.
- Check for updates, upgrade, roll back or uninstall without losing projects, sessions or login details.
- Restore the previous service after a failed upgrade, including installations that use the original service defaults.

## 2.2.0

- Expand the command menu from 16 to 54 commands, including session search, imports, plugins and appearance settings.
- Track parallel work in the task center, ask follow-up questions with `/side` or `/btw`, and isolate changes in Git worktrees.
- Add a Docker Compose setup that builds from source, checks service health and preserves data across container restarts.
- Include desktop and mobile screenshots in the Linux archive so the guides also work offline.

## 2.1.0

- Focus the workspace on 16 slash commands for projects, conversations, permissions, planning and code review.
- Manage goals with `/goal` and resume them after a restart. Keep the draft if an approved plan fails to start in a new conversation.
- Keep permission prompts steady as options change and require a second confirmation for full access.
- Search branches and commits in `/review` and keep highlighted code visible as streamed replies move into history.

## 2.0.2

- Use regular font weight for tool calls and their output so they are easier to scan alongside replies.

## 2.0.1

- Use English by default and add a setting to switch to Simplified Chinese.
- Refresh the workspace and Git review screenshots in both READMEs.
- Adopt the MIT license and include it in release archives.

## 2.0.0

- Install Codex Web UI on Linux x64 from a prebuilt archive with a SHA-256 checksum, without cloning or building the project.
- Launch the workspace from the desktop application menu using your existing Codex CLI login and sessions.
- Publish installation packages automatically when a release tag is pushed.
