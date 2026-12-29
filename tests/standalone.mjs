// Use a disposable Chromium profile and XDG directories, not the user's browser.
import { chineseUI } from "./chinese-ui.mjs";
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import Fastify from "fastify";
import assets from "@fastify/static";
const root = await mkdtemp(join(tmpdir(), "webui-install-"));
const app = Fastify();
app.register(assets, {
  root: resolve(process.env.TEST_APP_ROOT || ".", "apps/web/dist"),
});
app.post("/api/v1/:key", async (r, reply) => {
  switch (r.params.key) {
    case "session":
      return { page: "test", factor: "test" };
    case "events":
      return reply
        .type("text/event-stream")
        .send(
          'data: {"type":"sync","payload":{"runs":[],"requests":[],"state":{"online":true}}}\n\n',
        );
    case "status":
      return { profile: { username: "test" } };
    case "preferences":
      return { theme: "system", left: 264, right: 400 };
    case "projects":
    case "models":
      return [];
    case "thread-pins":
    case "list":
      return { items: [] };
    default:
      return {};
  }
});
let context;
try {
  const manifestId = (await app.listen({ host: "127.0.0.1", port: 0 })) + "/";
  const env = { HOME: root, PATH: process.env.PATH, LANG: "C.UTF-8" };
  for (const key of [
    "XDG_CONFIG_HOME",
    "XDG_DATA_HOME",
    "XDG_CACHE_HOME",
    "XDG_RUNTIME_DIR",
  ]) {
    env[key] = join(root, key);
    await mkdir(env[key], { mode: 0o700 });
  }
  context = await chromium.launchPersistentContext(join(root, "profile"), {
    env,
    executablePath: process.env.CHROMIUM,
    channel: "chromium",
    headless: true,
    viewport: null,
  });
  context.setDefaultTimeout(7000);
  const normal = await context.newPage();
  await chineseUI(normal);
  await normal.goto(manifestId);
  const cdp = await context.newCDPSession(normal);
  await cdp.send("Page.enable");
  const manifest = await cdp.send("Page.getAppManifest");
  assert.deepEqual(manifest.errors, []);
  assert.equal(JSON.parse(manifest.data).display, "standalone");
  assert.deepEqual(
    (await cdp.send("Page.getInstallabilityErrors")).installabilityErrors,
    [],
  );
  await cdp.send("PWA.install", { manifestId });
  try {
    await cdp.send("PWA.changeAppUserSettings", {
      manifestId,
      displayMode: "standalone",
    });
    const [page] = await Promise.all([
      context.waitForEvent("page"),
      cdp.send("PWA.launch", { manifestId }),
    ]);
    await page.waitForURL(manifestId);
    assert(
      await page.evaluate(
        () => matchMedia("(display-mode: standalone)").matches,
      ),
    );
    await page.locator("form input").fill("synthetic");
    await page.locator("form button").click();
    await page.locator("main").waitFor();
    const sidebar = page.getByTitle("展开侧栏", { exact: true });
    if (await sidebar.isVisible()) await sidebar.click();
    await page.getByRole("button", { name: /设置/ }).click();
    await page.getByRole("button", { name: "通知与桌面", exact: true }).click();
    assert(await page.getByText("已在独立窗口中运行").isDisabled());
    console.log(
      "Chromium installed, launched in standalone mode, settings confirmed",
    );
  } finally {
    await cdp.send("PWA.uninstall", { manifestId });
    console.log("test PWA uninstalled");
  }
} finally {
  await context?.close();
  await app.close();
  await rm(root, { recursive: true, force: true });
}
