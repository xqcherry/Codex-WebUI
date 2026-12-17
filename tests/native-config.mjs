import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("missing model instructions get a path-free diagnosis; restoring the file unblocks reads", async () => {
  const home = await mkdtemp(join(tmpdir(), "webui-native-config-"));
  const file = "private-instructions.md";
  let native;
  try {
    process.env.CODEX_HOME = home;
    await writeFile(
      join(home, "config.toml"),
      `model_instructions_file = "./${file}"\n`,
    );
    const { connectNative, NativeRejection } =
      await import("../apps/bff/native.mts");
    native = await connectNative();
    const read = () =>
      native.call("config/read", { cwd: process.cwd(), includeLayers: false });
    await assert.rejects(read, {
      constructor: NativeRejection,
      message:
        "Codex 无法读取模型指令文件，请检查当前实例 config.toml 中的 model_instructions_file",
    });
    await writeFile(join(home, file), "Temporary test instructions.\n");
    assert.ok((await read()).config);
  } finally {
    native?.stop();
    await rm(home, { recursive: true, force: true });
  }
});
