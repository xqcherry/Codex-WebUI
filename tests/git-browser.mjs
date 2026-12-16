import { localBrowser } from "./local-browser.mjs";
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";
await localBrowser(async ({ cwd, page, l, click }) => {
  const git = (...args) =>
    execFileSync(
      "/usr/bin/git",
      [
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.invalid",
        ...args,
      ],
      {
        cwd,
        encoding: "utf8",
        env: { PATH: "/usr/bin", HOME: cwd, GIT_CONFIG_NOSYSTEM: "1" },
      },
    );
  git("init", "-qb", "topic");
  const file = "two hunks.txt",
    path = join(cwd, file);
  const original =
    Array.from({ length: 24 }, (_, i) => "line-" + i).join("\n") + "\n";
  await writeFile(path, original);
  git("add", file);
  git("commit", "-qm", "base");
  git("remote", "add", "origin", join(cwd, "..", "remote.git"));
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("branch", "--set-upstream-to=origin/main", "topic");
  git("commit", "--allow-empty", "-qm", "local");
  await writeFile(
    path,
    original.replace("line-0", "first").replace("line-22", "second"),
  );
  await click("变更");
  await page.getByRole("button", { name: "Git", exact: true }).click();
  const status = l(".git-summary");
  await status.waitFor();
  assert.match(await status.innerText(), /topic/);
  assert.match(await status.innerText(), /origin\/main · 领先 1 · 落后 0/);
  await click(file);
  await click("下一个差异块");
  await l(".diff-tools").getByText("1/2").waitFor();
  await click("下一个差异块");
  await l(".diff-tools").getByText("2/2").waitFor();
  console.log("Git tracking and hunk navigation OK");
  const action = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  await action("暂存第 2 块");
  const index = l('[data-git-group="index"]');
  await index.waitFor();
  assert.equal(git("show", ":" + file), original.replace("line-22", "second"));
  await index.getByTitle(file).click();
  await action("取消暂存第 1 块");
  await index.waitFor({ state: "hidden" });
  await click(file);
  await action(/^暂存\s*整个文件$/);
  await index.waitFor();
  assert.match(git("show", ":" + file), /first[\s\S]*second/);
  await index.getByTitle(file).click();
  await action(/^取消暂存\s*整个文件$/);
  await index.waitFor({ state: "hidden" });
  assert.equal(git("show", ":" + file), original);
  console.log("stage and unstage individual hunks and full files OK");
  await click(file);
  await click("下一个差异块");
  await action("暂存第 1 块");
  await action("准备提交");
  await page.getByLabel("作者姓名").fill("Web Test");
  await page.getByLabel("作者邮箱").fill("web@example.invalid");
  await page.getByLabel("提交信息").fill("只提交第一块");
  await action("核对提交");
  assert.equal(git("log", "-1", "--format=%s").trim(), "local");
  await action("确认本地提交");
  await page.getByText(/^已提交 [0-9a-f]+$/).waitFor();
  assert.equal(git("log", "-1", "--format=%s").trim(), "只提交第一块");
  assert.equal(
    git("show", "HEAD:" + file),
    original.replace("line-0", "first"),
  );
  assert.match(git("diff"), /second/);
  console.log("confirmed commit preserves unselected changes OK");
  const bare = join(cwd, "..", "remote.git");
  git("init", "--bare", "-q", "-b", "main", bare);
  await action("推送");
  await l(".git-actions code").getByText(bare, { exact: true }).waitFor();
  assert.equal(await page.getByLabel("远端分支").inputValue(), "main");
  await action("远端");
  await page.getByRole("option", { name: "origin" }).click();
  assert.equal(git("--git-dir=" + bare, "for-each-ref").trim(), "");
  await action(/^确认\s*推送$/);
  await page.getByText(/推送\s*完成 · origin\/main/).waitFor();
  assert.equal(
    git("--git-dir=" + bare, "rev-parse", "main"),
    git("rev-parse", "HEAD"),
  );
  const peer = join(cwd, "..", "peer");
  git("clone", "-q", bare, peer);
  await writeFile(join(peer, "peer.txt"), "incoming");
  git("-C", peer, "add", "peer.txt");
  git("-C", peer, "commit", "-qm", "peer");
  git("-C", peer, "push", "-q");
  const before = git("rev-parse", "HEAD"),
    after = git("-C", peer, "rev-parse", "HEAD");
  await action("推送");
  await action(/^确认\s*推送$/);
  await l(".git-actions [role=alert]")
    .filter({ hasText: "远端更新" })
    .waitFor();
  assert.equal(git("--git-dir=" + bare, "rev-parse", "main"), after);
  await action("获取");
  await action(/^确认\s*获取$/);
  await page.getByText(/获取\s*完成 · origin\/main/).waitFor();
  assert.equal(git("rev-parse", "origin/main"), after);
  assert.equal(git("rev-parse", "HEAD"), before);
  await action("拉取");
  await action(/^确认\s*拉取$/);
  await page.getByText(/拉取\s*完成 · origin\/main/).waitFor();
  assert.equal(git("rev-parse", "HEAD"), after);
  assert.match(git("diff"), /second/);
  console.log(
    "push, non-fast-forward refusal, fetch and pull with unrelated edits OK",
  );
});
