// LOAD_SIDEBAR=1 node tests/load/run.mjs — real BFF, isolated synthetic CLI.
import assert from "node:assert/strict";

export async function checkSidebar(page, peer) {
  const row = (p, i) => p.locator("nav .thread").filter({has: p.getByText("样本 " + i, {exact:true})});
  const pin = (p, i) => row(p, i).locator(".thread-pin");
  const folder = (p, i) =>
    p.locator("nav .folder button[aria-expanded]").nth(i);
  const waitFirst = (p, text) =>
    p.waitForFunction(
      (text) =>
        document.querySelector("nav .folder button[aria-expanded]")
          ?.textContent === text,
      text,
    );
  const pick = async (p, i, name) => {
    await row(p, i).hover();
    await row(p, i).click({ button: "right" });
    await p.getByRole("menuitem", { name, exact: true }).click();
  };
  for (const client of [page, peer]) {
    await pin(client, 999).waitFor();
    await row(client, 24).waitFor();
    assert.equal(await row(client, 25).count(), 0);
    assert.equal(await client.locator("nav .thread").count(), 225);
    assert.equal(await client.locator("nav .thread-pin").count(), 200);
    assert.equal(await client.locator("nav .folder").count(), 50);
  }
  await page.getByRole("button", { name: "加载更多", exact: true }).click();
  await row(page, 49).waitFor();
  assert.equal(await page.locator("nav .thread").count(), 250);
  console.log(
    "200 pins independent of 25+25 cursor rows, 50 folders per page OK",
  );
  await pick(page, 800, "收藏对话");
  await row(peer, 800).locator(".favorite").waitFor();
  await pick(page, 800, "取消置顶");
  await peer.locator('nav .favorites [title="样本 800"]').waitFor();
  await pick(peer, 800, "取消收藏");
  await row(peer, 800).waitFor({ state: "detached" });
  await pick(peer, 0, "置顶对话");
  await pin(page, 0).waitFor();
  assert.equal(await row(page, 0).count(), 1);
  assert.equal(
    await page.locator("nav .thread").first().locator(".thread-title").textContent(),
    "样本 0",
  );
  await Promise.all([pick(page, 801, "取消置顶"), pick(peer, 802, "取消置顶")]);
  for (const client of [page, peer]) {
    await row(client, 801).waitFor({ state: "detached" });
    await row(client, 802).waitFor({ state: "detached" });
    assert.equal(await client.locator("nav .thread-pin").count(), 198);
  }
  let queries = 0;
  page.on("request", (req) => {
    if (req.url().endsWith("/thread-pins")) queries++;
  });
  for (let i = 0; i < 3; i++) {
    const response = page.waitForResponse("**/api/v1/list");
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await response;
  }
  assert.equal(queries, 0);
  console.log(
    "Independent clients converged after concurrent writes, ordinary refresh did not read pins",
  );
  await row(page, 0).click();
  await page.getByText("样本 0 / 消息 9999", { exact: true }).waitFor();
  await page.locator("textarea").fill("stream");
  await page.getByTitle("发送", { exact: true }).click();
  await page
    .locator(".scroll article p")
    .filter({ hasText: "S0:1 " })
    .first()
    .waitFor();
  // Only sidebar dates use these fixture timestamps. Reformatting them
  // would mean idle rows rerendered for ordinary streaming deltas.
  await page.evaluate(() => {
    const format = Date.prototype.toLocaleDateString;
    window.sidebarFormats = 0;
    Date.prototype.toLocaleDateString = function (...args) {
      if (this.valueOf() >= 1699999000000 && this.valueOf() <= 1700000000000)
        window.sidebarFormats++;
      return format.apply(this, args);
    };
  });
  await page
    .locator(".scroll article p")
    .filter({ hasText: "S0:5 " })
    .first()
    .waitFor();
  assert.equal(await page.evaluate(() => window.sidebarFormats), 0);
  assert.equal(queries, 0);
  await pick(page, 1, "置顶对话");
  await pin(peer, 1).waitFor();
  await page.getByTitle("停止", { exact: true }).click();
  await page.locator(".execution").waitFor({ state: "hidden" });
  assert.equal(
    await page.locator("nav .thread").first().locator(".thread-title").textContent(),
    "样本 1",
  );
  console.log(
    "No idle row date rerenders during streaming; pinning a different chat preserved active run",
  );
  const filter = page.getByLabel("筛选项目路径");
  await filter.fill("workspace-11");
  await folder(page, 0).filter({ hasText: "workspace-11" }).waitFor();
  assert.equal(await page.locator(".folder [data-sortable]").count(), 0);
  const checkToggle = async (button) => {
    const expanded = await button.getAttribute("aria-expanded");
    await button.click();
    assert.notEqual(await button.getAttribute("aria-expanded"), expanded);
    await button.click();
    assert.equal(await button.getAttribute("aria-expanded"), expanded);
  };
  await checkToggle(folder(page, 0));
  await filter.clear();
  await waitFirst(page, "project");
  const nav = page.locator('aside[data-panel="left"] nav');
  const byName = (p, name) =>
    p.locator("nav .folder button[aria-expanded]").filter({
      has: p.getByText(name, { exact: true }),
    });
  await byName(page, "project").hover();
  const box = await nav.boundingBox();
  await page.mouse.down();
  await page.mouse.move(box.x + 30, box.y + box.height - 5, { steps: 10 });
  await page.waitForFunction(
    () =>
      document.querySelector('aside[data-panel="left"] nav').scrollTop > 100,
  );
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await folder(page, 0).click();
  await row(page, 0).waitFor({ state: "hidden" });
  const drag = async (p, a, b) => {
    await byName(p, a).hover();
    const target = await byName(p, b).boundingBox();
    await p.mouse.down();
    await p.mouse.move(target.x + 8, target.y + 12, { steps: 10 });
    await p.locator(".project-group[data-insert]").waitFor();
    await p.mouse.up();
  };
  await drag(page, "project", "workspace-3");
  await waitFirst(peer, "workspace-1");
  assert.equal(await folder(peer, 3).getAttribute("aria-expanded"), "true");
  // Delay a successful response while another client makes a different
  // move. The older response must not permanently revert the second move.
  await page.evaluate(() => {
    const send = window.fetch;
    window.fetch = async (...args) => {
      const response = await send(...args);
      if (String(args[0]).endsWith("/api/v1/project")) {
        window.fetch = send;
        window.moveStatus = response.status;
        await new Promise((resolve) => {
          window.deliverMove = resolve;
        });
      }
      return response;
    };
  });
  await drag(page, "workspace-3", "workspace-2");
  await page.waitForFunction(() => window.moveStatus);
  assert.equal(await page.evaluate(() => window.moveStatus), 200);
  await folder(peer, 1).filter({ hasText: "workspace-3" }).waitFor();
  assert.equal(
    await byName(page, "workspace-1").getAttribute("data-sortable"),
    null,
  );
  await checkToggle(byName(page, "workspace-1"));
  await drag(peer, "workspace-2", "workspace-1");
  await waitFirst(peer, "workspace-2");
  await page.evaluate(() => window.deliverMove());
  await waitFirst(page, "workspace-2");
  for (const client of [page, peer]) {
    assert.equal(await folder(client, 2).textContent(), "workspace-3");
  }
  console.log(
    "Filter disabled sorting, edge autoscroll, cross-client project order and expansion OK",
  );
}
