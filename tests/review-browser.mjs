import { execFileSync } from "node:child_process";
import { localBrowser } from "./local-browser.mjs";
import { createServer } from "node:http";
import { readFile, writeFile, glob } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";
const requests = [];
const model = createServer(async (req, res) => {
  if (req.url !== "/v1/responses") {
    res.writeHead(404).end();
    return;
  }
  let body = "";
  for await (const c of req) body += c;
  const n = requests.push(JSON.parse(body));
  const id = "resp_" + n;
  const item = {
    type: "message",
    role: "assistant",
    id: "msg_" + n,
    status: "completed",
    content: [
      {
        type: "output_text",
        text: JSON.stringify({
          findings: [],
          overall_correctness: "patch is correct",
          overall_explanation: "Review result marker " + n,
          overall_confidence_score: 0.8,
        }),
      },
    ],
  };
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  for (const e of [
    { type: "response.created", response: { id } },
    { type: "response.output_item.done", output_index: 0, item },
    { type: "response.completed", response: { id, status: "completed" } },
  ])
    res.write("data: " + JSON.stringify(e) + "\n\n");
  res.end();
});
await new Promise((resolve) => model.listen(0, "127.0.0.1", resolve));
try {
  await localBrowser(
    async ({ page, cwd, home, l }) => {
      const git = (...args) =>
        execFileSync("git", args, {
          cwd,
          env: { HOME: join(cwd, ".."), PATH: process.env.PATH },
        });
      git("init", "-q");
      for (let i = 0; i < 30; i++)
        git(
          "-c",
          "user.name=Test",
          "-c",
          "user.email=test@example.invalid",
          "commit",
          "--allow-empty",
          "-qm",
          "older change " + i,
        );
      await writeFile(join(cwd, "example.txt"), "initial");
      git("add", "example.txt");
      git(
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.invalid",
        "commit",
        "-qm",
        "base",
      );
      const base = git("rev-parse", "HEAD").toString().trim();
      git("branch", "review-base", base);
      git("branch", "feature/" + "long-name-".repeat(14), base);
      await writeFile(join(cwd, "example.txt"), "committed change");
      git("add", "example.txt");
      git(
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.invalid",
        "commit",
        "-qm",
        "target commit " + "long subject ".repeat(12),
      );
      const head = git("rev-parse", "HEAD").toString().trim();
      await writeFile(join(cwd, "example.txt"), "changed");
      const box = page.getByLabel("消息", { exact: true });
      await page.getByTitle("工作树与环境").waitFor();
      await box.fill("/review Check formatting only");
      await l("#slash-review").waitFor();
      await box.press("Enter");
      assert.equal(
        await page.getByLabel("审查要求", { exact: true }).inputValue(),
        "Check formatting only",
      );
      const mode = (name) => page.getByRole("radio", { name, exact: true });
      await mode("未提交改动").check();
      await mode("自定义审查要求").check();
      assert.equal(
        await page.getByLabel("审查要求", { exact: true }).inputValue(),
        "Check formatting only",
      );
      assert.equal(requests.length, 0);
      await page.getByText("开始审查", { exact: true }).click();
      await l(".scroll")
        .getByText(/Review result marker/)
        .first()
        .waitFor({ timeout: 15000 });
      await l(".execution").waitFor({ state: "hidden", timeout: 5000 });
      await l(".scroll article")
        .filter({ hasText: "Review result marker" })
        .first()
        .waitFor();
      assert.equal(
        await l(".scroll article")
          .filter({ hasText: "Review result marker" })
          .count(),
        1,
      );
      assert(
        requests.some((r) =>
          JSON.stringify(r.input).includes("Check formatting only"),
        ),
      );
      assert.equal(await readFile(join(cwd, "example.txt"), "utf8"), "changed");
      const trigger = page.getByRole("button", {
        name: "开始审查",
        exact: true,
      });
      const dialog = page.getByRole("dialog", {
        name: "代码审查",
        exact: true,
      });
      const options = (name) =>
        dialog.getByRole("button", { name, exact: true });
      async function open(type) {
        await box.fill("/review");
        await box.press("Enter");
        if (type !== "uncommitted")
          await mode(type === "commit" ? "指定提交" : "对比基准分支").check();
      }
      const search = dialog.getByRole("combobox");
      async function pick(label, query) {
        await options(label).click();
        await search.fill(query);
        await search.press("Enter");
        await search.waitFor({ state: "hidden" });
      }
      async function checkLayout(name) {
        assert(
          await dialog.evaluate((el) =>
            [el, ...el.querySelectorAll(".review-body, :popover-open")].every(
              (node) => node.scrollWidth <= node.clientWidth + 1,
            ),
          ),
        );
        if (process.env.REVIEW_SCREENSHOTS)
          await page.screenshot({
            animations: "disabled",
            path: join(process.env.REVIEW_SCREENSHOTS, name + ".png"),
          });
      }
      async function submit(nativeInput, expectedTarget) {
        const before = requests.length;
        const received = page.waitForResponse(
          (r) =>
            r.url().endsWith("/api/v1/action") &&
            r.request().postDataJSON()?.op === "review",
        );
        await trigger.click();
        const res = await received;
        const body = res.request().postDataJSON();
        const response = await res.json();
        assert.equal(res.status(), 200, JSON.stringify(response));
        assert(!response.failure, response.failure);
        assert.deepEqual(body.reviewTarget, expectedTarget);
        assert.equal(body.threadId, undefined);
        await l(".scroll")
          .getByText("Review result marker " + (before + 1), { exact: false })
          .first()
          .waitFor();
        await l(".execution").waitFor({ state: "hidden" });
        assert.equal(requests.length, before + 1);
        assert.match(JSON.stringify(requests.at(-1).input), nativeInput);
      }
      await open("uncommitted");
      await page.evaluate(
        () => (document.documentElement.dataset.theme = "light"),
      );
      await checkLayout("light");
      await options("取消").click();
      await dialog.waitFor({ state: "hidden" });
      assert.equal(requests.length, 1);
      await open("uncommitted");
      await mode("未提交改动").press("ArrowDown");
      await options("基准分支").click();
      await search.fill("missing-branch");
      await dialog.getByText("没有匹配的结果").waitFor();
      await search.fill("feature/");
      await checkLayout("branch");
      await search.press("Escape");
      await search.waitFor({ state: "hidden" });
      assert(
        await options("基准分支").evaluate(
          (el) => el === document.activeElement,
        ),
      );
      await pick("基准分支", "review-base");
      git("branch", "-f", "review-base", head);
      await trigger.click();
      await dialog.getByText(/审查分支或当前 HEAD 已变化/).waitFor();
      assert.equal(requests.length, 1);
      git("branch", "-f", "review-base", base);
      // The conflict invalidates the selected ref automatically. Reopen
      // after the second external branch move to take another live snapshot.
      await page.keyboard.press("Escape");
      await open("baseBranch");
      await pick("基准分支", "review-base");
      await submit(/review-base/, {
        type: "baseBranch",
        ref: "refs/heads/review-base",
        tip: base,
        head,
      });

      await open("commit");
      const hashInput = page.getByLabel("完整提交 ID", { exact: true });
      await hashInput.fill("xyz");
      assert(await trigger.isDisabled());
      await page.setViewportSize({ width: 375, height: 700 });
      await page.evaluate(
        () => (document.documentElement.dataset.theme = "dark"),
      );
      await options("选择提交").click();
      await search.fill("older change 0");
      await dialog.getByText("没有匹配的结果").waitFor();
      await options("加载更多提交").click();
      await dialog.getByRole("option", { name: /older change 0/ }).click();
      await pick("提交来源分支", "review-base");
      assert.equal(await hashInput.inputValue(), "");
      await pick("提交来源分支", "HEAD");
      await options("选择提交").click();
      await search.fill("target commit");
      await dialog.getByRole("option", { name: /target commit/ }).waitFor();
      await checkLayout("mobile");
      await search.press("Escape");
      await page.setViewportSize({ width: 1280, height: 800 });
      await hashInput.fill("0".repeat(40));
      await trigger.click();
      await dialog
        .getByText("当前仓库中没有此审查提交", { exact: true })
        .waitFor();
      assert.equal(requests.length, 2);
      await pick("选择提交", head.slice(0, 10));
      assert.equal(await hashInput.inputValue(), head);
      await submit(new RegExp(head), { type: "commit", sha: head });
      await open("uncommitted");
      await submit(
        /current code changes \(staged, unstaged, and untracked files\)/i,
        undefined,
      );

      let readOnlyReviews = 0;
      for await (const file of glob("sessions/**/*.jsonl", { cwd: home })) {
        const rows = (await readFile(join(home, file), "utf8"))
          .trim()
          .split("\n")
          .map(JSON.parse);
        for (const row of rows.filter((r) => r.type === "turn_context")) {
          assert.equal(row.payload.sandbox_policy.type, "read-only");
          readOnlyReviews++;
        }
      }
      assert(
        readOnlyReviews >= 4,
        "Native review turns must be recorded under read-only sandbox",
      );
      assert.equal(git("rev-parse", "HEAD").toString().trim(), head);
      assert.equal(git("rev-parse", "review-base").toString().trim(), base);
      assert.equal(await readFile(join(cwd, "example.txt"), "utf8"), "changed");
      console.log(
        "CLI native review/start: all four targets, stale refs and unknown commits, read-only sandbox and unchanged Git tree OK",
      );
    },
    async ({ home }) =>
      writeFile(
        join(home, "config.toml"),
        `model_provider = "offline"
model = "m0-offline"
sandbox_mode = "workspace-write"
approval_policy = "on-request"
[model_providers.offline]
name = "Loopback"
base_url = "http://127.0.0.1:${model.address().port}/v1"
wire_api = "responses"
request_max_retries = 0
stream_max_retries = 0
`,
        { mode: 0o600 },
      ),
  );
} finally {
  model.close();
}
