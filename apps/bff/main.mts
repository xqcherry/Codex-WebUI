import type { AppIssue } from "../../packages/protocol/src/issues.mts";
import { handleProblem, publicIssue, legacyMessage } from "./problem.mts";
import { presentThread, forgetPlans } from "./plan-links.mts";
import { expressionHistory, forgetExpressions } from "./expressions.mts";
import { experimentalFeatures, featureRequest } from "./features.mts";
import { automations } from "./automations.mts";
import { cliVersion } from "./cli-version.mts";
import { extensions, extensionRequest } from "./extensions.mts";
import { instructions, instructionRequest } from "./instructions.mts";
import { mcp, mcpRequest } from "./mcp.mts";
import { manageSkills, skillRequest } from "./skill-manager.mts";
import { defaults, defaultsRequest } from "./defaults.mts";
import { presets, presetRequest } from "./presets.mts";
import { statusLineRequest, statusLineSettings, titleBranch, titleRequest, titleSettings } from "./title.mts";
import { initGuide, initGuideRequest } from "./init-guide.mts";
import { login } from "./login.mts";
import {
  projectImport,
  projectImportRequest,
  userImport,
} from "./project-import.mts";
import { marketplaceSources, marketSourceRequest } from "./marketplace-sources.mts";
import { pluginCatalog, catalogRequest } from "./plugin-catalog.mts";
import { pluginImport, pluginImportRequest } from "./import-plugins.mts";
import { memoryImport, memoryImportRequest } from "./import-memory.mts";
import { memories, memoriesRequest } from "./memories.mts";
import { syntaxThemes, syntaxThemeRequest } from "./syntax-theme.mts";
import { importSessions, sessionImportRequest } from "./import-sessions.mts";
import { deleteThread, threadDeleteRequest } from "./delete-thread.mts";
import { userSettingsImportRequest } from "./import-settings.mts";
import { catalog } from "./models.mts";
import { publicItem } from "./review.mts";
import Fastify from "fastify";
import assets from "@fastify/static";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import {
  desktopControl,
  maintenanceStatus,
  exclusive,
  control,
  secret,
  profile,
  home,
} from "./runtime.mts";
import { links } from "./link.mts";
import { access } from "./access.mts";
import { networkSettings } from "./network.mts";
import { connectNative, Problem, SetupProblem } from "./native.mts";
import { createWarningJournal, warningRequest } from "./warnings.mts";
import { sessionPickerRequest, sessionPickerSettings } from "./session-picker.mts";
import { reasoningSummary, reasoningSummaryRequest } from "./reasoning-summary.mts";
import { InvalidCursor } from "../../packages/protocol/src/local-threads.mts";
const port = z.coerce
  .number()
  .int()
  .min(1024)
  .max(65535)
  .parse(process.env.PORT || 43101);
// Keep the browser origin on loopback even when the HTTP server is published
// from a container. Host, Origin, and forwarded-header checks stay unchanged.
const listenHost = z
  .enum(["127.0.0.1", "0.0.0.0"])
  .parse(process.env.WEBUI_HOST || "127.0.0.1");
const origin = "http://127.0.0.1:" + port;
await exclusive();
const app = Fastify();
const session = access(app, origin);
app.register(assets, {
  root: fileURLToPath(new URL("../web/dist", import.meta.url)),
});
app.setErrorHandler(handleProblem);
let startupIssue: AppIssue | undefined;
const network = await networkSettings();
const warnings = createWarningJournal(home);
const active = await connectNative(network.initial, warnings).catch((error) => {
  startupIssue = publicIssue(
    error instanceof SetupProblem
      ? error
      : new Problem("runtime.setup", { cause: error }),
    "rpc",
  );
  console.error("仅诊断模式：" + legacyMessage(startupIssue));
  return null;
});
app.post("/api/v1/status", async () => ({
  profile,
  startupFault: startupIssue ? legacyMessage(startupIssue) : "",
  startupIssue,
  ...active?.state(),
}));
const tasks = active
  ? await register(active).catch((error) => {
      active.stop();
      throw error;
    })
  : null;
if (!active)
  app.post("/api/v1/warnings", async (r) => {
    session(r);
    const a = warningRequest.parse(r.body);
    return { ...warnings.read(), scopeUnavailable: !!(a.threadId || a.cwd) };
  });
app.post("/api/v1/network", async (r) =>
  network.handle(r.body, active, () => !!tasks?.canReload()),
);
async function register(native: Awaited<ReturnType<typeof connectNative>>) {
  const {
    branches,
    branchAction,
    compare,
    history,
    branchRequest,
    compareRequest,
    historyRequest,
  } = await import("./branches.mts");
  const { worktrees, treeAction, treeRequest } =
    await import("./worktrees.mts");
  const { repository } = await import("./repository.mts");
  const { settings } = await import("./settings.mts");
  const { environment } = await import("./environments.mts");
  app.post("/api/v1/environment", async (r) => environment(r.body));
  const { workflow, flowRequest, operate } = await import("./workflow.mts");
  const { remoteList, syncRequest, syncRemote } = await import("./remote.mts");
  const {
    git,
    gitRequest,
    stage,
    stageRequest,
    commitPreview,
    commitRequest,
    commit,
  } = await import("./git.mts");
  const {
    browse,
    sidebarPreview,
    fileRequest,
    download,
    downloadRequest,
    findFiles,
    searchRequest,
    editFile,
    editRequest,
  } = await import("./files.mts");
  const {
    projects,
    resolveProject,
    change,
    projectDirectories,
    createProjectDirectory,
    authorized,
  } = await import("./projects.mts");
  const { chat } = await import("./chat.mts");
  const { terminals } = await import("./terminal.mts");
  const shells = terminals(app, session);
  const { call } = native;
  let indexes = new WeakMap<object, ReturnType<typeof native.threads>>();
  const id = z.string().uuid(),
    cwd = z.string().max(4096);
  const browserIndex = (s: object) => {
    if (!indexes.has(s)) indexes.set(s, native.threads());
    return indexes.get(s)!;
  };
  app.post("/api/v1/list", async (r) => {
    if (!native.state().online) throw new Problem("runtime.recovering");
    const params = z.strictObject({
      cwd: cwd.optional(),
      query: z.string().max(512).optional(),
      archived: z.boolean().optional(),
      cursor: z.string().optional(),
      sortKey: z.enum(["updated_at", "created_at"]).optional(),
    }).parse(r.body);
    try {
      const page = await (await browserIndex(session(r))).page(params);
      return { ...page, items: page.items.map(presentThread) };
    } catch (e) {
      if (e instanceof InvalidCursor) throw new Problem("thread.listChanged");
      throw e;
    }
  });
  app.post("/api/v1/agent-tasks", async (r) => {
    const params = z
      .strictObject({
        cursor: z.string().max(64).optional(),
        query: z.string().max(512).optional(),
      })
      .parse(r.body);
    const state = native.state();
    if (!state.online) throw new Problem("runtime.recovering");
    const scope = new Set(
      (await projects()).filter((p) => p.available).map((p) => p.cwd),
    );
    if (!scope.size) return { items: [], nextCursor: null };
    try {
      const result = await (
        await browserIndex(session(r))
      ).taskPage(scope, params);
      for (const path of new Set(result.items.map((row) => row.cwd)))
        await authorized(path);
      if (state.generation !== native.state().generation)
        throw new Problem("runtime.recovering");
      return {
        nextCursor: result.nextCursor,
        items: result.items.map((row) => ({
          ...row,
          ...tasks.taskObservation(row.id),
        })),
      };
    } catch (e) {
      if (e instanceof InvalidCursor) throw new Problem("thread.tasksChanged");
      throw e;
    }
  });
  let index = native.threads();
  native.events.on("ready", () => {
    indexes = new WeakMap();
    index = native.threads();
  });

  async function visible(threadId: string) {
    const t = await (await index).find(threadId);
    if (!t) throw new Problem("thread.missing");
    return t;
  }
  app.post("/api/v1/warnings", async (r) => {
    const owner = session(r);
    const a = warningRequest.parse(r.body);
    const cwd = a.cwd ? await authorized(a.cwd) : undefined;
    let scopeUnavailable = false;
    let target: { cwd?: string; threadId?: string } = { cwd };
    if (a.threadId) {
      if (!native.state().online) {
        scopeUnavailable = true;
      } else {
        const thread = await visible(a.threadId);
        const resolved = await authorized(thread.cwd);
        if (cwd && cwd !== resolved)
          throw new Problem("operation.warningScope");
        target = { cwd: resolved, threadId: thread.id };
      }
    }
    if (session(r) !== owner) throw new Problem("auth.expired");
    return { ...warnings.read(target), scopeUnavailable };
  });
  app.post("/api/v1/history", async (r) => {
    const { threadId, cursor } = z
      .strictObject({ threadId: id, cursor: z.string().optional() })
      .parse(r.body);
    const thread = await visible(threadId);
    const { data, nextCursor } = await call("thread/turns/list", {
      threadId,
      itemsView: "full",
      sortDirection: "desc",
      limit: 15,
      cursor,
    });
    const expressions = await expressionHistory(threadId);
    return {
      thread: presentThread(thread),
      expressionMode: expressions.mode,
      usage: tasks.usage(threadId, data[0]?.id),
      turns: data.reverse().map((turn: any) => ({
        ...turn,
        chat: expressions.style(turn.id),
        ...tasks.turnResult(threadId, turn),
        items: turn.items.map(publicItem),
      })),
      nextCursor,
    };
  });
  app.post("/api/v1/preferences", async (r) => settings(r.body));
  app.post("/api/v1/projects", async () => projects());
  app.post("/api/v1/project-directories", async (r) =>
    projectDirectories(
      z
        .strictObject({ parts: z.array(z.string().max(255)).max(64) })
        .parse(r.body).parts,
    ),
  );
  app.post("/api/v1/project-directories/create", async (r) => {
    const { parts, name } = z.strictObject({
      parts: z.array(z.string().max(255)).max(63),
      name: z.string().max(255),
    }).parse(r.body);
    return createProjectDirectory(parts, name);
  });
  const proposals = new WeakMap<
    object,
    { key: string; expires: number; cwd: string; dev: number; ino: number }
  >();
  app.post("/api/v1/resolve", async (r) => {
    const path = await resolveProject(
      z.strictObject({ cwd }).parse(r.body).cwd,
    );
    const key = secret();
    proposals.set(session(r), { ...path, key, expires: Date.now() + 120000 });
    return { cwd: path.cwd, key };
  });
  app.post("/api/v1/project", async (r) => {
    const p = z.union([
      z.strictObject({
        cwd,
        op: z.enum(["add", "pin", "remove", "up", "down"]),
        key: z.string().optional(),
      }),
      z.strictObject({
        cwd,
        op: z.literal("move"),
        anchorCwd: cwd,
        position: z.enum(["before", "after"]),
      }),
    ]).parse(r.body);
    const s = session(r),
      confirmed = proposals.get(s);
    if (p.op === "add") {
      if (
        !confirmed ||
        confirmed.key !== p.key ||
        p.cwd !== confirmed.cwd ||
        confirmed.expires <= Date.now()
      )
        throw new Problem("filesystem.approvalExpired");
      proposals.delete(s);
    }
    const result = await change(p.cwd, p.op === "move" ? p : p.op, confirmed);
    if (p.op === "remove") shells.remove(p.cwd);
    tasks.projectsChanged(p.op === "remove" ? p.cwd : undefined);
    return result;
  });
  app.post("/api/v1/limits", async () => {
    const { rateLimits: l } = await call("account/rateLimits/read");
    return { primary: l?.primary, secondary: l?.secondary };
  });
  app.post("/api/v1/models", async () => catalog(native));
  app.post("/api/v1/files", async (r) => browse(fileRequest.parse(r.body), true));
  const { previewRoots } = await import("./preview-roots.mts");
  app.post("/api/v1/preview-roots", async (r) => previewRoots(session(r), r.body));
  app.post("/api/v1/files/preview", async (r) => sidebarPreview(r.body));
  app.post("/api/v1/files/download", async (r, reply) => {
    const bytes = await download(downloadRequest.parse(r.body));
    return reply.type("application/octet-stream").send(bytes);
  });
  app.post("/api/v1/files/edit", { bodyLimit: 7 * 1024 * 1024 }, async (r) =>
    gitWrite(editRequest.parse(r.body), editFile),
  );
  app.post("/api/v1/files/search", async (r, reply) =>
    findFiles(searchRequest.parse(r.body), () => reply.raw.destroyed),
  );
  const writes = new Set<string>();
  async function gitWrite<A extends { cwd: string }, R>(
    input: A,
    apply: (a: A) => Promise<R>,
  ) {
    if (writes.has(input.cwd)) throw new Problem("git.projectBusy");
    writes.add(input.cwd);
    try {
      return await apply(input);
    } finally {
      writes.delete(input.cwd);
    }
  }
  app.post("/api/v1/git/workflow", async (r) =>
    workflow(z.strictObject({ cwd }).parse(r.body).cwd),
  );
  app.post("/api/v1/git/operation", { bodyLimit: 7 * 1024 * 1024 }, async (r) =>
    gitWrite(flowRequest.parse(r.body), operate),
  );
  app.post("/api/v1/git/branches", async (r) =>
    branches(z.strictObject({ cwd }).parse(r.body).cwd),
  );
  app.post("/api/v1/git/branch", async (r) =>
    gitWrite(branchRequest.parse(r.body), branchAction),
  );
  app.post("/api/v1/git/history", async (r) =>
    history(historyRequest.parse(r.body)),
  );
  app.post("/api/v1/git/compare", async (r) =>
    compare(compareRequest.parse(r.body)),
  );
  app.post("/api/v1/git", async (r) => git(gitRequest.parse(r.body)));
  app.post("/api/v1/git/remotes", async (r) =>
    remoteList(z.strictObject({ cwd }).parse(r.body).cwd),
  );
  app.post("/api/v1/git/sync", async (r) =>
    gitWrite(syncRequest.parse(r.body), syncRemote),
  );
  app.post("/api/v1/git/stage", async (r) =>
    gitWrite(stageRequest.parse(r.body), stage),
  );
  app.post("/api/v1/git/preview", async (r) =>
    commitPreview(z.strictObject({ cwd }).parse(r.body).cwd),
  );
  app.post("/api/v1/git/commit", async (r) =>
    gitWrite(commitRequest.parse(r.body), commit),
  );
  app.post(
    "/api/v1/instructions",
    { bodyLimit: 7 * 1024 * 1024 },
    async (r) => {
      const a = instructionRequest.parse(r.body);
      return a.cwd && a.op !== "read" && a.expected
        ? gitWrite({ cwd: a.cwd }, () => instructions(a))
        : instructions(a);
    },
  );
  app.post("/api/v1/extensions", async (r, res) => {
    res.header("Cache-Control", "no-store");
    const a = extensionRequest.parse(r.body);
    if (a.op !== "trust" || !a.expected) return extensions(native, a);
    const owner = session(r);
    const commit = () =>
      extensions(native, a, (scope) => {
        if (session(r) !== owner) throw new Problem("auth.expired");
        if (scope === "user")
          return tasks.lockIdleAccount(
            "operation.hookTrustBlocked",
            "operation.hookTrustRunning",
          );
        if (!a.cwd || tasks.using(a.cwd))
          throw new Problem("integration.hookBusy");
      });
    return a.cwd ? gitWrite({ cwd: a.cwd }, commit) : commit();
  });
  app.post("/api/v1/mcp", async (r) => {
    const a = mcpRequest.parse(r.body);
    return (a.op === "add" || a.op === "toggle") && a.cwd && a.expected
      ? gitWrite({ cwd: a.cwd }, () => mcp(native, a))
      : mcp(native, a);
  });
  app.post("/api/v1/skills", async (r) =>
    manageSkills(native, skillRequest.parse(r.body)),
  );
  app.post("/api/v1/experimental-features", async (r) =>
    experimentalFeatures(native, featureRequest.parse(r.body)),
  );
  app.post("/api/v1/session-picker", async (r, res) => {
    res.header("Cache-Control", "no-store");
    const owner = session(r);
    return sessionPickerSettings(
      native,
      sessionPickerRequest.parse(r.body),
      () => {
        if (session(r) !== owner) throw new Problem("auth.expired");
      },
    );
  });
  app.post("/api/v1/reasoning-summary", async (r, res) => {
    res.header("Cache-Control", "no-store");
    const owner = session(r);
    return reasoningSummary(
      native,
      reasoningSummaryRequest.parse(r.body),
      () => {
        if (session(r) !== owner) throw new Problem("auth.expired");
      },
    );
  });
  app.post("/api/v1/presets", async (r) =>
    presets(native, presetRequest.parse(r.body)),
  );
  app.post("/api/v1/syntax-theme", async (r, res) => {
    res.header("Cache-Control", "no-store");
    const owner = session(r);
    return syntaxThemes(native, syntaxThemeRequest.parse(r.body), () => {
      if (session(r) !== owner) throw new Problem("auth.expired");
    });
  });
  app.post("/api/v1/window-title", async (r, res) => {
    res.header("Cache-Control", "no-store");
    const owner = session(r);
    return titleSettings(native, titleRequest.parse(r.body), () => {
      if (session(r) !== owner) throw new Problem("auth.expired");
    });
  });
  app.post("/api/v1/title-branch", async (r) =>
    titleBranch(z.strictObject({ cwd }).parse(r.body).cwd),
  );
  app.post("/api/v1/status-line", async (r, res) => {
    res.header("Cache-Control", "no-store");
    const owner = session(r);
    return statusLineSettings(native, statusLineRequest.parse(r.body), () => {
      if (session(r) !== owner) throw new Problem("auth.expired");
    });
  });
  app.post("/api/v1/init-guide", async (r) => {
    const args = initGuideRequest.parse(r.body);
    return args.op === "create"
      ? gitWrite(args, () => initGuide(native, visible, args))
      : initGuide(native, visible, args);
  });
  app.post("/api/v1/defaults", async (r) => {
    const a = defaultsRequest.parse(r.body);
    return a.cwd && a.op !== "read" && a.expected
      ? gitWrite({ cwd: a.cwd }, () => defaults(native, a))
      : defaults(native, a);
  });
  const tasks = chat(app, native, session, visible);
  app.post("/api/v1/memories", async (r, res) => {
    res.header("Cache-Control", "no-store");
    const a = memoriesRequest.parse(r.body);
    const owner = session(r);
    return memories(
      native,
      visible,
      a,
      () =>
        tasks.lockIdleAccount(
          "operation.memoryBlocked",
          "operation.memoryRunning",
        ),
      () => {
        if (session(r) !== owner) throw new Problem("auth.expired");
      },
    );
  });
  app.post("/api/v1/thread-delete", async (r, res) => {
    res.header("Cache-Control", "no-store");
    const input = threadDeleteRequest.parse(r.body);
    const owner = session(r);
    const checkSession = () => {
      if (session(r) !== owner) throw new Problem("auth.expired");
    };
    const outcome = await deleteThread(
      native,
      visible,
      input,
      () =>
        tasks.lockIdleAccount(
          "operation.deletionBlocked",
          "operation.deletionRunning",
        ),
      checkSession,
    );
    if (outcome.deleted) {
      await tasks.removePins(outcome.deleted);
      await forgetPlans(outcome.deleted).catch(() => console.error("清理计划关联失败"));
      await forgetExpressions(outcome.deleted).catch(() =>
        console.error("清理聊天显示设置失败"),
      );
    }
    return outcome;
  });
  let movingSessions = false;
  app.post("/api/v1/session-import", async (r, res) => {
    res.header("Cache-Control", "no-store");
    const a = sessionImportRequest.parse(r.body);
    const owner = session(r);
    if (movingSessions) throw new Problem("integration.importBusy");
    movingSessions = true;
    try {
      return await importSessions(native, a, () => {
        if (session(r) !== owner) throw new Problem("auth.expired");
        return tasks.lockIdleAccount(
          "operation.sessionImportBlocked",
          "operation.sessionImportRunning",
        );
      });
    } finally {
      movingSessions = false;
    }
  });
  let movingMemory = false;
  app.post("/api/v1/memory-import", async (r, res) => {
    res.header("Cache-Control", "no-store");
    const a = memoryImportRequest.parse(r.body);
    if (movingMemory) throw new Problem("integration.importBusy");
    const owner = session(r);
    movingMemory = true;
    try {
      return await memoryImport(native, a, () => {
        if (session(r) !== owner) throw new Problem("auth.expired");
        return tasks.lockIdleAccount(
          "operation.memoryImportBlocked",
          "operation.memoryImportRunning",
        );
      });
    } finally {
      movingMemory = false;
    }
  });
  let migratingUserSettings = false;
  app.post("/api/v1/user-settings-import", async (r, res) => {
    res.header("Cache-Control", "no-store");
    if (!native.state().projectImport)
      throw new Problem("runtime.settingsImportUnsupported");
    const a = userSettingsImportRequest.parse(r.body);
    if (migratingUserSettings) throw new Problem("integration.importBusy");
    const owner = session(r);
    migratingUserSettings = true;
    try {
      return await userImport(native, a, () => {
        if (session(r) !== owner) throw new Problem("auth.expired");
        return tasks.lockIdleAccount(
          "operation.settingsImportBlocked",
          "operation.settingsImportRunning",
        );
      });
    } finally {
      migratingUserSettings = false;
    }
  });
  app.post("/api/v1/marketplace-sources", async (r, res) => {
    res.header("Cache-Control", "no-store");
    const owner = session(r);
    return marketplaceSources(native, marketSourceRequest.parse(r.body), () => {
      if (session(r) !== owner) throw new Problem("auth.expired");
      return tasks.lockIdleAccount(
        "operation.marketBlocked",
        "operation.marketRunning",
      );
    });
  });
  app.post("/api/v1/plugin-catalog", async (r, res) => {
    res.header("Cache-Control", "no-store");
    const owner = session(r);
    const check = () => {
      if (session(r) !== owner) throw new Problem("auth.expired");
    };
    const a = catalogRequest.parse(r.body);
    const run = () =>
      pluginCatalog(native, a, check, () => {
        check();
        return tasks.lockIdleAccount(
          "operation.pluginBlocked",
          a.op === "configure"
            ? "operation.pluginRunning"
            : "operation.pluginUserRunning",
        );
      });
    return a.op === "configure" ? gitWrite({ cwd: a.cwd }, run) : run();
  });
  app.post("/api/v1/plugin-import", async (r, res) => {
    res.header("Cache-Control", "no-store");
    const owner = session(r);
    return pluginImport(native, pluginImportRequest.parse(r.body), () => {
      if (session(r) !== owner) throw new Problem("auth.expired");
      return tasks.lockIdleAccount(
        "operation.pluginImportBlocked",
        "operation.pluginImportRunning",
      );
    });
  });
  const migrations = new Set<string>();
  app.post("/api/v1/project-import", async (r, res) => {
    res.header("Cache-Control", "no-store");
    if (!native.state().projectImport)
      throw new Problem("runtime.projectImportUnsupported");
    const a = projectImportRequest.parse(r.body);
    if (migrations.has(a.cwd) || migrations.size >= 2)
      throw new Problem("integration.importBusy");
    migrations.add(a.cwd);
    const owner = session(r);
    try {
      return a.op === "apply"
        ? await gitWrite(a, () =>
            projectImport(native, a, () => {
              if (session(r) !== owner) throw new Problem("auth.expired");
              if (tasks.using(a.cwd))
                throw new Problem("integration.projectBusy");
            }),
          )
        : await projectImport(native, a);
    } finally {
      migrations.delete(a.cwd);
    }
  });
  const loggingIn = login(app, native, session, tasks.lockIdleAccount);
  const scheduler = await automations(app, native, tasks);
  app.post("/api/v1/cli-version", async (r) =>
    cliVersion(native, r.body, () => tasks.canReload() && !loggingIn()),
  );
  const checkTree = (path: string) =>
    scheduler.using(path)
      ? "git.treeSchedule"
      : tasks.using(path)
        ? "git.treeTask"
        : shells.using(path)
          ? "git.treeTerminal"
          : writes.has(path)
            ? "git.treeWriting"
            : undefined;
  app.post("/api/v1/worktrees", async (r) =>
    worktrees(z.strictObject({ cwd }).parse(r.body).cwd, checkTree),
  );
  app.post("/api/v1/worktree", async (r) => {
    const a = treeRequest.parse(r.body);
    const { main } = await repository(a.cwd);
    const result = await gitWrite({ cwd: main }, () =>
      treeAction(a, checkTree),
    );
    if (result.rows) {
      if (a.op === "remove") shells.remove(a.path);
      tasks.projectsChanged();
    }
    return result;
  });
  return {
    ...tasks,
    canReload: () => tasks.canReload() && !loggingIn(),
    idle: () =>
      tasks.canReload() &&
      !loggingIn() &&
      !shells.busy() &&
      !writes.size &&
      !migrations.size,
    stopSchedule: scheduler.stop,
  };
}
try {
  await app.listen({ host: listenHost, port });
} catch (e) {
  active?.stop();
  throw e;
}
const linkLauncher = await links(origin, session.invalidateLinks);
const launcher = control(origin);
const maintenance = await maintenanceStatus(() => {
  if (!tasks) return "fault";
  return tasks.idle() ? "idle" : "busy";
});
const desktop =
  process.argv[2] === "--desktop"
    ? await desktopControl(() => shutdown("SIGTERM"))
    : undefined;
console.log(origin + "  •  请另开终端运行 node apps/bff/open.mts --link 获取访问链接");
let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  tasks?.stopSchedule();
  linkLauncher.close();
  maintenance.close();
  launcher.close();
  desktop?.close();
  await tasks?.drain(signal === "SIGINT");
  active?.stop();
  // A browser may retain a speculative or long-lived socket while navigating away.
  // Drain tasks and stop the native writer before bounding HTTP teardown.
  const sockets = setTimeout(
    () => app.server.closeAllConnections(),
    4000,
  ).unref();
  try {
    await app.close();
  } finally {
    clearTimeout(sockets);
  }
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
