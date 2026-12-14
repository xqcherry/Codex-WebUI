import { Timeline } from "./timeline";
import { AddProject, Quota, type Project } from "./dialogs";
import { Plan, Usage } from "./activity";
import { Finder } from "./search";
import { DesktopSettings, notify, useDesktop } from "./desktop";
import {
  attach,
  Chips,
  Picker,
  Integrations,
  encodeFiles,
  type Extras,
} from "./attachments";
import { Git } from "./git";
import { Files } from "./files";
import { useDrawer, usePanels } from "./panels";
import { useEffect, useState, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  Lock,
  Gauge,
  Archive,
  ArrowUp,
  ChevronDown,
  Folder,
  FolderPlus,
  Monitor,
  MoreHorizontal,
  PanelLeft,
  PanelRight,
  Search,
  Settings,
  Square,
  SquarePen,
  X,
  Pin,
  RefreshCw,
  CodeXml,
} from "lucide-react";
import { post, listen, lock, writeAction } from "./api";
import { Item, Request, Diff } from "./messages";
import "./style.css";
function Gate() {
  const [ready, set] = useState<any>(null),
    [error, fail] = useState("");
  function login(data: object) {
    post("session", data)
      .then(() => post("status"))
      .then(set)
      .catch((e) => fail(e.message));
  }
  useEffect(() => {
    function reset() {
      set(false);
      fail("已锁定，请重新配对");
    }
    addEventListener("webui-lock", reset);
    const factor = sessionStorage.getItem("factor");
    if (factor) login({ factor });
    return () => removeEventListener("webui-lock", reset);
  }, []);
  if (ready?.startupFault)
    return (
      <div className="gate">
        <div className="diagnosis">
          <Monitor />
          <h2>本机诊断</h2>
          <p>{ready.startupFault}</p>
          <p>请修复后重新启动服务。未开放历史、文件或执行接口。</p>
          <button onClick={() => post("logout").finally(lock)}>断开连接</button>
        </div>
      </div>
    );
  return ready ? (
    <App profile={ready.profile} />
  ) : (
    <div className="gate">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          login({
            code: String(new FormData(e.currentTarget).get("code")).trim(),
          });
        }}
      >
        <CodeXml size={34} />
        <h2>连接本机 Codex</h2>
        <p>
          在项目终端运行 <code>pnpm open</code>
          ，输入一次性配对码。发行包可直接运行{" "}
          <code>node apps/bff/open.mts</code>。
        </p>
        <input
          autoFocus
          type="password"
          name="code"
          required
          placeholder="配对码"
          autoComplete="off"
        />
        <small>{error}</small>
        <button className="solid">连接</button>
      </form>
    </div>
  );
}
type Thread = {
  id: string;
  cwd: string;
  preview: string;
  name: string;
  archived: boolean;
  updatedAt: string;
};
const label = (t?: Thread) => t?.name || t?.preview?.split("\n")[0] || "新对话";
const base = (p: string) => p.split("/").pop();
function App({
  profile,
}: {
  profile: { username: string; uid: number; widePermissions: boolean };
}) {
  const [status, connection] = useState<any>({});
  const [tab, setTab] = useState("本轮变更");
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
    [connected, N] = useState(false),
    [error, E] = useState(""),
    [busy, U] = useState(false);
  const [left, S] = useState(innerWidth >= 760),
    [right, T] = useState(false),
    [modal, M] = useState(""),
    [models, F] = useState<any[]>([]),
    [model, G] = useState(""),
    [effort, J] = useState(""),
    [account, K] = useState<any>({}),
    [pendingPath, setPath] = useState(""),
    [refresh, Z] = useState(0),
    [fold, Y] = useState<string[]>([]),
    [theme, setTheme] = useState(localStorage.theme || "system");
  const { sizes, handle, narrow, overlay, restoreSizes } = usePanels(left);
  const drawer = right && overlay ? "right" : narrow && left ? "left" : null;
  useDrawer(drawer);
  useEffect(() => {
    if (narrow && left && right) S(false);
  }, [narrow, left, right]);
  const [loaded, preferencesReady] = useState(false);
  useEffect(() => {
    post("preferences")
      .then((p) => {
        if (p.locked) {
          E("偏好版本不兼容或文件损坏，已保留原件");
          return;
        }
        setTheme(p.theme);
        restoreSizes({ left: p.left, right: p.right });
        preferencesReady(true);
      })
      .catch((e) => E(e.message));
  }, []);
  useEffect(() => {
    if (!loaded) return;
    const t = setTimeout(
      () => post("preferences", { theme, ...sizes }).catch((e) => E(e.message)),
      400,
    );
    return () => clearTimeout(t);
  }, [theme, sizes, loaded]);
  const [finished, setFinished] = useState<{ threadId: string; cwd: string }[]>(
    [],
  );
  const [occupied, setOccupied] = useState<string[]>([]);
  useEffect(() => {
    function acknowledge() {
      if (document.hasFocus() && finished.some((t) => t.threadId === id))
        setFinished((old) => old.filter((t) => t.threadId !== id));
    }
    acknowledge();
    window.addEventListener("focus", acknowledge);
    return () => window.removeEventListener("focus", acknowledge);
  }, [id, finished]);
  useDesktop(requests.length + finished.length);
  const bottom = useRef<HTMLDivElement>(null),
    follow = useRef(true),
    dialog = useRef<HTMLDialogElement>(null),
    page = useRef(0),
    scroll = useRef<HTMLDivElement>(null),
    view = useRef(0),
    depth = useRef(1);
  const key = id || "draft:" + cwd,
    text = drafts[key] || "",
    run = runs[id],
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
          "新对话";
  const [extraMap, setMap] = useState<Record<string, Extras>>({});
  const [retryMap, retain] = useState<
    Record<string, { threadId: string; retry: string }>
  >({});
  const retry = retryMap[key];
  function discardRetry() {
    retain((old) => {
      const next = { ...old };
      delete next[key];
      return next;
    });
  }
  const extras = extraMap[key] ?? {};
  function update(v: Extras) {
    setMap((old) => ({ ...old, [key]: v }));
  }
  const fail = (e: Error) => E(e.message),
    reload = () => Z((x) => x + 1);
  function select(path = "", threadId = "") {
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
    view.current++;
    showJump(false);
    count(0);
    D(path);
    I(threadId);
    H({});
    M("");
    E("");
    follow.current = true;
    if (narrow) S(false);
  }
  function edit(v: string) {
    B((old) => ({ ...old, [key]: v }));
  }
  async function more(after?: string) {
    const n = ++page.current;
    const rows: Thread[] = [];
    let next = after;
    try {
      for (let i = 0; i < (after ? 1 : depth.current); i++) {
        const p = await post("list", { archived: archive, cursor: next });
        if (page.current !== n) return;
        rows.push(...p.items);
        next = p.nextCursor;
        if (!next) break;
      }
      if (after) depth.current++;
      L((old) =>
        Array.from(
          new Map(
            [...(after ? old : []), ...rows].map((t) => [t.id, t]),
          ).values(),
        ),
      );
      C(next || "");
    } catch (e) {
      if (page.current === n) fail(e as Error);
    }
  }
  useEffect(() => {
    depth.current = 1;
    L([]);
    C("");
  }, [archive]);
  useEffect(() => {
    const t = setTimeout(() => more(), 120);
    return () => {
      clearTimeout(t);
      page.current++;
    };
  }, [archive, refresh]);
  useEffect(() => {
    let active = true;
    post("projects")
      .then((p) => {
        if (active) P(p);
      })
      .catch(fail);
    return () => {
      active = false;
    };
  }, [refresh]);

  useEffect(() => {
    function capabilities() {
      post("account")
        .then(K)
        .catch(() => K({ unavailable: true }));
      post("models")
        .then(F)
        .catch(() => F([]));
    }
    capabilities();
    const timer = setInterval(() => {
      if (!document.hidden) reload();
    }, 15000);
    window.addEventListener("focus", reload);
    let generation = 0;
    const stop = listen((type, p) => {
      if (type === "projects") post("projects").then(P).catch(fail);
      if (type === "state") {
        connection(p);
        N(p.online);
      }
      if (type === "offline") {
        N(false);
        W([]);
      }
      if (type === "refused") E("已拒绝范围不明或需要会话级授权的请求");
      if (type === "sync" || type === "caughtUp") {
        connection(p.state);
        N(p.state.online);
        if (generation && generation !== p.state.generation) capabilities();
        if (generation && generation !== p.state.generation)
          E("本机服务已重启，已重新读取历史。请核对中断的任务，未自动重发。");
        generation = p.state.generation;
        if (type === "sync")
          R(Object.fromEntries(p.runs.map((r: any) => [r.threadId, r])));
        W(p.requests);
        reload();
      }
      if (type === "delta")
        R((old) => {
          const run = old[p.threadId];
          if (!run || run.turnId !== p.turnId) return old;
          const items = run.items.map((item: any) =>
            item.id === p.itemId
              ? { ...item, [p.k]: (item[p.k] ?? "") + p.delta }
              : item,
          );
          return { ...old, [p.threadId]: { ...run, items } };
        });
      if (type === "run") R((old) => ({ ...old, [p.threadId]: p }));
      if (type === "request") {
        W((old) => [...old, p]);
        notify("有任务等待处理");
      }
      if (type === "resolved") W((old) => old.filter((q) => q.key !== p));
      if (type === "done") {
        setFinished((old) =>
          [...old.filter((t) => t.threadId !== p.threadId), p].slice(-50),
        );
        notify(p.status === "completed" ? "任务已完成" : "任务已结束");
        R((old) => {
          const next = { ...old };
          delete next[p.threadId];
          return next;
        });
        reload();
      }
      if (type === "refresh") reload();
    });
    return () => {
      stop();
      clearInterval(timer);
      window.removeEventListener("focus", reload);
    };
  }, []);
  useEffect(() => {
    if (!id || !connected) return;
    let live = true;
    post("history", { threadId: id })
      .then((p) => {
        if (live)
          H((h: any) => {
            if (!h.expanded || h.thread?.id !== id) return p;
            const offset = h.turns.findIndex(
              (t: any) => t.id === p.turns[0]?.id,
            );
            if (offset < 0) return p;
            return {
              ...p,
              expanded: true,
              turns: [...h.turns.slice(0, offset), ...p.turns],
              nextCursor: h.nextCursor,
            };
          });
      })
      .catch((e) => {
        if (live && !run) fail(e);
      });
    return () => {
      live = false;
    };
  }, [id, refresh, connected]);
  const locked = !run && occupied.includes(id);
  const inProgress = !run && history.turns?.at(-1)?.status === "inProgress";
  useEffect(() => {
    if (!inProgress) return;
    const t = setInterval(() => {
      if (!document.hidden) reload();
    }, 5000);
    return () => clearInterval(t);
  }, [inProgress]);
  const external = locked || inProgress;
  useEffect(() => {
    if (!follow.current && run) count((n) => n + 1);
  }, [run?.items?.length]);
  async function earlier() {
    const scroller = scroll.current;
    if (!scroller) return;
    const cursor = history.nextCursor;
    const v = view.current;
    const p = await post("history", { threadId: id, cursor });
    if (v !== view.current) return;
    const top = scroller.scrollTop,
      height = scroller.scrollHeight;
    follow.current = false;
    H((h: any) =>
      h.thread?.id === id && h.nextCursor === cursor
        ? { ...p, expanded: true, turns: [...p.turns, ...h.turns] }
        : h,
    );
    requestAnimationFrame(() => {
      if (scroller.isConnected)
        scroller.scrollTop = top + scroller.scrollHeight - height;
    });
  }
  useEffect(() => {
    if (follow.current) bottom.current?.scrollIntoView();
  }, [run, history]);
  useEffect(() => {
    if (modal !== "设置") return;
    let active = true;
    const refresh = () =>
      post("status")
        .then((p) => {
          if (active) connection(p);
        })
        .catch(() => {});
    refresh();
    const timer = setInterval(refresh, 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [modal]);
  useEffect(() => {
    if (modal) {
      dialog.current?.showModal();
      dialog.current
        ?.querySelector<HTMLInputElement>('input:not([type="hidden"])')
        ?.focus();
    } else dialog.current?.close();
  }, [modal]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.theme = theme;
  }, [theme]);
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (!modal && (e.ctrlKey || e.metaKey)) {
        if (e.key.toLowerCase() === "k") {
          e.preventDefault();
          M("搜索");
        }
        if (e.shiftKey && e.key.toLowerCase() === "o") {
          e.preventDefault();
          select(cwd);
        }
      }
      if (e.key === "Escape" && !modal) {
        if (right) T(false);
        else if (narrow) S(false);
      }
    }
    function unload(e: BeforeUnloadEvent) {
      if (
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
  }, [modal, right, cwd, drafts, extraMap, narrow]);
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
  async function action(op: string, value?: string) {
    if (busy) return;
    const at = view.current;
    U(true);
    E("");
    try {
      const sending = op === "send" || op === "steer";
      const out = await writeAction({
        files: sending ? await encodeFiles(extras.files) : undefined,
        skill: sending ? extras.skill?.id : undefined,
        threadId: id || retry?.threadId,
        retry: retry?.retry,
        turnId: run?.turnId,
        cwd,
        op,
        text: value,
        model: model || undefined,
        effort: effort || undefined,
      });
      if (out.retry) {
        retain((old) => ({
          ...old,
          [key]: { threadId: out.threadId, retry: out.retry },
        }));
        throw Error(out.failure);
      }
      if (retry) discardRetry();
      if (at === view.current && out.threadId && out.threadId !== id)
        select(cwd, out.threadId);
      if (out.failure) {
        B((old) => ({
          ...old,
          [key]: old[key] === value ? "" : old[key],
          [out.threadId]: value || "",
        }));
        setMap((old) => ({ ...old, [key]: {}, [out.threadId]: extras }));
        throw Error(out.failure);
      }
      if (sending) update({});
      if (op === "send" || op === "steer")
        B((old) => ({ ...old, [key]: old[key] === value ? "" : old[key] }));
      if (at === view.current && op.includes("archive")) select(cwd);
      M("");
      reload();
    } catch (e) {
      if (id && e instanceof Error && e.message === "线程由其他客户端占用") {
        setOccupied((old) => [...new Set([...old, id])]);
        if (at === view.current) M("");
      } else fail(e as Error);
    } finally {
      U(false);
    }
  }
  const paths = [
    ...new Set([
      ...projects.filter((p) => p.pinned).map((p) => p.cwd),
      ...list.map((t) => t.cwd),
      ...projects.map((p) => p.cwd),
    ]),
  ] as string[];
  const registration = projects.find((p) => p.cwd === cwd);
  const registered = !!registration?.available;
  const row = (t: Thread) => (
    <button
      className={"thread " + (id === t.id ? "active" : "")}
      key={t.id}
      onClick={() => select(t.cwd, t.id)}
    >
      <span>{label(t)}</span>
      <small>
        {requests.some((q) => q.params.threadId === t.id)
          ? "待处理"
          : runs[t.id]
            ? "执行中"
            : finished.some((q) => q.threadId === t.id)
              ? "已结束"
              : new Date(t.updatedAt).toLocaleDateString("zh-CN", {
                  month: "numeric",
                  day: "numeric",
                })}
      </small>
    </button>
  );
  const add = () => project("");
  const send = () => {
    if (
      !external &&
      !account.loginRequired &&
      connected &&
      registered &&
      text.trim() &&
      !busy &&
      !current?.archived
    )
      action(run ? "steer" : "send", text);
  };
  return (
    <div className="layout">
      {((left && narrow) || (right && overlay)) && (
        <button
          className="shade"
          tabIndex={-1}
          aria-label="关闭抽屉"
          onClick={() => {
            if (narrow) S(false);
            T(false);
          }}
        />
      )}
      {left && (
        <aside
          data-panel="left"
          aria-label="项目和对话"
          inert={drawer === "right"}
          style={{ width: sizes.left }}
          className={narrow ? "drawer" : ""}
        >
          {handle("left")}
          <div className="bar">
            <b className="brand">
              <CodeXml /> Codex
            </b>
            <button title="收起侧栏" onClick={() => S(false)}>
              <PanelLeft />
            </button>
          </div>
          <button onClick={() => select(cwd)}>
            <SquarePen />
            新对话
          </button>
          <button onClick={() => M("搜索")}>
            <Search />
            搜索对话<small>Ctrl K</small>
          </button>
          <div className="bar">
            <small>{archive ? "已归档" : "项目"}</small>
            <button title="添加项目" onClick={add}>
              <FolderPlus />
            </button>
          </div>
          <nav>
            {paths.map((path) => (
              <section key={path}>
                <div className="folder">
                  <button
                    title={path}
                    onClick={() =>
                      Y((old) =>
                        old.includes(path)
                          ? old.filter((v) => v !== path)
                          : [...old, path],
                      )
                    }
                  >
                    {projects.find((p) => p.cwd === path)?.pinned ? (
                      <Pin />
                    ) : (
                      <Folder />
                    )}
                    <span>
                      {base(path)}
                      {paths.some((p) => p !== path && base(p) === base(path))
                        ? " · " + path.split("/").at(-2)
                        : ""}
                    </span>
                  </button>
                  <button title="新建项目对话" onClick={() => select(path)}>
                    <SquarePen />
                  </button>
                </div>
                {!fold.includes(path) &&
                  list.filter((t) => t.cwd === path).map(row)}
              </section>
            ))}
            {cursor && <button onClick={() => more(cursor)}>加载更多</button>}
          </nav>
          <button onClick={() => A(!archive)}>
            <Archive />
            {archive ? "返回最近对话" : "已归档"}
          </button>
          <button onClick={() => M("使用额度")}>
            <Gauge />
            使用额度
          </button>
          <button onClick={() => M("设置")}>
            <Settings />
            设置<small>{account.plan || account.type || "未登录"}</small>
          </button>
        </aside>
      )}
      <main inert={!!drawer} className={id ? "" : "welcome"}>
        <header>
          {!left && (
            <button
              title="展开侧栏"
              data-opener="left"
              onClick={() => {
                if (narrow) T(false);
                S(true);
              }}
            >
              <PanelLeft />
            </button>
          )}
          {cwd && (
            <span className="crumb" title={cwd}>
              {base(cwd)}　/
            </span>
          )}
          <strong>{title}</strong>
          {id && (
            <button title="对话操作" onClick={() => M("对话操作")}>
              <MoreHorizontal />
            </button>
          )}
          <small
            title={profile.username + " · 会话和执行在本机，推理需要联网"}
            role="status"
          >
            <Monitor />
            {connected
              ? "Local"
              : status.attempt === -1
                ? "连接失败，请重启服务"
                : "正在重连"}
          </small>
          {requests.length > 0 && (
            <button
              className="attention"
              onClick={() => {
                const q =
                  requests.find((q) => q.params.threadId !== id) ?? requests[0];
                const run = runs[q.params.threadId];
                if (run && run.threadId !== id) select(run.cwd, run.threadId);
              }}
            >
              {requests.length} 待处理
            </button>
          )}
          {!requests.length && finished.length > 0 && (
            <button
              className="attention"
              onClick={() => select(finished[0].cwd, finished[0].threadId)}
            >
              {finished.length} 已结束
            </button>
          )}
          <button onClick={reload} title="刷新">
            <RefreshCw />
          </button>
          <button
            title="变更"
            data-opener="right"
            aria-expanded={right}
            onClick={() => {
              if (narrow) S(false);
              T(!right);
            }}
          >
            <PanelRight />
          </button>
        </header>
        {error && (
          <div className="error" role="alert">
            {error}
            <button title="关闭提示" onClick={() => E("")}>
              <X />
            </button>
          </div>
        )}
        <div
          className="scroll"
          ref={scroll}
          onScroll={(e) => {
            const v = e.currentTarget;
            follow.current = v.scrollTop + v.clientHeight > v.scrollHeight - 80;
            showJump(!follow.current);
            if (follow.current) count(0);
          }}
        >
          <div className="column">
            {!id ? (
              <div className="empty">
                <h1>今天想做什么？</h1>
                <button
                  onClick={() =>
                    cwd && !registered
                      ? project(cwd)
                      : paths.length
                        ? M("选择项目")
                        : add()
                  }
                >
                  {cwd && !registered ? "确认项目 · " : ""}
                  {base(cwd) || "选择项目"}
                  <ChevronDown />
                </button>
              </div>
            ) : (
              <>
                {history.nextCursor && (
                  <button onClick={() => earlier().catch(fail)}>
                    查看更早的消息
                  </button>
                )}
                <Timeline
                  key={id}
                  turns={history.turns}
                  active={run?.turnId}
                  scroll={scroll}
                  follow={follow}
                />
                {run?.items.map((i: any) => (
                  <Item item={i} key={i.id} />
                ))}
                {run && (
                  <small role="status">
                    {requests.some((q) => q.params.threadId === id)
                      ? "等待处理"
                      : "正在执行…"}{" "}
                    · {run.sandbox === "readOnly" ? "只读沙箱" : "工作区沙箱"} ·{" "}
                    {run.policy}
                  </small>
                )}
              </>
            )}
            <div ref={bottom} />
          </div>
        </div>
        <div className="column compose">
          {jump && id && (
            <button
              className="latest"
              onClick={() => {
                follow.current = true;
                bottom.current?.scrollIntoView();
              }}
            >
              <ChevronDown />
              跳至最新{unread > 0 ? " · " + unread : ""}
            </button>
          )}
          {retry && (
            <div className="bar">
              <small>首轮未发送 · 10 分钟内可在原线程重试</small>
              <button onClick={discardRetry}>改为新建</button>
            </div>
          )}
          {registration && !registered && (
            <button className="error" onClick={() => project(cwd)}>
              项目目录已失效 · 当前只读，点击重新确认
            </button>
          )}
          {locked && !inProgress && (
            <div role="status">
              其他客户端占用 · 当前只读
              <button
                onClick={() => {
                  setOccupied((old) => old.filter((t) => t !== id));
                  reload();
                  E("");
                }}
              >
                已释放，刷新后重试
              </button>
            </div>
          )}
          {inProgress && (
            <small role="status">原生轮次进行中或状态待核对 · 当前只读</small>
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
          <Plan steps={run?.plan} />
          {current?.archived ? (
            <button disabled={external} onClick={() => action("unarchive")}>
              恢复归档
            </button>
          ) : (
            <>
              {account.loginRequired && (
                <small>
                  请在本机终端运行 codex login，登录后刷新。历史仍可查看。
                </small>
              )}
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
                        E,
                      );
                  }
                }}
              >
                <Chips {...{ extras, update, busy }} />
                <textarea
                  onPaste={(e) => {
                    if (e.clipboardData.files.length) {
                      e.preventDefault();
                      if (!busy)
                        attach(
                          extras,
                          Array.from(e.clipboardData.files),
                          update,
                          E,
                        );
                    }
                  }}
                  aria-label="消息"
                  rows={2}
                  value={text}
                  placeholder={
                    run ? "追加指导…" : "向 Codex 提问，或描述一项任务"
                  }
                  onChange={(e) => edit(e.target.value)}
                  onKeyDown={(e) => {
                    if (
                      e.key === "Enter" &&
                      !e.shiftKey &&
                      !e.nativeEvent.isComposing
                    ) {
                      e.preventDefault();
                      send();
                    }
                  }}
                />
                <footer>
                  <Picker
                    {...{ extras, update, busy }}
                    fail={E}
                    open={() =>
                      registered ? M("Skills 与 MCP") : E("请先确认项目目录")
                    }
                  />
                  <select
                    aria-label="模型"
                    disabled={!!run || busy}
                    value={model}
                    onChange={(e) => {
                      G(e.target.value);
                      J("");
                    }}
                  >
                    <option value="">
                      {models.length ? "默认模型" : "CLI 默认"}
                    </option>
                    {models.map((m) => (
                      <option key={m.model} value={m.model}>
                        {m.label}
                        {!m.images ? " · 仅文本" : ""}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="推理强度"
                    disabled={!!run || busy}
                    value={effort}
                    onChange={(e) => J(e.target.value)}
                  >
                    <option value="">推理强度</option>
                    {models
                      .find((m) => (model ? m.model === model : m.default))
                      ?.efforts.map((s: string) => (
                        <option key={s}>{s}</option>
                      ))}
                  </select>
                  {run && (
                    <button title="停止" onClick={() => action("interrupt")}>
                      <Square />
                    </button>
                  )}
                  <button
                    className="solid round"
                    title={retry ? "重试" : run ? "追加指导" : "发送"}
                    disabled={
                      external ||
                      account.loginRequired ||
                      !connected ||
                      busy ||
                      !text.trim() ||
                      !registered
                    }
                    onClick={send}
                  >
                    <ArrowUp />
                  </button>
                </footer>
              </div>
              <footer>
                <button
                  onClick={() =>
                    id ? (registered ? M("设置") : project(cwd)) : M("选择项目")
                  }
                >
                  <Folder />
                  {!registered && cwd ? "确认项目 · " : ""}
                  {base(cwd) || "选择项目"}
                  <ChevronDown />
                </button>
                <Usage usage={run?.usage ?? history.usage} />
              </footer>
            </>
          )}
        </div>
      </main>
      {right && (
        <aside
          data-panel="right"
          aria-label="文件和变更"
          style={{ width: sizes.right }}
          className={"right " + (overlay ? "drawer" : "")}
        >
          {handle("right")}
          <div className="bar">
            {["本轮变更", "Git", "文件"].map((t) => (
              <button
                key={t}
                className={tab === t ? "active" : ""}
                onClick={() => setTab(t)}
              >
                {t}
              </button>
            ))}
            <button title="关闭变更面板" onClick={() => T(false)}>
              <X />
            </button>
          </div>
          <nav>
            {tab !== "本轮变更" ? (
              registered ? (
                tab === "Git" ? (
                  <Git key={cwd} cwd={cwd} />
                ) : (
                  <Files key={cwd} cwd={cwd} />
                )
              ) : (
                <button onClick={() => (cwd ? project(cwd) : M("选择项目"))}>
                  选择并确认项目
                </button>
              )
            ) : run?.diff ? (
              <Diff text={run.diff} />
            ) : !changes.length ? (
              <small>本轮未报告文件变更</small>
            ) : (
              changes.map((i: any) => <Item key={i.id} item={i} />)
            )}
          </nav>
        </aside>
      )}
      <dialog
        aria-label={modal}
        ref={dialog}
        onClose={() => {
          M("");
        }}
      >
        <div className="bar">
          <b>{modal}</b>
          <button title="关闭" onClick={() => M("")}>
            <X />
          </button>
        </div>
        {error && modal && (
          <div className="error" role="alert">
            {error}
            <button title="关闭提示" onClick={() => E("")}>
              <X />
            </button>
          </div>
        )}
        {modal === "添加项目" && (
          <AddProject
            initial={pendingPath}
            finish={(path, rows) => {
              P(rows);
              if (!id || cwd !== path) select(path);
              else M("");
            }}
          />
        )}
        {modal === "使用额度" && <Quota />}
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
              aria-label="标题"
              name="title"
              autoFocus
              defaultValue={title}
              maxLength={256}
              required
            />
            <button disabled={busy} className="solid">
              保存标题
            </button>
          </form>
        )}
        {modal === "Skills 与 MCP" && (
          <Integrations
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
            paths={paths}
            choose={select}
            settings={() => M("设置")}
            archived={archive}
          />
        )}
        {modal === "对话操作" && (
          <>
            <button disabled={!!run || external} onClick={() => M("重命名")}>
              重命名
            </button>
            <button disabled={!!run || external} onClick={() => action("fork")}>
              从末尾创建分支
            </button>
            <button
              disabled={!!run || external}
              onClick={() =>
                action(current?.archived ? "unarchive" : "archive")
              }
            >
              {current?.archived ? "恢复归档" : "归档"}
            </button>
          </>
        )}
        {modal === "选择项目" && (
          <>
            {paths.map((path) => (
              <button
                key={path}
                onClick={() =>
                  projects.some((p) => p.cwd === path && p.available)
                    ? select(path)
                    : project(path)
                }
              >
                {path}
              </button>
            ))}
            <button onClick={add}>
              <FolderPlus />
              添加项目
            </button>
          </>
        )}
        {modal === "设置" && (
          <>
            <p>
              外观{" "}
              <select value={theme} onChange={(e) => setTheme(e.target.value)}>
                <option value="system">跟随系统</option>
                <option value="light">浅色</option>
                <option value="dark">深色</option>
              </select>
            </p>
            <p>
              Codex CLI ·{" "}
              {account.type ||
                (account.unavailable
                  ? "状态暂不可用"
                  : account.loginRequired
                    ? "请在终端登录"
                    : "本地提供商")}{" "}
              {account.plan}
            </p>
            {!models.length && <p>模型目录暂不可用。发送时将沿用 CLI 配置。</p>}
            <button onClick={() => M("使用额度")}>
              <Gauge />
              查看使用额度
            </button>
            <DesktopSettings />
            <button onClick={() => post("logout").finally(lock)}>
              <Lock />
              锁定并断开
            </button>{" "}
            <details className="settings-group">
              <summary>
                本机诊断
                {profile.widePermissions && (
                  <small className="warning">请核对目录权限</small>
                )}
                <ChevronDown />
              </summary>
              <p>
                {profile.username} · UID {profile.uid}
              </p>
              {profile.widePermissions && (
                <p className="warning">
                  CODEX_HOME
                  允许组或其他用户的部分访问。请核对系统权限和父目录；应用未改动原目录权限。
                </p>
              )}
              <p>
                Codex CLI {status.version} ·{" "}
                {connected
                  ? "已连接"
                  : status.attempt === -1
                    ? "恢复失败，请重启服务"
                    : "正在重新连接"}{" "}
                · 进程代次 {status.generation}
              </p>
              <p>
                运行中 {Object.keys(runs).length} · 等待处理 {requests.length}
              </p>
              <p>
                在途请求 {status.pending ?? 0} · 重连{" "}
                {Math.max(0, status.generation - 1)} 次 · 可选模型{" "}
                {models.length}
              </p>
              <p>
                最近同步{" "}
                {status.lastSync
                  ? new Date(status.lastSync).toLocaleString("zh-CN")
                  : "暂无"}{" "}
                · 最近异常 {status.failure || "无"}
              </p>
            </details>
            <details className="settings-group">
              <summary>
                已授权项目 · {projects.length}
                <ChevronDown />
              </summary>
              {!projects.length && (
                <p>在侧栏添加项目后，可在这里调整顺序或移除授权。</p>
              )}
              {projects.map((p) => (
                <div key={p.cwd}>
                  {p.cwd}
                  {!p.available && <small>目录已失效</small>}
                  <footer>
                    {["pin", "up", "down", "remove"].map((op, i) => (
                      <button key={op} onClick={() => project(p.cwd, op)}>
                        {
                          [
                            p.pinned ? "取消固定" : "固定",
                            "上移",
                            "下移",
                            "移除",
                          ][i]
                        }
                      </button>
                    ))}
                  </footer>
                </div>
              ))}
            </details>
          </>
        )}
      </dialog>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<Gate />);
