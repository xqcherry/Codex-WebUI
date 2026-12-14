import { publicItem } from "./review.mts";
import { settings } from "./settings.mts";
import { git, gitRequest } from "./git.mts";
import { browse, fileRequest } from "./files.mts";
import { chat } from "./chat.mts";
import Fastify from "fastify";
import assets from "@fastify/static";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { exclusive, control, secret } from "./runtime.mts";
import { access } from "./access.mts";
import { connectNative, Problem } from "./native.mts";
import { projects, resolveProject, change } from "./projects.mts";
const port = z.coerce
  .number()
  .int()
  .min(1024)
  .max(65535)
  .parse(process.env.PORT || 43101);
const origin = "http://127.0.0.1:" + port;
await exclusive();
const app = Fastify();
const session = access(app, origin);
app.register(assets, {
  root: fileURLToPath(new URL("../web/dist", import.meta.url)),
});
app.setErrorHandler((e, resReq, res) => {
  if (e instanceof Problem) return res.code(409).send({ error: e.message });
  if (e instanceof z.ZodError) return res.code(400).send({ error: "参数无效" });
  return res.code(500).send({ error: "操作失败" });
});
const native = await connectNative();
const { call } = native;
let indexes = new WeakMap<object, ReturnType<typeof native.threads>>();
const id = z.string().uuid(),
  cwd = z.string().max(4096);
app.post("/api/v1/list", async (r) => {
  if (!native.state().online) throw new Problem("本机服务正在恢复");
  const s = session(r);
  if (!indexes.has(s)) indexes.set(s, native.threads());
  return (await indexes.get(s)!).page(
    z
      .strictObject({
        cwd: cwd.optional(),
        query: z.string().max(512).optional(),
        archived: z.boolean().optional(),
        cursor: z.string().optional(),
      })
      .parse(r.body),
  );
});
let index = native.threads();
native.events.on("ready", () => {
  indexes = new WeakMap();
  index = native.threads();
});
app.post("/api/v1/status", async () => native.state());
async function visible(threadId: string) {
  const t = await (await index).find(threadId);
  if (!t) throw new Problem("线程不可用");
  return t;
}
app.post("/api/v1/history", async (r) => {
  const { threadId, cursor } = z
    .strictObject({ threadId: id, cursor: z.string().optional() })
    .parse(r.body);
  const thread = await visible(threadId);
  const { data, nextCursor } = await call("thread/turns/list", {
    threadId,
    itemsView: "full",
    sortDirection: "desc",
    limit: 15,
    cursor,
  });
  return {
    thread,
    usage: tasks.usage(threadId, data[0]?.id),
    turns: data
      .reverse()
      .map((turn: any) => ({ ...turn, items: turn.items.map(publicItem) })),
    nextCursor,
  };
});
app.post("/api/v1/preferences", async (r) => settings(r.body));
app.post("/api/v1/projects", async () => projects());
const proposals = new WeakMap<
  object,
  { key: string; expires: number; cwd: string; dev: number; ino: number }
>();
app.post("/api/v1/resolve", async (r) => {
  const path = await resolveProject(z.strictObject({ cwd }).parse(r.body).cwd);
  const key = secret();
  proposals.set(session(r), { ...path, key, expires: Date.now() + 120000 });
  return { cwd: path.cwd, key };
});
app.post("/api/v1/project", async (r) => {
  const p = z
    .strictObject({
      cwd,
      op: z.enum(["add", "pin", "remove", "up", "down"]),
      key: z.string().optional(),
    })
    .parse(r.body);
  const s = session(r),
    confirmed = proposals.get(s);
  if (p.op === "add") {
    if (
      !confirmed ||
      confirmed.key !== p.key ||
      p.cwd !== confirmed.cwd ||
      confirmed.expires <= Date.now()
    )
      throw new Problem("目录确认已过期，请重新检查");
    proposals.delete(s);
  }
  const result = await change(p.cwd, p.op, confirmed);
  tasks.projectsChanged();
  return result;
});
app.post("/api/v1/account", async () => {
  const a = await call("account/read", { refreshToken: false });
  return { type: a.account?.type ?? null, plan: a.account?.planType ?? null };
});
app.post("/api/v1/limits", async () => {
  const { rateLimits: l } = await call("account/rateLimits/read");
  return { primary: l?.primary, secondary: l?.secondary };
});
app.post("/api/v1/models", async () => {
  const { data } = await call("model/list");
  return data.map((m: any) => ({
    model: m.model,
    label: m.displayName,
    efforts: m.supportedReasoningEfforts.map((x: any) => x.reasoningEffort),
    default: m.isDefault,
  }));
});
app.post("/api/v1/files", async (r) => browse(fileRequest.parse(r.body)));
app.post("/api/v1/git", async (r) => git(gitRequest.parse(r.body)));
const tasks = chat(app, native, session, visible);
try {
  await app.listen({ host: "127.0.0.1", port });
} catch (e) {
  native.stop();
  throw e;
}
const launcher = control(origin);
console.log(origin + "  •  请另开终端运行 pnpm open 获取配对码");
let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  launcher.close();
  await tasks.drain(signal === "SIGINT");
  native.stop();
  await app.close();
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
