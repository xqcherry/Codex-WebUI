import { AppError, type AppIssue } from "./issue";
import { IssueView, useIssue } from "./issue-view";
import {
  ArrowUp,
  Square,
  Plus,
  ArrowLeft,
  MessageSquare,
  ChevronRight,
} from "lucide-react";
import { MoreActions } from "./more-actions";
import { ChatInput, Transcript } from "./conversation-pane";
import { useEffect, useRef, useState } from "react";
import { post } from "./api";
import { attach, Chips, encodeFiles } from "./attachments";
import { useLocale } from "./i18n";
import { Item } from "./messages";

export type SideDraft = {
  text: string;
  files?: File[];
  auto?: boolean;
  key?: string;
};
export const emptySideDraft: SideDraft = { text: "" };
type SideTurn = {
  key: string;
  text: string;
  attachments: string[];
  answer: string;
  issue?: AppIssue;
  status: "starting" | "running" | "completed" | "interrupted" | "failed";
};
type Snapshot = {
  turns: SideTurn[];
  busy: boolean;
  canStop: boolean;
  cursor?: string | null;
};
const empty: Snapshot = { turns: [], busy: false, canStop: false };

function SidePanel({
  parentId,
  cwd,
  model,
  effort,
  draft,
  update,
  close,
  savedId,
  deleted,
}: {
  parentId: string;
  cwd: string;
  model?: string;
  effort?: string;
  draft: SideDraft;
  update: (change: (draft: SideDraft) => SideDraft) => void;
  close: () => void;
  savedId?: string;
  deleted?: () => void;
}) {
  const { t: tr } = useLocale();
  const [state, show] = useState(empty);
  const [loaded, markLoaded] = useState(false);
  const [pending, waiting] = useState(false);
  const [error, fail] = useIssue();
  const [readError, warn, recovered] = useIssue(parentId);
  const [confirm, ask] = useState(false);
  const [older, loadOlder] = useState<SideTurn[]>([]);
  const [olderCursor, setOlderCursor] = useState<string | null>();
  const [paging, setPaging] = useState(false);
  const [revision, refresh] = useState(0);
  const upload = useRef<HTMLInputElement>(null);
  const working = useRef(false);
  const version = useRef(0);
  function accept(next: Snapshot, statusOnly = false) {
    show((old) =>
      statusOnly ? { ...old, busy: next.busy, canStop: next.canStop } : next,
    );
    update((old) =>
      old.key && next.turns.some((turn) => turn.key === old.key)
        ? emptySideDraft
        : old,
    );
  }

  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    let first = true;
    async function read() {
      const current = version.current;
      let again = false;
      try {
        const next: Snapshot = await post(
          "side",
          { op: "read", parentId, cwd, savedId },
          controller.signal,
          warn,
        );
        if (controller.signal.aborted || current !== version.current) return;
        again = next.busy;
        accept(next);
        if (first) markLoaded(true);
      } catch (e) {
        if (!controller.signal.aborted && current === version.current) {
          warn(e);
          markLoaded(false);
        }
      } finally {
        first = false;
        if (again && !controller.signal.aborted)
          timer = window.setTimeout(read, 650);
      }
    }
    void read();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [parentId, cwd, savedId, revision, recovered]);

  async function send(value = draft) {
    if (working.current || !loaded || state.busy || !value.text.trim()) return;
    working.current = true;
    version.current++;
    waiting(true);
    fail("");
    const key = value.key ?? crypto.randomUUID();
    update((old) => ({ ...old, key, auto: false }));
    try {
      const files = await encodeFiles(value.files);
      const next = await post("side", {
        op: "send",
        parentId,
        cwd,
        model: savedId ? undefined : model,
        effort: savedId ? undefined : effort,
        savedId,
        key,
        text: value.text,
        files,
      });
      accept(next, !!savedId);
    } catch (e) {
      fail(e);
    } finally {
      working.current = false;
      waiting(false);
      refresh((n) => n + 1);
    }
  }

  useEffect(() => {
    if (loaded && !state.busy && draft.auto && draft.text.trim()) void send();
  }, [loaded, state.busy, draft.auto]);

  async function control(op: "stop" | "discard") {
    if (working.current) return;
    working.current = true;
    version.current++;
    waiting(true);
    fail("");
    try {
      accept(await post("side", { op, parentId, cwd, savedId }), !!savedId);
      if (op === "discard") {
        update(() => emptySideDraft);
        ask(false);
        deleted?.();
      }
    } catch (e) {
      fail(e);
    } finally {
      working.current = false;
      waiting(false);
      refresh((n) => n + 1);
    }
  }
  const nextOlder = olderCursor === undefined ? state.cursor : olderCursor;
  async function loadPrevious() {
    if (paging || !savedId || !nextOlder) return;
    setPaging(true);
    fail("");
    try {
      const result: Snapshot = await post("side", {
        op: "read",
        parentId,
        cwd,
        savedId,
        cursor: nextOlder,
      });
      loadOlder((old) => [...result.turns, ...old]);
      setOlderCursor(result.cursor ?? null);
    } catch (e) {
      fail(e);
    } finally {
      setPaging(false);
    }
  }
  const add = (files: File[]) =>
    attach(
      { files: draft.files },
      files,
      ({ files }) => update((old) => ({ ...old, files, key: undefined })),
      fail,
    );
  return (
    <section className="side-panel">
      <div className="chat-heading">
        <button onClick={close}>
          <ArrowLeft size={15} />
          {tr("返回主对话")}
        </button>
        {(savedId || !!state.turns.length) &&
          loaded &&
          !state.busy &&
          !confirm && (
            <MoreActions disabled={pending}>
              <button className="destructive" onClick={() => ask(true)}>
                {tr(savedId ? "删除已保存旁问" : "结束临时旁问")}
              </button>
            </MoreActions>
          )}
      </div>
      {confirm && (
        <div className="session-status-actions">
          <span>
            {tr(
              savedId
                ? "永久删除此旁问，不影响主对话"
                : "结束后会清空此处的旁问和草稿",
            )}
          </span>
          <button disabled={pending} onClick={() => ask(false)}>
            {tr("取消")}
          </button>
          <button disabled={pending} onClick={() => void control("discard")}>
            {tr(savedId ? "确认删除旁问" : "确认结束旁问")}
          </button>
        </div>
      )}
      <Transcript
        thread={savedId ?? parentId}
        label={tr("旁问")}
        className="side-history"
      >
        {loaded && !state.turns.length && !older.length && (
          <div className="chat-empty">
            <MessageSquare size={24} />
            <b>{tr(savedId ? "已保存旁问" : "临时旁问")}</b>
            <span>{tr("旁问引用主对话上下文，不打断主任务")}</span>
          </div>
        )}
        {nextOlder && (
          <button disabled={paging} onClick={() => void loadPrevious()}>
            {tr("加载更早旁问消息")}
          </button>
        )}
        {[...older, ...state.turns]
          .filter(
            (turn, i, all) =>
              all.findLastIndex((row) => row.key === turn.key) === i,
          )
          .map((turn) => (
            <section className="side-turn" key={turn.key}>
              <Item
                item={{
                  type: "userMessage",
                  content: [
                    { type: "text", text: turn.text },
                    ...turn.attachments.map((name) => ({ name })),
                  ],
                }}
              />
              {turn.answer && (
                <Item item={{ type: "agentMessage", text: turn.answer }} />
              )}
              {turn.issue ? (
                <IssueView issue={turn.issue} />
              ) : (
                turn.status !== "completed" && (
                  <small role="status">
                    {tr(
                      turn.status === "failed"
                        ? "旁问未完成"
                        : turn.status === "interrupted"
                          ? "旁问已停止"
                          : turn.status === "starting"
                            ? "正在启动旁问…"
                            : "正在回答旁问…",
                    )}
                  </small>
                )
              )}
            </section>
          ))}
      </Transcript>
      <IssueView issue={readError ?? error} />
      <form
        className="chat-composer"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <ChatInput
          placeholder={tr("旁问消息")}
          aria-label={tr("旁问消息")}
          autoFocus
          maxLength={120000}
          value={draft.text}
          disabled={pending}
          onChange={(e) => {
            const text = e.target.value;
            update((old) => ({ ...old, text, key: undefined, auto: false }));
          }}
          onPaste={(e) => {
            if (e.clipboardData.files.length) {
              e.preventDefault();
              add(Array.from(e.clipboardData.files));
            }
          }}
        />
        <Chips
          extras={{ files: draft.files }}
          update={({ files }) =>
            update((old) => ({ ...old, files, key: undefined }))
          }
          busy={pending}
        />
        <div className="chat-tools">
          <button
            type="button"
            title={tr("添加图片或 UTF-8 文本")}
            aria-label={tr("添加图片或 UTF-8 文本")}
            disabled={pending}
            onClick={() => upload.current?.click()}
          >
            <Plus size={18} />
          </button>
          <input
            hidden
            ref={upload}
            type="file"
            multiple
            disabled={pending}
            onChange={(e) => {
              add(Array.from(e.target.files ?? []));
              e.currentTarget.value = "";
            }}
          />
          <small>
            {tr(savedId ? "保存在主对话下，可稍后继续" : "只读 · 不写入主对话")}
          </small>
          {state.canStop ? (
            <button
              className="solid"
              key="stop"
              type="button"
              aria-label={tr("停止旁问")}
              title={tr("停止旁问")}
              disabled={pending}
              onClick={() => void control("stop")}
            >
              <Square size={14} fill="currentColor" />
            </button>
          ) : (
            <button
              key="send"
              type="submit"
              className="solid"
              aria-label={tr("发送旁问")}
              title={tr("发送旁问")}
              disabled={!loaded || pending || state.busy || !draft.text.trim()}
            >
              <ArrowUp size={18} />
            </button>
          )}
        </div>
      </form>
    </section>
  );
}

type SavedRow = { id: string; title: string; updatedAt: number };
type SavedList = { rows: SavedRow[]; cursor: string | null };

export function SideWorkspace({
  parentId,
  cwd,
  model,
  effort,
  drafts,
  update,
  close,
}: {
  parentId: string;
  cwd: string;
  model?: string;
  effort?: string;
  drafts: Record<string, SideDraft>;
  update: (id: string, change: (draft: SideDraft) => SideDraft) => void;
  close: () => void;
}) {
  const { t: tr } = useLocale();
  const [mode, tab] = useState<"temporary" | "saved">("temporary");
  const [selected, select] = useState("");
  const [rows, showRows] = useState<SavedRow[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, wait] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, fail] = useIssue();
  const [readError, warn, recovered] = useIssue(parentId);
  const [unverified, verify] = useState(false);
  const [revision, refresh] = useState(0);
  const createKey = useRef<string | undefined>(undefined);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    if (mode !== "saved") return;
    const controller = new AbortController();
    wait(true);
    post("side", { op: "listSaved", parentId, cwd }, controller.signal, warn)
      .then((list: SavedList) => {
        if (controller.signal.aborted) return;
        showRows(list.rows);
        setCursor(list.cursor);
      })
      .catch((e: Error) => {
        if (!controller.signal.aborted) warn(e);
      })
      .finally(() => {
        if (!controller.signal.aborted) wait(false);
      });
    return () => controller.abort();
  }, [mode, parentId, cwd, revision, recovered]);

  async function more() {
    if (!cursor || loading) return;
    wait(true);
    fail("");
    try {
      const list: SavedList = await post("side", {
        op: "listSaved",
        parentId,
        cwd,
        cursor,
      });
      showRows((old) => [
        ...new Map([...old, ...list.rows].map((row) => [row.id, row])).values(),
      ]);
      setCursor(list.cursor);
    } catch (e) {
      if (alive.current) fail(e);
    } finally {
      if (alive.current) wait(false);
    }
  }

  async function create() {
    if (creating || unverified) return;
    setCreating(true);
    fail("");
    try {
      const key = (createKey.current ??= crypto.randomUUID());
      const next = await post("side", {
        op: "createSaved",
        parentId,
        cwd,
        key,
        model,
        effort,
      });
      createKey.current = undefined;
      if (alive.current) {
        select(next.id);
        refresh((n) => n + 1);
      }
    } catch (e) {
      if (alive.current) {
        if (e instanceof AppError && e.issue.recovery === "reconcile")
          verify(true);
        fail(e);
        refresh((n) => n + 1);
      }
    } finally {
      if (alive.current) setCreating(false);
    }
  }

  const draftId = mode === "saved" && selected ? "saved:" + selected : parentId;
  return (
    <div className="side-workspace">
      <div className="side-switch">
        <button
          aria-pressed={mode === "temporary"}
          disabled={creating}
          onClick={() => tab("temporary")}
        >
          {tr("临时旁问")}
        </button>
        <button aria-pressed={mode === "saved"} onClick={() => tab("saved")}>
          {tr("已保存旁问")}
        </button>
      </div>
      {mode === "saved" && (
        <section
          className="saved-side-list"
          data-selected={!!selected}
          aria-label={tr("已保存旁问")}
        >
          <div className="session-status-actions">
            <button
              className="solid"
              disabled={creating || unverified || !!readError}
              onClick={() => void create()}
            >
              {tr(creating ? "正在创建附属旁问…" : "新建已保存旁问")}
            </button>
            {selected ? (
              <button
                onClick={() => {
                  select("");
                  refresh((n) => n + 1);
                }}
              >
                {tr("返回旁问列表")}
              </button>
            ) : (
              <button onClick={close}>{tr("返回主对话")}</button>
            )}
          </div>
          {!selected && (
            <>
              {rows.map((row) => (
                <button
                  key={row.id}
                  className="saved-side-item"
                  onClick={() => {
                    fail("");
                    select(row.id);
                  }}
                >
                  <MessageSquare size={16} />
                  <span>{row.title || tr("未提问的旁问")}</span>
                  <ChevronRight size={15} />
                </button>
              ))}
              {!rows.length && !loading && !error && (
                <p>{tr("此对话没有已保存旁问")}</p>
              )}
              {loading && (
                <small role="status">{tr("正在读取附属旁问…")}</small>
              )}
              {cursor && (
                <button disabled={loading} onClick={() => void more()}>
                  {tr("加载更多")}
                </button>
              )}
            </>
          )}
          <IssueView issue={readError ?? error} />
          {unverified && !loading && !readError && (
            <button
              onClick={() => {
                createKey.current = undefined;
                verify(false);
                fail();
              }}
            >
              {tr("已核对旁问列表")}
            </button>
          )}
        </section>
      )}
      {(mode === "temporary" || !!selected) && (
        <SidePanel
          key={draftId}
          parentId={parentId}
          cwd={cwd}
          model={model}
          effort={effort}
          draft={drafts[draftId] ?? emptySideDraft}
          update={(change) => update(draftId, change)}
          close={close}
          savedId={mode === "saved" ? selected : undefined}
          deleted={() => {
            select("");
            refresh((n) => n + 1);
          }}
        />
      )}
    </div>
  );
}
