import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { access } from "./access.mts";
import { NativeTimeout, Problem, type connectNative } from "./native.mts";
import { attachments, decodeFiles } from "./inputs.mts";
import { checkModel } from "./models.mts";
import { authorized } from "./projects.mts";
import { isolatedQuestionConfig } from "./recap.mts";
import { hash } from "./runtime.mts";
import {
  localRuntime,
  type Summary,
} from "../../packages/protocol/src/local-threads.mts";

const source = {
  parentId: z.string().uuid(),
  cwd: z.string().min(1).max(4096),
};
const request = z.discriminatedUnion("op", [
  z.strictObject({ ...source, op: z.enum(["read", "stop", "discard"]) }),
  z.strictObject({
    ...source,
    op: z.literal("send"),
    key: z.string().uuid(),
    text: z.string().trim().min(1).max(120000),
    files: attachments.optional(),
    model: z.string().min(1).max(128).optional(),
    effort: z.string().min(1).max(64).optional(),
  }),
]);

const boundary = [
  "This is a temporary side conversation, distinct from the main thread.",
  "Earlier turns, approvals, plans and tool calls are inherited context only. Do not continue the main task.",
  "Answer only the side questions introduced after this boundary; do not call tools, start agents or change the workspace.",
].join(" ");
const lifetime = 30 * 60 * 1000;
const answerLimit = 64000;
const capacity = 12;
type Browser = ReturnType<ReturnType<typeof access>>;
type Native = Awaited<ReturnType<typeof connectNative>>;
type Turn = {
  key: string;
  digest: string;
  text: string;
  attachments: string[];
  answer: string;
  status: "starting" | "running" | "completed" | "interrupted" | "failed";
  nativeId?: string;
  uncertain?: boolean;
};
type Side = {
  owner: Browser;
  page: string;
  parentId: string;
  cwd: string;
  generation: ReturnType<Native["state"]>["generation"];
  threadId?: string;
  turns: Turn[];
  active?: Turn;
  touched: number;
  detached?: boolean;
  closing?: Promise<void>;
  revoke: () => void;
};

export function sideQuestions(
  app: FastifyInstance,
  native: Native,
  session: ReturnType<typeof access>,
  visible: (id: string) => Promise<Summary>,
  mayStart: (parentId: string) => void,
) {
  const { call, events } = native;
  const sides = new Set<Side>();
  const byThread = new Map<string, Side>();
  const here = (s: Side) => s.generation === native.state().generation;
  const snapshot = (s?: Side) => ({
    turns: (s?.turns ?? []).map(
      ({ key, text, attachments, answer, status }) => ({
        key,
        text,
        attachments,
        answer,
        status,
      }),
    ),
    busy: !!s?.active,
    canStop: !!s?.active?.nativeId,
  });
  function forget(s: Side) {
    s.detached = true;
    sides.delete(s);
    s.owner.close.delete(s.revoke);
    if (s.threadId) byThread.delete(s.threadId);
  }
  async function interrupt(s: Side) {
    const turn = s.active;
    if (!turn?.nativeId || !s.threadId || !here(s))
      throw new Problem("旁问正在启动，请稍后再停止");
    try {
      await call(
        "turn/interrupt",
        { threadId: s.threadId, turnId: turn.nativeId },
        5000,
      );
    } catch (error) {
      if (s.active === turn && here(s)) throw error;
    }
  }
  function close(s: Side): Promise<void> {
    if (s.closing) return s.closing;
    const task = (async () => {
      if (s.active) await interrupt(s);
      if (s.threadId && here(s))
        await call("thread/unsubscribe", { threadId: s.threadId }, 5000);
      forget(s);
    })();
    s.closing = task;
    void task
      .finally(() => {
        if (s.closing === task) s.closing = undefined;
      })
      .catch(() => {});
    return task;
  }
  function abandon(s: Side) {
    s.detached = true;
    if (!s.active || s.active.nativeId) void close(s).catch(() => {});
  }
  async function reconcile(s: Side) {
    const turn = s.active;
    if (!s.threadId || !turn?.uncertain || turn.nativeId) return;
    const { thread } = await call(
      "thread/read",
      { threadId: s.threadId },
      5000,
    );
    if (
      here(s) &&
      s.active === turn &&
      !turn.nativeId &&
      localRuntime(thread, s.threadId, s.cwd, true) &&
      thread.status?.type === "idle"
    ) {
      turn.status = "failed";
      s.active = undefined;
      if (s.detached) abandon(s);
    }
  }
  function cleanup(tick = false) {
    for (const s of sides) {
      if (!here(s)) forget(s);
      else if (s.detached || (!s.active && Date.now() - s.touched > lifetime)) {
        abandon(s);
        if (tick && s.detached) void reconcile(s).catch(() => {});
      }
    }
  }
  const timer = setInterval(() => cleanup(true), 30000).unref();
  app.addHook("onClose", async () => clearInterval(timer));
  events.on("lost", () => {
    for (const s of sides) forget(s);
  });
  events.on("notice", ({ method, params }) => {
    const s = byThread.get(params?.threadId);
    const turn = s?.active;
    if (!s || !turn || !here(s)) return;
    if (method === "turn/started" && typeof params.turn?.id === "string") {
      turn.nativeId = params.turn.id;
      turn.status = "running";
      if (s.detached) abandon(s);
      return;
    }
    if (
      !(params.turnId || params.turn?.id) ||
      (params.turnId ?? params.turn?.id) !== turn.nativeId
    )
      return;
    if (
      method === "item/agentMessage/delta" &&
      typeof params.delta === "string"
    )
      turn.answer = (turn.answer + params.delta).slice(0, answerLimit);
    if (
      method === "item/completed" &&
      params.item?.type === "agentMessage" &&
      typeof params.item.text === "string"
    )
      turn.answer = params.item.text.slice(0, answerLimit);
    if (method === "turn/completed") {
      turn.status =
        params.turn.status === "completed"
          ? "completed"
          : params.turn.status === "interrupted"
            ? "interrupted"
            : "failed";
      s.active = undefined;
      s.touched = Date.now();
      if (s.detached) abandon(s);
    }
  });

  app.post("/api/v1/side", { bodyLimit: 36 * 1024 * 1024 }, async (r, res) => {
    res.header("Cache-Control", "no-store");
    const q = request.parse(r.body);
    const owner = session(r);
    const page = hash(String(r.headers["x-page"]));
    const parent = await visible(q.parentId);
    if (parent.cwd !== q.cwd || parent.archived)
      throw new Problem("旁问原对话不可用");
    await authorized(parent.cwd);
    if (session(r) !== owner) throw new Problem("配对已失效");
    if (!native.state().temporarySide)
      throw new Problem("当前 CLI 不支持临时旁问");
    cleanup();
    let s = [...sides].find(
      (s) =>
        !s.detached &&
        s.owner === owner &&
        s.page === page &&
        s.parentId === q.parentId,
    );
    if (s) s.touched = Date.now();
    if (q.op === "read") {
      if (s) await reconcile(s);
      return snapshot(s);
    }
    if (q.op === "stop") {
      if (s?.active) await interrupt(s);
      return snapshot(s);
    }
    if (q.op === "discard") {
      if (s?.active) throw new Problem("请先停止正在运行的旁问");
      if (s) await close(s);
      return snapshot();
    }
    if (q.op !== "send") throw new Problem("参数无效");
    const digest = hash(JSON.stringify(q));
    const previous = s?.turns.find((t) => t.key === q.key);
    if (previous) {
      if (previous.digest !== digest) throw new Problem("请求键冲突");
      return snapshot(s);
    }
    if (s?.active || s?.closing) throw new Problem("旁问仍在处理，请稍后");
    if (s && s.turns.length >= 30)
      throw new Problem("此旁问已达轮次上限，请结束后重新开始");
    mayStart(q.parentId);
    const textInput = {
      type: "text" as const,
      text: q.text,
      text_elements: [],
    };
    const input = [textInput, ...decodeFiles(q.files ?? [])];
    if (!s) {
      if (sides.size >= capacity)
        throw new Problem("临时旁问过多，请先结束不用的旁问");
      const created: Side = {
        owner,
        page,
        parentId: q.parentId,
        cwd: parent.cwd,
        turns: [],
        generation: native.state().generation,
        touched: Date.now(),
        revoke: () => abandon(created),
      };
      s = created;
      sides.add(s);
      owner.close.add(s.revoke);
    }
    const current = s;
    const turn: Turn = {
      key: q.key,
      digest,
      text: q.text,
      answer: "",
      attachments: q.files?.map((f) => f.name) ?? [],
      status: "starting",
    };
    current.active = turn;
    current.turns.push(turn);
    let startingTurn = false;
    let ready = !!current.threadId;
    const verify = () => {
      if (!here(current) || current.detached || session(r) !== owner)
        throw new Problem("临时旁问已断开，请重新打开");
    };
    try {
      if (!current.threadId) {
        await checkModel(
          native,
          q.model,
          q.effort,
          input.some((item) => item.type === "image"),
          parent.cwd,
        );
        const { config } = await call("config/read", {
          cwd: parent.cwd,
          includeLayers: false,
        });
        await authorized(current.cwd);
        verify();
        const fork = await call("thread/fork", {
          threadId: parent.id,
          cwd: parent.cwd,
          ephemeral: true,
          excludeTurns: true,
          sandbox: "read-only",
          approvalPolicy: "never",
          approvalsReviewer: "user",
          ...(q.model ? { model: q.model } : {}),
          config: {
            ...isolatedQuestionConfig(config),
            "features.goals": false,
            ...(q.effort ? { model_reasoning_effort: q.effort } : {}),
          },
        });
        const child = fork.thread;
        if (
          !here(current) ||
          !localRuntime(child, child?.id, parent.cwd, true) ||
          child.id === parent.id ||
          child.path !== null ||
          child.forkedFromId !== parent.id
        )
          throw new Problem("CLI 未确认旁问的原生分支");
        current.threadId = child.id;
        byThread.set(child.id, current);
        if (
          fork.sandbox?.type !== "readOnly" ||
          fork.sandbox.networkAccess !== false ||
          fork.approvalPolicy !== "never" ||
          fork.approvalsReviewer !== "user" ||
          (q.model && fork.model !== q.model) ||
          (q.effort && fork.reasoningEffort !== q.effort)
        )
          throw new Problem("CLI 未确认旁问的只读环境或模型");
        verify();
        await call("thread/inject_items", {
          threadId: current.threadId,
          items: [
            {
              type: "message",
              role: "developer",
              content: [{ type: "input_text", text: boundary }],
            },
          ],
        });
        ready = true;
      }
      await authorized(current.cwd);
      verify();
      startingTurn = true;
      const started = (
        await call("turn/start", { threadId: current.threadId, input })
      ).turn;
      if (current.active === turn) {
        if (typeof started?.id === "string") {
          turn.nativeId ??= started.id;
          if (turn.nativeId !== started.id)
            throw new Problem("原生旁问轮次已变化");
          turn.status = "running";
        } else if (!turn.nativeId) turn.uncertain = true;
      }
      if (current.detached) abandon(current);
      return snapshot(current);
    } catch (error) {
      if (
        startingTurn &&
        error instanceof NativeTimeout &&
        here(current) &&
        current.active === turn
      ) {
        turn.uncertain = true;
        // Do not create a second turn on lost acknowledgement. Events can still confirm it.
        return snapshot(current);
      }
      if (current.active === turn) {
        current.active = undefined;
        current.turns = current.turns.filter((t) => t !== turn);
      }
      if (!ready || current.detached) await close(current).catch(() => {});
      throw error;
    }
  });

  return {
    count: () => [...sides].filter((s) => s.active || s.closing).length,
    using: (cwd: string) =>
      [...sides].some((s) => s.cwd === cwd && (s.active || s.closing)),
    remove(cwd: string) {
      for (const s of sides) if (s.cwd === cwd) abandon(s);
    },
    drain() {
      for (const s of sides) abandon(s);
    },
  };
}
