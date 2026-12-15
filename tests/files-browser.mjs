import { localBrowser } from "./local-browser.mjs";
import assert from "node:assert/strict";
import { writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
await localBrowser(async ({ cwd, page, l, click }) => {
  await mkdir(join(cwd, "src"));
  await writeFile(join(cwd, "src", "文件.ts"), "const value = 42;\n");
  await writeFile(join(cwd, "notes.md"), "one\ntwo\n");
  await click("变更");
  const files = () =>
    page.getByRole("button", { name: "文件", exact: true }).click();
  await files();
  const search = page.getByRole("searchbox", { name: "搜索项目文件" });
  await search.fill("文件");
  await l(".file-search button").first().waitFor();
  await search.press("Enter");
  await l(".preview .code-line span").first().waitFor();
  await page.getByText("返回文件树").click();
  await l(".file-tree").getByText("notes.md").click();
  await l(".preview pre").getByText("two", { exact: true }).waitFor();
  assert.equal(await l(".file-tabs div").count(), 2);
  await click("关闭变更面板");
  await click("变更");
  await l(".file-tabs").getByText("文件.ts").click();
  await l(".preview pre").filter({ hasText: "42" }).waitFor();
  await click("关闭 src/文件.ts");
  await l(".preview pre").getByText("two", { exact: true }).waitFor();
  console.log("project search, highlight, multiple tabs and reopen OK");
});
