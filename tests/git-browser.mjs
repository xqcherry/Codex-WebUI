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
});
