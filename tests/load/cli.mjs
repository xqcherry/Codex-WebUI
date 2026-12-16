#!/usr/bin/env node
// Only the protocol schema and version come from the installed CLI. All stdio
// traffic stays inside this test process. No credentials, inference or writes.
import { execFileSync } from "node:child_process";
import { createInterface } from "node:readline";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
const home = process.env.CODEX_HOME;
assert.equal(home, join(process.env.LOAD_ROOT, ".codex"));
const cwd = join(process.env.LOAD_ROOT, "project");
const opts = { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] };
const args = process.argv.slice(2);
const version = execFileSync("codex", ["--version"], opts).trim();
if (args[0] === "--version") {
  console.log(version);
  process.exit(0);
}
if (args[1] === "generate-json-schema") {
  assert.equal(args[0], "app-server");
  execFileSync("codex", args, opts);
  process.exit(0);
}
assert.deepEqual(args, ["app-server", "--stdio"]);
const threads = Array.from({ length: 1000 }, (_, i) => {
  const id = "00000000-0000-4000-8000-" + String(i).padStart(12, "0");
  return {
    id,
    cwd,
    path: join(home, "sessions", "load-" + id + ".jsonl"),
    source: "cli",
    originator: "codex-tui",
    threadSource: "user",
    ephemeral: false,
    forkedFromId: null,
    parentThreadId: null,
    attachedToThreadId: null,
    extra: null,
    environments: [
      { environmentId: "local", cwd, runtimeWorkspaceRoots: [cwd] },
    ],
    updatedAt: 1700000000 - i,
    preview: "load",
    name: "样本 " + i,
  };
});
const model = "load-fixture";
const rows = new Map(threads.map((t) => [t.id, t]));
const out = (m) => process.stdout.write(JSON.stringify(m) + "\n");
const notify = (method, params) => out({ method, params });
const jobs = new Map();
function end(threadId) {
  const turn = jobs.get(threadId);
  if (!turn) return;
  clearInterval(turn.timer);
  jobs.delete(threadId);
  notify("turn/completed", {
    threadId,
    turn: { id: turn.id, status: "interrupted" },
  });
}
for await (const line of createInterface({ input: process.stdin })) {
  const { method, id, params: p } = JSON.parse(line);
  if (id == null) continue;
  const ok = (result) => out({ id, result });
  switch (method) {
    case "initialize":
      ok({
        platformOs: "linux",
        codexHome: home,
        userAgent: p.clientInfo.name + "/" + version.split(" ")[1],
      });
      break;
    case "thread/loaded/list":
    case "thread/queue/list":
      ok({ data: [], nextCursor: null });
      break;
    case "model/list":
      ok({
        data: [
          {
            id: model,
            model,
            displayName: "Load fixture",
            hidden: false,
            inputModalities: ["text"],
            isDefault: true,
            defaultReasoningEffort: "low",
            supportedReasoningEfforts: [
              { reasoningEffort: "low", description: "" },
            ],
          },
        ],
        nextCursor: null,
      });
      break;
    case "config/read":
      ok({
        config: {
          model,
          model_reasoning_effort: "low",
          approvals_reviewer: "user",
        },
        origins: {},
        layers: null,
      });
      break;
    case "thread/goal/get":
      ok({ goal: null });
      break;
    case "thread/list": {
      const start = Number(p.cursor || 0),
        end = start + p.limit;
      ok({
        data: p.archived ? [] : threads.slice(start, end),
        nextCursor: !p.archived && end < threads.length ? String(end) : null,
      });
      break;
    }
    case "thread/read":
      ok({ thread: rows.get(p.threadId) });
      break;
    case "thread/resume":
      ok({
        thread: rows.get(p.threadId),
        model,
        reasoningEffort: "low",
        approvalsReviewer: "user",
        approvalPolicy: "on-request",
        sandbox: { type: "readOnly" },
      });
      break;
    case "thread/turns/list": {
      const name = rows.get(p.threadId).name;
      const items = Array.from({ length: 10000 }, (_, i) => ({
        type: "userMessage",
        id: String(i),
        content: [{ type: "text", text: name + " / 消息 " + i }],
      }));
      ok({
        data: [{ id: "history", items, status: "completed" }],
        nextCursor: null,
      });
      break;
    }
    case "turn/start": {
      const threadId = p.threadId,
        turnId = randomUUID(),
        itemId = randomUUID();
      assert(!jobs.has(threadId));
      ok({ turn: { id: turnId } });
      notify("item/started", {
        threadId,
        turnId,
        item: { id: itemId, type: "agentMessage", text: "" },
      });
      let n = 0;
      const tick = () => {
        // Fixed-size cycles ensure samples compare equivalent load.
        if (n++ % 30 === 0)
          notify("item/started", {
            threadId,
            turnId,
            item: { id: itemId, type: "agentMessage", text: "" },
          });
        notify("item/agentMessage/delta", {
          threadId,
          turnId,
          itemId,
          delta:
            " S" + Number(threadId.slice(-12)) + ":" + n + " " + Date.now(),
        });
      };
      jobs.set(threadId, { id: turnId, timer: setInterval(tick, 500) });
      break;
    }
    case "turn/interrupt":
      end(p.threadId);
      ok({});
      break;
    case "account/read":
    case "thread/unsubscribe":
      ok({});
      break;
    default:
      out({ id, error: { code: -32601, message: "test method unavailable" } });
  }
}
for (const job of jobs.values()) clearInterval(job.timer);
