// Isolated real CLI and BFF; only the loopback model response is synthetic.
import { chineseUI } from "./chinese-ui.mjs";
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import {
  mkdtemp,
  mkdir,
  rm,
  readFile,
  writeFile,
  glob,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { codexLauncher } from "../apps/bff/compat.mts";

import {
  initialOptions,
  isReadOnlySelection,
  planMode,
} from "../apps/web/src/turn-options.ts";

// bare plan toggles, prompts always enter plan
{
  assert.equal(planMode(initialOptions.mode, ""), "plan");
  assert.equal(planMode("plan", ""), "default");
  for (const mode of ["default", "plan"])
    assert.equal(planMode(mode, "preserve prompt"), "plan");
}

// compact respects legacy, native and preset read-only selections
{
  assert(!isReadOnlySelection(initialOptions));
  assert(isReadOnlySelection({ ...initialOptions, readOnly: true }));
  assert(
    isReadOnlySelection({
      ...initialOptions,
      permission: { kind: "readOnly" },
    }),
  );
  for (const profile of [":read-only", ":workspace"]) {
    const permission = {
      kind: "command",
      confirmed: true,
      settings: { profile, policy: "on-request", reviewer: "user" },
    };
    assert.equal(
      isReadOnlySelection({ ...initialOptions, permission }),
      profile === ":read-only",
    );
  }
}

const root = await mkdtemp(join(tmpdir(), "webui-modes-"));
const cwd = join(root, "project"),
  home = join(root, ".codex");
const requests = [];
let hold;
const model = createServer(async (req, res) => {
  if (req.url !== "/v1/responses") {
    res.writeHead(404).end();
    return;
  }
  let body = "";
  for await (const chunk of req) body += chunk;
  const payload = JSON.parse(body);
  const n = requests.push(payload);
  if (hold) await hold.promise;
  const id = "resp_" + n;
  const item =
    n === 1
      ? {
          type: "function_call",
          name: "request_user_input",
          id: "fc_1",
          call_id: "choice_1",
          status: "completed",
          arguments: JSON.stringify({
            questions: [
              {
                id: "format",
                header: "格式",
                question: "选择输出格式",
                options: [
                  { label: "表格", description: "按字段排列" },
                  { label: "列表", description: "按条目排列" },
                ],
              },
            ],
          }),
        }
      : n === 2 || n === 3
        ? {
            type: "function_call",
            name: "exec_command",
            call_id: "review_" + n,
            id: "fc_" + n,
            status: "completed",
            arguments: JSON.stringify({
              cmd: "printf approval-" + n,
              sandbox_permissions: "require_escalated",
              justification: "验证按钮 " + n,
            }),
          }
        : {
            type: "message",
            role: "assistant",
            id: "msg_" + n,
            status: "completed",
            content: [{ type: "output_text", text: "mode-reply-" + n }],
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
let child, browser;
try {
  await mkdir(cwd);
  await writeFile(join(cwd, "说明.txt"), "sample");
  const skill = join(home, "skills", "inspect-note");
  await mkdir(skill, { recursive: true, mode: 0o700 });
  await writeFile(
    join(skill, "SKILL.md"),
    "---\nname: inspect-note\ndescription: Inspect a note\n---\nReport the note marker: isolated-skill-proof",
  );
  model.listen(0, "127.0.0.1");
  await once(model, "listening");
  await writeFile(
    join(home, "config.toml"),
    `model_provider = "offline"
model = "m0-offline"
default_permissions = ":workspace"
approval_policy = "on-request"
[permissions.fixture]
extends = ":read-only"
description = "Fixture profile"
[model_providers.offline]
name = "Loopback"
base_url = "http://127.0.0.1:${model.address().port}/v1"
wire_api = "responses"
request_max_retries = 0
stream_max_retries = 0
`,
  );
  const reserved = createServer().listen(0, "127.0.0.1");
  await once(reserved, "listening");
  const env = {
    HOME: root,
    CODEX_HOME: home,
    PATH: process.env.PATH,
    LANG: "C.UTF-8",
    CODEX_BIN: await codexLauncher(),
    PORT: String(reserved.address().port),
  };
  reserved.close();
  await once(reserved, "close");
  child = spawn(process.execPath, ["apps/bff/main.mts"], {
    env,
    stdio: ["ignore", "pipe", "inherit"],
  });
  await once(child.stdout, "data", { signal: AbortSignal.timeout(12000) });
  const [url, code] = execFileSync(process.execPath, ["apps/bff/open.mts"], {
    env,
    encoding: "utf8",
  })
    .trim()
    .split("\n");
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
  const page = await browser.newPage();
  page.setDefaultTimeout(9000);
  const l = (s) => page.locator(s);
  const box = page.getByLabel("消息", { exact: true });
  try {
    const catalog = page.waitForResponse(
      (r) => r.url().endsWith("/api/v1/models") && r.ok(),
    );
    await chineseUI(page);
    await page.goto(url);
    await l("form input").fill(code.split("：")[1]);
    await l("form button").click();
    await page.getByTitle("添加项目", { exact: true }).click();
    await page.getByText("手动输入路径", { exact: true }).click();
    await page.getByLabel("本机目录", { exact: true }).fill(cwd);
    await l(".projectForm button.solid").click();
    await page.getByText("确认并添加").click();
    await l(".projectForm").waitFor({ state: "detached" });
    await l(".model-control").click();
    await l(".model-name").click();
    const candidate = (await (await catalog).json()).find(
      (m) => m.efforts.includes("low") && m.efforts.length > 1,
    );
    assert(candidate);
    const modelId = candidate.model;
    await l(".models")
      .getByRole("button", { name: candidate.label, exact: true })
      .click();
    const slider = page.getByRole("slider", { name: "推理强度" });
    await slider.press("End");
    await slider.press("Home");
    for (let i = 0; i < candidate.efforts.indexOf("low"); i++)
      await slider.press("ArrowRight");
    await page.keyboard.press("Escape");
    await box.fill("/plan");
    await box.press("Enter");
    await page.getByRole("button", { name: "Plan 模式", pressed: true }).waitFor();
    await page.getByRole("button", { name: "权限", exact: true }).click();
    await page.getByRole("button", { name: "仅限只读", exact: true }).click();
    await box.fill("请规划 @说明");
    await l("#references").getByText("说明.txt").click();
    await box.pressSequentially("$inspect");
    await l("#references").getByText("inspect-note").click();
    await box.press("Enter");
    await l(".execution").getByText("等待你的回答").waitFor();
    await page.getByRole("button", { name: /表格 · 按字段排列/ }).click();
    await page.getByRole("button", { name: "提交", exact: true }).click();
    await page.getByText("验证按钮 2", { exact: false }).first().waitFor();
    await l(".execution").getByText("等待你的确认").waitFor();
    await page.getByRole("button", { name: "拒绝", exact: true }).click();
    await page.getByText("验证按钮 3", { exact: false }).first().waitFor();
    await page.getByRole("button", { name: "仅允许一次", exact: true }).click();
    await l(".scroll article")
      .filter({ hasText: "mode-reply-" })
      .first()
      .waitFor();
    await l(".execution").waitFor({ state: "hidden" });
    assert(
      requests.some(
        (r) =>
          JSON.stringify(r.input).includes("isolated-skill-proof") &&
          JSON.stringify(r.input).includes("@说明.txt"),
      ),
    );
    assert(
      requests.some(({ input }) =>
        input.some(
          (part) =>
            part.type === "function_call_output" &&
            part.call_id === "choice_1" &&
            JSON.stringify(part.output).includes("表格"),
        ),
      ),
    );
    const result = (n) =>
      requests
        .flatMap((r) => r.input)
        .find(
          (p) =>
            p.type === "function_call_output" && p.call_id === "review_" + n,
        )?.output;
    assert.match(result(2), /reject|declin/i);
    assert.match(result(3), /approval-3/);
    console.log("native Plan question, command denial and single approval OK");
    await box.fill("/plan");
    await box.press("Enter");
    await page.getByRole("button", { name: "Plan 模式", pressed: false }).waitFor();
    await box.fill("普通追问");
    await box.press("Enter");
    await l(".scroll article")
      .filter({ hasText: "mode-reply-" })
      .nth(1)
      .waitFor();
    await l(".execution").waitFor({ state: "hidden" });
    await box.fill("保留草稿");
    await box.evaluate((el) => el.setSelectionRange(1, 3));
    await box.press("Control+ArrowUp");
    assert.equal(await box.inputValue(), "普通追问");
    await box.press("Control+ArrowUp");
    assert.match(await box.inputValue(), /@说明.txt/);
    assert.equal(await l(".chips button").count(), 0);
    await box.press("Control+ArrowDown");
    await box.press("Control+ArrowDown");
    assert.equal(await box.inputValue(), "保留草稿");
    assert.deepEqual(
      await box.evaluate((el) => [el.selectionStart, el.selectionEnd]),
      [1, 3],
    );
    await box.fill("/history");
    await box.press("Enter");
    await l(".input-history button").filter({ hasText: "普通追问" }).click();
    assert.equal(await box.inputValue(), "普通追问");
    await box.fill("压缩时保留此草稿");
    await page.getByTitle("对话操作", { exact: true }).click();
    await page.getByRole("menuitem", { name: "压缩上下文" }).click();
    await page.getByText("开始压缩", { exact: true }).click();
    await page.getByText("已压缩上下文", { exact: true }).first().waitFor();
    assert.equal(await box.inputValue(), "压缩时保留此草稿");
    assert(!JSON.stringify(requests).includes("压缩时保留此草稿"));
    console.log("compact via native RPC, draft retained OK");
    const enqueue = async (text) => {
      await box.fill(text);
      await page.getByRole("button", { name: "加入队列" }).click();
      await l(".message-queue").getByText(text, { exact: true }).waitFor();
    };
    const resume = () => {
      hold.resolve();
      hold = undefined;
    };
    await l(".execution").waitFor({ state: "hidden" });
    const start = requests.length;
    hold = Promise.withResolvers();
    await box.fill("第一轮");
    await box.press("Enter");
    await enqueue("等待执行");
    await page.reload();
    await page.getByText("project", { exact: true }).first().click();
    await l(".thread").first().click();
    await l(".message-queue").getByText("等待执行").waitFor();
    await enqueue("撤销这条");
    const removed = l(".message-queue > div").filter({ hasText: "撤销这条" });
    await removed.getByText("移除").click();
    await removed.waitFor({ state: "hidden" });
    resume();
    await l(".scroll article")
      .filter({ hasText: "mode-reply-" + (start + 2) })
      .first()
      .waitFor();
    await l(".execution").waitFor({ state: "hidden" });
    assert.equal(requests.length, start + 2);
    assert(JSON.stringify(requests.at(-1).input).includes("等待执行"));
    assert(!JSON.stringify(requests).includes("撤销这条"));
    console.log("native queue auto drain and remove OK");
    hold = Promise.withResolvers();
    await box.fill("中断这一轮");
    await box.press("Enter");
    await enqueue("手动继续");
    await page.getByTitle("停止", { exact: true }).click();
    const next = page.getByText("继续队列", { exact: true });
    await next.waitFor();
    resume();
    await box.fill("保留未发送文本");
    await next.click();
    await l(".scroll article")
      .filter({ hasText: "mode-reply-" + (start + 4) })
      .first()
      .waitFor();
    assert.equal(await box.inputValue(), "保留未发送文本");
    assert(JSON.stringify(requests.at(-1).input).includes("手动继续"));
    assert.equal(requests.length, start + 4);
    console.log("native queue pause and continue OK");
    await page.keyboard.press("Control+Shift+o");
    await box.press("Control+ArrowUp");
    assert.equal(await box.inputValue(), "");
    assert(
      !JSON.stringify(
        await page.evaluate(() => [localStorage, sessionStorage]),
      ).includes("普通追问"),
    );
    console.log("history isolation, draft and selection restore OK");
    const contexts = [];
    for await (const file of glob("sessions/**/*.jsonl", { cwd: home })) {
      const entries = (await readFile(join(home, file), "utf8"))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      contexts.push(
        ...entries
          .filter((r) => r.type === "turn_context")
          .map((r) => r.payload),
      );
    }
    assert.deepEqual(
      contexts.slice(0, 3).map((c) => c.collaboration_mode.mode),
      ["plan", "default", "default"],
    );
    assert(contexts.every((c) => c.sandbox_policy.type === "read-only"));
    assert(
      contexts
        .slice(0, 3)
        .every((c) => c.model === modelId && c.effort === "low"),
    );
    console.log("Chat and compact turns used", modelId, "low");
    console.log(
      "CLI Plan → default, read-only override, path and skill input OK",
    );
    const menu = async (name) => {
      await page.getByTitle("对话操作", { exact: true }).click();
      await page.getByRole("menuitem", { name, exact: true }).click();
    };
    await l(".thread").first().click();
    await l(".scroll article").last().waitFor();
    assert.equal(await box.inputValue(), "保留未发送文本");
    await menu("从末尾创建分支");
    await l(".thread").nth(1).waitFor();
    await l(".scroll article")
      .filter({ hasText: "mode-reply-" + (start + 4) })
      .first()
      .waitFor();
    assert.equal(await box.inputValue(), "");
    await menu("归档");
    await l(".thread").nth(1).waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "已归档", exact: true }).click();
    await l(".thread").first().click();
    await page.getByRole("button", { name: "恢复归档", exact: true }).click();
    await l(".thread").first().waitFor({ state: "hidden" });
    await page.getByText("返回最近对话", { exact: true }).click();
    await l(".thread").nth(1).waitFor();
    await l(".thread").filter({ hasText: "草稿" }).first().click();
    assert.equal(await box.inputValue(), "保留未发送文本");
    console.log("native fork, archive and restore, original draft isolated OK");
    await writeFile(
      join(cwd, "preview.ts"),
      "const first = 0;\nconst selected = 67;\n",
    );
    await page.getByTitle("变更", { exact: true }).click();
    await page.getByRole("button", { name: "文件", exact: true }).click();
    await l(".file-tree").getByText("preview.ts").click();
    await page.getByText("编辑文件", { exact: true }).click();
    await l(".file-editor").evaluate((el) => el.setSelectionRange(17, 37));
    await page.getByText("引用选区或当前行", { exact: true }).click();
    const sent = requests.length;
    await box.press("Enter");
    await l(".scroll article")
      .filter({ hasText: "mode-reply-" + (sent + 1) })
      .first()
      .waitFor();
    assert(
      JSON.stringify(requests.at(-1).input).includes("const selected = 67;"),
    );
    assert(!JSON.stringify(requests.at(-1).input).includes("const first = 0;"));
    console.log("native turn received selected source line only OK");
    const git = (...args) => execFileSync("/usr/bin/git", args, { cwd, env });
    git("init", "-qb", "main");
    await writeFile(join(cwd, "note.md"), "isolated-staged-note");
    git("add", "note.md");
    await writeFile(join(cwd, "note.md"), "unselected-local-note");
    await page.getByRole("button", { name: "Git", exact: true }).click();
    await page.getByText("准备提交", { exact: true }).click();
    await page.getByText("生成提交信息", { exact: true }).click();
    await page.getByText("使用建议", { exact: true }).click();
    assert.equal(
      await page.getByLabel("提交信息", { exact: true }).inputValue(),
      "mode-reply-" + requests.length,
    );
    assert(
      JSON.stringify(requests.at(-1).input).includes("isolated-staged-note"),
    );
    assert(
      !JSON.stringify(requests.at(-1).input).includes("unselected-local-note"),
    );
    assert.equal(git("show", ":note.md").toString(), "isolated-staged-note");
    console.log(
      "native read-only commit suggestion used only staged changes OK",
    );
    git(
      "-c",
      "user.name=Tester",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "-m",
      "initial",
    );
    await page.reload();
    await page.getByTitle("新建项目对话", { exact: true }).click();
    const trees = l(".trees");
    const openTrees = () =>
      page.getByTitle("工作树与环境", { exact: true }).click();
    await openTrees();
    await trees.getByRole("button",{name:"新建工作树"}).click();
    await trees.getByLabel("新分支名").fill("parallel");
    await trees.getByText("预览创建").click();
    await trees.getByText("确认创建").waitFor();
    const linked = await trees.locator("code").innerText();
    await trees.getByText("确认创建").click();
    await trees.waitFor({ state: "detached" });
    const before = requests.length;
    hold = Promise.withResolvers();
    async function task(msg, dir, n) {
      await box.fill(msg);
      await box.press("Enter");
      for (let i = 0; i < 100 && requests.length < before + n; i++)
        await page.waitForTimeout(100);
      const body = JSON.stringify(requests[before + n - 1]?.input || []);
      assert(
        body.includes(msg) && body.includes(dir),
        "native task cwd: " + msg,
      );
    }
    await task("linked-only-task", linked, 1);
    await openTrees();
    await trees
      .getByText(/仍有任务/)
      .first()
      .waitFor();
    await trees
      .locator("article")
      .filter({ hasText: "Local · main" })
      .getByText("进入", { exact: true })
      .first()
      .click();
    await task("main-only-task", cwd, 2);
    assert(!JSON.stringify(requests[before + 1].input).includes(linked));
    resume();
    const reply = (n) =>
      l(".scroll article").filter({ hasText: "mode-reply-" + (before + n) });
    await reply(2).first().waitFor();
    await openTrees();
    await trees.locator("article").filter({hasText:"Worktree · parallel"}).locator("summary").click();
    await trees
      .locator("article")
      .filter({ hasText: "Worktree · parallel" })
      .getByText("linked-only-task")
      .first()
      .click();
    await reply(1).first().waitFor();
    assert.equal(await reply(2).count(), 0);
    console.log(
      "concurrent CLI turns in two checkouts, busy guard and isolated histories OK",
    );
    const unchangedConfig = await readFile(join(home, "config.toml"), "utf8");
    await page.keyboard.press("Control+Shift+o");
    async function permissions() {
      await box.fill("/permissions");
      await box.press("Enter");
      await page
        .getByRole("button", { name: "完全访问", exact: true })
        .waitFor();
    }
    async function permissionTurn(text, profile, policy, reviewer) {
      hold = Promise.withResolvers();
      await box.fill(text);
      await box.press("Enter");
      const status = l(".execution");
      await status.getByText("正在处理").waitFor();
      const summary = await status.innerText();
      assert(!summary.includes(profile) && !summary.includes(policy));
      await page.getByRole("button", { name: "权限", exact: true }).click();
      const details = page.getByRole("dialog", { name: "权限" }).filter({ hasText: profile });
      await details.waitFor();
      assert.match(await details.innerText(), new RegExp(policy));
      if (reviewer) assert.match(await details.innerText(), new RegExp(reviewer));
      await page.keyboard.press("Escape");
      resume();
      await status.waitFor({ state: "hidden" });
    }
    await permissions();
    const options = page.getByRole("group", { name: "沙箱权限" });
    await options
      .getByRole("button", { name: "完全访问", exact: true })
      .click();
    await page.getByRole("button", { name: "取消", exact: true }).click();
    assert.equal(
      await options
        .getByRole("button", { name: "沿用 CLI" })
        .getAttribute("aria-pressed"),
      "true",
    );
    await options.getByRole("button", { name: /fixture/ }).click();
    await page.getByRole("button", { name: "确认权限更改" }).click();
    await permissionTurn("custom permission profile", "fixture", "on-request");
    await permissions();
    await options
      .getByRole("button", { name: "完全访问", exact: true })
      .click();
    await page.getByRole("button", { name: "确认权限更改" }).click();
    await permissionTurn("full access profile", ":danger-full-access", "never");
    await permissions();
    await options
      .getByRole("button", { name: "沿用 CLI", exact: true })
      .click();
    await permissionTurn(
      "restore native project default",
      ":workspace",
      "on-request",
    );
    await permissions();
    await options
      .getByRole("button", { name: "请求审批", exact: true })
      .click();
    await permissionTurn("manual approval profile", ":workspace", "on-request");
    await permissions();
    await options
      .getByRole("button", { name: "自动判断审批", exact: true })
      .click();
    await permissionTurn(
      "native automatic approval profile",
      ":workspace",
      "on-request",
      "自动判断审批",
    );
    assert.equal(
      await readFile(join(home, "config.toml"), "utf8"),
      unchangedConfig,
    );
    const permissionContexts = [];
    for await (const file of glob("sessions/**/*.jsonl", { cwd: home })) {
      const log = await readFile(join(home, file), "utf8");
      if (
        !log.includes("native automatic approval profile") ||
        !log.includes("custom permission profile")
      )
        continue;
      permissionContexts.push(
        ...log
          .trim()
          .split("\n")
          .map(JSON.parse)
          .filter((e) => e.type === "turn_context")
          .map(({ payload }) => [
            payload.sandbox_policy.type,
            payload.approval_policy,
          ]),
      );
    }
    assert.deepEqual(permissionContexts, [
      ["read-only", "on-request"],
      ["danger-full-access", "never"],
      ["workspace-write", "on-request"],
      ["workspace-write", "on-request"],
      ["workspace-write", "on-request"],
    ]);
    console.log(
      "native custom, full, manual and auto permissions on same thread; cancellation and unchanged config OK",
    );
    await writeFile(
      join(home, "config.toml"),
      unchangedConfig
        .replace(
          'default_permissions = ":workspace"',
          'default_permissions = "fixture"',
        )
        .replace(
          'approval_policy = "on-request"',
          'approval_policy = "on-request"\napprovals_reviewer = "auto_review"',
        ),
    );
    await page.keyboard.press("Control+Shift+o");
    await permissionTurn(
      "new conversation configured defaults",
      "fixture",
      "on-request",
      "自动判断审批",
    );
    console.log(
      "new WebUI conversation inherited saved custom permissions and default reviewer OK",
    );
    const slash = async (name) => {
      await box.fill("/" + name);
      await box.press("Enter");
    };
    const beforeAliases = requests.length;
    await slash("rename slash-session");
    await l(".thread").getByText("slash-session", { exact: true }).waitFor();
    const forkReply = page
      .waitForResponse(
        (r) =>
          r.url().endsWith("/action") &&
          r.request().postDataJSON()?.op === "fork",
      )
      .then((r) => r.json());
    const readFork = page.waitForResponse(
      async (r) =>
        r.url().endsWith("/history") &&
        r.ok() &&
        r.request().postDataJSON()?.threadId === (await forkReply).threadId,
    );
    await slash("fork");
    const forked = await forkReply;
    assert(forked.threadId && !forked.failure);
    await readFork;
    await slash("rename slash-fork");
    await l(".thread.active")
      .getByText("slash-fork", { exact: true })
      .waitFor();
    const show = async (name, label) => {
      await slash(name);
      const dialog = page.getByRole("dialog", { name: label, exact: true });
      await dialog.waitFor();
      return dialog;
    };
    for (const name of ["pwd", "cwd"]) {
      const dir = await show(name, "当前目录");
      assert.equal(await dir.locator("code").innerText(), linked);
      await page.keyboard.press("Escape");
    }
    for (const [name, label] of [
      ["config", "设置"],
      ["mcp", "MCP 服务清单"],
      ["hooks", "Hooks 与扩展"],
      ["plugins", "插件市场"],
      ["export", "导出 Markdown"],
      ["worktree", "工作树与环境"],
    ]) {
      await show(name, label);
      await page.keyboard.press("Escape");
    }
    await slash("archive");
    await l(".thread")
      .getByText("slash-fork", { exact: true })
      .waitFor({ state: "hidden" });
    await l(".thread").getByText("slash-session", { exact: true }).click();
    await slash("clear");
    await page
      .getByTitle("对话操作", { exact: true })
      .waitFor({ state: "hidden" });
    assert.equal(requests.length, beforeAliases);
    console.log(
      "CLI slash aliases use existing native thread and settings routes; no slash command sent to the model",
    );
    await page.keyboard.press("Control+Shift+o");
    const forkButtons = l(".scroll .fork-reply");
    const original = "中文 **Markdown**\nEnglish";
    for (const [idx, text] of [original, "second turn", "third turn"].entries()) {
      await box.fill(text);
      await box.press("Enter");
      await forkButtons.nth(idx).waitFor();
    }
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await l(".scroll .user-actions button").first().click();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), original);
    // A turn outside this session must fail rather than fork all three turns.
    await page.route("**/api/v1/action", (route) => route.continue({
      postData: JSON.stringify({
        ...route.request().postDataJSON(),
        lastTurnId: crypto.randomUUID(),
      }),
    }), { times: 1 });
    const rejected = page.waitForResponse((r) => r.url().endsWith("/action"));
    await forkButtons.first().click();
    const failure = await rejected;
    assert(!failure.ok() || (await failure.json()).failure);
    await forkButtons.nth(2).waitFor();
    const forks = [];
    page.on("request", (r) => {
      if (r.url().endsWith("/action") && r.postDataJSON()?.lastTurnId)
        forks.push(r.postDataJSON());
    });
    const throughSecond = page.waitForResponse((r) =>
      r.url().endsWith("/action") && !!r.request().postDataJSON()?.lastTurnId);
    await forkButtons.nth(1).evaluate((button) => {
      button.click();
      button.click();
    });
    const childThread = await (await throughSecond).json();
    assert(childThread.threadId && !childThread.failure, JSON.stringify(childThread));
    await l(".scroll .user").filter({ hasText: "third turn" }).waitFor({ state: "detached" });
    await forkButtons.nth(1).waitFor();
    assert.equal(forks.length, 1);
    assert.deepEqual(await l(".scroll .user").allTextContents(), [original, "second turn"]);
    const latestFork = page.waitForResponse((r) =>
      r.url().endsWith("/action") && !!r.request().postDataJSON()?.lastTurnId);
    await forkButtons.last().click();
    const latestChild = await (await latestFork).json();
    assert(latestChild.threadId && latestChild.threadId !== childThread.threadId);
    assert.equal(forks[1].threadId, childThread.threadId);
    const { turns } = await page.evaluate(async ({ headers, threadId }) => {
      const response = await fetch("/api/v1/history", {
        method: "POST",
        headers,
        body: JSON.stringify({ threadId }),
      });
      return response.json();
    }, {
      headers: (await throughSecond).request().headers(),
      threadId: forks[0].threadId,
    });
    assert.equal(turns.length, 3);
    assert.equal(turns[1].id, forks[0].lastTurnId);
    await forkButtons.nth(1).waitFor();
    const desktop = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 844 });
    const copyRect = await l(".scroll article > .copy").last().boundingBox();
    const forkRect = await forkButtons.last().boundingBox();
    assert(forkRect.x >= copyRect.x + copyRect.width);
    assert(forkRect.x + forkRect.width <= 390);
    assert(Math.abs(forkRect.y - copyRect.y) < 2);
    await page.setViewportSize(desktop);
    console.log("native middle and latest forks, original history, duplicate click and raw copy OK");
  } catch (e) {
    console.log((await l("body").innerText()).slice(-420), requests.length);
    throw e;
  }
} finally {
  hold?.resolve();
  await browser?.close();
  if (child && child.exitCode === null) {
    child.kill();
    await once(child, "exit");
  }
  model.close();
  await rm(root, { recursive: true, force: true });
}
