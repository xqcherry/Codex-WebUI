// Shared synthetic server. Never uses the native service or a real pairing code.
import Fastify from "fastify";
import assets from "@fastify/static";
import { resolve } from "node:path";
const app = Fastify();
app.register(assets, {
  root: resolve(process.env.TEST_APP_ROOT || ".", "apps/web/dist"),
});
const cwd = "/demo/reader";
const thread = {
  cwd,
  id: "reader",
  name: "完善阅读体验",
  updatedAt: "2026-01-01",
};
const reply =
  '### 阅读偏好\n\n已保留当前段落的位置，切换主题后可继续阅读。\n\n> 调整文字大小不会更改原文。\n\n[阅读说明](https://example.invalid/help)\n\n![远程图片](https://example.invalid/preview.png)\n\n<video src="https://example.invalid/movie"></video>';
const items = Array.from({ length: 80 }, (_, i) => ({
  id: String(i),
  type: "userMessage",
  content: [{ type: "text", text: "示例段落 " + i }],
}));
items.push(
  {
    id: "q",
    type: "userMessage",
    content: [{ type: "text", text: "切换主题时请保留我的阅读位置。" }],
  },
  { id: "reply", type: "agentMessage", text: reply },
);
const history = {
  thread,
  turns: [{ id: "history", status: "completed", items }],
  nextCursor: null,
};
const fixture = {
  session: { page: "fixture", factor: "test" },
  status: { profile: { username: "demo" }, online: true, generation: 1 },
  preferences: { theme: "system", left: 264, right: 400 },
  account: {},
  models: [],
  projects: [{ cwd, available: true }],
  "thread-pins": { items: [] },
  list: { items: [thread] },
  history,
};
let stream, seq;
const writes = [];
app.post("/api/v1/:name", async (req, res) => {
  const { name } = req.params;
  if (name === "events") {
    res.hijack();
    stream = res.raw;
    seq = 0;
    stream.writeHead(200, { "Content-Type": "text/event-stream" });
    emit("sync", {
      state: fixture.status,
      token: "test",
      runs: [],
      requests: [],
    });
    return;
  }
  if (["answer", "action"].includes(name)) writes.push(name);
  return fixture[name] ?? {};
});
function emit(type, payload) {
  stream.write(
    "data: " +
      JSON.stringify({ type, payload, seq: seq++, generation: "workspace" }) +
      "\n\n",
  );
}
const appUrl = await app.listen({ host: "127.0.0.1", port: 0 });
export { app, appUrl, emit, writes, cwd, thread };
