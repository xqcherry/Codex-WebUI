// Native protocol contract. No user config, account, model turns or real service.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import {
  nativePermission,
  permissionChoice,
} from "../apps/bff/permissions.mts";
import { codexLauncher } from "../apps/bff/compat.mts";

const launcher = await codexLauncher();
const dir = await mkdtemp(join(tmpdir(), "webui-native-parity-"));
const cwd = join(dir, "project");
const run = async (experimentalApi, verify) => {
  const proc = spawn(launcher, ["app-server"], {
    cwd,
    env: { ...process.env, CODEX_HOME: dir },
    stdio: ["pipe", "pipe", "ignore"],
  });
  const closed = once(proc, "close");
  const pending = new Map();
  const notifications = [];
  const lines = createInterface({ input: proc.stdout });
  let id = 0;
  lines.on("line", (line) => {
    const msg = JSON.parse(line);
    if (pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    } else if (msg.method) {
      notifications.push(msg);
    }
  });
  const deadline = setTimeout(() => proc.kill("SIGKILL"), 15000);
  function call(method, params) {
    const request = ++id;
    const response = new Promise((resolve) => pending.set(request, resolve));
    proc.stdin.write(JSON.stringify({ id: request, method, params }) + "\n");
    return Promise.race([
      response,
      closed.then(() => {
        throw new Error("CLI closed while awaiting " + method);
      }),
    ]);
  }
  async function rpc(method, params) {
    const response = await call(method, params);
    assert.equal(response.error, undefined, JSON.stringify(response.error));
    return response.result;
  }
  try {
    await rpc("initialize", {
      clientInfo: { name: "webui_native_parity", version: "1" },
      capabilities: { experimentalApi },
    });
    proc.stdin.write('{"method":"initialized"}\n');
    await verify(rpc, call, notifications);
  } finally {
    proc.stdin.end();
    try {
      await closed;
    } finally {
      clearTimeout(deadline);
      lines.close();
    }
  }
};

try {
  await mkdir(cwd);
  await writeFile(
    join(dir, "config.toml"),
    `
model_provider = "fixture"
default_permissions = ":workspace"
[model_providers.fixture]
name = "Fixture"
base_url = "http://127.0.0.1:1/v1"
wire_api = "responses"
[permissions.fixture]
extends = ":read-only"
description = "Verification profile"
`,
  );
  await run(false, async (rpc, call, notifications) => {
    const { data } = await rpc("permissionProfile/list", { cwd });
    assert.deepEqual(
      data
        .filter((p) => p.allowed)
        .map((p) => p.id)
        .sort(),
      [":danger-full-access", ":read-only", ":workspace", "fixture"],
    );
    const denied = await call("thread/start", { cwd, permissions: "fixture" });
    assert.match(denied.error?.message ?? "", /requires experimentalApi/);
    const { thread } = await rpc("thread/start", { cwd });
    const threadId = thread.id;
    const set = (params) =>
      rpc("thread/goal/set", { threadId, origin: "user", ...params });
    const get = () => rpc("thread/goal/get", { threadId });
    assert.equal((await get()).goal, null);
    const { goal } = await set({
      objective: "Verify native goal persistence",
      status: "paused",
    });
    assert.equal(goal.objective, "Verify native goal persistence");
    await set({ objective: "Verify native goal update" });
    assert.equal((await get()).goal.objective, "Verify native goal update");
    assert.equal((await set({ status: "active" })).goal.status, "active");
    assert.equal((await set({ status: "paused" })).goal.status, "paused");
    assert.equal(
      (await rpc("thread/goal/clear", { threadId, origin: "user" })).cleared,
      true,
    );
    assert.equal((await get()).goal, null);
    assert.ok(
      notifications.some(
        (event) =>
          event.method === "thread/goal/updated" &&
          event.params.threadId === threadId,
      ),
    );
    assert.ok(
      notifications.some(
        (event) =>
          event.method === "thread/goal/cleared" &&
          event.params.threadId === threadId,
      ),
    );
  });
  await run(true, async (rpc) => {
    assert.equal(permissionChoice.safeParse({ kind: "full" }).success, false);
    assert.equal(
      permissionChoice.safeParse({ kind: "profile", id: "fixture" }).success,
      false,
    );
    await assert.rejects(
      nativePermission(rpc, cwd, {
        kind: "profile",
        id: ":danger-full-access",
        confirmed: true,
      }),
      /不允许选择/,
    );
    await assert.rejects(
      nativePermission(rpc, cwd, {
        kind: "profile",
        id: "unknown",
        confirmed: true,
      }),
      /不允许选择/,
    );
    for (const [permissions, sandbox, approvalPolicy, approvalsReviewer] of [
      [":read-only", "readOnly", "on-request", "user"],
      [":workspace", "workspaceWrite", "on-request", "user"],
      [":workspace", "workspaceWrite", "on-request", "auto_review"],
      [":danger-full-access", "dangerFullAccess", "never", "user"],
      ["fixture", "readOnly", "on-request", "user"],
    ]) {
      // This allocates native state only; it never starts a turn.
      const state = await rpc("thread/start", {
        cwd,
        permissions,
        approvalPolicy,
        approvalsReviewer,
      });
      assert.equal(state.activePermissionProfile?.id, permissions);
      assert.equal(state.sandbox?.type, sandbox);
      assert.equal(state.approvalPolicy, approvalPolicy);
      assert.equal(state.approvalsReviewer, approvalsReviewer);
    }
  });
  console.log(
    "Native goal RPC and notifications; profile discovery, gating and native readback: OK",
  );
} finally {
  await rm(dir, { recursive: true });
}
