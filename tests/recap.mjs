import assert from "node:assert/strict";
import test from "node:test";
import { recapContext } from "../apps/bff/recap.mts";

const user = (text) => ({
  type: "userMessage",
  content: [{ type: "text", text }],
});
const assistant = (text) => ({ type: "agentMessage", text });
const turn = (id, status, items) => ({ id, status, items });
test("recap summarizes recent visible messages in order and excludes tools, attachments and reasoning", () => {
  const result = recapContext({
    data: [
      turn("recent", "failed", [user("Recent question")]),
      turn("original", "completed", [
        user("Original question"),
        {
          type: "userMessage",
          content: [
            { type: "text", text: '\n附件 "fixture"：\nattachment secret' },
            { type: "image", url: "image secret" },
          ],
        },
        { type: "reasoning", text: "private reasoning" },
        { type: "commandExecution", text: "tool output" },
        assistant("Previous answer"),
      ]),
    ],
    nextCursor: "earlier",
  });
  assert.deepEqual(result, {
    truncated: true,
    entries: [
      { role: "user", status: "completed", text: "Original question" },
      { role: "assistant", status: "completed", text: "Previous answer" },
      { role: "user", status: "failed", text: "Recent question" },
    ],
  });
});
test("recap rejects activity and absent text, and bounds long transcripts", () => {
  assert.throws(
    () =>
      recapContext({ data: [turn("active", "inProgress", [user("active")])] }),
    /当前轮次/,
  );
  assert.throws(() => recapContext({ data: [] }), /可摘要/);
  const result = recapContext({
    data: [
      turn(
        "id",
        "completed",
        Array.from({ length: 50 }, () => assistant("💡".repeat(6000))),
      ),
    ],
  });
  assert(result.truncated);
  assert(
    result.entries.reduce((n, entry) => n + entry.text.length, 0) <= 36000,
  );
  assert(result.entries.every((entry) => !/[\uD800-\uDBFF]$/.test(entry.text)));
});
