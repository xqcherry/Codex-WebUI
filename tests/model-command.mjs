import assert from "node:assert/strict";
import test from "node:test";
import {
  formatModelCommand,
  parseModelCommand,
} from "../apps/web/src/model-command.ts";

test("native CLI model presets round-trip model, reasoning and speed", () => {
  assert.equal(
    formatModelCommand({
      model: "gpt-6.3-astra",
      effort: "low",
      tier: "default",
    }),
    "/model gpt-6.3-astra --reasoning=low --speed=standard",
  );
  assert.deepEqual(
    parseModelCommand("gpt-6.3-astra --speed=fast --reasoning low"),
    {
      model: "gpt-6.3-astra",
      effort: "low",
      tier: "priority",
    },
  );
  assert.deepEqual(parseModelCommand("gpt-6.3-astra"), {
    model: "gpt-6.3-astra",
  });
});

test("unsupported, duplicate, or ambiguous arguments are not partially applied", () => {
  for (const value of [
    "",
    "--speed=fast",
    "gpt --fast",
    "gpt --speed=default",
    "gpt --speed=fast --speed=standard",
    "gpt --reasoning=",
    "gpt --reasoning=low --reasoning=high",
    "gpt --reasoning",
    "gpt --speed\nfast",
    "gpt --speed=fast other",
  ])
    assert.equal(parseModelCommand(value), undefined, value);
  assert.equal(formatModelCommand({ model: "gpt --speed=fast" }), undefined);
});
