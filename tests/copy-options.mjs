import assert from "node:assert/strict";
import test from "node:test";
import { copyOptions, latestResponse } from "../apps/web/src/copy-options.ts";

test("matches native response, fenced code and outer blockquote clipboard bytes", () => {
  const reply = [
    "Copy fixture reply.",
    "",
    "> **Bold** and `inline`.",
    ">",
    "> > Nested quote.",
    ">",
    "> ```js",
    "> let inner;",
    "> ```",
    "",
    "    an indented block",
    "",
    "~~~sh",
    "printf last",
    "~~~",
  ].join("\n");
  assert.deepEqual(copyOptions(reply), [
    { kind: "response", body: reply },
    {
      kind: "quote",
      body: "**Bold** and `inline`.\n\n> Nested quote.\n\n```js\nlet inner;\n```\n",
    },
    { kind: "code", body: "let inner;\n", language: "js" },
    { kind: "code", body: "printf last\n", language: "sh" },
  ]);
  assert.deepEqual(copyOptions(" "), []);
});

test("selects latest non-empty response from the current completed history", () => {
  const turns = [
    {
      id: "old",
      status: "completed",
      items: [{ type: "agentMessage", text: "older" }],
    },
    {
      id: "copy",
      status: "completed",
      items: [
        { type: "plan", text: "not a response" },
        { type: "agentMessage", text: "intermediate" },
        { type: "agentMessage", text: "latest" },
        { type: "agentMessage", text: " " },
      ],
    },
    {
      id: "incomplete",
      status: "inProgress",
      items: [{ type: "agentMessage", text: "streaming" }],
    },
  ];
  assert.equal(latestResponse(turns), "latest");
  assert.equal(latestResponse(turns, "copy"), "older");
  assert.equal(latestResponse(turns.slice(-1)), undefined);
  assert.equal(latestResponse(), undefined);
});
