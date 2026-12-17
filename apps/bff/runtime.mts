import { homedir, userInfo } from "node:os";
import { join, isAbsolute } from "node:path";
import { realpath, lstat, mkdir, open, unlink, chmod } from "node:fs/promises";
import { createHash, randomBytes } from "node:crypto";
import { createServer, type Socket } from "node:net";
import { spawnSync } from "node:child_process";
process.umask(0o077);
const location = process.env.CODEX_HOME || join(homedir(), ".codex");
if (!isAbsolute(location) || !process.getuid?.())
  throw Error("请使用普通 Linux 用户和绝对 CODEX_HOME 路径");
export const home = await realpath(location);
const owner = await lstat(home);
if (
  home === "/" ||
  !owner.isDirectory() ||
  owner.uid !== process.getuid() ||
  owner.mode & 0o002
)
  throw Error("CODEX_HOME 所有者或权限异常");

export const profile = {
  username: userInfo().username,
  homeDirectory: await realpath(homedir()).catch(() => homedir()),
  uid: process.getuid(),
  widePermissions: Boolean(owner.mode & 0o077),
};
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
// Node's net.Socket does not expose Linux SO_PEERCRED. Pass only the connected
// descriptor to an isolated, fixed standard-library helper. No credentials
// or paths are passed through its command line.
export function sameUser(c: Socket) {
  const fd = (c as Socket & { _handle?: { fd?: number } })._handle?.fd;
  if (fd == null || fd < 0) return false;
  return (
    spawnSync(
      "/usr/bin/python3",
      [
        "-I",
        "-S",
        "-c",
        'import os,socket,struct,sys; s=socket.socket(fileno=3); uid=struct.unpack("3i",s.getsockopt(socket.SOL_SOCKET,socket.SO_PEERCRED,12))[1];sys.exit(uid!=os.getuid())',
      ],
      { timeout: 1500, env: {}, stdio: ["ignore", "ignore", "ignore", fd] },
    ).status === 0
  );
}
// Read-only; maintenance must identify the exact service process before switching.
export async function maintenanceStatus(state: () => "idle" | "busy" | "fault") {
  const path = socket + ".status";
  await unlink(path).catch((e) => {
    if (e.code !== "ENOENT") throw e;
  });
  const server = createServer((client) => {
    client.on("error", () => {});
    if (!sameUser(client)) return void client.destroy();
    client.end(state());
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(path, resolve);
  });
  return server;
}
export function control(origin: string) {
  const srv = createServer((c) => {
    if (!sameUser(c)) {
      c.destroy();
      return;
    }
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

// Only a foreground-independent GUI launch opts into this private channel.
// Never issue pairing tickets here, or expose lifecycle commands over HTTP.
export async function desktopControl(stop: () => Promise<void>) {
  const path = join(dir, "desktop");
  await unlink(path).catch((e) => {
    if (e.code !== "ENOENT") throw e;
  });
  const server = createServer({ allowHalfOpen: true }, (client) => {
    client.on("error", () => {});
    if (!sameUser(client)) return void client.destroy();
    client.setTimeout(2000, () => client.destroy());
    let command = "";
    client.on("data", (chunk) => {
      command += chunk.toString("utf8");
      if (command.length > 6) client.destroy();
    });
    client.on("end", () => {
      if (client.destroyed) return;
      if (command === "status") return void client.end("online");
      if (command !== "stop") return void client.destroy();
      client.setTimeout(0);
      void stop().then(
        () => client.end("stopped"),
        () => client.destroy(),
      );
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(path, resolve);
  });
  return server;
}
