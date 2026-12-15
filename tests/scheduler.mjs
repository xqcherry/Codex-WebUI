import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
test("claim before dispatch, skip missed intervals, no overlap and no replay on restart", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "webui-schedule-"));
  process.env.CODEX_HOME = root;
  t.after(() => rm(root, { recursive: true, force: true }));
  const { claim } = await import("../apps/bff/automations.mts");
  const now = Date.now();
  const job = {
    id: crypto.randomUUID(),
    title: "daily",
    text: "brief",
    cwd: root,
    dev: 1,
    ino: 1,
    minutes: 1,
    paused: false,
    next: now - 185000,
  };
  const once = { ...job, id: crypto.randomUUID(), minutes: 0 };
  const paused = { ...job, id: crypto.randomUUID(), paused: true };
  const s = { jobs: [paused, once, job], history: [] };
  const a = claim(s, now);
  assert.equal(a.history[0].job, once.id);
  assert(!a.jobs.includes(once));
  const b = claim(JSON.parse(JSON.stringify(a)), now);
  assert.equal(b.history[0].job, job.id);
  assert.equal(b.jobs[1].next, now + 55000);
  assert.equal(claim(b, now + 59000), b);
  b.history[0].status = "completed";
  const c = claim(b, now + 59000);
  assert.equal(c.history.length, 3);
  assert.equal(c.history.filter((r) => r.job === once.id).length, 1);
  assert.notEqual(c.history[0].id, c.history[1].id);
});
