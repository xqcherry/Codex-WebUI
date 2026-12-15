import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  rm,
  mkdir,
  writeFile,
  readFile,
  symlink,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { codexLauncher } from "../apps/bff/compat.mts";

test("local skill install and native enable/disable: scoped source, stale file, links, rediscovery", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "webui-skills-")),
    cwd = join(root, "repo"),
    home = join(root, ".codex");
  const bin = await codexLauncher();
  for (const k of Object.keys(process.env))
    if (!["PATH", "LANG"].includes(k)) delete process.env[k];
  Object.assign(process.env, { HOME: root, CODEX_HOME: home, CODEX_BIN: bin });
  await mkdir(home, { mode: 0o700 });
  const source = join(cwd, "bundle");
  await mkdir(source, { recursive: true });
  await writeFile(
    join(source, "SKILL.md"),
    "---\nname: trial-local\ndescription: Test local install\n---\n# Test\n",
  );
  const { change, resolveProject } = await import("../apps/bff/projects.mts");
  const { connectNative } = await import("../apps/bff/native.mts");
  const { manageSkills, skillRequest } =
    await import("../apps/bff/skill-manager.mts");
  const { skills } = await import("../apps/bff/inputs.mts");
  const n = await connectNative();
  t.after(async () => {
    n.stop();
    await rm(root, { recursive: true, force: true });
  });
  const call = (a) => manageSkills(n, skillRequest.parse({ cwd, ...a }));
  const install = { op: "install", source: "bundle" };
  await assert.rejects(call(install), /确认/);
  await change(cwd, "add", await resolveProject(cwd));
  const proposal = await call(install);
  await symlink(home, join(source, "bad"));
  await assert.rejects(call(install), /链接/);
  await rm(join(source, "bad"));
  await writeFile(join(source, "data"), Buffer.from([1, 2, 3, 0]));
  await assert.rejects(
    call({ ...install, expected: proposal.expected }),
    /变化/,
  );
  const commit = async (a) =>
    call({ ...a, expected: (await call(a)).expected });
  await commit(install);
  await assert.rejects(call(install), /已存在/);
  assert.deepEqual(
    await readFile(join(home, "skills/trial-local/data")),
    Buffer.from([1, 2, 3, 0]),
  );
  const { id } = (await call({ op: "list" })).items.find(
    (s) => s.name === "trial-local",
  );
  for (const enabled of [false, true]) {
    await commit({ op: "toggle", id, enabled });
    assert.equal(
      (await skills(n, cwd)).some((s) => s.id === id),
      enabled,
    );
  }
});
