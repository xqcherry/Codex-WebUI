import { test } from "node:test";
import assert from "node:assert/strict";
import { SubmissionStore } from "./store.ts";

function submit(store, owner = "a") {
  const created = store.create(owner, "send", { text: "same" });
  return store.advance(store.advance(created, { phase: "preparing" }), {
    phase: "submitting",
  });
}

test("identity reconciliation before receipt, same text, local subscriptions and cleanup", () => {
  const store = new SubmissionStore();
  let calls = 0;
  const stop = store.subscribe("b", () => calls++);
  const before = store.list("b");
  const a = submit(store),
    b = submit(store);
  assert.notEqual(a.clientId, b.clientId);
  assert.equal(calls, 0);
  assert.equal(store.list("b"), before);
  const ids = new Set([a.clientId]);
  store.reconcile("b", ids);
  assert.equal(store.get(a.clientId), a);
  store.reconcile("a", ids);
  const done = store.get(a.clientId);
  assert.equal(done.phase, "reconciled");
  store.reconcile("a", ids);
  assert.equal(store.advance(a, { phase: "accepted" }), undefined);
  assert.equal(store.get(a.clientId), done);
  store.remove(done);
  store.remove(b);
  assert.deepEqual(store.list("a"), [b]);
  const accepted = store.advance(b, { phase: "accepted", targetId: "b" });
  assert.equal(calls, 1);
  assert.deepEqual(store.list("a"), []);
  assert.deepEqual(store.list("b"), [accepted]);
  stop();
  const changes = [];
  store.subscribe("b", () => changes.push(store.get(b.clientId)?.phase));
  store.reconcile("b", new Set([b.clientId]));
  assert.equal(calls, 1);
  assert.deepEqual(changes, ["reconciled", undefined]);
  assert.equal(store.get(b.clientId), undefined);
});

test("busy retry ignores old result, unknown cannot resend or cancel", () => {
  const store = new SubmissionStore();
  const first = submit(store);
  assert.equal(store.advance(first, { phase: "cancelled" }), undefined);
  const waiting = store.advance(first, { phase: "queued" });
  const retry = store.advance(store.advance(waiting, { phase: "preparing" }), {
    phase: "submitting",
  });
  assert.equal(
    store.advance(first, { phase: "failed", error: "late" }),
    undefined,
  );
  const unknown = store.advance(retry, {
    phase: "uncertain",
    error: "offline",
  });
  for (const phase of ["queued", "cancelled", "submitting", "preparing"])
    assert.equal(store.advance(unknown, { phase }), undefined);
  const accepted = store.advance(unknown, { phase: "accepted" });
  assert.equal(accepted.error, undefined);
  assert.equal(store.advance(accepted, { phase: "accepted" }), undefined);
});

test("cancel before dispatch and explicit failures are terminal", () => {
  const store = new SubmissionStore();
  for (const phase of ["failed", "rejected", "cancelled"]) {
    const row =
      phase === "cancelled"
        ? store.advance(store.create("a", "side", {}), { phase: "queued" })
        : submit(store);
    const end = store.advance(row, { phase, error: "fixture" });
    assert.equal(end.phase, phase);
    assert.equal(store.advance(end, { phase: "preparing" }), undefined);
    store.remove(end);
  }
  assert.deepEqual(store.list("a"), []);
});

test("account disposal invalidates outstanding revisions and notifies only affected owners", () => {
  const store = new SubmissionStore();
  const a = submit(store);
  submit(store, "b");
  const seen = [];
  for (const owner of ["a", "b", "c"])
    store.subscribe(owner, () => seen.push(owner));
  store.clear();
  assert.deepEqual(seen, ["a", "b"]);
  assert.equal(
    store.advance(a, { phase: "accepted", targetId: "c" }),
    undefined,
  );
  for (const owner of ["a", "b", "c"]) assert.deepEqual(store.list(owner), []);
});
