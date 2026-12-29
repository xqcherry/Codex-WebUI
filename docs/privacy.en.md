# Sessions and data

[简体中文](privacy.md) · [Back to the README](../README.md)

**You host the workspace. The model may run elsewhere.** Before opening a project, check which Linux user runs the service, which directory it opens and where Codex sends requests.

- **Linux host** — Files stay in the project directory. Terminal commands run as the service user. Codex CLI manages sign-in, configuration and native history. Its default home is `~/.codex`.
- **Web UI** — Project lists and workspace preferences live under `$CODEX_HOME/webui/`. When you implement a plan, `plan-links.json` stores only the IDs of the implementation and source conversations, not their titles or plan text. Pairing uses `$CODEX_HOME/.webui-access.json`. Keep the whole directory private.
- **Browser** — The browser receives conversation text, source code and command output. Site data includes display preferences, a local device ID, an HttpOnly cookie and a per-tab session credential. Clearing it does not erase conversations on the host.
- **External services** — Requests to your configured model provider can include prompts, project context and tool output. MCP tools, Git remotes and shell commands can also communicate over the network.

## Pick up a conversation

For a native install, use the same Linux user, `CODEX_HOME` and project path. Let the CLI finish its turn, then select the conversation in the sidebar. After the browser turn finishes, run `codex resume` in the project directory and select the conversation. The sidebar is not a log of every batch run.

Close the terminal client before writing in the browser. If another client holds the chat, confirm it has released the session, then select **Released in the other client**. Before switching back, resolve approvals and retries and let tasks finish. If the session is still busy, use **Chat actions → Return to terminal → Release idle write access** where available, or shut down the Web service normally before resuming.

If the chat stays read-only after you exit the terminal, a Codex CLI background process may still hold it. Check for other running tasks before managing the CLI daemon in that environment.

A fresh `CODEX_HOME` gives you separate local history and settings. It does not isolate files readable by the same OS user or guarantee separate provider accounts. [Docker](docker.en.md) uses separate volumes by default. Avoid concurrent Web UI instances writing to the same data directory.

When an error offers **Diagnostic details**, expand it to copy the diagnostic ID, source, error code and, when available, time, stage, retry count and outcome. This information excludes conversation text, requests, paths and credentials. Share it instead of a full screenshot or service log.

## Connect another device

Keep the service on loopback. [Forward the port over SSH](installation.en.md#access-and-data) from the device you want to use, then pair with the link generated on the host. A phone needs its own connection. Don't expose the port directly to the internet.

Treat the link like a workspace key: someone with access could run shell commands. Keep links, cookies and tokens out of screenshots, logs and issues. If a link leaks, reset the key in the launcher to revoke it and the associated sessions. Revoke exposed provider credentials separately.
