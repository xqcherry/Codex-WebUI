import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { localBrowser } from "./local-browser.mjs";

let modelRequest;
const server = createServer(async (req, res) => {
  if (req.method !== "POST" || req.url !== "/v1/responses")
    return res.writeHead(404).end();
  let body = "";
  for await (const chunk of req) body += chunk;
  modelRequest = JSON.parse(body);
  const id = "resp_picker";
  res.writeHead(200, { "content-type": "text/event-stream" });
  for (const event of [
    { type: "response.created", response: { id } },
    {
      type: "response.output_item.done",
      output_index: 0,
      item: {
        type: "message",
        role: "assistant",
        id: "msg_picker",
        status: "completed",
        content: [{ type: "output_text", text: "model-picker-reply" }],
      },
    },
    { type: "response.completed", response: { id, status: "completed" } },
  ])
    res.write("data: " + JSON.stringify(event) + "\n\n");
  res.end();
});
await once(server.listen(0, "127.0.0.1"), "listening");
try {
  await localBrowser(
    async ({ page }) => {
      const data = page.waitForResponse(
        (r) => r.url().endsWith("/api/v1/models") && r.ok(),
      );
      await page.reload();
      const models = await (await data).json();
      await page.locator(".project-context button").first().click();
      await page
        .locator(".project-picker")
        .getByRole("button", { name: "project", exact: true })
        .click();
      const candidate = models.find((m) => m.efforts.length > 1 && !m.default);
      assert(
        candidate,
        "CLI model catalog has no alternate model with multiple efforts",
      );

      const capsule = page.locator(".editor .model-control");
      const popover = page.getByRole("dialog", {
        name: "模型与推理强度",
        exact: true,
      });
      const composer = page.getByLabel("消息", { exact: true });
      await composer.fill("/model");
      await composer.press("Enter");
      await popover.waitFor();
      const heading = popover.locator(".model-name");
      await heading.waitFor();
      assert.equal(
        await heading.evaluate((el) => getComputedStyle(el).outlineStyle),
        "none",
      );
      await page.keyboard.press("Escape");
      await capsule.click();
      await popover.waitFor();
      if (process.env.MODEL_PICKER_BASELINE === "1") {
        await popover.getByRole("button", { name: "应用到输入框" }).waitFor();
        assert.equal(await popover.getByRole("slider").count(), 0);
        console.log("Previous model dialog with Apply button restored");
        return;
      }
      assert((await popover.boundingBox()).y < (await capsule.boundingBox()).y);
      assert.equal(await popover.locator(".models").count(), 0);
      if (process.env.PICKER_SHOTS)
        await popover.screenshot({ path: "/tmp/cw-rail.png" });
      await popover.getByRole("button", { name: "选择模型" }).click();
      await popover.getByText("推荐模型集").waitFor();
      if (process.env.PICKER_SHOTS)
        await popover.screenshot({ path: "/tmp/cw-list.png" });
      await popover
        .getByLabel("搜索模型", { exact: true })
        .fill(candidate.model);
      await popover
        .getByRole("button", { name: candidate.label, exact: true })
        .click();
      assert.match(
        await capsule.innerText(),
        new RegExp(candidate.label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
      );
      const slider = popover.getByRole("slider", { name: "推理强度" });
      assert.equal(
        await slider.getAttribute("max"),
        String(candidate.efforts.length - 1),
      );
      const effort = candidate.efforts[0];
      await slider.focus();
      await slider.press("End");
      // Showing Reset changes the anchored popover's height. Use the final
      // painted track position, not a box from before ResizeObserver runs.
      await slider.hover({ trial: true });
      const track = await slider.boundingBox();
      const y = track.y + track.height / 2;
      await page.mouse.move(track.x + track.width - 8, y);
      await page.mouse.down();
      await page.mouse.move(track.x + 8, y, { steps: 5 });
      await page.mouse.up();
      assert.equal(await slider.inputValue(), "0");
      await slider.press("End");
      await slider.press("Home");
      assert.equal(await slider.inputValue(), "0");
      await page.keyboard.press("Escape");
      await popover.waitFor({ state: "hidden" });
      assert.equal(
        await capsule.evaluate((el) => document.activeElement === el),
        true,
      );

      await page.keyboard.press("Control+Shift+M");
      await popover.waitFor();
      await page.mouse.click(3, 3);
      await popover.waitFor({ state: "hidden" });

      const editor = page.getByLabel("消息", { exact: true });
      const partialModelId = candidate.model.slice(0, -1);
      await editor.fill("/model " + partialModelId);
      await editor.press("Enter");
      await popover
        .getByRole("button", { name: candidate.label, exact: true })
        .waitFor();
      assert.equal(
        await popover.getByLabel("搜索模型").inputValue(),
        partialModelId,
      );
      await page.keyboard.press("Escape");
      await popover.waitFor({ state: "hidden" });

      await page.getByRole("button", { name: /^设置/ }).click();
      await page.locator(".model-settings-control").click();
      await popover.getByRole("slider", { name: "推理强度" }).waitFor();
      await page.keyboard.press("Escape");
      await popover.waitFor({ state: "hidden" });
      await page.keyboard.press("Escape");

      await page.setViewportSize({ width: 390, height: 700 });
      await capsule.click();
      await popover.waitFor();
      const rect = await popover.boundingBox();
      assert(
        rect.x >= 0 &&
          rect.y >= 0 &&
          rect.x + rect.width <= 390 &&
          rect.y + rect.height <= 700,
      );
      await page.keyboard.press("Escape");
      await popover.waitFor({ state: "hidden" });

      await page
        .getByLabel("消息", { exact: true })
        .fill("Verify the model picker.");
      const request = page.waitForRequest(
        (r) =>
          r.url().endsWith("/api/v1/action") && r.postDataJSON()?.op === "send",
      );
      await page.getByTitle("发送", { exact: true }).click();
      const action = (await request).postDataJSON();
      assert.equal(action.model, candidate.model);
      assert.equal(action.effort, effort);
      await page.getByText("model-picker-reply", { exact: true }).waitFor();
      assert.equal(modelRequest.model, candidate.model);
      assert.equal(modelRequest.reasoning.effort, effort);
      console.log(
        "Composer, shortcut, settings, narrow viewport, and loopback model and effort verified",
      );
    },
    async ({ home }) => {
      await writeFile(
        join(home, "config.toml"),
        `
model_provider = "offline"
[model_providers.offline]
name = "Isolated model"
base_url = "http://127.0.0.1:${server.address().port}/v1"
wire_api = "responses"
request_max_retries = 0
stream_max_retries = 0
`,
      );
    },
  );
} finally {
  server.close();
}
