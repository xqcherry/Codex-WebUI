import { checkLayout } from "./command-layout.mjs";
// Real installed CLI and browser. The loopback model only records wire tiers.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { codexLauncher } from "../apps/bff/compat.mts";
import { localBrowser } from "./local-browser.mjs";
import { pickChoice } from "./choice-menu.mjs";

const calls = [];
const server = createServer(async (req, res) => {
  if (req.url !== "/v1/responses" || req.method !== "POST") {
    res.writeHead(404).end();
    return;
  }
  const payload = JSON.parse(
    Buffer.concat(await Array.fromAsync(req)).toString(),
  );
  const n = calls.push(payload),
    id = "fast_" + n;
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  for (const event of [
    { type: "response.created", response: { id } },
    {
      type: "response.output_item.done",
      output_index: 0,
      item: {
        type: "message",
        role: "assistant",
        id: "msg_" + n,
        status: "completed",
        content: [{ type: "output_text", text: "fast-fixture-" + n }],
      },
    },
    { type: "response.completed", response: { id, status: "completed" } },
  ])
    res.write("data: " + JSON.stringify(event) + "\n\n");
  res.end();
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const launcher = await codexLauncher();
let supported, unsupported;
try {
  await localBrowser(
    async ({ page, l, home, cwd }) => {
      const box = page.getByLabel("消息", { exact: true });
      const button = (name) => page.getByRole("button", { name, exact: true });
      const modal = page.getByRole("dialog", { name: "服务档位", exact: true });
      const trigger = l(".editor").getByRole("button", {
        name: "服务档位",
        exact: true,
      });
      const config = join(home, "config.toml");
      const original = await readFile(config, "utf8");
      async function send(text, result, slug = supported.slug) {
        const n = calls.length;
        await box.fill(text);
        await box.press("Enter");
        await l(".scroll article")
          .getByText("fast-fixture-" + (n + 1), { exact: true })
          .first()
          .waitFor();
        await l(".execution").waitFor({ state: "hidden" });
        assert.equal(calls.length, n + 1);
        assert.equal(calls[n].model, slug);
        assert.equal(calls[n].service_tier ?? null, result);
      }
      async function chooseSpeed(label) {
        if (await trigger.isVisible()) await trigger.click();
        else {
          await box.fill("/fast");
          await box.press("Enter");
        }
        await modal.getByRole("button", { name: label, exact: true }).click();
        if (label === "沿用 CLI")
          assert.equal(await hint.innerText(), "使用 CLI 默认设置 · 快速");
        await modal.getByRole("button", { name: "应用到当前对话" }).click();
      }
      await box.waitFor();
      await trigger.waitFor();
      assert.equal(await trigger.getAttribute("data-fast"), "false");
      await page.setViewportSize({ width: 360, height: 700 });
      assert(await trigger.locator("svg").isVisible());
      assert.equal(await trigger.locator("svg").getAttribute("fill"), "none");
      assert(
        await trigger.evaluate((el) => {
          const model = el.parentElement
            .querySelector(".model-control")
            .getBoundingClientRect();
          const icon = el.getBoundingClientRect();
          const footer = el.closest("footer");
          const center = (selector) => {
            const rect = footer.querySelector(selector).getBoundingClientRect();
            return rect.y + rect.height / 2;
          };
          return (
            Math.abs(center(".permission-trigger") - center(".round")) < 2 &&
            Math.abs(center(".plan-toggle") - center(".round")) < 2 &&
            footer.scrollWidth <= footer.clientWidth &&
            Math.abs(model.y + model.height / 2 - icon.y - icon.height / 2) <
              2 &&
            icon.left >= model.right - 1 &&
            icon.right <= innerWidth
          );
        }),
      );
      await trigger.click();
      await modal.waitFor();
      await page.keyboard.press("Escape");
      await page.setViewportSize({ width: 1280, height: 800 });
      async function openFast(expected) {
        await box.fill("/fast");
        await box.press("Enter");
        await modal.waitFor();
        assert.equal(
          await modal.locator('[aria-pressed="true"]').innerText(),
          expected,
        );
      }
      await openFast("沿用 CLI");
      await modal.getByRole("button", { name: "快速", exact: true }).click();
      const nativeHint = supported.service_tiers.find(
        (t) => t.id === "priority",
      ).description;
      const translated = {
        "2x speed, increased usage": "2 倍速度，用量增加",
        "1.5x speed, increased usage": "1.5 倍速度，用量增加",
        "1.5x speed": "1.5 倍速度",
      };
      const hint = modal.locator(".speed-hint span:visible");
      await hint.waitFor();
      assert.equal(
        await hint.innerText(),
        translated[nativeHint] || nativeHint || "快速模式会增加用量",
      );
      await modal.evaluate((el) =>
        Promise.all(el.getAnimations().map((a) => a.finished)),
      );
      await checkLayout(page, modal, "fast", ["快速", "标准", "沿用 CLI"]);
      const frame = await modal.boundingBox();
      await modal.getByRole("button", { name: "标准", exact: true }).click();
      assert.equal(await hint.innerText(), "标准速度，常规用量");
      assert.deepEqual(await modal.boundingBox(), frame);
      await modal.getByRole("button", { name: "沿用 CLI" }).click();
      assert.equal(await hint.innerText(), "使用 CLI 默认设置 · 标准");
      assert.deepEqual(await modal.boundingBox(), frame);
      await modal.getByRole("button", { name: "快速", exact: true }).click();
      await modal.getByRole("button", { name: "应用到当前对话" }).click();
      await trigger.waitFor();
      assert.equal(
        await trigger.locator("svg").getAttribute("fill"),
        "currentColor",
      );
      await send("turn with fast", "priority");
      await openFast("快速");
      await modal.getByRole("button", { name: "标准", exact: true }).click();
      await page.keyboard.press("Escape");
      await openFast("快速");
      await page.keyboard.press("Escape");
      await chooseSpeed("标准");
      await openFast("标准");
      await page.keyboard.press("Escape");
      await trigger.waitFor();
      assert.equal(await trigger.getAttribute("data-fast"), "false");
      await send("turn with standard", null);
      await chooseSpeed("快速");
      const catalog = l(".editor .model-control");
      const picker = page.getByRole("dialog", {
        name: "模型与推理强度",
        exact: true,
      });
      const selectModel = async (m) => {
        await catalog.click();
        await picker
          .getByRole("button", { name: "选择模型", exact: true })
          .click();
        await picker
          .getByRole("button", { name: m.display_name, exact: true })
          .click();
        await page.keyboard.press("Escape");
      };
      await selectModel(unsupported);
      const before = calls.length;
      await box.fill("must not silently fall back");
      await box.press("Enter");
      await page.getByText("所选模型不支持快速档位", { exact: true }).waitFor();
      assert.equal(calls.length, before);
      await chooseSpeed("标准");
      assert.equal(await trigger.count(), 0);
      await send("unsupported can still run standard", null, unsupported.slug);
      await selectModel(supported);
      assert.equal(await readFile(config, "utf8"), original);

      // Persist via the same explicit preview/confirm path as other defaults.
      await box.fill("/fast");
      await box.press("Enter");
      await modal
        .getByRole("button", { name: "设置 CLI 默认档位", exact: true })
        .click();
      const field = button("默认 服务档位");
      const panel = l(".defaultsPanel");
      async function saveTier(key, effectiveLabel) {
        await pickChoice(page, field, { key });
        await button("预览更改").click();
        await panel.getByText("确认默认设置", { exact: true }).waitFor();
        await button("确认保存").click();
        await panel
          .getByText("生效：" + effectiveLabel, { exact: true })
          .waitFor();
      }
      await saveTier("set:fast", "快速");
      assert.match(await readFile(config, "utf8"), /service_tier = "fast"/);
      await button("当前项目").click();
      await saveTier("set:default", "标准");
      assert.match(
        await readFile(join(cwd, ".codex/config.toml"), "utf8"),
        /service_tier = "default"/,
      );
      await saveTier("clear", "快速");
      await page.keyboard.press("Escape");
      await chooseSpeed("沿用 CLI");
      await send("existing conversation inherits fast", "priority");
      await page.keyboard.press("Control+Shift+o");
      await openFast("沿用 CLI");
      assert.equal(await hint.innerText(), "使用 CLI 默认设置 · 快速");
      await page.keyboard.press("Escape");
      await send("new conversation inherits fast", "priority");
      await page.evaluate(() => localStorage.setItem("webui-language", "en"));
      await page.reload();
      await l(".project-context button").first().click();
      await l(".project-picker")
        .getByRole("button", { name: "project", exact: true })
        .click();
      const en = page.getByLabel("Message", { exact: true });
      const dialog = l("dialog[open]");
      await en.fill("/fast");
      await l("#slash-fast").waitFor();
      await en.press("Enter");
      await dialog
        .getByRole("button", { name: "Standard", exact: true })
        .waitFor();
      await checkLayout(page, dialog, "fast-en", [
        "Fast",
        "Use CLI settings",
        "Standard",
      ]);
      assert.equal(
        await dialog.locator(".speed-hint span:visible").innerText(),
        "Standard speed, regular usage",
      );
      await page.keyboard.press("Escape");
      await en.fill("/status");
      await en.press("Enter");
      await dialog.locator(".status-summary").waitFor();
      await checkLayout(page, dialog, "status-en", [
        "Overview",
        "Configuration",
        "Session",
      ]);
      console.log(
        "Fast: per-conversation switch, unsupported model rejection, global default, project override and clear, native request tiers OK",
      );
    },
    async ({ cwd, root, home }) => {
      const env = { PATH: process.env.PATH, HOME: root, CODEX_HOME: home };
      execFileSync("git", ["init", "-q", cwd], { env });
      const bundled = JSON.parse(
        execFileSync(launcher, ["debug", "models", "--bundled"], {
          env,
          encoding: "utf8",
        }),
      );
      const models = bundled.models.filter(
        (m) =>
          m.visibility === "list" &&
          m.service_tiers?.some((t) => t.id === "priority"),
      );
      [supported, unsupported] = models;
      assert(supported && unsupported);
      unsupported.service_tiers = [];
      unsupported.additional_speed_tiers = [];
      unsupported.default_service_tier = null;
      const catalog = join(home, "models.json");
      await writeFile(catalog, JSON.stringify(bundled));
      await writeFile(
        join(home, "config.toml"),
        `
model = ${JSON.stringify(supported.slug)}
model_provider = "fixture"
model_catalog_json = ${JSON.stringify(catalog)}
service_tier = "default"
[projects.${JSON.stringify(cwd)}]
trust_level = "trusted"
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
} finally {
  server.close();
}
