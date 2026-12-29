import assert from "node:assert/strict";
import { test } from "node:test";
import { ReceiptUnknown } from "../api.ts";
import { PlanSubmissionController } from "../plan-submission.ts";

function input() {
  return {
    cwd: "project",
    title: "implementation",
    expected: "revision",
    settings: {
      model: "original",
      effort: "high",
      options: { mode: "plan", readOnly: false, permission: { kind: "ask" } },
    },
  };
}

test("implementation locks its source, checks one original key and preserves settings", async () => {
  const writes = [],
    checks = [];
  const held = Promise.withResolvers();
  const controller = new PlanSubmissionController(
    async (body, key) => {
      writes.push({ body, key });
      throw new ReceiptUnknown(key);
    },
    async (key) => {
      checks.push(key);
      return held.promise;
    },
  );
  const request = input();
  const outcome = controller.start("source", request);
  request.settings.options.permission.kind = "auto";
  request.settings.model = "later";
  assert.equal(await controller.start("source", request), undefined);
  await assert.rejects(outcome, ReceiptUnknown);
  const [row] = controller.store.list("source");
  assert.equal(row.phase, "uncertain");
  assert.equal(await controller.start("source", request), undefined);
  const check = controller.check(row);
  assert.equal(await controller.check(row), undefined);
  held.resolve({ threadId: "target" });
  const result = await check;
  assert.equal(writes.length, 1);
  assert.equal(writes[0].body.permission.kind, "ask");
  assert.equal(writes[0].body.text, undefined);
  assert.deepEqual(checks, [writes[0].key]);
  assert.equal(result.settings.model, "original");
  assert.equal(result.settings.options.mode, "default");
  assert.equal(controller.store.list("source").length, 0);
  assert.equal(controller.store.list("target")[0].phase, "accepted");
  controller.store.reconcile("target", new Set(checks));
  assert.equal(controller.store.list("target").length, 0);
});

test("explicit plan failure allows retry, possible target stays linked to original owner", async () => {
  let attempts = 0;
  const controller = new PlanSubmissionController(async () =>
    ++attempts === 1
      ? { failure: "rejected" }
      : { failure: "timeout", unconfirmed: true, threadId: "possible" },
  );
  await assert.rejects(controller.start("source", input()), (e) => e.issue.code === "runtime.rejected");
  assert.equal(controller.store.list("source").length, 0);
  await assert.rejects(controller.start("source", input()), (e) => e.issue.code === "operation.submissionUnknown");
  const [row] = controller.store.list("source");
  assert.equal(row.targetId, "possible");
  assert.equal(row.phase, "uncertain");
  assert.equal(controller.store.list("possible").length, 0);
  assert.equal(await controller.start("source", input()), undefined);
  assert.equal(attempts, 2);
});
