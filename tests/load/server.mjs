// Heap sampling is available only in this isolated test process, via parent IPC.
import assert from "node:assert/strict";
import { join } from "node:path";
assert.equal(process.env.CODEX_HOME, join(process.env.LOAD_ROOT, ".codex"));
process.on("message", () => {
  global.gc();
  process.send(process.memoryUsage().heapUsed);
});
await import(join(process.env.TEST_APP_ROOT, "apps/bff/main.mts"));
process.send("ready");
