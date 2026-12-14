import { homedir } from "node:os";
import { join } from "node:path";
import { realpath, lstat, mkdir, open, unlink, chmod } from "node:fs/promises";
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { spawnSync } from "node:child_process";
process.umask(0o077);
export const home = await realpath(
  process.env.CODEX_HOME || join(homedir(), ".codex"),
);
export const hash = (s: string) => createHash("sha256").update(s).digest("hex");
export const secret = () => randomBytes(32).toString("base64url");
const dir =
  "/tmp/codex-webui-" + process.getuid!() + "-" + hash(home).slice(0, 20);
export const socket = join(dir, "control");
await mkdir(dir, { recursive: true, mode: 0o700 });
const st = await lstat(dir);
if (!st.isDirectory() || st.uid !== process.getuid!() || st.mode & 0o077)
  throw Error("运行目录权限异常");
const lock = await open(dir, "r");
export async function exclusive() {
  if (
    spawnSync("flock", ["-n", "3"], {
      stdio: ["ignore", "ignore", "ignore", lock.fd],
    }).status !== 0
  )
    throw Error("已有实例或无法加锁");
  await unlink(socket).catch((e) => {
    if (e.code !== "ENOENT") throw e;
  });
}
let ticket = "",
  until = 0;
export function consume(code: string) {
  if (Date.now() >= until || hash(code) !== ticket) return false;
  ticket = "";
  return true;
}
export function control(origin: string) {
  const srv = createServer((c) => {
    const code = secret();
    ticket = hash(code);
    until = Date.now() + 60000;
    c.on("error", () => {}).end(
      origin + "\n配对码（60 秒有效）：" + code + "\n",
    );
  });
  srv.listen(socket, () => void chmod(socket, 0o600));
  return srv;
}
