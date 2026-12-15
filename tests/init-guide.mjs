import assert from "node:assert/strict";
import test from "node:test";
import {
  guideMarkdown,
  guideTurn,
  initGuidePrompt,
} from "../packages/protocol/src/init-guide.mts";

const request = {
  type: "userMessage",
  content: [{ type: "text", text: initGuidePrompt }],
};
const reply = (text) => ({ type: "agentMessage", text });

test("only the complete marked draft from the generation request is a candidate", () => {
  assert(guideTurn([request]));
  assert.equal(
    guideMarkdown([
      request,
      reply("<AGENTS_DRAFT>\n# Guide\n\nUse the fixture.\n</AGENTS_DRAFT>"),
    ]),
    "# Guide\n\nUse the fixture.\n",
  );
  for (const items of [
    [reply("<AGENTS_DRAFT>\n# Guide\n</AGENTS_DRAFT>")],
    [request, reply("# Guide")],
    [request, reply("<AGENTS_DRAFT>\n# Guide")],
    [
      request,
      reply("<AGENTS_DRAFT>\n<AGENTS_DRAFT>\n# Guide\n</AGENTS_DRAFT>"),
    ],
    [request, reply("<AGENTS_DRAFT>\n# Guide\0\n</AGENTS_DRAFT>")],
  ])
    assert.equal(guideMarkdown(items), undefined);
});
