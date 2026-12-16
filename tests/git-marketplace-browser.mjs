import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import {
  mkdir,
  readFile,
  writeFile,
  access,
  appendFile,
} from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { parse } from "smol-toml";
import { localBrowser } from "./local-browser.mjs";

const git = (cwd, ...args) =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
const initial = '# unrelated comment\nmodel = "offline"\n';
const market = "webui-git-fixture";
let server,
  source,
  working,
  requests = 0,
  deny = false;

async function recordPlugin(name) {
  const path = (item) => `plugins/${item}/.codex-plugin`;
  await mkdir(join(working, path(name)), { recursive: true });
  await writeFile(
    join(working, path(name), "plugin.json"),
    JSON.stringify({ name, version: "1.0.0", description: name }),
  );
  const items = name === "original" ? [name] : ["original", name];
  await writeFile(
    join(working, ".agents/plugins/marketplace.json"),
    JSON.stringify({
      name: market,
      plugins: items.map((item) => ({
        name: item,
        source: { source: "local", path: "./plugins/" + item },
        policy: { installation: "AVAILABLE", authentication: "ON_USE" },
      })),
    }),
  );
  git(working, "add", ".");
  git(working, "commit", "-m", name);
}

try {
  await localBrowser(
    async ({ page, home, restart }) => {
      const config = join(home, "config.toml");
      const cached = join(home, ".tmp/marketplaces", market);
      const read = async () => parse(await readFile(config, "utf8"));
      const catalog = page.getByRole("dialog", {
        name: "插件市场",
        exact: true,
      });
      const sources = page.getByRole("dialog", {
        name: "管理市场来源",
        exact: true,
      });
      const box = page.getByLabel("消息", { exact: true });
      const button = (name, scope = sources) =>
        scope.getByRole("button", { name, exact: true });
      const notice = (message) =>
        sources.getByRole("status").filter({ hasText: message }).waitFor();
      const preview = sources.getByRole("article", { name: "市场来源预览" });
      const addPreview = button("预览登记 Git 来源");
      const update = button("预览更新 Git 市场 " + market);
      const remove = button("预览移除来源 " + market);
      const open = async () => {
        await box.fill("/plugins");
        await box.press("Enter");
        await catalog.waitFor();
        await button("管理市场来源", catalog).click();
      };
      await open();
      await button("添加 Git 市场").click();
      const input = sources.getByLabel("Git 仓库地址", { exact: true });
      await input.fill("owner/repo");
      await addPreview.click();
      await preview
        .getByText("https://github.com/owner/repo.git", { exact: true })
        .waitFor();
      await button("取消").click();
      await input.fill(source.replace("://", "://user:pw@"));
      await addPreview.click();
      await sources
        .getByRole("alert")
        .filter({ hasText: "不含凭据" })
        .waitFor();
      await input.fill(source);
      await sources.getByLabel("Git 引用", { exact: true }).fill("stable");
      await sources
        .getByLabel("稀疏检出目录", { exact: true })
        .fill(".agents/plugins\nplugins");
      await addPreview.click();
      await preview.getByText(source, { exact: true }).waitFor();
      await button("取消").click();
      assert.equal(requests, 0);
      assert.equal(await readFile(config, "utf8"), initial);
      await addPreview.click();
      await preview.waitFor();
      await appendFile(config, "# external comment\n");
      await button("确认登记来源").click();
      await sources
        .getByRole("alert")
        .filter({ hasText: "市场来源或配置已变化" })
        .waitFor();
      assert.equal(requests, 0);
      await addPreview.click();
      await button("确认登记来源").click();
      await notice("CLI 已确认登记市场来源");
      assert(requests > 0);
      const {
        source_type,
        source: registered,
        ref,
        sparse_paths,
      } = (await read()).marketplaces[market];
      assert.equal(source_type, "git");
      assert.equal(registered, source);
      assert.equal(ref, "stable");
      assert.deepEqual(sparse_paths, [".agents/plugins", "plugins"]);
      assert.equal((await read()).plugins, undefined);
      const original = git(cached, "rev-parse", "HEAD");
      await assert.rejects(access(join(cached, "excluded", "marker")));

      await recordPlugin("updated");
      git(working, "push", "origin", "stable");
      const beforeUpgrade = requests;
      await update.click();
      await button("取消").click();
      await update.click();
      await preview.waitFor();
      await appendFile(config, "# during refresh preview\n");
      await button("确认更新 Git 市场").click();
      await sources
        .getByRole("alert")
        .filter({ hasText: "市场来源或配置已变化" })
        .waitFor();
      assert.equal(requests, beforeUpgrade);
      assert.equal(git(cached, "rev-parse", "HEAD"), original);
      deny = true;
      await update.click();
      await button("确认更新 Git 市场").click();
      await sources
        .getByRole("alert")
        .filter({ hasText: "CLI 未完成 Git 市场更新" })
        .waitFor();
      assert.equal(git(cached, "rev-parse", "HEAD"), original);
      deny = false;
      await update.click();
      await button("确认更新 Git 市场").click();
      await notice("CLI 已确认更新 Git 市场");
      assert.equal(
        git(cached, "rev-parse", "HEAD"),
        git(working, "rev-parse", "HEAD"),
      );
      await update.click();
      await button("确认更新 Git 市场").click();
      await notice("Git 市场已是最新版本");

      await button("返回插件市场").click();
      await button("查看插件 updated@" + market, catalog).waitFor();
      await restart();
      await open();
      await remove.click();
      await preview
        .getByText("删除此市场的本机副本和用户配置，不会更改 Git 仓库。")
        .waitFor();
      await button("确认移除来源").click();
      await notice("CLI 已确认移除市场来源");
      assert.equal((await read()).marketplaces?.[market], undefined);
      assert.equal((await read()).model, "offline");
      assert.match(await readFile(config, "utf8"), /# external comment/);
      await assert.rejects(access(cached));
      assert.equal(
        git(working, "rev-parse", "origin/stable"),
        git(working, "rev-parse", "HEAD"),
      );
      console.log(
        "Native Git marketplace: preview/cancel/stale with zero requests, add ref + sparse checkout, update/retry/no-op, restart and cache-only removal OK",
      );
    },
    async ({ root, home }) => {
      working = join(root, "working");
      const remote = join(root, "catalog.git");
      await mkdir(join(working, ".agents/plugins"), { recursive: true });
      await mkdir(join(working, "excluded"));
      await writeFile(join(working, "excluded/marker"), "outside sparse cone");
      await writeFile(join(home, "config.toml"), initial, { mode: 0o600 });
      git(working, "init", "-b", "stable");
      git(working, "config", "user.name", "webui fixture");
      git(working, "config", "user.email", "fixture@example.invalid");
      await recordPlugin("original");
      git(root, "init", "--bare", "-b", "stable", remote);
      git(remote, "config", "uploadpack.allowFilter", "true");
      git(working, "remote", "add", "origin", remote);
      git(working, "push", "-u", "origin", "stable");
      server = createServer(async (req, res) => {
        const url = new URL(req.url, "http://127.0.0.1");
        requests++;
        if (deny) return res.writeHead(503).end();
        if (
          !["/catalog.git/info/refs", "/catalog.git/git-upload-pack"].includes(
            url.pathname,
          )
        )
          return res.writeHead(404).end();
        const backend = spawn("git", ["http-backend"], {
          env: {
            PATH: process.env.PATH,
            HOME: root,
            GIT_PROJECT_ROOT: root,
            GIT_HTTP_EXPORT_ALL: "1",
            PATH_INFO: url.pathname,
            QUERY_STRING: url.search.slice(1),
            REQUEST_METHOD: req.method,
            CONTENT_TYPE: req.headers["content-type"] ?? "",
            ...(req.headers["content-length"]
              ? { CONTENT_LENGTH: req.headers["content-length"] }
              : {}),
            ...(req.headers["git-protocol"]
              ? { HTTP_GIT_PROTOCOL: req.headers["git-protocol"] }
              : {}),
          },
          stdio: ["pipe", "pipe", "ignore"],
        });
        backend.stdin.on("error", () => {});
        backend.on("error", () => res.destroy());
        req.pipe(backend.stdin);
        try {
          let output = Buffer.alloc(0);
          for await (const chunk of backend.stdout)
            output = Buffer.concat([output, chunk]);
          const split = output.indexOf("\r\n\r\n");
          if (split < 0) return res.writeHead(500).end();
          for (const header of output
            .subarray(0, split)
            .toString()
            .split("\r\n")) {
            const col = header.indexOf(":");
            if (col < 0) continue;
            const name = header.slice(0, col);
            const value = header.slice(col + 1).trim();
            if (name.toLowerCase() === "status")
              res.statusCode = Number(value.split(" ")[0]);
            else res.setHeader(name, value);
          }
          res.end(output.subarray(split + 4));
        } catch {
          res.destroy();
        }
      }).listen(0, "127.0.0.1");
      await once(server, "listening");
      source = "http://127.0.0.1:" + server.address().port + "/catalog.git";
    },
  );
} finally {
  if (server) await new Promise((done) => server.close(done));
}
