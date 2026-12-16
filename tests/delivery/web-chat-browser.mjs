import assert from "node:assert/strict";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { localBrowser } from "../local-browser.mjs";
import { webChat } from "./web-chat.mjs";

// Only exercises the harness. This response server cannot produce a live receipt.
const requests = [];
let marker;
const server = createServer(async (req, res) => {
  if (req.method !== "POST" || req.url !== "/v1/responses")
    return res.writeHead(404).end();
  const payload = JSON.parse(Buffer.concat(await Array.fromAsync(req)));
  const messages = payload.input ?? [];
  const user = messages.filter((item) => item.role === "user").at(-1);
  const prompt = (user?.content ?? [])
    .map((block) => block.text ?? "")
    .join(" ");
  const n = requests.push({ prompt, payload });
  if (n === 1) marker = /WUI[A-F0-9]{16}/.exec(prompt)?.[0];
  if (!marker || n > 2 || (n === 2 && prompt.includes(marker)))
    return res.writeHead(400).end();
  const id = "web_chat_fixture_" + n;
  const reply = n === 1 ? marker : "NEXT" + marker;
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  for (const event of [
    { type: "response.created", response: { id } },
    {
      type: "response.output_item.done",
      output_index: 0,
      item: {
        id: id + "_message",
        type: "message",
        role: "assistant",
        status: "completed",
        content: [{ type: "output_text", text: reply }],
      },
    },
    { type: "response.completed", response: { id, status: "completed" } },
  ])
    res.write("data: " + JSON.stringify(event) + "\n\n");
  res.end();
}).listen(0, "127.0.0.1");
await once(server, "listening");

try {
  await localBrowser(
    (fixture) => webChat(fixture, 15000),
    async ({ home }) => {
      await writeFile(
        join(home, "config.toml"),
        `model = "gpt-6.3-astra"
model_provider = "fixture"
default_permissions = ":read-only"
approval_policy = "never"
[model_providers.fixture]
name = "Fixture"
base_url = "http://127.0.0.1:${server.address().port}/v1"
wire_api = "responses"
request_max_retries = 0
stream_max_retries = 0
`,
        { mode: 0o600 },
      );
    },
  );
  assert.equal(requests.length, 2);
  assert.match(requests[0].prompt, /exactly this token/);
  assert.match(requests[1].prompt, /previous|preceding/);
  assert(
    requests[1].payload.previous_response_id === "web_chat_fixture_1" ||
      requests[1].payload.input.some(
        (item) =>
          item.role === "assistant" &&
          item.content?.some((block) => block.text === marker),
      ),
    "the second native request must attach the previous assistant answer",
  );
  console.log(
    "Web chat harness passed with fixture responses only; no online acceptance credited",
  );
} finally {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}
