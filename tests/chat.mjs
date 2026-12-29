// Real project authorization, receipts, approvals and event transport. Synthetic
// native replies allow exercising interruption paths without running commands.
import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import { watch } from "./stream.mjs";
import "../apps/web/src/submission/submission.test.mjs";
import "../apps/web/src/submission/chat.test.mjs";
import "../apps/web/src/submission/plan.test.mjs";
import "../apps/web/src/side/controller.test.mjs";

test("turn lifecycle and approvals", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "webui-chat-"));
  const cwd = join(root, "project");
  process.env.CODEX_HOME = join(root, "home");
  await mkdir(cwd);
  await mkdir(process.env.CODEX_HOME, { mode: 0o700 });
  const { chat } = await import("../apps/bff/chat.mts");
  const { NativeRejection, NativeTimeout, Problem } =
    await import("../apps/bff/native.mts");
  const { resolveProject, change } = await import("../apps/bff/projects.mts");
  const { WEB_ORIGIN } = await import("../packages/protocol/src/origin.mts");
  const events = new EventEmitter(),
    sent = [],
    calls = [],
    turnParams = [],
    threads = new Map();
  const app = Fastify();
  const sessions = { a: { close: new Set() }, b: { close: new Set() } };
  t.after(async () => {
    events.emit("closed");
    await app.close();
    await rm(root, { recursive: true, force: true });
  });
  const grant = async () => change(cwd, "add", await resolveProject(cwd));
  await grant();
  let turnId = randomUUID(),
    beforeReceipt;
  let chatContext = false,
    announce = false;
  let rejection,
    policy = "on-request",
    sandbox = "readOnly";
  let nextCursor = null,
    planMode = false;
  const planId = randomUUID();
  let failName = false;
  const started = [];
  const native = {
    retire: async () => calls.push("retire"),
    events,
    state: () => ({ online: true, generation: 1, planMode, planApproval: planMode, chatContext, temporarySide: true }),
    send: (m) => sent.push(m),
    call: async (method, p) => {
      calls.push(method);
      switch (method) {
        case "config/read":
          assert.equal(p.cwd, cwd);
          return {
            config: {
              model_provider: "offline",
              model_providers: {
                offline: { experimental_bearer_token: "not-for-browser" },
              },
              model: "custom",
              model_reasoning_effort: "medium",
              mcp_servers: { private: {} },
            },
          };
        case "model/list":
          return {
            data: ["standard", "custom"].map((model) => ({
              model,
              displayName: model,
              hidden: false,
              isDefault: model === "standard",
              inputModalities: ["text"],
              supportedReasoningEfforts: (model === "standard"
                ? ["low"]
                : ["medium", "ultra"]
              ).map((reasoningEffort) => ({ reasoningEffort })),
            })),
          };
        case "thread/start": {
          started.push(p);
          const thread = {
            id: randomUUID(),
            cwd,
            source: "vscode",
            originator: WEB_ORIGIN,
            threadSource: p.threadSource,
            ephemeral: p.ephemeral,
            attachedToThreadId: null,
            forkedFromId: null,
            parentThreadId: null,
            preview: "",
            status: { type: "idle" },
            environments: [
              { environmentId: "local", cwd, runtimeWorkspaceRoots: [cwd] },
            ],
          };
          threads.set(thread.id, thread);
          return {
            thread,
            model: "custom",
            reasoningEffort: "medium",
            approvalPolicy: policy,
            approvalsReviewer: p.approvalsReviewer,
            sandbox: { type: sandbox },
          };
        }
        case "thread/resume":
          return {
            thread: threads.get(p.threadId),
            model: "custom",
            reasoningEffort: "medium",
            approvalsReviewer: p.approvalsReviewer,
            approvalPolicy: policy,
            sandbox: { type: sandbox },
          };
        case "thread/name/set":
          if (failName) throw new NativeRejection("runtime.rejected");
          threads.get(p.threadId).name = p.name;
          return {};
        case "thread/prepareApprovedPlan":
          return { prompt: "Implement the plan." };
        case "thread/turns/list":
          if (planMode) return { data: [{
            id: planId, status: "completed", items: [{ type: "plan", id: "p", text: "# 标题" }],
          }] };
          return { data: [{ status: "completed" }] };
        case "thread/loaded/list":
          return { data: [...threads.keys()], nextCursor };
        case "thread/read":
          return { thread: threads.get(p.threadId) };
        case "turn/steer":
        case "turn/start":
          turnParams.push(p);
          if (rejection) throw rejection;
          if (method === "turn/start") beforeReceipt?.(p.threadId);
          if (announce && method === "turn/start") {
            const notice = {
              method: "turn/started",
              params: { threadId: p.threadId, turn: { id: turnId } },
            };
            events.emit("notice", notice);
            events.emit("notice", notice);
          }
          return { turn: { id: turnId } };
        case "turn/interrupt":
        case "thread/unsubscribe":
          return {};
        default:
          throw Error(method);
      }
    },
  };
  const { handleProblem } = await import("../apps/bff/problem.mts");
  app.setErrorHandler(handleProblem);
  const tasks = chat(
    app,
    native,
    (r) => sessions[r.headers["x-test-session"]],
    async (id) => {
      assert(threads.has(id));
      return { id, cwd, archived: !!threads.get(id).archived };
    },
  );
  const url = await app.listen({ host: "127.0.0.1", port: 0 });
  const post = (path, payload, session = "a") =>
    app.inject({
      method: "POST",
      url: "/api/v1/" + path,
      headers: { "x-test-session": session },
      payload,
    });
  const message = () => ({
    op: "send",
    text: "fixture",
    key: randomUUID(),
    cwd,
  });
  const count = (method) => calls.filter((m) => m === method).length;
  const finish = (threadId) =>
    events.emit("notice", {
      method: "turn/completed",
      params: { threadId, turn: { id: turnId, status: "completed" } },
    });
  await t.test("unsupported turn forks never fall back to a full fork", async () => {
    const response = await post("action", {
      op: "fork", key: randomUUID(), threadId: randomUUID(), lastTurnId: randomUUID(), cwd,
    });
    assert.match(response.body, /不支持从指定回复创建分支/);
    assert.equal(count("thread/fork"), 0);
  });
  await t.test(
    "duplicate keys and lost responses never start a second turn",
    async () => {
      const m = message();
      const [r, copy] = await Promise.all([
        post("action", m),
        post("action", m),
      ]);
      assert.equal(r.statusCode, 200, r.body);
      assert.deepEqual(copy.json(), r.json());
      assert.deepEqual(
        (await post("receipt", { key: m.key })).json(),
        r.json(),
      );
      assert.equal(
        (await post("receipt", { key: m.key }, "b")).statusCode,
        502,
      );
      assert.equal(
        (await post("action", { ...m, text: "different" })).statusCode,
        409,
      );
      assert.equal((await post("action", m, "b")).statusCode, 409);
      assert.equal(count("turn/start"), 1);
      assert.equal(count("thread/start"), 1);
      finish(r.json().threadId);
      rejection = new Problem("operation.unknown");
      const unknown = message();
      const failed = await post("action", unknown);
      assert.equal(failed.json().issue.code, "operation.unknown");
      assert.equal(failed.json().retry, undefined);
      assert.deepEqual((await post("action", unknown)).json(), failed.json());
      assert.equal(count("turn/start"), 2);
      rejection = undefined;
    },
  );
  await t.test(
    "only a definite initial rejection can retry in the same thread and session",
    async () => {
      const before = count("thread/start");
      rejection = new NativeRejection("runtime.rejected");
      const { threadId, retry } = (await post("action", message())).json();
      assert.ok(retry);
      rejection = undefined;
      const resume = { ...message(), threadId, retry };
      assert.equal(
        (await post("action", { ...resume, key: randomUUID() }, "b"))
          .statusCode,
        409,
      );
      const result = await post("action", resume);
      assert.deepEqual(result.json(), { threadId });
      assert.equal(
        (await post("action", { ...resume, key: randomUUID() })).statusCode,
        409,
      );
      assert.equal(count("thread/start"), before + 1);
      finish(threadId);
    },
  );
  await t.test(
    "existing thread: only native refusal is a definite rejection",
    async () => {
      const threadId = threads.keys().next().value;
      const before = count("turn/start");
      for (const fault of [
        new NativeRejection("runtime.rejected"),
        new Problem("operation.unknown"),
      ]) {
        rejection = fault;
        const msg = { ...message(), threadId };
        const result = (await post("action", msg)).json();
        assert.equal(result.threadId, threadId);
        assert.equal(
          result.rejected === true,
          fault instanceof NativeRejection,
        );
        assert.equal(result.retry, undefined);
        assert.deepEqual(
          (await post("receipt", { key: msg.key })).json(),
          result,
        );
      }
      rejection = undefined;
      assert.equal(count("turn/start"), before + 2);
    },
  );
  await t.test(
    "project model defaults are scoped and effort is checked against the installed catalog",
    async () => {
      assert.equal(
        (await post("model-defaults", { cwd: root })).statusCode,
        403,
      );
      assert.deepEqual((await post("model-defaults", { cwd })).json(), {
        provider: "offline",
        model: "custom",
        effort: "medium",
      });
      const before = count("thread/start");
      for (const invalid of [
        { effort: "low" },
        { model: "standard", effort: "ultra" },
        { model: "custom", effort: "invented" },
      ]) {
        assert.equal(
          (await post("action", { ...message(), ...invalid })).statusCode,
          400,
        );
      }
      assert.equal(count("thread/start"), before);
      const r = await post("action", {
        ...message(),
        model: "custom",
        effort: "ultra",
      });
      assert.equal(r.statusCode, 200, r.body);
      assert.equal(turnParams.at(-1).effort, "ultra");
      assert.equal(turnParams.at(-1).model, "custom");
      finish(r.json().threadId);
    },
  );
  await t.test(
    "interrupted steer remains unconfirmed on receipt lookup",
    async () => {
      const { threadId } = (await post("action", message())).json();
      const msg = { ...message(), threadId, turnId, op: "steer" };
      rejection = new NativeTimeout();
      const result = await post("action", msg);
      assert.equal(result.statusCode, 200);
      assert.equal(result.json().threadId, threadId);
      assert.equal(result.json().issue.code, "runtime.timeout");
      assert.equal(result.json().issue.recovery, "reconcile");
      assert.deepEqual(
        (await post("receipt", { key: msg.key })).json(),
        result.json(),
      );
      assert.equal(count("turn/steer"), 1);
      rejection = undefined;
      finish(threadId);
    },
  );
  await t.test(
    "mode gate, readonly verification and explicit Plan exit",
    async () => {
      const before = count("turn/start");
      assert.equal(
        (await post("action", { ...message(), mode: "plan" })).statusCode,
        422,
      );
      planMode = true;
      sandbox = "workspaceWrite";
      assert.equal(
        (await post("action", { ...message(), readOnly: true })).statusCode,
        502,
      );
      assert.equal(started.at(-1).sandbox, "read-only");
      assert.equal(count("turn/start"), before);
      sandbox = "readOnly";
      const r = await post("action", {
        ...message(),
        mode: "plan",
        readOnly: true,
        effort: "ultra",
      });
      assert.equal(r.statusCode, 200, r.body);
      const { threadId } = r.json();
      assert.deepEqual(turnParams.at(-1).collaborationMode, {
        mode: "plan",
        settings: {
          model: "custom",
          reasoning_effort: "ultra",
          developer_instructions: null,
        },
      });
      assert.equal(
        (
          await post("action", {
            ...message(),
            op: "steer",
            threadId,
            turnId,
            mode: "default",
          })
        ).statusCode,
        400,
      );
      finish(threadId);
      const normal = await post("action", {
        ...message(),
        threadId,
        mode: "default",
      });
      assert.equal(normal.statusCode, 200, normal.body);
      assert.equal(turnParams.at(-1).collaborationMode.mode, "default");
      assert.equal(
        turnParams.at(-1).collaborationMode.settings.reasoning_effort,
        "medium",
      );
      finish(threadId);
      planMode = false;
    },
  );
  await t.test(
    "unknown native policy or sandbox stops before turn/start",
    async () => {
      const before = count("turn/start");
      policy = "future";
      assert.equal((await post("action", message())).statusCode, 502);
      policy = "on-request";
      sandbox = "unknown";
      assert.equal((await post("action", message())).statusCode, 422);
      sandbox = "readOnly";
      assert.equal(count("turn/start"), before);
    },
  );
  await t.test(
    "terminal handoff requires every loaded thread to be idle",
    async () => {
      const tid = [...threads.keys()][0];
      const another = [...threads.values()][1];
      const handoff = () =>
        post("action", {
          key: randomUUID(),
          op: "handoff",
          cwd,
          threadId: tid,
        });
      const { threadId } = (await post("action", message())).json();
      assert.equal((await handoff()).statusCode, 409);
      finish(threadId);
      for (const type of ["active", "future", undefined]) {
        another.status = { type };
        assert.equal((await handoff()).statusCode, 409);
      }
      another.status = { type: "idle" };
      nextCursor = "more";
      assert.equal((await handoff()).statusCode, 502);
      nextCursor = null;
      rejection = new NativeRejection("runtime.rejected");
      const failed = (await post("action", message())).json();
      assert(failed.retry);
      assert.equal((await handoff()).statusCode, 409);
      rejection = undefined;
      events.emit("lost");
      events.emit("ready");
      assert.equal(count("retire"), 0);
      assert.deepEqual((await handoff()).json(), { released: true });
      assert.equal(count("retire"), 1);
    },
  );
  const request = (
    id,
    params,
    method = "item/commandExecution/requestApproval",
  ) => events.emit("request", { id, method, params });
  const answer = (key, approve = true, extra = {}) =>
    post("answer", { key, approve, ...extra });
  async function pending() {
    const stream = await watch(url);
    const frame = await stream.read();
    await stream.cancel();
    assert.equal(frame.type, "sync");
    return frame.payload.requests;
  }
  await t.test(
    "summary stream and sync contain public parts only",
    async () => {
      const { threadId } = (await post("action", message())).json();
      const notify = (method, params) =>
        events.emit("notice", {
          method,
          params: { threadId, turnId, itemId: "reason", ...params },
        });
      notify("item/started", {
        item: {
          id: "reason",
          type: "reasoning",
          content: ["PRIVATE"],
          summary: [],
        },
      });
      const stream = await watch(url);
      const first = await stream.read();
      assert(!JSON.stringify(first).includes("PRIVATE"));
      notify("item/reasoning/textDelta", { delta: "PRIVATE" });
      notify("item/reasoning/summaryTextDelta", {
        summaryIndex: 99,
        delta: "invalid",
      });
      for (const [summaryIndex, delta] of [
        [0, "一"],
        [0, "二"],
        [1, "三"],
      ]) {
        notify("item/reasoning/summaryTextDelta", { summaryIndex, delta });
        const frame = await stream.read();
        assert.equal(frame.payload.summaryIndex, summaryIndex);
        assert.equal(frame.payload.delta, delta);
      }
      await stream.cancel();
      const reconnected = await watch(url);
      const sync = await reconnected.read();
      await reconnected.cancel();
      const run = sync.payload.runs.find((r) => r.threadId === threadId);
      assert.ok(run.startedAtMs > 0 && run.startedAtMs <= Date.now());
      assert.equal(
        run.startedAtMs,
        first.payload.runs.find((r) => r.threadId === threadId).startedAtMs,
      );
      assert.equal(run.items, undefined);
      const page = (await post("run-items", { threadId, turnId })).json();
      const content = JSON.parse(Buffer.from(page.data, "base64").toString());
      assert.deepEqual(content.items, [
        { id: "reason", type: "reasoning", summary: ["一二", "三"] },
      ]);
      finish(threadId);
    },
  );
  await t.test("large public runs page a stable, session-bound baseline", async () => {
    const { threadId } = (await post("action", message())).json();
    const notify = (method, params) => events.emit("notice", {
      method, params: {threadId, turnId, ...params},
    });
    const output = "大".repeat(3 * 1024 * 1024);
    for (let i=0; i<=1300; i++)
      notify("item/started", {item: {id: String(i), type:"commandExecution",
        aggregatedOutput: i ? "a".repeat(4096) : output}});
    notify("turn/diff/updated", {diff:output.slice(0,100000)});
    const stream = await watch(url);
    const sync = await stream.read();
    assert(JSON.stringify(sync).length < 8192);
    const query = {threadId,turnId};
    const first = (await post("run-items",query)).json();
    assert(first.next);
    const second = {...query,cursor:first.next};
    assert.equal((await post("run-items",second,"b")).statusCode,409);
    notify("item/commandExecution/outputDelta",{itemId:"0",delta:"tail"});
    const delta = await stream.read();
    assert.equal(delta.payload.version,first.version+1);
    for (let i=0;i<3;i++) {
      notify("thread/tokenUsage/updated",{tokenUsage:{total:i}});
      const frame = await stream.read();
      assert.equal(frame.type,"run");
      assert(JSON.stringify(frame).length < 4096);
    }
    const parts = [];
    for (let page=first; ; ) {
      assert(Buffer.byteLength(JSON.stringify(page)) <= 256*1024);
      assert.equal(page.version,first.version);
      parts.push(Buffer.from(page.data,"base64"));
      if (!page.next) break;
      page = (await post("run-items",{...query,cursor:page.next})).json();
    }
    const baseline = JSON.parse(Buffer.concat(parts).toString());
    assert.equal(baseline.items.length,1301);
    assert.equal(baseline.diff,output.slice(0,100000));
    assert.equal(baseline.items[0].aggregatedOutput,output);
    const cursor = (await post("run-items",query)).json().next;
    finish(threadId);
    assert.equal((await post("run-items",{...query,cursor})).statusCode,409);
    await stream.cancel();
  });
  await t.test(
    "two tabs can decide once; stale turns and revoked projects cannot approve",
    async () => {
      const { threadId } = (await post("action", message())).json();
      const params = { threadId, turnId, itemId: "i", command: "fixture" };
      request(1, { ...params, threadId: randomUUID() });
      request(2, { ...params, turnId: randomUUID() });
      request(3, params, "future");
      assert(sent.every((m) => m.error.code === -32601));
      assert.equal(sent.length, 3);
      request(4, params);
      const [{ key }] = await pending();
      await change(cwd, "remove");
      assert.equal((await answer(key)).statusCode, 403);
      assert.equal(sent.length, 3);
      await grant();
      const pair = await Promise.all([answer(key), answer(key)]);
      assert.deepEqual(pair.map((r) => r.statusCode).sort(), [200, 409]);
      assert.deepEqual(sent.at(-1), { id: 4, result: { decision: "accept" } });
      assert.equal(sent.length, 4);
      request(5, params);
      const [stale] = await pending();
      finish(threadId);
      assert.equal((await answer(stale.key)).statusCode, 409);
      assert.deepEqual(await pending(), []);
    },
  );
  await t.test(
    "file changes use native items; questions are not permissions; reset invalidates decisions",
    async () => {
      const { threadId } = (await post("action", message())).json();
      const p = { threadId, turnId, itemId: "f" };
      const method = "item/fileChange/requestApproval";
      request(6, p, method);
      assert.deepEqual(sent.at(-1), { id: 6, result: { decision: "decline" } });
      const changes = [{ path: "test.txt", kind: { type: "add" } }];
      events.emit("notice", {
        method: "item/started",
        params: {
          threadId,
          turnId,
          item: { id: "f", type: "fileChange", changes },
        },
      });
      request(7, p, method);
      const [file] = await pending();
      assert.deepEqual(file.params.changes, changes);
      assert.equal((await answer(file.key, false)).statusCode, 200);
      assert.deepEqual(sent.at(-1), { id: 7, result: { decision: "decline" } });
      request(
        8,
        {
          ...p,
          itemId: "q",
          questions: [
            { id: "q1", question: "Pick", options: [{ label: "one" }] },
          ],
        },
        "item/tool/requestUserInput",
      );
      const [input] = await pending();
      assert.equal(
        (await answer(input.key, true, { answers: { q1: "other" } }))
          .statusCode,
        400,
      );
      assert.equal(
        (await answer(input.key, true, { answers: { q1: "one" } })).statusCode,
        200,
      );
      assert.deepEqual(sent.at(-1), {
        id: 8,
        result: { answers: { q1: { answers: ["one"] } } },
      });
      request(9, p, method);
      const [expired] = await pending();
      events.emit("lost");
      events.emit("ready");
      assert.deepEqual(await pending(), []);
      assert.equal((await answer(expired.key)).statusCode, 409);
      assert.equal(sent.at(-1).id, 8);
    },
  );
  await t.test(
    "network error notices are scoped, scrubbed, and do not retry a turn",
    async () => {
      const { threadId } = (await post("action", message())).json();
      const stream = await watch(url);
      await stream.read();
      const timeout = { message: "request timed out PRIVATE_ERROR" };
      const error = { message: "Proxy connection refused PRIVATE_ERROR" };
      events.emit("notice", {
        method: "error",
        params: { threadId, turnId: randomUUID(), willRetry: true, error },
      });
      const before = count("turn/start");
      events.emit("notice", {
        method: "error",
        params: { threadId, turnId, willRetry: true, error: timeout },
      });
      const retry = await stream.read();
      assert.equal(retry.type, "run");
      assert.equal(retry.payload.issue.code, "provider.timeout");
      assert.equal(retry.payload.issue.retry, true);
      events.emit("notice", {
        method: "error",
        params: { threadId, turnId, willRetry: false, error },
      });
      const fatal = await stream.read();
      assert.equal(fatal.payload.issue.code, "proxy.refused");
      assert(!JSON.stringify(fatal).includes("PRIVATE_ERROR"));
      events.emit("notice", {
        method: "turn/completed",
        params: { threadId, turn: { id: turnId, status: "failed" } },
      });
      assert.equal((await stream.read()).type, "done");
      assert.equal(tasks.turnError(threadId, turnId).code, "proxy.refused");
      assert.equal(count("turn/start"), before);
      await stream.cancel();
    },
  );
  await t.test(
    "a conflicting turn receipt is neither a confirmation nor a reason to resend",
    async () => {
      const before = count("turn/start");
      const action = message();
      const different = randomUUID();
      beforeReceipt = (threadId) =>
        events.emit("notice", {
          method: "turn/started",
          params: { threadId, turn: { id: different } },
        });
      const result = (await post("action", action)).json();
      beforeReceipt = undefined;
      assert.equal(result.unconfirmed, true);
      assert.equal(result.issue.code, "operation.submissionUnknown");
      assert.deepEqual(
        (await post("receipt", { key: action.key })).json(),
        result,
      );
      const stream = await watch(url);
      const { payload } = await stream.read();
      assert(!payload.runs.some((r) => r.threadId === result.threadId));
      assert.equal(count("turn/start"), before + 1);
      await stream.cancel();
    },
  );
  await t.test(
    "early error survives receipt, late delta and generic completion in sync, done and history",
    async () => {
      const before = count("turn/start");
      const notice = (method, params) =>
        events.emit("notice", { method, params });
      const error = {
        message: "proxy connect error: Connection refused PRIVATE",
      };
      beforeReceipt = (threadId) => {
        notice("error", {
          threadId,
          turnId: randomUUID(),
          willRetry: false,
          error: { message: "timeout" },
        });
        notice("error", { threadId, turnId, willRetry: false, error });
      };
      const { threadId } = (await post("action", message())).json();
      beforeReceipt = undefined;
      notice("turn/started", { threadId, turn: { id: turnId } });
      notice("turn/started", { threadId, turn: { id: randomUUID() } });
      notice("item/started", {
        threadId,
        turnId,
        item: { type: "agentMessage", id: "reply", text: "" },
      });
      notice("item/agentMessage/delta", {
        threadId,
        turnId,
        itemId: "reply",
        delta: "late",
      });
      notice("error", {
        threadId,
        turnId,
        willRetry: true,
        error: { message: "timeout" },
      });
      const stream = await watch(url);
      const frame = await stream.read();
      const live = frame.payload.runs.find((r) => r.threadId === threadId);
      assert.equal(live.turnId, turnId);
      assert.equal(live.issue.code, "proxy.refused");
      assert.equal(live.issue.severity, "error");
      assert(!JSON.stringify(frame).includes("PRIVATE"));
      finish(threadId);
      const done = await stream.read();
      assert.equal(done.type, "done");
      assert.equal(done.payload.status, "failed");
      assert.equal(done.payload.turnId, turnId);
      assert.deepEqual(done.payload.issue, live.issue);
      assert.deepEqual(
        tasks.turnResult(threadId, { id: turnId, status: "completed" }),
        { status: "failed", error: live.issue },
      );
      assert.equal(count("turn/start"), before + 1);
      await stream.cancel();
    },
  );
  await t.test("unattended approval expires with a decline", async (t) => {
    const { threadId } = (await post("action", message())).json();
    t.mock.timers.enable({ apis: ["setTimeout"] });
    request(10, { threadId, turnId, itemId: "j", command: "test" });
    t.mock.timers.tick(599999);
    assert.equal(sent.at(-1).id, 8);
    t.mock.timers.tick(1);
    assert.deepEqual(sent.at(-1), { id: 10, result: { decision: "decline" } });
    finish(threadId);
  });
  await t.test(
    "a recycled native request ID cannot revive an old approval",
    async () => {
      const { threadId } = (await post("action", message())).json();
      const params = { threadId, turnId, itemId: "reused", command: "fixture" };
      const before = sent.length;
      request(11, params);
      const [previous] = await pending();
      events.emit("lost");
      events.emit("ready");
      // This mock deliberately reuses even the thread, turn and item identifiers.
      const resumed = await post("action", { ...message(), threadId });
      assert.equal(resumed.statusCode, 200, resumed.body);
      assert.equal(resumed.json().threadId, threadId);
      request(11, params);
      const [current] = await pending();
      assert.notEqual(previous.key, current.key);
      assert.equal((await answer(previous.key)).statusCode, 409);
      assert.equal(sent.length, before);
      assert.deepEqual(await pending(), [current]);
      assert.equal((await answer(current.key, false)).statusCode, 200);
      assert.deepEqual(sent.slice(before), [
        { id: 11, result: { decision: "decline" } },
      ]);
      finish(threadId);
    },
  );
  await t.test(
    "opt-in guard, native support and exact default request",
    async () => {
      const { chatPreferences, expressionPatch } =
        await import("../apps/bff/expressions.mts");
      assert.deepEqual(chatPreferences(), {
        enabled: false,
        visuals: true,
        verbosity: "adaptive",
        lastMode: "chat",
        locked: false,
      });
      assert(
        !expressionPatch.safeParse({
          enabled: true,
          developer_instructions: "x",
        }).success,
      );
      assert(!expressionPatch.safeParse({ verbosity: "high" }).success);
      assert.equal(
        (await post("chat-mode", { enabled: true })).statusCode,
        422,
      );
      const before = count("thread/start");
      const pick = () =>
        post("action", { ...message(), expressionMode: "chat" });
      assert.equal((await pick()).statusCode, 422);
      chatContext = true;
      assert.equal((await pick()).statusCode, 409);
      assert.equal(count("thread/start"), before);
      const r = await post("action", message());
      assert.equal(r.statusCode, 200, r.body);
      assert(!("additionalContext" in turnParams.at(-1)));
      finish(r.json().threadId);
    },
  );

  await t.test(
    "a chat snapshot survives early notifications, duplicate receipts and steers without changing Plan",
    async () => {
      const { expressionHistory, needsContextReset } =
        await import("../apps/bff/expressions.mts");
      assert.equal(
        (await post("chat-mode", { enabled: true, verbosity: "detailed" }))
          .statusCode,
        200,
      );
      planMode = true;
      announce = true;
      const request = {
        ...message(),
        mode: "plan",
        expressionMode: "chat",
        readOnly: true,
      };
      const before = count("turn/start");
      const [r, dup] = await Promise.all([
        post("action", request),
        post("action", request),
      ]);
      assert.equal(r.statusCode, 200, r.body);
      const { threadId } = r.json();
      assert.deepEqual(dup.json(), { threadId });
      assert.equal(count("turn/start"), before + 1);
      const params = turnParams.at(-1);
      assert.deepEqual(params.collaborationMode, {
        mode: "plan",
        settings: {
          model: "custom",
          reasoning_effort: "medium",
          developer_instructions: null,
        },
      });
      assert.equal(params.input[0].text, request.text);
      const { kind, value } = params.additionalContext.webui_chat;
      assert.equal(kind, "application");
      assert(value.includes(request.key));
      assert.match(value, /in depth/);
      assert.match(value, /native planning/);
      assert(!value.includes("compoundInterest"));
      assert.deepEqual((await expressionHistory(threadId)).style(turnId), {
        version: 1,
        visuals: true,
      });
      assert.equal(needsContextReset(threadId), true);
      await post("chat-mode", { lastMode: "work", threadId }, "b");
      assert.equal((await expressionHistory(threadId)).mode, "work");
      const steer = { ...message(), threadId, turnId, op: "steer" };
      assert.equal(
        (await post("action", { ...steer, expressionMode: "chat" })).statusCode,
        400,
      );
      assert.equal(
        (await post("action", { ...steer, key: randomUUID() })).statusCode,
        200,
      );
      assert(!("additionalContext" in turnParams.at(-1)));
      assert.equal(
        (
          await post("action", {
            ...message(),
            op: "enqueue",
            threadId,
            turnId,
            expressionMode: "chat",
          })
        ).statusCode,
        400,
      );
      assert.deepEqual((await expressionHistory(threadId)).style(turnId), {
        version: 1,
        visuals: true,
      });
      finish(threadId);
      announce = false;
      planMode = false;
      turnId = randomUUID();
      const work = await post("action", {
        ...message(),
        threadId,
        expressionMode: "work",
      });
      assert.equal(work.statusCode, 200, work.body);
      assert.deepEqual(turnParams.at(-1).additionalContext, {});
      assert.equal(needsContextReset(threadId), false);
      assert.equal(
        (await expressionHistory(threadId)).style(turnId),
        undefined,
      );
      finish(threadId);
      turnId = randomUUID();
      const next = await post("action", { ...message(), threadId });
      assert.equal(next.statusCode, 200, next.body);
      assert(!("additionalContext" in turnParams.at(-1)));
      finish(threadId);
    },
  );

  await t.test(
    "retry freezes the rejected preference, not the current tab; deletion is thread local",
    async () => {
      const { expressionHistory, chatPreferences } =
        await import("../apps/bff/expressions.mts");
      await post("chat-mode", {
        lastMode: "chat",
        visuals: false,
        verbosity: "concise",
      });
      rejection = new NativeRejection("runtime.rejected");
      const failed = await post("action", {
        ...message(),
        expressionMode: "chat",
      });
      const { threadId, retry } = failed.json();
      assert(retry, failed.body);
      assert.equal((await expressionHistory(threadId)).mode, undefined);
      rejection = undefined;
      await post("chat-mode", { visuals: true, verbosity: "detailed" }, "b");
      const other = await post("action", {
        ...message(),
        expressionMode: "chat",
      });
      assert.equal(other.statusCode, 200, other.body);
      const second = other.json().threadId;
      assert.match(
        turnParams.at(-1).additionalContext.webui_chat.value,
        /compoundInterest/,
      );
      finish(second);
      const resumed = await post("action", {
        ...message(),
        threadId,
        retry,
        expressionMode: "work",
      });
      assert.equal(resumed.statusCode, 200, resumed.body);
      const { value } = turnParams.at(-1).additionalContext.webui_chat;
      assert.match(value, /Be brief/);
      assert(!value.includes("compoundInterest"));
      const row = await expressionHistory(threadId);
      assert.deepEqual(row.style(turnId), { version: 1, visuals: false });
      assert.equal(
        (await expressionHistory(second)).style(turnId).visuals,
        true,
      );
      finish(threadId);
      events.emit("notice", { method: "thread/deleted", params: { threadId } });
      // The preference update waits for any already queued deletion write.
      await post("chat-mode", { enabled: false });
      assert.equal(chatPreferences().enabled, false);
      assert.equal((await expressionHistory(threadId)).mode, undefined);
      assert.equal((await expressionHistory(second)).mode, "chat");
    },
  );
  await t.test("live global capacity and competing admissions", async () => {
    const { settings } = await import("../apps/bff/settings.mts");
    const limit = (maxConcurrentTasks) => settings({ maxConcurrentTasks });
    assert.equal((await settings({})).maxConcurrentTasks, 0);
    for (const bad of [-1, 1.2, "3", 2 ** 53, null])
      await assert.rejects(limit(bad));
    const start = async () => {
      const r = await post("action", message());
      assert.equal(r.statusCode, 200, r.body);
      return r.json().threadId;
    };
    const ids = await Promise.all(Array.from({ length: 4 }, start));
    await limit(3);
    assert.equal((await settings({ left: 300 })).maxConcurrentTasks, 3);
    assert.match((await post("action", message())).body, /并发任务数（3）/);
    const idle = ids.pop();
    finish(idle);
    assert.match(
      (await post("recap", { threadId: idle, cwd, locale: "en" })).body,
      /并发任务数（3）/,
    );
    assert.match(
      (await post("side", { ...message(), parentId: idle })).body,
      /并发任务数（3）/,
    );
    await assert.rejects(
      tasks.scheduled(randomUUID(), cwd, "job", async () => {}),
      /并发任务数（3）/,
    );
    await limit(8);
    ids.push(...(await Promise.all(Array.from({ length: 4 }, start))));
    const competing = await Promise.all(
      Array.from({ length: 4 }, () => post("action", message())),
    );
    assert.equal(competing.filter((r) => r.statusCode === 200).length, 1);
    for (const r of competing) {
      if (r.statusCode === 200) ids.push(r.json().threadId);
      else assert.match(r.body, /并发任务数（8）/);
    }
    await limit(0);
    ids.push(await start());
    await limit(1);
    while (ids.length) {
      assert.match((await post("action", message())).body, /并发任务数（1）/);
      finish(ids.pop());
    }
    await tasks.scheduled(randomUUID(), cwd, "job", async (id) => ids.push(id));
    assert.match((await post("action", message())).body, /并发任务数（1）/);
    finish(ids.pop());
    const threadId = await start();
    request(222, { threadId, turnId, itemId: "i", command: "fixture" });
    const [{ key }] = await pending();
    assert.equal((await answer(key)).statusCode, 200);
    const stopped = await post("action", {
      op: "interrupt",
      threadId,
      turnId,
      key: randomUUID(),
    });
    assert.equal(stopped.statusCode, 200, stopped.body);
    finish(threadId);
    for (const failure of [
      new NativeTimeout(),
      new NativeRejection("runtime.rejected"),
    ]) {
      rejection = failure;
      assert.ok((await post("action", message())).json().failure);
      rejection = undefined;
    }
    await start();
    events.emit("lost");
    finish(await start());
    await limit(0);
  });
  await t.test(
    "approved plans: names, durable links and partial failures",
    async () => {
      const { suggestTitle, cleanTitle } =
        await import("../apps/bff/approved-plan.mts");
      const { presentThread, linkPlan, forgetPlans } =
        await import("../apps/bff/plan-links.mts");
      const fallback = { name: null, preview: "首条消息" };
      assert.equal(suggestTitle(fallback, "# Plan\n\n# 实施计划"), "首条消息");
      assert.equal(
        suggestTitle(fallback, "~~~\n# ignore\n~~~\n## **Fix** [layout](url)"),
        "Fix layout",
      );
      assert.equal(
        suggestTitle({ name: "原名称", preview: "" }, "# Other"),
        "原名称",
      );
      assert.equal(
        suggestTitle({ name: null, preview: "" }, "# Plan", "en"),
        "Plan implementation",
      );
      assert.equal(
        suggestTitle(fallback, "# " + "中".repeat(90)),
        "中".repeat(80),
      );
      assert.equal(cleanTitle(" # Hello\nworld ## "), "Hello world");
      const source = (await post("action", message())).json().threadId;
      finish(source);
      planMode = true;
      const preview = await post("approved-plan", { threadId: source, cwd });
      assert.equal(preview.statusCode, 200, preview.body);
      const { expected } = preview.json();
      const implement = () => ({
        key: randomUUID(),
        cwd,
        op: "implementPlan",
        approvedPlan: { threadId: source, expected, title: " ## 新名称 " },
      });
      const role = (id) => presentThread({ id }).planRole;
      rejection = new NativeRejection("runtime.rejected");
      const failed = (await post("action", implement())).json();
      assert.equal(failed.rejected, true, JSON.stringify(failed));
      assert.equal(role(source), undefined);
      assert.equal(role(failed.threadId), undefined);
      rejection = undefined;
      const action = implement();
      const accepted = (await post("action", action)).json();
      assert.deepEqual(accepted.warnings, []);
      assert.equal(accepted.warning, undefined);
      const id = accepted.threadId;
      finish(id);
      assert.equal(role(source), "source");
      assert.equal(role(id), "implementation");
      assert.equal(threads.get(id).name, "新名称");
      threads.get(id).name = "用户重命名";
      assert.deepEqual(
        (await post("receipt", { key: action.key })).json(),
        accepted,
      );
      assert.equal(threads.get(id).name, "用户重命名");
      const restarted = await import("../apps/bff/plan-links.mts?restarted");
      assert.equal(
        restarted.presentThread({ id, archived: true }).planRole,
        "implementation",
      );
      const child = randomUUID();
      await linkPlan(child, id);
      assert.equal(role(id), "both");
      await forgetPlans([id]);
      assert.equal(role(source), undefined);
      assert.equal(role(child), "implementation");
      failName = true;
      const unnamed = (await post("action", implement())).json();
      assert.deepEqual(unnamed.warnings, ["实施已启动，但会话名称保存失败"]);
      assert.equal(unnamed.warning.code, "thread.planNameFailed");
      assert.equal(unnamed.warning.severity, "warning");
      assert.equal(role(unnamed.threadId), "implementation");
      finish(unnamed.threadId);
      failName = false;
      await writeFile(
        join(process.env.CODEX_HOME, "webui", "plan-links.json"),
        "{}",
      );
      const unlinked = (await post("action", implement())).json();
      assert.deepEqual(unlinked.warnings, ["实施已启动，但计划关联保存失败"]);
      assert.equal(unlinked.warning.code, "thread.planLinkFailed");
      assert.equal(role(unlinked.threadId), undefined);
      assert.equal(threads.get(unlinked.threadId).name, "新名称");
      finish(unlinked.threadId);
      failName = true;
      const partial = implement();
      const both = (await post("action", partial)).json();
      assert.equal(both.warning.code, "thread.planMetadataFailed");
      assert.equal(both.warning.severity, "warning");
      assert.equal(both.issue, undefined);
      assert.equal(both.failure, undefined);
      assert.equal(both.warnings.length, 2);
      assert.deepEqual(
        (await post("receipt", { key: partial.key })).json(),
        both,
      );
      finish(both.threadId);
      failName = false;
      planMode = false;
    },
  );
  await t.test("external pin lifecycle notifies peers and preserves offline preferences", async () => {
    const threadId = randomUUID();
    const row = { id: threadId, archived: false };
    threads.set(threadId, row);
    const stream = await watch(url, undefined, "b");
    const read = async () => (await post("thread-pins", {}, "b")).json().items.map(t => t.id);
    const notice = (method) => events.emit("notice", {method, params: {threadId}});
    const state = native.state;
    try {
      assert.equal((await stream.read()).type, "sync");
      assert.equal((await post("thread-pin", {threadId,pinned:true})).statusCode, 200);
      assert.equal((await stream.read()).type, "threadPins");
      native.state = () => ({ ...state(), online: false });
      assert.equal((await post("thread-pins", {})).statusCode, 503);
      native.state = state;
      assert.deepEqual(await read(), [threadId]);
      for (const archived of [true,false]) {
        row.archived = archived;
        notice(archived ? "thread/archived" : "thread/unarchived");
        assert.equal((await stream.read()).type, "threadPins");
        assert.equal((await stream.read()).type, "refresh");
        assert.deepEqual(await read(), archived ? [] : [threadId]);
      }
      notice("thread/deleted");
      assert.equal((await stream.read()).type, "threadDeleted");
      assert.equal((await stream.read()).type, "threadPins");
      assert.deepEqual(await read(), []);
    } finally {
      native.state = state;
      await stream.cancel();
    }
  });
  await t.test(
    "locked and externally changed chat preferences keep the original bytes",
    async () => {
      const path = join(process.env.CODEX_HOME, "webui", "expressions.json");
      const original = JSON.stringify({
        version: 2,
        value: { unknown: "future" },
      });
      await writeFile(path, original);
      const conflict = await post("chat-mode", { enabled: true });
      assert.equal(conflict.statusCode, 409, conflict.body);
      const locked = await import("../apps/bff/expressions.mts?locked");
      assert(locked.chatPreferences().locked);
      assert.equal(locked.chatPreferences().enabled, false);
      await assert.rejects(locked.updateExpression({ enabled: true }));
      assert.equal(await readFile(path, "utf8"), original);
    },
  );
});

test("enhanced fences accept only constrained, internally consistent data", async () => {
  const { parseVisual, sampleGraph } =
    await import("../apps/web/src/chat-schema.ts");
  const parse = (lang, data) => parseVisual(lang, JSON.stringify(data)).data;
  const graph = {
    type: "bar",
    labels: ["A", "B", "C"],
    series: [{ name: "Sales", values: [80, 120, 90] }],
  };
  for (const type of ["line", "bar", "radar", "pie"])
    assert.equal(parse("chart", { ...graph, type }).type, type);
  const scatter = {
    type: "scatter",
    series: [
      {
        name: "Value",
        values: [
          [0, 1],
          [2, 1],
        ],
      },
    ],
  };
  assert.deepEqual(parse("chart", scatter), scatter);
  for (const data of [
    { ...graph, formatter: "alert(1)" },
    { ...graph, labels: ["Missing"] },
    { ...graph, type: "pie", series: [...graph.series, ...graph.series] },
    { ...graph, type: "scatter" },
    { ...graph, labels: Array(501).fill("x") },
  ])
    assert.throws(() => parse("chart", data));
  assert.throws(() =>
    parseVisual("chart", JSON.stringify(graph).replace("80", "1e999")),
  );
  assert.throws(() => parseVisual("chart", " ".repeat(64001)));
  assert.throws(() => parse("html", {}));
  const a = { id: "a", label: "A" };
  for (const nodes of [[a, a], [a]])
    assert.throws(() =>
      parse("diagram", { nodes, edges: [{ from: "a", to: "b" }] }),
    );
  for (const graph of [
    "flowchart LR\nclick A javascript:alert(1)",
    "sequenceDiagram\nA->>B: <img src=x>",
    "graph TD; A --> B; style B fill:red",
    "graph TD\n%%{init: {}}%%",
    "stateDiagram-v2\nA --> B: https://example.com",
    "flowchart LR\n" + "A --> A\n".repeat(151),
  ])
    assert.throws(() => parseVisual("mermaid", graph));
  const example = {
    kind: "compoundInterest",
    principal: 100,
    rate: 10,
    years: 2,
  };
  const values = (ex) =>
    sampleGraph(parse("interactive", ex), "value").series[0].values;
  assert.deepEqual(values(example), [100, 110, 121]);
  assert.deepEqual(values({ ...example, rate: -100 }), [100, 0, 0]);
  assert.deepEqual(values({ ...example, years: 0 }), [100]);
  assert.equal(values({ kind: "linear", slope: 2, intercept: 3 })[40], 3);
  assert.equal(values({ kind: "power", exponent: 2 }).at(-1), 25);
  for (const patch of [
    { years: 101 },
    { years: 0.5 },
    { rate: -101 },
    { principal: -1 },
    { kind: "script" },
    { eval: "run()" },
  ])
    assert.throws(() => values({ ...example, ...patch }));
});

test("chat activity grouping preserves failures, approvals and individual edits", async () => {
  const { grouped } = await import("../apps/web/src/tool-groups.ts");
  const items = [
    "commandExecution",
    "webSearch",
    "commandExecution",
    "commandExecution",
    "fileChange",
  ].map((type, i) => ({
    type,
    id: String(i),
    status: "completed",
    exitCode: i === 2 ? 1 : 0,
  }));
  assert.equal(grouped(items).length, 5);
  const chat = grouped(items, (i) => i.id === "3", true);
  assert.equal(chat[0].type, "activityGroup");
  assert.deepEqual(chat[0].children, items.slice(0, 2));
  assert.deepEqual(chat.slice(1), items.slice(2));
});
