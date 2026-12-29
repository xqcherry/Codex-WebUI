# Architecture

**English** · [简体中文](architecture.md)

The browser connects to a local web service, which runs Codex CLI. The CLI handles conversations and model calls. The service handles files, Git and interactive terminals directly.

```mermaid
flowchart TD
    Browser["Browser · React"] -->|HTTP requests| BFF["Local service · Fastify"]
    BFF -->|Events and responses| Browser
    BFF <-->|Standard input and output| CLI["Codex CLI · app-server"]
    CLI <-->|Model requests and replies| Provider["Configured provider"]
    CLI <-->|Native configuration and history| Home["CODEX_HOME"]
    BFF <-->|Project list and preferences| WebData["CODEX_HOME/webui"]
    BFF <-->|Files and Git| Repo["Project workspace"]
    BFF <-->|node-pty| Shell["Interactive terminal"]
    CLI -->|Tasks within granted permissions| Repo
```

## Components

| Component | Stack | Responsibilities |
| --- | --- | --- |
| `apps/web` | React, TypeScript, Vite, xterm.js | Displays conversations, changes and terminals. Handles drafts, command selection and approvals. |
| `apps/bff` | Node.js, Fastify, Zod, node-pty | Serves static files and same-origin APIs, validates requests and paths, and manages CLI processes, events and local tools. |
| `packages/protocol` | TypeScript | Shares protocol types, field parsers and the capability flags reported by the service. |

## How a message travels

1. **Connect.** The service starts `codex app-server --stdio`, verifies the data directory and checks each protocol and configuration capability. An access link pairs the browser with the service. The CLI manages provider authentication separately.
2. **Submit.** The browser posts a message to `/api/v1/action`. The service checks the project and session, calls `thread/start` or `thread/resume`, then begins the turn with `turn/start`.
3. **Stream.** The service converts CLI notifications into events and streams them through `/api/v1/events` as `text/event-stream`. The browser sends approvals and requested input to `/api/v1/answer`.
4. **Recover.** After a brief disconnect, the browser can request missed events by generation and sequence number. After a restart or when events fall outside the cache window, the service returns a state snapshot. Reopening a conversation reads messages from native history, not the event cache.

The event stream reconnects using its own cursor. For ordinary read-only requests, the browser retries transient failures up to three times, after about 1, 2 and 4 seconds. A server-specified delay takes precedence. Retries pause while offline. Writes do not use this path: if delivery is uncertain, the browser checks the original request ID for a receipt instead of resending the message. The CLI decides whether to retry a model request.

On each connection or reconnection, the service checks RPC parameters and response shapes and reads the current configuration. It tests writes, revision conflicts and readback in a temporary `HOME` and `CODEX_HOME` without changing user settings. The browser uses the reported capabilities. The service also checks policy and actual results when handling a request.

These APIs are internal to the Web UI. Slash commands are UI shortcuts and need not correspond to CLI methods. For example, `/density` changes browser spacing and `/diff` opens the changes view.

When Chat is selected, the service passes a turn-scoped presentation preference through `additionalContext` on `turn/start`. It does not rewrite the user message or make an extra model request. Switching back to Work stops adding this preference; past context remains in native history. `CODEX_HOME/webui/expressions.json` stores preferences, conversation choices and turn display flags, not message bodies.

## Data and permissions

- **Browser:** Stores preferences such as language, light or dark mode and spacing. Clearing site data doesn't delete native conversations.
- **Local service:** Listens on `127.0.0.1:43101` by default. It checks Host, Origin, session and page credentials. Pairing links grant workspace access. Keep them out of logs and public messages.
- **Codex CLI:** Stores native history and configuration in `CODEX_HOME`. Web UI data lives in its `webui/` subdirectory. Run only one Web UI instance per data directory.
- **Read-only preview folders:** Grants are separate from projects, stored in `CODEX_HOME/webui/preview-roots.json` and shared by paired devices on this instance. Each preview rechecks the folder identity. A grant does not provide project, edit, download or terminal access or send contents to a model.
- **Projects and terminals:** Use the host or container filesystem. Model approval rules don't govern commands you type in a terminal. Those run with the service account's system permissions.

For remote access, use [SSH port forwarding](installation.en.md#access-and-data). See [Docker deployment](docker.en.md) for mounts, persistence and isolation limits.
