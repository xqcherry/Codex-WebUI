import {IssueView,useIssue} from "../issue-view";
import { MessageSquare, ChevronRight } from "lucide-react";
import { useEffect, useState, useRef } from "react";
import { post } from "../api";
import { useLocale } from "../i18n";
import type { SideSessions } from "./controller";
import { SidePanel } from "./SidePanel";

type SavedRow = { id: string; title: string; updatedAt: number };
type SavedList = { rows: SavedRow[]; cursor: string | null };

export function SideWorkspace({
  parentId,
  cwd,
  model,
  effort,
  sessions,
  close,
}: {
  parentId: string;
  cwd: string;
  model?: string;
  effort?: string;
  sessions: SideSessions;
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
    post("side", { op: "listSaved", parentId, cwd }, controller.signal)
      .then((list: SavedList) => {
        if (controller.signal.aborted) return;
        showRows(list.rows);
        setCursor(list.cursor);
      })
      .catch((e: Error) => {
        if (!controller.signal.aborted) fail(e);
      })
      .finally(() => {
        if (!controller.signal.aborted) wait(false);
      });
    return () => controller.abort();
  }, [mode, parentId, cwd, revision]);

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
    if (creating) return;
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
        fail(e);
        refresh((n) => n + 1);
      }
    } finally {
      if (alive.current) setCreating(false);
    }
  }

  const session =
    mode === "temporary" || selected
      ? sessions.get({
          parentId,
          cwd,
          savedId: mode === "saved" ? selected : undefined,
        })
      : undefined;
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
              disabled={creating}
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
          {error && (
            <>
              <IssueView issue={error} />
              <button
                disabled={creating || loading}
                onClick={() => {
                  // An uncertain create is reconciled through the list, not repeated.
                  createKey.current = undefined;
                  fail("");
                  refresh((n) => n + 1);
                }}
              >
                {tr("核对旁问列表")}
              </button>
            </>
          )}
        </section>
      )}
      {session && (
        <SidePanel
          key={session.owner}
          session={session}
          model={model}
          effort={effort}
          close={close}
          deleted={() => {
            sessions.forget(session);
            select((old) => (old === session.source.savedId ? "" : old));
            refresh((n) => n + 1);
          }}
        />
      )}
    </div>
  );
}
