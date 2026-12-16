import assert from "node:assert/strict";
import { homedir } from "node:os";
import { join } from "node:path";
import { lstat, readdir, readFile, realpath } from "node:fs/promises";
import { browserInProfile } from "../local-browser.mjs";
import { webChat } from "./web-chat.mjs";

const root = homedir(),
  home = join(root, ".codex"),
  cwd = join(root, "project");
assert(
  root.endsWith("/.local/state/codex-webui/m0-live/A"),
  "dedicated test HOME required",
);
assert(
  process.env.CODEX_HOME === home &&
    process.env.TEST_APP_ROOT &&
    process.env.CHROMIUM &&
    !process.env.OPENAI_API_KEY,
  "invoke through the guarded Python runner",
);
for (const path of [root, home, cwd]) {
  const info = await lstat(path);
  assert(
    info.isDirectory() &&
      (await realpath(path)) === path &&
      info.uid === process.getuid() &&
      (info.mode & 0o777) === 0o700,
    "expected private dedicated directories",
  );
}
assert.equal(
  (await readdir(cwd)).length,
  0,
  "expected a fresh acceptance project",
);
const options = await readFile(join(home, "config.toml"), "utf8");
assert.equal(
  options ===
    'cli_auth_credentials_store = "file"\nmodel_provider = "openai"\n' +
      'default_permissions = ":read-only"\napproval_policy = "never"\n',
  true,
  "expected dedicated provider and permissions",
);

try {
  await browserInProfile({ root, home, cwd, quiet: true }, webChat);
} catch (err) {
  console.error("Browser acceptance stopped:", err?.name ?? "Error");
  process.exitCode = 1;
}
