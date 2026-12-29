import { publicIssue } from "./problem.mts";
import {
  readIssue,
  type AppIssue,
} from "../../packages/protocol/src/issues.mts";
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { store } from "./settings.mts";
import { Problem, type connectNative } from "./native.mts";
import { authorized, resolveProject } from "./projects.mts";
import type { chat } from "./chat.mts";

const id = z.string().uuid(),
  time = z.number().int().min(0).max(8640000000000000);
const title = z.string().trim().min(1).max(80);
const definition = z.strictObject({
  id,
  cwd: z.string().min(1).max(4096),
  title,
  text: z.string().trim().min(1).max(8000),
  next: time,
  minutes: z.union([z.literal(0), z.number().int().min(1).max(525600)]),
});
const job = definition.extend({
  dev: z.number(),
  ino: z.number(),
  paused: z.boolean(),
});
const record = z.strictObject({
  id,
  job: id,
  title,
  cwd: z.string(),
  started: time,
  ended: time.optional(),
  threadId: id.optional(),
  issue: z
    .unknown()
    .transform((value) => readIssue(value))
    .optional(),
  read: z.boolean(),
  status: z.enum([
    "starting",
    "running",
    "completed",
    "failed",
    "interrupted",
    "unknown",
    "unavailable",
  ]),
});
const state = z.strictObject({
  jobs: z.array(job).max(64),
  history: z.array(record).max(200),
});
type Run = z.infer<typeof record>;
const action = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("list") }),
  z.strictObject({ op: z.literal("create"), job: definition }),
  z.strictObject({
    op: z.literal("edit"),
    job: definition,
    expected: definition.extend({ paused: z.boolean() }),
  }),
  ...(["pause", "resume", "cancel", "read"] as const).map((op) =>
    z.strictObject({ op: z.literal(op), id }),
  ),
]);
const active = (r: Run) => r.status === "starting" || r.status === "running";
const unread = (history: Run[]) =>
  history.filter((r) => !r.read && !active(r)).length;
type State = z.infer<typeof state>;
export function claim(s: State, now: number) {
  const index = s.jobs.findIndex(
    (j) =>
      !j.paused &&
      j.next <= now &&
      !s.history.some((r) => r.job === j.id && active(r)),
  );
  if (index < 0) return s;
  const jobs = s.jobs.slice(),
    j = jobs[index];
  const period = j.minutes * 60000;
  if (!period) jobs.splice(index, 1);
  else
    jobs[index] = {
      ...j,
      next: j.next + (Math.floor((now - j.next) / period) + 1) * period,
    };
  const run: Run = {
    job: j.id,
    title: j.title,
    cwd: j.cwd,
    id: randomUUID(),
    started: now,
    status: "starting",
    read: false,
  };
  const history = [run, ...s.history];
  if (history.length > 200) {
    const i = history.findLastIndex((r) => !active(r));
    if (i < 0) throw new Problem("operation.runLogFull");
    history.splice(i, 1);
  }
  return { jobs, history };
}

export async function automations(
  app: FastifyInstance,
  native: Awaited<ReturnType<typeof connectNative>>,
  tasks: ReturnType<typeof chat>,
) {
  const data = await store("automations", state, { jobs: [], history: [] });
  let stopped = false,
    ticking = false,
    fault = false;
  const change = async (fn: (s: State) => State) => {
    const before = data.get();
    await data.update(fn);
    if (data.get() !== before)
      tasks.scheduleChanged(unread(data.get().history));
  };
  function fail() {
    fault = true;
  }
  async function uncertain() {
    if (data.get().history.some(active))
      await change((s) => ({
        ...s,
        history: s.history.map((r) =>
          active(r) ? { ...r, status: "unknown", ended: Date.now() } : r,
        ),
      }));
  }
  await uncertain().catch(fail);
  tasks.scheduleChanged(unread(data.get().history));
  native.events.on("lost", () => void uncertain().catch(fail));
  const unsubscribe = tasks.onFinished(({ threadId, status, issue }) => {
    const run = data
      .get()
      .history.find((r) => active(r) && r.threadId === threadId);
    if (!run) return;
    void finish(
      run.id,
      status === "completed" || status === "failed" || status === "interrupted"
        ? status
        : "unknown",
      readIssue(issue),
    ).catch(fail);
  });
  function finish(key: string, status: Run["status"], issue?: AppIssue) {
    return change((s) => ({
      ...s,
      history: s.history.map((r) =>
        r.id === key && active(r)
          ? { ...r, status, issue, ended: Date.now() }
          : r,
      ),
    }));
  }
  async function tick() {
    if (stopped || ticking || fault || data.locked || !native.state().online)
      return;
    const now = Date.now();
    if (!data.get().jobs.some((j) => !j.paused && j.next <= now)) return;
    ticking = true;
    try {
      let selected: z.infer<typeof job> | undefined, run: Run | undefined;
      // Persist the run ID and advance the clock before any native side effect.
      await change((s) => {
        const next = claim(s, now);
        if (next !== s) {
          run = next.history[0];
          selected = s.jobs.find((j) => j.id === run!.job);
        }
        return next;
      });
      if (!selected || !run) return;
      const current = selected,
        key = run.id;
      try {
        const project = await resolveProject(await authorized(current.cwd));
        if (
          project.dev !== current.dev ||
          project.ino !== current.ino ||
          stopped
        )
          throw new Problem("filesystem.projectChanged");
        await tasks.scheduled(
          key,
          current.cwd,
          current.text,
          async (threadId) => {
            await change((s) => {
              const row = s.history.find((r) => r.id === key);
              if (!row || row.status !== "starting" || stopped)
                throw new Problem("operation.scheduleEnded");
              return {
                ...s,
                history: s.history.map((r) =>
                  r === row ? { ...r, threadId, status: "running" } : r,
                ),
              };
            });
          },
        );
      } catch (cause) {
        const row = data.get().history.find((r) => r.id === key);
        const issue = publicIssue(cause, "turn");
        const status = !row?.threadId
          ? "unavailable"
          : issue.recovery === "reconcile"
            ? "unknown"
            : "failed";
        await finish(key, status, issue);
      }
    } catch {
      fail();
    } finally {
      ticking = false;
    }
  }
  let timer: NodeJS.Timeout | undefined;
  app.addHook("onListen", async () => {
    timer = setInterval(() => void tick(), 1000).unref();
  });
  function stop() {
    stopped = true;
    unsubscribe();
    clearInterval(timer);
  }
  app.addHook("onClose", async () => stop());
  app.post("/api/v1/automations", async (r) => {
    const a = action.parse(r.body);
    if (fault && a.op !== "list")
      throw new Problem("operation.scheduleStorage");
    if (a.op === "create") {
      const j = a.job;
      const project = await resolveProject(await authorized(j.cwd));
      await change((s) => {
        if (
          s.jobs.some((v) => v.id === j.id) ||
          s.history.some((v) => v.job === j.id)
        )
          throw new Problem("operation.scheduleAccepted");
        if (s.jobs.length >= 64) throw new Problem("operation.scheduleLimit");
        return { ...s, jobs: [{ ...j, ...project, paused: false }, ...s.jobs] };
      });
    } else if (a.op === "edit") {
      const project = await resolveProject(await authorized(a.job.cwd));
      await change((s) => {
        const current = s.jobs.find((j) => j.id === a.job.id);
        if (
          !current ||
          Object.entries(a.expected).some(
            ([key, value]) => current[key as keyof typeof current] !== value,
          ) ||
          (current.cwd === project.cwd &&
            (current.dev !== project.dev || current.ino !== project.ino))
        )
          throw new Problem("operation.scheduleChanged");
        return {
          ...s,
          jobs: s.jobs.map((j) =>
            j === current ? { ...a.job, ...project, paused: j.paused } : j,
          ),
        };
      });
    } else if (a.op === "read") {
      await change((s) => ({
        ...s,
        history: s.history.map((v) =>
          v.id === a.id && !active(v) ? { ...v, read: true } : v,
        ),
      }));
    } else if (a.op !== "list") {
      await change((s) => {
        const task = s.jobs.find((v) => v.id === a.id);
        if (!task) throw new Problem("operation.scheduleClosed");
        if (a.op === "cancel")
          return { ...s, jobs: s.jobs.filter((v) => v !== task) };
        return {
          ...s,
          jobs: s.jobs.map((v) =>
            v === task ? { ...v, paused: a.op === "pause" } : v,
          ),
        };
      });
    }
    const { jobs, history } = data.get();
    return {
      jobs: jobs.map(({ dev, ino, ...j }) => j),
      history,
      unread: unread(history),
      locked: fault || data.locked,
    };
  });
  return {
    stop,
    using: (cwd: string) =>
      data.get().jobs.some((j) => j.cwd === cwd) ||
      data.get().history.some((r) => r.cwd === cwd && active(r)),
  };
}
