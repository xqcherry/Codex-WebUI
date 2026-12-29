// Isolated HOME, real authenticated BFF. Only isolated CLI state; callers may configure a loopback model.
import { chineseUI } from "./chinese-ui.mjs";
import { chromium, firefox } from "playwright";

import { createServer } from "node:http";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { codexLauncher } from "../apps/bff/compat.mts";
// The browser runner and Playwright stay in the source tree; both app
// entrypoints start inside the selected package (with its own dependencies).
const appRoot = process.env.TEST_APP_ROOT
  ? resolve(process.env.TEST_APP_ROOT)
  : fileURLToPath(new URL("..", import.meta.url));

// Playwright cannot grant clipboard permissions on Firefox. Exercise the
// transfer on that page only; Chromium still verifies the real clipboard.
export async function prepareClipboard(page) {
  if (process.env.TEST_BROWSER !== "firefox")
    return page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate(() => {
    let text = "";
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        readText: async () => text,
        writeText: async (value) => {
          text = value;
        },
      },
    });
  });
}

export async function localBrowser(
  run,
  prepare,
  pageOptions,
  language = "zh-CN",
) {
  const root = await mkdtemp(join(tmpdir(), "webui-browser-"));
  const cwd = join(root, "project"),
    home = join(root, ".codex");
  try {
    await mkdir(cwd);
    await mkdir(home, { mode: 0o700 });
    await prepare?.({ root, home, cwd });
    return await browserInProfile(
      { root, home, cwd },
      run,
      pageOptions,
      language,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

// Never removes or provisions a caller-owned profile. The real-provider
// entrypoint validates and provisions its dedicated profile independently.
export async function browserInProfile(
  { root, home, cwd, quiet = false },
  run,
  pageOptions,
  language = "zh-CN",
) {
  let child, browser;
  try {
    const reserved = createServer().listen(0, "127.0.0.1");
    await once(reserved, "listening");
    const env = {
      HOME: root,
      CODEX_HOME: home,
      PATH: process.env.PATH,
      LANG: "C.UTF-8",
      CODEX_BIN: await codexLauncher(),
      PORT: String(reserved.address().port),
    };
    reserved.close();
    await once(reserved, "close");
    browser = process.env.TEST_BROWSER === "firefox"
      ? await firefox.launch()
      : await chromium.launch({ executablePath: process.env.CHROMIUM });
    const page = await browser.newPage(pageOptions);
    const english = language === "en";
    if (!english) await chineseUI(page);
    page.setDefaultTimeout(9000);
    const l = (s) => page.locator(s);

    const link = (rotate = false) =>
      execFileSync(
        process.execPath,
        ["apps/bff/open.mts", rotate ? "--rotate" : "--link"],
        { cwd: appRoot, env, encoding: "utf8" },
      ).trim();
    let origin;
    async function pair() {
      child = spawn(process.execPath, ["apps/bff/main.mts"], {
        cwd: appRoot,
        env,
        stdio: ["ignore", "pipe", quiet ? "ignore" : "inherit"],
      });
      await once(child.stdout, "data", { signal: AbortSignal.timeout(12000) });
      const url = origin || link();
      origin = new URL(url).origin;
      await page.goto(url);
    }
    async function restart() {
      await page.goto("about:blank");
      const exit = once(child, "exit");
      child.kill();
      const [code, signal] = await exit;
      if (code !== 0) throw Error("BFF shutdown: " + (signal ?? code));
      await pair();
    }
    try {
      await pair();
      await page
        .getByTitle(english ? "Add project" : "添加项目", { exact: true })
        .click();
      await page.getByRole("button", { name: "project", exact: true }).click();
      await page
        .getByRole("button", {
          name: english ? "Select this folder" : "选择此文件夹",
          exact: true,
        })
        .click();
      await page.getByText(english ? "Confirm and add" : "确认并添加").click();
      await l(".projectForm").waitFor({ state: "detached" });

      const click = (title) => page.getByTitle(title, { exact: true }).click();
      await run({ cwd, page, l, click, restart, home, link });
    } catch (e) {
      if (!quiet) console.log((await l("body").innerText()).slice(-350));
      throw e;
    }
  } finally {
    await browser?.close();
    if (child && child.exitCode === null) {
      child.kill();
      await once(child, "exit");
    }
  }
}

export function threadByTitle(scope, title) {
  const text = typeof title === "string"
    ? new RegExp("^" + RegExp.escape(title) + "$")
    : title;
  return scope.locator("button.thread").filter({
    has: scope.page().locator(".thread-title").filter({ hasText: text }),
  });
}

export function activeThreadTitle(scope) {
  return scope.locator('button.thread[aria-current="page"] .thread-title').textContent();
}
