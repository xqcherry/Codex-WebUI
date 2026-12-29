import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  rm,
  readFile,
  writeFile,
  symlink,
  stat,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
test("scoped TOML transaction: unknown fields, exact rollback, stale edits and links", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "config-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  process.env.CODEX_HOME = root;
  const { configFile, replaceFields } =
    await import("../apps/bff/config-file.mts");
  const path = join(root, "config.toml");
  const raw =
    '# keep\r\nmodel = "old" # note\r\n[other]\r\nunknown = 9007199254740993\r\n';
  await writeFile(path, raw);
  const file = await configFile();
  const next = replaceFields(raw, {
    model: "new",
    model_reasoning_effort: "low",
  });
  assert.equal(
    next,
    'model_reasoning_effort = "low"\r\n' + raw.replace('"old"', '"new"'),
  );
  assert.throws(
    () =>
      replaceFields("key = '''\nmodel = \"old\"\n'''\nmodel = \"old\"\n", {
        model: "new",
      }),
    /复杂/,
  );
  await assert.rejects(
    file.commit(next, async () => {
      throw Error();
    }),
    /恢复原件/,
  );
  assert.equal(await readFile(path, "utf8"), raw);
  await file.commit(next, async () => {});
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  const saved = await configFile();
  assert.equal(saved.previous, raw);
  await writeFile(path, "# external");
  await assert.rejects(
    saved.commit(raw, async () => {}),
    (error) => error.issue?.code === "config.changed",
  );
  assert.equal((await configFile()).previous, undefined);
  await rm(path);
  await symlink("/dev/null", path);
  await assert.rejects(configFile(), /链接/);
});
