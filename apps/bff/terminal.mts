import type { FastifyInstance } from "fastify";
import { spawn, type IPty } from "node-pty";
import { userInfo } from "node:os";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { access } from "./access.mts";
import { Problem } from "./native.mts";
import { authorized } from "./projects.mts";

type Session = ReturnType<ReturnType<typeof access>>;
type Tab = {
  id: string;
  name: string;
  cwd: string;
  owner: Session;
  pty: IPty;
  offset: number;
  tail: string;
  exit?: number;
  close: () => void;
};
const cwd = z.string().min(1).max(4096),
  id = z.string().uuid();
const size = {
  cols: z.number().int().min(2).max(500),
  rows: z.number().int().min(1).max(250),
};
const action = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("open"), cwd, ...size }),
  z.strictObject({ op: z.literal("resize"), cwd, id, ...size }),
  z.strictObject({
    op: z.literal("write"),
    cwd,
    id,
    data: z.string().min(1).max(65536),
  }),
  z.strictObject({
    op: z.literal("rename"),
    cwd,
    id,
    name: z
      .string()
      .trim()
      .min(1)
      .max(60)
      .regex(/^[^\p{Cc}]+$/u),
  }),
  z.strictObject({ op: z.literal("close"), cwd, id }),
]);
const poll = z.strictObject({
  cwd,
  cursors: z.record(id, z.number().int().nonnegative()).optional(),
});
const capacity = 512 * 1024;

export function terminals(
  app: FastifyInstance,
  session: ReturnType<typeof access>,
) {
  const tabs = new Map<string, Tab>();
  const listeners = new Map<Session, Set<() => void>>();
  const wake = (owner: Session) => listeners.get(owner)?.forEach((fn) => fn());
  let stopping = false;
  async function check(owner: Session, path: string) {
    await authorized(path);
    if (
      stopping ||
      !owner ||
      owner.end <= Date.now() ||
      owner.idle <= Date.now()
    )
      throw new Problem("runtime.terminalClosed");
  }
  app.post("/api/v1/terminal", async (r) => {
    const a = action.parse(r.body),
      owner = session(r);
    await check(owner, a.cwd);
    if (session(r) !== owner) throw new Problem("runtime.terminalClosed");
    if (a.op === "open") {
      if (
        tabs.size >= 24 ||
        [...tabs.values()].filter((t) => t.owner === owner).length >= 8
      )
        throw new Problem("runtime.terminalLimit");
      const shell = userInfo().shell || "/bin/sh";
      const env: Record<string, string> = {
        TERM: "xterm-256color",
        COLORTERM: "truecolor",
        SHELL: shell,
        PWD: a.cwd,
      };
      for (const key of [
        "HOME",
        "USER",
        "LOGNAME",
        "PATH",
        "LANG",
        "LC_ALL",
        "LC_CTYPE",
        "TZ",
        "SSH_AUTH_SOCK",
        "XDG_RUNTIME_DIR",
        "CODEX_HOME",
      ])
        if (process.env[key]) env[key] = process.env[key]!;
      const pty = spawn(shell, [], {
        cwd: a.cwd,
        cols: a.cols,
        rows: a.rows,
        name: env.TERM,
        env,
      });
      const id = randomUUID();
      const tab: Tab = {
        id,
        owner,
        cwd: a.cwd,
        name: shell.split("/").at(-1)!,
        pty,
        tail: "",
        offset: 0,
        close() {
          if (!tabs.delete(id)) return;
          owner.close.delete(tab.close);
          tab.tail = "";
          if (tab.exit === undefined) {
            pty.kill("SIGHUP");
            setTimeout(() => {
              if (tab.exit === undefined) pty.kill("SIGKILL");
            }, 750);
          }
          wake(owner);
        },
      };
      tabs.set(id, tab);
      owner.close.add(tab.close);
      pty.onData((data) => {
        if (!tabs.has(id)) return;
        tab.offset += data.length;
        tab.tail = (tab.tail + data).slice(-capacity);
        wake(owner);
      });
      pty.onExit(({ exitCode, signal }) => {
        tab.exit = signal ? 128 + signal : exitCode;
        wake(owner);
      });
      wake(owner);
      return { id };
    }
    const tab = tabs.get(a.id);
    if (!tab || tab.owner !== owner || tab.cwd !== a.cwd)
      throw new Problem("runtime.terminalMissing");
    if (a.op === "close") tab.close();
    else if (a.op === "rename") {
      tab.name = a.name;
      wake(owner);
    } else if (tab.exit !== undefined)
      throw new Problem("runtime.terminalExited");
    else if (a.op === "resize") tab.pty.resize(a.cols, a.rows);
    else tab.pty.write(a.data);
    return {};
  });
  // One authenticated long poll per panel, not one HTTP connection per tab.
  app.post("/api/v1/terminal/read", async (r, reply) => {
    const owner = session(r),
      { cwd, cursors } = poll.parse(r.body);
    await check(owner, cwd);
    const current = () =>
      [...tabs.values()].filter((t) => t.owner === owner && t.cwd === cwd);
    const initial = current();
    if (
      cursors &&
      initial.length === Object.keys(cursors).length &&
      initial.every((t) => cursors[t.id] === t.offset)
    ) {
      const set = listeners.get(owner) ?? new Set<() => void>();
      if (set.size >= 10) throw new Problem("runtime.terminalConnections");
      listeners.set(owner, set);
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          reply.raw.off("close", done);
          set.delete(done);
          if (!set.size) listeners.delete(owner);
          resolve();
        };
        const timer = setTimeout(done, 8000);
        set.add(done);
        reply.raw.once("close", done);
      });
      await check(owner, cwd);
    }
    if (session(r) !== owner) throw new Problem("runtime.terminalClosed");
    return current().map((t) => {
      const cursor = cursors?.[t.id] ?? 0,
        start = t.offset - t.tail.length;
      const reset = cursor < start || cursor > t.offset;
      return {
        id: t.id,
        name: t.name,
        exit: t.exit,
        offset: t.offset,
        reset,
        data: reset ? t.tail : t.tail.slice(cursor - start),
      };
    });
  });
  app.addHook("preClose", async () => {
    stopping = true;
    tabs.forEach((t) => t.close());
    listeners.forEach((set) => set.forEach((fn) => fn()));
  });
  return {
    busy: () => [...tabs.values()].some((t) => t.exit === undefined),
    using(path: string) {
      return [...tabs.values()].some(
        (t) => t.cwd === path && t.exit === undefined,
      );
    },
    remove(path: string) {
      tabs.forEach((t) => {
        if (t.cwd === path) t.close();
      });
    },
  };
}
