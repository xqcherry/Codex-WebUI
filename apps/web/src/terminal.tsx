import { createIssue } from "./issue";
import { recoverRead } from "./recovery";
import { IssueView, useIssue } from "./issue-view";
import { useLocale } from "./i18n";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import "@xterm/xterm/css/xterm.css";
import {
  ChevronDown,
  Maximize2,
  Minimize2,
  Columns2,
  Plus,
  Trash2,
  Pencil,
  Search,
  Copy,
  Clipboard,
  Brush,
  X,
} from "lucide-react";
import { post } from "./api";
import "./terminal.css";

type Tab = { id: string; name: string; exit?: number };
type Frame = Tab & { offset: number; data: string; reset: boolean };
type View = {
  term: Terminal;
  fit: FitAddon;
  search: SearchAddon;
  exit?: number;
  pending: Promise<void>;
  closing?: boolean;
};

function Pane({
  view,
  active,
  focus,
}: {
  view: View;
  active: boolean;
  focus: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = host.current!;
    if (!view.term.element) view.term.open(el);
    else el.append(view.term.element);
    const observer = new ResizeObserver(() => {
      if (el.clientWidth && el.clientHeight) view.fit.fit();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [view]);
  useEffect(() => {
    if (active) view.term.focus();
  }, [view, active]);
  return (
    <div
      ref={host}
      className="pty-pane"
      data-active={active}
      onFocus={focus}
      onPointerDown={focus}
    />
  );
}

export default function ShellPanel({
  cwd,
  hide,
}: {
  cwd: string;
  hide: () => void;
}) {
  const { t: tr } = useLocale();
  const [tabs, setTabs] = useState<Tab[]>([]),
    [selected, select] = useState(""),
    [pair, split] = useState(false);
  const [height, resize] = useState(280),
    [max, maximize] = useState(false),
    [busy, setBusy] = useState(false);
  const [tool, edit] = useState<"rename" | "search" | "close">(),
    [error, warn] = useIssue(cwd);
  const [readIssue, reportRead, recovered] = useIssue(cwd);
  const cursors = useRef<Record<string, number>>(undefined);
  const paused = useRef(false);
  const views = useRef(new Map<string, View>());
  const active = tabs.find((t) => t.id === selected) ?? tabs[0];
  const [clipboardIssue, reportClipboard] = useIssue(cwd);
  const transfer = useRef(0);
  useLayoutEffect(() => {
    edit(undefined);
    reportClipboard();
    // A delayed clipboard grant must never write into a background terminal.
    return () => {
      transfer.current++;
    };
  }, [active?.id, reportClipboard]);
  async function clipboard(view: View, op: "copy" | "paste") {
    const request = ++transfer.current;
    const { term } = view;
    reportClipboard();
    try {
      if (op === "copy") {
        if (!term.hasSelection()) return reportClipboard("请先选择终端文字");
        await navigator.clipboard.writeText(term.getSelection());
      } else {
        const writable = () =>
          !paused.current && !view.closing && view.exit === undefined;
        if (!writable()) return;
        const text = await navigator.clipboard.readText();
        if (request === transfer.current && writable()) term.paste(text);
      }
    } catch {
      if (request === transfer.current)
        reportClipboard(
          createIssue(
            op === "copy"
              ? "operation.clipboardWrite"
              : "operation.clipboardRead",
          ),
        );
    }
  }
  const action = (op: string, args: object) =>
    post("terminal", { cwd, op, ...args });
  const report = (e: unknown) => warn(e);
  useEffect(() => {
    const pool = views.current;
    return () => {
      pool.forEach((v) => v.term.dispose());
      pool.clear();
      cursors.current = undefined;
    };
  }, [cwd]);
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal,
      pool = views.current;
    function create(id: string) {
      const term = new Terminal({
        cursorBlink: true,
        fontSize: 13,
        scrollback: 5000,
        fontFamily: '"SFMono-Regular",Consolas,monospace',
        theme: { background: "#17191e", foreground: "#e2e5eb" },
      });
      const fit = new FitAddon(),
        search = new SearchAddon();
      term.loadAddon(fit);
      term.loadAddon(search);
      const view: View = {
        term,
        fit,
        search,
        pending: Promise.resolve(),
      };
      function enqueue(op: string, params: object) {
        if (view.closing || paused.current) return;
        view.pending = view.pending
          .then(async () => {
            if (
              !paused.current &&
              pool.get(id) === view &&
              view.exit === undefined
            )
              await action(op, { id, ...params });
          })
          .catch(report);
      }
      term.onResize(({ cols, rows }) =>
        enqueue("resize", {
          cols: Math.min(500, cols),
          rows: Math.min(250, rows),
        }),
      );
      term.onData((data) => {
        for (let i = 0; i < data.length; i += 32000)
          enqueue("write", { data: data.slice(i, i + 32000) });
      });
      term.attachCustomKeyEventHandler((e) => {
        if (e.ctrlKey && e.code === "Backquote") return false;
        if (!e.ctrlKey || !e.shiftKey || e.type !== "keydown") return true;
        if (e.code === "KeyF") {
          e.preventDefault();
          edit("search");
          return false;
        }
        if (e.code === "KeyC" && term.hasSelection()) {
          e.preventDefault();
          void clipboard(view, "copy");
          return false;
        }
        if (e.code === "KeyV") {
          e.preventDefault();
          void clipboard(view, "paste");
          return false;
        }
        return true;
      });
      pool.set(id, view);
      return view;
    }
    async function read() {
      while (!signal.aborted) {
        try {
          const frames: Frame[] = await recoverRead(
            () =>
              post("terminal/read", { cwd, cursors: cursors.current }, signal),
            signal,
            (issue) => {
              paused.current = !!issue;
              reportRead(issue);
            },
          );
          if (signal.aborted) return;
          for (const [id, v] of pool)
            if (!frames.some((f) => f.id === id)) {
              v.term.dispose();
              pool.delete(id);
            }
          cursors.current = {};
          for (const f of frames) {
            const v = pool.get(f.id) ?? create(f.id);
            if (f.reset) {
              v.term.reset();
              v.term.writeln(tr("… 较早输出已截断 …"));
            }
            if (f.data) v.term.write(f.data);
            cursors.current[f.id] = f.offset;
            v.exit = f.exit;
          }
          const meta = frames.map(({ id, name, exit }) => ({ id, name, exit }));
          setTabs((old) =>
            JSON.stringify(old) === JSON.stringify(meta) ? old : meta,
          );
        } catch (e) {
          if (signal.aborted) return;
          paused.current = true;
          reportRead(e);
          return;
        }
      }
    }
    void read();
    return () => controller.abort();
  }, [cwd, recovered]);
  const view = active && views.current.get(active.id);
  async function open() {
    if (busy) return;
    setBusy(true);
    try {
      const { id } = await action("open", { cols: 80, rows: 24 });
      select(id);
      edit(undefined);
      warn("");
    } catch (e) {
      report(e as Error);
    } finally {
      setBusy(false);
    }
  }
  const visible = active
    ? pair
      ? [active, ...tabs.filter((t) => t !== active)]
          .slice(0, 2)
          .sort((a, b) => tabs.indexOf(a) - tabs.indexOf(b))
      : [active]
    : [];
  return (
    <section
      className={"shell-panel" + (max ? " full" : "")}
      aria-label={tr("项目终端")}
      style={{ height }}
    >
      {!max && (
        <div
          className="shell-divider"
          role="separator"
          aria-label={tr("终端高度")}
          aria-orientation="horizontal"
          tabIndex={0}
          onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId))
              resize(Math.max(140, innerHeight - e.clientY));
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowUp" || e.key === "ArrowDown")
              resize((h) =>
                Math.max(140, h + (e.key === "ArrowUp" ? 20 : -20)),
              );
          }}
        />
      )}
      <div className="shell-tools">
        <strong>{tr("终端")}</strong>
        <div className="shell-tabs">
          {tabs.map((t) => (
            <button
              key={t.id}
              aria-pressed={t === active}
              onClick={() => {
                select(t.id);
                edit(undefined);
                views.current.get(t.id)?.term.focus();
              }}
            >
              {t.name}
              {t.exit !== undefined ? tr(" · 退出 ") + t.exit : ""}
            </button>
          ))}
        </div>
        <button
          title={tr("新建终端")}
          disabled={busy || !!readIssue}
          onClick={open}
        >
          <Plus />
        </button>
        <button
          title={tr("终端分屏")}
          aria-pressed={pair}
          disabled={tabs.length < 2}
          onClick={() => split(!pair)}
        >
          <Columns2 />
        </button>
        <button
          title={tr("搜索终端")}
          disabled={!view}
          onClick={() => edit("search")}
        >
          <Search />
        </button>
        <button
          title={tr("重命名终端")}
          disabled={!view}
          onClick={() => edit("rename")}
        >
          <Pencil />
        </button>
        <button
          title={tr("复制终端选区")}
          disabled={!view}
          onClick={() => view && void clipboard(view, "copy")}
        >
          <Copy />
        </button>
        <button
          title={tr("粘贴到终端")}
          disabled={!view || !!readIssue || view.exit !== undefined}
          onClick={() => view && void clipboard(view, "paste")}
        >
          <Clipboard />
        </button>
        <button
          title={tr("清空终端显示")}
          disabled={!view}
          onClick={() => view?.term.clear()}
        >
          <Brush />
        </button>
        <button
          title={tr("结束终端")}
          disabled={!view}
          onClick={() => edit("close")}
        >
          <Trash2 />
        </button>
        <button
          title={max ? tr("还原终端") : tr("最大化终端")}
          onClick={() => maximize(!max)}
        >
          {max ? <Minimize2 /> : <Maximize2 />}
        </button>
        <button title={tr("隐藏终端")} onClick={hide}>
          <ChevronDown />
        </button>
      </div>
      <IssueView issue={readIssue} />
      {(clipboardIssue || error) && (
        <IssueView issue={clipboardIssue || error}>
          <button
            title={tr("关闭终端提示")}
            onClick={() => (clipboardIssue ? reportClipboard() : warn())}
          >
            <X />
          </button>
        </IssueView>
      )}
      {tool && active && (
        <form
          key={tool + active.id}
          onSubmit={async (e) => {
            e.preventDefault();
            const name = String(
              new FormData(e.currentTarget).get("value") ?? "",
            ).trim();
            if (tool === "search") {
              if (name) view?.search.findNext(name);
              return;
            }
            if (view?.closing) return;
            if (tool === "close" && view) {
              view.closing = true;
              await view.pending;
            }
            action(tool, {
              id: active.id,
              ...(tool === "rename" ? { name } : {}),
            })
              .then(() => edit(undefined))
              .catch((e) => {
                if (view) view.closing = false;
                report(e);
              });
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") edit(undefined);
          }}
        >
          {tool === "close" ? (
            <span>
              {tr("结束")} {active.name} {tr("及其运行中的进程？")}
            </span>
          ) : (
            <input
              autoFocus
              name="value"
              required
              maxLength={tool === "rename" ? 60 : 256}
              aria-label={
                tool === "rename" ? tr("终端名称") : tr("搜索终端输出")
              }
              defaultValue={tool === "rename" ? active.name : ""}
            />
          )}
          <button>
            {tool === "search"
              ? tr("下一个")
              : tool === "rename"
                ? tr("保存")
                : tr("确认结束")}
          </button>
          <button type="button" onClick={() => edit(undefined)}>
            {tr("取消")}
          </button>
        </form>
      )}
      <div className="shell-panes">
        {visible.map((t) => (
          <Pane
            key={t.id}
            view={views.current.get(t.id)!}
            active={active === t}
            focus={() => select(t.id)}
          />
        ))}
        {!active && (
          <button disabled={busy || !!readIssue} onClick={open}>
            {tr("在当前项目新建终端")}
          </button>
        )}
      </div>
    </section>
  );
}
