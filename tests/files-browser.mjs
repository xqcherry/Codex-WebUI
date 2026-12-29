import { localBrowser } from "./local-browser.mjs";
import assert from "node:assert/strict";
import { writeFile, mkdir, readFile, unlink } from "node:fs/promises";
import { join } from "node:path";
await localBrowser(async ({ cwd, page, l, click }) => {
  await mkdir(join(cwd, "src"));
  await writeFile(join(cwd, "src", "文件.ts"), "const value = 42;\n");
  const notesSource = "one\ntwo\n\n- [ ] 保持源码\n";
  await writeFile(join(cwd, "notes.md"), notesSource);
  await writeFile(join(cwd, ".env.example"), "EXAMPLE=demo");
  await writeFile(join(cwd, ".env"), "not a template");
  await click("变更");
  const files = () =>
    page.getByRole("button", { name: "文件", exact: true }).click();
  await files();
  const notes = l('.file-tree .node[title="notes.md"]');
  await notes.click({ button: "right" });
  const menu = l(".tree-menu");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    menu.getByText("下载文件").click(),
  ]);
  assert.equal(download.suggestedFilename(), "notes.md");
  assert.equal(await readFile(await download.path(), "utf8"), notesSource);
  await l('.tree-row:has([title="src"]) .tree-more').first().click();
  await menu.getByText("复制相对路径").waitFor();
  assert.equal(await menu.getByText("下载文件").count(), 0);
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
  assert.equal(await l('.file-tree .node[title=".env"]').count(), 0);
  const template = l('.file-tree .node[title=".env.example"]');
  await template.press("Shift+F10");
  await menu.getByText("打开文件").waitFor();
  assert.equal(await menu.getByText("下载文件").count(), 0);
  assert.equal(await menu.getByText("引用路径").count(), 0);
  await menu.getByText("复制相对路径").waitFor();
  await menu.getByText("打开文件").click();
  await l(".preview").getByText("只读预览").waitFor();
  await l(".preview pre").filter({ hasText: "EXAMPLE=demo" }).waitFor();
  assert.equal(await l(".preview").getByText("编辑文件").count(), 0);
  await click("关闭 .env.example");
  console.log(
    "Read-only template menu offers open and copy, not download or insert OK",
  );
  const search = page.getByRole("searchbox", { name: "搜索项目文件" });
  await search.fill("文件");
  await l(".file-search button").first().waitFor();
  await search.press("Enter");
  await l(".preview .code-line span").first().waitFor();
  await page.getByText("返回文件树").click();
  await l(".file-tree").getByText("notes.md").click();
  await l(".preview pre").getByText("two", { exact: true }).waitFor();
  assert((await l(".preview pre").innerText()).includes("- [ ] 保持源码"));
  assert.equal(await l(".preview .task-list-item").count(), 0);
  assert.equal(await l(".file-tabs div").count(), 2);
  await click("关闭变更面板");
  await click("变更");
  await l(".file-tabs").getByText("文件.ts").click();
  await l(".preview pre").filter({ hasText: "42" }).waitFor();
  await click("关闭 src/文件.ts");
  await l(".preview pre").getByText("two", { exact: true }).waitFor();
  console.log("project search, highlight, multiple tabs and reopen OK");
  const button = (name) => page.getByRole("button", { name, exact: true });
  await button("编辑文件").click();
  const contents = page.getByLabel("文件内容", { exact: true });
  await contents.fill("one\nlocal\n");
  await click("关闭变更面板");
  await click("变更");
  assert.equal(await contents.inputValue(), "one\nlocal\n");
  await writeFile(join(cwd, "notes.md"), "one\nexternal\n");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.getByText(/磁盘版本已变化/).waitFor();
  assert(await button("保存文件").isDisabled());
  await l(".patch .minus").filter({ hasText: "external" }).waitFor();
  await l(".patch .plus").filter({ hasText: "local" }).waitFor();
  await click("双栏差异");
  const row = l(".diff-pair").filter({ hasText: "external" });
  await row.locator(".plus").filter({ hasText: "local" }).waitFor();
  await click("双栏差异");
  await button("已核对，基于新版本继续编辑").click();
  await contents.fill("one\nexternal\nlocal\n");
  await contents.evaluate((el) => el.setSelectionRange(4, 12));
  await button("引用选区或当前行").click();
  assert.match(
    await page.getByLabel("消息", { exact: true }).inputValue(),
    /@notes.md 第 2–2 行：\nexternal/,
  );
  await page.waitForFunction(
    () => document.activeElement?.getAttribute("aria-label") === "消息",
  );
  await contents.press("Control+s");
  await contents.waitFor({ state: "hidden" });
  assert.equal(
    await readFile(join(cwd, "notes.md"), "utf8"),
    "one\nexternal\nlocal\n",
  );
  await button("编辑文件").click();
  await contents.fill("verified after transport loss");
  await page.evaluate(() => {
    const request = window.fetch;
    window.savedFiles = [];
    window.fetch = async (path, init) => {
      const result = await request(path, init);
      if (
        String(path).endsWith("/files/edit") &&
        JSON.parse(init.body).op === "save"
      ) {
        window.savedFiles.push(result.status);
        return new Response("PRIVATE gateway fault", { status: 502 });
      }
      return result;
    };
  });
  await button("保存文件").click();
  await l(".preview").getByText("当前值与编辑一致，未重复写入").waitFor();
  assert.deepEqual(await page.evaluate(() => window.savedFiles), [200]);
  assert.equal(
    await readFile(join(cwd, "notes.md"), "utf8"),
    "verified after transport loss",
  );
  await button("编辑文件").click();
  await contents.fill("draft survives deletion");
  await unlink(join(cwd, "notes.md"));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await l('.preview [data-issue="filesystem.missing"]').waitFor();
  assert.equal(await contents.inputValue(), "draft survives deletion");
  assert(await button("保存文件").isDisabled());
  await writeFile(join(cwd, "notes.md"), "returned on disk");
  await click("关闭变更面板");
  await click("变更");
  await page.getByText(/磁盘版本已变化/).waitFor();
  assert.equal(await contents.inputValue(), "draft survives deletion");
  assert.equal(
    await readFile(join(cwd, "notes.md"), "utf8"),
    "returned on disk",
  );
  page.once("dialog", (dialog) => dialog.accept());
  await button("取消编辑").click();
  await contents.waitFor({ state: "hidden" });
  assert.deepEqual(await page.evaluate(() => window.savedFiles), [200]);
  console.log(
    "One save despite response loss; deletion and recreation preserve the draft OK",
  );
  await button("返回文件树").click();
  await button("新建文件").click();
  await page.getByLabel("新文件相对路径").fill("foo.txt");
  await button("创建").click();
  await button("重命名或移动").click();
  await page.getByLabel("目标相对路径").fill("src/bar.txt");
  await button("确认移动").click();
  await l(".preview b").getByText("src/bar.txt", { exact: true }).waitFor();
  await button("删除文件").click();
  await button("确认删除").click();
  await l(".file-tabs").getByText("bar.txt").waitFor({ state: "hidden" });
  await assert.rejects(readFile(join(cwd, "src/bar.txt")));
  console.log(
    "edit, external conflict, merge, line reference, create, move, delete OK",
  );
  await writeFile(join(cwd, "huge.txt"), "x".repeat(1024 * 1024 + 1));
  await button("返回文件树").click();
  assert.equal(await page.getByTitle("刷新文件树").count(), 0);
  await l(".file-tree").getByText("huge.txt").click();
  await page.getByText(/禁止覆盖/).waitFor();
  assert.equal(await button("编辑文件").count(), 0);
  await click("关闭 huge.txt");
  await button("编辑文件").click();
  await contents.fill("draft in first project");
  await click("关闭变更面板");
  const other = join(cwd, "other");
  await mkdir(other);
  await writeFile(join(other, "notes.md"), "second project");
  await click("添加项目");
  await page.getByText("手动输入路径", { exact: true }).click();
  await page.getByLabel("本机目录", { exact: true }).fill(other);
  await l(".projectForm button.solid").click();
  await page.getByText("确认并添加").click();
  await l(".projectForm").waitFor({ state: "detached" });
  await click("变更");
  await l(".file-tree").getByText("notes.md").click();
  await l(".preview pre").filter({ hasText: "second project" }).waitFor();
  assert.equal(await contents.count(), 0);
  await click("关闭变更面板");
  await l("nav section")
    .filter({ hasText: "project" })
    .getByTitle("新建项目对话")
    .click();
  await click("变更");
  assert.equal(await contents.inputValue(), "draft in first project");
  console.log("truncation and project-specific drafts OK");
});
