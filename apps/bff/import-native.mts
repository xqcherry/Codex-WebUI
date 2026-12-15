import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { createInterface } from "node:readline";
import { z } from "zod";
import { codexLauncher } from "./compat.mts";
import { Problem } from "./native.mts";

const response = z.object({ importId: z.string().uuid() });
const completed = z.object({
  importId: z.string().uuid(),
  itemTypeResults: z
    .array(
      z.object({
        itemType: z.enum([
          "AGENTS_MD",
          "SKILLS",
          "COMMANDS",
          "SUBAGENTS",
          "CONFIG",
          "MCP_SERVER_CONFIG",
          "HOOKS",
        ]),
        failures: z.array(z.unknown()).max(16),
        successes: z
          .array(
            z.object({
              source: z.string().nullish(),
              target: z.string().nullish(),
              cwd: z.string().nullish(),
            }),
          )
          .max(128),
      }),
    )
    .max(7),
});
type Source = "claude-code" | "cursor";
const nativeFault = () => new Problem("隔离 CLI 未确认迁移结果，未写入项目");

export async function withImportNative<T>(
  source: Source,
  run: (
    project: string,
    rpc: {
      home: string;
      configHome: string;
      detect(cwd?: string): Promise<unknown>;
      detectHome(): Promise<unknown>;
      convert(items: unknown[]): Promise<z.infer<typeof completed>>;
    },
  ) => Promise<T>,
) {
  const launcher = await codexLauncher();
  const folder = await mkdtemp(join(tmpdir(), "webui-import-"));
  const project = join(folder, "project");
  const nativeHome = join(folder, "codex");
  try {
    await mkdir(project);
    await mkdir(nativeHome);
    // Same local CLI, fresh home. Never expose production auth/config, npm
    // overrides or inherited proxy settings to the migration process.
    const child = spawn(launcher, ["app-server", "--stdio"], {
      cwd: project,
      env: {
        PATH: process.env.PATH,
        LANG: "C.UTF-8",
        HOME: folder,
        CODEX_HOME: nativeHome,
        XDG_CONFIG_HOME: join(folder, "config"),
        XDG_DATA_HOME: join(folder, "data"),
        XDG_STATE_HOME: join(folder, "state"),
        XDG_CACHE_HOME: join(folder, "cache"),
      },
      detached: true,
      stdio: ["pipe", "pipe", "ignore"],
    });
    const exited = new Promise<void>((finish) =>
      child.once("close", () => finish()),
    );
    let failure: Error | undefined;
    let seq = 0;
    const requests = new Map<
      number,
      { resolve: (r: any) => void; reject: (e: Error) => void }
    >();
    const reports = new Map<string, z.infer<typeof completed>>();
    let onReport: ((e?: Error) => void) | undefined;
    let bytes = 0;
    const stop = () => {
      failure ??= nativeFault();
      for (const pending of requests.values()) pending.reject(failure);
      requests.clear();
      onReport?.(failure);
      if (child.pid) {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {}
      }
    };
    const timer = setTimeout(stop, 20000).unref();
    child.once("error", stop);
    child.once("exit", stop);
    child.stdin.on("error", stop);
    child.stdout.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > 512 * 1024) stop();
    });
    const reader = createInterface({ input: child.stdout });
    reader.on("line", (line) => {
      if (failure) return;
      try {
        const msg = JSON.parse(line);
        if (requests.has(msg.id)) {
          const pending = requests.get(msg.id)!;
          requests.delete(msg.id);
          if (msg.error || !("result" in msg)) pending.reject(nativeFault());
          else pending.resolve(msg.result);
        }
        if (msg.method === "externalAgentConfig/import/completed") {
          const report = completed.parse(msg.params);
          reports.set(report.importId, report);
          onReport?.();
        }
      } catch {
        stop();
      }
    });
    function call(method: string, params: unknown): Promise<unknown> {
      if (failure) return Promise.reject(failure);
      return new Promise((resolve, reject) => {
        const id = ++seq;
        requests.set(id, { resolve, reject });
        child.stdin.write(JSON.stringify({ id, method, params }) + "\n");
      });
    }
    try {
      const init = z.object({ codexHome: z.string() }).safeParse(
        await call("initialize", {
          clientInfo: { name: "codex-webui-import-preview", version: "1" },
          capabilities: { experimentalApi: true },
        }),
      );
      if (!init.success || init.data.codexHome !== nativeHome)
        throw nativeFault();
      child.stdin.write('{"method":"initialized","params":{}}\n');
      return await run(project, {
        home: folder,
        configHome: nativeHome,
        detectHome: () =>
          call("externalAgentConfig/detect", {
            cwds: [],
            includeHome: true,
            maxSessions: 0,
            migrationSource: source,
          }),
        detect: (cwd = project) => {
          if (
            resolve(cwd) !== cwd ||
            (cwd !== project && !cwd.startsWith(project + sep))
          )
            throw nativeFault();
          return call("externalAgentConfig/detect", {
            cwds: [cwd],
            includeHome: false,
            maxSessions: 0,
            migrationSource: source,
          });
        },
        async convert(items) {
          const r = response.safeParse(
            await call("externalAgentConfig/import", {
              migrationSource: source,
              migrationItems: items,
            }),
          );
          if (!r.success) throw nativeFault();
          const id = r.data.importId;
          if (!reports.has(id))
            await new Promise<void>((resolve, reject) => {
              if (failure) return reject(failure);
              onReport = (error) => {
                if (error) reject(error);
                else if (reports.has(id)) resolve();
              };
            });
          onReport = undefined;
          return reports.get(id)!;
        },
      });
    } finally {
      clearTimeout(timer);
      reader.close();
      stop();
      await exited;
    }
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
