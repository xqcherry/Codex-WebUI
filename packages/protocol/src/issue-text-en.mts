import type { IssueCode } from "./issues.mts";

export const en: Record<IssueCode, string> = {
  "thread.sideCursorRepeated": "The side chat returned a repeated history cursor",
  "filesystem.projectMove": "The target project is missing or has a different pin status",
  "filesystem.projectMissing": "Project not found",
  "thread.pinSettings": "Pin settings are corrupt or incompatible. The original file was preserved",
  "thread.pinLimit": "You can pin up to 200 chats",
  "thread.pinArchived": "Archived chats cannot be pinned",
  "auth.access": "Invalid or expired access token",
  "auth.addressInvalid":
    "Sign-in URL verification failed. Check CLI and pairing",
  "auth.busy": "Finish the current account operation first",
  "auth.expired": "Pairing expired",
  "auth.forbidden": "This account does not have access to the resource",
  "auth.limit": "Too many attempts. Try again later",
  "auth.loginBusy": "Sign-in pending. Retry later",
  "auth.logoutUnknown":
    "The CLI did not confirm sign out. Check the account status",
  "auth.origin": "Invalid request origin",
  "auth.provider":
    "The model service rejected your credentials. Check your account",
  "auth.quota":
    "Usage unavailable. Check CLI sign-in and connectivity. History remains available",
  "auth.refused":
    "Request denied: unclear scope or session-wide approval required",
  "auth.sessionUnconfirmed":
    "This page is locked. The local service has not confirmed disconnection of other tabs",
  "auth.unnecessary":
    "The current account or provider does not require sign in",
  "config.appendUnsupported":
    "The target TOML could not be extended without changing existing content",
  "config.backupMissing": "No matching configuration backup",
  "config.busy": "Updating configuration. Retry later",
  "config.changed": "The configuration changed elsewhere. Your edits were kept",
  "config.chatDisabled": "Enable Chat mode first",
  "config.complexValue": "Complex assignments. Original unchanged",
  "config.directoryDenied":
    "Invalid configuration directory permissions or path",
  "config.directoryLink": "Configuration directory cannot be a symlink",
  "config.environmentChanged":
    "Environment settings changed. Your edits were kept",
  "config.environmentDuplicate": "Duplicate environment name",
  "config.environmentLimit": "Maximum 40 environments per project",
  "config.expressionRequired": "Choose a response mode",
  "config.featureDuplicate": "Duplicate experimental features",
  "config.featureFormat":
    "The feature configuration could not be edited without disturbing the original file",
  "config.featureManaged":
    "Experimental features changed or are managed by policy",
  "config.featureUnconfirmed":
    "The CLI did not confirm the experimental settings",
  "config.featuresChanged":
    "Experimental features changed. Your edits were kept",
  "config.fullAccessConfirmation":
    "The CLI defaults to Full Access. Explicitly confirm Full Access to use it here",
  "config.instructionsBackup": "No matching instruction backup",
  "config.instructionsChanged":
    "The instructions file changed. Your draft was kept",
  "config.instructionsPreview": "Instructions changed. Preview again",
  "config.instructionsUnchanged": "Instructions unchanged",
  "config.invalid": "Invalid configuration. Check your input",
  "config.invalidKey": "Invalid configuration entry",
  "config.invalidToml": "Could not fully validate TOML. Original preserved",
  "config.memoryBusy":
    "Wait for the current conversation to finish before changing memories",
  "config.memoryChanged": "Memory settings changed. Check the current settings",
  "config.memoryClearUnknown":
    "Clearing memory was not confirmed. Check the current contents",
  "config.memoryDisabled":
    "The active Codex configuration disables native memory migration",
  "config.memoryManaged":
    "Memory settings are overridden by project or administrator configuration",
  "config.memoryPath": "Unexpected local memory directory path or permissions",
  "config.memoryWriteUnknown":
    "Check the current memory settings against the CLI write result",
  "config.modelBackupMissing": "No model or reasoning changes to restore",
  "config.nativeChanged": "Native settings changed. Preview again",
  "config.pathDenied":
    "Invalid configuration path. Check links and permissions",
  "config.permissionDenied":
    "This permission profile is not allowed for the current project",
  "config.permissionUnmatched":
    "The current sandbox does not map to a native permission profile",
  "config.pickerChanged": "Session layout changed. Check the current settings",
  "config.pickerManaged":
    "The session picker layout is controlled by another configuration layer",
  "config.pickerUnknown": "Check the CLI session layout settings",
  "config.pluginFormat":
    "This project plugin setting cannot be updated without changing other TOML content",
  "config.policyChanged":
    "The configuration or native policy changed. Your edits were kept",
  "config.policyDenied": "Native policy forbids this change",
  "config.preferencesLocked":
    "Preferences are incompatible or damaged. The original file was preserved",
  "config.presetManaged": "This slot comes from another configuration layer",
  "config.presetPreview": "Preset confirmation changed. Preview the edit again",
  "config.presetUnchanged": "The preset is unchanged",
  "config.presetUnknown":
    "Check the current presets against the CLI write result",
  "config.presetUnsupported":
    "The current permissions do not map to a native preset",
  "config.presetsChanged": "Preset configuration changed. Your edits were kept",
  "config.previewChanged": "Confirmation changed. Preview again",
  "config.projectDisabled":
    "Project configuration disabled by CLI. Trust unchanged",
  "config.projectInactive": "Project configuration disabled by CLI",
  "config.reasoningChanged":
    "Reasoning summary settings changed. Check the current settings",
  "config.reasoningManaged":
    "The reasoning summary setting is controlled by another config layer",
  "config.reasoningUnknown": "Check the CLI reasoning summary settings",
  "config.receiptMismatch":
    "The CLI write receipt does not match the configuration. Check the current settings",
  "config.rollbackConflict":
    "Verification failed and file changed. Check original and backup",
  "config.rolledBack":
    "Native settings did not take effect. The original was restored. Check project trust, configuration precedence and policies",
  "config.sandboxUnsupported": "Unsupported sandbox. Adjust CLI settings",
  "config.selectionRequired": "Select settings first",
  "config.settingsChanged":
    "External settings changes or incompatible version. Original preserved",
  "config.settingsLimit": "Settings file full. Original preserved",
  "config.shapeUnsupported": "Unsupported configuration structure",
  "config.statusChanged": "Status line settings changed. Your edits were kept",
  "config.statusInvalid": "Invalid status-line field or option",
  "config.statusManaged":
    "Status-line settings are overridden by project or administrator settings",
  "config.statusUnknown": "Check the CLI status line settings",
  "config.themeChanged": "The syntax theme changed. Check the current settings",
  "config.themeManaged":
    "Syntax theme is overridden by administrator configuration",
  "config.themeMissing":
    "The syntax theme does not exist or is no longer available",
  "config.themeStorage": "The browser could not save the color preference",
  "config.themeUnknown": "Check the CLI syntax theme",
  "config.titleChanged": "Title settings changed. Your edits were kept",
  "config.titleInvalid": "Invalid title fields",
  "config.titleManaged":
    "Title settings are overridden by project or administrator settings",
  "config.titleUnknown": "Check the CLI title settings",
  "config.unchanged": "Configuration unchanged",
  "config.unsafeFile": "Invalid file type, permissions or size",
  "config.userOnly": "Only for user settings",
  "config.writeUnknown":
    "Save outcome unknown. Your edits were kept. Check the current settings",
  "connection.asset":
    "The display component did not load. Original content is preserved",
  "connection.invalidResponse": "The local service sent an invalid response",
  "connection.limited": "Too many requests. Try again later",
  "connection.lost": "Connection to the local service was lost",
  "connection.offline":
    "You’re offline. The connection will resume when you’re back online",
  "connection.sync": "Reconnecting · sending paused",
  "connection.timeout": "The local service took too long to respond",
  "connection.unavailable": "Local service temporarily unavailable",
  "connection.workspace": "Workspace unavailable. Check the local connection",
  "filesystem.absolutePath": "Enter an absolute path",
  "filesystem.apiLink": "This endpoint is not a file or change link",
  "filesystem.approvalExpired": "Directory confirmation expired. Check again",
  "filesystem.attachmentEncoding": "The attachment is not UTF-8 text",
  "filesystem.attachmentFormat":
    "The attachment is not a supported image or text file",
  "filesystem.attachmentLimit":
    "Up to 8 nonempty attachments, 10 MiB each and 25 MiB total",
  "filesystem.attachmentName": "Invalid attachment name",
  "filesystem.attachmentRead":
    "Could not read the attachment. Check the file format",
  "filesystem.attachmentSize": "Attachment too large or invalid",
  "filesystem.browseDenied": "Cannot browse directory",
  "filesystem.busy": "File operation in progress",
  "filesystem.changed": "File changed",
  "filesystem.createDenied": "No permission to create folders here",
  "filesystem.createFailed": "Check the folder and try again",
  "filesystem.denied": "Insufficient file permissions",
  "filesystem.directoryName": "Invalid folder name",
  "filesystem.directoryProtected": "Directory unavailable or protected",
  "filesystem.directoryRequired": "Choose a specific, non-system folder",
  "filesystem.downloadChanged": "The file changed during the download",
  "filesystem.downloadLimit": "File exceeds 16 MiB download limit",
  "filesystem.editLimit": "Content exceeds 1 MiB",
  "filesystem.exists": "Destination file already exists",
  "filesystem.extensionDirectory":
    "The project extension directory path or permissions are invalid",
  "filesystem.fileRequired": "Select a file",
  "filesystem.gitMetadata":
    "Only local development documents can be previewed inside .git",
  "filesystem.guideChanged": "The draft or target changed. Preview it again",
  "filesystem.guideExists":
    "The project already has AGENTS.md. The existing file was not changed",
  "filesystem.imageDecode":
    "The image cannot be decoded. Choose a different image",
  "filesystem.invalidLink": "Invalid or unsupported link",
  "filesystem.invalidPath": "Invalid file path",
  "filesystem.linkOutside": "File outside available authorized projects",
  "filesystem.missing": "File or directory not found",
  "filesystem.nameConflict": "A file or folder with this name already exists",
  "filesystem.operationFailed":
    "File operation failed. Check path, permissions and disk",
  "filesystem.ownerOnly": "Only regular files you own can be modified",
  "filesystem.pathChanged": "Path changed",
  "filesystem.projectBusy": "Updating project",
  "filesystem.projectChanged": "Project directory changed",
  "filesystem.projectRequired": "Add and confirm a project directory first",
  "filesystem.protected": "Protected path",
  "filesystem.readChanged": "The file changed while being read",
  "filesystem.readOnly": "File is read-only",
  "filesystem.realPath": "Enter the actual absolute path, not an alias",
  "filesystem.removing": "Removing project",
  "filesystem.rootChanged":
    "Folder changed or access revoked. Confirm the folder again",
  "filesystem.rootLimit": "Read-only folder limit reached",
  "filesystem.selectDirectory": "Choose a directory",
  "filesystem.sensitive":
    "Credentials and sensitive settings cannot be previewed",
  "filesystem.sensitiveDirectory": "Cannot authorize sensitive directories",
  "filesystem.special": "Links, mount points and special files are unsupported",
  "filesystem.storageFull": "Not enough disk space",
  "filesystem.unreadable": "Directory unreadable",
  "filesystem.versionConflict": "File version changed. Compare again",
  "git.activeConflict": "Resolve conflicts or pending operations first",
  "git.barePath": "Select the actual bare repository path",
  "git.bareRequired": "Local remote must be a bare repository",
  "git.baseChanged": "Base branch changed",
  "git.baselineChanged": "Base changed. Confirm again",
  "git.branchConfigured": "Target already has branch settings",
  "git.branchExists": "Branch name unavailable or taken",
  "git.branchInUse": "This branch is checked out in another worktree",
  "git.branchName": "Invalid branch name",
  "git.branchRequired": "Select a valid branch",
  "git.branchUnavailable": "Target branch invalid or taken",
  "git.branchUnconfirmed": "Check whether the new branch was created",
  "git.busy": "Finish the current Git operation first",
  "git.changed": "Git state changed. Confirm again",
  "git.checkoutChanged":
    "The workspace or branch changed. Review it before confirming",
  "git.commitMissing": "The review commit does not exist in this repository",
  "git.configBusy": "Repository configuration busy. Retry later",
  "git.configLimit": "Git config too large to verify tracking",
  "git.configOwner": "Current user must own the config file",
  "git.conflict": "Conflicts or incomplete changes",
  "git.conflictChanged": "Conflicts changed. Review the latest contents",
  "git.currentBranch": "Switch branches first",
  "git.diffLimit": "Changes too large to preview",
  "git.diverged":
    "The branch diverged or the remote changed. Fetch and compare first. No force update was made",
  "git.emptyStash": "No changes to stash",
  "git.fetchedBranchChanged":
    "Fetched, but current branch changed. Review again",
  "git.hunkRequired": "Select a valid hunk",
  "git.incompleteChanges": "Incomplete changes. Narrow the workspace",
  "git.indexBusy": "Index locked. Wait for Git operations",
  "git.indexLimit": "Index invalid or too large",
  "git.indexLocked": "Index locked. Retry later",
  "git.indexPath": "Unverifiable paths in index",
  "git.initialCommit": "Create an initial commit first",
  "git.invalidBranch": "Invalid branch name",
  "git.invalidIndex": "Index file invalid or too large",
  "git.largePatch":
    "The diff is too large or incomplete. Enter a message manually",
  "git.localBranchRequired": "Switch to a local branch first",
  "git.manyFiles": "Too many staged files. Enter a message manually",
  "git.markers": "Resolve all conflict markers first",
  "git.mergeCherryPick": "Only single-parent commits can be cherry-picked",
  "git.noCommits": "Switch to a branch with commits",
  "git.noMerge": "No merge or rebase in progress",
  "git.noRemote":
    "No usable remote. Check the HTTPS, SSH, or local bare repository address",
  "git.noStagedChanges": "No staged changes available for full preview",
  "git.notRepository": "Not a standard Git repository root",
  "git.objectDirectory": "Invalid Git object directory",
  "git.objectWrite": "Could not create Git object",
  "git.operationBusy": "Another Git operation is pending",
  "git.operationLink": "Git state cannot be a symlink",
  "git.otherBranch": "Choose another branch",
  "git.outputLimit": "Git output too large. Narrow the scope",
  "git.overwrite":
    "This operation would overwrite local files. Save or stash them first",
  "git.previewChanged": "HEAD, index or workspace changed. Preview again",
  "git.projectBusy":
    "A Git operation is already running in this project. Wait for it to finish",
  "git.projectChanged": "Project directory replaced",
  "git.publishedCommit":
    "Already on remote tracking branch. Do not rewrite published history",
  "git.readFailed":
    "Could not read Git in isolation. Check bubblewrap and the repository state",
  "git.rebaseReview": "Rebase contains actions requiring separate review",
  "git.remoteAuth":
    "Remote authentication or host verification failed. Check your access",
  "git.remoteBranchMissing": "The remote branch does not exist",
  "git.remoteChanged": "Branch, commit or remote changed. Confirm again",
  "git.remoteHooks": "Local remote contains hooks. Use its server URL",
  "git.remoteOwner": "Local remote changed or not owned by current user",
  "git.remotePolicy": "Use the remote service for repositories with policies",
  "git.remoteService": "Access via the remote service",
  "git.remoteUnavailable": "Remote address unavailable",
  "git.resolutionRequired": "Select a resolution",
  "git.revertMerge": "Only single-parent commits can be undone",
  "git.reviewChanged":
    "The review branch or HEAD changed. Select the target again",
  "git.rootRequired": "Select repository root",
  "git.sideRequired": "Choose ours or theirs",
  "git.sshUnavailable": "SSH requires a local agent and verified host record",
  "git.stagedChanged": "Branch or staged content changed. Confirm again",
  "git.stashBinary":
    "Untracked content includes large or binary files. Stash tracked files only",
  "git.stashChanged": "Stash changed",
  "git.syncBusy": "Project syncing",
  "git.syncUnknown":
    "Sync was not confirmed. Check the remote address, network and permissions, then verify the result",
  "git.temporaryIndex": "Invalid temporary index",
  "git.trackedChanges": "Commit or stash tracked changes first",
  "git.trackingFailed": "Pushed, but tracking update failed. Fetch again",
  "git.treeSchedule":
    "Cancel the associated schedule or wait for the task to finish",
  "git.treeTask": "Tasks or pending requests are still active",
  "git.treeTerminal": "Close the terminal in this worktree first",
  "git.treeWriting": "The workspace is being updated",
  "git.unmerged": "The branch has unmerged commits and was kept",
  "git.unresolved": "Unresolved conflicts remain",
  "git.unstagedRequired": "Select a file with unstaged changes",
  "git.unverifiedPath": "Operation contains unverifiable paths",
  "git.worktreeChanged": "Worktree changed. Preview again",
  "git.worktreeDirectory": "Worktree must be outside the main repository",
  "git.worktreeDirty":
    "Check worktree lock, status and uncommitted or ignored files",
  "git.worktreeExists": "Worktree path already exists",
  "git.worktreeLimit": "Worktree list too large",
  "git.worktreeLink": "Invalid worktree link file",
  "git.worktreeMismatch": "Worktree does not match main repository",
  "git.worktreeParent": "Invalid worktree parent path or permissions",
  "git.worktreePointer": "Invalid worktree pointer",
  "git.worktreeUnregistered":
    "Only worktrees registered and created by this client can be removed",
  "git.worktreeUnsupported": "Only standard linked worktrees are supported",
  "git.worktreeVerification": "Worktree link verification failed",
  "git.writeUnknown":
    "The Git write was not confirmed. Check the repository state",
  "integration.catalogChanged":
    "The plugin catalog or configuration changed. Review the plugin details again",
  "integration.catalogMissing":
    "The CLI did not return the local extension catalog",
  "integration.catalogPartial": "Some extension catalogs could not be loaded",
  "integration.commandDepth":
    "A command or agent source directory is nested too deeply",
  "integration.commandLimit":
    "There are more than 128 command and agent source entries",
  "integration.duplicateImport": "Duplicate migration items",
  "integration.extensionChanged": "Extension or config changed. Review again",
  "integration.extensionFormat":
    "Extension config cannot be updated without loss",
  "integration.extensionId": "Unsupported extension ID",
  "integration.extensionManaged": "This entry changed or is managed by policy",
  "integration.hookBusy":
    "Wait for project tasks to finish before changing hook trust",
  "integration.hookChanged": "The hook changed. Check its current state",
  "integration.hookCount": "Hook script directory exceeds the 128-entry limit",
  "integration.hookDepth": "Hook script nesting exceeds the import limit",
  "integration.hookExists":
    "Hook scripts could not be written without overwriting existing files",
  "integration.hookLimit": "Hook source exceeds the import size limit",
  "integration.hookLinks":
    "Hook script directory contains links or special files",
  "integration.hookManaged":
    "Trust for this hook is managed or cannot be edited",
  "integration.hookSize": "Hook scripts exceed the combined 8 MiB limit",
  "integration.hookTrustFormat":
    "The hook trust record cannot be updated without rewriting unrelated configuration",
  "integration.hookTrustMissing": "There is no user trust record to revoke",
  "integration.hooksMissing": "The CLI did not return hooks for this directory",
  "integration.hooksPartial": "Some hook settings have errors or warnings",
  "integration.importBusy":
    "A migration is already being processed. Try again shortly",
  "integration.importChanged":
    "The source or destination changed. Scan and preview again",
  "integration.importFile": "The CLI did not produce valid migration output",
  "integration.importUnconfirmed":
    "The CLI did not confirm the conversation import",
  "integration.importValidation":
    "The isolated CLI did not confirm the conversion. No project files were written",
  "integration.importWrite": "Could not write imported files",
  "integration.installChanged": "Installation contents changed. Check again",
  "integration.instructionsEncoding": "Source instructions must be UTF-8 text",
  "integration.instructionsLimit": "The source instructions exceed 1 MiB",
  "integration.marketAddress":
    "Enter a credential-free HTTP(S) Git URL or GitHub owner/repo",
  "integration.marketChanged":
    "The marketplace source or configuration changed. Preview it again",
  "integration.marketContents":
    "The marketplace contains duplicate plugins or sources with invalid paths or permissions",
  "integration.marketExists":
    "This marketplace name or source is already registered",
  "integration.marketFailed": "The CLI did not change the marketplace source",
  "integration.marketInUse":
    "Uninstall or clear user plugins that reference this source first",
  "integration.marketManifest":
    "The marketplace manifest is invalid or lists non-local plugins",
  "integration.marketPath":
    "Choose a marketplace directory within your home folder containing a local plugin catalog",
  "integration.marketUpgrade":
    "The CLI did not finish updating the Git marketplace",
  "integration.mcpAddress":
    "Enter an HTTPS or local HTTP address without credentials, query or fragment",
  "integration.mcpAuth":
    "Server needs authentication. Check local authorization",
  "integration.mcpBusy": "Loading MCP server inventory",
  "integration.mcpCall": "MCP tool call failed",
  "integration.mcpChanged": "Service state changed",
  "integration.mcpConfigChanged":
    "Server configuration changed. Check the current settings",
  "integration.mcpDisabled": "Enable this HTTP server first",
  "integration.mcpExists": "Server name taken",
  "integration.mcpFormat": "Complex server configuration. Original preserved",
  "integration.mcpLayer": "Select a server configuration layer",
  "integration.mcpList": "The CLI did not return a valid MCP inventory",
  "integration.mcpName": "Server name already exists",
  "integration.mcpSelection": "Select a server in this configuration layer",
  "integration.mcpUnavailable":
    "Server unavailable. Check address, permissions and process",
  "integration.mcpUnconfirmed":
    "Connection unconfirmed. Check server address and process",
  "integration.mcpWriteUnsupported":
    "Cannot update server config without loss. Original preserved",
  "integration.memoryBackup":
    "Memory import was not confirmed. A backup was kept. Check the import history",
  "integration.memoryChanged":
    "Memory source or destination changed. Scan and preview again",
  "integration.memoryLimit":
    "The memory source or destination exceeds the read limit",
  "integration.memoryScope":
    "The existing memory resources belong to another project and were left unchanged",
  "integration.memoryTemplate":
    "Existing memory extension instructions differ from the native template and were kept",
  "integration.memoryUnavailable":
    "The CLI did not verify memory resources for this project",
  "integration.memoryUnknown":
    "Native memory import is unconfirmed. Check the import history",
  "integration.pluginFailed":
    "The CLI did not complete the operation. Check the plugin source and installation status",
  "integration.pluginImportUnknown":
    "Plugin import is unconfirmed. Check installed extensions",
  "integration.pluginInstallFailed":
    "The CLI did not finish installation. Check the marketplace source and installed extensions",
  "integration.pluginList":
    "The CLI did not return a verifiable user plugin list",
  "integration.pluginSourceChanged":
    "Plugin source or user configuration changed. Scan and preview again",
  "integration.pluginUnknown":
    "Check the result of the plugin operation. It was not repeated",
  "integration.pluginUntrusted":
    "The CLI has not marked this project as trusted. Project plugin settings are not available",
  "integration.previewChanged": "Preview changed. Review again",
  "integration.projectBusy":
    "Wait for project tasks to finish before applying the migration",
  "integration.projectHooksChanged":
    "Hook verification failed and the destination changed. Check the project hook files",
  "integration.projectHooksPartial":
    "Project hook validation failed. Other project imports can continue",
  "integration.projectHooksTrusted":
    "Revoke this project's existing hook trust records before importing",
  "integration.projectHooksUnconfirmed":
    "The CLI did not verify any importable project hooks",
  "integration.projectList":
    "The CLI did not confirm this project's migration list",
  "integration.projectSettingsPartial":
    "Project settings or MCP validation failed. Other project imports can continue",
  "integration.recapMcp":
    "The current MCP settings could not be isolated for the recap",
  "integration.sessionChanged":
    "The conversation source or project settings changed. Scan and preview again",
  "integration.sessionFileLimit":
    "The conversation source is empty or larger than 32 MiB",
  "integration.sessionImportUnknown":
    "Native session import is unconfirmed. Check the import history",
  "integration.sessionList":
    "The CLI did not return a verifiable conversation list",
  "integration.settingsFile":
    "The user settings source has an unexpected file type or size",
  "integration.settingsPath":
    "The user settings source has an unexpected path or permissions",
  "integration.skillChanged": "Skill files changed",
  "integration.skillConfigChanged":
    "Skill configuration changed. Preview again",
  "integration.skillCount":
    "The source skills directory contains more than 128 entries",
  "integration.skillCreateFailed":
    "The skill directory could not be created without replacing existing files",
  "integration.skillDefinition":
    "Select a skill folder with SKILL.md up to 128 KiB",
  "integration.skillDirectory": "Skill directory too large or path unsupported",
  "integration.skillExists": "Skill already exists. Nothing overwritten",
  "integration.skillExpired": "Skill unavailable. Select again",
  "integration.skillImportLimit": "The selected skills exceed 32 MiB",
  "integration.skillLimit": "Skill limit: 4 MiB per file, 8 MiB total",
  "integration.skillLinks":
    "Links and special files are not allowed in skill directories",
  "integration.skillManaged": "The skill state changed or is managed by policy",
  "integration.skillMetadata": "Check name and description in SKILL.md",
  "integration.skillMismatch":
    "The native skill state differs from your selection. Check the policy",
  "integration.skillPath": "Invalid skill directory path or permissions",
  "integration.skillRejected":
    "CLI did not recognize the skill. Installation rolled back",
  "integration.skillTargetExists":
    "Destination directory exists. Nothing overwritten",
  "integration.targetDuplicate":
    "Select only one migration item per destination",
  "integration.toggleMissing": "No editable activation setting",
  "integration.userHooksChanged":
    "Hook verification failed and the destination changed. Check the user hook files",
  "integration.userHooksTrusted":
    "Remove the previous user hook trust record before importing",
  "integration.userHooksUnconfirmed":
    "The CLI did not confirm any importable user hooks",
  "integration.userList":
    "The CLI did not confirm the current user's migration items",
  "integration.userPath":
    "The user migration path or permissions are unexpected",
  "operation.answersRequired": "Answer all questions using the given options",
  "operation.busy": "Operation pending",
  "operation.capacity":
    "Concurrent task limit ({limit}) reached. Wait for another task to finish or change the limit in Settings",
  "operation.clipboardRead":
    "Could not read the clipboard. Check browser permissions.",
  "operation.clipboardWrite":
    "Could not copy to the clipboard. Check browser permissions.",
  "operation.conflict": "The operation conflicts with the current state",
  "operation.deletionBlocked":
    "Wait for tasks and pending requests to finish before permanently deleting the conversation",
  "operation.deletionRunning": "Permanently deleting conversation",
  "operation.denied": "You don’t have permission to perform this operation",
  "operation.expression":
    "Could not save chat display settings. The original conversation is still available",
  "operation.hookTrustBlocked":
    "Wait for tasks and pending requests to finish before changing trust for a user hook",
  "operation.hookTrustRunning": "Changing user hook trust",
  "operation.internal":
    "The operation failed. Use the diagnostic ID to investigate",
  "operation.invalid": "Invalid parameters",
  "operation.invalidScope": "Invalid request scope",
  "operation.keyConflict": "Request key conflict",
  "operation.large": "The request is too large",
  "operation.logoutBlocked":
    "Wait for active tasks and pending requests before signing out of Codex",
  "operation.logoutRunning": "Signing out of Codex…",
  "operation.marketBlocked":
    "Wait for tasks and pending requests to finish before changing marketplace sources",
  "operation.marketRunning": "Changing a plugin marketplace source",
  "operation.memoryBlocked":
    "Wait for tasks and pending requests to finish before changing memories",
  "operation.memoryImportBlocked":
    "Wait for tasks and pending requests to finish before migrating project memory",
  "operation.memoryImportRunning": "Project memory migration is in progress",
  "operation.memoryRunning": "Updating local memories",
  "operation.missing": "The requested resource was not found",
  "operation.pluginBlocked":
    "Wait for tasks and pending requests to finish before changing plugins",
  "operation.pluginImportBlocked":
    "Wait for tasks and pending requests to finish before migrating plugins",
  "operation.pluginImportRunning": "User plugin migration is in progress",
  "operation.pluginRunning": "Changing a project plugin",
  "operation.pluginUserRunning": "Changing a user plugin",
  "operation.receiptUnknown":
    "No verified receipt. Check history. Nothing resent",
  "operation.render":
    "This section could not be displayed. Other features are still available",
  "operation.requestClosed": "Request processed or expired",
  "operation.requestExpired": "Request expired",
  "operation.runLogFull": "Run history full",
  "operation.scheduleAccepted": "Schedule accepted. Check history",
  "operation.scheduleChanged": "Schedule changed. Reopen the editor",
  "operation.scheduleClosed": "This schedule has run or was canceled",
  "operation.scheduleEnded": "Schedule ended",
  "operation.scheduleLimit": "Maximum 64 schedules",
  "operation.scheduleStorage": "Scheduling storage error. Execution paused",
  "operation.scheduleUnconfirmed": "Automation submission unconfirmed",
  "operation.sessionImportBlocked":
    "Wait for tasks and pending requests to finish before importing conversations",
  "operation.sessionImportRunning": "Conversation migration is in progress",
  "operation.settingsImportBlocked":
    "Wait for tasks and pending requests to finish before migrating user settings",
  "operation.settingsImportRunning": "User settings migration is in progress",
  "operation.submissionUnknown":
    "Delivery unverified · Draft saved. Nothing was resent",
  "operation.unavailable": "Unavailable",
  "operation.unknown":
    "Outcome unknown. Check the result. The operation was not repeated",
  "operation.unrecognized":
    "The operation did not finish. Check the current state",
  "operation.warningScope":
    "The warning scope does not match the current project",
  "provider.catalogUnavailable": "Model catalog unavailable",
  "provider.disconnected": "The model response stream was interrupted",
  "provider.dns": "The model service address could not be resolved",
  "provider.effortUnsupported": "Unsupported reasoning effort for this model",
  "provider.fastUnsupported": "The selected model does not support Fast",
  "provider.imagesUnsupported":
    "Model does not support images. Attachments kept",
  "provider.modelMissing": "The current model is unavailable",
  "provider.modelUnavailable": "Model unavailable in CLI. Select another",
  "provider.overloaded": "The model service is busy",
  "provider.rateLimit": "The model service reached a request or usage limit",
  "provider.timeout": "The model connection timed out",
  "provider.unavailable": "The model service is temporarily unavailable",
  "proxy.auth": "Proxy authentication required (HTTP 407)",
  "proxy.failed": "Could not connect to the proxy. Check your proxy settings",
  "proxy.invalidAddress":
    "Enter an HTTP/HTTPS proxy without credentials, paths or query parameters",
  "proxy.invalidConfig": "Invalid proxy configuration. Original preserved",
  "proxy.readFailed": "Could not read proxy settings. Original preserved",
  "proxy.refused": "Proxy connection refused. Check the address and port",
  "proxy.tunnel": "Proxy tunnel failed. Check your proxy settings",
  "runtime.agentPolicy":
    "The CLI did not confirm the approval policy for this read-only follow-up",
  "runtime.agentsUnsupported": "This CLI does not support subagent navigation",
  "runtime.approvalUnknown": "Unknown approval policy. Sending stopped",
  "runtime.binAbsolute": "CODEX_BIN must be an absolute path",
  "runtime.binMissing": "No executable Codex CLI found on PATH",
  "runtime.binUnavailable":
    "The program specified by CODEX_BIN is not executable",
  "runtime.binVersion": "Unrecognized Codex CLI --version output",
  "runtime.busy": "Processing local request",
  "runtime.capability": "The local CLI does not support this operation",
  "runtime.chatUnsupported": "This CLI does not support Chat context",
  "runtime.collaborationModel": "Cannot verify collaboration model",
  "runtime.compactUnsupported": "CLI does not support compaction",
  "runtime.defaultPermission":
    "The CLI did not confirm the default permission settings",
  "runtime.deleteUnsupported":
    "Permanent deletion is not verified for this CLI version",
  "runtime.duplicateFeature":
    "The CLI returned duplicate experimental features",
  "runtime.environment": "Local environment verification failed",
  "runtime.environmentChanged": "Environment changed",
  "runtime.exited": "The local CLI exited",
  "runtime.fastUnsupported": "This CLI does not support Fast",
  "runtime.featureCursor":
    "The experimental feature catalog returned invalid pagination",
  "runtime.featuresUnsupported":
    "This CLI does not support the experimental feature catalog",
  "runtime.forkUnsupported":
    "This CLI does not support forking from a specific reply",
  "runtime.generationChanged":
    "The local service changed. This version is out of date",
  "runtime.goalMismatch": "The CLI returned a goal for the wrong conversation",
  "runtime.goalModelMismatch":
    "The CLI did not confirm the model or reasoning effort selected for the goal",
  "runtime.goalUnsupported": "This CLI does not support Goal",
  "runtime.guideIsolation":
    "The CLI did not confirm read-only isolation for the instructions draft",
  "runtime.handoffUnknown": "Write release unconfirmed. Check local connection",
  "runtime.handshake": "The app-server identity or platform did not match",
  "runtime.homeMismatch": "The CODEX_HOME returned by app-server did not match",
  "runtime.initialization": "Initialization failed",
  "runtime.installChanged": "Installation entry changed. Check again",
  "runtime.instructions":
    "Codex could not read the model instructions file. Check model_instructions_file in this instance’s config.toml",
  "runtime.loadedThreads": "Incompatible thread/loaded/list response",
  "runtime.mcpUnsupported": "This CLI does not expose the MCP inventory",
  "runtime.memoryUnsupported":
    "This CLI does not support project memory migration",
  "runtime.overloaded": "The local CLI is busy. Try again later",
  "runtime.paused": "Local service paused task intake",
  "runtime.pending": "Local requests pending. Retry later",
  "runtime.permissionList":
    "The CLI returned an unsupported permission profile list",
  "runtime.pickerUnsupported":
    "The CLI did not return compatible session picker settings",
  "runtime.planMode": "Plan mode unavailable in local CLI",
  "runtime.planPrompt": "The CLI did not return an implementation prompt",
  "runtime.planUnsupported":
    "This CLI does not support implementing a plan in a new conversation",
  "runtime.pluginImportUnsupported":
    "This CLI does not support user plugin migration",
  "runtime.policyMismatch":
    "The CLI did not confirm the selected permissions or approval policy. The message was not sent",
  "runtime.presetsUnsupported":
    "This CLI does not expose compatible user presets",
  "runtime.probe": "CLI capability check failed",
  "runtime.projectConfig": "The CLI did not return verifiable project settings",
  "runtime.projectImportUnsupported":
    "This CLI does not support project migration",
  "runtime.protocol": "Incompatible CLI protocol",
  "runtime.queueUnsupported": "CLI does not support queuing",
  "runtime.readOnlyMismatch": "Read-only sandbox unconfirmed. Sending stopped",
  "runtime.reasoningUnsupported":
    "The CLI did not return a compatible reasoning summary configuration",
  "runtime.recapIsolation":
    "The CLI did not confirm read-only isolation for the temporary recap session",
  "runtime.recapReset": "The local service changed. Generate the recap again",
  "runtime.reconnecting": "Wait for local service to reconnect",
  "runtime.recovering": "Local service recovering",
  "runtime.rejected": "The CLI rejected this operation",
  "runtime.reloadBusy": "Finish sign-in, tasks, approvals or retries first",
  "runtime.reloadUnconfirmed": "Reconnection unconfirmed. Check diagnostics",
  "runtime.restart":
    "The local service restarted. Check interrupted tasks. Nothing was resubmitted",
  "runtime.reviewReceipt": "Invalid review receipt. Check tasks",
  "runtime.reviewerMismatch":
    "The CLI did not confirm the selected reviewer. The message was not sent",
  "runtime.schemaField": "Missing protocol field",
  "runtime.schemaInvalid":
    "Could not generate or validate the stable app-server protocol",
  "runtime.schemaMethod": "Missing protocol method",
  "runtime.schemaThread": "Missing thread identity field",
  "runtime.sessionImportUnsupported":
    "This CLI does not support project conversation migration",
  "runtime.settingsImportUnsupported":
    "This CLI does not support user settings migration",
  "runtime.setup":
    "Local handshake failed. Check the CLI version, CODEX_HOME permissions and native settings",
  "runtime.sideFork": "The CLI did not confirm the native side-chat fork",
  "runtime.sideHistory": "The CLI did not return valid side-chat history",
  "runtime.sideList": "The CLI did not return a valid saved side-chat list",
  "runtime.sidePolicy":
    "The CLI did not confirm the side chat's read-only environment or model",
  "runtime.sideUnsupported": "This CLI does not support temporary side chats",
  "runtime.snapshotExpired": "The turn snapshot expired",
  "runtime.stdio": "The app-server stdio handshake or read-only probe failed",
  "runtime.stopped": "Local service stopped",
  "runtime.switching": "Service switching. Check thread status",
  "runtime.terminalClosed": "Terminal session ended",
  "runtime.terminalConnections": "Too many terminal connections",
  "runtime.terminalExited": "Terminal exited",
  "runtime.terminalLimit": "Close unused terminals first",
  "runtime.terminalList":
    "The CLI returned an invalid background terminal list",
  "runtime.terminalMissing": "No terminal for this project",
  "runtime.terminalPages": "The CLI returned invalid terminal pagination",
  "runtime.terminalsUnsupported":
    "This CLI does not support native background terminals",
  "runtime.threadState": "Could not verify all native threads",
  "runtime.threadsBusy": "Native thread busy",
  "runtime.threadsUnverified": "Some native threads remain unverified",
  "runtime.tierMismatch":
    "The CLI did not confirm the requested tier. The message was not sent",
  "runtime.timeout": "The local request timed out",
  "runtime.unavailable": "App server unavailable. Check local connection",
  "runtime.versionBusy": "Checking local version",
  "runtime.versionChanged":
    "Installed version or connection changed. Check again",
  "runtime.versionMismatch": "Version differs after reconnect. Verify again",
  "thread.active": "Native turn active. Read-only",
  "thread.agentBusy":
    "The subagent is still running. Wait for the current task to finish",
  "thread.agentMissing":
    "This subagent does not belong to the current conversation or is unavailable",
  "thread.archived": "Select an unarchived conversation",
  "thread.busy": "Native thread busy. Retry later",
  "thread.changed": "Thread changed. Check history",
  "thread.deleteBusy": "Stop this conversation and its related tasks first",
  "thread.deleteChanged":
    "Conversations changed. Review the current deletion scope",
  "thread.deleteUnknown":
    "The CLI has not confirmed deletion. Check your conversation list",
  "thread.exportBusy": "Wait for this turn to finish before exporting",
  "thread.exportCursor": "The history cursor is invalid. Export stopped",
  "thread.exportDuplicate":
    "The history contains duplicate pages. Export stopped",
  "thread.exportEmpty": "There is no text to export",
  "thread.exportName": "Enter a Markdown file name without a path",
  "thread.favoriteLimit": "Maximum 200 favorites per connection",
  "thread.goalChanged": "The goal changed. Check the latest version",
  "thread.goalOwned": "The goal is running in another client",
  "thread.guideScope":
    "Select an unarchived draft conversation from the current project",
  "thread.handoffBusy":
    "Finish pending tasks, approvals and retries before returning to terminal",
  "thread.hasBranches":
    "Independent forks still depend on this conversation. Handle those forks first or archive the conversation instead",
  "thread.history":
    "Conversation history could not be synced. Existing content has been kept",
  "thread.historyChanged": "Conversation history changed",
  "thread.inactive": "Thread running or archived",
  "thread.inputRequired": "Missing thread or content",
  "thread.listChanged": "The session list changed. Search again",
  "thread.missing": "Thread unavailable",
  "thread.occupied": "Another client is writing to this conversation",
  "thread.pathUnavailable": "Native thread path unavailable",
  "thread.planBusy":
    "The original conversation or an implementation of its approved plan is still running",
  "thread.planLinkFailed":
    "Implementation started, but the plan link could not be saved",
  "thread.planMetadataFailed":
    "Implementation started, but some conversation details could not be saved",
  "thread.planNameFailed":
    "Implementation started, but the conversation name could not be saved",
  "thread.planProject":
    "Start implementation in the project this plan belongs to",
  "thread.projectMismatch": "Thread directory mismatch",
  "thread.queueChanged": "The queue changed. Check its first item and length",
  "thread.queueFull": "Queue full",
  "thread.queueHead": "Check queue head and length",
  "thread.queueItemRequired": "Missing queue item",
  "thread.queueUnsupported": "Thread does not support queuing",
  "thread.queued": "Resume or remove queued messages first",
  "thread.recapBusy":
    "Wait for the current turn to finish before generating a recap",
  "thread.recapEmpty": "This conversation has no messages to recap",
  "thread.recapHistory": "The CLI did not return valid history for the recap",
  "thread.relationshipUnknown":
    "The CLI could not verify conversation relationships. Conversations were kept",
  "thread.required": "Missing thread",
  "thread.selectProject": "Select a chat in the current project",
  "thread.sideActive": "Stop the running side question first",
  "thread.sideBusy": "The side chat is still working. Try again shortly",
  "thread.sideChanged": "The side-chat connection changed. Open it again",
  "thread.sideCount": "Too many temporary side chats. End an unused one first",
  "thread.sideDeleteUnknown":
    "The CLI did not confirm deletion of the saved side chat",
  "thread.sideDisconnected":
    "The temporary side chat disconnected. Open it again",
  "thread.sideLimit":
    "This side chat reached its turn limit. End it before starting another",
  "thread.sideMissing":
    "This saved side chat is not attached to the current conversation or is not initialized",
  "thread.sideOwned": "Another paired session is running this side chat",
  "thread.sideParentMissing":
    "The main conversation for this side chat is unavailable",
  "thread.sideReview": "Side chats are not available during this review",
  "thread.sideStarting": "Wait for the side chat to start before stopping it",
  "thread.sideUnsupported":
    "This main conversation does not support saved side chats",
  "thread.tasksChanged": "The task list changed",
  "thread.terminalListChanged": "The background terminal list changed",
  "thread.titleLength": "Conversation titles are limited to 256 characters",
  "thread.titleRequired": "Enter a title",
  "thread.unavailable": "Native thread unavailable",
  "turn.agentAction":
    "Subagent actions only accept a read-only follow-up or stop",
  "turn.changed": "Turn changed",
  "turn.compactBusy": "Cannot steer during compaction",
  "turn.context": "The conversation exceeds the model’s context limit",
  "turn.empty": "Missing content",
  "turn.failed":
    "Execution failed. Codex returned no details that can be displayed",
  "turn.goalInput": "Goal operations do not take chat message parameters",
  "turn.guideMissing":
    "The latest turn does not contain a completed AGENTS.md draft",
  "turn.guideScope":
    "Project instructions generation must start in a separate read-only conversation",
  "turn.guideSteer":
    "Wait for the project instructions draft to finish before sending guidance",
  "turn.interrupted": "The turn was interrupted",
  "turn.modeChange": "Change modes only between turns",
  "turn.permissionAction":
    "This operation does not accept a permission profile",
  "turn.permissionChanged":
    "Permissions changed. Restore the original selection or start a new conversation",
  "turn.planBusy": "Wait for the planning turn to finish before confirming",
  "turn.planChanged": "The plan changed. Preview it again",
  "turn.planMissing": "The latest turn does not contain a completed plan",
  "turn.planScope":
    "Plan implementation must start in a new conversation in the same project",
  "turn.queueMismatch": "Check the turn and queued content",
  "turn.queueStyle":
    "Native queues do not support Chat instructions. Wait for this turn or switch to Work",
  "turn.recapChanged": "The CLI recap turn changed",
  "turn.recapFailed": "The CLI did not produce a valid recap",
  "turn.recapTimeout": "Recap generation timed out. Try again later",
  "turn.retryExpired": "Retry expired. Check history before starting again",
  "turn.retrySandbox": "Retry thread not read-only. Start a new chat",
  "turn.reviewBusy": "Wait for review",
  "turn.reviewScope": "Start a separate session with a review-capable CLI",
  "turn.reviewTarget":
    "The review target does not match the requested operation",
  "turn.sandbox": "The task was limited by the sandbox",
  "turn.sideChanged": "The native side-chat turn changed",
  "turn.styleAction": "Response modes only apply to messages",
  "turn.subagentFailed": "Subagent failed",
  "turn.tierAction": "This operation does not accept a service tier",
  "turn.tierChanged":
    "The service tier changed. Restore the previous selection or start a new conversation",
  "turn.unsent": "First message not sent. Retry in the original tab",
};
