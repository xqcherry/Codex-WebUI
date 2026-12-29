import { useLayoutPreferences } from "./layout-preferences";
import { ConfigReview } from "./config-recovery";
import { PlanIcon, type PlanRole } from "./plan-role";
import { TaskCapacity } from "./task-capacity";
import { PanelCache, Panels } from "./panel-cache";
import { updateRun, updateDelta, useRunContent } from "./run-content";
import {
  capabilityReasons,
  nativeCapabilities,
  type NativeCapability,
  type NativeCapabilityState,
} from "../../../packages/protocol/src/native-capabilities.mts";
import { ProjectButton } from "./project-button";
import { ChatProject } from "./chat-images";
import { ChatSelector, ChatSettings, useChatMode } from "./chat-mode";
import { OutgoingMessage, useOutgoing, type QueueEntry, type SentDraft } from "./outgoing";
import { runLabels, runPhase } from "./execution";
import { ExecutionStatus } from "./execution-status";
import { toolDialog } from "./tool-panel";
import { released } from "./release-scope";
import { AgentTasks, type TaskTransaction } from "./agent-tasks";
import { CopyResponse } from "./copy-response";
import { latestResponse } from "./copy-options";
import { McpInventory } from "./mcp-inventory";
import { PlanApproval } from "./plan-approval";
import { SessionStatusPanel } from "./session-status";
import { SubagentPanel } from "./subagents";
import { BackgroundTerminalsPanel } from "./background-terminals";
import { ExperimentalSettings } from "./experimental";
import { ReviewPanel, type ReviewSelection } from "./review-target";
import { GoalBadge, GoalPanel, useGoal, type GoalAction } from "./goals";
import { useLocale } from "./i18n";
import { grouped } from "./tool-groups";
import { NetworkSettings } from "./network";
import {
  Confirmation,
  IssueActions,
  IssueBoundary,
  IssueView,
  useIssue,
  useResource,
  useServiceIssues,
} from "./issue-view";
import {
  AppError,
  actionError,
  planWarning,
  createIssue,
  readIssue,
  describeIssue,
  type AppIssue,
} from "./issue";
import { recovering } from "../../../packages/protocol/src/issues.mts";
import { Environments } from "./environments";
import { Automations } from "./automations";
import { CliVersion } from "./cli-version";
import { Extensions } from "./extensions";
import { Instructions, useInstructions } from "./instructions";
import { Recap } from "./recap";
import { ProjectImport } from "./project-import";
import { MemoryImport } from "./memory-import";
import { Memories } from "./memories";
import { SessionImport } from "./session-import";
import { ThreadDelete } from "./thread-delete";
import { MarketplaceSources } from "./marketplace-sources";
import { PluginCatalog } from "./plugin-catalog";
import { PluginImport } from "./plugin-import";
import { emptySideDraft, SideWorkspace, type SideDraft } from "./side";
import { McpSettings } from "./mcp";
import { SkillManager } from "./skill-manager";
import { DefaultsPanel } from "./defaults";
import { AccountLogout, Login } from "./login";
import { Worktrees } from "./worktrees";
import {
  ModelControl,
  effectiveModel,
  useModelDefaults,
  type Model,
  type ServiceTier,
} from "./models";
import {
  planMode,
  initialOptions,
  isReadOnlySelection,
  sandboxLabel,
  type TurnOptions,
} from "./turn-options";
import { PlanToggle } from "./modes";
import { PermissionControl, type PermissionRequest } from "./permission-control";
import {
  useInputHistory,
  InputHistory,
  useComposerHeight,
} from "./input-history";
import { Library, Templates } from "./library";
import {
  Appearance,
  TaskList,
  outcome,
  type Task,
  ThreadMenu,
  Shortcuts,
  shortcutText,
  useBindings,
  type MenuTarget,
  type Command,
} from "./workspace";
import { RecentHistory, validate, prepend, refreshHistory } from "./history";
import { TurnRail } from "./turn-rail";
import {
  Timeline,
  captureAnchor,
  type Anchor,
  type Reading,
  type Turn,
} from "./timeline";
import { AddProject, displayPath, Quota, type Project } from "./dialogs";
import { Plan, Usage } from "./activity";
import { Finder } from "./search";
import { SessionPickerSettings } from "./session-picker";
import { DesktopSettings, notify, useDesktop } from "./desktop";
import { SyntaxTheme } from "./syntax-theme-context";
import { SyntaxThemePicker, useSyntaxTheme } from "./syntax-theme";
import { WarningsPanel } from "./warnings";
import { ReasoningSummaryPanel } from "./reasoning-summary";
import { StatusLine, useSurfacePreference, useWindowTitle, WindowTitleEditor } from "./window-title";
import { titleArguments } from "../../../packages/protocol/src/title-items.mts";
import { statusArguments } from "../../../packages/protocol/src/status-line-items.mts";
import {
  formatStatusLinePreset,
  formatTitlePreset,
} from "../../../packages/protocol/src/layout-preset.mts";
import {
  AuthorizedProjects,
  SettingLink,
  SettingRow,
  SettingsLayout,
  SettingsSection,
  type OpenSetting,
  type SettingsCategory,
} from "./settings-layout";
import {
  attach,
  Chips,
  Picker,
  Integrations,
  encodeFiles,
  type Extras,
} from "./attachments";
import { Git } from "./git";
import { ExternalPreview, Files, useFileTabs } from "./files";
import { PreviewFolders } from "./preview-folders";
import { OpenResource, ResourceDiff, type LinkedDiff } from "./resource-view";
import { externalFile, resolveResource, type LineRange, type ResourceLink } from "./resource-link";
import { cycleTab, useDrawer, usePanels } from "./panels";
import {
  lazy,
  Suspense,
  useMemo,
  useCallback,
  useLayoutEffect,
  useEffect,
  useEffectEvent,
  useState,
  useRef,
} from "react";
import {
  Download,
  Shrink,
  TextSearch,
  AppWindow,
  CalendarClock,
  Activity as TaskIcon,
  BookOpenText,
  Gauge,
  Archive,
  ArrowUp,
  ListPlus,
  ArrowDown,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderPlus,
  Monitor,
  Terminal,
  MoreHorizontal,
  Minimize2,
  Pencil,
  GitFork,
  GitBranch,
  Zap,
  Trash2,
  MessageSquare,
  Star,
  ArchiveRestore,
  PanelLeft,
  PanelRight,
  Search,
  Settings,
  Square,
  SquarePen,
  X,
  Pin,
  CodeXml,
} from "lucide-react";
import {
  post,
  listen,
  logout,
  writeAction,
  lookupReceipt,
  ReceiptUnknown,
} from "./api";
import { Item, Request, Diff, ForkAction } from "./messages";
import { CopyButton } from "./code";
import { useReferences, pathReference } from "./references";
import { exactCommand, useSlash, type AppCommand } from "./slash";
import { Presets } from "./presets";
import { InitGuide } from "./init-guide";
import { guideTurn } from "../../../packages/protocol/src/init-guide.mts";
import {
  parsePermissionPreset,
  type PermissionPreset,
} from "../../../packages/protocol/src/permission-preset.mts";
import {
  formatModelCommand,
  parseModelCommand,
  type ModelCommand,
} from "./model-command";
type Thread = {
  id: string;
  cwd: string;
  preview: string;
  planRole?: PlanRole;
  name: string;
  archived: boolean;
  updatedAt: string;
};

const base = (p: string) => p.split("/").pop();
const capabilityLabels: Record<NativeCapability, string> = {
  configRead: "读取 CLI 配置",
  permissionProfiles: "沙箱权限",
  permissionPolicy: "权限策略",
  permissionDefaults: "默认权限",
  memories: "本机记忆",
  memoryMode: "当前会话记忆",
  pluginCatalog: "插件市场",
  marketplaceSources: "管理市场来源",
  windowTitle: "窗口标题",
  statusLine: "CLI 状态栏",
  syntaxTheme: "语法主题",
  sessionPicker: "会话列表布局",
  reasoningSummary: "推理摘要设置",
  nativePresets: "预设",
};
const ShellPanel = lazy(() => import("./terminal"));
export default function App({
  profile,
}: {
  profile: {
    username: string;
    uid: number;
    widePermissions: boolean;
    homeDirectory?: string;
  };
}) {
  const { t: tr, locale, setLocale } = useLocale();
  const label = (t?: Thread) =>
    t?.name || t?.preview?.split("\n")[0] || tr("新对话");
  const notifyTask = useEffectEvent((status?: string) => {
    if (!status) notify(tr("有任务等待处理"), true);
    else
      notify(tr("任务") + (locale === "en" ? " " : "") + tr(outcome(status)));
  });
  const [handoff, reportHandoff] = useState("");
  const [shell, showShell] = useState(false);
  const [status, connection] = useState<Partial<NativeCapabilityState> & Record<string, any>>({});
  const [tab, setTab] = useState("本轮变更");
  const [settingsCategory, setSettingsCategory] =
    useState<SettingsCategory>("account");
  const logoutBack = useRef("");
  const [taskWorktreeCwd, setTaskWorktreeCwd] = useState("");
  const [taskTransaction, trackTaskTransaction] = useState<TaskTransaction>({ busy: false });
  const [sideDrafts, setSideDrafts] = useState<Record<string, SideDraft>>({});
  const [linkedProject, setLinkedProject] = useState("");
  const [previewRevision, refreshPreview] = useState(0);
  const [resourceDetail, setResourceDetail] = useState<
    LinkedDiff | { issue: AppIssue } | { file: string; lines?: LineRange }
  >();
  const resourceTrigger = useRef<HTMLElement>(null);
  type FetchState = "loading" | "ready" | "error";
  const [projectsState, setProjectsState] = useState<FetchState>("loading");
  const [threadsState, setThreadsState] = useState<FetchState>("loading");
  const [loadingMore, setLoadingMore] = useState(false);
  const [accountEpoch, changeAccount] = useState(0);
  const [projectRevision, refreshProjects] = useState(0);
  const [projects, P] = useState<Project[]>([]),
    [list, L] = useState<Thread[]>([]),
    [jump, showJump] = useState(false),
    [unread, count] = useState(0),
    [archive, A] = useState(false),
    [cursor, C] = useState(""),
    [cwd, D] = useState(""),
    [id, I] = useState(""),
    [history, H] = useState<any>({}),
    [drafts, B] = useState<Record<string, string>>({}),
    [runs, R] = useState<Record<string, any>>({}),
    [requests, W] = useState<any[]>([]),
    [sessionOnline, N] = useState(false),
    [busy, U] = useState(false);
  const [error, E] = useIssue();
  const [historyFailed, markFailed, historyRecovery] = useIssue(id);
  const [pageIssue, reportPage] = useIssue(id);
  const [threadIssue, reportThreads, threadRecovery] = useIssue(
    String(archive),
  );
  const [projectIssue, reportProjects, projectRecovery] = useIssue();
  const [accountIssue, reportAccount, accountRecovery] = useIssue();
  const [modelsIssue, reportModels, modelsRecovery] = useIssue();
  const { issue: serviceIssue, report: reportService } = useServiceIssues();
  const connected = sessionOnline && !serviceIssue;
  const [checking, checkSubmission] = useState("");
  const [menu, setMenu] = useState<MenuTarget>();
  const closeMenu = useCallback(() => setMenu(undefined), []);
  const [compact, setCompact] = useState(released("density") && localStorage.density === "compact");
  const [focus, setFocus] = useState(false);
  const [seek, setSeek] = useState<{ key: string }>();
  const [recent, setRecent] = useState<string[]>([]);
  const [stars, setStars] = useState<string[]>([]);
  const [leftOpen, S] = useState(innerWidth >= 760),
    [rightMode, setRightMode] = useState<"closed" | "dock" | "drawer">(
      "closed",
    ),
    [modal, M] = useState(""),
    [models, F] = useState<Model[]>([]),
    [defaultModel, G] = useState(""),
    [defaultEffort, J] = useState(""),
    [account, K] = useState<any>({}),
    [pendingPath, setPath] = useState(""),
    [refresh, Z] = useState(0),
    [expandedPaths, setExpandedPaths] = useState<string[]>([]),
    [theme, setTheme] = useState(localStorage.theme || "system");
  const openProxy = useCallback(() => M("网络与代理"), []);
  const [mcpVerbose, setMcpVerbose] = useState(false);
  const [reviewRevision, changeReviewTarget] = useState(0);
  const [copySource, setCopySource] = useState("");
  const left = leftOpen && !focus;
  function toggleDensity() {
    localStorage.density = compact ? "normal" : "compact";
    setCompact(!compact);
  }
  function toggleFocus() {
    if (narrow) S(false);
    if (overlay) T(false);
    setFocus((v) => !v);
    M("");
  }
  const { sizes, handle, narrow, overlay, restoreSizes } = usePanels(left);
  // A shrinking window must not silently put the composer behind an inert overlay.
  const right =
    !focus && rightMode !== "closed" && (!overlay || rightMode === "drawer");
  function T(open: boolean) {
    setRightMode(!open ? "closed" : overlay ? "drawer" : "dock");
  }
  useLayoutEffect(() => {
    if (rightMode === "drawer" && !overlay) setRightMode("dock");
    if (rightMode === "dock" && overlay) setRightMode("closed");
  }, [overlay, rightMode]);
  const drawer = right && overlay ? "right" : narrow && left ? "left" : null;
  useDrawer(drawer);
  const returnFocus = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!returnFocus.current) return;
    document
      .querySelector<HTMLElement>(returnFocus.current)
      ?.focus({ preventScroll: true });
    returnFocus.current = null;
  }, [left, right]);
  useEffect(() => {
    if (right || !resourceTrigger.current) return;
    resourceTrigger.current.focus({ preventScroll: true });
    resourceTrigger.current = null;
  }, [right]);
  const lastNarrow = useRef(false);
  useLayoutEffect(() => {
    if (narrow && !lastNarrow.current) S(false);
    lastNarrow.current = narrow;
  }, [narrow]);
  useEffect(() => {
    if (narrow && left && right) S(false);
  }, [narrow, left, right]);
  const layoutPreferences = useLayoutPreferences(
    { theme, ...sizes },
    (restored) => {
      setTheme(restored.theme);
      restoreSizes({ left: restored.left, right: restored.right });
    },
  );
  const [goalRev, refreshGoal] = useState(0);
  const [goalArgument, setGoalArgument] = useState("");
  const [scheduleRev, scheduleRefresh] = useState(0),
    [automationUnread, setAutomationUnread] = useState(0);
  const [finished, setFinished] = useState<Task[]>([]);
  function acknowledgeTasks(rows: Task[]) {
    const receipts = rows.flatMap((t) => (t.receipt ? [t.receipt] : []));
    if (receipts.length) post("acknowledge", { receipts }).catch((e) => E(e));
    else setFinished((old) => old.filter((t) => !rows.includes(t)));
  }
  const [occupied, setOccupied] = useState<string[]>([]);
  useEffect(() => {
    function acknowledge() {
      if (document.hasFocus() && finished.some((t) => t.threadId === id))
        acknowledgeTasks(finished.filter((t) => t.threadId === id));
    }
    acknowledge();
    window.addEventListener("focus", acknowledge);
    return () => window.removeEventListener("focus", acknowledge);
  }, [id, finished]);
  useDesktop(requests.length + finished.length);
  const follow = useRef(true),
    dialog = useRef<HTMLDialogElement>(null),
    page = useRef(0),
    scroll = useRef<HTMLDivElement>(null),
    view = useRef(0),
    depth = useRef(1);
  const key = id || "draft:" + cwd,
    text = drafts[key] || "",
    run = runs[id],
    phase = run && runPhase(run),
    failedRun = phase === "failed",
    changes = (run?.items ?? history.turns?.at(-1)?.items ?? []).filter(
      (i: any) => i.type === "fileChange",
    ),
    current = history.thread || list.find((t) => t.id === id),
    title =
      current?.name || current?.preview
        ? label(current)
        : run?.items
            .find((i: any) => i.type === "userMessage")
            ?.content?.[0]?.text?.split("\n")[0] ||
          run?.title ||
          tr("新对话");
  const expression = useChatMode(
    id,
    history.thread?.id === id ? history.expressionMode : undefined,
    E,
  );
  const [modes, setModes] = useState<Record<string, TurnOptions>>({});
  const [permissionRequest, requestPermission] = useState<PermissionRequest>();
  const options = modes[key] ?? initialOptions;
  function updateTurnOptions(patch: Partial<TurnOptions>) {
    setModes((old) => ({
      ...old,
      [key]: { ...(old[key] ?? initialOptions), ...patch },
    }));
  }
  const [modelOverrides, setModelOverrides] = useState<
    Record<string, { model: string; effort: string }>
  >({});
  const { model, effort } = modelOverrides[key] ?? {
    model: defaultModel,
    effort: defaultEffort,
  };
  function moveModel(target: string) {
    setModelOverrides((old) => {
      if (!old[key] || key === target) return old;
      const next = { ...old, [target]: old[key] };
      delete next[key];
      return next;
    });
  }
  const [extraMap, setMap] = useState<Record<string, Extras>>({});
  const [unsent, setUnsent] = useState<Record<string, SentDraft | undefined>>({});
  const recovery = unsent[key];
  const latestDrafts = useRef(drafts);
  useLayoutEffect(() => {
    latestDrafts.current = drafts;
  }, [drafts]);
  type Submission =
    | { kind: "unsent"; threadId: string; retry: string; issue: AppIssue }
    | {
        kind: "unknown";
        issue: AppIssue;
        threadId?: string;
        receipt?: { key: string; sent: SentDraft };
      };
  const [submissions, retain] = useState<Record<string, Submission>>({});
  const submission = submissions[key];
  const retry = submission?.kind === "unsent" ? submission : undefined;
  const unknown = submission?.kind === "unknown" ? submission : undefined;
  function remember(result?: Submission) {
    retain((old) => {
      const next = { ...old };
      if (result) next[key] = result;
      else delete next[key];
      return next;
    });
  }
  const extras = extraMap[key] ?? {};
  const editor = useRef<HTMLTextAreaElement>(null);
  const carets = useRef(new Map<string, [number, number]>());
  const positions = useRef(new Map<string, Reading>());
  const reading = useRef<Reading | undefined>(undefined);
  const anchor = useRef<Anchor | undefined>(undefined);
  const pending = useRef<AbortController | undefined>(undefined);
  const [paging, setPaging] = useState(false);
  const [recentHistory] = useState(() => new RecentHistory());
  const [previewPage, preview] = useState<ReturnType<RecentHistory["read"]>>();
  // Keep only the visible turn mounted until its history replacement is ready.
  // This is display-only: completion still unlocks the composer immediately.
  const snapshotIssue = useRunContent(run, connected, R);
  type VisibleRun = {
    threadId: string;
    turnId: string;
    items: Turn["items"];
    chat?: Turn["chat"];
    issue?: AppIssue;
  };
  const displayedRun = useRef<VisibleRun | undefined>(undefined);
  const [endingTurn, setEndingTurn] = useState<VisibleRun>();
  // The native queue can start the next turn before the previous one appears
  // in history. Keep the chat row in the layout during that gap: otherwise
  // scrollTop is clamped to the end of a temporarily much shorter page.
  const [queuedChat, setQueuedChat] = useState<VisibleRun>();
  // Interrupted deltas may never reach native history. Keep only text
  // already visible in this open conversation, never the draft or tool data.
  const [partials, setPartials] =
    useState<Record<string, { id: string; text: string }>>();
  useLayoutEffect(() => setPartials(undefined), [id]);
  function keepPartial(visible: VisibleRun) {
    const last = visible.items.at(-1);
    if (visible.chat && last?.type === "agentMessage" && last.text) {
      const fragment = { id: last.id, text: last.text };
      setPartials((old) => ({ ...old, [visible.turnId]: fragment }));
    }
  }
  useLayoutEffect(() => {
    displayedRun.current = run;
    if (queuedChat && (!connected || queuedChat.threadId !== id))
      setQueuedChat(undefined);
    if (endingTurn && (run || endingTurn.threadId !== id))
      setEndingTurn(undefined);
  }, [run, connected, id, endingTurn, queuedChat]);
  const displayed =
    run ?? (endingTurn?.threadId === id ? endingTurn : undefined);
  const liveChat = expression.preferences?.enabled
    ? displayed?.chat
    : undefined;
  const visibleTurns = history.turns ?? (!run ? previewPage?.turns : undefined);
  const timelineTurns = useMemo(() => {
    if (!queuedChat || queuedChat.threadId !== id) return visibleTurns;
    const prior = (visibleTurns ?? []).filter((t: Turn) => t.id !== queuedChat.turnId);
    return [
      ...prior,
      {
        id: queuedChat.turnId,
        items: queuedChat.items,
        chat: queuedChat.chat,
        status: "completed",
      },
    ];
  }, [visibleTurns, queuedChat, id]);
  const [pendingQueue, setQueue] = useState<{
    threadId: string;
    entries: QueueEntry[];
  }>();
  const queued = pendingQueue?.threadId === id ? pendingQueue!.entries : [];
  const outgoing = useOutgoing(key, timelineTurns, displayed, queued);
  const lastOutgoing = outgoing.messages.at(-1)?.clientId;
  const welcome = !id && !lastOutgoing;
  const starting = outgoing.messages.find(
    (row) => row.op === "send" || row.op === "implementPlan",
  );
  function openCopyResponse() {
    setCopySource(latestResponse(visibleTurns, run?.turnId) ?? "");
    M("复制到剪贴板");
  }
  function goToRow(key: string) {
    follow.current = false;
    reading.current = undefined;
    anchor.current = undefined;
    setSeek({ key });
    showJump(true);
  }
  useLayoutEffect(() => {
    if (seek)
      scroll.current
        ?.querySelector(".live-row.located")
        ?.scrollIntoView({ block: "center" });
  }, [seek]);

  const latest = useRef(history);
  useLayoutEffect(() => {
    latest.current = history;
  }, [history]);
  function cancelPage() {
    pending.current?.abort();
    pending.current = undefined;
    setPaging(false);
  }
  useLayoutEffect(() => cancelPage, [id, connected]);
  const snapshot = useRef<(() => NonNullable<Reading["sizes"]>) | undefined>(
    undefined,
  );
  const hasDraft = (k: string) =>
    !!(
      submissions[k] ||
      drafts[k] ||
      unsent[k] ||
      extraMap[k]?.files?.length ||
      extraMap[k]?.skill
    );
  const hasDeletionDraft = (threadId: string) =>
    hasDraft(threadId) ||
    [sideDrafts[threadId], sideDrafts["saved:" + threadId]].some(
      (draft) => draft?.text || draft?.files?.length,
    );
  useLayoutEffect(() => {
    const input = editor.current;
    if (!input) return;
    const end = input.value.length;
    input.setSelectionRange(
      ...(carets.current.get(key) ?? ([end, end] as [number, number])),
    );
  }, [key]);
  useLayoutEffect(() => {
    const el = scroll.current;
    if (!el || welcome) return;
    // A reader may have moved in this frame, before the scroll event is
    // delivered. Let that event run before a resize snaps back to the end.
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (follow.current && !reading.current) el.scrollTop = el.scrollHeight;
      });
    });
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [id, welcome]);
  const [attachmentIssue, reportAttachment] = useIssue(key);
  function reportAction(error: unknown) {
    if (error instanceof AppError && (
      error.issue.code.startsWith("filesystem.attachment") ||
      error.issue.code === "filesystem.imageDecode" ||
      error.issue.code === "provider.imagesUnsupported"
    )) reportAttachment(error);
    else E(error);
  }
  function update(v: Extras) {
    reportAttachment();
    setMap((old) => ({ ...old, [key]: v }));
  }
  const fail = (e: unknown) => E(e),
    reload = () => Z((x) => x + 1);
  function select(path = "", threadId = "") {
    closeMenu();
    if (path && !threadId)
      setExpandedPaths((old) => (old.includes(path) ? old : [...old, path]));
    if (!id && !cwd && path && !threadId && !drafts["draft:" + path])
      setModes((old) => {
        if (!old["draft:"]) return old;
        const next = { ...old, ["draft:" + path]: old["draft:"] };
        delete next["draft:"];
        return next;
      });
    if (!id && !cwd && path && !threadId)
      B((old) => {
        const target = "draft:" + path;
        if (!old["draft:"] || old[target]) return old;
        return { ...old, [target]: old["draft:"], "draft:": "" };
      });
    if (!id && !cwd && path && !threadId)
      setMap((old) => {
        const target = "draft:" + path;
        if (!old["draft:"] || old[target]) return old;
        return { ...old, [target]: old["draft:"], "draft:": {} };
      });
    if (id && id === threadId) {
      M("");
      if (narrow) S(false);
      return;
    }
    resourceTrigger.current = null;
    setLinkedProject("");
    setResourceDetail(undefined);
    if (tab === "链接") setTab("文件");
    if (id && scroll.current && history.turns) {
      const cache = positions.current;
      cache.delete(id);
      if (!follow.current) {
        cache.set(id, {
          top: scroll.current.scrollTop,
          first: history.turns[0]?.id,
          sizes: snapshot.current?.(),
        });
        if (cache.size > 20) cache.delete(cache.keys().next().value!);
      }
    }
    setSeek(undefined);
    if (threadId)
      setRecent((ids) =>
        [threadId, ...ids.filter((x) => x !== threadId)].slice(0, 12),
      );
    reading.current = positions.current.get(threadId);
    cancelPage();
    anchor.current = undefined;
    view.current++;
    showJump(!!reading.current);
    count(0);
    D(path);
    I(threadId);
    preview(
      connected && !runs[threadId] && !occupied.includes(threadId)
        ? recentHistory.read(
            list.find((t) => t.id === threadId && t.cwd === path),
          )
        : undefined,
    );
    H({});
    markFailed(false);
    M("");
    E("");
    follow.current = !reading.current;
    if (narrow) S(false);
  }
  const inlineCaret = useRef<[number, number] | null>(null);
  useComposerHeight(editor, text, !!current?.archived);
  const inputs = useInputHistory(key, text, (value, start, end) => {
    inlineCaret.current = [start, end];
    carets.current.set(key, [start, end]);
    B((old) => ({ ...old, [key]: value }));
  });
  useLayoutEffect(() => {
    const pos = inlineCaret.current;
    if (pos === null) return;
    inlineCaret.current = null;
    editor.current?.focus({ preventScroll: true });
    editor.current?.setSelectionRange(...pos);
  });
  function insertText(value: string, inline = false) {
    const [start, end] = carets.current.get(key) ?? [text.length, text.length];
    const pos = Math.min(start, text.length) + value.length;
    edit(text.slice(0, start) + value + text.slice(end));
    carets.current.set(key, [pos, pos]);
    if (inline) {
      inlineCaret.current = [pos, pos];
      return;
    }
    M("");
    if (narrow) S(false);
    if (overlay) T(false);
    const at = view.current;
    requestAnimationFrame(() => {
      if (at !== view.current) return;
      editor.current?.focus({ preventScroll: true });
      editor.current?.setSelectionRange(pos, pos);
    });
  }
  function reference(
    path: string,
    selection?: { start: number; end: number; text: string },
  ) {
    const start = carets.current.get(key)?.[0] ?? text.length;
    const gap = start > 0 && !/\s$/.test(text.slice(0, start)) ? " " : "";
    const snippet = selection
      ? "第 " +
        selection.start +
        "–" +
        selection.end +
        " 行：\n" +
        selection.text +
        "\n"
      : "";
    insertText(gap + pathReference(path) + snippet);
  }
  function edit(v: string) {
    inputs.reset();
    B((old) => ({ ...old, [key]: v }));
  }
  const listRequest = useRef<AbortController | undefined>(undefined);
  const readingProjects = useRef(false);
  const readingHistory = useRef(false);
  async function more(after?: string) {
    listRequest.current?.abort();
    const { signal } = (listRequest.current = new AbortController());
    const n = ++page.current;
    setLoadingMore(!!after);
    const rows: Thread[] = [];
    let next = after;
    try {
      for (let i = 0; i < (after ? 1 : depth.current); i++) {
        const p = await post(
          "list",
          { archived: archive, cursor: next },
          signal,
          reportThreads,
        );
        if (page.current !== n) return;
        rows.push(...p.items);
        next = p.nextCursor;
        if (!next) break;
      }
      if (after) depth.current++;
      L((old) =>
        !after &&
        rows.length === old.length &&
        rows.every(
          (t, i) =>
            t.id === old[i].id &&
            t.name === old[i].name &&
            t.planRole === old[i].planRole &&
            t.cwd === old[i].cwd &&
            t.updatedAt === old[i].updatedAt &&
            t.preview === old[i].preview &&
            t.archived === old[i].archived,
        )
          ? old
          : Array.from(
              new Map(
                [...(after ? old : []), ...rows].map((t) => [t.id, t]),
              ).values(),
            ),
      );
      C(next || "");
      setThreadsState("ready");
    } catch (e) {
      if (page.current !== n) return;
      reportThreads(e);
      if (!after) setThreadsState("error");
    } finally {
      if (page.current === n) {
        setLoadingMore(false);
        listRequest.current = undefined;
      }
    }
  }
  useEffect(() => {
    setThreadsState("loading");
    depth.current = 1;
    L([]);
    C("");
  }, [archive]);
  // Periodic revalidation must not restart an exhausted retry budget. An
  // explicit invalidation (SSE), reconnect or a different resource still can.
  const [listTick, tickList] = useState(0);
  const [projectsTick, tickProjects] = useState(0);
  const [historyTick, tickHistory] = useState(0);
  const poll = useEffectEvent(() => {
    if (document.hidden || !connected) return;
    if (!threadIssue && !loadingMore && !listRequest.current)
      tickList((n) => n + 1);
    if (!projectIssue && !readingProjects.current) tickProjects((n) => n + 1);
    if (!historyFailed && !readingHistory.current) tickHistory((n) => n + 1);
  });
  useEffect(() => {
    if (!connected) {
      setLoadingMore(false);
      return;
    }
    const t = setTimeout(() => more(), 120);
    return () => {
      clearTimeout(t);
      listRequest.current?.abort();
      page.current++;
    };
  }, [archive, refresh, connected, threadRecovery, listTick]);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    readingProjects.current = true;
    post("projects", {}, signal, reportProjects)
      .then((p) => {
        if (!signal.aborted) {
          P(p);
          setProjectsState("ready");
        }
      })
      .catch((e) => {
        if (signal.aborted) return;
        reportProjects(e);
        setProjectsState("error");
      })
      .finally(() => {
        if (!signal.aborted) readingProjects.current = false;
      });
    return () => {
      readingProjects.current = false;
      controller.abort();
    };
  }, [refresh, projectRevision, projectRecovery, projectsTick]);

  const noticeDeleted = useEffectEvent((threadId: string) => {
    recentHistory.entries.delete(threadId);
    positions.current.delete(threadId);
    carets.current.delete(threadId);
    setStars(old => old.filter(value=>value!==threadId));
    setRecent((old) => old.filter((value) => value !== threadId));
    reload();
    if (id === threadId && modal !== "永久删除对话") {
      select(cwd);
      E(new Confirmation("对话已永久删除"));
    }
  });
  const [capabilityRev, updateCapabilities] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    post("account", {}, signal, reportAccount)
      .then((data) => {
        if (!signal.aborted) K(data);
      })
      .catch((e) => {
        if (signal.aborted) return;
        reportAccount(e);
        K((previous: any) => ({ ...previous, unavailable: true }));
      });
    return () => controller.abort();
  }, [capabilityRev, accountRecovery]);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    post("models", {}, signal, reportModels)
      .then((data) => {
        if (!signal.aborted) F(data);
      })
      .catch((e) => {
        if (!signal.aborted) reportModels(e);
      });
    return () => controller.abort();
  }, [capabilityRev, modelsRecovery]);
  const completeVisible = useEffectEvent((p: any) => {
    if (p.threadId !== id) return;
    const visible = displayedRun.current;
    if (
      visible &&
      (visible.threadId !== id || (p.turnId && visible.turnId !== p.turnId))
    )
      return;
    const issue =
      readIssue(p.issue) ??
      (visible?.issue?.recovery !== "native" ? visible?.issue : undefined);
    if (issue || visible?.chat || p.status === "completed") {
      if (visible) setEndingTurn({ ...visible, issue });
      else if (p.turnId && issue)
        setEndingTurn({ threadId: id, turnId: p.turnId, items: [], issue });
    }
    if (visible?.chat && (p.status === "interrupted" || p.status === "failed"))
      keepPartial(visible);
  });
  useEffect(() => {
    const capabilities = () => updateCapabilities((n) => n + 1);
    const timer = setInterval(() => poll(), 15000);
    const focus = () => poll();
    window.addEventListener("focus", focus);
    const updateConnection = (state: any) => {
      connection(state);
      N(state.online);
      reportService(
        state.online
          ? undefined
          : state.attempt === -1
            ? (readIssue(state.startupIssue) ?? createIssue("runtime.stopped"))
            : recovering(createIssue("connection.sync"), "reconnect"),
      );
    };
    let generation = 0;
    const stop = listen((type, p) => {
      if (
        [
          "offline",
          "sync",
          "caughtUp",
          "refresh",
          "state",
          "projects",
        ].includes(type)
      ) {
        recentHistory.entries.clear();
      }
      if (type === "run" || type === "done" || type === "unconfirmed")
        recentHistory.entries.delete(p.threadId);
      if (type === "sync") expression.sync(p.chatPreferences);
      if (type === "chatPreferences") expression.receive(p);
      if (type === "expressionError")
        E(readIssue(p.issue) ?? createIssue("operation.expression"));
      if (type === "favorites") setStars(p);
      if (type === "inbox") setFinished(p);
      if (type === "automations") {
        setAutomationUnread(p.unread);
        scheduleRefresh((n) => n + 1);
      }
      if (type === "sync") {
        setAutomationUnread(p.automationUnread ?? 0);
        if (p.favorites) setStars(p.favorites);
        if (p.inbox) setFinished(p.inbox);
        scheduleRefresh((n) => n + 1);
      }
      if (type === "account" || type === "sync") changeAccount((n) => n + 1);
      if (type === "account") capabilities();
      if (type === "projects") refreshProjects((n) => n + 1);
      if (type === "state") {
        updateConnection(p);
        if (!p.online) {
          cancelPage();
          W([]);
        }
      }
      if (type === "offline") {
        reportService(
          readIssue(p) ??
            recovering(createIssue("connection.sync"), "reconnect"),
        );
        cancelPage();
        N(false);
        W([]);
      }
      if (type === "refused") E(createIssue("auth.refused"));
      if (type === "sync" || type === "caughtUp") {
        updateConnection(p.state);
        if (generation && generation !== p.state.generation) capabilities();
        if (
          generation &&
          generation !== p.state.generation &&
          p.state.handoffGeneration !== p.state.generation
        )
          E(createIssue("runtime.restart"));
        generation = p.state.generation;
        if (type === "sync") {
          const visible = displayedRun.current;
          if (
            visible?.chat &&
            !p.runs.some((r: VisibleRun) =>
              r.threadId === visible.threadId && r.turnId === visible.turnId
            )
          )
            keepPartial(visible);
          R((old) =>
            Object.fromEntries(
              p.runs.map((r: any) => [
                r.threadId,
                updateRun(old[r.threadId], r, true),
              ]),
            ),
          );
        }
        W(p.requests);
        reload();
      }
      if (type === "delta")
        R((old) => {
          const run = old[p.threadId];
          if (!run || run.turnId !== p.turnId) return old;
          return { ...old, [p.threadId]: updateDelta(run, p) };
        });
      if (type === "run") {
        const visible = displayedRun.current;
        if (
          visible?.chat &&
          visible.turnId &&
          visible.threadId === p.threadId &&
          visible.turnId !== p.turnId
        )
          setQueuedChat(visible);
        R((old) => ({ ...old, [p.threadId]: updateRun(old[p.threadId], p) }));
      }
      if (type === "request") {
        W((old) => [...old, p]);
        notifyTask();
      }
      if (type === "resolved") W((old) => old.filter((q) => q.key !== p));
      if (type === "done") {
        completeVisible(p);
        setFinished((old) =>
          [...old.filter((t) => t.threadId !== p.threadId), p].slice(-50),
        );
        notifyTask(p.status);
      }
      if (type === "done" || type === "unconfirmed") {
        R((old) => {
          if (
            p.turnId &&
            old[p.threadId]?.turnId &&
            old[p.threadId].turnId !== p.turnId
          )
            return old;
          const next = { ...old };
          delete next[p.threadId];
          return next;
        });
        reload();
      }
      if (type === "goal") refreshGoal((n) => n + 1);
      if (type === "refresh") reload();
      if (type === "threadDeleted") noticeDeleted(p.threadId);
    });
    return () => {
      stop();
      clearInterval(timer);
      window.removeEventListener("focus", focus);
    };
  }, []);
  useEffect(() => {
    if (!id || !connected) return;
    const controller = new AbortController();
    const { signal } = controller;
    readingHistory.current = true;
    post("history", { threadId: id }, signal, markFailed)
      .then((p) => {
        if (signal.aborted) return;
        const next = refreshHistory(latest.current, validate(p, id));
        preview(undefined);
        if (!run) recentHistory.remember(p.thread, p.turns, !!p.nextCursor);
        if (!follow.current) anchor.current = captureAnchor(scroll.current);
        latest.current = next;
        H(next);
        function retainUntilSaved(previous?: VisibleRun) {
          return previous && next.turns.some((turn) =>
            turn.id === previous.turnId && turn.status !== "inProgress"
          ) ? undefined : previous;
        }
        setEndingTurn(retainUntilSaved);
        setQueuedChat(retainUntilSaved);
        markFailed(false);
      })
      .catch((e) => {
        if (!signal.aborted) markFailed(e);
      })
      .finally(() => {
        if (!signal.aborted) readingHistory.current = false;
      });
    return () => {
      readingHistory.current = false;
      controller.abort();
    };
  }, [id, refresh, connected, historyRecovery, historyTick, markFailed]);
  const locked = !run && occupied.includes(id);
  const inProgress = !run && history.turns?.at(-1)?.status === "inProgress";
  useEffect(() => {
    if (!inProgress || !connected || historyFailed) return;
    const t = setInterval(() => {
      if (!document.hidden && !readingHistory.current)
        tickHistory((n) => n + 1);
    }, 5000);
    return () => clearInterval(t);
  }, [inProgress, connected, historyFailed]);
  const external = locked || inProgress;
  useEffect(() => {
    if (!follow.current && run) count((n) => n + 1);
  }, [run?.items?.length]);
  async function earlier() {
    const cursor = history.nextCursor;
    if (!connected || !cursor || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    reportPage();
    setPaging(true);
    try {
      const page = await post(
        "history",
        { threadId: id, cursor },
        controller.signal,
        reportPage,
      );
      const current = latest.current;
      if (
        pending.current !== controller ||
        current.thread?.id !== id ||
        current.nextCursor !== cursor
      )
        return;
      const next = prepend(current, page, cursor);
      anchor.current = captureAnchor(scroll.current);
      follow.current = false;
      latest.current = next;
      H(next);
    } catch (e) {
      if (!controller.signal.aborted) reportPage(e);
    } finally {
      if (pending.current === controller) {
        pending.current = undefined;
        setPaging(false);
      }
    }
  }
  useLayoutEffect(() => {
    // Repin when an inline notice replaces a chip, even if a same-frame
    // resize is coalesced. Never ignore a reader's pending scroll event.
    if (follow.current && scroll.current)
      scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [run, history, lastOutgoing, serviceIssue, error, attachmentIssue]);
  const { issue: statusIssue } = useResource(
    modal === "设置" ? "status" : undefined,
    async (signal, observe) => {
      const value = await post("status", {}, signal, observe);
      signal.throwIfAborted();
      // A delayed diagnostics read cannot roll back a newer SSE generation.
      connection((previous) =>
        (previous.generation ?? 0) > (value.generation ?? 0) ? previous : value,
      );
      return value;
    },
    0,
    { pollMs: 5000 },
  );
  useLayoutEffect(() => {
    const panel = dialog.current;
    if (!panel) return;
    if (!modal) return panel.close();
    const title = panel.querySelector<HTMLElement>("[data-dialog-title]");
    // Give showModal a neutral target before it chooses the first button.
    if (title) title.autofocus = true;
    panel.showModal();
    const field = Array.from(panel.querySelectorAll<HTMLElement>(
      'input:is(:not([type]),[type="text"],[type="search"],[type="url"],[type="password"]),textarea',
    )).find(el => !el.matches(":disabled,[readonly]") && el.getClientRects().length);
    (field ?? title)?.focus({ preventScroll: true });
  }, [modal]);
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    localStorage.theme = theme;
    const system = matchMedia("(prefers-color-scheme: dark)");
    const syncChrome = () => {
      const background = getComputedStyle(root).backgroundColor;
      document
        .querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')
        .forEach((meta) => {
          meta.content = background;
        });
    };
    syncChrome();
    system.addEventListener("change", syncChrome);
    return () => system.removeEventListener("change", syncChrome);
  }, [theme]);
  const registration = projects.find((p) => p.cwd === cwd);
  const registered = !!registration?.available;
  const pendingItems = new Set(
    requests
      .filter(
        ({ params: p, kind }) =>
          kind !== "input" && p.threadId === id && p.turnId === run?.turnId,
      )
      .map(({ params: p }) => p.itemId),
  );
  const fileCwd = linkedProject || cwd;
  const workspace = useFileTabs(fileCwd);
  const selectFileAt = workspace.selectAt;
  const openResource = useCallback(
    (link: ResourceLink, trigger: HTMLElement) => {
      if (link.kind === "external") return;
      resourceTrigger.current = trigger;
      const target =
        link.kind !== "error"
          ? resolveResource(
              link,
              cwd,
              projects.filter((p) => p.available).map((p) => p.cwd),
              profile.homeDirectory,
            )
          : undefined;
      const file = link.kind === "file" && !target
        ? externalFile(link, profile.homeDirectory)
        : undefined;
      if (file && link.kind === "file") {
        refreshPreview((n) => n + 1);
        setResourceDetail({ file, lines: link.lines });
        setTab("链接");
      } else if (link.kind === "error" || !target) {
        setResourceDetail({
          issue:
            link.kind === "error"
              ? link.issue
              : createIssue("filesystem.linkOutside"),
        });
        setTab("链接");
      } else if (link.kind === "diff") {
        setResourceDetail({ ...target, group: link.group });
        setTab("链接");
      } else {
        setResourceDetail(undefined);
        setLinkedProject(target.cwd === cwd ? "" : target.cwd);
        selectFileAt(target.cwd, target.path, true, link.lines);
        setTab("文件");
      }
      if (narrow) S(false);
      setFocus(false);
      setRightMode(overlay ? "drawer" : "dock");
    },
    [cwd, projects, profile.homeDirectory, selectFileAt, narrow, overlay],
  );
  const instructions = useInstructions();
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (menu || e.isComposing) return;
      if (!modal && e.ctrlKey && e.code === "Backquote" && registered) {
        e.preventDefault();
        showShell((v) => !v);
        return;
      }
      if ((e.target as Element)?.closest?.(".shell-panel")) return;
      if (!modal && (e.ctrlKey || e.metaKey)) {
        if (!e.altKey) invokeShortcut(e);
      }
      if (e.key === "Escape" && !modal) {
        if (document.querySelector(":popover-open")) return;
        if (focus) setFocus(false);
        else if (right) T(false);
        else if (narrow) S(false);
      }
    }
    function unload(e: BeforeUnloadEvent) {
      if (
        instructions.dirty ||
        workspace.dirty ||
        Object.keys(submissions).length > 0 ||
        Object.values(drafts).some(Boolean) ||
        Object.values(extraMap).some((v) => v.files?.length || v.skill)
      ) {
        e.preventDefault();
        e.returnValue = true;
      }
    }
    addEventListener("keydown", keys);
    addEventListener("beforeunload", unload);
    return () => {
      removeEventListener("keydown", keys);
      removeEventListener("beforeunload", unload);
    };
  }, [
    modal,
    registered,
    instructions.dirty,
    workspace.dirty,
    right,
    cwd,
    drafts,
    submissions,
    extraMap,
    narrow,
    id,
    history,
    focus,
    menu,
    overlay,
  ]);
  async function project(path: string, op = "add") {
    try {
      if (op === "add") {
        setPath(path);
        M("添加项目");
        return;
      }
      P(await post("project", { cwd: path, op }));
    } catch (e) {
      fail(e as Error);
    }
  }
  const writing = useRef(false);
  function insertOriginal(sent: SentDraft) {
    const { files, skill } = sent.extras;
    if (skill && extras.skill && skill.id !== extras.skill.id) {
      E("原消息使用了不同的技能，请先移除当前技能");
      return;
    }
    // A receipt check may have kept some of the original File objects in
    // the composer. Validate the combined selection before changing either draft.
    const combined = new Set([...(files ?? []), ...(extras.files ?? [])]);
    attach(
      { skill: extras.skill ?? skill },
      [...combined],
      (merged) => {
        update(merged);
        edit((sent.source ?? sent.value) + (text ? "\n" + text : ""));
        setUnsent((old) => ({ ...old, [key]: undefined }));
        editor.current?.focus();
      },
      reportAttachment,
    );
  }
  function restoreDraft(sent: SentDraft, uncertain = false) {
    if (sent.preserveDraft) return;
    const source = sent.source ?? sent.value;
    // Don't overwrite typing that happened during file encoding or the POST.
    if (latestDrafts.current[key]) {
      setUnsent((old) => ({ ...old, [key]: sent }));
      // A rejected upload belongs to the failed message, not the next one.
      // For an unknown receipt the composer stays blocked with its original
      // chips until the user checks the receipt or removes them manually.
      if (!uncertain) return;
    } else {
      B((old) => (old[key] ? old : { ...old, [key]: source }));
    }
    update(sent.extras);
  }
  // A first turn may allocate an ID without confirming the write. Never
  // move its draft into another editor until the outcome is known.
  function settle(
    out: {
      threadId?: string;
      retry?: string;
      rejected?: boolean;
      failure?: string;
      issue?: AppIssue;
    },
    sent: SentDraft,
    at: number,
    clientId?: string,
  ) {
    if (clientId) {
      if (out.retry || out.failure || out.issue) {
        outgoing.settle(clientId);
        restoreDraft(sent, !out.rejected && !out.retry);
      } else {
        outgoing.settle(clientId, out.threadId || key);
      }
    }
    if (out.retry && out.threadId) {
      remember({
        kind: "unsent",
        threadId: out.threadId,
        retry: out.retry,
        issue: actionError(out).issue,
      });
    } else if (out.failure || out.issue) {
      remember(
        out.rejected
          ? undefined
          : {
              kind: "unknown",
              threadId: out.threadId,
              issue: actionError(out).issue,
            },
      );
    } else {
      remember();
      const target = out.threadId;
      if (released("history")) inputs.record(target || key, sent.value);
      if (!id && target) {
        moveModel(target);
        setModes((old) => {
          if (!old[key]) return old;
          const next = { ...old, [target]: old[key] };
          delete next[key];
          return next;
        });
      }
      if (!sent.preserveDraft && clientId && !id && target && at === view.current) {
        // The editor was cleared at dispatch. Anything here is the next draft,
        // even when the user typed exactly the same message again.
        B((old) => {
          if (!old[key] || old[target]) return old;
          return { ...old, [target]: old[key], [key]: "" };
        });
      }
      if (!sent.preserveDraft && !clientId) {
        setUnsent((old) =>
          old[key] === sent ? { ...old, [key]: undefined } : old,
        );
        B((old) =>
          recovery !== sent && old[key] === (sent.source ?? sent.value)
            ? { ...old, [key]: "" }
            : old,
        );
        // An explicit receipt check may come after more files were added.
        setMap((old) => {
          const current = old[key];
          if (!current) return old;
          return {
            ...old,
            [key]: {
              files: current.files?.filter(
                (file) => !sent.extras.files?.includes(file),
              ),
              skill:
                current.skill === sent.extras.skill ? undefined : current.skill,
            },
          };
        });
      }
      return true;
    }
    if (at === view.current && out.rejected && !out.retry)
      reportAction(actionError(out));
    reload();
    return false;
  }
  async function reconcile() {
    if (!unknown?.receipt || writing.current) return;
    const at = view.current;
    writing.current = true;
    U(true);
    E("");
    try {
      const out = await lookupReceipt(unknown.receipt.key);
      if (settle(out, unknown.receipt.sent, at)) {
        reload();
        if (at === view.current)
          E(new Confirmation("已确认原请求成功，未重复发送"));
      }
    } catch (e) {
      if (at === view.current) fail(e as Error);
    } finally {
      writing.current = false;
      U(false);
    }
  }
  async function action(
    op: string,
    value?: string,
    queuedSubmissionId?: string,
    reviewTarget?: ReviewSelection,
    inline?: {
      source?: string;
      options?: TurnOptions;
      preserveDraft?: boolean;
      lastTurnId?: string;
    },
  ) {
    const sending = op === "send" || op === "steer" || op === "enqueue";
    if (busy || writing.current || (sending && unknown)) return;
    const sent: SentDraft = {
      value: value ?? "",
      extras: inline?.preserveDraft ? {} : extras,
      source: inline?.source,
      preserveDraft: inline?.preserveDraft,
    };
    writing.current = true;
    const at = view.current;
    U(true);
    E("");
    const clientId = sending
      ? outgoing.begin(op, sent, op === "steer" ? !!liveChat : expression.mode === "chat")
      : undefined;
    if (clientId) {
      if (!sent.preserveDraft) {
        edit("");
        update({});
      }
      if (op !== "enqueue") {
        follow.current = true;
        reading.current = undefined;
        anchor.current = undefined;
        setSeek(undefined);
        showJump(false);
        count(0);
      }
    }
    try {
      const files = sending ? await encodeFiles(sent.extras.files) : undefined;
      if (at !== view.current) {
        if (clientId) {
          outgoing.settle(clientId);
          restoreDraft(sent);
        }
        return;
      }
      const out = await writeAction({
        files,
        skill: sending ? sent.extras.skill?.id : undefined,
        threadId: op === "review" ? undefined : id || retry?.threadId,
        retry: op === "review" ? undefined : retry?.retry,
        turnId: run?.turnId,
        lastTurnId: inline?.lastTurnId,
        queuedSubmissionId,
        expressionMode:
          op === "send" || op === "enqueue" ? expression.mode : undefined,
        cwd,
        op,
        reviewTarget,
        ...(op === "send"
          ? (inline?.options ?? options)
          : op === "continueQueue"
            ? {
                readOnly: options.readOnly,
                permission: options.permission,
                serviceTier: options.serviceTier,
              }
              : op === "compact"
                ? {
                    readOnly: isReadOnlySelection(options),
                  }
                : {}),
          text: value,
          model:
            op === "continueQueue" || op === "review"
              ? undefined
              : model || undefined,
          effort:
            op === "continueQueue" || op === "review"
              ? undefined
              : effort || undefined,
        },
        clientId,
        () => checkSubmission(key),
      );
      if (op === "handoff") {
        reportHandoff(
          out.released
            ? "Web 已释放写入，可在终端恢复对话"
            : "此 Web 实例未加载该对话，请在终端检查",
        );
        return;
      }
      if (sending && !settle(out, sent, at, clientId)) return;
      if (out.issue || out.failure) throw actionError(out);
      if (at === view.current && out.threadId && out.threadId !== id)
        select(cwd, out.threadId);
      if (at === view.current && op.includes("archive")) select(cwd);
      if (at === view.current) M("");
      reload();
    } catch (e) {
      if (
        op === "review" &&
        e instanceof AppError &&
        e.issue.code === "git.reviewChanged"
      )
        changeReviewTarget((n) => n + 1);
      if (clientId) {
        outgoing.settle(clientId);
        restoreDraft(sent, e instanceof ReceiptUnknown);
      }
      if (sending && e instanceof ReceiptUnknown)
        remember({
          kind: "unknown",
          issue: e.issue,
          threadId: id || retry?.threadId,
          receipt: { key: e.key, sent },
        });
      else if (
        id &&
        e instanceof AppError &&
        e.issue.code === "thread.occupied"
      ) {
        setOccupied((old) => [...new Set([...old, id])]);
        if (at === view.current) M("");
      } else if (at === view.current) reportAction(e);
    } finally {
      checkSubmission("");
      writing.current = false;
      U(false);
    }
  }
  const waiting = requests.map((q) => q.params.threadId);
  const running = Object.keys(runs);
  const failed = running.filter((key) => runPhase(runs[key]) === "failed");
  const retrying = running.filter((key) => runPhase(runs[key]) === "retrying");
  const ended = new Map(finished.map((t) => [t.threadId, outcome(t.status)]));
  // Activities may arrive before the next paginated thread listing.
  const projectActivity = new Map<string, string>();
  for (const task of finished) projectActivity.set(task.cwd, "未读");
  for (const task of Object.values(runs))
    projectActivity.set(task.cwd, runLabels[runPhase(task)]);
  for (const { params } of requests) {
    const path =
      runs[params.threadId]?.cwd ??
      params.cwd ??
      list.find((t) => t.id === params.threadId)?.cwd;
    if (path) projectActivity.set(path, "待处理");
  }
  const groups = useMemo(() => {
    const map = new Map<string, Thread[]>();
    const starred = new Set(stars);
    for (const thread of list) {
      if (starred.has(thread.id)) continue;
      let rows = map.get(thread.cwd);
      if (!rows) {
        rows = [];
        map.set(thread.cwd, rows);
      }
      rows.push(thread);
    }
    return map;
  }, [list, stars]);
  const paths = useMemo(
    () =>
      [
        ...new Set([
          ...projects.filter((p) => p.pinned).map((p) => p.cwd),
          ...list.map((t) => t.cwd),
          ...projects.map((p) => p.cwd),
        ]),
      ] as string[],
    [projects, list],
  );
  const availableProjects = useMemo(
    () => new Set(projects.filter((p) => p.available).map((p) => p.cwd)),
    [projects],
  );

  const [pathQuery, filterPaths] = useState("");
  const [pathPage, goToPage] = useState(0);
  const pageSize = 50;
  const query = paths.length > pageSize ? pathQuery.trim().toLowerCase() : "";
  const matched = useMemo(
    () =>
      query
        ? paths.filter((path) => path.toLowerCase().includes(query))
        : paths,
    [paths, query],
  );
  const lastPage = Math.max(0, Math.ceil(matched.length / pageSize) - 1);
  const currentPage = Math.min(lastPage, pathPage);
  const pinned = useMemo(
    () => new Set(projects.filter((p) => p.pinned).map((p) => p.cwd)),
    [projects],
  );
  const expanded = useMemo(() => new Set(expandedPaths), [expandedPaths]);
  useEffect(() => {
    goToPage(0);
    filterPaths("");
  }, [archive]);

  const goalState = useGoal(
    id,
    !!status.goals && connected && registered,
    refresh + goalRev,
  );
  const canWriteGoal =
    registered &&
    connected &&
    !external &&
    !current?.archived &&
    !run?.reviewing &&
    !run?.compacting;
  const canActivateGoal =
    canWriteGoal &&
    !run &&
    !retry &&
    !unknown &&
    !queued.length &&
    options.mode === "default" &&
    !account.loginRequired;
  function openGoal(argument = "") {
    setGoalArgument(argument);
    E("");
    M("目标");
  }
  async function applyGoal(goal: GoalAction) {
    const activates = goal.kind === "start" || goal.kind === "resume";
    if (
      writing.current ||
      busy ||
      !(activates ? canActivateGoal : canWriteGoal)
    )
      return;
    writing.current = true;
    const at = view.current;
    U(true);
    E("");
    try {
      const out = await writeAction({
        op: "goal",
        cwd,
        threadId: id || undefined,
        goal,
        ...(activates
          ? {
              permission: options.permission,
              readOnly: options.readOnly,
              model: model || undefined,
              effort: effort || undefined,
              serviceTier: options.serviceTier,
            }
          : {}),
      });
      if (out.issue || out.failure) throw actionError(out);
      if (at !== view.current) return;
      if (out.threadId && out.threadId !== id) {
        const target: string = out.threadId;
        moveModel(target);
        setModes((old) => {
          if (!old[key]) return old;
          const next = { ...old, [target]: old[key] };
          delete next[key];
          return next;
        });
        select(cwd, target);
      }
      refreshGoal((n) => n + 1);
      M("");
      reload();
    } catch (e) {
      if (at === view.current) fail(e as Error);
    } finally {
      writing.current = false;
      U(false);
    }
  }
  const [queueIssue, reportQueue, queueRecovery] = useIssue(id);
  useEffect(() => {
    if (!status.nativeQueue || !connected || !id || !registered) return;
    const controller = new AbortController();
    const { signal } = controller;
    post("queue", { threadId: id }, signal, reportQueue)
      .then(({ entries }) => {
        if (!signal.aborted) setQueue({ threadId: id, entries });
      })
      .catch((e) => {
        if (!signal.aborted) reportQueue(e);
      });
    return () => controller.abort();
  }, [id, refresh, connected, registered, status.nativeQueue, queueRecovery]);
  const projectNames = useMemo(() => {
    const byName = new Map<string, number>();
    for (const path of paths) {
      const name = base(path) || path;
      byName.set(name, (byName.get(name) ?? 0) + 1);
    }
    return new Map(
      paths.map((path) => {
        const name = base(path) || path;
        const parent = path.split("/").at(-2) || "/";
        return [path, byName.get(name)! > 1 ? name + " · " + parent : name];
      }),
    );
  }, [paths]);
  const defaults = useModelDefaults(
    registered ? cwd : "",
    status.generation,
    modal === "设置" || modal === "默认模型与权限",
  );
  function showMenu(
    trigger: HTMLElement,
    threadId: string,
    path: string,
    name: string,
    x?: number,
    y?: number,
  ) {
    const bounds = trigger.getBoundingClientRect();
    setMenu({
      trigger,
      id: threadId,
      cwd: path,
      name,
      x: x || bounds.left,
      y: y || bounds.bottom + 4,
    });
  }
  const canCompact = !!(
    id &&
    registered &&
    status.compact &&
    !queued.length &&
    connected &&
    !run &&
    !external &&
    !busy &&
    !current?.archived &&
    history.turns?.length &&
    !account.loginRequired &&
    !unknown
  );
  function openWindow(threadId?: string) {
    const child = window.open(
      "about:blank",
      "_blank",
      "popup,width=1024,height=820",
    );
    if (!child) {
      E("浏览器阻止了新窗口，请允许此站点弹出窗口");
      return;
    }
    try {
      // A same-origin child receives a copy of the recovery factor, never a page credential.
      child.opener = null;
      if (threadId) child.sessionStorage.setItem("openThread", threadId);
      else child.sessionStorage.removeItem("openThread");
      child.location.replace(location.origin + "/");
    } catch {
      child.close();
      E("独立窗口初始化失败，请检查浏览器站点存储设置");
    }
  }
  useEffect(() => {
    const threadId = sessionStorage.getItem("openThread");
    if (!threadId) return;
    sessionStorage.removeItem("openThread");
    if (!released("window")) return;
    const at = view.current;
    const c = new AbortController();
    post("locate", { threadId }, c.signal)
      .then(({ cwd }) => {
        if (at === view.current && !c.signal.aborted) {
          select(cwd, threadId);
          S(false);
        }
      })
      .catch((e) => {
        if (!c.signal.aborted && at === view.current) fail(e);
      });
    return () => c.abort();
  }, []);
  const canModifyThread =
    !!id &&
    !!current &&
    registered &&
    connected &&
    !run &&
    !external &&
    !busy &&
    !unknown;
  const canExportThread =
    !!id && connected && !!history.turns && !run && !inProgress;
  const canRecap =
    !!id &&
    registered &&
    connected &&
    !run &&
    !external &&
    !busy &&
    !account.loginRequired;
  const sessionCommands = {
    rename: () => M("重命名"),
    fork: () => action("fork"),
    archive: () => action("archive"),
    unarchive: () => action("unarchive"),
    delete: () => M("永久删除对话"),
    export: () => M("导出 Markdown"),
  };
  const [stopBackground, promptStopBackground] = useState(false);
  const backgroundAvailable =
    !!status.backgroundTerminals &&
    !!id &&
    registered &&
    connected &&
    !current?.archived;
  function openBackground(stop: boolean) {
    promptStopBackground(stop);
    M("后台终端");
  }
  const [initialChild, chooseChild] = useState<string>();
  const subagentsAvailable =
    !!status.subagents && !!id && connected && registered && !current?.archived;
  function openSubagents(childId?: string) {
    chooseChild(childId);
    M("子代理");
  }
  const planTurn = history.turns?.at(-1);
  const mayStartGuide = registered && connected && !account.loginRequired;
  const mayPreviewGuide =
    !!id &&
    registered &&
    connected &&
    !run &&
    !external &&
    !busy &&
    !current?.archived &&
    planTurn?.status === "completed" &&
    Array.isArray(planTurn.items) &&
    guideTurn(planTurn.items);
  const [guidePending, setGuidePending] = useState<
    Record<string, { key: string } | { unconfirmed: true; threadId?: string }>
  >({});
  const pendingGuide = guidePending[cwd];
  async function startGuide(reconcile = false) {
    if (
      !mayStartGuide ||
      busy ||
      writing.current ||
      (reconcile ? !pendingGuide || !("key" in pendingGuide) : !!pendingGuide)
    )
      return;
    const at = view.current;
    writing.current = true;
    U(true);
    E("");
    const remember = (result?: typeof pendingGuide) =>
      setGuidePending((old) => {
        const next = { ...old };
        if (result) next[cwd] = result;
        else delete next[cwd];
        return next;
      });
    try {
      const out =
        reconcile && pendingGuide && "key" in pendingGuide
          ? await lookupReceipt(pendingGuide.key)
          : await writeAction({
              op: "init",
              cwd,
              model: model || undefined,
              effort: effort || undefined,
            });
      if (out.unconfirmed)
        remember({ unconfirmed: true, threadId: out.threadId });
      else remember();
      if (out.issue || out.failure || !out.threadId) throw actionError(out);
      if (view.current === at) select(cwd, out.threadId);
      reload();
    } catch (e) {
      if (e instanceof ReceiptUnknown) remember({ key: e.key });
      if (view.current === at) fail(e as Error);
    } finally {
      writing.current = false;
      U(false);
    }
  }
  // Match the latest completed turn and its last plan, as lookupPlan does.
  const lastPlan = planTurn?.status === "completed"
    ? planTurn.items.findLast((item: Turn["items"][number]) => item.type === "plan")
    : undefined;
  const openPlanPreview = useCallback(() => {
    E("");
    M("实施已批准的计划");
  }, []);
  const canApprovePlan =
    !!id &&
    !!status.planApproval &&
    registered &&
    connected &&
    !run &&
    !external &&
    !busy &&
    !unknown &&
    !account.loginRequired &&
    !current?.archived &&
    !!lastPlan;
  type PlanSettings = { options: TurnOptions; model: string; effort: string };
  function applyPlanSettings(target: string, settings: PlanSettings) {
    setModes((old) => ({ ...old, [target]: settings.options }));
    setModelOverrides((old) => ({
      ...old,
      [target]: { model: settings.model, effort: settings.effort },
    }));
  }
  const [planReceipt, rememberPlanReceipt] = useState<{
    key: string;
    source: string;
    cwd: string;
    settings: PlanSettings;
  }>();
  const [uncertainPlan, markUncertainPlan] = useState<{
    source: string;
    cwd: string;
    threadId?: string;
  }>();
  async function implementPlan(expected: string, title: string) {
    if (
      !canApprovePlan ||
      writing.current ||
      planReceipt ||
      uncertainPlan?.source === id
    )
      return;
    const at = view.current;
    const settings: PlanSettings = {
      options: { ...options, mode: "default" },
      model,
      effort,
    };
    writing.current = true;
    U(true);
    E("");
    const clientId = outgoing.begin("implementPlan", {
      value: tr("在新会话实施计划"),
      extras: {},
    });
    try {
      const out = await writeAction({
        op: "implementPlan",
        cwd,
        readOnly: settings.options.readOnly,
        permission: settings.options.permission,
        serviceTier: settings.options.serviceTier,
        model: settings.model || undefined,
        effort: settings.effort || undefined,
        approvedPlan: { threadId: id, expected, title },
      }, clientId);
      if (out.unconfirmed)
        markUncertainPlan({ source: id, cwd, threadId: out.threadId });
      if (out.issue || out.failure || !out.threadId) throw actionError(out);
      outgoing.settle(clientId, out.threadId);
      applyPlanSettings(out.threadId, settings);
      if (at === view.current) {
        select(cwd, out.threadId);
        E(planWarning(out));
      }
      reload();
    } catch (e) {
      outgoing.settle(clientId);
      if (e instanceof ReceiptUnknown)
        rememberPlanReceipt({ key: e.key, source: id, cwd, settings });
      if (at === view.current) fail(e as Error);
    } finally {
      writing.current = false;
      U(false);
    }
  }
  async function reconcilePlan() {
    if (!planReceipt || writing.current) return;
    const at = view.current;
    writing.current = true;
    U(true);
    E("");
    try {
      const out = await lookupReceipt(planReceipt.key);
      rememberPlanReceipt(undefined);
      if (out.unconfirmed)
        markUncertainPlan({
          source: planReceipt.source,
          cwd: planReceipt.cwd,
          threadId: out.threadId,
        });
      if (out.issue || out.failure || !out.threadId) throw actionError(out);
      applyPlanSettings(out.threadId, planReceipt.settings);
      if (at === view.current) {
        select(planReceipt.cwd, out.threadId);
        E(planWarning(out));
      }
      reload();
    } catch (e) {
      if (at === view.current) fail(e as Error);
    } finally {
      writing.current = false;
      U(false);
    }
  }
  function commands(target: MenuTarget): Command[] {
    const starred = stars.includes(target.id);
    const disabled = !!run || external || busy || !current;
    const result: Command[] = [
      {
        label: starred ? tr("取消收藏") : tr("收藏对话"),
        icon: <Star />,
        run: () =>
          void post("favorite", { threadId: target.id, star: !starred }).catch(
            fail,
          ),
      },
      ...(released("window") ? [
        {
          label: tr("在独立窗口打开"),
          icon: <AppWindow />,
          run: () => openWindow(target.id),
        },
      ] : []),
      {
        label: tr("在此项目新建"),
        icon: <SquarePen />,
        run: () => select(target.cwd),
      },
    ];
    if (target.id !== id)
      result.unshift({
        label: tr("打开对话"),
        icon: <MessageSquare />,
        run: () => select(target.cwd, target.id),
      });
    else
      result.push(
        ...(released("find") ? [
          {
            label: tr("对话内查找"),
            icon: <TextSearch />,
            disabled: !history.turns,
            run: () => M("对话内查找"),
          },
          {
            label: tr("压缩上下文"),
            icon: <Shrink />,
            disabled: !canCompact,
            run: () => M("压缩上下文"),
          },
          {
            label: tr("导出 Markdown"),
            icon: <Download />,
            disabled: !canExportThread,
            run: sessionCommands.export,
          },
          ...(subagentsAvailable
            ? [
                {
                  label: tr("子代理"),
                  icon: <MessageSquare />,
                  run: () => openSubagents(),
                },
              ]
            : []),
          ...(backgroundAvailable
            ? [
                {
                  label: tr("后台终端"),
                  icon: <Terminal />,
                  run: () => openBackground(false),
                },
              ]
            : []),
          {
            label: tr("交还终端"),
            icon: <Terminal />,
            disabled:
              disabled ||
              !registered ||
              !connected ||
              !!current?.archived ||
              !!running.length ||
              !!requests.length,
            run: () => {
              reportHandoff("");
              E("");
              M("交还终端");
            },
          },
        ] : []),
        {
          label: tr("重命名"),
          icon: <Pencil />,
          disabled: !canModifyThread || !!current?.archived,
          run: sessionCommands.rename,
        },
        ...(released("fork") ? [
          {
            label: tr("从末尾创建分支"),
            icon: <GitFork />,
            disabled: !canModifyThread || !!current?.archived,
            run: sessionCommands.fork,
          },
          {
            label: current?.archived ? tr("恢复归档") : tr("归档"),
            icon: current?.archived ? <ArchiveRestore /> : <Archive />,
            disabled: !canModifyThread,
            run: current?.archived
              ? sessionCommands.unarchive
              : sessionCommands.archive,
          },
          ...(status.threadDeletion
            ? [
                {
                  label: tr("永久删除对话"),
                  icon: <Trash2 />,
                  disabled: !canModifyThread,
                  run: sessionCommands.delete,
                },
              ]
            : []),
        ] : []),
      );
    return result;
  }
  const row = (t: Thread) => (
    <button
      className={"thread " + (id === t.id ? "active" : "")}
      key={t.id}
      title={label(t)}
      aria-current={id === t.id ? "page" : undefined}
      onContextMenu={(e) => {
        e.preventDefault();
        showMenu(e.currentTarget, t.id, t.cwd, label(t), e.clientX, e.clientY);
      }}
      onKeyDown={(e) => {
        if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
          e.preventDefault();
          showMenu(e.currentTarget, t.id, t.cwd, label(t));
        }
      }}
      onClick={() => select(t.cwd, t.id)}
    >
      <span>
        {stars.includes(t.id) && (
          <Star className="favorite" aria-label={tr("已收藏")} />
        )}
        {hasDraft(t.id) && <b className="draft">{tr("草稿")}</b>}
        <PlanIcon role={t.planRole} />
        {label(t)}
      </span>
      <small>
        {waiting.includes(t.id)
          ? tr("待处理")
          : runs[t.id]
            ? tr(runLabels[runPhase(runs[t.id])])
            : ended.has(t.id)
              ? tr(ended.get(t.id)!)
              : new Date(t.updatedAt).toLocaleDateString(locale, {
                  month: "numeric",
                  day: "numeric",
                })}
      </small>
    </button>
  );
  const add = () => project("");
  function openPermissionSettings(preset?: PermissionPreset) {
    E("");
    requestPermission({ preset });
  }
  const optionsLocked = !!(run || busy || external || submission || current?.archived);
  const planDisabled = optionsLocked
    ? tr("线程正在执行或已归档")
    : options.mode === "plan"
      ? undefined
      : capabilityReason(!!status.planMode);

  function changePlan(argument = "", source?: "preset") {
    if (planDisabled || writing.current) return;
    if (argument && (!status.planMode || roundBlocked)) {
      E(roundBlocked || "本机 Plan 不可用，请切换默认模式");
      return;
    }
    const mode = planMode(options.mode, argument);
    updateTurnOptions({ mode });
    if (argument) {
      void action("send", argument, undefined, undefined, {
        options: { ...options, mode },
        source: text,
        preserveDraft: source === "preset",
      });
    }
  }
  const canCapturePermission =
    !!status.permissionProfiles && registered && connected && !optionsLocked;
  async function capturePermissionInput() {
    const value = await post("permission-preset", {
      cwd,
      choice:
        options.permission ??
        (options.readOnly ? { kind: "readOnly" } : undefined),
    });
    return value.input as string;
  }
  const [modelRequest, openModel] = useState<{ query: string }>();
  const updateModel = (name: string, level: string) => {
    if (modelOverrides[key]) {
      setModelOverrides((old) => ({
        ...old,
        [key]: { model: name, effort: level },
      }));
      return;
    }
    G(name);
    J(level);
  };
  const [commandQuery, setCommandQuery] = useState("");
  const openSearch =
    (target: string) =>
    (argument = "") => {
      setCommandQuery(argument);
      M(target);
    };
  useEffect(() => {
    if (!modal) setCommandQuery("");
  }, [modal]);
  const bindings = useBindings();
  const searchKey = bindings.keys.resume;
  const speedModel = effectiveModel(models, model, defaults);
  const inheritedTier =
    defaults?.serviceTier ??
    (speedModel?.defaultServiceTier === "priority" ? "priority" : "default");
  const currentTier =
    (options.serviceTier === "inherit" ? undefined : options.serviceTier) ?? inheritedTier;
  const fastDescription = speedModel?.fastTier?.description?.trim();
  const tierHints = {
    inherit: tr("使用 CLI 默认设置") + " · " + tr(inheritedTier === "priority" ? "快速" : "标准"),
    default: tr("标准速度，常规用量"),
    priority: fastDescription === "2x speed, increased usage"
      ? tr("2 倍速度，用量增加")
      : fastDescription === "1.5x speed, increased usage"
        ? tr("1.5 倍速度，用量增加")
        : fastDescription === "1.5x speed"
          ? tr("1.5 倍速度")
          : fastDescription || tr("快速模式会增加用量"),
  };
  const pickerAvailable = released("config") && connected && !!status.sessionPicker;
  const summaryAvailable = released("config") && connected && !!status.reasoningSummary;
  const titleAvailable = released("title") && connected && !!status.windowTitle;
  const lineAvailable = released("statusline") && connected && !!status.statusLine;
  const themeAvailable = released("theme") && connected && !!status.syntaxTheme;
  const syntaxTheme = useSyntaxTheme(themeAvailable, status.generation);
  const titleUsage = run?.usage ?? history.usage;
  const titleContextUsed =
    Number.isFinite(titleUsage?.last?.totalTokens) &&
    titleUsage.last.totalTokens >= 0 &&
    titleUsage.modelContextWindow > 0
      ? Math.min(100, Math.round(100 * titleUsage.last.totalTokens / titleUsage.modelContextWindow))
      : undefined;
  const titleCount = (count: unknown) =>
    typeof count === "number" && Number.isFinite(count) && count >= 0
      ? count.toLocaleString(locale)
      : undefined;
  const titleWaiting = !!id && requests.some(({ params }) => params.threadId === id);
  const titleWorking = !failedRun && !!(run || external);
  const titleModel = run?.actualModel || run?.model || speedModel?.label || speedModel?.model || model || defaults?.model;
  const titleEffort = run?.effort || effort || defaults?.effort || speedModel?.defaultEffort;
  const footer = useSurfacePreference(
    "status-line",
    lineAvailable,
    registered ? cwd : undefined,
    status.generation,
  );
  const [branchRevision, refreshBranch] = useState(0);
  const windowTitle = useWindowTitle(
    titleAvailable,
    registered ? cwd : undefined,
    status.generation,
    refresh + branchRevision,
    requests.length + finished.length,
    {
      "app-name": "Codex",
      "project-name": registered ? projectNames.get(cwd) || base(cwd) : undefined,
      "current-dir": registered ? displayPath(cwd, profile.homeDirectory) : undefined,
      activity: titleWaiting ? "!" : titleWorking ? "●" : undefined,
      "run-state": tr(
        titleWaiting
          ? "待处理"
          : run
            ? runLabels[runPhase(run)]
            : titleWorking
              ? "执行中"
              : "就绪",
      ),
      "thread-name": current?.name || undefined,
      "thread-title": id ? current?.name || current?.preview || id : undefined,
      "thread-id": id,
      "codex-version": status.version,
      "context-used": titleContextUsed === undefined ? undefined : titleContextUsed + "%",
      "context-remaining": titleContextUsed === undefined ? undefined : 100 - titleContextUsed + "%",
      "used-tokens": titleUsage?.total?.totalTokens ? titleCount(titleUsage.total.totalTokens) : undefined,
      "total-input-tokens": titleCount(titleUsage?.total?.inputTokens),
      "total-output-tokens": titleCount(titleUsage?.total?.outputTokens),
      model: titleModel,
      reasoning: titleEffort,
      "model-with-reasoning": [titleModel, titleEffort].filter(Boolean).join(" · "),
      "fast-mode": tr((run?.serviceTier ?? currentTier) === "priority" ? "快速" : "标准"),
      "task-progress": run?.plan?.length
        ? run.plan.filter((step: { status: string }) => step.status === "completed").length + "/" + run.plan.length
        : undefined,
    },
    footer.requested,
  );
  const statusLine = {
    ...footer,
    live: {
      ...windowTitle.live,
      hostname: footer.state?.hostname,
      provider: defaults?.provider,
      permissions: run?.profile || (run?.sandbox ? tr(sandboxLabel(run.sandbox)) : undefined),
      "approval-mode": run?.policy,
      "context-window-size": titleCount(titleUsage?.modelContextWindow),
    },
  };
  const titlePresetInput = titleAvailable
    ? formatTitlePreset(windowTitle.effective)
    : undefined;
  const statusLineColorsKnown =
    typeof (statusLine.temporary?.colors ?? statusLine.state?.colors) === "boolean";
  const statusLinePresetInput = lineAvailable && statusLineColorsKnown
    ? formatStatusLinePreset(statusLine.effective, statusLine.colors)
    : undefined;
  const canChangeSpeed =
    !!status.serviceTiers &&
    registered &&
    connected &&
    !run &&
    !external &&
    !busy &&
    !unknown &&
    !retry &&
    !current?.archived;
  const supportsFast =
    !!speedModel?.fastTier && defaults?.fastEnabled !== false;
  const fastActive = (run?.serviceTier ?? currentTier) === "priority";
  const fastAvailable =
    canChangeSpeed && (supportsFast || currentTier === "priority");
  const [tierDraft, setTierDraft] = useState<ServiceTier | "inherit">(
    "inherit",
  );
  function openSpeed() {
    setTierDraft(options.serviceTier ?? "inherit");
    M("服务档位");
  }
  const roundBlocked =
    (expression.saving && tr("正在保存表达设置")) ||
    (!run &&
      expression.mode === "chat" &&
      !status.chatContext &&
      tr("当前 CLI 不支持聊天表达上下文")) ||
    (unknown && tr("请先核对上次发送回执")) ||
    (!run && queued.length > 0 && tr("请先继续或移除排队消息")) ||
    (failedRun && tr("本轮执行失败，正在等待本机结束轮次")) ||
    (run && !run.turnId && tr("正在启动下一轮")) ||
    (run?.reviewing && tr("请等待审查完成")) ||
    (run?.compacting && tr("请等待压缩完成")) ||
    (run?.initializing && tr("生成项目指令时不能追加指导")) ||
    (external && tr("当前只读，请核对线程状态")) ||
    (account.loginRequired && tr("请先登录 Codex")) ||
    (!connected && tr("等待本机连接，请检查连接状态")) ||
    (!registered && (cwd ? tr("请先确认项目目录") : tr("请先选择项目"))) ||
    (busy && tr("正在提交，请稍候"));
  function applyModelCommand(command: ModelCommand) {
    if (
      !connected ||
      !registered ||
      run ||
      external ||
      busy ||
      writing.current ||
      retry ||
      unknown ||
      current?.archived
    )
      return "当前对话暂不能切换模型";
    const selected = models.find((entry) => entry.model === command.model);
    if (!selected) return "当前 CLI 未提供所选模型，请重新选择";
    if (command.effort && !selected.efforts.includes(command.effort))
      return "所选模型不支持该推理强度";
    const tier = command.tier;
    if (
      tier &&
      (!status.serviceTiers ||
        (tier === "priority" &&
          (!selected.fastTier || defaults?.fastEnabled === false)))
    )
      return "所选模型不支持请求的服务档位";
    setModelOverrides((old) => ({
      ...old,
      [key]: {
        model: selected.model,
        effort:
          command.effort ??
          (currentEffort && selected.efforts.includes(currentEffort)
            ? currentEffort
            : (selected.defaultEffort ?? "")),
      },
    }));
    if (tier) updateTurnOptions({ serviceTier: tier });
  }
  const currentEffort =
    effort ||
    (!model || model === defaults?.model ? defaults?.effort : undefined) ||
    speedModel?.defaultEffort;
  const explicitTier =
    options.serviceTier === "priority" || options.serviceTier === "default";
  const currentModelPreset =
    speedModel &&
    connected &&
    registered &&
    (explicitTier || !!defaults) &&
    (explicitTier || !defaults?.inheritsOtherTier) &&
    (!currentEffort || speedModel.efforts.includes(currentEffort)) &&
    (currentTier !== "priority" || supportsFast)
      ? formatModelCommand({
          model: speedModel.model,
          effort: currentEffort,
          tier: status.serviceTiers ? currentTier : undefined,
        })
      : undefined;
  function openAccountLogout(back = "") {
    if (!connected || !account.type) {
      E("当前没有可退出的 Codex 登录");
      return;
    }
    logoutBack.current = back;
    E("");
    M("退出 Codex 账号");
  }
  function dismissModal() {
    M(
      modal === "退出 Codex 账号" ? logoutBack.current :
      modal === "任务工作树" ? "任务中心" : "",
    );
  }
  const sideAvailable =
    !!id &&
    !!status.temporarySide &&
    connected &&
    registered &&
    !current?.archived &&
    !run?.reviewing &&
    !account.loginRequired;
  function capabilityIssue(key: NativeCapability) {
    const issue = status.capabilityIssues?.[key];
    if (!issue) return;
    return tr(capabilityReasons[issue.kind]) + " · " + issue.detail;
  }
  function capabilityReason(supported: boolean, key?: NativeCapability) {
    if (!connected) return tr("等待 CLI 连接");
    if (!supported) return (key && capabilityIssue(key)) || tr("当前 CLI 缺少所需协议");
  }
  function commandReason(supported: boolean, side = false) {
    if (!connected) return tr("等待 CLI 连接");
    if (!supported) return tr("当前 CLI 缺少所需协议");
    if (!registered) return tr("请先添加项目");
    if (!id || current?.archived) return tr("请打开未归档的对话");
    if (side && account.loginRequired) return tr("请先登录");
    if (side && run?.reviewing) return tr("审查期间不可旁问");
  }
  function updateSideDraft(
    draftId: string,
    change: (old: SideDraft) => SideDraft,
  ) {
    setSideDrafts((all) => {
      const old = all[draftId] ?? emptySideDraft;
      const next = change(old);
      if (next === old) return all;
      const others = { ...all };
      delete others[draftId];
      if (!next.text && !next.files?.length) return others;
      return Object.fromEntries(
        [[draftId, next], ...Object.entries(others)].slice(0, 20),
      );
    });
  }
  function openSide(argument = "", source?: "preset") {
    if (!sideAvailable) return;
    if (argument) {
      if (sideDrafts[id]?.text || sideDrafts[id]?.files?.length) {
        E("请先处理现有旁问草稿");
        M("旁问");
        return;
      }
      updateSideDraft(id, () => ({
        text: argument,
        auto: true,
        files: source === "preset" ? undefined : extras.files,
      }));
      if (source !== "preset") {
        edit("");
        if (extras.files?.length) update({ ...extras, files: undefined });
      }
    }
    E("");
    M("旁问");
  }
  const catalog: AppCommand[] = [
    {
      name: "model",
      label: tr("模型与推理强度"),
      argument: tr("名称或 ID"),
      shortcut: bindings.keys.model,
      available: !current?.archived,
      run: (query = "") => {
        const command = parseModelCommand(query);
        // Exact IDs follow CLI recall; names and partial IDs still search.
        if (
          query.includes("--") ||
          models.some((entry) => entry.model === command?.model)
        ) {
          const message = command
            ? applyModelCommand(command)
            : "模型命令参数无效";
          if (message) E(message);
          else {
            E("");
            M("");
          }
          return;
        }
        M("");
        if (narrow) S(false);
        openModel({ query });
      },
    },
    {
      name: "fast",
      label: tr("服务档位"),
      available: fastAvailable,
      run: openSpeed,
    },
    { name: "status", label: tr("会话状态"), run: () => M("会话状态") },
    { name: "warnings", label: tr("CLI 警告"), run: () => M("CLI 警告") },
    {
      name: "theme",
      label: tr("语法主题"),
      available: themeAvailable,
      disabledReason: capabilityReason(themeAvailable, "syntaxTheme"),
      run: () => M("语法主题"),
    },
    {
      name: "title",
      label: tr("窗口标题"),
      argument: tr("标题字段或 --clear"),
      available: titleAvailable,
      disabledReason: capabilityReason(titleAvailable, "windowTitle"),
      run: (arg = "") => {
        if (!arg) {
          M("窗口标题");
          return;
        }
        const fields = titleArguments(arg);
        if (!fields) {
          E("标题字段无效");
          return;
        }
        windowTitle.override({ fields });
        M("");
        E("");
      },
    },
    {
      name: "statusline",
      label: tr("CLI 状态栏"),
      argument: tr("状态栏字段或选项"),
      available: lineAvailable,
      disabledReason: capabilityReason(lineAvailable, "statusLine"),
      run: (arg = "") => {
        if (!arg) {
          M("CLI 状态栏");
          return;
        }
        const settings = statusArguments(arg);
        if (!settings) {
          E("状态栏字段或参数无效");
          return;
        }
        footer.override({
          fields: settings.fields ?? footer.temporary?.fields,
          colors: settings.colors ?? footer.temporary?.colors,
        });
        M("");
        E("");
      },
    },
    {
      name: "presets", label: tr("预设"), run: () => M("预设"),
      available: !!status.nativePresets && connected,
      disabledReason: capabilityReason(!!status.nativePresets, "nativePresets"),
    },
    {
      name: "init",
      label: tr("生成项目指令"),
      run: () => {
        E("");
        if (registered) M("生成项目指令");
        else E("请先确认项目目录");
      },
    },
    {
      name: "import",
      label: tr("项目迁移"),
      available: !!status.projectImport && connected,
      disabledReason: capabilityReason(!!status.projectImport),
      run: () => {
        E("");
        if (registered) M("项目迁移");
        else E("请先确认项目目录");
      },
    },
    { name: "copy", label: tr("复制到剪贴板"), run: openCopyResponse },
    { name: "agents", label: tr("任务中心"), run: () => M("任务中心") },
    {
      name: "diff",
      label: tr("本轮变更"),
      run: () => {
        M("");
        if (narrow) S(false);
        setFocus(false);
        setTab("本轮变更");
        T(true);
      },
    },
    {
      name: "review",
      label: tr("代码审查"),
      argument: tr("审查要求"),
      available:
        !!status.review &&
        registered &&
        connected &&
        !busy &&
        !account.loginRequired,
      run: openSearch("代码审查"),
    },
    {
      name: "compact",
      label: tr("压缩上下文"),
      available: canCompact,
      run: () => M("压缩上下文"),
    },
    {
      name: "plan",
      argument: tr("计划提示语"),
      inlineSubmission: true,
      label:
        options.mode === "plan" ? tr("退出 Plan 模式") : tr("进入 Plan 模式"),
      available: !planDisabled,
      disabledReason: planDisabled,
      run: changePlan,
    },
    {
      name: "goal",
      label: tr("目标"),
      argument: tr("目标内容"),
      available: !!status.goals,
      disabledReason: capabilityReason(!!status.goals),
      run: (argument = "") => {
        if (argument === "pause" && goalState.goal && canWriteGoal)
          void applyGoal({ kind: "pause" });
        else if (argument === "resume" && goalState.goal && canActivateGoal)
          void applyGoal({ kind: "resume" });
        else if (
          argument &&
          !["pause", "resume", "clear", "edit"].includes(argument) &&
          goalState.goal === null &&
          canActivateGoal
        )
          void applyGoal({
            kind: "start",
            objective: argument,
          });
        else openGoal(["pause", "resume"].includes(argument) ? "" : argument);
      },
    },
    {
      name: "permissions",
      label: tr("权限"),
      argument: tr("原生权限预设参数"),
      run: (input = "") => {
        if (!input) {
          openPermissionSettings();
          return;
        }
        if (!canCapturePermission || writing.current) {
          E("当前对话暂不能应用权限预设");
          return;
        }
        const recipe = parsePermissionPreset(input);
        if (!recipe) {
          E("权限预设需要权限配置、审批策略和审核者");
          return;
        }
        openPermissionSettings(recipe);
      },
    },
    {
      name: "new",
      label: tr("新对话"),
      shortcut: bindings.keys.new,
      run: () => select(cwd),
    },
    { name: "clear", label: tr("新对话"), run: () => select(cwd) },
    {
      name: "rename",
      label: tr("重命名"),
      argument: tr("标题"),
      available: canModifyThread && !current?.archived,
      disabledReason: commandReason(true) ?? tr("请打开空闲的对话"),
      run: (value = "") => {
        if (value) {
          if (value.length > 256) {
            E("对话标题最多 256 个字符");
            return;
          }
          void action("rename", value);
        } else sessionCommands.rename();
      },
    },
    {
      name: "fork",
      label: tr("从末尾创建分支"),
      available: canModifyThread && !current?.archived,
      disabledReason: commandReason(true) ?? tr("请打开空闲的对话"),
      run: sessionCommands.fork,
    },
    {
      name: "archive",
      label: tr("归档"),
      available: canModifyThread && !current?.archived,
      disabledReason: commandReason(true) ?? tr("请打开空闲的对话"),
      run: sessionCommands.archive,
    },
    {
      name: "memories",
      label: tr("本机记忆"),
      available: !!status.memories && connected,
      disabledReason: capabilityReason(!!status.memories, "memories"),
      run: () => M("本机记忆"),
    },
    {
      name: "delete",
      label: tr("永久删除对话"),
      available: !!status.threadDeletion && canModifyThread,
      disabledReason: capabilityReason(!!status.threadDeletion) ?? (!canModifyThread ? tr("请打开空闲的对话") : undefined),
      run: sessionCommands.delete,
    },
    {
      name: "export",
      label: tr("导出 Markdown"),
      available: canExportThread,
      run: sessionCommands.export,
    },
    {
      name: "recap",
      label: tr("会话摘要"),
      available: canRecap,
      run: () => {
        E("");
        M("会话摘要");
      },
    },
    ...["side", "btw"].map((name) => ({
      name,
      label: tr("临时旁问"),
      argument: tr("旁问消息"),
      inlineSubmission: true,
      available: sideAvailable,
      disabledReason: commandReason(!!status.temporarySide, true),
      run: openSide,
    })),
    {
      name: "pwd",
      label: tr("当前目录"),
      available: !!cwd,
      run: () => M("当前目录"),
    },
    {
      name: "cwd",
      label: tr("当前目录"),
      available: !!cwd,
      run: () => M("当前目录"),
    },
    { name: "config", label: tr("设置"), run: () => M("设置") },
    {
      name: "logout",
      label: tr("退出 Codex 账号"),
      run: () => openAccountLogout(),
    },
    {
      name: "mcp",
      label: tr(status.mcpInventory ? "MCP 服务清单" : "MCP 服务配置"),
      argument: status.mcpInventory ? "verbose" : undefined,
      run: (arg = "") => {
        if (!status.mcpInventory) {
          M("MCP 服务配置");
        } else if (arg && arg !== "verbose") {
          E("使用 /mcp 或 /mcp verbose");
        } else {
          E("");
          setMcpVerbose(arg === "verbose");
          M("MCP 服务清单");
        }
      },
    },
    {
      name: "subagents",
      label: tr("子代理"),
      available: subagentsAvailable,
      disabledReason: commandReason(!!status.subagents),
      run: () => openSubagents(),
    },
    {
      name: "ps",
      label: tr("后台终端"),
      available: backgroundAvailable,
      disabledReason: commandReason(!!status.backgroundTerminals),
      run: () => openBackground(false),
    },
    {
      name: "stop",
      label: tr("结束全部后台终端"),
      available: backgroundAvailable,
      disabledReason: commandReason(!!status.backgroundTerminals),
      run: () => openBackground(true),
    },
    {
      name: "experimental",
      label: tr("实验选项"),
      available: !!status.experimentalFeatures && connected,
      disabledReason: capabilityReason(!!status.experimentalFeatures),
      run: () => M("实验选项"),
    },
    { name: "hooks", label: tr("Hooks 与扩展"), run: () => M("Hooks 与扩展") },
    {
      name: "plugins",
      label: tr("插件市场"),
      available: !!status.pluginCatalog && connected,
      disabledReason: capabilityReason(!!status.pluginCatalog, "pluginCatalog"),
      run: () => M("插件市场"),
    },
    {
      name: "worktree",
      label: tr("工作树与环境"),
      available: registered && connected,
      run: () => M("工作树与环境"),
    },
    {
      name: "resume",
      label: tr("搜索对话"),
      argument: tr("关键词"),
      shortcut: bindings.keys.resume,
      run: openSearch("搜索"),
    },
    {
      name: "skills",
      label: tr("Skills 与 MCP"),
      argument: tr("技能或服务"),
      available: registered && !current?.archived,
      run: openSearch("Skills 与 MCP"),
    },
    {
      name: "history",
      label: tr("输入历史"),
      available: !!inputs.rows.length && !current?.archived,
      run: () => M("输入历史"),
    },
    {
      name: "templates",
      label: tr("提示词模板"),
      available: !current?.archived,
      run: () => M("提示词模板"),
    },
    {
      name: "find",
      label: tr("对话内查找"),
      available: !!(history.turns && id),
      shortcut: bindings.keys.find,
      run: () => M("对话内查找"),
    },
    {
      name: "automations",
      label: tr("自动化与收件箱"),
      run: () => M("自动化与收件箱"),
    },
    { name: "tasks", label: tr("任务动态"), run: () => M("任务动态") },
    {
      name: "help",
      label: tr("快捷键"),
      shortcut: bindings.keys.help,
      run: () => M("快捷键"),
    },
    {
      name: "focus",
      label: focus ? tr("退出专注模式") : tr("专注模式"),
      shortcut: bindings.keys.focus,
      run: toggleFocus,
    },
    {
      name: "density",
      label: compact ? tr("标准间距") : tr("紧凑模式"),
      run: () => {
        toggleDensity();
        M("");
      },
    },
    { name: "usage", label: tr("使用额度"), run: () => M("使用额度") },
    {
      name: "window",
      label: tr("新建窗口"),
      run: () => {
        M("");
        openWindow();
      },
    },
    { name: "project", label: tr("添加项目"), run: add },
  ];
  const actions = catalog.filter(({ name }) => released(name));
  function invokePreset(input: string) {
    if (input.startsWith("/")) {
      const found = exactCommand(input, actions);
      if (!found) return "当前 WebUI 不支持此预设命令或参数";
      M("");
      found.command.run(found.argument, "preset");
      return;
    }
    if (current?.archived) return "归档对话为只读";
    if (writing.current || roundBlocked)
      return roundBlocked || "正在提交，请稍候";
    if (!run && options.mode === "plan" && !status.planMode)
      return "本机 Plan 不可用，请切换默认模式";
    void action(run ? "steer" : "send", input, undefined, undefined, {
      preserveDraft: true,
    });
  }
  const invokeShortcut = useEffectEvent((event: KeyboardEvent) => {
    const key = (event.shiftKey ? "shift+" : "") + event.key.toLowerCase();
    const match = actions.find(
      (c) => c.shortcut === key && c.available !== false,
    );
    if (!match) return;
    event.preventDefault();
    match.run();
  });
  const slash = useSlash(text, key, catalog, () => edit(""));
  const refs = useReferences(
    key,
    cwd,
    text,
    registered && !busy && !slash.reserved && !modal,
    (start, end, value, skill) => {
      carets.current.set(key, [start, end]);
      if (skill) update({ ...extras, skill });
      insertText(value, true);
    },
  );
  const sendBlock =
    (refs.menu && tr("请先选择补全项或按 Esc 关闭")) ||
    (slash.reserved && tr("请选择命令或修改草稿")) ||
    (!run &&
      options.mode === "plan" &&
      !status.planMode &&
      tr("本机 Plan 不可用，请切换默认模式")) ||
    roundBlocked ||
    (!text.trim() && tr("请输入消息"));
  const send = () => {
    if (slash.run) return slash.run();
    if (sendBlock || current?.archived) return;
    action(run ? "steer" : "send", text);
  };
  const backToSettings = () => M("设置");
  function renderSettingPage(page: string, back: () => void) {
    const scope = registered ? cwd : undefined;
    switch (page) {
      case "添加项目":
        return (
          <>
            <button onClick={back}>{tr("返回设置")}</button>
            <AddProject
              initial=""
              home={profile.homeDirectory}
              finish={(_, rows) => {
                P(rows);
                back();
              }}
            />
          </>
        );
      case "使用额度":
        return (
          <>
            <button onClick={back}>{tr("返回设置")}</button>
            <Quota />
          </>
        );
      case "快捷键":
        return (
          <>
            <button onClick={back}>{tr("返回设置")}</button>
            <Shortcuts {...bindings} />
          </>
        );
      case "默认模型与权限":
        return (
          <DefaultsPanel key={cwd + status.generation} cwd={scope} models={models} back={back}
            permissionDefaults={connected && !!status.permissionDefaults} />
        );
      case "本机记忆":
        return <Memories key={status.generation} back={back} />;
      case "窗口标题":
        return <WindowTitleEditor cancel={back} key={cwd + status.generation} control={windowTitle} back={back} />;
      case "CLI 状态栏":
        return <WindowTitleEditor cancel={back} key={cwd + status.generation} control={statusLine} back={back} />;
      case "语法主题":
        return <SyntaxThemePicker key={status.generation} control={syntaxTheme} back={back} />;
      case "CLI 警告":
        return <WarningsPanel startupFault={status.startupFault} back={back} />;
      case "会话列表布局":
        return <SessionPickerSettings key={status.generation} back={back} />;
      case "推理摘要设置":
        return <ReasoningSummaryPanel key={String(scope) + status.generation} cwd={scope} back={back} />;
      case "管理本地技能":
        return <SkillManager key={cwd} cwd={cwd} back={back} />;
      case "MCP 服务配置":
        return <McpSettings key={cwd} cwd={scope} back={back} />;
      case "项目与全局指令":
        return (
          <Instructions
            key={cwd}
            store={instructions}
            cwd={scope}
            back={back}
          />
        );
      case "实验选项":
        return <ExperimentalSettings back={back} />;
      case "Hooks 与扩展":
        return <Extensions key={cwd} cwd={scope} back={back} />;
      case "管理市场来源":
        return <MarketplaceSources key={status.generation} home={profile.homeDirectory} back={back} fromSettings />;
      case "插件市场":
        return <PluginCatalog key={String(scope) + status.generation} cwd={status.configRead ? scope : undefined} back={back}
          extensions={() => M("Hooks 与扩展")}
          sources={status.marketplaceSources ? () => M("管理市场来源") : undefined} />;

      case "CLI 版本与更新":
        return <CliVersion running={connected ? status.version ?? "?" : undefined} back={back} />;
      case "开发环境":
        return (
          <Environments
            key={cwd}
            cwd={cwd}
            terminal={() => {
              M("");
              showShell(true);
            }}
            back={back}
          />
        );
    }
  }
  function renderSettingsOverview(
    category: SettingsCategory,
    open: OpenSetting,
  ) {
    const projectRequired = registered ? undefined : tr("请先添加项目");
    switch (category) {
      case "account":
        return (
          <>
            <SettingsSection title={tr("账号")}>
              <SettingRow label={tr("登录方式")}>
                {account.type ||
                  (account.unavailable
                    ? tr("状态暂不可用")
                    : account.loginRequired
                      ? tr("未登录")
                      : tr("本地提供商"))}{" "}
                {account.plan}
              </SettingRow>
              {account.loginRequired && <Login refresh={K} />}
              {account.type && (
                <SettingLink
                  label={tr("退出 Codex 账号")}
                  description={tr("退出本机 CLI 登录，不锁定 WebUI")}
                  action={() => openAccountLogout("设置")}
                />
              )}
              <SettingLink
                label={tr("查看使用额度")}
                description={tr("了解已用额度和重置时间")}
                action={() => open("使用额度")}
              />
            </SettingsSection>
            <SettingsSection title={tr("模型")}>
              <SettingRow label={tr("提供商")}>
                {defaults?.provider || tr("CLI 默认")}
              </SettingRow>
              <ModelControl
                settings
                {...{ models, model, effort, defaults }}
                disabled={!!run || busy}
                apply={updateModel}
              />
              {!models.length && (
                <p>{tr("模型目录暂不可用。发送时将沿用 CLI 配置")}</p>
              )}
              {summaryAvailable && (
                <SettingLink
                  label={tr("推理摘要设置")}
                  description={tr("设置新对话请求的推理摘要样式")}
                  action={() => open("推理摘要设置")}
                />
              )}
              <SettingLink
                label={tr("默认模型与权限")}
                description={tr("配置全局或当前项目的默认值")}
                action={() => open("默认模型与权限")}
              />
            </SettingsSection>
            <TaskCapacity />
          </>
        );
      case "appearance":
        return (
          <>
            <ConfigReview state={layoutPreferences} />
            <Appearance
              bindings={bindings.keys}
              theme={theme}
              setTheme={setTheme}
              compact={compact}
              toggle={toggleDensity}
              focused={focus}
              focus={() => {
                if (narrow) S(false);
                if (overlay) T(false);
                setFocus((v) => !v);
              }}
              help={() => open("快捷键")}
            />
            <ChatSettings control={expression} available={!!status.chatContext} />
            {themeAvailable && (
              <SettingsSection title={tr("语法主题")}>
                <SettingLink
                  label={tr("语法主题")}
                  description={tr("预览并保存 CLI 代码配色")}
                  action={() => open("语法主题")}
                />
              </SettingsSection>
            )}
            {pickerAvailable && (
              <SettingsSection title={tr("会话列表布局")}>
                <SettingLink
                  label={tr("会话列表布局")}
                  description={tr("设置搜索和恢复对话时的结果密度")}
                  action={() => open("会话列表布局")}
                />
              </SettingsSection>
            )}
          </>
        );
      case "desktop":
        return (
          <>
            <DesktopSettings />
            {(titleAvailable || lineAvailable) && (
              <SettingsSection title={tr("窗口标题")}>
                {titleAvailable && <SettingLink
                  label={tr("窗口标题")}
                  description={tr("选择并排列浏览器标签和独立窗口标题中的字段")}
                  action={() => open("窗口标题")}
                />}
                {lineAvailable && <SettingLink
                  label={tr("CLI 状态栏")}
                  description={tr("选择并排列输入区底部的状态字段")}
                  action={() => open("CLI 状态栏")}
                />}
              </SettingsSection>
            )}
          </>
        );
      case "projects":
        return (
          <>
            <AuthorizedProjects
              projects={projects}
              names={projectNames}
              add={() => open("添加项目")}
              action={project}
            />
            <PreviewFolders changed={() => refreshPreview((n) => n + 1)} />
            <SettingsSection title={tr("项目配置")}>
              <SettingLink
                label={tr("默认模型与权限")}
                description={tr("设定沙箱与审批等默认规则")}
                action={() => open("默认模型与权限")}
              />
              <SettingLink
                label={tr("AGENTS.md 指令")}
                description={tr("查看或编辑项目与全局指令")}
                value={instructions.dirty ? tr("草稿") : undefined}
                action={() => open("项目与全局指令")}
              />
              {status.projectImport && registered && (
                <SettingLink
                  label={tr("项目迁移")}
                  description={tr("从 Claude Code 或 Cursor 导入项目内容")}
                  action={() => open("项目迁移")}
                />
              )}
              {status.projectImport && registered && (
                <SettingLink
                  label={tr("项目记忆迁移")}
                  description={tr("从 Claude Code 导入此项目的记忆资源")}
                  action={() => open("项目记忆迁移")}
                />
              )}
              {status.projectImport && registered && (
                <SettingLink
                  label={tr("历史会话迁移")}
                  description={tr(
                    "导入当前项目的 Claude Code 或 Cursor 历史并续聊",
                  )}
                  action={() => open("历史会话迁移")}
                />
              )}
              {status.projectImport && (
                <SettingLink
                  label={tr("用户设置迁移")}
                  description={tr(
                    "从 Claude Code 或 Cursor 导入用户级指令、能力文件和配置",
                  )}
                  action={() => open("用户设置迁移")}
                />
              )}
              <SettingLink
                label={tr("开发环境")}
                description={tr("管理项目内的环境动作")}
                value={projectRequired}
                action={() => open(registered ? "开发环境" : "添加项目")}
              />
            </SettingsSection>
          </>
        );
      case "extensions":
        return (
          <SettingsSection title={tr("扩展能力")}>
            {!!status.memories && connected && (
              <SettingLink
                label={tr("本机记忆")}
                description={tr("设置记忆的使用、生成或清空")}
                action={() => open("本机记忆")}
              />
            )}

            <SettingLink
              label={tr("管理本地技能")}
              description={tr("查看与管理可用的技能")}
              value={projectRequired}
              action={() => open(registered ? "管理本地技能" : "添加项目")}
            />
            <SettingLink
              label={tr("MCP 服务配置")}
              description={tr("管理工具服务及连接")}
              action={() => open("MCP 服务配置")}
            />
            <SettingLink
              label={tr("Hooks 与扩展")}
              description={tr("查看钩子与扩展的启用状态")}
              action={() => open("Hooks 与扩展")}
            />
            {!!status.pluginCatalog && connected && (
              <SettingLink
                label={tr("插件市场")}
                description={tr("浏览、安装及卸载本机市场插件")}
                action={() => open("插件市场")}
              />
            )}
            {!status.pluginCatalog && status.marketplaceSources && connected && (
              <SettingLink label={tr("管理市场来源")} action={() => open("管理市场来源")} />
            )}
            {status.projectImport && (
              <SettingLink
                label={tr("用户插件迁移")}
                description={tr("从 Claude Code 或 Cursor 安装用户级插件")}
                action={() => open("用户插件迁移")}
              />
            )}
            {status.experimentalFeatures && (
              <SettingLink
                label={tr("实验选项")}
                description={tr("查看并保存 CLI 实验选项")}
                action={() => open("实验选项")}
              />
            )}
          </SettingsSection>
        );
      case "network":
        return <NetworkSettings />;
      case "diagnostics":
        return (
          <>
            <SettingsSection title={tr("运行状态")}>
              <IssueView issue={statusIssue} />
              <SettingLink
                label={tr("CLI 警告")}
                description={tr("查看保留的全局诊断")}
                action={() => open("CLI 警告")}
              />
              <SettingRow
                label={
                  <span className="cli-version-label">
                    Codex CLI{" "}
                    {status.version && <small>{status.version}</small>}
                  </span>
                }
              >
                {connected
                  ? tr("已连接")
                  : status.attempt === -1
                    ? tr("恢复失败，请重启服务")
                    : tr("正在重新连接")}
              </SettingRow>
              <SettingRow label={tr("运行中")}>
                {Object.keys(runs).length} {tr("个")}
              </SettingRow>
              <SettingRow label={tr("等待处理")}>
                {requests.length} {tr("个")}
              </SettingRow>
              <SettingRow label={tr("最近同步")}>
                {status.lastSync
                  ? new Date(status.lastSync).toLocaleString(locale)
                  : tr("暂无")}
              </SettingRow>
              {profile.widePermissions && (
                <p className="warning" role="status">
                  {tr(
                    "请核对目录权限：CODEX_HOME 允许组或其他用户的部分访问。应用未改动原目录权限",
                  )}
                </p>
              )}
            </SettingsSection>
            <details className="settings-diagnostics">
              <summary>
                {tr("高级诊断")} <ChevronDown aria-hidden="true" />
              </summary>
              <SettingRow label={tr("本机账号")}>
                {profile.username} · UID {profile.uid}
              </SettingRow>
              <SettingRow label={tr("进程代次")}>
                {status.generation ?? tr("暂无")}
              </SettingRow>
              {status.compatibility && (
                <SettingRow label={tr("兼容状态")}>
                  {status.compatibility.split(" · ").map(tr).join(" · ")}
                </SettingRow>
              )}
              {nativeCapabilities.map((key) => {
                const issue = capabilityIssue(key);
                return issue && (
                  <SettingRow key={key} label={tr(capabilityLabels[key])} description={issue} />
                );
              })}
              {nativeCapabilities.some((key) => status.capabilityIssues?.[key]?.kind === "runtime") && (
                <SettingLink
                  label={tr("CLI 版本与更新")}
                  description={tr("检查已安装版本并重载本机 CLI")}
                  action={() => open("CLI 版本与更新")}
                />
              )}
              <SettingRow label={tr("在途请求")}>
                {status.pending ?? 0}
              </SettingRow>
              <SettingRow label={tr("重连次数")}>
                {Math.max(0, (status.generation ?? 0) - 1)}
              </SettingRow>
              <SettingRow label={tr("可选模型")}>{models.length}</SettingRow>
              <SettingRow label={tr("最近异常")}>
                {readIssue(status.lastIssue)
                  ? describeIssue(readIssue(status.lastIssue)!, locale)
                  : tr("无")}
              </SettingRow>
            </details>
          </>
        );
      case "updates":
        return (
          <SettingsSection title={tr("版本")}>
            <SettingRow label={tr("当前 Codex CLI")}>
              {status.version || tr("暂不可用")}
            </SettingRow>
            <SettingLink
              label={tr("CLI 版本与更新")}
              description={tr("检查已安装版本并重载本机 CLI")}
              action={() => open("CLI 版本与更新")}
            />
          </SettingsSection>
        );
    }
  }
  const panels = useMemo(
    () => new PanelCache(),
    [cwd, connected, status.generation, projectRevision, accountEpoch],
  );
  useEffect(() => () => panels.dispose(), [panels]);
  const content = (
    <div
      className={
        "layout" + (compact ? " compact" : "") + (focus ? " focused" : "")
      }
    >
      {menu && (
        <ThreadMenu target={menu} commands={commands(menu)} close={closeMenu} />
      )}
      {((left && narrow) || (right && overlay)) && (
        <button
          className="shade"
          tabIndex={-1}
          aria-label={tr("关闭抽屉")}
          onClick={() => {
            if (narrow) S(false);
            T(false);
          }}
        />
      )}
      {left && (
        <aside
          tabIndex={-1}
          data-panel="left"
          aria-label={tr("项目和对话")}
          inert={drawer === "right"}
          style={{ width: `var(--phone-nav-width, ${sizes.left}px)` }}
          className={narrow ? "drawer" : ""}
        >
          {handle("left")}
          <div className="bar">
            <b className="brand">
              <CodeXml /> Codex
            </b>
            <button
              title={tr("收起侧栏")}
              data-collapse="left"
              onClick={() => {
                if (!drawer) returnFocus.current = '[data-opener="left"]';
                S(false);
              }}
            >
              <PanelLeft />
            </button>
          </div>
          <div className="quick-compose">
            <button onClick={() => select(cwd)}>
              <SquarePen />
              {tr("新对话")}
            </button>
            {released("templates") && (
              <>
                <button
                  title={tr("新建窗口")}
                  aria-label={tr("新建窗口")}
                  onClick={() => openWindow()}
                >
                  <AppWindow />
                </button>
                <button
                  title={tr("提示词模板")}
                  aria-label={tr("提示词模板")}
                  disabled={current?.archived}
                  onClick={() => M("提示词模板")}
                >
                  <BookOpenText />
                </button>
              </>
            )}
          </div>
          {released("resume") && (
            <>
              <button
                onClick={() => M("搜索")}
                aria-keyshortcuts={
                  searchKey
                    ? "Control+" + searchKey + " Meta+" + searchKey
                    : undefined
                }
              >
                <Search />
                {tr("搜索对话")}
                {searchKey && <small>{shortcutText(searchKey)}</small>}
              </button>
              <button {...(connected && panels.resource("agent-tasks", { query: "" }, refresh + projectRevision).intent)} onClick={() => M("任务中心")}>
                <TaskIcon />
                {tr("任务中心")}
              </button>
              <button
                {...(connected && status.nativePresets && panels.resource("presets", { op: "read" }).intent)}
                disabled={!connected || !status.nativePresets}
                onClick={() => M("预设")}
              >
                <BookOpenText />
                {tr("预设")}
              </button>
              <button
                {...panels.resource("automations", { op: "list" }, scheduleRev).intent}
                title={tr("自动化与收件箱")}
                onClick={() => M("自动化与收件箱")}
              >
                <CalendarClock />
                {tr("自动化")}{" "}
                {automationUnread > 0 && (
                  <small>
                    {automationUnread} {tr("未读")}
                  </small>
                )}
              </button>
            </>
          )}
          <div className="bar project-heading">
            <small>
              {archive ? tr("已归档") : locale === "en" ? "Projects" : "项目"}
            </small>
            <button title={tr("添加项目")} onClick={add}>
              <FolderPlus />
            </button>
          </div>
          {paths.length > pageSize && (
            <div className="project-filter">
              <input
                type="search"
                aria-label={tr("筛选项目路径")}
                placeholder={tr("筛选项目路径")}
                value={pathQuery}
                onChange={(e) => {
                  filterPaths(e.target.value);
                  goToPage(0);
                }}
              />
              {lastPage > 0 && (
                <>
                  <button
                    title={tr("上一页项目")}
                    disabled={!currentPage}
                    onClick={() => goToPage(currentPage - 1)}
                  >
                    ‹
                  </button>
                  <small>
                    {currentPage + 1}/{lastPage + 1}
                  </small>
                  <button
                    title={tr("下一页项目")}
                    disabled={currentPage === lastPage}
                    onClick={() => goToPage(currentPage + 1)}
                  >
                    ›
                  </button>
                </>
              )}
            </div>
          )}
          <nav key={currentPage + ":" + query}>
            <IssueView issue={projectIssue} />
            <IssueView issue={threadIssue} />
            {projectsState === "error" ||
            threadsState === "error" ? null : projectsState === "loading" ||
              threadsState === "loading" ? (
              <div className="nav-state" role="status">
                {tr("正在读取项目和对话…")}
              </div>
            ) : archive && !list.length && !cursor ? (
              <div className="nav-state" role="status">
                {tr("暂无已归档对话")}
              </div>
            ) : !paths.length && !cursor ? (
              <div className="nav-state">
                <span>{tr("添加项目后，可以在这里查看和继续对话")}</span>
                <button onClick={add}>
                  <FolderPlus />
                  {tr("选择本机目录")}
                </button>
              </div>
            ) : null}
            {!matched.length && query && (
              <small role="status">{tr("没有匹配的项目")}</small>
            )}
            {list.some((t) => stars.includes(t.id)) && (
              <section className="favorites">
                <small>{tr("收藏 · 本次连接")}</small>
                {list.filter((t) => stars.includes(t.id)).map(row)}
              </section>
            )}
            {matched
              .slice(currentPage * pageSize, (currentPage + 1) * pageSize)
              .map((path) => (
                <section key={path}>
                  <div className="folder">
                    <ProjectButton
                      path={displayPath(path, profile.homeDirectory)}
                      aria-expanded={expanded.has(path)}
                      onClick={() =>
                        setExpandedPaths((old) =>
                          old.includes(path)
                            ? old.filter((v) => v !== path)
                            : [...old, path],
                        )
                      }
                    >
                      <ChevronRight className="disclosure" aria-hidden="true" />
                      {pinned.has(path) ? <Pin /> : <Folder />}
                      <span>
                        {hasDraft("draft:" + path) && (
                          <b className="draft">{tr("草稿")}</b>
                        )}
                        {projectNames.get(path)}
                      </span>
                      {!expanded.has(path) && projectActivity.has(path) && (
                        <small className="project-activity">
                          {tr(projectActivity.get(path)!)}
                        </small>
                      )}
                    </ProjectButton>
                    <button
                      title={tr("新建项目对话")}
                      onClick={() => select(path)}
                    >
                      <SquarePen />
                    </button>
                  </div>
                  {expanded.has(path) && groups.get(path)?.map(row)}
                </section>
              ))}
            {cursor && (
              <button disabled={loadingMore || !connected} onClick={() => more(cursor)}>
                {loadingMore ? tr("正在加载…") : tr("加载更多")}
              </button>
            )}
          </nav>
          {released("archive") && (
            <button onClick={() => A(!archive)}>
              <Archive />
              {archive ? tr("返回最近对话") : tr("已归档")}
            </button>
          )}
          <button onClick={() => M("使用额度")}>
            <Gauge />
            {tr("使用额度")}
          </button>
          {released("config") && (
            <button onClick={() => M("设置")}>
              <Settings />
              {tr("设置")}{" "}
              <small>
                {account.plan ||
                  account.type ||
                  (account.loginRequired
                    ? tr("未登录")
                    : account.unavailable
                      ? tr("状态未知")
                      : tr("CLI 默认"))}
              </small>
            </button>
          )}
          {!released("config") && (
            <>
              <button onClick={() => setLocale(locale === "en" ? "zh-CN" : "en")}>
                {tr("语言")} · {locale === "en" ? "简体中文" : "English"}
              </button>
              <button onClick={logout}>{tr("锁定并断开")}</button>
            </>
          )}
        </aside>
      )}
      <main inert={!!drawer} className={welcome ? "welcome" : ""}>
        <header>
          {focus && (
            <button title={tr("退出专注模式")} onClick={toggleFocus}>
              <Minimize2 />
            </button>
          )}
          {!left && !focus && (
            <button
              title={tr("展开侧栏")}
              data-opener="left"
              onClick={() => {
                if (narrow) T(false);
                if (!narrow) returnFocus.current = '[data-collapse="left"]';
                S(true);
              }}
            >
              <PanelLeft />
            </button>
          )}
          {cwd && (
            <span className="crumb" title={cwd}>
              <Folder />
              <span>{projectNames.get(cwd) || base(cwd)}</span>
              <ChevronRight />
            </span>
          )}
          <strong title={title}><PlanIcon role={current?.planRole} />{title}</strong>
          {id && (
            <button
              title={tr("对话操作")}
              aria-haspopup="menu"
              aria-expanded={menu?.id === id}
              onClick={(e) => showMenu(e.currentTarget, id, cwd, title)}
              onContextMenu={(e) => {
                e.preventDefault();
                showMenu(e.currentTarget, id, cwd, title, e.clientX, e.clientY);
              }}
            >
              <MoreHorizontal />
            </button>
          )}
          {released("worktree") && registered && connected ? (
            <button
              className="treeToggle"
              title={tr("工作树与环境")}
              aria-haspopup="dialog"
              onClick={() => M("工作树与环境")}
            >
              <Monitor />
              <span>{registration.worktreeOf ? "Worktree" : "Local"}</span>
            </button>
          ) : (
            <small
              title={profile.username + tr(" · 会话和执行在本机，推理需要联网")}
              role="status"
            >
              <Monitor />
              Local
            </small>
          )}
          {released("tasks") &&
            (running.length > 0 ||
              finished.length > 0 ||
              requests.length > 0) && (
              <button
                className={requests.length ? "attention" : "task-count"}
                title={tr("任务动态")}
                onClick={() => M("任务动态")}
              >
                <TaskIcon />
                {requests.length
                  ? requests.length + tr(" 待处理")
                  : failed.length
                    ? tr("执行失败") + " · " + failed.length
                    : finished.length
                      ? finished.length + tr(" 未读")
                      : retrying.length
                        ? tr("正在重试") + " · " + retrying.length
                        : running.length + tr(" 执行中")}
              </button>
            )}
          {registered && (
            <button
              title={tr("项目终端")}
              aria-expanded={shell}
              aria-keyshortcuts="Control+Backquote"
              onClick={() => showShell(!shell)}
            >
              <Terminal />
            </button>
          )}
          <button
            title={tr("变更")}
            data-opener="right"
            aria-expanded={right}
            onClick={() => {
              if (narrow) S(false);
              if (focus) setFocus(false);
              T(!right);
            }}
          >
            <PanelRight />
          </button>
        </header>
        {!modal && serviceIssue && (
          <IssueView issue={serviceIssue} primary className="workspace-issue">
            {released("config") && (
              <button
                onClick={() => {
                  setSettingsCategory("diagnostics");
                  M("设置");
                }}
              >
                {tr("查看连接状态")}
              </button>
            )}
          </IssueView>
        )}
        {goalState.goal && (
          <GoalBadge goal={goalState.goal} open={() => openGoal()} />
        )}
        {!modal && (layoutPreferences.issue || layoutPreferences.checking) && (
          <ConfigReview state={layoutPreferences} />
        )}
        {error && !modal && (
          <IssueView issue={error}>
            <button title={tr("关闭提示")} onClick={() => E("")}>
              <X />
            </button>
          </IssueView>
        )}
        <div
          className="chat-viewport"
        >
          {id && (
            <TurnRail
              key={id}
              turns={visibleTurns}
              activeId={run?.turnId}
              activePrompt={run?.items.find(
                (i: Turn["items"][number]) => i.type === "userMessage",
              )}
              scroll={scroll}
              seek={seek}
              go={goToRow}
            />
          )}
          <div
            className="scroll"
            ref={scroll}
            onScroll={(e) => {
              if (reading.current) return;
              const v = e.currentTarget;
              follow.current =
                v.scrollTop + v.clientHeight > v.scrollHeight - 80;
              showJump(!follow.current);
              if (follow.current) count(0);
            }}
          >
            <div className="column">
              {welcome ? (
                <div className="empty">
                  <h1>
                    {expression.mode === "chat" ? (
                      tr("今天想聊些什么？")
                    ) : registered ? (
                      <>
                        {locale === "en" ? "Start a new task in " : "在 "}
                        <span title={cwd}>
                          {projectNames.get(cwd) || base(cwd)}
                        </span>
                        {locale === "zh-CN" && " 中开始新任务"}
                      </>
                    ) : (
                      tr("今天想做什么？")
                    )}
                  </h1>
                </div>
              ) : (
                <>
                  {!lastOutgoing && !history.turns && !run && connected && !historyFailed && (
                    <small
                      role="status"
                      className={previewPage ? "preview-status" : undefined}
                    >
                      {previewPage
                        ? tr("正在核对最近的对话…")
                        : tr("正在读取对话…")}
                    </small>
                  )}
                  <IssueView issue={historyFailed} />
                  <IssueView issue={pageIssue} />
                  {(history.nextCursor || previewPage?.earlier) && (
                    <button
                      disabled={paging || !connected || !history.nextCursor}
                      aria-busy={paging}
                      onClick={earlier}
                    >
                      {paging ? tr("正在加载历史…") : tr("查看更早的消息")}
                    </button>
                  )}
                  <OpenResource.Provider value={openResource}>
                    <ChatProject.Provider value={registered ? cwd : ""}>
                      <ForkAction.Provider
                        value={
                          status.forkAtTurn && released("fork") && canModifyThread && !current?.archived
                            ? (lastTurnId) => action("fork", undefined, undefined, undefined, { lastTurnId })
                            : undefined
                        }
                      >
                        <Timeline
                          key={id}
                          turns={timelineTurns}
                          planKey={
                            canApprovePlan && !planReceipt && uncertainPlan?.source !== id
                              ? planTurn.id + ":" + lastPlan.id
                              : undefined
                          }
                          openPlanPreview={openPlanPreview}
                          partials={partials}
                          enhanced={!!expression.preferences?.enabled}
                          active={displayed?.turnId}
                          scroll={scroll}
                          follow={follow}
                          reading={reading}
                          anchor={anchor}
                          snapshot={snapshot}
                          seek={seek}
                        />
                      </ForkAction.Provider>
                      {displayed &&
                        grouped(
                          displayed.items,
                          (i) => pendingItems.has(i.id),
                          !!liveChat,
                        ).map((i) => (
                          <div
                            key={i.id}
                            data-row={displayed.turnId + ":" + i.id}
                            className={
                              seek?.key === displayed.turnId + ":" + i.id
                                ? "live-row located"
                                : "live-row"
                            }
                          >
                            <Item
                              item={i}
                              pending={pendingItems.has(i.id)}
                              chat={liveChat}
                              streaming={
                                !!run &&
                                !failedRun &&
                                i === displayed.items.at(-1)
                              }
                            />
                          </div>
                        ))}
                    </ChatProject.Provider>
                  </OpenResource.Provider>
                  {outgoing.messages.map((row) => (
                    <OutgoingMessage key={row.clientId} row={row} />
                  ))}
                  <IssueView issue={snapshotIssue} />
                  <ExecutionStatus
                    key={id}
                    run={run}
                    connected={connected}
                    ended={
                      endingTurn?.threadId === id ? endingTurn.issue : undefined
                    }
                    submission={
                      checking === key
                        ? "checking"
                        : !starting || run
                          ? undefined
                          : !starting.accepted
                            ? "sending"
                            : !history.turns || inProgress
                              ? "accepted"
                              : undefined
                    }
                    chat={run ? !!liveChat : (starting?.chat ?? !!liveChat)}
                    request={
                      requests.find((q) => q.params.threadId === id)?.kind
                    }
                  />
                </>
              )}
            </div>
          </div>
          {id && (
            <button
              className="latest"
              data-visible={jump}
              inert={!jump}
              title={tr("跳至最新")}
              aria-label={unread ? tr("跳至最新") + " · " + tr("未读") + " " + unread : tr("跳至最新")}
              onClick={() => {
                follow.current = true;
                reading.current = undefined;
                setSeek(undefined);
                showJump(false);
                count(0);
                if (scroll.current)
                  scroll.current.scrollTop = scroll.current.scrollHeight;
              }}
            >
              <ArrowDown aria-hidden="true" />
              {unread > 0 && (
                <span aria-hidden="true">{unread > 99 ? "99+" : unread}</span>
              )}
            </button>
          )}
        </div>
        <div className="column compose">
          {released("init") && mayPreviewGuide && (
            <button
              className="turn-control"
              onClick={() => {
                E("");
                M("预览项目指令");
              }}
            >
              {tr("预览项目指令")}
            </button>
          )}
          {uncertainPlan?.source === id && (
            <div className="receipt">
              <small>{tr("计划实施结果待核对，未重复提交")}</small>
              {uncertainPlan.threadId && (
                <button
                  onClick={() =>
                    select(uncertainPlan.cwd, uncertainPlan.threadId)
                  }
                >
                  {tr("查看可能已启动的会话")}
                </button>
              )}
            </div>
          )}
          {planReceipt?.source === id && (
            <button
              className="turn-control"
              disabled={busy || !connected}
              onClick={reconcilePlan}
            >
              {tr("核对计划实施回执")}
            </button>
          )}
          <IssueView issue={accountIssue} />
          <IssueView issue={modelsIssue} />
          <IssueView issue={queueIssue} />
          {unknown && (
            <div className="bar receipt">
              <IssueView issue={unknown.issue} />
              {unknown.receipt && (
                <button disabled={busy || !connected} onClick={reconcile}>
                  {tr("再次核对回执")}
                </button>
              )}
              {unknown.threadId && unknown.threadId !== id && (
                <button onClick={() => select(cwd, unknown.threadId)}>
                  {tr("查看相关对话")}
                </button>
              )}
              <button
                disabled={busy}
                onClick={() => {
                  remember();
                  E("");
                }}
              >
                {tr("已核对历史")}
              </button>
            </div>
          )}
          {retry && (
            <div className="bar">
              <IssueView issue={retry.issue} />
              <small>{tr("首轮未发送 · 10 分钟内可在原线程重试")}</small>
              <button disabled={busy} onClick={() => remember()}>
                {tr("改为新建")}
              </button>
            </div>
          )}
          {registration && !registered && (
            <button className="error" onClick={() => project(cwd)}>
              {tr("项目目录已失效 · 当前只读，点击重新确认")}
            </button>
          )}
          {locked && !inProgress && (
            <div role="status">
              {tr("其他客户端占用 · 当前只读")}{" "}
              <button
                onClick={() => {
                  setOccupied((old) => old.filter((t) => t !== id));
                  reload();
                  E("");
                }}
              >
                {tr("已在其他客户端释放")}
              </button>
            </div>
          )}
          {inProgress && (
            <div role="status" className="bar">
              <small>{tr("原生轮次进行中或状态待核对 · 当前只读")}</small>
            </div>
          )}
          {requests
            .filter((q) => q.params.threadId === id)
            .map((q) => (
              <Request
                key={q.key}
                req={q}
                cwd={cwd}
                title={title}
                fail={fail}
              />
            ))}
          {recovery && !unknown && (
            <div className="bar receipt">
              <button
                disabled={busy}
                title={recovery.source ?? recovery.value}
                onClick={() => insertOriginal(recovery)}
              >
                {tr("插入原消息")}
              </button>
              <button
                title={tr("关闭")}
                onClick={() => setUnsent((old) => ({ ...old, [key]: undefined }))}
              >
                <X />
              </button>
            </div>
          )}
          {(queued.length > 0 || outgoing.queued.length > 0) && (
            <section className="message-queue" aria-label={tr("排队消息")}>
              {queued.map((entry, i) => (
                <div key={entry.id}>
                  <small>
                    {tr("排队")} {i + 1}
                  </small>
                  <span title={entry.preview}>{entry.preview}</span>
                  {!run && i === 0 && (
                    <button
                      disabled={
                        !connected ||
                        external ||
                        busy ||
                        account.loginRequired ||
                        unknown
                      }
                      onClick={() =>
                        action("continueQueue", undefined, entry.id)
                      }
                    >
                      {tr("继续队列")}
                    </button>
                  )}
                  <button
                    disabled={!connected || external || busy}
                    onClick={() => action("dequeue", undefined, entry.id)}
                  >
                    {tr("移除")}
                  </button>
                </div>
              ))}
              {outgoing.queued.map((row) => (
                <div key={row.clientId} aria-busy={!row.accepted}>
                  <small>{row.accepted ? tr("排队") : tr("正在排队…")}</small>
                  <span>{row.draft.value}</span>
                </div>
              ))}
            </section>
          )}
          <Plan steps={run?.plan} explanation={run?.explanation} />
          {current?.archived ? (
            released("archive") && <button disabled={external} onClick={() => action("unarchive")}>
              {tr("恢复归档")}
            </button>
          ) : (
            <>
              {text.trim() &&
                !registered &&
                !account.loginRequired &&
                connected && (
                  <button
                    onClick={() =>
                      cwd ? project(cwd) : paths.length ? M("选择项目") : add()
                    }
                  >
                    {cwd ? tr("请先确认项目目录") : tr("请先选择项目")}{" "}
                    {tr("· 保留草稿")}
                  </button>
                )}
              {account.loginRequired && (
                <button
                  onClick={() => {
                    setSettingsCategory("account");
                    M(released("config") ? "设置" : "登录 Codex");
                  }}
                >
                  {tr("登录 Codex · 历史仍可查看")}
                </button>
              )}
              <IssueView issue={attachmentIssue}>
                <button
                  type="button"
                  title={tr("关闭提示")}
                  onClick={() => reportAttachment()}
                >
                  <X />
                </button>
              </IssueView>
              <footer className="project-context">
                <button
                  title={displayPath(cwd, profile.homeDirectory) || undefined}
                  aria-haspopup="dialog"
                  onClick={() => {
                    if (cwd && !registered) return project(cwd);
                    if (paths.length) M("选择项目");
                    else add();
                  }}
                >
                  <Folder />
                  <span>
                    {!registered && cwd ? tr("确认项目 · ") : ""}
                    {projectNames.get(cwd) || base(cwd) || tr("选择项目")}
                  </span>
                  <ChevronDown />
                </button>
                {registered && windowTitle.live["git-branch"] && (
                  <button title={tr("查看工作区 Git 变更")} onClick={() => {
                    if (narrow) S(false);
                    setFocus(false);
                    setTab("Git");
                    T(true);
                  }}>
                    <GitBranch />
                    <span>{windowTitle.live["git-branch"]}</span>
                    <ChevronDown />
                  </button>
                )}
                {id && <Usage key={id} usage={titleUsage} />}
              </footer>
              <div
                className="editor"
                onDragOver={(e) => {
                  if (e.dataTransfer.types.includes("Files"))
                    e.preventDefault();
                }}
                onDrop={(e) => {
                  if (e.dataTransfer.files.length) {
                    e.preventDefault();
                    if (!busy)
                      attach(
                        extras,
                        Array.from(e.dataTransfer.files),
                        update,
                        reportAttachment,
                      );
                  }
                }}
              >
                {slash.menu}
                {refs.menu}
                <Chips {...{ extras, update, busy }} />
                <textarea
                  ref={editor}
                  aria-controls={
                    slash.selected
                      ? "slash-list"
                      : refs.selected
                        ? "references"
                        : undefined
                  }
                  aria-autocomplete="list"
                  aria-activedescendant={slash.selected ?? refs.selected}
                  onSelect={(e) => {
                    const input = e.currentTarget;
                    refs.track(input);
                    carets.current.set(key, [
                      input.selectionStart,
                      input.selectionEnd,
                    ]);
                  }}
                  onPaste={(e) => {
                    if (e.clipboardData.files.length) {
                      e.preventDefault();
                      if (!busy)
                        attach(
                          extras,
                          Array.from(e.clipboardData.files),
                          update,
                          reportAttachment,
                        );
                    }
                  }}
                  aria-label={tr("消息")}
                  autoComplete="off"
                  data-bwignore="true"
                  data-1p-ignore="true"
                  data-lpignore="true"
                  rows={2}
                  value={text}
                  placeholder={
                    run?.reviewing
                      ? tr("审查中，可继续编辑草稿")
                      : run?.compacting
                        ? tr("压缩中，可继续编辑草稿")
                        : run
                          ? tr("追加指导…")
                          : tr("向 Codex 提问，输入 / 查看命令")
                  }
                  onChange={(e) => {
                    slash.reset();
                    refs.track(e.currentTarget);
                    edit(e.target.value);
                  }}
                  onKeyDown={(e) => {
                    if (
                      e.nativeEvent.isComposing ||
                      e.nativeEvent.keyCode === 229
                    ) return;
                    if (
                      slash.keydown(e) ||
                      refs.keyDown(e) ||
                      (released("history") && inputs.keyDown(e))
                    )
                      return;
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      send();
                    }
                  }}
                />
                <footer>
                  <Picker
                    {...{ extras, update, busy }}
                    fail={reportAttachment}
                    open={() =>
                      registered ? M("Skills 与 MCP") : E("请先确认项目目录")
                    }
                  />
                  <PlanToggle
                    active={(run ? run.mode : options.mode) === "plan"}
                    disabledReason={planDisabled}
                    onToggle={() => changePlan()}
                  />
                  <PermissionControl
                    key={key + ":" + status.generation}
                    request={permissionRequest}
                    selection={options}
                    run={run}
                    cwd={registered ? cwd : ""}
                    native={!!status.permissionProfiles}
                    locked={optionsLocked || !connected}
                    modalOpen={!!modal}
                    onSelect={(selection) => {
                      if (optionsLocked || writing.current || !connected) return;
                      updateTurnOptions(selection);
                    }}
                  />
                  <ChatSelector
                    control={expression}
                    threadId={id}
                    disabled={busy || !!retry || !connected}
                    available={!!status.chatContext}
                  />
                  <div className="composer-model">
                    <ModelControl
                      compactIcon={!!expression.mode && !!run}
                      shortcut={
                        bindings.keys.model
                          ? shortcutText(bindings.keys.model)
                          : ""
                      }
                      {...{ models, model, effort, defaults }}
                      request={modelRequest}
                      disabled={!!run || busy}
                      apply={updateModel}
                    />
                    {status.serviceTiers && (supportsFast || fastActive) && (
                      <button
                        type="button"
                        className="fast-trigger"
                        aria-label={tr("服务档位")}
                        aria-description={tr(fastActive ? "快速" : "标准")}
                        title={tr("服务档位") + " · " + tr(fastActive ? "快速" : "标准") + "  /fast"}
                        aria-haspopup="dialog"
                        data-fast={fastActive}
                        disabled={!fastAvailable}
                        onClick={openSpeed}
                      >
                        <Zap aria-hidden size={15} fill={fastActive ? "currentColor" : "none"} />
                      </button>
                    )}
                  </div>
                  {run &&
                    !failedRun &&
                    !run.compacting &&
                    !run.reviewing &&
                    status.nativeQueue && (
                      <button
                        disabled={!!sendBlock || !!slash.run}
                        className={expression.mode ? "chat-queue" : undefined}
                        aria-label={tr("加入队列")}
                        aria-disabled={expression.mode === "chat" || undefined}
                        title={
                          expression.mode === "chat"
                            ? tr("原生队列不支持聊天指令，请等本轮结束后发送或切换到工作")
                            : tr("当前轮次完成后按顺序执行，沿用当前轮次设置")
                        }
                        onClick={() =>
                          expression.mode === "chat"
                            ? E("原生队列不支持聊天指令，请等本轮结束后发送或切换到工作")
                            : action("enqueue", text)
                        }
                      >
                        {expression.mode ? (
                          <>
                            <ListPlus aria-hidden />
                            <span>{tr("加入队列")}</span>
                          </>
                        ) : tr("加入队列")}
                      </button>
                    )}
                  {run && !failedRun && (
                    <button
                      title={tr("停止")}
                      disabled={!run.turnId}
                      onClick={() => action("interrupt")}
                    >
                      <Square />
                    </button>
                  )}
                  <button
                    className="solid round"
                    title={
                      slash.run
                        ? tr("执行命令")
                        : retry
                          ? tr("重试发送首条消息")
                          : run && !failedRun
                            ? tr("追加指导")
                            : tr("发送")
                    }
                    aria-description={
                      slash.run ? undefined : sendBlock || undefined
                    }
                    disabled={!slash.run && !!sendBlock}
                    onClick={send}
                  >
                    <ArrowUp />
                  </button>
                </footer>
              </div>

            </>
          )}
          {lineAvailable && (statusLine.state?.configured || statusLine.temporary?.fields) && statusLine.effective && (
            <StatusLine
              fields={statusLine.effective}
              values={statusLine.live}
              colors={statusLine.colors}
            />
          )}
        </div>
        {shell && registered && (
          <Suspense fallback={<small>{tr("正在打开终端…")}</small>}>
            <IssueBoundary key={cwd}>
              <ShellPanel cwd={cwd} hide={() => showShell(false)} />
            </IssueBoundary>
          </Suspense>
        )}
      </main>
      {right && (
        <aside
          tabIndex={-1}
          data-panel="right"
          aria-label={tr("文件和变更")}
          style={{ width: sizes.right }}
          className={"right " + (overlay ? "drawer" : "")}
        >
          {handle("right")}
          <div className="bar">
            {[
              "本轮变更",
              "Git",
              "文件",
              ...(resourceDetail ? ["链接"] : []),
            ].map((t) => (
              <button
                key={t}
                aria-pressed={tab === t}
                className={tab === t ? "active" : ""}
                onClick={() => setTab(t)}
              >
                {tr(t)}
              </button>
            ))}
            <button
              title={tr("关闭变更面板")}
              onClick={() => {
                if (!drawer) returnFocus.current = '[data-opener="right"]';
                T(false);
              }}
            >
              <X />
            </button>
          </div>
          <nav>
            <IssueBoundary key={tab + cwd}>
            {tab === "链接" && resourceDetail ? (
              "issue" in resourceDetail ? (
                <IssueView
                  issue={resourceDetail.issue}
                  className="panel-state"
                />
              ) : "file" in resourceDetail ? (
                <ExternalPreview key={previewRevision} {...resourceDetail} />
              ) : (
                <ResourceDiff
                  key={JSON.stringify(resourceDetail)}
                  {...resourceDetail}
                />
              )
            ) : tab !== "本轮变更" ? (
              (
                tab === "文件"
                  ? projects.some((p) => p.cwd === fileCwd && p.available)
                  : registered
              ) ? (
                tab === "Git" ? (
                  <Git
                    branchChanged={() => refreshBranch(n => n + 1)}
                    key={cwd}
                    cwd={cwd}
                    insert={current?.archived || busy ? undefined : reference}
                  />
                ) : (
                  <>
                    {linkedProject && (
                      <button onClick={() => setLinkedProject("")}>
                        {tr("返回当前项目文件")}
                      </button>
                    )}
                    <Files
                      workspace={workspace}
                      key={fileCwd}
                      cwd={fileCwd}
                      insert={
                        linkedProject || current?.archived || busy
                          ? undefined
                          : reference
                      }
                    />
                  </>
                )
              ) : (
                <button onClick={() => (cwd ? project(cwd) : M("选择项目"))}>
                  {tr("选择并确认项目")}
                </button>
              )
            ) : run?.diff ? (
              <Diff text={run.diff} />
            ) : !changes.length ? (
              <div className="panel-state" role="status">
                <GitFork />
                <strong>
                  {id || run ? tr("本轮未报告文件变更") : tr("暂无对话变更")}
                </strong>
                <span>
                  {id || run
                    ? tr("这里仅显示本轮任务产生的变更")
                    : tr("开始任务或打开已有对话后，可在这里查看本轮修改")}
                </span>
                {registered && (
                  <button onClick={() => setTab("Git")}>
                    {tr("查看工作区 Git 变更")}
                  </button>
                )}
              </div>
            ) : (
              changes.map((i: any) => <Item key={i.id} item={i} />)
            )}
            </IssueBoundary>
          </nav>
        </aside>
      )}
      <dialog
        aria-label={tr(modal)}
        className={
          modal === "设置"
            ? "settings-dialog"
            : modal === "子代理" ? "subagent-dialog"
            : modal === "旁问" ? "side-dialog"
            : modal === "任务中心"
              ? "agent-tasks-dialog"
              : modal === "目标" ? "goal-dialog"
                : modal === "代码审查" ? "review-dialog"
                : modal === "会话状态" ? "status-dialog" : toolDialog(modal)
        }
        ref={dialog}
        onKeyDown={(event) => {
          if (event.currentTarget.contains(document.activeElement))
            cycleTab(event.currentTarget, event);
        }}
        onCancel={(event) => {
          event.preventDefault();
          dismissModal();
        }}
      >
        {modal !== "会话状态" && modal !== "目标" && (
          <div className="bar">
            <b data-dialog-title tabIndex={-1}>
              {tr(modal)}
            </b>
            <button title={tr("关闭")} onClick={dismissModal}>
              <X />
            </button>
          </div>
        )}
        {modal && serviceIssue && (
          <IssueView primary issue={serviceIssue} className="workspace-issue" />
        )}
        {error && modal && (
          <IssueView issue={error}>
            <button title={tr("关闭提示")} onClick={() => E("")}>
              <X />
            </button>
          </IssueView>
        )}
        <IssueBoundary key={modal}>
        {modal === "当前目录" && (
          <p className="current-directory">
            <code>{current?.cwd ?? cwd}</code>
          </p>
        )}
        {modal === "开发环境" && renderSettingPage(modal, backToSettings)}
        {(modal === "工作树与环境" || modal === "任务工作树") && (
          <Worktrees
            key={modal === "任务工作树" ? taskWorktreeCwd : cwd}
            cwd={modal === "任务工作树" ? taskWorktreeCwd : cwd}
            threads={list.map((t) => ({ ...t, title: label(t) }))}
            register={project}
            unsaved={(path) =>
              instructions.dirtyAt(path) ||
              workspace.dirtyAt(path) ||
              hasDraft("draft:" + path) ||
              list.some((t) => t.cwd === path && hasDraft(t.id))
            }
            finish={(path, thread, rows, terminal, message) => {
              if (rows) P(rows);
              select(path, thread);
              if (terminal) showShell(true);
              if (message) E(message);
            }}
          />
        )}
        {modal === "添加项目" && (
          <AddProject
            initial={pendingPath}
            home={profile.homeDirectory}
            finish={(path, rows) => {
              P(rows);
              if (!id || cwd !== path) select(path);
              else M("");
            }}
          />
        )}
        {modal === "登录 Codex" && <Login refresh={K} />}
        {modal === "使用额度" && <Quota />}
        {modal === "退出 Codex 账号" && (
          <AccountLogout refresh={K} close={dismissModal} />
        )}
        {modal === "永久删除对话" &&
          id &&
          (() => {
            const at = view.current;
            return (
              <ThreadDelete
                key={id}
                id={id}
                close={() => M("")}
                hasDraft={hasDeletionDraft(id)}
                memberHasDraft={hasDeletionDraft}
                deleted={() => {
                  if (view.current === at) {
                    select(cwd);
                    E(new Confirmation("对话已永久删除"));
                  }
                  reload();
                }}
              />
            );
          })()}
        {modal === "交还终端" && (
          <div className="projectForm">
            <b>{title}</b>
            {handoff ? (
              <p role="status">{tr(handoff)}</p>
            ) : (
              <p>
                {tr(
                  "若终端提示此对话仍被占用，可释放 Web 的空闲写入。所有标签页会短暂重连，草稿保留。运行中或有待审批、待重试消息时不会释放",
                )}
              </p>
            )}
            <div className="bar handoff">
              <code>codex resume {id}</code>
              <CopyButton
                text={"codex resume " + id}
                label={tr("复制恢复命令")}
              />
            </div>
            {!handoff && (
              <button
                className="solid"
                disabled={
                  busy || !connected || !!running.length || !!requests.length
                }
                onClick={() => action("handoff")}
              >
                {busy ? tr("核对中…") : tr("释放空闲写入")}
              </button>
            )}
          </div>
        )}
        {modal === "重命名" && (
          <form
            className="projectForm"
            onSubmit={(e) => {
              e.preventDefault();
              const value = String(
                new FormData(e.currentTarget).get("title"),
              ).trim();
              if (value) action("rename", value);
            }}
          >
            <input
              aria-label={tr("标题")}
              name="title"
              autoFocus
              defaultValue={title}
              maxLength={256}
              required
            />
            <button disabled={busy} className="solid">
              {tr("保存标题")}
            </button>
          </form>
        )}
        {modal === "网络与代理" && <NetworkSettings back={() => M("设置")} />}
        {modal === "CLI 版本与更新" &&
          renderSettingPage(modal, backToSettings)}
        {modal === "会话状态" && (
          <SessionStatusPanel
            close={dismissModal}
            key={key}
            threadId={id || undefined}
            cwd={registered ? cwd : undefined}
            connected={connected}
            activeTurnId={run?.turnId}
            revision={refresh}
            settings={released("config") ? () => M("设置") : undefined}
          />
        )}
        {modal === "会话摘要" && id && (
          <Recap
            key={key}
            cwd={cwd}
            threadId={id}
            model={model || undefined}
            effort={effort || undefined}
            close={() => M("")}
          />
        )}
        {modal === "旁问" && id && (
          <SideWorkspace
            key={id}
            parentId={id}
            cwd={cwd}
            model={model || undefined}
            effort={effort || undefined}
            drafts={sideDrafts}
            update={updateSideDraft}
            close={() => M("")}
          />
        )}
        {modal === "子代理" && id && (
          <SubagentPanel
            key={id + (initialChild ?? "")}
            rootId={id}
            cwd={cwd}
            initialChild={initialChild}
            connected={connected}
            runs={runs}
            requests={requests}
          />
        )}
        {modal === "后台终端" && id && (
          <BackgroundTerminalsPanel
            key={id}
            cwd={cwd}
            threadId={id}
            stop={stopBackground}
            connected={connected}
          />
        )}
        {modal === "实验选项" && renderSettingPage(modal, backToSettings)}
        {modal === "Hooks 与扩展" && renderSettingPage(modal, backToSettings)}
        {modal === "插件市场" && renderSettingPage(modal, backToSettings)}
        {modal === "管理市场来源" && (
          <MarketplaceSources key={status.generation} home={profile.homeDirectory}
            fromSettings={!status.pluginCatalog}
            back={status.pluginCatalog ? () => M("插件市场") : backToSettings} />
        )}

        {modal === "用户插件迁移" && (
          <PluginImport
            back={backToSettings}
            installed={() => M("Hooks 与扩展")}
          />
        )}
        {modal === "项目与全局指令" &&
          renderSettingPage(modal, backToSettings)}
        {modal === "项目迁移" && registered && (
          <ProjectImport
            key={cwd}
            cwd={cwd}
            openHooks={() => M("Hooks 与扩展")}
            openPlugins={() => M("用户插件迁移")}
            openUserSettings={() => M("用户设置迁移")}
            openMemory={() => M("项目记忆迁移")}
            openSessions={() => M("历史会话迁移")}
          />
        )}
        {modal === "本机记忆" && (
          <Memories key={id + status.generation} threadId={id || undefined} />
        )}
        {modal === "窗口标题" && (
          <WindowTitleEditor cancel={dismissModal} key={cwd + status.generation} control={windowTitle} />
        )}
        {modal === "CLI 状态栏" && (
          <WindowTitleEditor cancel={dismissModal} key={cwd + status.generation} control={statusLine} />
        )}
        {modal === "语法主题" && (
          <SyntaxThemePicker key={status.generation} control={syntaxTheme} />
        )}
        {modal === "CLI 警告" && (
          <WarningsPanel
            key={id || cwd}
            threadId={id || undefined}
            cwd={registered ? cwd : undefined}
            startupFault={status.startupFault}
          />
        )}
        {modal === "项目记忆迁移" && registered && (
          <MemoryImport key={cwd} cwd={cwd} back={backToSettings} />
        )}
        {modal === "历史会话迁移" && registered && (
          <SessionImport
            key={cwd}
            cwd={cwd}
            back={backToSettings}
            open={(threadId) => {
              reload();
              select(cwd, threadId);
            }}
          />
        )}
        {modal === "用户设置迁移" && (
          <ProjectImport
            back={backToSettings}
            openHooks={() => M("Hooks 与扩展")}
            openPlugins={() => M("用户插件迁移")}
            openMcp={() => M("MCP 服务配置")}
          />
        )}
        {(modal === "生成项目指令" || modal === "预览项目指令") && (
          <InitGuide
            key={modal + key}
            cwd={cwd}
            threadId={modal === "预览项目指令" ? id : undefined}
            busy={busy}
            canStart={mayStartGuide}
            receipt={!!pendingGuide && "key" in pendingGuide}
            uncertainty={
              pendingGuide && "unconfirmed" in pendingGuide
                ? pendingGuide
                : undefined
            }
            start={startGuide}
            openThread={(threadId) => select(cwd, threadId)}
            openInstructions={() => {
              E("");
              M("项目与全局指令");
            }}
          />
        )}
        {modal === "MCP 服务配置" && renderSettingPage(modal, backToSettings)}
        {modal === "复制到剪贴板" && <CopyResponse text={copySource} />}
        {modal === "预设" && (
          <Presets
            key={status.generation}
            run={invokePreset}
            modelInput={currentModelPreset}
            titleInput={titlePresetInput}
            statusLineInput={statusLinePresetInput}
            layoutBlocked={
              (titleAvailable || lineAvailable) &&
              ((windowTitle.effective !== undefined && !titlePresetInput) ||
                (statusLineColorsKnown &&
                  statusLine.effective !== undefined &&
                  !statusLinePresetInput))
            }
            permissionInput={
              canCapturePermission ? capturePermissionInput : undefined
            }
          />
        )}
        {modal === "MCP 服务清单" && (
          <McpInventory
            key={id}
            threadId={
              registered && !current?.archived ? id || undefined : undefined
            }
            verbose={mcpVerbose}
            config={() => M("MCP 服务配置")}
          />
        )}
        {modal === "Skills 与 MCP" && (
          <button onClick={() => M("MCP 服务配置")}>
            {tr("MCP 服务配置")}
          </button>
        )}
        {modal === "管理本地技能" && renderSettingPage(modal, backToSettings)}
        {modal === "Skills 与 MCP" && (
          <button onClick={() => M("管理本地技能")}>
            {tr("管理本地技能")}
          </button>
        )}
        {modal === "Skills 与 MCP" && (
          <Integrations
            initialQuery={commandQuery}
            cwd={cwd}
            id={id}
            select={(skill) => {
              update({ ...extras, skill });
              M("");
            }}
          />
        )}
        {modal === "搜索" && (
          <Finder
            key={status.generation}
            paths={paths}
            choose={select}
            recent={recent}
            starred={stars}
            running={running.filter((key) => !failed.includes(key))}
            waiting={waiting}
            initialQuery={commandQuery}
            cliLayout={pickerAvailable}
            commands={actions.filter((c) => c.name !== "resume")}
            archived={archive}
          />
        )}
        {modal === "输入历史" && (
          <InputHistory rows={inputs.rows} insert={insertText} />
        )}
        {modal === "提示词模板" && <Templates insert={insertText} />}
        {(modal === "对话内查找" || modal === "导出 Markdown") && id && (
          <Library
            key={id}
            history={history}
            threadId={id}
            active={run?.turnId}
            exporting={modal === "导出 Markdown"}
            close={() => M("")}
            go={(key, all) => {
              if (all) {
                const pivot = all.findIndex(
                  (t) => t.id === history.turns[0]?.id,
                );
                if (pivot < 0) {
                  E(createIssue("thread.listChanged"));
                  return;
                }
                H({
                  ...history,
                  expanded: true,
                  turns: [...all.slice(0, pivot), ...history.turns],
                  nextCursor: null,
                });
              }
              goToRow(key);
              M("");
              if (narrow) S(false);
            }}
          />
        )}
        {modal === "自动化与收件箱" && (
          <Automations
            projects={projects}
            cwd={cwd}
            home={profile.homeDirectory}
            rev={scheduleRev}
            add={add}
            open={select}
          />
        )}
        {modal === "任务中心" && (
          <AgentTasks
            cwd={cwd}
            projects={projects}
            home={profile.homeDirectory}
            connected={connected}
            revision={refresh + projectRevision}
            waiting={waiting}
            running={runs}
            open={(path, threadId, needsAction) => {
              select(path, threadId);
              if (needsAction)
                requestAnimationFrame(() =>
                  document
                    .querySelector(".approval")
                    ?.scrollIntoView({ block: "nearest" }),
                );
            }}
            create={(path) => (path ? select(path) : M("选择项目"))}
            worktrees={(path) => {
              setTaskWorktreeCwd(path);
              M("任务工作树");
            }}
            history={() => M("搜索")}
            transaction={taskTransaction}
            track={trackTaskTransaction}
            deleteAvailable={!!status.threadDeletion}
            hasDraft={hasDeletionDraft}
            deleted={reload}
          />
        )}
        {modal === "任务动态" && (
          <TaskList
            center={() => M("任务中心")}
            running={Object.values(runs)}
            waiting={waiting}
            finished={finished}
            names={new Map(list.map((t) => [t.id, label(t)]))}
            open={(cwd, id) => {
              const root =
                runs[id]?.subagentRoot ??
                finished.find((task) => task.threadId === id)?.subagentRoot;
              select(cwd, root ?? id);
              if (root) openSubagents(id);
              else if (waiting.includes(id))
                requestAnimationFrame(() =>
                  document
                    .querySelector(".approval")
                    ?.scrollIntoView({ block: "nearest" }),
                );
            }}
            clear={() => acknowledgeTasks(finished)}
          />
        )}
        {modal === "快捷键" && <Shortcuts {...bindings} />}
        {modal === "选择项目" && (
          <div className="project-picker">
            {registered && (
              <div className="bar project-actions">
                <button onClick={() => {
                  M("");
                  setLinkedProject("");
                  setTab("文件");
                  if (narrow) S(false);
                  setFocus(false);
                  T(true);
                }}><Folder />{tr("打开文件夹")}</button>
                <CopyButton text={cwd} label="复制路径" />
              </div>
            )}
            {(
              [
                [tr("已有项目"), true],
                [tr("最近使用"), false],
              ] as const
            ).map(([label, available]) => {
              const items = paths.filter(
                (path) => availableProjects.has(path) === available,
              );
              if (!items.length) return null;
              return (
                <section key={label}>
                  <h3>{tr(label)}</h3>
                  {items.map((path) => (
                    <button
                      key={path}
                      title={displayPath(path, profile.homeDirectory)}
                      onClick={() =>
                        available ? select(path) : project(path)
                      }
                    >
                      <Folder aria-hidden="true" />
                      <span className="project-name">
                        {projectNames.get(path) || base(path) || tr("项目")}
                      </span>
                    </button>
                  ))}
                </section>
              );
            })}
            <button onClick={add}>
              <FolderPlus />
              {tr("浏览文件夹")}
            </button>
          </div>
        )}
        {modal === "代码审查" && (
          <ReviewPanel
            revision={reviewRevision}
            cancel={dismissModal}
            key={cwd}
            cwd={cwd}
            initial={commandQuery}
            disabled={!registered || busy || !connected || !status.review}
            start={(text, target) =>
              void action("review", text, undefined, target)
            }
          />
        )}
        {modal === "实施已批准的计划" && id && (
          <PlanApproval
            key={key}
            cwd={cwd}
            threadId={id}
            busy={
              busy ||
              !canApprovePlan ||
              !!planReceipt ||
              uncertainPlan?.source === id
            }
            pending={outgoing.plan && <OutgoingMessage row={outgoing.plan} />}
            approve={implementPlan}
          />
        )}
        {modal === "压缩上下文" && (
          <section className="turn-settings">
            <b>{title}</b>
            <p>
              {tr(
                "请求本机 Codex 压缩当前对话的上下文。此操作会调用模型，不会发送输入框里的草稿",
              )}
            </p>
            <button
              className="solid"
              disabled={!canCompact}
              onClick={() => action("compact")}
            >
              {tr("开始压缩")}
            </button>
          </section>
        )}
        {modal === "服务档位" && (
          <section className="turn-settings speed-settings">
            <p>{speedModel?.label}</p>
            <div role="group" aria-label={tr("服务档位")}>
              {(["inherit", "default", "priority"] as const).map(tier => (
                <button
                  key={tier}
                  disabled={tier === "priority" && !supportsFast}
                  aria-pressed={tierDraft === tier}
                  onClick={() => setTierDraft(tier)}
                >
                  {tier === "priority" && <Zap aria-hidden="true" />}
                  {tr(tier === "inherit" ? "沿用 CLI" : tier === "default" ? "标准" : "快速")}
                </button>
              ))}
            </div>
            <p className="speed-hint" aria-live="polite" aria-atomic="true">
              {Object.entries(tierHints).map(([tier, text]) => (
                <span key={tier} aria-hidden={tier !== tierDraft}>{text}</span>
              ))}
            </p>
            <button
              className="solid"
              disabled={
                !canChangeSpeed || (tierDraft === "priority" && !supportsFast)
              }
              onClick={() => {
                updateTurnOptions({ serviceTier: tierDraft });
                M("");
              }}
            >
              {tr("应用到当前对话")}
            </button>
            {released("config") && (
              <button onClick={() => M("默认模型与权限")}>
                {tr("设置 CLI 默认档位")}
              </button>
            )}
          </section>
        )}
        {modal === "目标" && (
          <GoalPanel
            key={key + goalArgument}
            value={goalState}
            initial={goalArgument}
            close={dismissModal}
            canWrite={canWriteGoal}
            canActivate={canActivateGoal}
            running={!!run}
            busy={busy}
            apply={applyGoal}
          />
        )}
        {modal === "默认模型与权限" &&
          renderSettingPage(modal, backToSettings)}
        {modal === "设置" && (
          <SettingsLayout
            category={settingsCategory}
            choose={setSettingsCategory}
            overview={renderSettingsOverview}
            render={renderSettingPage}
            lock={logout}
            network
          />
        )}
        </IssueBoundary>
      </dialog>
    </div>
  );
  return (
    <SyntaxTheme.Provider value={syntaxTheme.effective}>
      <IssueActions.Provider
        value={{
          proxy: released("config") ? openProxy : undefined,
          authenticate: () => M("登录 Codex"),
        }}
      >
        <Panels.Provider value={panels}>{content}</Panels.Provider>
      </IssueActions.Provider>
    </SyntaxTheme.Provider>
  );
}
