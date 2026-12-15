import { connect } from "node:net";
import { socket, sameUser } from "./runtime.mts";
const op = process.argv.includes("--rotate")
  ? "rotate"
  : process.argv.includes("--link")
    ? "link"
    : "";
const client = connect(op ? socket + ".link" : socket);
client.setTimeout(4000, () => client.destroy(Error("timeout")));
client.on("error", () => {
  console.error("请先运行 pnpm start，检查用户及 Python 3 是否可用");
  process.exitCode = 1;
});
client.once("connect", () => {
  if (!sameUser(client)) {
    client.destroy(Error("user mismatch"));
    return;
  }
  if (op) client.write(op);
  let received = false;
  client.on("data", () => {
    received = true;
  });
  client.once("end", () => {
    if (!received) {
      console.error("启动器未收到访问凭据");
      process.exitCode = 1;
    }
  });
  client.pipe(process.stdout);
});
