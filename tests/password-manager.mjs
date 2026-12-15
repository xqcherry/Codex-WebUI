// Provide the verified, unpacked Chromium build from Bitwarden's official release.
// This test uses a disposable, signed-out profile. No vault or personal extensions.
import { chineseUI } from "./chinese-ui.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile, realpath } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";
import { localBrowser } from "./local-browser.mjs";

assert(
  process.env.BITWARDEN_DIR,
  "set BITWARDEN_DIR to a verified Chromium extension directory",
);
const extension = await realpath(process.env.BITWARDEN_DIR);
assert(!extension.includes(","));
const manifest = JSON.parse(
  await readFile(join(extension, "manifest.json"), "utf8"),
);
await localBrowser(async ({ home, cwd }) => {
  const env = {
    PATH: process.env.PATH,
    HOME: home,
    CODEX_HOME: home,
    LANG: "C.UTF-8",
  };
  const context = await chromium.launchPersistentContext(
    join(cwd, "test-profile"),
    {
      executablePath: process.env.CHROMIUM,
      channel: "chromium",
      headless: true,
      env,
      args: [
        "--disable-extensions-except=" + extension,
        "--load-extension=" + extension,
      ],
    },
  );
  try {
    const worker =
      context.serviceWorkers()[0] ??
      (await context.waitForEvent("serviceworker", { timeout: 12000 }));
    const details = await worker.evaluate(() => ({
      id: chrome.runtime.id,
      version: chrome.runtime.getManifest().version,
      name: chrome.runtime.getManifest().name,
    }));
    assert.match(details.name, /Bitwarden/i);
    assert.equal(details.version, manifest.version);
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const session = await context.newCDPSession(page);
    const parsed = new Set();
    session.on("Debugger.scriptParsed", ({ url }) => {
      if (url.startsWith("chrome-extension://" + details.id + "/"))
        parsed.add(new URL(url).pathname);
    });
    await session.send("Debugger.enable");
    const [url, line] = execFileSync(process.execPath, ["apps/bff/open.mts"], {
      env,
      encoding: "utf8",
    })
      .trim()
      .split("\n");
    await chineseUI(page);
    await page.goto(url);
    await page.bringToFront();
    const field = page.getByLabel("访问密钥");
    await field.click();
    await page.waitForTimeout(1000);
    console.log("Bitwarden", details.version, "content scripts", [...parsed]);
    assert(
      [...parsed].some((path) => /autofill/i.test(path)),
      "autofill content script missing",
    );
    assert.equal(await field.getAttribute("autocomplete"), "one-time-code");
    assert.equal(await field.getAttribute("data-bwignore"), "true");
    const ticket = line.split("：")[1];
    await field.fill(ticket);
    await page.getByRole("button", { name: "连接", exact: true }).click();
    const editor = page.getByLabel("消息", { exact: true });
    await editor.click();
    await editor.pressSequentially("draft");
    await page.waitForTimeout(1000);
    assert.equal(await editor.getAttribute("data-bwignore"), "true");
    assert.equal(await editor.inputValue(), "draft");
    assert.equal(await page.locator("form input[name=code]").count(), 0);
    assert(
      await page.evaluate(
        (code) =>
          !location.href.includes(code) &&
          !document.body.innerHTML.includes(code) &&
          !Array.from(document.querySelectorAll("input,textarea")).some((el) =>
            el.value.includes(code),
          ),
        ticket,
      ),
    );
    const residue = await page.evaluate(() =>
      Array.from(
        document.querySelectorAll(
          "iframe,[data-bitwarden-watching],bitwarden-autofill-overlay",
        ),
      ).map((el) => el.tagName),
    );
    assert.deepEqual(residue, []);
    assert(
      await editor.evaluate(
        (el) => el.form === null && document.activeElement === el,
      ),
    );
    console.log(
      "pairing form removed, ticket absent, editor isolated and focused",
    );
  } finally {
    await context.close();
  }
});
