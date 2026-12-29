import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { localBrowser } from "./local-browser.mjs";

await localBrowser(
  async ({ page, cwd, click }) => {
    await page.getByRole("button", { name: /^设置/ }).click();
    const settings = page.getByRole("dialog", { name: "设置", exact: true });
    if (process.env.SETTINGS_LAYOUT_BASELINE === "1") {
      await settings
        .getByRole("button", { name: "授权项目", exact: true })
        .click();
      assert.equal(
        await settings.locator("#settings-3").evaluate((el) => el.open),
        true,
      );
      await settings
        .getByRole("button", { name: "网络与代理", exact: true })
        .count();
      assert.equal(await settings.locator("#settings-0").isVisible(), true);
      console.log(
        "Previous settings used scroll anchors and showed multiple sections together",
      );
      return;
    }

    const navigation = settings.getByRole("navigation", { name: "设置分类" });
    const category = (name) =>
      navigation.getByRole("button", { name, exact: true });
    const body = settings.locator(".settings-content");
    const heading = (name) => body.getByRole("heading", { name, exact: true });
    const action = (name) => body.getByRole("button", { name, exact: true });

    await heading("账号与模型").waitFor();
    await body.getByRole("heading", { name: "账号", exact: true }).waitFor();
    await body.getByRole("heading", { name: "模型", exact: true }).waitFor();
    const capacity = action("最大并发任务数");
    const input = body.getByRole("textbox", { name: "并发上限" });
    const save = action("保存");
    await capacity.click();
    await page.getByRole("option", { name: "自定义" }).click();
    assert.equal(await input.inputValue(), "3");
    for (const bad of ["", "0", "-1", "1.5", "9007199254740992"]) {
      await input.fill(bad);
      assert(await save.isDisabled());
    }
    await input.fill("8");
    const failSave = (route) =>
      route.request().postDataJSON().maxConcurrentTasks === 8
        ? route.fulfill({ status: 409, json: { error: "操作失败" } })
        : route.continue();
    await page.route("**/preferences", failSave);
    await save.click();
    await body.getByText("操作与当前状态冲突", { exact: true }).waitFor();
    await action("保留草稿并使用最新基线").click();
    assert.equal(await input.inputValue(), "8");
    await page.unroute("**/preferences", failSave);
    const saved = page.waitForResponse(
      (r) =>
        r.url().endsWith("/preferences") &&
        r.request().postDataJSON().maxConcurrentTasks === 8,
    );
    await save.click();
    const response = await saved;
    assert.deepEqual(response.request().postDataJSON(), {
      maxConcurrentTasks: 8,
      expectedLimit: 0,
    });
    assert.equal((await response.json()).maxConcurrentTasks, 8);
    const weight = (locator) =>
      locator.evaluate((el) => getComputedStyle(el).fontWeight);
    assert.equal(
      await weight(action("模型与推理强度").locator("span")),
      await weight(body.getByText("提供商", { exact: true })),
    );

    assert.equal(await body.getByText("当前项目 · CLI 配置").count(), 0);
    const rail = await navigation.boundingBox();
    assert(rail.x + rail.width < (await body.boundingBox()).x);
    assert.equal(await body.getByText("在途请求").count(), 0);
    assert.equal(
      await body.getByText("已授权项目", { exact: false }).count(),
      0,
    );
    await action("默认模型与权限").click();
    await heading("默认模型与权限").waitFor();
    await action("返回设置").click();
    assert.equal(
      await action("默认模型与权限").evaluate(
        (el) => el === document.activeElement,
      ),
      true,
    );

    await category("本机诊断").click();
    await heading("本机诊断").waitFor();
    assert(
      await body.locator(".cli-version-label").evaluate((el) => {
        const version = el.querySelector("small").getBoundingClientRect();
        const label = document.createRange();
        label.selectNode(el.firstChild);
        const title = label.getBoundingClientRect();
        return (
          title.right <= version.left &&
          Math.abs(
            version.y + version.height / 2 - title.y - title.height / 2,
          ) <= 2
        );
      }),
    );

    await body.getByText("已连接", { exact: true }).waitFor();
    assert.equal(await body.getByText("在途请求").isVisible(), false);
    await body.getByText("高级诊断", { exact: true }).click();
    await body.getByText("在途请求").waitFor();
    await body.getByText("可选模型").waitFor();

    await category("项目与权限").click();
    await heading("项目与权限").waitFor();
    assert(
      await body
        .locator(".settings-projects li")
        .first()
        .evaluate((el) => {
          const icon = el.querySelector("svg").getBoundingClientRect();
          const name = el
            .querySelector(".project-name")
            .getBoundingClientRect();
          return (
            !el.textContent.includes("/project") &&
            icon.right < name.left &&
            Math.abs(icon.y + icon.height / 2 - name.y - name.height / 2) <= 2
          );
        }),
    );

    assert(
      await body
        .locator(".settings-section-heading h3")
        .filter({ hasText: "已授权项目" })
        .evaluate((h) => {
          const r = h.getBoundingClientRect(),
            c = h.querySelector("small").getBoundingClientRect();
          return Math.abs(r.y + r.height / 2 - c.y - c.height / 2) < 2;
        }),
    );
    await body
      .locator(".settings-projects")
      .getByText("project", { exact: true })
      .waitFor();
    assert.equal(await body.getByText("固定", { exact: true }).count(), 0);
    await action("添加项目").click();
    await body.getByRole("button", { name: "other", exact: true }).click();
    await action("选择此文件夹").click();
    await action("确认并添加").click();
    await body
      .locator(".settings-projects")
      .getByText("other", { exact: true })
      .waitFor();

    const project = (name) => action(name + "的项目操作");
    const menu = (name) =>
      settings.getByRole("menuitem", { name, exact: true });
    const firstProject = async (path) => {
      await body
        .locator(".settings-projects li")
        .first()
        .getByText(path, { exact: true })
        .waitFor();
      assert.equal(
        await page.locator('aside[data-panel="left"] nav .folder button[aria-expanded]').first().textContent(),
        path,
      );
    };
    await project("project").click();
    await menu("上移").click();
    await firstProject("project");
    await project("project").click();
    await menu("下移").click();
    await firstProject("other");
    await project("project").click();
    await menu("固定").click();
    await firstProject("project");
    await project("project").click();
    await menu("取消固定").click();
    await project("project").click();
    await menu("固定").waitFor();
    await page.keyboard.press("Escape");
    await project("other").click();
    page.once("dialog", (confirm) => confirm.accept());
    await menu("移除授权").click();
    await body
      .locator(".settings-projects")
      .getByText("other", { exact: true })
      .waitFor({ state: "detached" });
    assert.equal(
      await readFile(join(cwd, "../other/still-here"), "utf8"),
      "kept",
    );

    await category("外观与交互").click();
    const compact = body.getByRole("switch", { name: "紧凑模式" });
    await compact.click();
    assert.equal(await compact.getAttribute("aria-checked"), "true");
    await action("深色").click();
    assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");
    await action("浅色").click();
    await action("快捷键").click();
    await heading("快捷键").waitFor();
    await action("返回设置").click();
    await heading("外观与交互").waitFor();

    await page.setViewportSize({ width: 360, height: 690 });
    await category("账号与模型").click();
    assert.equal(await input.inputValue(), "8");
    // Apply a real, CAS-protected write but lose its HTTP response. The UI
    // must verify the actual value once, never repeat the mutation.
    await page.evaluate(() => {
      const request = window.fetch;
      window.capacityWrites = [];
      window.fetch = async (path, init) => {
        const response = await request(path, init);
        if (String(path).endsWith("/preferences") && init?.body) {
          const value = JSON.parse(init.body);
          if (value.maxConcurrentTasks === 9) {
            const { maxConcurrentTasks } = await response.json();
            window.capacityWrites.push([
              value.expectedLimit,
              response.status,
              maxConcurrentTasks,
            ]);
            return new Response("PRIVATE gateway response", { status: 502 });
          }
        }
        return response;
      };
    });
    await input.fill("9");
    await save.click();
    await body.getByText("当前值与编辑一致，未重复写入").waitFor();
    assert.deepEqual(await page.evaluate(() => window.capacityWrites), [
      [8, 200, 9],
    ]);
    assert.equal(await input.inputValue(), "9");
    assert(await save.isDisabled());
    assert(!(await body.innerText()).includes("PRIVATE"));
    assert(await body.evaluate((el) => el.scrollWidth <= el.clientWidth));
    await capacity.click();
    await page.getByRole("option", { name: "不限制" }).click();
    await input.waitFor({ state: "hidden" });
    await category("通知与桌面").click();
    await action("安装为独立窗口").waitFor();
    assert(await settings.evaluate((el) => el.scrollWidth <= el.clientWidth));
    await settings.getByRole("button", { name: "锁定并断开" }).waitFor();
    await click("关闭");
    await page.getByTitle("展开侧栏", { exact: true }).click();
    await page.getByRole("button", { name: /^设置/ }).click();
    await heading("通知与桌面").waitFor();
    console.log(
      "Settings categories, details and focus, diagnostics, project actions, themes, and mobile layout verified",
    );
  },
  async ({ root, home }) => {
    await mkdir(join(home, "webui"), { mode: 0o700 });
    await writeFile(
      join(home, "webui", "preferences.json"),
      JSON.stringify({
        version: 1,
        value: { theme: "system", left: 264, right: 400 },
      }),
      { mode: 0o600 },
    );
    await mkdir(join(root, "other"));
    await writeFile(join(root, "other", "still-here"), "kept");
  },
);
