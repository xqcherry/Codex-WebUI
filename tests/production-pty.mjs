// Resolve only the staged runtime. A working development tree must not hide
// an omitted Linux addon when lifecycle scripts are disabled during packaging.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { realpathSync } from "node:fs";
import { join } from "node:path";
const root = realpathSync(process.cwd());
const production = createRequire(join(root, "package.json"));
const addon = realpathSync(
  production.resolve("node-pty/build/Release/pty.node"),
);
assert(addon.startsWith(root + "/node_modules/"));
const pty = production("node-pty");
const child = pty.spawn(
  "/bin/sh",
  ["-c", "test -t 0 && test -t 1 && printf terminal-ready"],
  { cwd: root, env: { PATH: "/usr/bin:/bin" } },
);
const timer = setTimeout(() => child.kill(), 5000);
let data = "";
child.onData((chunk) => {
  data += chunk;
});
const exit = await new Promise((resolve) => child.onExit(resolve));
clearTimeout(timer);
assert.equal(exit.exitCode, 0);
assert.equal(data, "terminal-ready");
console.log(data);
