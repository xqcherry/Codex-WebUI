// Real Chromium and CLI configuration migration, with isolated HOME and project.
import assert from "node:assert/strict";
import {
  access,
  mkdir,
  readFile,
  stat,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { localBrowser } from "./local-browser.mjs";

const markdown = "# Claude Code project\nKeep this instruction.\n";
const skill = (name) =>
  `---\nname: ${name}\ndescription: Fixture ${name}\n---\n# Claude Code skill\n`;

await localBrowser(
  async ({ page, cwd, home }) => {
    const path = (...parts) => join(cwd, ...parts);
    const dialog = page.getByRole("dialog", { name: "项目迁移", exact: true });
    const button = (name) => dialog.getByRole("button", { name, exact: true });
    const choose = (name) =>
      dialog.getByRole("checkbox", { name: new RegExp(name) });
    const select = dialog.getByRole("button", { name: "Cursor", exact: true });
    const mainDraft = page.getByLabel("消息", { exact: true });
    const targetGuide = path("AGENTS.md");
    const targetSkill = path(".agents/skills/selected/SKILL.md");
    const unselected = path(".agents/skills/unused");
    const existing = path(".agents/skills/existing/SKILL.md");
    const config = join(home, "config.toml");
    const outside = path("outside.md");
    const requestOp = (op) =>
      page.waitForResponse(
        (res) =>
          res.url().endsWith("/api/v1/project-import") &&
          res.request().postDataJSON()?.op === op,
      );

    await mainDraft.fill("My main conversation draft");
    await page.keyboard.press("Control+k");
    await page.getByLabel("搜索对话与命令", { exact: true }).fill(">import");
    await page
      .locator(".commands button")
      .filter({ hasText: "项目迁移" })
      .click();

    await button("扫描迁移项").click();
    await choose("项目指令").waitFor();
    assert(await choose("existing").isDisabled());
    await choose("项目指令").check();
    await choose("selected").check();
    await button("预览所选迁移项").click();
    const preview = dialog.getByRole("region", {
      name: "迁移预览",
      exact: true,
    });
    await preview.getByText("项目指令", { exact: false }).last().waitFor();
    await preview.locator("summary").filter({ hasText: "项目指令" }).click();
    assert.match(
      await preview.locator("pre").first().innerText(),
      /# Codex project/,
    );
    await assert.rejects(access(targetGuide), { code: "ENOENT" });
    await assert.rejects(access(targetSkill), { code: "ENOENT" });
    await button("取消预览").click();
    await assert.rejects(access(targetGuide), { code: "ENOENT" });

    await button("预览所选迁移项").click();
    await button("确认迁移所选项").waitFor();
    await writeFile(targetGuide, "Created outside the import preview\n");
    let applied = requestOp("apply");
    await button("确认迁移所选项").click();
    assert.equal((await applied).status(), 409);
    assert.equal(
      await readFile(targetGuide, "utf8"),
      "Created outside the import preview\n",
    );
    await assert.rejects(access(targetSkill), { code: "ENOENT" });
    await unlink(targetGuide);

    await button("预览所选迁移项").click();
    await button("确认迁移所选项").waitFor();
    await writeFile(path("CLAUDE.md"), "# Updated after preview\n");
    applied = requestOp("apply");
    await button("确认迁移所选项").click();
    assert.equal((await applied).status(), 409);
    await assert.rejects(access(targetGuide), { code: "ENOENT" });
    await assert.rejects(access(targetSkill), { code: "ENOENT" });
    await writeFile(path("CLAUDE.md"), markdown);

    await button("扫描迁移项").click();
    await choose("项目指令").check();
    await choose("selected").check();
    await button("预览所选迁移项").click();
    await button("确认迁移所选项").waitFor();
    applied = requestOp("apply");
    await button("确认迁移所选项").click();
    const result = await applied;
    assert.equal(result.status(), 200, await result.text());
    assert.deepEqual(
      (await result.json()).rows.map((r) => [r.target, r.done]),
      [
        ["AGENTS.md", true],
        [".agents/skills/selected", true],
      ],
    );
    await dialog
      .getByRole("status")
      .filter({ hasText: "已迁移" })
      .last()
      .waitFor();
    assert.equal(
      await readFile(targetGuide, "utf8"),
      "# Codex project\nKeep this instruction.\n",
    );
    assert.match(await readFile(targetSkill, "utf8"), /# Codex skill/);
    assert.equal(await readFile(existing, "utf8"), "Existing bytes\n");
    assert.equal(await readFile(path("CLAUDE.md"), "utf8"), markdown);
    assert.equal(
      await readFile(path(".agents/skills/selected/helpers/run.sh"), "utf8"),
      "#!/bin/sh\necho fixture\n",
    );
    assert(
      (await stat(path(".agents/skills/selected/helpers/run.sh"))).mode & 0o100,
    );
    await assert.rejects(access(unselected), { code: "ENOENT" });
    assert.equal(
      await readFile(config, "utf8"),
      "# user configuration remains unchanged\n",
    );

    await select.click();
    await button("扫描迁移项").click();
    await choose("项目指令").waitFor();
    assert(await choose("项目指令").isDisabled());
    await choose("cursor-skill").check();
    await button("预览所选迁移项").click();
    await button("确认迁移所选项").waitFor();
    applied = requestOp("apply");
    await button("确认迁移所选项").click();
    const migrated = await applied;
    assert.equal(migrated.status(), 200, await migrated.text());
    assert.deepEqual(
      (await migrated.json()).rows.map((r) => [r.target, r.done]),
      [[".agents/skills/cursor-skill", true]],
    );
    assert.equal(
      await readFile(targetGuide, "utf8"),
      "# Codex project\nKeep this instruction.\n",
    );

    // A descriptor check rejects a source redirected outside the selected path.
    await unlink(path(".cursorrules"));
    await symlink(outside, path(".cursorrules"));
    const rejected = requestOp("scan");
    await button("扫描迁移项").click();
    assert.equal((await rejected).status(), 409);
    assert.equal(await readFile(outside, "utf8"), "Outside original\n");
    await page.keyboard.press("Escape");
    assert.equal(await mainDraft.inputValue(), "My main conversation draft");
    console.log(
      "CLI /import: Claude Code and Cursor project sources, exact converted preview, cancel/conflict/link guards, per-item publish and preserved originals OK",
    );
  },
  async ({ cwd, home, root }) => {
    await writeFile(
      join(home, "config.toml"),
      "# user configuration remains unchanged\n",
    );
    await writeFile(join(cwd, "CLAUDE.md"), markdown);
    await writeFile(join(cwd, ".cursorrules"), "# Cursor project\n");
    await writeFile(join(cwd, "outside.md"), "Outside original\n");
    for (const [dir, item] of [
      [".claude/skills", "selected"],
      [".claude/skills", "unused"],
      [".claude/skills", "existing"],
      [".cursor/skills", "cursor-skill"],
    ]) {
      const path = join(cwd, dir, item);
      await mkdir(path, { recursive: true });
      await writeFile(join(path, "SKILL.md"), skill(item));
    }
    const scripts = join(cwd, ".claude/skills/selected/helpers");
    await mkdir(scripts);
    await writeFile(join(scripts, "run.sh"), "#!/bin/sh\necho fixture\n", {
      mode: 0o700,
    });
    const dest = join(cwd, ".agents/skills/existing");
    await mkdir(dest, { recursive: true });
    await writeFile(join(dest, "SKILL.md"), "Existing bytes\n");
    await mkdir(join(root, ".claude"), { recursive: true });
    await writeFile(
      join(root, ".claude/CLAUDE.md"),
      "# Never migrate user home\n",
    );
  },
);
