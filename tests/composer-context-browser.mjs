import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { localBrowser } from "./local-browser.mjs";

await localBrowser(
  async ({ page, l, cwd }) => {
    const context = l(".compose .project-context");
    const branch = context.getByText("main", { exact: true });
    await branch.waitFor();
    assert.equal(await l(".native-statusline").count(), 0);
    assert(
      (await context.boundingBox()).y <
        (await l(".compose .editor").boundingBox()).y,
    );
    await branch.click();
    await l(".git-summary").waitFor();
    await context.getByText("project", { exact: true }).click();
    await page
      .context()
      .grantPermissions(["clipboard-read", "clipboard-write"]);
    await l(".project-actions .copy").click();
    await l(".project-actions").getByText("已复制").waitFor();
    assert.equal(
      await page.evaluate(() => navigator.clipboard.readText()),
      cwd,
    );
    await l(".project-actions").getByText("打开文件夹").click();
    await l(".file-search").waitFor();
    console.log(
      "Composer context: position, implicit status, branch and files OK",
    );
  },
  async ({ cwd }) => execFileSync("git", ["init", "-q", "-b", "main", cwd]),
);
