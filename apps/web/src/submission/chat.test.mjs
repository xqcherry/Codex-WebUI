import { test } from "node:test";
import assert from "node:assert/strict";
import { ChatSubmissionController } from "../chat-submission.ts";
import { ReceiptUnknown } from "../api.ts";

const draft = { value: "same", extras: {} };
const encode = async () => [];
const current = () => true;

test("an event before a lost HTTP response confirms only its own chat submission", async () => {
  const pending = Promise.withResolvers();
  const posted = Promise.withResolvers();
  const chat = new ChatSubmissionController(encode, async (body, key) => {
    posted.resolve({ body, key });
    return pending.promise;
  });
  const row = chat.begin("thread", "steer", draft, true);
  const response = chat.submit(row, { turnId: "turn" }, current);
  const { body, key } = await posted.promise;
  assert.equal(key, row.clientId);
  assert.equal(body.op, "steer");
  assert.equal(body.text, "same");
  chat.store.reconcile("thread", new Set([key]));
  assert.equal(chat.store.get(key).phase, "reconciled");
  pending.reject(new ReceiptUnknown(key));
  assert.deepEqual(await response, { threadId: "thread" });
  assert.equal(chat.store.get(key), undefined);
});

test("unknown first send checks the original identity, migrates owner and awaits native history", async () => {
  const writes = [],
    checks = [];
  const chat = new ChatSubmissionController(
    encode,
    async (_, key) => {
      writes.push(key);
      throw new ReceiptUnknown(key);
    },
    async (key) => {
      checks.push(key);
      return { threadId: "created" };
    },
  );
  const row = chat.begin("draft:cwd", "send", draft);
  await assert.rejects(chat.submit(row, {}, current), ReceiptUnknown);
  assert.equal(chat.store.get(row.clientId).phase, "uncertain");
  await chat.check(row.clientId);
  assert.deepEqual(writes, [row.clientId]);
  assert.deepEqual(checks, writes);
  assert.deepEqual(chat.store.list("draft:cwd"), []);
  assert.equal(chat.store.list("created")[0].phase, "accepted");
  chat.store.reconcile("other", new Set(writes));
  assert.equal(chat.store.list("created").length, 1);
  chat.store.reconcile("created", new Set(writes));
  assert.deepEqual(chat.store.list("created"), []);
});

test("encoding failure or switching before dispatch never starts a native action", async () => {
  const files = [new File(["a"], "one.txt")];
  let writes = 0;
  const chat = new ChatSubmissionController(
    async (snapshot) => {
      assert.equal(snapshot.length, 1);
      throw Error("bad file");
    },
    async () => writes++,
  );
  const row = chat.begin("a", "send", { value: "test", extras: { files } });
  files.push(new File(["b"], "two.txt"));
  await assert.rejects(chat.submit(row, {}, current), /bad file/);
  assert.deepEqual(chat.store.list("a"), []);
  const queue = new ChatSubmissionController(encode, async () => writes++);
  const waiting = queue.begin("a", "enqueue", draft);
  assert.equal(await queue.submit(waiting, {}, () => false), undefined);
  assert.deepEqual(queue.store.list("a"), []);
  assert.equal(writes, 0);
});

test("concurrent callbacks cannot dispatch the same prepared row twice", async () => {
  let writes = 0;
  const chat = new ChatSubmissionController(encode, async () => {
    writes++;
    return { threadId: "a" };
  });
  const row = chat.begin("a", "send", draft);
  await Promise.all([
    chat.submit(row, {}, current),
    chat.submit(row, {}, current),
  ]);
  assert.equal(writes, 1);
});

test("late writes after disposal never select another thread or initiate another write", async () => {
  const submitted = Promise.withResolvers();
  const reply = Promise.withResolvers();
  const chat = new ChatSubmissionController(encode, async () => {
    submitted.resolve();
    return reply.promise;
  });
  const row = chat.begin("draft", "send", draft);
  const pending = chat.submit(row, {}, current);
  await submitted.promise;
  chat.store.clear();
  reply.resolve({ threadId: "stale" });
  assert.equal(await pending, undefined);
  assert.deepEqual(chat.store.list("stale"), []);
});
