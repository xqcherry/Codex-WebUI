// Project command/agent migration using the real Codex CLI and Chromium.
import assert from "node:assert/strict";
import {
  access,
  mkdir,
  readFile,
  rename,
  symlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { parse as parseToml } from "smol-toml";
import { localBrowser } from "./local-browser.mjs";

const review = ".agents/skills/source-command-reports-review/SKILL.md";
const role = ".codex/agents/workspace-helper.toml";
const existingCommand = ".agents/skills/source-command-existing/SKILL.md";
const existingAgent = ".codex/agents/occupied.toml";
const commandText =
  "---\ndescription: Review project notes\n---\nRead the Claude Code notes.\n";
const agentText =
  "---\nname: fixture-helper\ndescription: Read project notes\npermissionMode: readOnly\neffort: high\n---\nAnswer from project notes.\n";
const sent = (res, op) =>
  res.url().endsWith("/api/v1/project-import") &&
  res.request().postDataJSON()?.op === op;

await localBrowser(
  async ({ page, cwd }) => {
    const at = (rel) => join(cwd, rel);
    const panel = page.getByRole("dialog", { name: "项目迁移", exact: true });
    const button = (name) => panel.getByRole("button", { name, exact: true });
    const choice = (path) =>
      panel
        .locator(".import-choice")
        .filter({ has: page.getByText(path, { exact: true }) });
    const checkbox = (path) => choice(path).getByRole("checkbox");
    const preview = panel.getByRole("region", {
      name: "迁移预览",
      exact: true,
    });
    const main = page.getByLabel("消息", { exact: true });
    const response = (op) => page.waitForResponse((r) => sent(r, op));
    const scan = async () => {
      const pending = response("scan");
      await button("扫描迁移项").click();
      const result = await pending;
      assert.equal(result.status(), 200, await result.text());
      return result.json();
    };
    await main.fill("/import");
    await main.press("Enter");
    await panel.waitFor();

    const discovered = await scan();
    assert(
      discovered.rows.some(
        (r) => r.kind === "COMMANDS" && r.target === dirname(review),
      ),
    );
    assert(
      discovered.rows.some((r) => r.kind === "SUBAGENTS" && r.target === role),
    );
    await checkbox(".claude/commands/reports/review.md").waitFor();
    assert(await checkbox(".claude/commands/unsupported.md").isDisabled());
    assert(await checkbox(".claude/commands/existing.md").isDisabled());
    assert(await checkbox(".claude/agents/occupied.md").isDisabled());

    // A command converted to a skill cannot replace a separately selected skill.
    const command = checkbox(".claude/commands/reports/review.md");
    const duplicate = checkbox(".claude/skills/source-command-reports-review");
    await command.check();
    await duplicate.check();
    let pending = response("preview");
    await button("预览所选迁移项").click();
    assert.equal((await pending).status(), 409);
    await panel
      .getByRole("alert")
      .getByText("所选迁移项包含同一目标，请只保留其中一项", { exact: true })
      .waitFor();
    await duplicate.uncheck();
    await checkbox(".claude/agents/workspace-helper.md").check();

    await button("预览所选迁移项").click();
    await preview.waitFor();
    await preview
      .locator("summary")
      .filter({ hasText: "fixture-helper" })
      .click();
    await preview
      .locator("summary")
      .filter({ hasText: "source-command-reports-review" })
      .click();
    assert.match(await preview.innerText(), /生成配置的沙箱 · read-only/);
    assert.match(await preview.innerText(), /Read the Codex notes/);
    assert.match(await preview.innerText(), /Answer from project notes/);
    await assert.rejects(access(at(review)), { code: "ENOENT" });
    await assert.rejects(access(at(role)), { code: "ENOENT" });
    pending = response("apply");
    await button("确认迁移所选项").click();
    let applied = await pending;
    assert.equal(applied.status(), 200, await applied.text());
    assert.deepEqual(
      (await applied.json()).rows.map((r) => [r.target, r.done]).sort(),
      [
        [review.replace("/SKILL.md", ""), true],
        [role, true],
      ].sort(),
    );
    await panel
      .getByRole("status")
      .filter({ hasText: "已迁移" })
      .last()
      .waitFor();
    const migrated = parseToml(await readFile(at(role), "utf8"));
    assert.equal(migrated.name, "fixture-helper");
    assert.equal(migrated.sandbox_mode, "read-only");
    assert.equal(migrated.model_reasoning_effort, "high");
    assert.equal(migrated.developer_instructions, "Answer from project notes.");
    assert.equal(
      await readFile(at(".claude/agents/workspace-helper.md"), "utf8"),
      agentText,
    );
    assert.equal(
      await readFile(at(".claude/commands/reports/review.md"), "utf8"),
      commandText,
    );
    assert(
      !(await readFile(at(review), "utf8")).includes("Alternate source skill"),
    );
    assert.equal(
      await readFile(at(existingCommand), "utf8"),
      "Original command skill bytes\n",
    );
    assert.equal(
      await readFile(at(existingAgent), "utf8"),
      "Original agent bytes\n",
    );
    assert.equal(
      await readFile(at(".codex/config.toml"), "utf8"),
      "# project config unchanged\n",
    );
    await assert.rejects(access(at(".agents/skills/source-command-unused")), {
      code: "ENOENT",
    });
    await assert.rejects(access(at(".codex/agents/unused.toml")), {
      code: "ENOENT",
    });

    await panel.getByRole("button", { name: "Cursor", exact: true }).click();
    await scan();
    await checkbox(".cursor/commands/cursor-check.md").check();
    await checkbox(".cursor/agents/cursor-check.md").check();
    await button("预览所选迁移项").click();
    await preview.waitFor();
    pending = response("apply");
    await button("确认迁移所选项").click();
    applied = await pending;
    assert.equal(applied.status(), 200, await applied.text());
    assert.deepEqual(
      (await applied.json()).rows.map((r) => [r.target, r.done]).sort(),
      [
        [".agents/skills/source-command-cursor-check", true],
        [".codex/agents/cursor-check.toml", true],
      ].sort(),
    );
    assert.equal(
      parseToml(await readFile(at(".codex/agents/cursor-check.toml"), "utf8"))
        .sandbox_mode,
      "workspace-write",
    );

    await scan();
    await checkbox(".cursor/agents/late-guard.md").check();
    await button("预览所选迁移项").click();
    await preview.waitFor();
    await rename(at(".codex/agents"), at(".codex/agents-backed-up"));
    await symlink(at("protected"), at(".codex/agents"));
    pending = response("apply");
    await button("确认迁移所选项").click();
    assert.equal((await pending).status(), 409);
    assert.equal(
      await readFile(at("protected/late-guard.toml"), "utf8"),
      "Do not write through this link\n",
    );
    console.log(
      "CLI /import commands and subagents: Claude Code and Cursor, native skill and TOML preview, rejected template and collision, selective no-replacement publish OK",
    );
  },
  async ({ cwd, home }) => {
    const fixture = async (p, data) => {
      const f = join(cwd, p);
      await mkdir(dirname(f), { recursive: true });
      await writeFile(f, data);
    };
    await writeFile(join(home, "config.toml"), "# temporary fixture\n");
    await fixture(".claude/commands/reports/review.md", commandText);
    await fixture(
      ".claude/commands/unsupported.md",
      "Use $ARGUMENTS for this fixture.\n",
    );
    await fixture(".claude/commands/existing.md", commandText);
    await fixture(".claude/commands/unused.md", commandText);
    await fixture(".claude/agents/workspace-helper.md", agentText);
    await fixture(
      ".claude/agents/occupied.md",
      agentText.replace("fixture-helper", "occupied"),
    );
    await fixture(
      ".claude/agents/unused.md",
      agentText.replace("fixture-helper", "unused"),
    );
    await fixture(
      ".claude/skills/source-command-reports-review/SKILL.md",
      "---\nname: source-command-reports-review\ndescription: Duplicate target\n---\nAlternate source skill.\n",
    );
    await fixture(existingCommand, "Original command skill bytes\n");
    await fixture(existingAgent, "Original agent bytes\n");
    await fixture(".codex/config.toml", "# project config unchanged\n");
    await fixture(
      ".cursor/commands/cursor-check.md",
      "Read and list project notes in Cursor.\n",
    );
    await fixture(
      ".cursor/agents/cursor-check.md",
      agentText
        .replace("fixture-helper", "cursor-check")
        .replace("readOnly", "acceptEdits"),
    );
    await fixture(
      ".cursor/agents/late-guard.md",
      agentText.replace("fixture-helper", "late-guard"),
    );
    await fixture(
      "protected/late-guard.toml",
      "Do not write through this link\n",
    );
  },
);
