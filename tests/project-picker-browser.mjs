import assert from "node:assert/strict";
import { mkdir, symlink } from "node:fs/promises";
import { join } from "node:path";
import { localBrowser } from "./local-browser.mjs";

await localBrowser(
  async ({ page, cwd, click }) => {
    await page.locator(".project-context button").first().click();
    await page
      .locator(".project-picker")
      .getByRole("button", { name: "project", exact: true })
      .waitFor();
    const centers = await page
      .locator(".project-picker section button")
      .first()
      .evaluate((el) =>
        [...el.querySelectorAll("svg,.project-name")].map((n) => {
          const r = n.getBoundingClientRect();
          return r.y + r.height / 2;
        }),
      );
    assert.equal(centers.length, 2);
    assert(Math.max(...centers) - Math.min(...centers) < 2);
    await page.getByRole("button", { name: "浏览文件夹" }).click();
    const picker = page.getByRole("region", { name: "浏览文件夹" });
    const folder = (name) => picker.getByRole("button", { name, exact: true });
    await folder("group").waitFor();
    assert.equal(await folder("选择此文件夹").isDisabled(), true);
    assert.equal(await folder(".codex").count(), 0);
    assert.equal(await folder("symlink").count(), 0);
    await picker.getByLabel("筛选当前目录").fill("group");
    assert.equal(await folder("project").count(), 0);
    await folder("group").click();
    await folder("nested").click();
    await folder("返回上一级").click();
    await folder("nested").click();
    await folder("选择此文件夹").click();
    await page.getByText("已选目录：~/group/nested", { exact: true }).waitFor();
    await page.getByRole("button", { name: "检查目录", exact: true }).click();
    await page.getByRole("button", { name: "确认并添加", exact: true }).click();
    await page.getByTitle("~/group/nested", { exact: true }).first().waitFor();

    await click("添加项目");
    await page.getByText("手动输入路径", { exact: true }).click();
    await page.getByLabel("本机目录", { exact: true }).fill("~/manual");
    await page.getByRole("button", { name: "检查目录", exact: true }).click();
    await page.getByRole("button", { name: "确认并添加", exact: true }).click();
    await page.getByTitle("~/manual", { exact: true }).first().waitFor();
    assert.equal(await page.getByTitle(cwd, { exact: true }).count(), 0);
    console.log(
      "Project selection, directory browsing, and manual ~/ paths verified",
    );
  },
  async ({ root, cwd }) => {
    await mkdir(join(root, "group", "nested"), { recursive: true });
    await mkdir(join(root, "manual"));
    await symlink(cwd, join(root, "symlink"));
  },
);
