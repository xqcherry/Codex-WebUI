import { forgetPins, isPinned, pinnedThreads, setPin } from "./thread-pins.mts";
import {
  createIssue,
  type IssueCode,
} from "../../packages/protocol/src/issues.mts";
import { actionFailure, legacyMessage } from "./problem.mts";
import { maxConcurrentTasks } from "./settings.mts";
import { chatContext } from "./chat-harness.mts";
import {
  chatPreferences,
  chatStyle,
  expressionMode,
  expressionPatch,
  forgetExpressions,
  needsContextReset,
  rememberExpression,
  updateExpression,
  type ChatStyle,
} from "./expressions.mts";
import {
  cleanTitle,
  approvedPlanRequest,
  lookupPlan,
  preparePlan,
} from "./approved-plan.mts";
import { forgetPlans, linkPlan } from "./plan-links.mts";
import { inventory, inventoryRequest } from "./mcp-inventory.mts";
import { newGuideTarget } from "./init-guide.mts";
import { nativeRecap, recapRequest } from "./recap.mts";
import { initGuidePrompt } from "../../packages/protocol/src/init-guide.mts";
import {
  configStatus,
  observedTurn,
  turnDetails,
  type TurnDetails,
} from "./session-status.mts";
import { spawnedChild, subagents } from "./subagents.mts";
import { backgroundTerminals } from "./background-terminals.mts";
import { sideQuestions } from "./side.mts";
import { reviewSelection, reviewTarget } from "./review-target.mts";
import { goalOperation, parseGoal, readGoal } from "./goals.mts";
import {
  capturePermissionPreset,
  nativePermission,
  configuredReviewer,
  permissionChoice,
  permissionOptions,
  permissionPolicy,
  type PermissionChoice,
} from "./permissions.mts";
import { isDeepStrictEqual } from "node:util";
import { permissionPreset } from "../../packages/protocol/src/permission-preset.mts";
import { lstat } from "node:fs/promises";
import {
  checkModel,
  checkFastTier,
  inheritedTier,
  tierName,
  modelDefaults,
  invalidateCatalog,
} from "./models.mts";
import {
  approvalName,
  kinds,
  decision,
  reviewable,
  publicItem,
} from "./review.mts";
import { attachments, decodeFiles, skills, skillInput } from "./inputs.mts";
import type { UserInput } from "../../packages/protocol/generated/v2/UserInput";
import type { FastifyInstance } from "fastify";
import type { NetworkIssue } from "./network-error.mts";
import { completeTurn, trackTurn, type Completion } from "./turn-issues.mts";
import { channel } from "./events.mts";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { secret, hash } from "./runtime.mts";
import { authorized } from "./projects.mts";
import {
  NativeRejection,
  NativeTimeout,
  Problem,
  protocolProblem,
  requireCapability,
  type connectNative,
} from "./native.mts";
import type { access } from "./access.mts";
import {
  localRuntime,
  type Summary,
} from "../../packages/protocol/src/local-threads.mts";
import {
  NATIVE_CREATION,
  classifyOrigin,
  importedRoot,
} from "../../packages/protocol/src/origin.mts";
type Presentation = { expressionMode?: "chat" | "work"; chat?: ChatStyle };
type Run = Presentation & {
  startedAtMs?: number;
  lastActivityAtMs?: number;
  threadId: string;
  cwd: string;
  turnId: string;
  items: any[];
  plan?: any;
  explanation?: string;
  diff?: string;
  usage?: any;
  model?: string;
  actualModel?: string;
  effort?: string;
  mode?: string;
  sandbox?: string;
  policy?: string;
  profile?: string;
  reviewer?: string;
  serviceTier?: "priority" | "default";
  compacting?: boolean;
  reviewing?: boolean;
  initializing?: boolean;
  goalActive?: boolean;
  subagentRoot?: string;
  approvedPlanSource?: string;
  queued?: number;
};
export function chat(
  app: FastifyInstance,
  native: Awaited<ReturnType<typeof connectNative>>,
  session: ReturnType<typeof access>,
  visible: (id: string) => Promise<Summary>,
) {
  const { events, call, send } = native;
  const discovering = new WeakSet<object>();
  app.post("/api/v1/mcp-inventory", async (r) => {
    const query = inventoryRequest.parse(r.body);
    const state = native.state();
    if (!state.online || !state.mcpInventory)
      throw new Problem("runtime.mcpUnsupported");
    const owner = session(r);
    if (discovering.has(owner)) throw new Problem("integration.mcpBusy");
    discovering.add(owner);
    try {
      const thread = query.threadId ? await visible(query.threadId) : undefined;
      if (thread) await authorized(thread.cwd);
      const result = await inventory(native, query);
      if (state.generation !== native.state().generation)
        throw new Problem("runtime.recovering");
      if (thread) await authorized(thread.cwd);
      return result;
    } finally {
      discovering.delete(owner);
    }
  });
  app.post("/api/v1/permission-profiles", async (r) => {
    const { cwd, preset } = z
      .strictObject({ cwd: z.string().min(1).max(4096), preset: permissionPreset.optional() })
      .parse(r.body);
    return permissionOptions(native, await authorized(cwd), preset);
  });
  app.post("/api/v1/permission-preset", async (r) => {
    const { cwd, choice } = z
      .strictObject({
        cwd: z.string().min(1).max(4096),
        choice: permissionChoice.optional(),
      })
      .parse(r.body);
    requireCapability(native, "permissionProfiles");
    if (!choice || choice.kind === "inherit") requireCapability(native, "configRead");
    return {
      input: await capturePermissionPreset(
        call,
        await authorized(cwd),
        choice ?? { kind: "inherit" },
        await permissionPolicy(native),
      ),
    };
  });
  const statuses = new Map<string, Map<string, string>>();
  app.post("/api/v1/model-defaults", async (r) => {
    const { cwd } = z
      .strictObject({ cwd: z.string().min(1).max(4096).optional() })
      .parse(r.body);
    return modelDefaults(native, cwd ? await authorized(cwd) : undefined);
  });
  app.post("/api/v1/integrations", async (r) => {
    const { cwd, threadId } = z
      .strictObject({ cwd: z.string(), threadId: z.string().uuid().optional() })
      .parse(r.body);
    await authorized(cwd);
    if (threadId && (await visible(threadId)).cwd !== cwd)
      throw new Problem("thread.projectMismatch");
    const local = await skills(native, cwd);
    const { config } = await call("config/read", { cwd, includeLayers: false });
    const mcp = new Map<string, string>();
    for (const [name, c] of Object.entries<any>(config.mcp_servers ?? {}))
      mcp.set(name, c?.enabled === false ? "disabled" : "configured");
    for (const [name, status] of statuses.get("") ?? []) mcp.set(name, status);
    if (threadId)
      for (const [name, status] of statuses.get(threadId) ?? [])
        mcp.set(name, status);
    return {
      skills: local.map(({ name, description, scope, pluginId, id }) => ({
        name,
        description,
        scope,
        pluginId,
        id,
      })),
      servers: Array.from(mcp, ([name, status]) => ({ name, status })),
    };
  });
  const turnErrors = new Map<string, NetworkIssue>();
  function rememberError(
    threadId: string,
    turnId: string,
    issue: NetworkIssue,
  ) {
    const key = threadId + ":" + turnId;
    if (!turnErrors.has(key) && turnErrors.size >= 256)
      turnErrors.delete(turnErrors.keys().next().value!);
    turnErrors.set(key, issue);
  }
  // History sometimes omits the final error, or supplies only a generic
  // completion. Keep the more specific observed result for the same turn.
  function turnResult(
    threadId: string,
    turn: { id: string; status: string; error?: unknown },
  ) {
    let error = turnErrors.get(threadId + ":" + turn.id);
    if (
      !error &&
      turn.status !== "inProgress" &&
      (turn.status === "failed" || turn.error)
    ) {
      error = completeTurn(turn.status, turn.error, undefined, "history").issue;
      if (error) rememberError(threadId, turn.id, error);
    }
    return { status: error ? "failed" : turn.status, error };
  }
  const details = new Map<string, TurnDetails>();
  const observed = new Map<string, ReturnType<typeof observedTurn>>();
  const usage = new Map<string, { turnId: string; usage: unknown }>();
  const runs = new Map<string, Run>(),
    busy = new Set<string>();
  const recaps = new Map<string, AbortController>();
  let accountChanging: IssueCode | undefined;
  const side = sideQuestions(
    app,
    native,
    session,
    visible,
    (parentId, cleanupOnly) => {
      if (draining || accountChanging || !native.state().online)
        throw new Problem("runtime.paused");
      if (runs.get(parentId)?.reviewing) throw new Problem("thread.sideReview");
      if (!cleanupOnly) assertTaskCapacity();
    },
  );
  const activeTaskCount = () => runs.size + recaps.size + side.count();
  function assertTaskCapacity() {
    const limit = maxConcurrentTasks();
    if (limit && activeTaskCount() >= limit)
      throw new Problem("operation.capacity", { params: { limit } });
  }
  app.post("/api/v1/recap", async (r, reply) => {
    const query = recapRequest.parse(r.body);
    if (draining || !native.state().online) throw new Problem("runtime.paused");
    const source = await visible(query.threadId);
    if (accountChanging) throw new Problem(accountChanging);
    if (source.cwd !== query.cwd) throw new Problem("thread.projectMismatch");
    if (busy.has(source.id) || runs.has(source.id))
      throw new Problem("thread.recapBusy");
    assertTaskCapacity();
    const controller = new AbortController();
    const close = () => {
      if (!reply.raw.writableEnded) controller.abort();
    };
    reply.raw.once("close", close);
    if (reply.raw.destroyed) close();
    recaps.set(source.id, controller);
    busy.add(source.id);
    try {
      return await nativeRecap(native, source, query, controller.signal);
    } catch (error) {
      if (!reply.raw.destroyed) throw error;
    } finally {
      reply.raw.off("close", close);
      recaps.delete(source.id);
      busy.delete(source.id);
    }
  });
  const agents = subagents(
    app,
    native,
    visible,
    (threadId, rootId) => {
      const run = runs.get(threadId);
      return run?.subagentRoot === rootId ? run.turnId : undefined;
    },
    turnResult,
  );
  backgroundTerminals(
    app,
    native,
    async (threadId) => {
      const run = runs.get(threadId);
      const target = run ?? (await visible(threadId));
      return {
        cwd: target.cwd,
        owned: !!run,
        archived: "archived" in target && target.archived,
        output(itemId, processId) {
          const item = run?.items.find(
            (i) =>
              i.type === "commandExecution" &&
              i.id === itemId &&
              i.processId === processId,
          );
          return typeof item?.aggregatedOutput === "string"
            ? item.aggregatedOutput.slice(-8192)
            : undefined;
        },
      };
    },
    busy,
  );
  // Unsubscribe promptly. The CLI may keep the writer until stdio closes.
  const releasing = new Map<string, Promise<void>>();
  function release(threadId: string) {
    const task = call("thread/unsubscribe", { threadId })
      .then(() => {})
      .catch(() => {})
      .finally(() => releasing.delete(threadId));
    releasing.set(threadId, task);
    return task;
  }
  // Only a definite initial turn rejection leaves an unsent native handle.
  // Keep neither the original prompt nor a copy of the thread in this table.
  type Unsent = Presentation & {
    owner: object;
    cwd: string;
    threadId: string;
    policy: string;
    selection?: PermissionChoice;
    serviceTier?: "priority" | "default";
    statusDetails?: TurnDetails;
    requestedTier?: "priority" | "default" | "inherit";
    profile?: string;
    reviewer?: string;
    sandbox: string;
    defaultModel: string;
    defaultEffort?: string;
    expires: number;
  };
  const unsent = new Map<string, Unsent>();
  setInterval(() => {
    for (const [key, r] of unsent)
      if (Date.now() > r.expires && !busy.has(r.threadId)) {
        unsent.delete(key);
        if (!runs.has(r.threadId)) void release(r.threadId);
      }
  }, 30000).unref();
  const requests = new Map<
    string,
    { id: any; kind: string; params: any; key: string }
  >();
  const expires = new Map<string, NodeJS.Timeout>();
  let draining = false,
    automationUnread = 0;
  const favorites = new Set<string>();
  type Finished = {
    threadId: string;
    turnId?: string;
    issue?: NetworkIssue;
    subagentRoot?: string;
    cwd: string;
    status: string;
    receipt: string;
  };
  let inbox: Finished[] = [];
  // Consumers use the same normalized terminal result as the timeline. Raw
  // native completion notices can race the receipt or omit an earlier error.
  const completions = new Set<(item: Finished) => void>();
  function finished(item: Omit<Finished, "receipt">) {
    const record = { ...item, receipt: secret() };
    inbox = [
      ...inbox.filter((v) => v.threadId !== item.threadId),
      record,
    ].slice(-50);
    emit("done", record);
    for (const listener of completions) listener(record);
  }
  const versions = new WeakMap<Run, number>();
  const version = (run: Run) => versions.get(run) ?? 0;
  function metadata({ items, plan, diff, explanation, ...info }: Run) {
    return info;
  }
  function describe(run: Run) {
    return {
      ...metadata(run),
      issue: trackTurn(run).issue ?? null,
      version: version(run),
    };
  }
  function publish(run: Run, patch?: object) {
    if (!patch) return emit("run", describe(run));
    versions.set(run, version(run) + 1);
    run.lastActivityAtMs = Date.now();
    if (Buffer.byteLength(JSON.stringify(patch)) > 64 * 1024)
      return emit("run", { ...describe(run), reloadItems: true });
    if ("delta" in patch)
      return emit("delta", {
        threadId: run.threadId,
        turnId: run.turnId,
        version: version(run),
        ...patch,
      });
    emit("run", { ...describe(run), patch });
  }

  // Freeze the public content once. Byte offsets can split any item or UTF-8
  // character; the browser decodes the concatenated bytes as one JSON value.
  type Snapshot = {
    run: Run;
    turnId: string;
    version: number;
    bytes: Buffer;
    expire: () => void;
  };
  const snapshots = new Set<Snapshot>();
  function discardSnapshots(run?: Run) {
    for (const page of snapshots) if (!run || page.run === run) page.expire();
  }
  const pages = new WeakMap<object, Map<string, Snapshot>>();
  app.post("/api/v1/run-items", async (r) => {
    const owner = session(r);
    const { threadId, turnId, cursor } = z
      .strictObject({
        threadId: z.string(),
        turnId: z.string(),
        cursor: z
          .strictObject({
            key: z.string(),
            offset: z.number().int().positive(),
          })
          .optional(),
      })
      .parse(r.body);
    const run = runs.get(threadId);
    const stale = () => {
      throw new Problem("runtime.snapshotExpired");
    };
    if (!run || run.turnId !== turnId) return stale();
    const active = pages.get(owner) ?? new Map<string, Snapshot>();
    const key = cursor?.key ?? secret();
    const offset = cursor?.offset ?? 0;
    if (!cursor) {
      while (active.size >= 4) active.values().next().value!.expire();
      const bytes = Buffer.from(
        JSON.stringify({
          items: run.items,
          plan: run.plan,
          explanation: run.explanation,
          diff: run.diff,
        }),
      );
      const expire = () => {
        clearTimeout(timer);
        snapshots.delete(active.get(key)!);
        active.delete(key);
        owner.close.delete(expire);
      };
      const timer = setTimeout(expire, 120000);
      timer.unref();
      owner.close.add(expire);
      active.set(key, { run, turnId, version: version(run), bytes, expire });
      snapshots.add(active.get(key)!);
      pages.set(owner, active);
    }
    const page = active.get(key);
    if (
      !page ||
      page.run !== run ||
      page.turnId !== turnId ||
      offset >= page.bytes.length
    )
      return stale();
    // 3 input bytes become 4 JSON-safe ASCII bytes; reserve 1 KiB for envelope.
    const end = offset + 255 * 768;
    const data = page.bytes.subarray(offset, end).toString("base64");
    const next = end < page.bytes.length ? { key, offset: end } : null;
    if (!next) page.expire();
    return { version: page.version, data, next };
  });

  const { emit, reset } = channel(app, session, () => ({
    chatPreferences: chatPreferences(),
    favorites: [...favorites],
    inbox,
    automationUnread,
    runs: [...runs.values()].map(describe),
    requests: [...requests.values()].map(({ id, ...view }) => view),
    state: native.state(),
  }));
  app.post("/api/v1/chat-mode", async (r) => {
    const patch = expressionPatch.parse(r.body);
    if (patch.threadId) await visible(patch.threadId);
    if (
      (patch.enabled || patch.lastMode === "chat") &&
      !native.state().chatContext
    )
      throw new Problem("runtime.chatUnsupported");
    const update = await updateExpression(patch);
    emit("chatPreferences", update);
    return update;
  });
  // turn/started and the RPC receipt may arrive in either order. A write
  // failure affects display metadata only, never retry an accepted turn.
  const recorded = new WeakMap<Run, Promise<void>>();
  function record(run: Run) {
    if (!run.expressionMode || !run.turnId) return;
    const pending = recorded.get(run);
    if (pending) return pending;
    const write = rememberExpression(
      run.threadId,
      run.turnId,
      run.expressionMode,
      run.chat,
    ).catch(() =>
      emit("expressionError", {
        threadId: run.threadId,
        issue: createIssue("operation.expression"),
      }),
    );
    recorded.set(run, write);
    return write;
  }
  events.on("lost", () => {
    discardSnapshots();
    runs.clear();
    requests.clear();
    unsent.clear();
    statuses.clear();
    usage.clear();
    details.clear();
    for (const timeout of expires.values()) clearTimeout(timeout);
    expires.clear();
    reset();
  });
  events.on("state", (state) => emit("state", state));
  events.on("ready", reset);
  events.on("closed", reset);
  function clear(key: string) {
    clearTimeout(expires.get(key));
    expires.delete(key);
    requests.delete(key);
    emit("resolved", key);
  }
  function dismissRequests(run: Run) {
    for (const [key, request] of requests) {
      if (
        request.params.threadId !== run.threadId ||
        request.params.turnId !== run.turnId
      )
        continue;
      clear(key);
      send({
        id: request.id,
        result: decision(request.kind, request.params, false),
      });
    }
  }
  events.on("request", ({ method, params: p, id }) => {
    const run = runs.get(p?.threadId);
    const kind = kinds.get(method);
    if (
      !kind ||
      !run ||
      !run.turnId ||
      run.turnId !== p.turnId ||
      trackTurn(run).issue?.retry === false
    )
      return send({
        id,
        error: { code: -32601, message: "Unsupported or expired" },
      });
    const item = run.items.find((i) => i.id === p.itemId);
    const params = kind === "file" ? { ...p, changes: item?.changes ?? [] } : p;
    if (run.initializing || !reviewable(kind, params)) {
      send({ id, result: decision(kind, params, false) });
      emit("refused", { threadId: run.threadId });
      return;
    }
    const key = secret(),
      req = { key, id, kind, params };
    expires.set(
      key,
      setTimeout(
        () => {
          clear(key);
          send({
            id,
            result: decision(kind, params, false),
          });
        },
        10 * 60 * 1000,
      ).unref(),
    );
    requests.set(key, req);
    emit("request", { key, kind, params });
  });
  function finishGoalWhenIdle(run: Run, status: string) {
    setTimeout(async () => {
      if (runs.get(run.threadId) !== run || run.turnId) return;
      // No automatic replay: check native thread state before relinquishing an
      // idle subscription. A turn can still arrive while this read is pending.
      const result = await call("thread/read", {
        threadId: run.threadId,
      }).catch(() => null);
      if (runs.get(run.threadId) !== run || run.turnId) return;
      const nativeStatus = result?.thread?.status?.type;
      if (!result || nativeStatus === "active") {
        finishGoalWhenIdle(run, status);
        return;
      }
      runs.delete(run.threadId);
      details.delete(run.threadId);
      void release(run.threadId);
      finished({ threadId: run.threadId, cwd: run.cwd, status });
      emit("goal", { threadId: run.threadId });
    }, 3500).unref();
  }
  function bindTurn(run: Run, id: string) {
    const tracker = trackTurn(run);
    if (!tracker.bind(id)) return false;
    run.turnId = id;
    run.startedAtMs ??= Date.now();
    if (tracker.completion) finishTurn(run, tracker.completion);
    return true;
  }
  function finishTurn(run: Run, { status, issue }: Completion) {
    if (runs.get(run.threadId) !== run) return;
    discardSnapshots(run);
    if (observed.size >= 256 && !observed.has(run.threadId))
      observed.delete(observed.keys().next().value!);
    observed.set(
      run.threadId,
      observedTurn(
        { ...run, statusDetails: details.get(run.threadId) },
        status,
      ),
    );
    if (issue) rememberError(run.threadId, run.turnId, issue);
    if (run.usage) {
      if (usage.size >= 256) usage.delete(usage.keys().next().value!);
      usage.set(run.threadId, { turnId: run.turnId, usage: run.usage });
    }
    // CLI drains the queue itself. Keep the subscription and concurrency
    // slot across the gap, but never carry items/approvals into a new turn.
    if ((run.queued || run.goalActive) && status === "completed") {
      const next: Run = {
        ...run,
        expressionMode: undefined,
        chat: undefined,
        startedAtMs: undefined,
        lastActivityAtMs: undefined,
        turnId: "",
        items: [],
        queued: Math.max(0, (run.queued ?? 0) - 1),
        plan: undefined,
        explanation: undefined,
        diff: undefined,
        usage: undefined,
        actualModel: undefined,
      };
      runs.set(run.threadId, next);
      publish(next);
      emit("refresh", run.threadId);
      if (run.goalActive) finishGoalWhenIdle(next, status);
      else
        setTimeout(() => {
          if (runs.get(next.threadId) !== next || next.turnId) return;
          runs.delete(next.threadId);
          details.delete(next.threadId);
          void release(next.threadId);
          finished({
            threadId: next.threadId,
            cwd: next.cwd,
            status,
          });
        }, 3000).unref();
    } else {
      runs.delete(run.threadId);
      details.delete(run.threadId);
      void release(run.threadId);
    }
    for (const [k, q] of requests)
      if (q.params.threadId === run.threadId) clear(k);
    if (!runs.has(run.threadId))
      finished({
        threadId: run.threadId,
        cwd: run.cwd,
        subagentRoot: run.subagentRoot,
        turnId: run.turnId,
        issue,
        status,
      });
  }
  events.on("notice", ({ method, params: p }) => {
    if (
      method === "thread/deleted" &&
      z.string().uuid().safeParse(p?.threadId).success
    ) {
      const threadId = p.threadId as string;
      void removePins([threadId]);
      for (const key of turnErrors.keys())
        if (key.startsWith(threadId + ":")) turnErrors.delete(key);
      if (favorites.delete(threadId)) emit("favorites", [...favorites]);
      const remaining = inbox.filter((entry) => entry.threadId !== threadId);
      if (remaining.length !== inbox.length) {
        inbox = remaining;
        emit("inbox", inbox);
      }
      observed.delete(threadId);
      void forgetPlans([threadId]).catch(() => console.error("清理计划关联失败"));
      void forgetExpressions([threadId]).catch(() =>
        emit("expressionError", { threadId }),
      );
      emit("threadDeleted", { threadId });
      return;
    }
    if (method === "thread/goal/updated" || method === "thread/goal/cleared") {
      const run = runs.get(p?.threadId);
      if (!run) return;
      if (method === "thread/goal/cleared") run.goalActive = false;
      else {
        try {
          run.goalActive = parseGoal(p.goal, p.threadId).status === "active";
        } catch {
          return;
        }
      }
      emit("goal", { threadId: run.threadId });
      return;
    }
    if (method === "account/updated" || method === "account/login/completed") {
      invalidateCatalog();
      emit("account", {});
      return;
    }
    if (method === "mcpServer/startupStatus/updated") {
      const key = p.threadId ?? "";
      if (!statuses.has(key)) statuses.set(key, new Map());
      statuses.get(key)!.set(p.name, p.status);
      return;
    }
    if (method === "serverRequest/resolved") {
      for (const [k, q] of requests) if (q.id === p.requestId) clear(k);
      return;
    }
    const run = runs.get(p?.threadId);
    if (
      ["thread/archived", "thread/unarchived", "thread/name/updated"].includes(method) &&
      (isPinned(p?.threadId) || favorites.has(p?.threadId))
    ) {
      pinsChanged();
      emit("refresh", p.threadId);
    }
    if (method === "thread/queue/changed") emit("refresh", p.threadId);
    if (!run) return;
    const tracker = trackTurn(run);
    if (method === "error" || method === "turn/completed") {
      if (!tracker.notice(method, p)) return;
      if (tracker.completion) finishTurn(run, tracker.completion);
      else {
        if (tracker.issue?.retry === false) dismissRequests(run);
        publish(run);
      }
      return;
    }
    // An inline review may announce a nested turn; only its outer receipt
    // or enteredReviewMode item can bind this subscription.
    if (method === "turn/started" && !run.reviewing) {
      if (!bindTurn(run, p.turn?.id)) return;
      void record(run);
    } else if (
      run.reviewing &&
      !run.turnId &&
      method === "item/started" &&
      p.item?.type === "enteredReviewMode"
    ) {
      if (!bindTurn(run, p.turnId)) return;
    }
    if (
      !run.turnId ||
      run.turnId !== (p.turnId ?? p.turn?.id) ||
      tracker.completion
    )
      return;
    if (method === "model/rerouted") {
      if (typeof p.toModel === "string" && p.toModel.length <= 256) {
        run.actualModel = p.toModel;
        publish(run);
      }
      return;
    }
    if (method === "item/started" || method === "item/completed") {
      p.item = publicItem(p.item);
      const i = run.items.findIndex((v) => v.id === p.item.id);
      if (p.item?.type === "agentMessage")
        tracker.output(run.turnId, p.item.text, run.items[i]?.text);
      if (i < 0) run.items.push(p.item);
      else run.items[i] = p.item;
      return publish(run, { item: p.item });
    } else if (method === "item/reasoning/summaryTextDelta") {
      // Only public summaries. Never forward reasoning/textDelta or raw content.
      const item = run.items.find(
        (i) => i.id === p.itemId && i.type === "reasoning",
      );
      const index = p.summaryIndex;
      if (
        !item ||
        !Number.isSafeInteger(index) ||
        index < 0 ||
        index > item.summary.length ||
        typeof p.delta !== "string"
      )
        return;
      if (tracker.output(run.turnId, p.delta)) publish(run);
      item.summary[index] = (item.summary[index] ?? "") + p.delta;
      publish(run, {
        itemId: p.itemId,
        k: "summary",
        summaryIndex: index,
        delta: p.delta,
      });
      return;
    } else if (
      method === "item/agentMessage/delta" ||
      method === "item/commandExecution/outputDelta" ||
      method === "item/plan/delta"
    ) {
      const item = run.items.find((v) => v.id === p.itemId);
      if (!item) return;
      if (typeof p.delta !== "string" || !p.delta) return;
      if (
        method !== "item/commandExecution/outputDelta" &&
        tracker.output(run.turnId, p.delta)
      )
        publish(run);
      const k = method.includes("commandExecution")
        ? "aggregatedOutput"
        : "text";
      item[k] = (item[k] ?? "") + p.delta;
      publish(run, {
        itemId: item.id,
        k,
        delta: p.delta,
      });
      return;
    } else if (method === "turn/plan/updated") {
      run.plan = p.plan;
      run.explanation = p.explanation;
      return publish(run, { plan: run.plan, explanation: run.explanation ?? null });
    } else if (method === "turn/diff/updated") {
      run.diff = p.diff;
      return publish(run, { diff: run.diff });
    } else if (method === "thread/tokenUsage/updated") run.usage = p.tokenUsage;
    else if (method !== "turn/started") return;
    publish(run);
  });
  const id = z.string().uuid();
  app.post("/api/v1/approved-plan", async (r) => {
    const { threadId, cwd, locale } = z
      .strictObject({ threadId: id, cwd: z.string().max(4096), locale: z.enum(["en", "zh-CN"]).optional() })
      .parse(r.body);
    if (runs.has(threadId) || busy.has(threadId))
      throw new Problem("turn.planBusy");
    return lookupPlan(native, visible, threadId, cwd, locale);
  });
  app.post("/api/v1/session-status", async (r) => {
    const query = z
      .strictObject({
        threadId: id.optional(),
        cwd: z.string().min(1).max(4096).optional(),
      })
      .parse(r.body);
    const state = native.state();
    if (!state.online) throw new Problem("runtime.paused");
    const inFlight = query.threadId ? runs.get(query.threadId) : undefined;
    const row =
      query.threadId && !inFlight ? await visible(query.threadId) : undefined;
    if (inFlight?.subagentRoot) throw new Problem("thread.missing");
    const path = inFlight?.cwd ?? row?.cwd ?? query.cwd;
    if (path && query.cwd !== undefined && path !== query.cwd)
      throw new Problem("thread.projectMismatch");
    const cwd = path ? await authorized(path) : undefined;
    const [{ config }, nativeThread] = await Promise.all([
      call("config/read", { cwd, includeLayers: false }),
      query.threadId
        ? call("thread/read", { threadId: query.threadId })
        : undefined,
    ]);
    const recognized =
      !!query.threadId && nativeThread?.thread?.id === query.threadId;
    if (recognized && nativeThread.thread.cwd !== cwd)
      throw new Problem("thread.projectMismatch");
    if (state.generation !== native.state().generation)
      throw new Problem("runtime.switching");
    const live = query.threadId ? runs.get(query.threadId) : undefined;
    const status = recognized ? nativeThread.thread.status?.type : undefined;
    return {
      cwd,
      threadId: query.threadId,
      archived: row?.archived ?? false,
      nativeStatus: ["active", "idle", "notLoaded", "systemError"].includes(
        status,
      )
        ? status
        : undefined,
      cliVersion: state.version,
      defaults: configStatus(config),
      live: live?.turnId
        ? observedTurn(
            { ...live, statusDetails: details.get(live.threadId) },
            trackTurn(live).issue
              ? trackTurn(live).issue?.retry
                ? "retrying"
                : "failed"
              : "inProgress",
          )
        : undefined,
      last: query.threadId ? observed.get(query.threadId) : undefined,
    };
  });
  // Share only concurrent reads, never completed summaries. A changed
  // preference, native notification or new CLI generation starts a new read.
  let pendingPins: ReturnType<typeof pinnedThreads> | undefined;
  function pinsChanged() {
    pendingPins = undefined;
    emit("threadPins", null);
  }
  events.on("ready", () => { pendingPins = undefined; });
  async function removePins(ids: string[]) {
    try {
      if (await forgetPins(ids)) pinsChanged();
    } catch {
      console.error("清理置顶记录失败");
      pinsChanged();
    }
  }

  app.post("/api/v1/thread-pins", async (r) => {
    z.strictObject({}).parse(r.body);
    const state = native.state();
    if (!state.online) throw new Problem("runtime.recovering");
    const read = pendingPins ??= pinnedThreads(visible, favorites);
    try {
      const result = await read;
      if (!native.state().online || state.generation !== native.state().generation)
        throw new Problem("runtime.recovering");
      return result;
    } finally {
      if (pendingPins === read) pendingPins = undefined;
    }
  });
  app.post("/api/v1/thread-pin", async (r) => {
    const { threadId, pinned } = z.strictObject({
      threadId: id,
      pinned: z.boolean(),
    }).parse(r.body);
    const owner = session(r);
    const changed = await setPin(threadId, pinned, async (id) => {
      if (!native.state().online) throw new Problem("runtime.recovering");
      const thread = await visible(id);
      if (session(r) !== owner) throw new Problem("auth.expired");
      return thread;
    });
    if (changed) pinsChanged();
    return { changed };
  });
  app.post("/api/v1/favorite", async (r) => {
    const { threadId, star } = z
      .strictObject({ threadId: id, star: z.boolean() })
      .parse(r.body);
    await visible(threadId);
    if (star) {
      if (!favorites.has(threadId) && favorites.size >= 200)
        throw new Problem("thread.favoriteLimit");
      favorites.add(threadId);
    } else favorites.delete(threadId);
    emit("favorites", [...favorites]);
    return {};
  });
  app.post("/api/v1/acknowledge", async (r) => {
    const { receipts } = z
      .strictObject({ receipts: z.array(z.string().max(64)).max(50) })
      .parse(r.body);
    const next = inbox.filter((v) => !receipts.includes(v.receipt));
    if (next.length !== inbox.length) {
      inbox = next;
      emit("inbox", inbox);
    }
    return {};
  });
  app.post("/api/v1/locate", async (r) => {
    const { threadId } = z.strictObject({ threadId: id }).parse(r.body);
    const thread = await visible(threadId);
    return { cwd: thread.cwd };
  });
  app.post("/api/v1/answer", async (r) => {
    const a = z
      .strictObject({
        key: z.string(),
        approve: z.boolean(),
        answers: z.record(z.string(), z.string().max(8000)).optional(),
      })
      .parse(r.body);
    const q = requests.get(a.key);
    if (!q) throw new Problem("operation.requestClosed");
    const t = await visible(q.params.threadId);
    if (
      t.archived ||
      !requests.has(a.key) ||
      runs.get(t.id)?.turnId !== q.params.turnId
    )
      throw new Problem("operation.requestExpired");
    if (a.approve) await authorized(t.cwd);
    if (!requests.has(a.key)) throw new Problem("operation.requestExpired");
    const result = decision(q.kind, q.params, a.approve, a.answers);
    clear(a.key);
    send({ id: q.id, result });
    return {};
  });
  async function queue(threadId: string) {
    const { data, nextCursor } = await call("thread/queue/list", {
      threadId,
      limit: 50,
    });
    return {
      more: !!nextCursor,
      entries: data.map((q: any) => ({
        id: q.id as string,
        clientId: q.clientUserMessageId,
        preview:
          q.input
            .find((part: UserInput) => part.type === "text")
            ?.text?.slice(0, 160) || "附件",
      })),
    };
  }
  app.post("/api/v1/queue", async (r) => {
    const { threadId } = z.strictObject({ threadId: id }).parse(r.body);
    if (!native.state().nativeQueue)
      throw new Problem("runtime.queueUnsupported");
    const t = await visible(threadId);
    await authorized(t.cwd);
    return queue(threadId);
  });
  app.post("/api/v1/goal", async (r) => {
    const { threadId } = z.strictObject({ threadId: id }).parse(r.body);
    if (!native.state().goals) throw new Problem("runtime.goalUnsupported");
    const cwd = runs.get(threadId)?.cwd ?? (await visible(threadId)).cwd;
    await authorized(cwd);
    return { goal: await readGoal(call, threadId) };
  });
  const schema = z.strictObject({
    goal: goalOperation.optional(),
    approvedPlan: approvedPlanRequest.optional(),
    reviewTarget: reviewSelection.optional(),
    queuedSubmissionId: z.string().min(1).max(256).optional(),
    retry: z.string().max(64).optional(),
    files: attachments.optional(),
    skill: z.string().length(64).optional(),
    key: id,
    threadId: id.optional(),
    subagentRoot: id.optional(),
    cwd: z.string().optional(),
    op: z.enum([
      "send",
      "goal",
      "implementPlan",
      "init",
      "compact",
      "review",
      "enqueue",
      "dequeue",
      "continueQueue",
      "interrupt",
      "handoff",
      "steer",
      "rename",
      "archive",
      "unarchive",
      "fork",
    ]),
    lastTurnId: id.optional(),
    text: z.string().trim().min(1).max(120000).optional(),
    turnId: z.string().optional(),
    model: z.string().min(1).max(128).optional(),
    mode: z.enum(["default", "plan"]).optional(),
    expressionMode: expressionMode.optional(),
    readOnly: z.boolean().optional(),
    serviceTier: z.enum(["priority", "default", "inherit"]).optional(),
    permission: permissionChoice.optional(),
    // Validate against the installed CLI catalog before allocating a thread.
    effort: z.string().min(1).max(64).optional(),
  });
  async function execute(
    a: z.infer<typeof schema>,
    owner: object,
    bind?: (threadId: string) => Promise<void>,
  ) {
    const { generation, planMode, forkAtTurn } = native.state();
    if (a.lastTurnId && (a.op !== "fork" || !a.threadId || !forkAtTurn))
      throw new Problem("runtime.forkUnsupported");
    const continuing = a.op === "continueQueue";
    const compacting = a.op === "compact";
    const reviewing = a.op === "review";
    const implementingPlan = a.op === "implementPlan";
    const initializing = a.op === "init";
    if (
      initializing &&
      (bind ||
        a.threadId ||
        a.retry ||
        a.queuedSubmissionId ||
        a.text ||
        a.files ||
        a.skill ||
        a.mode ||
        a.readOnly !== undefined ||
        a.subagentRoot ||
        a.goal ||
        a.reviewTarget ||
        a.permission ||
        a.serviceTier ||
        a.turnId)
    )
      throw new Problem("turn.guideScope");
    if (
      implementingPlan !== !!a.approvedPlan ||
      (implementingPlan &&
        (bind ||
          a.threadId ||
          a.retry ||
          a.queuedSubmissionId ||
          a.text ||
          a.files ||
          a.skill ||
          a.mode ||
          a.subagentRoot ||
          a.goal ||
          a.reviewTarget))
    )
      throw new Problem("turn.planScope");

    if (a.reviewTarget && (!reviewing || a.text))
      throw new Problem("turn.reviewTarget");
    if (
      a.subagentRoot &&
      (!a.threadId ||
        bind ||
        !["send", "interrupt"].includes(a.op) ||
        a.retry ||
        a.files ||
        a.skill ||
        a.mode ||
        a.model ||
        a.effort ||
        a.permission ||
        a.serviceTier ||
        a.readOnly !== undefined ||
        a.reviewTarget ||
        a.goal)
    )
      throw new Problem("turn.agentAction");
    const goal = a.op === "goal" ? a.goal : undefined;
    const activatingGoal = goal?.kind === "start" || goal?.kind === "resume";
    const acceptsSettings =
      a.op === "send" || implementingPlan || continuing || activatingGoal;
    if (a.serviceTier && (!acceptsSettings || bind || !native.state().serviceTiers))
      throw new Problem("turn.tierAction");
    if (
      (a.op === "goal") !== !!a.goal ||
      (goal && (!native.state().goals || bind))
    )
      throw new Problem("runtime.goalUnsupported");
    if (
      goal &&
      (a.retry ||
        a.text ||
        a.files ||
        a.skill ||
        a.mode ||
        (!activatingGoal && (a.model || a.effort)))
    )
      throw new Problem("turn.goalInput");
    if (a.permission) requireCapability(native, "permissionProfiles");
    if (a.permission?.kind === "inherit") requireCapability(native, "configRead");
    if (a.permission && (!acceptsSettings || a.readOnly || bind))
      throw new Problem("turn.permissionAction");
    if (
      reviewing &&
      (!native.state().review ||
        a.threadId ||
        a.retry ||
        a.files ||
        a.skill ||
        a.mode ||
        a.model ||
        a.effort)
    )
      throw new Problem("turn.reviewScope");

    if (compacting && !native.state().compact)
      throw new Problem("runtime.compactUnsupported");
    if (
      (a.mode ||
        (a.readOnly !== undefined &&
          !implementingPlan &&
          !compacting &&
          !continuing &&
          !activatingGoal)) &&
      a.op !== "send"
    )
      throw new Problem("turn.modeChange");
    if (a.mode === "plan" && !planMode) throw new Problem("runtime.planMode");
    if (a.threadId) await releasing.get(a.threadId);
    const pending = a.retry ? unsent.get(a.retry) : undefined;
    if (
      a.retry !== undefined &&
      (!pending ||
        pending.owner !== owner ||
        pending.cwd !== a.cwd ||
        pending.threadId !== a.threadId ||
        pending.expires <= Date.now() ||
        a.op !== "send")
    )
      throw new Problem("turn.retryExpired");
    if (
      a.threadId &&
      !pending &&
      [...unsent.values()].some((v) => v.threadId === a.threadId)
    )
      throw new Problem("turn.unsent");
    if (
      a.expressionMode &&
      (bind || a.subagentRoot || !["send", "enqueue"].includes(a.op))
    )
      throw new Problem("turn.styleAction");
    const expression = pending ? pending.expressionMode : a.expressionMode;
    if (expression === "chat" && !native.state().chatContext)
      throw new Problem("runtime.chatUnsupported");
    if (expression === "chat" && a.op === "enqueue")
      throw new Problem("turn.queueStyle");
    const style =
      expression === "chat" ? (pending?.chat ?? chatStyle()) : undefined;
    const localGoalRun =
      goal && !activatingGoal && a.threadId ? runs.get(a.threadId) : undefined;
    const subagent =
      a.subagentRoot && a.threadId
        ? await agents.scoped(a.subagentRoot, a.threadId)
        : undefined;
    if (subagent && subagent.root.cwd !== a.cwd)
      throw new Problem("thread.projectMismatch");
    const t = subagent
      ? {
          ...subagent.root,
          id: subagent.child.id,
          name: subagent.child.name,
          preview: subagent.child.preview,
        }
      : a.threadId && !pending && !localGoalRun
        ? await visible(a.threadId)
        : null;
    const run = localGoalRun ?? (t && runs.get(t.id));
    if (subagent && run && run.subagentRoot !== a.subagentRoot)
      throw new Problem("thread.agentMissing");
    if (
      subagent &&
      a.op === "send" &&
      (subagent.child.status.type === "active" ||
        (native.state().goals &&
          (await readGoal(call, subagent.child.id))?.status === "active"))
    )
      throw new Problem("thread.agentBusy");
    if (goal) {
      if ((goal.kind !== "start" && !a.threadId) || t?.archived)
        throw new Problem("thread.archived");
      const cwd = await authorized(run?.cwd ?? t?.cwd ?? a.cwd ?? "");
      if (cwd !== a.cwd) throw new Problem("thread.projectMismatch");
      const current = a.threadId ? await readGoal(call, a.threadId) : null;
      if (goal.kind === "start" ? current : !current)
        throw new Problem("thread.goalChanged");
      if (!activatingGoal && current && a.threadId) {
        if (!run && current.status === "active") {
          const { thread } = await call("thread/read", {
            threadId: a.threadId,
          });
          if (thread?.status?.type === "active")
            throw new Problem("thread.goalOwned");
        }
        if (goal.kind === "clear") {
          const result = await call("thread/goal/clear", {
            threadId: a.threadId,
            origin: "user",
          });
          if (result?.cleared !== true) throw new Problem("thread.goalChanged");
        } else {
          parseGoal(
            (
              await call("thread/goal/set", {
                threadId: a.threadId,
                origin: "user",
                ...(goal.kind === "pause"
                  ? { status: "paused" }
                  : goal.kind === "edit"
                    ? { objective: goal.objective }
                    : {}),
              })
            ).goal,
            a.threadId,
          );
        }
        emit("goal", { threadId: a.threadId });
        return { threadId: a.threadId };
      }
    }
    if (continuing || a.op === "enqueue" || a.op === "dequeue") {
      if (!native.state().nativeQueue || !t || t.archived)
        throw new Problem("thread.queueUnsupported");
      await authorized(t.cwd);
      if (a.op === "dequeue") {
        if (!a.queuedSubmissionId)
          throw new Problem("thread.queueItemRequired");
        const { deleted } = await call("thread/queue/delete", {
          threadId: t.id,
          queuedSubmissionId: a.queuedSubmissionId,
        });
        if (!deleted) throw new Problem("thread.queueChanged");
        if (run?.queued) run.queued--;
        return {};
      }
    }
    const input: UserInput[] = [
      {
        type: "text",
        text: initializing ? initGuidePrompt : (a.text ?? ""),
        text_elements: [],
      },
    ];
    if (a.op === "send" || a.op === "steer" || a.op === "enqueue") {
      const cwd = await authorized(t?.cwd ?? a.cwd ?? "");
      input.push(...decodeFiles(a.files ?? []));
      await checkModel(
        native,
        run?.model ?? a.model,
        run ? undefined : a.effort,
        input.some((c) => c.type === "image"),
        cwd,
      );
      if (a.skill) input.push(await skillInput(native, cwd, a.skill));
    }
    if (a.op === "enqueue") {
      if (
        !run?.turnId ||
        trackTurn(run).issue?.retry === false ||
        run.compacting ||
        run.reviewing ||
        run.initializing ||
        run.turnId !== a.turnId ||
        runs.get(run.threadId) !== run ||
        !a.text
      )
        throw new Problem("turn.queueMismatch");
      if ((run.queued ?? 0) >= 50) throw new Problem("thread.queueFull");
      run.queued = (run.queued ?? 0) + 1;
      try {
        await call("thread/queue/add", {
          threadId: run.threadId,
          clientUserMessageId: a.key,
          input,
        });
      } catch (error) {
        if (error instanceof NativeRejection) run.queued--;
        throw error;
      }
      return { threadId: run.threadId };
    }
    if (a.op === "interrupt" || a.op === "steer") {
      if (run?.initializing && a.op === "steer")
        throw new Problem("turn.guideSteer");
      if (run?.reviewing && a.op === "steer")
        throw new Problem("turn.reviewBusy");
      if (run?.compacting && a.op === "steer")
        throw new Problem("turn.compactBusy");
      if (
        !run ||
        run.turnId !== a.turnId ||
        runs.get(run.threadId) !== run ||
        (a.op === "steer" && trackTurn(run).issue?.retry === false)
      )
        throw new Problem("turn.changed");
      if (a.op === "interrupt")
        await call("turn/interrupt", {
          threadId: run.threadId,
          turnId: a.turnId,
        });
      else if (a.text)
        await call("turn/steer", {
          threadId: run.threadId,
          clientUserMessageId: a.key,
          expectedTurnId: a.turnId,
          input,
        });
      else throw new Problem("turn.empty");
      return {};
    }
    if (run || (t?.archived && a.op !== "unarchive"))
      throw new Problem("thread.inactive");
    if ((a.op === "rename" || a.op === "fork") && a.cwd && t?.cwd !== a.cwd)
      throw new Problem("thread.projectMismatch");
    if (t && !t.archived) {
      const { data } = await call("thread/turns/list", {
        threadId: t.id,
        itemsView: "full",
        sortDirection: "desc",
        limit: 1,
      });
      if (data[0]?.status === "inProgress") throw new Problem("thread.active");
    }
    if (a.op === "handoff") {
      if (!t || t.archived || a.cwd !== t.cwd)
        throw new Problem("thread.selectProject");
      const idle = () => {
        if (
          generation !== native.state().generation ||
          draining ||
          busy.size !== 1 ||
          runs.size ||
          requests.size ||
          unsent.size ||
          releasing.size
        )
          throw new Problem("thread.handoffBusy");
      };
      idle();
      await authorized(t.cwd);
      const loaded = await call("thread/loaded/list", { limit: 100 }, 5000);
      if (
        !Array.isArray(loaded?.data) ||
        loaded.nextCursor !== null ||
        loaded.data.length > 100 ||
        !loaded.data.every((v: unknown) => id.safeParse(v).success)
      )
        throw new Problem("runtime.threadState");
      if (!loaded.data.includes(t.id)) return { released: false };
      for (const threadId of loaded.data) {
        const { thread } = await call("thread/read", { threadId }, 5000);
        if (thread?.id !== threadId || thread.status?.type !== "idle")
          throw new Problem("thread.busy");
      }
      await authorized(t.cwd);
      idle();
      await native.retire();
      return { released: true };
    }
    let remaining = 0;
    if (
      t &&
      native.state().nativeQueue &&
      (continuing ||
        compacting ||
        activatingGoal ||
        a.op === "send" ||
        a.op === "archive")
    ) {
      await authorized(t.cwd);
      const { entries, more } = await queue(t.id);
      if (continuing) {
        if (!entries.length || entries[0].id !== a.queuedSubmissionId || more)
          throw new Problem("thread.queueHead");
        remaining = entries.length - 1;
      } else if (entries.length) throw new Problem("thread.queued");
    }
    if (
      !reviewing &&
      !continuing &&
      !compacting &&
      a.op !== "send" &&
      !activatingGoal &&
      !implementingPlan &&
      !initializing &&
      a.op !== "fork"
    ) {
      if (!t) throw new Problem("thread.required");
      if (a.op === "rename") {
        if (!a.text) throw new Problem("thread.titleRequired");
        if (a.text.length > 256) throw new Problem("thread.titleLength");
        await call("thread/name/set", { threadId: t.id, name: a.text });
      } else await call("thread/" + a.op, { threadId: t.id });
      if (isPinned(t.id) || favorites.has(t.id)) pinsChanged();
      emit("refresh", t.id);
      return {};
    }
    if (
      continuing || compacting || a.op === "fork"
        ? !t
        : !reviewing &&
          !activatingGoal &&
          !implementingPlan &&
          !initializing &&
          !a.text
    )
      throw new Problem("thread.inputRequired");
    assertTaskCapacity();
    const cwd = await authorized(t?.cwd ?? a.cwd ?? "");
    if (initializing) {
      await newGuideTarget(cwd);
      await checkModel(native, a.model, a.effort, false, cwd);
    }
    let approvedMarkdown: string | undefined;
    let planTitle = "";
    if (a.approvedPlan) {
      const source = a.approvedPlan.threadId;
      if (
        runs.has(source) ||
        [...runs.values()].some((run) => run.approvedPlanSource === source)
      )
        throw new Problem("thread.planBusy");
      const confirmed = await lookupPlan(native, visible, source, cwd);
      if (confirmed.expected !== a.approvedPlan.expected)
        throw new Problem("turn.planChanged");
      approvedMarkdown = confirmed.markdown;
      planTitle = cleanTitle(a.approvedPlan.title ?? "") || confirmed.suggestedTitle;
    }
    const target = reviewing
      ? await reviewTarget(cwd, a.reviewTarget, a.text)
      : undefined;
    const fork = a.op === "fork";
    if (generation !== native.state().generation || draining)
      throw new Problem("runtime.switching");
    let threadId: string,
      sandbox: string,
      policy: string,
      serviceTier: "priority" | "default" | undefined,
      statusDetails: TurnDetails | undefined,
      profile: string | undefined,
      reviewer: string | undefined,
      defaultModel: string,
      defaultEffort: string | undefined;
    if (pending) {
      threadId = pending.threadId;
      sandbox = pending.sandbox;
      policy = pending.policy;
      serviceTier = pending.serviceTier;
      statusDetails = pending.statusDetails;
      if (a.serviceTier !== pending.requestedTier)
        throw new Problem("turn.tierChanged");
      profile = pending.profile;
      reviewer = pending.reviewer;
      if (JSON.stringify(a.permission) !== JSON.stringify(pending.selection))
        throw new Problem("turn.permissionChanged");
      defaultModel = pending.defaultModel;
      defaultEffort = pending.defaultEffort;
      if (a.readOnly && sandbox !== "readOnly")
        throw new Problem("turn.retrySandbox");
      const { thread } = await call("thread/read", { threadId });
      if (
        thread &&
        (!localRuntime(thread, threadId, cwd) ||
          classifyOrigin(thread) !== "web" ||
          thread.forkedFromId ||
          thread.preview)
      )
        throw new Problem("thread.changed");
      // A newly allocated rollout can have a path before its first write.
      // Only an absent file may use the session-bound unsent handle directly.
      const persisted =
        thread?.path &&
        (await lstat(thread.path).catch((error) => {
          if (error.code === "ENOENT") return null;
          throw new Problem("thread.pathUnavailable");
        }));
      if (persisted) {
        const row = await visible(threadId);
        if (row.archived || row.cwd !== cwd)
          throw new Problem("thread.unavailable");
      }
    } else {
      if (activatingGoal || implementingPlan)
        await checkModel(native, a.model, a.effort, false, cwd);
      const requestedTier =
        a.serviceTier === "inherit"
          ? await inheritedTier(native, a.model, cwd)
          : a.serviceTier;
      if (requestedTier === "priority" && !continuing)
        await checkFastTier(native, a.model, cwd);
      const selected = a.permission
        ? await nativePermission(call, cwd, a.permission, await permissionPolicy(native))
        : undefined;
      let reviewerChoice = selected?.approvalsReviewer ?? "user";
      if (
        !selected &&
        !bind &&
        !reviewing &&
        !compacting &&
        !fork &&
        acceptsSettings &&
        native.state().permissionProfiles &&
        native.state().configRead
      ) {
        const { config } = await call("config/read", {
          cwd,
          includeLayers: false,
        });
        if (config?.approvals_reviewer != null) {
          const parsed = configuredReviewer.safeParse(
            config.approvals_reviewer,
          );
          if (!parsed.success) throw new Problem("runtime.defaultPermission");
          reviewerChoice = parsed.data;
        }
      }
      if (generation !== native.state().generation || draining)
        throw new Problem("runtime.switching");
      let state = await call(
        fork ? "thread/fork" : t ? "thread/resume" : "thread/start",
        {
          ...(selected ?? { approvalsReviewer: reviewerChoice }),
          ...((activatingGoal || a.serviceTier) && a.model
            ? { model: a.model }
            : {}),
          ...(requestedTier ? { serviceTier: requestedTier } : {}),
          ...(activatingGoal && a.effort
            ? { config: { model_reasoning_effort: a.effort } }
            : {}),
          ...(a.readOnly || reviewing || subagent || initializing
            ? { sandbox: "read-only" }
            : {}),
          ...(subagent || initializing ? { approvalPolicy: "never" } : {}),
          ...(t ? { threadId: t.id } : {}),
          ...(fork && a.lastTurnId ? { lastTurnId: a.lastTurnId } : {}),
          ...(t && !fork ? { excludeTurns: true } : {}),
          ...(t?.imported && !fork ? { runtimeWorkspaceRoots: [cwd] } : {}),
          ...(fork || !t ? NATIVE_CREATION : {}),
          cwd,
        },
      );
      const thread = state?.thread;
      if (typeof thread?.id !== "string" || !thread.id)
        throw protocolProblem((fork ? "thread/fork" : t ? "thread/resume" : "thread/start") + ".thread.id");
      threadId = thread.id;
      const resumedImport =
        !fork && t?.imported && threadId === t.id && importedRoot(thread);
      if (
        (subagent
          ? spawnedChild(thread, threadId, cwd)?.parentThreadId !==
            subagent.child.parentThreadId
          : !localRuntime(thread, threadId, cwd) ||
            (!classifyOrigin(thread) && !resumedImport)) ||
        (!fork && t && threadId !== t.id)
      )
        throw new Problem("runtime.environment");
      if (subagent) {
        const matches = (reply: any) =>
          reply.sandbox?.type === "readOnly" &&
          reply.sandbox?.networkAccess === false &&
          reply.approvalPolicy === "never" &&
          reply.approvalsReviewer === "user";
        try {
          if (thread.status?.type === "active")
            throw new Problem("thread.agentBusy");
          if (!matches(state)) {
            // Resuming an already loaded subagent preserves its existing
            // settings. Set them explicitly and verify before starting a turn.
            await call("thread/settings/update", {
              threadId,
              sandboxPolicy: { type: "readOnly", networkAccess: false },
              approvalPolicy: "never",
              approvalsReviewer: "user",
            });
            state = await call("thread/resume", {
              threadId,
              cwd,
              excludeTurns: true,
            });
          }
          if (
            !matches(state) ||
            spawnedChild(state.thread, threadId, cwd)?.parentThreadId !==
              subagent.child.parentThreadId ||
            state.thread.status?.type !== "idle"
          )
            throw new Problem("runtime.agentPolicy");
        } catch (error) {
          void release(threadId);
          throw error;
        }
      }
      if (fork) {
        await release(threadId);
        await visible(threadId);
        emit("refresh", threadId);
        return { threadId };
      }
      if (state.approvalsReviewer !== reviewerChoice) {
        void release(threadId);
        throw new Problem("runtime.reviewerMismatch");
      }
      serviceTier = tierName(state.serviceTier);
      statusDetails = turnDetails(state);
      if (requestedTier && serviceTier !== requestedTier) {
        void release(threadId);
        throw new Problem("runtime.tierMismatch");
      }
      if (requestedTier === "priority" && continuing) {
        try {
          await checkFastTier(native, state.model, cwd);
        } catch (e) {
          void release(threadId);
          throw e;
        }
      }
      profile =
        typeof state.activePermissionProfile?.id === "string"
          ? state.activePermissionProfile.id
          : undefined;
      reviewer = state.approvalsReviewer;
      if (
        selected &&
        ((selected.permissions && profile !== selected.permissions) ||
          (selected.sandbox &&
            state.sandbox?.type !==
              (selected.sandbox === "read-only"
                ? "readOnly"
                : "workspaceWrite")) ||
          (selected.approvalPolicy &&
            !isDeepStrictEqual(state.approvalPolicy, selected.approvalPolicy)))
      ) {
        void release(threadId);
        throw new Problem("runtime.policyMismatch");
      }
      if (
        !["readOnly", "workspaceWrite"].includes(state.sandbox?.type) &&
        !(
          selected &&
          a.permission?.kind !== "inherit" &&
          state.sandbox?.type === "dangerFullAccess"
        )
      ) {
        void release(threadId);
        throw new Problem("config.sandboxUnsupported");
      }

      if (
        (a.readOnly || reviewing || subagent) &&
        state.sandbox.type !== "readOnly"
      ) {
        void release(threadId);
        throw new Problem("runtime.readOnlyMismatch");
      }
      if (
        initializing &&
        (state.sandbox?.type !== "readOnly" ||
          state.sandbox?.networkAccess !== false ||
          state.approvalPolicy !== "never")
      ) {
        void release(threadId);
        throw new Problem("runtime.guideIsolation");
      }
      if (
        activatingGoal &&
        ((a.model && state.model !== a.model) ||
          (a.effort && state.reasoningEffort !== a.effort))
      ) {
        void release(threadId);
        throw new Problem("runtime.goalModelMismatch");
      }
      defaultModel = state.model;
      defaultEffort = state.reasoningEffort;
      sandbox = state.sandbox.type;
      const name = approvalName(state.approvalPolicy);
      if (!name) {
        void release(threadId);
        throw new Problem("runtime.approvalUnknown");
      }
      policy = name;
    }
    const checkPreparedThread = () => {
      try {
        if (generation !== native.state().generation || draining)
          throw new Problem("runtime.switching");
        assertTaskCapacity();
      } catch (error) {
        if (!pending && generation === native.state().generation)
          void release(threadId);
        throw error;
      }
    };
    checkPreparedThread();
    const model =
      compacting || continuing ? defaultModel : (a.model ?? defaultModel);
    const effort =
      a.effort ?? (model === defaultModel ? defaultEffort : undefined);
    if (planMode && !model) {
      if (!pending) void release(threadId);
      throw new Problem("runtime.collaborationModel");
    }
    const mode =
      planMode && !compacting && !continuing
        ? (a.mode ?? "default")
        : undefined;
    if (a.retry) unsent.delete(a.retry);
    const resetContext =
      a.op === "send" &&
      !style &&
      native.state().chatContext &&
      needsContextReset(threadId);
    const presentation: Presentation = {
      expressionMode: expression ?? (resetContext ? "work" : undefined),
      chat: style,
    };
    const next = {
      ...presentation,
      threadId,
      cwd,
      turnId: "",
      startedAtMs: Date.now(),
      items: [],
      compacting,
      reviewing,
      initializing,
      goalActive: activatingGoal,
      subagentRoot: a.subagentRoot,
      approvedPlanSource: a.approvedPlan?.threadId,
      queued: remaining,
      mode,
      effort,
      model,
      title: initializing
        ? "生成项目指令"
        : implementingPlan
          ? "实施已批准的计划"
          : reviewing
            ? "代码审查"
            : t?.name || t?.preview || a.text?.split("\n")[0].slice(0, 100),
      sandbox,
      policy,
      serviceTier,
      profile,
      reviewer,
    };
    // Only the accepted action runs these writes; receipt reads reuse its promise.
    async function accepted() {
      if (!a.approvedPlan) return { threadId };
      const [name, link] = await Promise.allSettled([
        call("thread/name/set", { threadId, name: planTitle }),
        linkPlan(threadId, a.approvedPlan.threadId),
      ]);
      emit("refresh", threadId);
      // The turn is running. A metadata failure is not a failed submission.
      const warnings = [];
      if (name.status === "rejected")
        warnings.push(createIssue("thread.planNameFailed"));
      if (link.status === "rejected")
        warnings.push(createIssue("thread.planLinkFailed"));
      return {
        threadId,
        warning:
          warnings.length > 1
            ? createIssue("thread.planMetadataFailed")
            : warnings[0],
        warnings: warnings.map(legacyMessage),
      };
    }
    function conflictingReceipt(cause: Problem) {
      // An early start and a different RPC receipt cannot both identify this
      // write. Detach only this provisional subscription. Do not turn either
      // id into a control target, a failed history entry or a second send.
      if (runs.get(threadId) === next) {
        discardSnapshots(next);
        runs.delete(threadId);
        details.delete(threadId);
        dismissRequests(next);
        void release(threadId);
        emit("unconfirmed", { threadId, turnId: next.turnId });
      }
      return {
        threadId,
        unconfirmed: true,
        ...actionFailure(new Problem("operation.submissionUnknown", { cause })),
      };
    }
    if (bind) {
      try {
        await bind(threadId);
        await authorized(cwd);
        if (draining || generation !== native.state().generation)
          throw new Problem("runtime.environmentChanged");
        assertTaskCapacity();
      } catch (e) {
        void release(threadId);
        throw e;
      }
    }
    if (
      !activatingGoal &&
      t &&
      !subagent &&
      !compacting &&
      !reviewing &&
      native.state().goals
    ) {
      try {
        next.goalActive = (await readGoal(call, threadId))?.status === "active";
      } catch (e) {
        void release(threadId);
        throw e;
      }
    }
    checkPreparedThread();
    if (statusDetails) details.set(threadId, statusDetails);
    runs.set(threadId, next);
    try {
      if (activatingGoal) {
        const result = await call("thread/goal/set", {
          threadId,
          origin: "user",
          status: "active",
          ...(goal.kind === "start" ? { objective: goal.objective } : {}),
        });
        parseGoal(result?.goal, threadId);
        if (runs.get(threadId) === next) {
          publish(next);
          if (!next.turnId) finishGoalWhenIdle(next, "interrupted");
        }
        emit("goal", { threadId });
        emit("refresh", threadId);
        return { threadId };
      }
      if (reviewing) {
        const result = await call("review/start", {
          threadId,
          delivery: "inline",
          target,
        });
        if (
          result?.reviewThreadId !== threadId ||
          !bindTurn(next, result.turn?.id)
        )
          return conflictingReceipt(new Problem("runtime.reviewReceipt"));
        if (runs.get(threadId) === next) publish(next);
        return { threadId };
      }
      if (compacting) {
        // This RPC returns {}, not a turn. The native started event binds its ID.
        await call("thread/compact/start", { threadId });
        if (runs.get(threadId) === next) publish(next);
        return { threadId };
      }
      if (approvedMarkdown !== undefined && a.approvedPlan) {
        const confirmed = await lookupPlan(
          native,
          visible,
          a.approvedPlan.threadId,
          cwd,
        );
        if (confirmed.expected !== a.approvedPlan.expected)
          throw new Problem("turn.planChanged");
        const prompt = await preparePlan(native, threadId, approvedMarkdown);
        if (draining || generation !== native.state().generation)
          throw new Problem("runtime.switching");
        await authorized(cwd);
        input[0] = { type: "text", text: prompt, text_elements: [] };
      }
      if (initializing) await newGuideTarget(cwd);
      const result = continuing
        ? await call("thread/queue/start", {
            threadId,
            queuedSubmissionId: a.queuedSubmissionId,
          })
        : await call("turn/start", {
            clientUserMessageId: a.key,
            threadId,
            input,
            ...(style
              ? { additionalContext: chatContext(style, a.key, mode === "plan") }
              : resetContext
                ? { additionalContext: {} }
                : {}),
            ...(subagent || initializing
              ? {
                  sandboxPolicy: { type: "readOnly", networkAccess: false },
                  approvalPolicy: "never",
                  approvalsReviewer: "user",
                }
              : {}),
            ...(a.serviceTier ? { serviceTier } : {}),
            ...(mode
              ? {
                  collaborationMode: {
                    mode,
                    settings: {
                      model,
                      reasoning_effort: effort ?? null,
                      developer_instructions: null,
                    },
                  },
                }
              : { model: a.model, effort: a.effort }),
          });
      if (!bindTurn(next, result?.turn?.id))
        return conflictingReceipt(
          protocolProblem(
            (continuing ? "thread/queue/start" : "turn/start") + ".turn.id",
          ),
        );
      await record(next);
      if (runs.get(threadId) === next) publish(next);
      return accepted();
    } catch (e) {
      if (next.turnId) return accepted();
      if (runs.get(threadId) === next) {
        runs.delete(threadId);
        details.delete(threadId);
      }
      if (
        e instanceof NativeRejection &&
        generation === native.state().generation
      ) {
        if (
          t ||
          bind ||
          reviewing ||
          activatingGoal ||
          implementingPlan ||
          initializing
        ) {
          void release(threadId);
          return { threadId, rejected: true, ...actionFailure(e) };
        } else {
          const retry = secret();
          unsent.set(retry, {
            ...presentation,
            owner,
            cwd,
            threadId,
            sandbox,
            policy,
            profile,
            reviewer,
            selection: a.permission,
            serviceTier,
            requestedTier: a.serviceTier,
            statusDetails,
            defaultModel,
            defaultEffort,
            expires: Date.now() + 600000,
          });
          return { threadId, retry, ...actionFailure(e) };
        }
      }
      if (
        (implementingPlan || initializing) &&
        generation === native.state().generation
      )
        void release(threadId);
      return {
        threadId,
        unconfirmed:
          (implementingPlan || initializing) && e instanceof NativeTimeout
            ? true
            : undefined,
        ...actionFailure(
          e instanceof Problem
            ? e
            : new Problem("operation.submissionUnknown", { cause: e }),
        ),
      };
    }
  }
  const records = new Map<
    string,
    { owner: object; digest: string; result: Promise<unknown> }
  >();
  app.post("/api/v1/receipt", async (r) => {
    const record = records.get(z.strictObject({ key: id }).parse(r.body).key);
    if (!record || record.owner !== session(r))
      throw new Problem("operation.receiptUnknown");
    return record.result;
  });
  app.post("/api/v1/action", { bodyLimit: 36 * 1024 * 1024 }, async (r) => {
    if (draining || !native.state().online) throw new Problem("runtime.paused");
    const a = schema.parse(r.body),
      digest = hash(JSON.stringify(a)),
      old = records.get(a.key);
    if (old) {
      if (old.owner !== session(r) || old.digest !== digest)
        throw new Problem("operation.keyConflict");
      return old.result;
    }
    if (accountChanging) throw new Problem(accountChanging);
    const k = a.threadId || a.approvedPlan?.threadId || a.key;
    if (busy.has(k)) throw new Problem("operation.busy");
    busy.add(k);
    const owner = session(r);
    const result = execute(a, owner)
      .catch((error) => {
        // A dropped RPC during creation or steering isn't a refusal. Store
        // the same outcome for subsequent read-only receipt checks.
        if (
          error instanceof NativeTimeout &&
          (a.op === "send" ||
            a.op === "steer" ||
            a.op === "enqueue" ||
            a.op === "init")
        )
          return {
            threadId: a.threadId,
            ...actionFailure(error),
            unconfirmed: a.op === "init" || undefined,
          };
        throw error;
      })
      .finally(() => busy.delete(k));
    if (records.size >= 2000) records.delete(records.keys().next().value!);
    records.set(a.key, { owner, digest, result });
    return result;
  });

  function canReload() {
    return (
      !draining &&
      !accountChanging &&
      !busy.size &&
      !runs.size &&
      !side.count() &&
      !requests.size &&
      !unsent.size &&
      !releasing.size
    );
  }
  return {
    lockIdleAccount(
      busy: IssueCode = "operation.logoutBlocked",
      running: IssueCode = "operation.logoutRunning",
    ) {
      if (!native.state().online || !canReload()) throw new Problem(busy);
      accountChanging = running;
      return () => {
        accountChanging = undefined;
      };
    },
    async scheduled(
      key: string,
      cwd: string,
      text: string,
      bind: (threadId: string) => Promise<void>,
    ) {
      if (
        draining ||
        accountChanging ||
        !native.state().online ||
        busy.has(key)
      )
        throw new Problem("operation.unavailable");
      const a = schema.parse({ op: "send", key, cwd, text, readOnly: true });
      busy.add(key);
      try {
        const result = await execute(a, {}, bind);
        if ("issue" in result && result.issue)
          throw new Problem(result.issue.code);
        if ("failure" in result)
          throw new Problem("operation.scheduleUnconfirmed");
      } finally {
        busy.delete(key);
      }
    },
    onFinished(listener: (item: Finished) => void) {
      completions.add(listener);
      return () => completions.delete(listener);
    },
    scheduleChanged(unread: number) {
      automationUnread = unread;
      emit("automations", { unread });
    },
    turnResult,
    turnError(threadId: string, turnId: string) {
      return turnErrors.get(threadId + ":" + turnId);
    },
    canReload,
    using(path: string) {
      return (
        !!busy.size ||
        side.using(path) ||
        [...runs.values(), ...unsent.values()].some((t) => t.cwd === path)
      );
    },
    usage(threadId: string, turnId: string) {
      const record = usage.get(threadId);
      return record?.turnId === turnId ? record?.usage : undefined;
    },
    taskObservation(threadId: string) {
      const run = runs.get(threadId);
      const seen = run
        ? observedTurn(run, "inProgress")
        : observed.get(threadId);
      return { model: seen?.model, effort: seen?.effort };
    },
    removePins,
    projectsChanged(removed?: string) {
      if (removed) side.remove(removed);
      emit("projects", null);
    },
    async drain(interactive: boolean) {
      draining = true;
      side.drain();
      for (const current of recaps.values())
        current.abort(new Problem("runtime.recapReset"));
      console.log(
        "停止接收任务，运行中：" + runs.size + "，待处理：" + requests.size,
      );
      const until = Date.now() + 26000;
      while (
        (runs.size || busy.size || accountChanging || side.count()) &&
        (interactive || Date.now() < until)
      )
        await delay(200);
      if (runs.size) {
        console.log("请求中断未完成任务，请在重启后核对原生状态");
        await Promise.race([
          delay(3000),
          Promise.allSettled(
            [...runs.values()].map((r) =>
              call("turn/interrupt", {
                threadId: r.threadId,
                turnId: r.turnId,
              }),
            ),
          ),
        ]);
      }
    },
  };
}
