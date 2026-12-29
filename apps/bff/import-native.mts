import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { createInterface } from "node:readline";
import { z } from "zod";
import { codexLauncher } from "./compat.mts";
import { Problem } from "./native.mts";
import { home } from "./runtime.mts";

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
          "MEMORY",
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
const nativeFault = () => new Problem("integration.importValidation");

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
  memory?: "preview" | "apply",
) {
  if (memory && source !== "claude-code") throw nativeFault();
  const launcher = await codexLauncher();
  const folder = await mkdtemp(join(tmpdir(), "webui-import-"));
  const project = join(folder, "project");
  const nativeHome = memory === "apply" ? home : join(folder, "codex");
  const fault = () =>
    memory === "apply"
      ? new Problem("integration.memoryUnknown")
      : nativeFault();
  try {
    await mkdir(project);
    if (memory !== "apply") await mkdir(nativeHome);
    // Preview has an isolated target. Only confirmed memory imports share
    // CODEX_HOME/state SQLite with the live app-server; the source is always
    // a private snapshot and the worker does not generate or consolidate memory.
    const child = spawn(
      launcher,
      [
        ...(memory
          ? [
              "-c",
              "features.external_agent_memory_import=true",
              "-c",
              "features.memories=false",
            ]
          : []),
        "app-server",
        "--stdio",
      ],
      {
        cwd: memory === "apply" ? home : project,
        env: {
          PATH: process.env.PATH,
          LANG: "C.UTF-8",
          HOME: folder,
          CODEX_HOME: nativeHome,
          ...(memory === "apply" && process.env.CODEX_SQLITE_HOME
            ? { CODEX_SQLITE_HOME: process.env.CODEX_SQLITE_HOME }
            : {}),
          XDG_CONFIG_HOME: join(folder, "config"),
          XDG_DATA_HOME: join(folder, "data"),
          XDG_STATE_HOME: join(folder, "state"),
          XDG_CACHE_HOME: join(folder, "cache"),
        },
        detached: true,
        stdio: ["pipe", "pipe", "ignore"],
      },
    );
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
      failure ??= fault();
      for (const pending of requests.values()) pending.reject(failure);
      requests.clear();
      onReport?.(failure);
      if (child.pid) {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {}
      }
    };
    const timer = setTimeout(stop, memory ? 60000 : 20000).unref();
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
          if (msg.error || !("result" in msg)) pending.reject(fault());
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
      if (!init.success || init.data.codexHome !== nativeHome) throw fault();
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
          if (
            memory &&
            (items.length !== 1 ||
              !items.every(
                (i) =>
                  z
                    .object({
                      itemType: z.literal("MEMORY"),
                      cwd: z.null().optional(),
                      details: z
                        .object({ memory: z.array(z.string()).min(1).max(8) })
                        .strict(),
                    })
                    .safeParse(i).success,
              ))
          )
            throw fault();
          // Do not terminate a live native write on an observation timeout.
          // The caller retains the configuration/task lock until receipt or exit.
          if (memory === "apply") clearTimeout(timer);
          const r = response.safeParse(
            await call("externalAgentConfig/import", {
              migrationSource: source,
              migrationItems: items,
              ...(memory ? { providerId: "claude-code" } : {}),
            }),
          );
          if (!r.success) throw fault();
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
