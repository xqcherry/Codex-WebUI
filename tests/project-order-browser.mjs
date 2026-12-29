import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join, dirname } from "node:path";
import { localBrowser } from "./local-browser.mjs";

await localBrowser(async ({ page, cwd, click, restart }) => {
  const other = join(dirname(cwd), "second");
  await mkdir(other);
  const request = page.waitForRequest("**/api/v1/projects");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const headers = (await request).headers();
  const post = (route, body) =>
    page.evaluate(
      async ({ route, body, token, device }) => {
        const res = await fetch("/api/v1/" + route, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Webui": "1",
            "X-Page": token,
            "X-Device": device,
          },
          body: JSON.stringify(body),
        });
        return { status: res.status, data: await res.json() };
      },
      { route, body, token: headers["x-page"], device: headers["x-device"] },
    );
  const folders = page.locator(
    'aside[data-panel="left"] nav .folder button[aria-expanded]',
  );
  const order = async (first, second) => {
    await folders.filter({ hasText: first }).waitFor();
    await folders.filter({ hasText: second }).waitFor();
    await page.waitForFunction(
      (first) =>
        document
          .querySelector(
            'aside[data-panel="left"] nav .folder button[aria-expanded]',
          )
          ?.textContent.includes(first),
      first,
    );
    assert.deepEqual(await folders.allTextContents(), [first, second]);
  };
  const resolved = await post("resolve", { cwd: other });
  assert.equal(resolved.status, 200);
  assert.equal(
    (await post("project", { op: "add", ...resolved.data })).status,
    200,
  );
  await order("second", "project");
  const move = { op: "move", cwd, anchorCwd: other, position: "before" };
  assert.equal((await post("project", move)).status, 200);
  await order("project", "second");
  const folder = (name) =>
    folders.and(page.locator("[data-sortable]")).filter({ hasText: name });
  const project = folder("project");
  assert.equal(await page.locator(".folder button").count(), 4);
  const expanded = await project.getAttribute("aria-expanded");
  await project.click();
  assert.notEqual(await project.getAttribute("aria-expanded"), expanded);
  await project.press("Enter");
  assert.equal(await project.getAttribute("aria-expanded"), expanded);
  const writes = [];
  page.on("request", (request) => {
    if (
      request.url().endsWith("/api/v1/project") &&
      request.postDataJSON()?.op === "move"
    )
      writes.push(request.postDataJSON());
  });
  async function drag(source, destination) {
    await folder(source).hover();
    const target = await folder(destination).boundingBox();
    await page.mouse.down();
    await page.mouse.move(
      target.x + target.width / 2,
      target.y + target.height / 2,
      { steps: 8 },
    );
    await page.locator(".project-ghost").waitFor();
  }
  // Dropping on the button itself must not emit a disclosure click.
  const box = await project.boundingBox();
  await page.mouse.move(box.x + 20, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 25, box.y + box.height / 2);
  assert.equal(await page.locator(".project-ghost").count(), 0);
  await page.mouse.move(box.x + 30, box.y + box.height / 2);
  await page.locator(".project-ghost").waitFor();
  await page.mouse.up();
  assert.equal(await project.getAttribute("aria-expanded"), expanded);
  const insert = page.locator(".project-group[data-insert]");
  await drag("project", "second");
  await insert.waitFor();
  assert.equal(await insert.getAttribute("data-insert"), "after");
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await page.locator(".project-ghost").waitFor({ state: "hidden" });
  assert.equal(writes.length, 0);
  assert.equal(await project.getAttribute("aria-expanded"), expanded);
  await drag("project", "second");
  await insert.waitFor();
  await page.mouse.up();
  await order("second", "project");
  await project.waitFor();
  assert.equal(await project.getAttribute("aria-expanded"), expanded);
  assert.deepEqual(writes, [{ ...move, position: "after" }]);
  await project.press("Space");
  await page.locator(".project-ghost").waitFor();
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );
  await page.keyboard.press("ArrowUp");
  await insert.waitFor();
  await page.keyboard.press("Space");
  await order("project", "second");
  await project.waitFor();
  assert.equal(await project.getAttribute("aria-expanded"), expanded);
  assert.deepEqual(writes, [{ ...move, position: "after" }, move]);
  await page.route(
    "**/api/v1/project",
    (route) => route.fulfill({ status: 409, json: { error: "移动写入失败" } }),
    { times: 1 },
  );
  await drag("project", "second");
  await insert.waitFor();
  await page.mouse.up();
  await page.locator('[data-issue="operation.conflict"]').waitFor();
  await order("project", "second");
  assert.equal(writes.length, 3);
  console.log("Drag cancel, mouse, keyboard, one write and rollback OK");
  await drag("project", "second");
  await insert.waitFor();
  assert.equal((await post("project", { op: "pin", cwd })).status, 200);
  await page.locator(".project-ghost").waitFor({ state: "hidden" });
  await page.mouse.up();
  await drag("project", "second");
  await page.mouse.up();
  await page.locator(".project-ghost").waitFor({ state: "hidden" });
  assert.equal(writes.length, 3);
  assert.equal((await post("project", { op: "pin", cwd: other })).status, 200);
  await page.locator(".folder .lucide-pin").nth(1).waitFor();
  await drag("project", "second");
  await insert.waitFor();
  await page.mouse.up();
  await order("second", "project");
  await project.waitFor();
  assert.equal(writes.length, 4);
  await drag("project", "second");
  await insert.waitFor();
  await page.mouse.up();
  await order("project", "second");
  await project.waitFor();
  assert.equal(writes.length, 5);
  assert.equal((await post("project", { op: "pin", cwd: other })).status, 200);
  console.log(
    "Pin change cancelled drag, cross-group blocked and within-group moves OK",
  );
  assert.equal(
    (await post("project", { ...move, position: "after" })).status,
    409,
  );
  assert.equal(
    (await post("project", { ...move, position: "invalid" })).status,
    400,
  );
  assert.equal((await post("project", { op: "pin", cwd })).status, 200);
  await restart();
  await order("project", "second");
  console.log(
    "project move, notification, cross-group rejection and restart OK",
  );
  if (process.env.TEST_BROWSER !== "firefox") {
    const session = await page.context().newCDPSession(page);
    await session.send("Emulation.setTouchEmulationEnabled", { enabled: true });
    await page.setViewportSize({ width: 390, height: 780 });
    await click("展开侧栏");
    await project.waitFor();
    const point = async (name) => {
      const box = await folder(name).boundingBox();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const touch = (type, ...touchPoints) =>
      session.send("Input.dispatchTouchEvent", { type, touchPoints });
    const start = await point("project"),
      end = await point("second");
    const initial = writes.length;
    await touch("touchStart", start);
    await touch("touchMove", end);
    await touch("touchEnd");
    assert.equal(writes.length, initial);
    await touch("touchStart", start);
    await page.locator(".project-ghost").waitFor();
    await touch("touchMove", end);
    await insert.waitFor();
    await touch("touchEnd");
    await order("second", "project");
    await project.waitFor();
    assert.equal(writes.length, initial + 1);
    await page.reload();
    await click("展开侧栏");
    await order("second", "project");
    console.log("Touch swipe did not write; long press reordered once");
  }
});
