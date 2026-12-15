import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// Real CLI probes are confined to the supplied disposable profile. No IP sockets.
export function offlineProbe(root, cli) {
  return function offline(script, ...args) {
    execFileSync(
      "systemd-run",
      [
        "--user",
        "--quiet",
        "--wait",
        "--pipe",
        "--collect",
        "--working-directory=" +
          fileURLToPath(new URL("./m0", import.meta.url)),
        "-p",
        "RestrictAddressFamilies=AF_UNIX AF_NETLINK",
        "/usr/bin/env",
        "-i",
        "LANG=C.UTF-8",
        "PATH=" + process.env.PATH,
        "CODEX_BIN=" + cli,
        "/usr/bin/python3",
        "-B",
        "-c",
        script,
        root,
        ...args,
      ],
      { stdio: "inherit", timeout: 45000 },
    );
  };
}
