import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

// Credentials and application selection are owned by the caller. The two
// caller modes (real provider and loopback fixture) share only these assertions.
export async function webChat({ page, l, cwd }, timeout = 150000) {
  const marker = "WUI" + randomBytes(8).toString("hex").toUpperCase();
  const followup = "NEXT" + marker;
  const box = page.getByLabel("消息", { exact: true });
  const prompts = [
    "Reply with exactly this token and nothing else: " +
      marker +
      ". Do not use tools.",
    "Repeat the token from your immediately preceding assistant reply, prefix it with NEXT (no space) and return nothing else. Do not use tools.",
  ];
  const action = () =>
    page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/v1/action") &&
        r.request().postDataJSON()?.op === "send",
      { timeout },
    );
  async function send(prompt) {
    const accepted = action();
    await box.fill(prompt);
    await box.press("Enter");
    const response = await accepted;
    assert(response.ok(), "browser send was not accepted");
    const receipt = await response.json();
    assert(
      receipt.threadId && !receipt.failure && !receipt.unconfirmed,
      "send receipt not confirmed",
    );
    const headers = Object.fromEntries(
      Object.entries(await response.request().allHeaders()).filter(([name]) =>
        name.startsWith("x-"),
      ),
    );
    return { threadId: receipt.threadId, headers };
  }
  const exact = (token) =>
    l(".scroll article").getByText(token, { exact: true });
  async function verify(headers, id, tokens) {
    // Wait for persisted native completion; the live transcript may display a
    // delta before its actual turn is settled. Never submit a retry message.
    const deadline = Date.now() + 15000;
    for (;;) {
      const result = await page.evaluate(
        async ({ headers, id }) => {
          const res = await fetch("/api/v1/history", {
            method: "POST",
            headers: { ...headers, "Content-Type": "application/json" },
            body: JSON.stringify({ threadId: id }),
          });
          if (!res.ok) return null;
          const { thread, turns, nextCursor } = await res.json();
          return {
            id: thread.id,
            cwd: thread.cwd,
            nextCursor,
            turns: turns.map((turn) => ({
              id: turn.id,
              status: turn.status,
              text: turn.items
                .filter((item) => item.type === "agentMessage")
                .map((item) => item.text),
              tool: turn.items.some((item) =>
                /commandExecution|fileChange|ToolCall|FunctionCall/.test(
                  item.type,
                ),
              ),
            })),
          };
        },
        { headers, id },
      );
      if (
        result?.turns.length === tokens.length &&
        result.turns.every((turn) => turn.status === "completed")
      ) {
        assert(
          result.id === id && result.cwd === cwd && !result.nextCursor,
          "history identity mismatch",
        );
        assert.equal(
          new Set(result.turns.map((turn) => turn.id)).size,
          tokens.length,
        );
        for (const [index, turn] of result.turns.entries()) {
          assert(!turn.tool, "unexpected tool activity");
          assert.equal(
            turn.text.at(-1)?.trim() === tokens[index],
            true,
            "persisted reply differs",
          );
        }
        return;
      }
      if (Date.now() >= deadline)
        throw new Error("native history did not settle");
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  const first = await send(prompts[0]);
  await exact(marker).waitFor({ timeout });
  await verify(first.headers, first.threadId, [marker]);
  console.log("First browser reply confirmed in native history");

  // A full page reload followed by the user's real resume action, then prove
  // the second prompt can use the previous answer without repeating its token.
  await page.reload();
  await box.fill("/resume " + marker);
  await box.press("Enter");
  const hit = l(".finder > button[data-result]");
  await hit.first().waitFor();
  assert.equal(
    await hit.count(),
    1,
    "expected exactly one isolated search result",
  );
  await hit.click();
  await exact(marker).waitFor();
  const second = await send(prompts[1]);
  assert.equal(
    second.threadId,
    first.threadId,
    "follow-up created a different thread",
  );
  await exact(followup).waitFor({ timeout });
  await verify(second.headers, first.threadId, [marker, followup]);
  console.log(
    "Reload, resume and contextual follow-up confirmed on the same thread",
  );

  await page.reload();
  await box.fill("/resume " + marker);
  await box.press("Enter");
  await hit.click();
  await exact(marker).waitFor();
  await exact(followup).waitFor();
  console.log("Both replies visible from history after the second reload");
}
