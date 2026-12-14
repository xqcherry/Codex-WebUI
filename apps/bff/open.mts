import { connect } from "node:net";
import { socket } from "./runtime.mts";
connect(socket)
  .on("error", () => {
    console.error("请先运行 pnpm start");
    process.exitCode = 1;
  })
  .pipe(process.stdout);
