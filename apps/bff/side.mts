import { trackTurn } from "./turn-issues.mts";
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
  attachedIdentity,
  listSaved,
  savedFork,
  savedHistory,
  savedSideItems,
  savedThread,
  verifySavedDeletion,
} from "./saved-side.mts";
import {
  localRuntime,
  type Summary,
} from "../../packages/protocol/src/local-threads.mts";

const source = {
  parentId: z.string().uuid(),
  cwd: z.string().min(1).max(4096),
};
const cursor = z.string().max(2048).optional();
const model = z.string().min(1).max(128).optional();
const effort = z.string().min(1).max(64).optional();
const savedId = z.string().uuid();
const request = z.discriminatedUnion("op", [
  z.strictObject({
    ...source,
    op: z.literal("read"),
    savedId: savedId.optional(),
    cursor,
  }),
  z.strictObject({
    ...source,
    op: z.enum(["stop", "discard"]),
    savedId: savedId.optional(),
  }),
  z.strictObject({ ...source, op: z.literal("listSaved"), cursor }),
  z.strictObject({
    ...source,
    op: z.literal("createSaved"),
    key: z.string().uuid(),
    model,
    effort,
  }),
  z.strictObject({
    ...source,
    op: z.literal("send"),
    key: z.string().uuid(),
    text: z.string().trim().min(1).max(120000),
    files: attachments.optional(),
    model,
    effort,
    savedId: savedId.optional(),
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
  savedId?: string;
  turns: Turn[];
  active?: Turn;
  touched: number;
  detached?: boolean;
  closing?: Promise<void>;
  releasing?: Promise<void>;
  revoke: () => void;
};

export function sideQuestions(
  app: FastifyInstance,
  native: Native,
  session: ReturnType<typeof access>,
  visible: (id: string) => Promise<Summary>,
  mayStart: (parentId: string, cleanupOnly?: boolean) => void,
) {
  const { call, events } = native;
  const sides = new Set<Side>();
  const byThread = new Map<string, Side>();
  const maintenance = new Map<string, string>();
  const creations = new Map<
    string,
    { digest: string; result: Promise<{ id: string }> }
  >();
  const here = (s: Side) => s.generation === native.state().generation;
  const snapshot = (s?: Side) => ({
    turns: (s?.turns ?? []).map((turn) => ({
      key: turn.key,
      text: turn.text,
      attachments: turn.attachments,
      answer: turn.answer,
      status: turn.status,
      issue: trackTurn(turn).issue,
    })),
    busy: !!(s?.active || s?.releasing),
    canStop: !!s?.active?.nativeId,
  });
  async function savedView(
    child: string,
    s: Side | undefined,
    owner: Browser,
    cursor?: string,
  ) {
    const history = await savedHistory(call, child, cursor);
    const active = s?.active;
    const waiting = snapshot(s);
    const receipts = new Map(s?.turns.map((t) => [t.nativeId, t]));
    const turns: ReturnType<typeof snapshot>["turns"] = history.turns
      .filter((t) => t.key !== active?.nativeId)
      .map((t) => {
        const receipt = receipts.get(t.key);
        const observed = receipt && trackTurn(receipt).completion;
        return {
          ...t,
          key: receipt?.key ?? t.key,
          status: observed?.status ?? t.status,
          issue: observed?.issue ?? ("issue" in t ? t.issue : undefined),
        };
      });
    if (!cursor && active) {
      const live = waiting.turns.find((t) => t.key === active.key);
      if (live) turns.push(live);
    }
    const external =
      history.turns.some((t) => t.status === "running") && !s?.active;
    return {
      turns,
      cursor: history.cursor,
      busy: waiting.busy || external,
      canStop: s?.owner === owner && waiting.canStop,
    };
  }
  function forget(s: Side) {
    s.detached = true;
    sides.delete(s);
    s.owner.close.delete(s.revoke);
    if (s.threadId) byThread.delete(s.threadId);
  }
  async function interrupt(s: Side) {
    const turn = s.active;
    if (!turn?.nativeId || !s.threadId || !here(s))
      throw new Problem("thread.sideStarting");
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
      await s.releasing;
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
  function releaseSaved(s: Side) {
    const threadId = s.threadId;
    if (!threadId || s.releasing || !here(s)) return;
    // Keep the browser's receipt without retaining a native subscription.
    s.releasing = call("thread/unsubscribe", { threadId }, 5000)
      .then(() => {
        if (s.threadId === threadId) s.threadId = undefined;
        if (byThread.get(threadId) === s) byThread.delete(threadId);
      })
      .catch(() => {})
      .finally(() => {
        s.releasing = undefined;
      });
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
      localRuntime(
        thread,
        s.threadId,
        s.cwd,
        !s.savedId,
        s.savedId ? s.parentId : null,
      ) &&
      thread.status?.type === "idle"
    ) {
      turn.status = "failed";
      s.active = undefined;
      if (s.detached) abandon(s);
      else if (s.savedId) releaseSaved(s);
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
    creations.clear();
  });
  function updateTurn(s: Side, turn: Turn) {
    const result = trackTurn(turn).completion;
    if (!result || s.active !== turn) return;
    turn.status = result.status;
    s.active = undefined;
    s.touched = Date.now();
    if (s.detached) abandon(s);
    else if (s.savedId) releaseSaved(s);
  }
  events.on("notice", ({ method, params }) => {
    const s = byThread.get(params?.threadId);
    const turn = s?.active;
    if (!s || !turn || !here(s)) return;
    const tracker = trackTurn(turn);
    if (method === "error" || method === "turn/completed") {
      if (tracker.notice(method, params)) updateTurn(s, turn);
      return;
    }
    if (method === "turn/started" && tracker.bind(params.turn?.id)) {
      turn.nativeId = params.turn.id;
      turn.status = "running";
      updateTurn(s, turn);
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
    ) {
      tracker.output(params.turnId, params.delta);
      turn.answer = (turn.answer + params.delta).slice(0, answerLimit);
    }
    if (
      method === "item/completed" &&
      params.item?.type === "agentMessage" &&
      typeof params.item.text === "string"
    ) {
      tracker.output(params.turnId, params.item.text, turn.answer);
      turn.answer = params.item.text.slice(0, answerLimit);
    }
  });

  function verifiedSettings(
    settings: any,
    selected: { model?: string; effort?: string },
  ) {
    if (
      settings.sandbox?.type !== "readOnly" ||
      settings.sandbox.networkAccess !== false ||
      settings.approvalPolicy !== "never" ||
      settings.approvalsReviewer !== "user" ||
      (selected.model && settings.model !== selected.model) ||
      (selected.effort && settings.reasoningEffort !== selected.effort)
    )
      throw new Problem("runtime.sidePolicy");
  }
  const readOnly = {
    sandbox: "read-only",
    approvalPolicy: "never",
    approvalsReviewer: "user",
  };
  async function questionConfig(cwd: string, effort?: string) {
    const { config } = await call("config/read", { cwd, includeLayers: false });
    return {
      ...isolatedQuestionConfig(config),
      "features.goals": false,
      ...(effort ? { model_reasoning_effort: effort } : {}),
    };
  }

  async function createSaved(
    parent: Summary,
    choice: { model?: string; effort?: string },
    verify: () => void,
  ) {
    const generation = native.state().generation;
    const { thread } = await call("thread/read", { threadId: parent.id });
    if (
      thread?.id !== parent.id ||
      thread.ephemeral !== false ||
      thread.attachedToThreadId !== null ||
      thread.historyMode !== "paginated"
    )
      throw new Problem("thread.sideUnsupported");
    await checkModel(native, choice.model, choice.effort, false, parent.cwd);
    const config = await questionConfig(parent.cwd, choice.effort);
    await authorized(parent.cwd);
    verify();
    const fork = await call("thread/fork", {
      threadId: parent.id,
      cwd: parent.cwd,
      ...savedFork,
      ...readOnly,
      excludeTurns: true,
      ...(choice.model ? { model: choice.model } : {}),
      config,
    });
    const child = fork.thread;
    if (!attachedIdentity(child, parent, child?.id))
      throw new Problem("runtime.sideFork");
    let initialized = false;
    try {
      verify();
      verifiedSettings(fork, choice);
      await call("thread/inject_items", {
        threadId: child.id,
        items: savedSideItems,
      });
      await savedThread(call, parent, child.id);
      initialized = true;
      await call("thread/unsubscribe", { threadId: child.id });
      verify();
      return { id: child.id as string };
    } catch (error) {
      // A confirmed, newly created empty child is the only cleanup target.
      if (!initialized && native.state().generation === generation) {
        try {
          const { thread } = await call("thread/read", { threadId: child.id });
          if (
            native.state().generation === generation &&
            attachedIdentity(thread, parent, child.id) &&
            ["idle", "notLoaded"].includes(thread.status?.type)
          ) {
            await call("thread/unsubscribe", { threadId: child.id });
            if (native.state().generation === generation)
              await call("thread/delete", { threadId: child.id });
          }
        } catch {}
      }
      throw error;
    }
  }

  app.post("/api/v1/side", { bodyLimit: 36 * 1024 * 1024 }, async (r, res) => {
    res.header("Cache-Control", "no-store");
    const q = request.parse(r.body);
    const owner = session(r);
    const page = hash(String(r.headers["x-page"]));
    const parent = await visible(q.parentId);
    if (parent.cwd !== q.cwd || parent.archived)
      throw new Problem("thread.sideParentMissing");
    await authorized(parent.cwd);
    if (session(r) !== owner) throw new Problem("auth.expired");
    if (!native.state().temporarySide)
      throw new Problem("runtime.sideUnsupported");
    const generation = native.state().generation;
    const verifySession = () => {
      if (generation !== native.state().generation || session(r) !== owner)
        throw new Problem("thread.sideChanged");
    };
    if (q.op === "listSaved") {
      const result = await listSaved(call, parent, q.cursor);
      verifySession();
      return result;
    }
    if (q.op === "createSaved") {
      const key = page + ":" + q.key;
      const digest = hash(JSON.stringify(q));
      const previous = creations.get(key);
      if (previous) {
        if (previous.digest !== digest)
          throw new Problem("operation.keyConflict");
        return previous.result;
      }
      mayStart(parent.id);
      maintenance.set(key, parent.cwd);
      const result = createSaved(parent, q, verifySession).finally(() =>
        maintenance.delete(key),
      );
      if (creations.size >= 128) {
        const old = [...creations.keys()].find((k) => !maintenance.has(k));
        if (old) creations.delete(old);
      }
      creations.set(key, { digest, result });
      return result;
    }
    cleanup();
    const saved = q.savedId
      ? await savedThread(call, parent, q.savedId)
      : undefined;
    verifySession();
    let s = q.savedId
      ? [...sides].find((s) => s.savedId === q.savedId)
      : [...sides].find(
          (s) =>
            !s.savedId &&
            !s.detached &&
            s.owner === owner &&
            s.page === page &&
            s.parentId === q.parentId,
        );
    const view = async (readCursor?: string) => {
      const result = q.savedId
        ? await savedView(q.savedId, s, owner, readCursor)
        : snapshot(s);
      verifySession();
      return result;
    };
    if (s) s.touched = Date.now();
    if (q.op === "read") {
      if (s) await reconcile(s);
      return view(q.cursor);
    }
    if (q.op === "stop") {
      if (s && s.owner !== owner) throw new Problem("thread.sideOwned");
      if (s?.active) await interrupt(s);
      return view();
    }
    if (q.op === "discard") {
      if (s?.active) throw new Problem("thread.sideActive");
      if (saved) {
        if (maintenance.has(saved.id) || saved.status?.type === "active")
          throw new Problem("thread.sideActive");
        mayStart(parent.id, true);
        maintenance.set(saved.id, parent.cwd);
        try {
          if (s) await close(s);
          const current = await savedThread(call, parent, saved.id);
          await authorized(parent.cwd);
          verifySession();
          if (!["idle", "notLoaded"].includes(current.status?.type))
            throw new Problem("thread.sideActive");
          await call("thread/delete", { threadId: saved.id });
          await verifySavedDeletion(call, parent.id, current);
          verifySession();
          return snapshot();
        } finally {
          maintenance.delete(saved.id);
        }
      }
      if (s) await close(s);
      return snapshot();
    }
    if (q.op !== "send") throw new Problem("operation.invalid");
    if (q.savedId && maintenance.has(q.savedId))
      throw new Problem("thread.sideBusy");
    if (saved?.status?.type === "active" && !s?.active)
      throw new Problem("thread.sideOwned");
    const digest = hash(JSON.stringify(q));
    const previous = s?.turns.find((t) => t.key === q.key);
    if (previous) {
      if (previous.digest !== digest)
        throw new Problem("operation.keyConflict");
      return view();
    }
    if (s?.active && !q.savedId)
      return res.code(409).send({ code: "SIDE_BUSY", error: "旁问仍在处理，请稍后" });
    if (s?.active || s?.closing || s?.releasing || s?.detached)
      throw new Problem("thread.sideBusy");
    if (s && !q.savedId && s.turns.length >= 30)
      throw new Problem("thread.sideLimit");
    mayStart(q.parentId);
    const textInput = {
      type: "text" as const,
      text: q.text,
      text_elements: [],
    };
    const input = [textInput, ...decodeFiles(q.files ?? [])];
    if (!s) {
      if (sides.size >= capacity) throw new Problem("thread.sideCount");
      const created: Side = {
        owner,
        page,
        parentId: q.parentId,
        cwd: parent.cwd,
        savedId: q.savedId,
        turns: [],
        generation: native.state().generation,
        touched: Date.now(),
        revoke: () => abandon(created),
      };
      s = created;
      sides.add(s);
      owner.close.add(s.revoke);
    }
    if (s.savedId && s.owner !== owner) {
      s.owner.close.delete(s.revoke);
      s.owner = owner;
      owner.close.add(s.revoke);
    }
    if (s.savedId && s.turns.length >= 30) s.turns.shift();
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
        throw new Problem("thread.sideDisconnected");
    };
    try {
      if (!current.threadId && current.savedId) {
        const config = await questionConfig(parent.cwd);
        verify();
        const state = await call("thread/resume", {
          threadId: current.savedId,
          cwd: parent.cwd,
          ...readOnly,
          excludeTurns: true,
          config,
        });
        if (
          !here(current) ||
          !attachedIdentity(state.thread, parent, current.savedId)
        )
          throw new Problem("runtime.sideFork");
        current.threadId = current.savedId;
        byThread.set(current.threadId, current);
        if (state.thread.status?.type !== "idle")
          throw new Problem("thread.sideOwned");
        verifiedSettings(state, {});
        ready = true;
      } else if (!current.threadId) {
        await checkModel(
          native,
          q.model,
          q.effort,
          input.some((item) => item.type === "image"),
          parent.cwd,
        );
        const config = await questionConfig(parent.cwd, q.effort);
        await authorized(current.cwd);
        verify();
        const fork = await call("thread/fork", {
          threadId: parent.id,
          cwd: parent.cwd,
          ephemeral: true,
          excludeTurns: true,
          ...readOnly,
          ...(q.model ? { model: q.model } : {}),
          config,
        });
        const child = fork.thread;
        if (
          !here(current) ||
          !localRuntime(child, child?.id, parent.cwd, true) ||
          child.id === parent.id ||
          child.path !== null ||
          child.forkedFromId !== parent.id
        )
          throw new Problem("runtime.sideFork");
        current.threadId = child.id;
        byThread.set(child.id, current);
        verifiedSettings(fork, q);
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
          if (turn.nativeId !== started.id || !trackTurn(turn).bind(started.id))
            throw new Problem("turn.sideChanged");
          turn.status = "running";
          updateTurn(current, turn);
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
    count: () =>
      maintenance.size +
      [...sides].filter((s) => s.active || s.closing || s.releasing).length,
    using: (cwd: string) =>
      [...maintenance.values()].includes(cwd) ||
      [...sides].some(
        (s) => s.cwd === cwd && (s.active || s.closing || s.releasing),
      ),
    remove(cwd: string) {
      for (const s of sides) if (s.cwd === cwd) abandon(s);
    },
    drain() {
      for (const s of sides) abandon(s);
    },
  };
}
