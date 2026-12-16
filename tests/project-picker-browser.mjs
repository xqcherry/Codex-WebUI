import assert from "node:assert/strict";
import { chmod, mkdir, rm, symlink } from "node:fs/promises";
import { join } from "node:path";
import { localBrowser } from "./local-browser.mjs";

await localBrowser(
  async ({ page, cwd }) => {
    async function checkWelcome() {
      const title = await page.locator(".welcome h1").boundingBox();
      const editor = await page.locator(".welcome .editor").boundingBox();
      const center = (box) => box.x + box.width / 2;
      assert(Math.abs(center(title) - center(editor)) < 2);
      assert(title.y < page.viewportSize().height / 2);
      assert(title.y + title.height <= editor.y);
    }
    await page.locator(".welcome h1 span").waitFor();
    await checkWelcome();
    await page.reload();
    await page.getByText("今天想做什么？", { exact: true }).waitFor();
    await checkWelcome();
    await page.setViewportSize({ width: 390, height: 800 });
    await page.getByTitle("展开侧栏", { exact: true }).waitFor();
    await checkWelcome();
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.getByTitle("展开侧栏", { exact: true }).click();
    await page.getByTitle("添加项目", { exact: true }).waitFor();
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
    const select = page.getByRole("button", {
      name: "选择此文件夹",
      exact: true,
    });
    await folder("group").waitFor();
    assert.equal(await select.isDisabled(), true);
    assert.equal(await folder(".codex").count(), 0);
    assert.equal(await folder("symlink").count(), 0);
    await folder("read-only").click();
    await folder("新建文件夹").click();
    const createName = picker.getByLabel("文件夹名称");
    await createName.fill("denied");
    await createName.press("Enter");
    await picker.getByText("没有权限在此创建文件夹").waitFor();
    assert.equal(await createName.inputValue(), "denied");
    await createName.press("Escape");
    await folder("~/").click();
    await folder("removed").click();
    await folder("新建文件夹").click();
    await rm(join(cwd, "..", "removed"), { recursive: true });
    await createName.fill("gone");
    await createName.press("Enter");
    await picker.getByText("目录不可浏览").waitFor();
    await createName.press("Escape");
    await folder("~/").click();
    await folder("group").waitFor();
    await picker.getByLabel("筛选当前目录").fill("group");
    assert.equal(await folder("project").count(), 0);
    await folder("group").click();
    await folder("nested").click();
    await folder("返回上一级").click();
    await folder("nested").click();
    await folder("新建文件夹").click();
    const input = picker.getByLabel("文件夹名称");
    await input.fill("../bad");
    await input.press("Enter");
    await picker.getByText("文件夹名称无效").waitFor();
    assert.equal(await input.inputValue(), "../bad");
    await input.press("Escape");
    await folder("新建文件夹").click();
    await input.fill("子目录");
    await input.press("Enter");
    await folder("子目录/").waitFor();
    const crumbs = picker.locator("nav");
    assert.equal(await crumbs.textContent(), "~/group/nested/子目录/");
    assert(
      await crumbs.evaluate(
        (el) => new Set([...el.children].map((c) => c.offsetTop)).size === 1,
      ),
    );
    await folder("nested/").click();
    await folder("子目录").waitFor();
    const longName = "long-name-".repeat(10);
    await page.setViewportSize({ width: 320, height: 640 });
    await folder(longName).click();
    await folder(longName + "/").waitFor();
    assert(
      await crumbs.evaluate(
        (el) => el.scrollWidth > el.clientWidth && el.scrollLeft > 0,
      ),
    );
    assert(
      await page
        .locator("dialog[open]")
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    );
    await folder("返回上一级").click();
    await page.setViewportSize({ width: 1280, height: 800 });
    await folder("新建文件夹").click();
    await input.fill("子目录");
    await input.press("Enter");
    await picker.getByText("已存在同名文件或文件夹").waitFor();
    await input.press("Escape");
    await select.click();

    await page.getByRole("button", { name: "确认并添加", exact: true }).click();
    await page.getByTitle("~/group/nested", { exact: true }).first().waitFor();

    await page.locator(".project-context button").first().click();
    await page.getByRole("button", { name: "浏览文件夹" }).click();
    await page.getByText("手动输入路径", { exact: true }).click();
    await page.getByLabel("本机目录", { exact: true }).fill("~/manual");
    await select.click();
    await page.getByRole("button", { name: "确认并添加", exact: true }).click();
    await page.getByTitle("~/manual", { exact: true }).first().waitFor();
    assert.equal(await page.getByTitle(cwd, { exact: true }).count(), 0);
    console.log(
      "Project selection, directory browsing, and manual ~/ paths verified",
    );
  },
  async ({ root, cwd }) => {
    await mkdir(join(root, "group", "nested"), { recursive: true });
    await mkdir(join(root, "group", "nested", "long-name-".repeat(10)));
    await mkdir(join(root, "removed"));
    await mkdir(join(root, "read-only"));
    await chmod(join(root, "read-only"), 0o555);
    await mkdir(join(root, "manual"));
    await symlink(cwd, join(root, "symlink"));
  },
);
