// Only the local launcher can issue or rotate a link. The browser receives an
// independent revocable cookie; neither its value nor the link goes in logs.
import {
  constants,
  closeSync,
  fstatSync,
  openSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { unlink } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { z } from "zod";
import { hash, home, sameUser, secret, socket } from "./runtime.mts";

export const linkSocket = socket + ".link";
const path = join(home, ".webui-access.json");
const schema = z.object({
  token: z.string().regex(/^[\w-]{43}$/),
  end: z.number().int(),
  clients: z.array(z.string().length(64)).max(64),
});
type State = z.infer<typeof schema>;
function read() {
  let fd;
  try {
    fd = openSync(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    const st = fstatSync(fd);
    if (
      !st.isFile() ||
      st.uid !== process.getuid!() ||
      st.mode & 0o077 ||
      st.size > 8192
    )
      throw Error("访问密钥文件权限异常");
    return schema.parse(JSON.parse(readFileSync(fd, "utf8")));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
let state: State | undefined;
function save(next: State) {
  const tmp = path + "." + secret();
  writeFileSync(tmp, JSON.stringify(next), { mode: 0o600, flag: "wx" });
  renameSync(tmp, path);
  state = next;
}
export function linkExpiry(key: string) {
  return state && state.end > Date.now() && state.clients.includes(key)
    ? state.end
    : 0;
}
export function redeem(token: string, key: string) {
  if (!state || state.end <= Date.now() || hash(token) !== hash(state.token))
    return 0;
  save({
    ...state,
    clients: [...state.clients.filter((k) => k !== key), key].slice(-64),
  });
  return state.end;
}
export function forget(key: string) {
  if (state?.clients.includes(key))
    save({ ...state, clients: state.clients.filter((k) => k !== key) });
}
export async function links(origin: string, invalidate: () => void) {
  state = read();
  await unlink(linkSocket).catch((e) => {
    if (e.code !== "ENOENT") throw e;
  });
  const server = createServer({ allowHalfOpen: true }, (client) => {
    client
      .on("error", () => client.destroy())
      .setTimeout(4000, () => client.destroy());
    if (!sameUser(client)) return void client.destroy();
    client.once("data", (data) => {
      const op = data.toString();
      if (op !== "link" && op !== "rotate") return client.destroy();
      try {
        if (op === "rotate" || !state || state.end <= Date.now()) {
          save({
            token: secret(),
            end: Date.now() + 30 * 86400000,
            clients: [],
          });
          invalidate();
        }
        client.end(origin + "/?token=" + state!.token + "\n");
      } catch {
        client.destroy();
      }
    });
  });
  return server.listen(linkSocket);
}
