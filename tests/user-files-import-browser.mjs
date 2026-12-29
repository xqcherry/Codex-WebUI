import assert from "node:assert/strict";
import {
  access,
  mkdir,
  readFile,
  rename,
  stat,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { parse } from "smol-toml";
import { localBrowser } from "./local-browser.mjs";

const guide = "# My Claude Code instructions\nUse the notes.\n";
const command =
  "---\ndescription: Review notes\n---\nRead the Claude Code notes.\n";
const agent =
  "---\nname: personal-role\ndescription: Read notes\npermissionMode: readOnly\n---\nAnswer from notes.\n";
const skill = (name) =>
  "---\nname: " +
  name +
  "\ndescription: Review notes\n---\nRead the Claude Code notes.\n";

await localBrowser(
  async ({ page, cwd, home }) => {
    const user = dirname(home);
    const disk = join(user, ".agents/skills");
    const targetGuide = join(home, "AGENTS.md");
    const override = join(home, "AGENTS.override.md");
    const panel = page.getByRole("dialog", {
      name: "用户设置迁移",
      exact: true,
    });
    const button = (name) => panel.getByRole("button", { name, exact: true });
    const choice = (path) =>
      panel
        .locator(".import-choice")
        .filter({ has: page.getByText(path, { exact: true }) })
        .getByRole("checkbox");
    const preview = panel.getByRole("region", {
      name: "迁移预览",
      exact: true,
    });
    const message = page.getByLabel("消息", { exact: true });
    const missing = (path) => assert.rejects(access(path), { code: "ENOENT" });
    const action = async (op, name, status = 200) => {
      const pending = page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/v1/user-settings-import") &&
          r.request().postDataJSON()?.op === op,
      );
      await button(name).click();
      const result = await pending;
      assert.equal(result.status(), status, await result.text());
      return result.json();
    };
    const scan = () => action("scan", "扫描迁移项");
    const plan = (status) => action("preview", "预览所选迁移项", status);
    const apply = (status) => action("apply", "确认迁移所选项", status);

    await message.fill("/import");
    await message.press("Enter");
    await page
      .getByRole("dialog", { name: "项目迁移", exact: true })
      .getByRole("button", { name: "用户设置迁移", exact: true })
      .click();
    await panel.waitFor();
    const discovered = await scan();
    assert.deepEqual(discovered.notices, []);
    assert(discovered.rows.some((r) => r.target === targetGuide && r.conflict));
    assert(await choice(".claude/CLAUDE.md").isDisabled());
    assert(await choice(".claude/skills/occupied").isDisabled());
    assert(!discovered.rows.some((r) => r.sourcePath.includes("project-only")));

    await unlink(override);
    await scan();
    const chosen = [
      ".claude/CLAUDE.md",
      ".claude/skills/home-review",
      ".claude/skills/synced",
      ".claude/commands/home-check.md",
      ".claude/agents/personal-role.md",
    ];
    for (const path of chosen) await choice(path).check();
    const selection = await plan();
    assert.equal(selection.rows.length, chosen.length);
    for (const selector of [
      "用户指令",
      "用户命令",
      "子代理配置",
      "home-review",
    ])
      await preview
        .locator("summary")
        .filter({ hasText: selector })
        .first()
        .click();
    const display = await preview.innerText();
    assert.match(display, /My Codex instructions/);
    assert.match(display, /Read the Codex notes/);
    assert.match(display, /生成配置的沙箱 · read-only/);
    assert.match(display, /scripts\/helper.sh/);
    await button("取消预览").click();
    await missing(targetGuide);
    await missing(join(disk, "home-review"));
    await missing(join(home, "agents/personal-role.toml"));

    await plan();
    await writeFile(override, "Concurrent override remains authoritative\n", {
      mode: 0o600,
    });
    assert.match((await apply(409)).error, /已变化/);
    await missing(targetGuide);
    await missing(join(disk, "home-review"));
    assert.equal(
      await readFile(override, "utf8"),
      "Concurrent override remains authoritative\n",
    );
    await unlink(override);
    await plan();
    const completed = await apply();
    assert.deepEqual(
      completed.rows.map((r) => [r.target, r.done]).sort(),
      [
        [targetGuide, true],
        [join(disk, "home-review"), true],
        [join(disk, "synced"), true],
        [join(disk, "source-command-home-check"), true],
        [join(home, "agents/personal-role.toml"), true],
      ].sort(),
    );
    assert.match(await readFile(targetGuide, "utf8"), /My Codex instructions/);
    assert.equal(
      parse(await readFile(join(home, "agents/personal-role.toml"), "utf8"))
        .sandbox_mode,
      "read-only",
    );
    assert.equal(
      await readFile(join(disk, "occupied/SKILL.md"), "utf8"),
      "Existing skill bytes\n",
    );
    await missing(join(disk, "unused"));
    await missing(join(disk, "synced/.trash"));
    assert(
      (await stat(join(disk, "home-review/scripts/helper.sh"))).mode & 0o100,
    );
    assert.equal(
      await readFile(join(cwd, "AGENTS.md"), "utf8"),
      "Project instructions unchanged\n",
    );

    await panel.getByRole("button", { name: "Cursor", exact: true }).click();
    const cursor = await scan();
    assert.deepEqual(cursor.notices, []);
    assert(cursor.rows.every((r) => r.kind !== "AGENTS_MD"));
    for (const path of [
      ".cursor/skills-cursor/cursor-home",
      ".cursor/commands/cursor-check.md",
      ".cursor/agents/cursor-role.md",
    ])
      await choice(path).check();
    await plan();
    const converted = await apply();
    assert.equal(converted.rows.length, 3);
    assert(converted.rows.every((r) => r.done));
    assert.match(
      await readFile(join(disk, "cursor-home/SKILL.md"), "utf8"),
      /Codex/,
    );

    const agents = join(home, "agents"),
      saved = agents + "-saved";
    await scan();
    await choice(".cursor/agents/cursor-late.md").check();
    await plan();
    await rename(agents, saved);
    await symlink(cwd, agents);
    assert.equal((await apply(403)).issue.code, "integration.userPath");
    await missing(join(cwd, "cursor-late.toml"));
    await unlink(agents);
    await rename(saved, agents);

    // The ordinary skills picker reads the real app-server catalog.
    await page.keyboard.press("Escape");
    const response = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/v1/skills") &&
        r.request().postDataJSON()?.op === "list",
    );
    await page.getByRole("button", { name: /设置/ }).click();
    await page.getByRole("button", { name: "技能与扩展", exact: true }).click();
    await page.getByRole("button", { name: /管理本地技能/ }).click();
    const skills = await response;
    assert.equal(skills.status(), 200, await skills.text());
    const found = new Map((await skills.json()).items.map((s) => [s.name, s]));
    for (const name of [
      "home-review",
      "synced-notes",
      "source-command-home-check",
      "cursor-home",
      "source-command-cursor-check",
    ])
      assert.equal(found.get(name)?.scope, "user", name);
    console.log(
      "CLI user file migration: global instructions, local/synced/managed skills, converted commands and subagents; collisions/links protected and skills visible to native catalog",
    );
  },
  async ({ root, cwd, home }) => {
    async function put(rel, body, mode = 0o600) {
      const file = join(root, rel);
      await mkdir(dirname(file), { recursive: true, mode: 0o700 });
      await writeFile(file, body, { mode });
    }
    await put(".claude/CLAUDE.md", guide);
    await put(".claude/skills/home-review/SKILL.md", skill("home-review"));
    await put(
      ".claude/skills/home-review/scripts/helper.sh",
      "#!/bin/sh\nexit 0\n",
      0o700,
    );
    await put(".claude/skills/unused/SKILL.md", skill("unused"));
    await put(".claude/skills/occupied/SKILL.md", skill("occupied"));
    await put(".claude/skills/synced/notes/SKILL.md", skill("synced-notes"));
    await put(
      ".claude/skills/synced/.trash/trash/SKILL.md",
      "Not a skill or importable file",
    );
    await put(".claude/commands/home-check.md", command);
    await put(".claude/agents/personal-role.md", agent);
    await put(
      ".cursor/skills-cursor/cursor-home/SKILL.md",
      skill("cursor-home").replace("Claude Code", "Cursor"),
    );
    await put(
      ".cursor/commands/cursor-check.md",
      command.replace("Claude Code", "Cursor"),
    );
    await put(
      ".cursor/agents/cursor-role.md",
      agent.replace("personal-role", "cursor-role"),
    );
    await put(
      ".cursor/agents/cursor-late.md",
      agent.replace("personal-role", "cursor-late"),
    );
    await put(".agents/skills/occupied/SKILL.md", "Existing skill bytes\n");
    await writeFile(
      join(home, "AGENTS.override.md"),
      "Existing global override\n",
      { mode: 0o600 },
    );
    await writeFile(
      join(cwd, "AGENTS.md"),
      "Project instructions unchanged\n",
      { mode: 0o600 },
    );
    await put(
      "project/.claude/skills/project-only/SKILL.md",
      skill("project-only"),
    );
  },
);
