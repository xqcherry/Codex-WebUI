import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";

test("real local PTYs: ownership, TTY size, Ctrl+C, replay, exit and logout", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "webui-pty-"));
  const cwd = join(root, "project");
  process.env.HOME = root;
  process.env.CODEX_HOME = join(root, "home");
  await mkdir(process.env.CODEX_HOME, { mode: 0o700 });
  await mkdir(cwd);
  const { terminals } = await import("../apps/bff/terminal.mts");
  const { resolveProject, change } = await import("../apps/bff/projects.mts");
  const app = Fastify();
  const session = () => ({ close: new Set(), idle: Infinity, end: Infinity });
  const a = session(),
    b = session();
  const manager = terminals(app, (r) => (r.headers.owner === "b" ? b : a));
  const { handleProblem } = await import("../apps/bff/problem.mts");
  app.setErrorHandler(handleProblem);
  t.after(async () => {
    await app.close();
    await rm(root, { recursive: true, force: true });
  });
  const post = (body, owner = "a", path = "") =>
    app.inject({
      method: "POST",
      url: "/api/v1/terminal" + path,
      headers: { owner },
      payload: { cwd, ...body },
    });
  const open = { op: "open", cols: 80, rows: 24 };
  assert.equal((await post(open)).statusCode, 403);
  await change(cwd, "add", await resolveProject(cwd));
  async function run(body) {
    const r = await post(body);
    assert.equal(r.statusCode, 200, r.body);
    return r.json();
  }
  const list = async (owner = "a") => (await post({}, owner, "/read")).json();
  const wait = async (id, pattern) => {
    for (let i = 0; i < 100; i++) {
      const tab = (await list()).find((t) => t.id === id);
      if (pattern.test(tab.data)) return tab;
      await delay(30);
    }
    assert.fail("missing " + pattern);
  };
  const { id } = await run(open),
    second = (await run(open)).id;
  assert.notEqual(id, second);
  assert.deepEqual(await list("b"), []);
  assert.equal(
    (await post({ op: "write", id, data: "echo blocked\r" }, "b")).statusCode,
    404,
  );
  await run({ op: "resize", id, cols: 91, rows: 33 });
  const write = (id, data) => run({ op: "write", id, data });
  await write(id, "pwd; stty size; echo PID=$$; sleep 30\r");
  const tab = await wait(id, /PID=\d+/);
  assert(tab.data.includes(cwd));
  assert.match(tab.data, /33 91/);
  assert(!(await list()).find((t) => t.id === second).data.includes("PID="));
  await write(id, "\x03");
  await delay(80);
  await write(id, "echo $((123+456))\r");
  await wait(id, /579/);
  await run({ op: "rename", id, name: "服务" });
  assert.equal((await list())[0].name, "服务");
  await write(second, "exit 7\r");
  for (let i = 0; i < 80 && (await list())[1].exit === undefined; i++)
    await delay(30);
  assert.equal((await list())[1].exit, 7);
  await run({ op: "close", id: second });
  const pid = Number(tab.data.match(/PID=(\d+)/)[1]);
  a.close.forEach((fn) => fn());
  assert.deepEqual(await list(), []);
  const gone = () => {
    try {
      process.kill(pid, 0);
      return false;
    } catch {
      return true;
    }
  };
  for (let i = 0; i < 80 && !gone(); i++) await delay(30);
  assert(gone());
  await run(open);
  manager.remove(cwd);
  assert.deepEqual(await list(), []);
});
