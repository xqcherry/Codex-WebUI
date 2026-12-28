# Slash command reference

**English** · [简体中文](commands.md)

Type `/` in the composer to browse six command groups. Search by English command name or by label in your interface language. Use ↑ and ↓ to navigate, Tab to select and Esc to close. Press Enter to run a complete command. For a partial match, select the command first.

The tables follow the release menu order. Replace the example text with your own. Where no arguments are shown, enter just the command. A disabled item needs a CLI capability, project, conversation or runtime condition that isn't currently available.

## Conversation tools

| Command | Purpose | Example or action |
| --- | --- | --- |
| `/new` | Start a conversation in this project | The previous conversation stays in history. |
| `/resume` | Search and resume by keyword | `/resume Reading progress` |
| `/rename` | Rename this conversation | `/rename Empty document fix` applies immediately. Omit the name to open the editor. |
| `/fork` | Branch from the end of this conversation | Try another approach with the same context. This doesn't create a Git branch. |
| `/clear` | Switch to a blank conversation | Same as `/new`. Keeps history. |
| `/copy` | Copy the latest reply | Review the text in the panel before copying. |
| `/find` | Search this conversation | Enter a keyword and jump between matches. |
| `/history` | Recall previous inputs | Selecting an entry fills the draft without sending it. |
| `/templates` | Manage prompt templates | Save review instructions and insert them into future drafts. |
| `/export` | Export this conversation | Confirm the filename to download Markdown. |
| `/recap` | Summarize in a temporary session | Leaves the original context intact. Long conversations may include only recent messages in the summary. |
| `/compact` | Compact the current context | Confirm before continuing a long conversation. |
| `/archive` | Archive this conversation | Restore it from archived conversations. |
| `/delete` | Permanently delete the conversation and native history | Check related conversations first. Deletion is irreversible but leaves project files intact. |

## Models and execution

| Command | Purpose | Example or action |
| --- | --- | --- |
| `/model` | Choose a model and reasoning effort | Search with `/model gpt`. An exact model ID can apply directly. |
| `/fast` | Set the conversation's service tier | Use the CLI default, standard or fast, depending on the model. |
| `/permissions` | Inspect or change permissions and approval policy | Without arguments, open the permissions list. With arguments, review and confirm a preset. |
| `/plan` | Toggle plan mode | `/plan Plan a database migration` sends the prompt in plan mode. |
| `/goal` | Set or manage a conversation goal | `/goal Fix the failing unit tests`, then `/goal pause` or `/goal resume`. |
| `/review` | Start a code review | `/review Check for concurrent writes` |
| `/diff` | Inspect this turn's changes | Open the Git panel for the full workspace diff. |

**Preset arguments:** These forms require support from your local CLI. Replace `MODEL_ID` with the full ID from the model list. Reasoning effort and service tier are optional.

```text
/model MODEL_ID --reasoning=medium --speed=standard
/permissions :read-only --approval-policy=on-request --reviewer=user
```

The second command opens the permissions panel for review. You can also generate commands from your current settings in `/presets`.

## Tasks and agents

| Command | Purpose | Example or action |
| --- | --- | --- |
| `/agents` | Open the task center | Filter by project and state, inspect details or open a conversation. |
| `/tasks` | View task activity | Check progress and pending actions. |
| `/subagents` | Inspect this conversation's subagents | Expand the tree, read a child conversation or ask a follow-up. |
| `/side` | Ask a temporary side question | `/side Explain optimistic locking` |
| `/btw` | Alias for `/side` | `/btw Does this change require a data migration?` |
| `/ps` | List background terminals for this conversation | Check commands and their status. |
| `/stop` | Stop all background terminals in this conversation | Review the process list and confirm. This isn't the control for stopping one reply. |
| `/automations` | Manage scheduled tasks and the inbox | Create, edit, pause or resume schedules and read results. |

## Projects and extensions

| Command | Purpose | Example or action |
| --- | --- | --- |
| `/project` | Add a project | Choose a directory on the service host and authorize access. |
| `/worktree` | Manage Git worktrees | Create an isolated directory from a branch or inspect existing worktrees. |
| `/pwd` | Show the working directory | Check where the task runs. |
| `/cwd` | Alias for `/pwd` | Displays the path without switching projects. |
| `/init` | Generate project instructions | Preview `AGENTS.md` before writing it. |
| `/import` | Migrate from Claude Code or Cursor | Choose a source, scan, select items and preview the result. |
| `/skills` | Search skills or MCP servers | `/skills review` |
| `/mcp` | Inspect MCP servers | Use `/mcp verbose` for details when inventory is supported. Otherwise, open configuration. |
| `/hooks` | Inspect hooks and extensions | Check trigger events, sources and trust status. |
| `/plugins` | Browse the plugin marketplace | Search plugins and check installation status. |
| `/experimental` | Manage experimental options | Review pending changes before applying them. |
| `/memories` | Inspect local memory settings | Check configuration sources and enabled options. |

## Appearance and interaction

| Command | Purpose | Example or action |
| --- | --- | --- |
| `/title` | Set window title fields and order | `/title project-name app-name`. Use `/title --clear` to clear fields. |
| `/statusline` | Configure the status bar below the composer | `/statusline model project-name --colors`. Use `--no-colors` to disable colors or `--clear` to clear fields. |
| `/theme` | Preview and switch syntax themes | Compare language samples without changing light or dark mode. |
| `/focus` | Toggle focus mode | Run again to exit. |
| `/density` | Toggle interface spacing | Switch between compact and standard spacing. |
| `/window` | Open a separate window | Allow the site to open new windows in your browser. |

With arguments, `/title` and `/statusline` override only the current tab. To save defaults, open the panel without arguments, adjust the settings and save.

## Settings and help

| Command | Purpose | Example or action |
| --- | --- | --- |
| `/status` | Inspect conversation status | Check the current project, model and known usage. |
| `/usage` | Check account limits | View quota information returned by the account. |
| `/warnings` | Inspect CLI warnings | Diagnose configuration or compatibility issues. |
| `/config` | Open settings | Change language, default model or permissions. |
| `/presets` | Manage preset slots 0–9 | Save prompts or commands. Preview before overwriting. |
| `/help` | Browse keyboard shortcuts | Search by action name or key combination. |
| `/logout` | Sign out of Codex | Confirm to sign out of the CLI. To lock only the browser, use the Web UI lock instead. |

[Feature guide](features.en.md) · [Overview](overview.en.md)
