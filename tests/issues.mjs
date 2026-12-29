import test from "node:test";
import assert from "node:assert/strict";
import {
  createIssue,
  httpStatus,
  isIssueCode,
  readIssue,
  recovering,
} from "../packages/protocol/src/issues.mts";
import { issueText } from "../packages/protocol/src/issue-text.mts";
import { zh } from "../packages/protocol/src/issue-text-zh.mts";
import { en } from "../packages/protocol/src/issue-text-en.mts";
import Fastify from "fastify";
import { z } from "zod";
import {
  Problem,
  handleProblem,
  publicIssue,
  NativeTimeout,
  actionFailure,
} from "../apps/bff/problem.mts";
import { rpcRejection, networkIssue } from "../apps/bff/network-error.mts";
import {
  AppError,
  normalizeIssue,
  planWarning,
  httpIssue,
  describeIssue,
  diagnosticText,
} from "../apps/web/src/issue.ts";
import {
  RecoveryPolicy,
  isReadOnly,
  recoverRead,
  retryAfter,
} from "../apps/web/src/recovery.ts";
import { post, writeAction, ReceiptUnknown } from "../apps/web/src/api.ts";
import { TurnTracker, completeTurn } from "../apps/bff/turn-issues.mts";
import {
  executionState,
  historyIssue,
  liveIssue,
} from "../apps/web/src/execution.ts";
import { publicItem } from "../apps/bff/review.mts";
import { grouped } from "../apps/web/src/tool-groups.ts";
import { PanelCache } from "../apps/web/src/panel-cache.ts";

test("live review hides internal replies and renders one result before and after history sync", () => {
  const enter = { id: "1", type: "enteredReviewMode", review: "Changes" };
  const raw = { id: "2", type: "agentMessage", text: '{"findings":[]}' };
  const tool = { id: "3", type: "commandExecution", status: "failed" };
  const result = { id: "4", type: "exitedReviewMode", review: "Done" };
  const reply = { id: "5", type: "agentMessage", text: "Done" };
  const live = [enter, tool, raw];
  assert.deepEqual(grouped(live), [enter, tool]);
  assert.deepEqual(grouped([...live, result]), [enter, tool, result]);
  assert.deepEqual(grouped([...live, result, reply]), [enter, tool, reply]);
  assert.deepEqual(grouped([enter, result, reply]), [enter, reply]);
  // Matching content elsewhere is not a review protocol event.
  assert.deepEqual(grouped([reply, enter, result, raw]), [
    reply,
    enter,
    result,
    raw,
  ]);
});

test("plan metadata warnings do not turn acceptance into a rejection", () => {
  assert.equal(planWarning({ warnings: [] }), undefined);
  const legacy = planWarning({ warnings: ["PRIVATE"] });
  assert.equal(legacy.code, "thread.planMetadataFailed");
  assert.equal(legacy.severity, "warning");
  assert.doesNotMatch(describeIssue(legacy, "en"), /PRIVATE/);
  const warning = createIssue("thread.planLinkFailed");
  assert.deepEqual(planWarning({ warning, warnings: ["PRIVATE"] }), warning);
  assert.match(describeIssue(warning, "en"), /Implementation started/);
});

test("every issue has a status, recovery policy and user-facing translations", () => {
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort());
  for (const code of Object.keys(zh)) {
    assert(isIssueCode(code), code);
    assert(zh[code].trim() && en[code].trim(), code);
    assert.doesNotMatch(en[code], /[\u4e00-\u9fff]/u, code);
    assert.equal(createIssue(code).source, code.split(".")[0]);
    assert(httpStatus(code) >= 400);
    assert.deepEqual(readIssue(createIssue(code)), createIssue(code));
  }
  const limit = createIssue("operation.capacity", { limit: 12 });
  assert.match(issueText(limit, en), /\(12\)/);
  assert.match(issueText(limit, zh), /（12）/);
  assert.equal(httpStatus("filesystem.missing"), 404);
  assert.equal(httpStatus("config.changed"), 409);
  assert.equal(httpStatus("runtime.timeout"), 504);
});

test("wire parsing rebuilds the public shape and rejects private diagnostics and forged policies", () => {
  assert.equal(readIssue(null), undefined);
  for (const code of ["future.problem", "__proto__", "constructor", 123])
    assert.deepEqual(
      readIssue({ code }),
      createIssue("operation.unrecognized"),
    );
  const dirty = {
    code: "auth.expired",
    source: "app",
    recovery: "retryRead",
    diagnosticId: "private",
    params: { limit: 3, secret: "private" },
    message: "private",
  };
  assert.deepEqual(readIssue(dirty), createIssue("auth.expired"));
  assert.doesNotMatch(
    issueText(
      readIssue({ code: "operation.capacity", params: { limit: "private" } }),
      zh,
    ),
    /private|\{/,
  );
  const retry = recovering(createIssue("provider.timeout"), "native");
  assert.deepEqual(readIssue(retry), retry);
  assert.deepEqual(
    readIssue({ ...dirty, severity: "info", recovery: "native" }),
    createIssue("auth.expired"),
  );
  assert.deepEqual(
    httpIssue(504, { issue: retry }),
    createIssue("provider.timeout"),
  );
});

test("HTTP errors keep the public protocol, not the exception or schema input", async (t) => {
  const app = Fastify({ bodyLimit: 256 });
  t.after(() => app.close());
  const secret = "SECRET_FIXTURE credential /private";
  const logs = [];
  t.mock.method(console, "warn", (...values) => logs.push(values));
  const failure = new Error(secret);
  const wrapped = new Problem("runtime.protocol", {
    detail: secret,
    cause: failure,
  });
  assert.equal(wrapped.cause, failure);
  const faults = {
    denied: Object.assign(new Error(secret), { code: "EACCES" }),
    missing: new Problem("filesystem.missing"),
    conflict: new Problem("config.changed"),
    pending: new Problem("runtime.recovering"),
    upstream: wrapped,
    unknown: failure,
  };
  app.setErrorHandler(handleProblem);
  app.post("/", async (req) => {
    const { key } = z.strictObject({ key: z.string() }).parse(req.body);
    if (Object.hasOwn(faults, key)) throw faults[key];
    return { ok: true };
  });
  for (const [key, status, code] of [
    ["ok", 200],
    [null, 400, "operation.invalid"],
    ["denied", 403, "filesystem.denied"],
    ["missing", 404, "filesystem.missing"],
    ["conflict", 409, "config.changed"],
    ["pending", 503, "runtime.recovering"],
    ["unknown", 500, "operation.internal"],
    ["upstream", 502, "runtime.protocol"],
    ["x".repeat(512), 413, "operation.large"],
  ]) {
    const res = await app.inject({
      method: "POST",
      url: "/",
      payload: { key },
    });
    assert.equal(res.statusCode, status, res.body);
    if (status === 200) {
      assert.deepEqual(res.json(), { ok: true });
      continue;
    }
    const { issue, error } = res.json();
    assert.equal(issue.code, code);
    assert.equal(error, issueText(issue, zh));
    assert(!res.body.includes(secret));
    if (status >= 500)
      assert.equal(issue.diagnosticId, publicIssue(faults[key]).diagnosticId);
  }
  assert.equal(logs.length, 3);
  assert(!JSON.stringify(logs).includes(secret));
  assert.deepEqual(Object.keys(JSON.parse(logs[0][0])).sort(), [
    "attempts",
    "code",
    "diagnosticId",
    "occurredAt",
    "outcome",
    "phase",
    "source",
  ]);
});

test("structured upstream evidence overrides prose; loss of an RPC is not a rejection", () => {
  for (const [code, expected] of [
    [401, "auth.provider"],
    [403, "auth.forbidden"],
    [407, "proxy.auth"],
    [429, "provider.rateLimit"],
    [503, "provider.overloaded"],
    [504, "provider.timeout"],
  ]) {
    const cause = {
      message: "proxy connection refused",
      codexErrorInfo: { httpConnectionFailed: { httpStatusCode: code } },
    };
    assert.equal(networkIssue(cause).code, expected);
    const error = rpcRejection("turn/start", { data: cause });
    assert.equal(error.issue.code, expected);
    assert.equal(error.cause.data, cause);
  }
  assert.equal(
    rpcRejection("config/batchWrite", {
      data: { config_write_error_code: "configVersionConflict" },
    }).issue.code,
    "config.changed",
  );
  assert.equal(
    rpcRejection("thread/start", {
      code: -32602,
      data: { message: "proxy authentication required" },
    }).issue.code,
    "operation.invalid",
  );
  assert.equal(
    rpcRejection("thread/read", {
      code: -32600,
      message: "thread not loaded: id",
    }).issue.code,
    "thread.missing",
  );
  assert.equal(
    rpcRejection("thread/read", {
      httpStatusCode: 401,
      message: "thread not found",
    }).issue.code,
    "auth.provider",
  );
  assert.equal(
    rpcRejection("thread/resume", { message: "active writer" }).issue.code,
    "thread.occupied",
  );
  for (const code of ["runtime.timeout", "runtime.exited"]) {
    const err = new NativeTimeout(code);
    assert.equal(err.issue.recovery, "retryRead");
    const uncertain = actionFailure(err).issue;
    assert.equal(uncertain.recovery, "reconcile");
    for (const catalog of [en, zh]) {
      assert.equal(issueText(err.issue, catalog), catalog[code]);
      assert(
        issueText(uncertain, catalog).endsWith(catalog["operation.unknown"]),
      );
    }
  }
});

test("the recovery policy is explicit for mixed-use POST endpoints and honors Retry-After", () => {
  for (const [path, op] of [
    ["history"],
    ["defaults", "read"],
    ["files"],
    ["git/branches"],
    ["instructions", "read"],
    ["preferences"],
    ["automations", "list"],
    ["side", "listSaved"],
    ["thread-delete", "preview"],
  ])
    assert(isReadOnly(path, op ? { op } : {}), path);
  for (const [path, op] of [
    ["new-endpoint", "read"],
    ["events"],
    ["action", "send"],
    ["defaults", "save"],
    ["instructions", "restore"],
    ["files/edit"],
    ["git/operation"],
    ["git/sync"],
    ["terminal", "write"],
    ["terminal/read"],
    ["thread-delete", "apply"],
    ["automations", "read"],
    ["side", "send"],
    ["network", "apply"],
    ["recap"],
    ["run-items"],
    ["session"],
    ["answer"],
  ])
    assert(!isReadOnly(path, op ? { op } : {}), path);
  assert(!isReadOnly("preferences", { theme: "light" }));
  assert(!isReadOnly("cli-version", { expected: "id" }));
  const transient = new AppError("connection.lost");
  assert.deepEqual(
    [0, 1, 2, 3].map((n) => RecoveryPolicy.nextDelay(transient, n, 0.5)),
    [1000, 2000, 4000, undefined],
  );
  assert.equal(
    RecoveryPolicy.nextDelay(new AppError("config.changed"), 0),
    undefined,
  );
  assert.equal(
    RecoveryPolicy.nextDelay(
      new AppError("provider.rateLimit", { retryAfter: 7000 }),
      0,
    ),
    7000,
  );
  const now = Date.UTC(2026, 1, 10);
  assert.equal(retryAfter(new Date(now + 5000).toUTCString(), now), 5000);
  assert.equal(retryAfter("3"), 3000);
  for (const invalid of [
    "1.3",
    "-2",
    "",
    null,
    "10foo",
    "9999999999999999999",
    "Wed, 21 Oct 2015 07:28:00 GMT",
  ])
    assert.equal(retryAfter(invalid, now), undefined);
  assert.equal(
    normalizeIssue(new DOMException("user canceled", "AbortError")),
    undefined,
  );
  assert.equal(
    httpIssue(503, { error: "private" }).code,
    "connection.unavailable",
  );
  assert.equal(
    describeIssue(
      httpIssue(409, {
        issue: createIssue("config.changed"),
        error: "private",
      }),
      "en",
    ),
    en["config.changed"],
  );
});

test("transient reads exhaust three retries; cancellations and terminal failures do not retry", async (t) => {
  let count = 0;
  const reports = [];
  const log = t.mock.method(console, "warn", () => {});
  await assert.rejects(
    recoverRead(
      async () => {
        count++;
        throw new AppError("connection.timeout", { retryAfter: 0 });
      },
      undefined,
      (issue) => reports.push(issue),
    ),
    (e) => !!e.issue.diagnosticId,
  );
  assert.equal(count, 4);
  assert.deepEqual(
    reports.map((i) => i.severity),
    ["info", "info", "info"],
  );
  assert.equal(JSON.parse(log.mock.calls[0].arguments[0]).attempts, 3);
  const ctrl = new AbortController();
  await assert.rejects(
    recoverRead(
      async () => {
        count++;
        throw new AppError("connection.lost");
      },
      ctrl.signal,
      () => ctrl.abort(),
    ),
    { name: "AbortError" },
  );
  assert.equal(count, 5);
  for (const code of [
    "auth.expired",
    "config.changed",
    "filesystem.denied",
    "runtime.protocol",
  ]) {
    await assert.rejects(
      recoverRead(async () => {
        count++;
        throw new AppError(code);
      }),
      (e) => e.issue.code === code,
    );
  }
  assert.equal(count, 9);
});

test("offline reads pause until online, obsolete reads are aborted, and a resumed read clears its status", async (t) => {
  property(t, navigator, "onLine", false);
  property(t, globalThis, "window", new EventTarget());
  const ctrl = new AbortController();
  let reads = 0;
  const states = [];
  const load = async () => ++reads;
  const pending = recoverRead(load, ctrl.signal);
  const next = recoverRead(load, undefined, (i) => states.push(i?.code));
  assert.equal(reads, 0);
  ctrl.abort();
  await assert.rejects(pending, { name: "AbortError" });
  Object.defineProperty(navigator, "onLine", {
    configurable: true,
    value: true,
  });
  window.dispatchEvent(new Event("online"));
  assert.equal(await next, 1);
  assert.deepEqual(states, ["connection.offline", undefined]);
});

test("failed writes are never replayed; a lost action checks just the original key", async (t) => {
  property(t, globalThis, "localStorage", { getItem: () => "device" });
  const requests = [];
  let missing = false;
  t.mock.method(globalThis, "fetch", async (path, { body }) => {
    requests.push([path.split("/v1/")[1], JSON.parse(body)]);
    if (path.endsWith("/receipt"))
      return missing
        ? Response.json(
            { issue: createIssue("operation.receiptUnknown") },
            { status: 502 },
          )
        : Response.json({ threadId: "one" });
    if (path.endsWith("/history"))
      return requests.length === 1
        ? Response.json(
            { issue: createIssue("runtime.recovering") },
            { status: 503, headers: { "Retry-After": "0" } },
          )
        : Response.json({ turns: [] });
    throw new TypeError("private network failure");
  });
  const reports = [];
  assert.deepEqual(
    await post("history", { threadId: "one" }, undefined, (i) =>
      reports.push(i?.severity),
    ),
    { turns: [] },
  );
  assert.deepEqual(reports, ["info", undefined]);
  for (const op of [
    "git/commit",
    "terminal",
    "files/edit",
    "thread-delete",
    "instructions",
  ])
    await assert.rejects(
      post(op, { op: "save" }),
      (e) => e.issue.recovery === "reconcile",
    );
  let checking = 0;
  assert.deepEqual(
    await writeAction({ op: "send" }, "original", () => checking++),
    { threadId: "one" },
  );
  assert.equal(checking, 1);
  missing = true;
  await assert.rejects(
    writeAction({ op: "send" }, "second"),
    (e) => e instanceof ReceiptUnknown && e.key === "second",
  );
  assert.deepEqual(
    requests.map((r) => r[0]),
    [
      "history",
      "history",
      "git/commit",
      "terminal",
      "files/edit",
      "thread-delete",
      "instructions",
      "action",
      "receipt",
      "action",
      "receipt",
    ],
  );
  assert.deepEqual(requests.at(-1)[1], { key: "second" });
});

test("a retry clears on new output for this turn only; fatal state survives stale deltas and completions", () => {
  const tracker = new TurnTracker();
  const error = { message: "proxy authentication required SECRET" };
  assert(!tracker.notice("error", { turnId: "t", error, willRetry: true }));
  assert(!tracker.issue);
  assert(tracker.bind("t"));
  assert.equal(tracker.issue.recovery, "native");
  assert(!tracker.output("another", "text"));
  assert(!tracker.output("t", ""));
  assert(!tracker.output("t", "old", "old"));
  assert(tracker.output("t", "new"));
  assert.equal(tracker.issue, undefined);
  assert(!tracker.bind("old"));
  assert(tracker.notice("error", { turnId: "t", error, willRetry: false }));
  assert(!tracker.output("t", "late"));
  assert(
    tracker.notice("turn/completed", {
      turn: { id: "t", status: "completed" },
    }),
  );
  assert.equal(tracker.completion.status, "failed");
  assert.equal(tracker.completion.issue.code, "proxy.auth");
  assert(!JSON.stringify(tracker.completion).includes("SECRET"));
  assert(
    !tracker.notice("turn/completed", {
      turn: { id: "t", status: "completed" },
    }),
  );
});
test("completion can race turn/start; failed retries terminate and interruptions do not blame a proxy", () => {
  const tracker = new TurnTracker();
  tracker.notice("error", {
    turnId: "t",
    error: { message: "request timed out" },
    willRetry: true,
  });
  tracker.notice("turn/completed", { turn: { id: "t", status: "failed" } });
  assert.equal(tracker.completion, undefined);
  assert(tracker.bind("t"));
  assert.equal(tracker.completion.issue.code, "provider.timeout");
  assert.equal(tracker.completion.issue.retry, false);
  assert.equal(tracker.completion.issue.severity, "error");
  const other = new TurnTracker();
  other.bind("t");
  other.notice("error", {
    turnId: "t",
    error: { message: "request timed out" },
    willRetry: true,
  });
  assert.deepEqual(completeTurn("interrupted", null, other.issue), {
    status: "interrupted",
  });
  assert.deepEqual(completeTurn("completed", null, other.issue), {
    status: "completed",
  });
});

test("execution state resolves once, terminal issues survive snapshots and stop retrying", () => {
  const retry = recovering(createIssue("provider.timeout"), "native");
  const failure = createIssue("proxy.auth");
  const run = { items: [], issue: retry };
  assert.equal(executionState({ run, connected: true }).kind, "retrying");
  assert.equal(executionState({ run, connected: false }).kind, "offline");
  assert.equal(
    executionState({
      run: { ...run, issue: failure },
      connected: false,
      request: "approval",
    }).kind,
    "failed",
  );
  assert.deepEqual(liveIssue(retry, undefined), retry);
  assert.equal(liveIssue(retry, null), undefined);
  for (const next of [null, undefined, retry, createIssue("turn.failed")])
    assert.deepEqual(liveIssue(failure, next), failure);
  assert.equal(
    historyIssue({ status: "failed", error: retry }).severity,
    "error",
  );
  assert.equal(
    executionState({ ended: retry, connected: true }).kind,
    "failed",
  );
  assert.equal(
    executionState({ ended: failure, connected: true, run: { items: [] } })
      .kind,
    "active",
  );
  assert.equal(
    executionState({ connected: true, submission: "checking" }).activity,
    "checking",
  );
  assert.equal(
    executionState({ connected: true, request: "input" }).activity,
    "input",
  );
});

test("diagnostic copying revalidates all metadata, even for a known code", () => {
  const problem = {
    ...createIssue("operation.internal"),
    diagnosticId: crypto.randomUUID(),
    source: "SECRET",
    message: "SECRET",
    diagnostic: {
      occurredAt: Date.now(),
      phase: "resource",
      attempts: 3,
      outcome: "failed",
      body: "SECRET",
    },
  };
  const text = diagnosticText(problem);
  assert.equal(JSON.parse(text).attempts, 3);
  assert.equal(JSON.parse(text).source, "operation");
  assert(!text.includes("SECRET"));
  for (const input of [
    { attempts: -1 },
    { occurredAt: NaN },
    { phase: "SECRET" },
    { outcome: "SECRET" },
  ]) {
    const forged = {
      ...problem,
      diagnostic: { ...problem.diagnostic, ...input },
    };
    assert(!readIssue(forged).diagnostic);
    assert(!diagnosticText(forged).includes("SECRET"));
  }
  assert.equal(diagnosticText({ ...problem, diagnosticId: "SECRET" }), "");
});

test("tool faults and errored agent states never echo native exceptions", () => {
  const error = { message: "proxy connection refused SECRET" };
  const tool = publicItem({ type: "mcpToolCall", status: "failed", error });
  const states = publicItem({
    type: "collabAgentToolCall",
    agentsStates: {
      child: { status: "errored", ...error },
      other: { status: "completed", message: "answer" },
    },
  }).agentsStates;
  assert.equal(tool.issue.code, "proxy.refused");
  assert.equal(states.child.issue.code, "proxy.refused");
  assert.equal(states.other.message, "answer");
  assert(!JSON.stringify([tool, states]).includes("SECRET"));
});

test("only the exact serialized read operation is eligible for a retry", async (t) => {
  property(t, globalThis, "localStorage", { getItem: () => "device" });
  t.mock.method(console, "warn", () => {});
  const calls = [];
  t.mock.method(globalThis, "fetch", async (_, options) => {
    calls.push(JSON.parse(options.body));
    return Response.json(
      { issue: { code: "future.problem" } },
      { status: 503, headers: { "Retry-After": "0" } },
    );
  });
  const value = { op: "read", toJSON: () => ({ op: "save" }) };
  await assert.rejects(
    post("instructions", value),
    (e) => e.issue.recovery === "reconcile" && !!e.issue.diagnosticId,
  );
  assert.deepEqual(calls, [{ op: "save" }]);
});

function property(t, object, name, value) {
  const saved = Object.getOwnPropertyDescriptor(object, name);
  Object.defineProperty(object, name, { configurable: true, value });
  t.after(() => {
    if (saved) Object.defineProperty(object, name, saved);
    else delete object[name];
  });
}

test("cached panels opened offline retain their subscribers until one shared read can start", async (t) => {
  property(t, navigator, "onLine", false);
  property(t, globalThis, "window", new EventTarget());
  property(t, globalThis, "localStorage", { getItem: () => "device" });
  const calls = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ rows: [] }),
  );
  const cache = new PanelCache();
  t.after(() => cache.dispose());
  const panel = cache.resource("presets", { op: "read" });
  const states = [];
  const first = new AbortController();
  const left = assert.rejects(panel.read(first.signal), { name: "AbortError" });
  const second = new AbortController();
  const active = panel.read(second.signal, (issue) => states.push(issue?.code));
  await Promise.resolve();
  first.abort();
  assert.equal(calls.mock.callCount(), 0);
  Object.defineProperty(navigator, "onLine", {
    configurable: true,
    value: true,
  });
  window.dispatchEvent(new Event("online"));
  await left;
  assert.deepEqual(await active, { rows: [] });
  assert.deepEqual(states, ["connection.offline", undefined]);
  assert.equal(calls.mock.callCount(), 1);
  assert.equal(await panel.read(), panel.peek());
  assert.equal(calls.mock.callCount(), 1);
});

test("an unexpected abort of the response is not a caller cancellation", async (t) => {
  property(t, globalThis, "localStorage", { getItem: () => "device" });
  t.mock.method(console, "warn", () => {});
  const calls = t.mock.method(globalThis, "fetch", async () => {
    throw new DOMException("transport interrupted", "AbortError");
  });
  await assert.rejects(
    post("files/edit", { content: "draft" }),
    (e) => e.issue?.recovery === "reconcile",
  );
  assert.equal(calls.mock.callCount(), 1);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(post("history", {}, controller.signal), {
    name: "AbortError",
  });
  assert.equal(calls.mock.callCount(), 1);
});

test("an intermediary timeout on a write is not evidence of rejection", async (t) => {
  property(t, globalThis, "localStorage", { getItem: () => "device" });
  t.mock.method(console, "warn", () => {});
  const calls = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response("timeout from intermediary", { status: 408 }),
  );
  await assert.rejects(
    post("preferences", { theme: "dark" }),
    (e) =>
      e.status === 408 &&
      e.issue.code === "operation.unknown" &&
      e.issue.recovery === "reconcile",
  );
  assert.equal(calls.mock.callCount(), 1);
});
