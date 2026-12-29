import {IssueView} from "../issue-view";
import type {AppIssue} from "../issue";
import { ArrowUp, Square, Plus, ArrowLeft } from "lucide-react";
import {
  useCallback,
  useState,
  useRef,
  useEffect,
  useSyncExternalStore,
} from "react";
import { MoreActions } from "../more-actions";
import { ChatInput } from "../conversation-pane";
import { attach, Chips } from "../attachments";
import { useLocale } from "../i18n";
import { useSubmissions } from "../submission/hooks";
import { SideTranscript } from "./SideTranscript";
import type { SideController } from "./controller";
import type { SideDraft, Options } from "./session";

export function SidePanel({
  session,
  model,
  effort,
  close,
  deleted,
}: Options & {
  session: SideController;
  close: () => void;
  deleted: () => void;
}) {
  const { t: tr } = useLocale();
  const { savedId } = session.source;
  const {
    snapshot: state,
    loaded,
    error,
    controlling,
    paging,
    draft,
    recovery,
  } = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const [row] = useSubmissions(session.store, session.owner);
  const pending = controlling || !!row;
  const update = (change: (old: SideDraft) => SideDraft) =>
    session.patch({ draft: change(session.getSnapshot().draft) });
  const fail = (issue?: AppIssue) => session.patch({ error: issue });
  const loadPrevious = useCallback(() => session.previous(), [session]);
  const upload = useRef<HTMLInputElement>(null);
  useEffect(() => {
    void session.read();
  }, [session]);
  async function control(op: "stop" | "discard") {
    if ((await session.control(op)) && op === "discard") {
      ask(false);
      if (savedId) deleted();
    }
  }
  const [confirm, ask] = useState(false);
  const add = (files: File[]) =>
    attach(
      { files: draft.files },
      files,
      ({ files }) => update((old) => ({ ...old, files })),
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
      <SideTranscript
        source={session.source}
        state={state}
        loaded={loaded}
        paging={paging}
        loadPrevious={loadPrevious}
        row={row}
      />
      <IssueView issue={error} />
      {row?.phase === "queued" && (
        <button disabled={controlling} onClick={() => session.cancel()}>
          {tr("取消等待")}
        </button>
      )}
      {((!loaded && error) ||
        row?.phase === "uncertain" ||
        row?.phase === "accepted") && (
        <button onClick={() => void session.read()}>{tr("核对旁问历史")}</button>
      )}
      {row?.phase === "uncertain" && loaded && (
        <button onClick={() => session.acknowledge()}>
          {tr("已核对历史")}
        </button>
      )}
      {recovery && (
        <div className="session-status-actions">
          <button
            disabled={!!draft.text || !!draft.files?.length}
            onClick={() =>
              session.patch({ draft: recovery, recovery: undefined })
            }
          >
            {tr("恢复原消息")}
          </button>
          <button onClick={() => session.patch({ recovery: undefined })}>
            {tr("放弃原消息")}
          </button>
        </div>
      )}
      <form
        className="chat-composer"
        onSubmit={(e) => {
          e.preventDefault();
          if (!pending && loaded) session.submit(draft, { model, effort });
        }}
      >
        <ChatInput
          placeholder={tr("旁问消息")}
          aria-label={tr("旁问消息")}
          autoFocus
          maxLength={120000}
          value={draft.text}
          disabled={controlling}
          onChange={(e) => {
            const text = e.target.value;
            update((old) => ({ ...old, text }));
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
          update={({ files }) => update((old) => ({ ...old, files }))}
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
            {tr(
              savedId ? "保存在主对话下，可刷新后继续" : "只读 · 不写入主对话",
            )}
          </small>
          {state.canStop ? (
            <button
              className="solid"
              key="stop"
              type="button"
              aria-label={tr("停止旁问")}
              title={tr("停止旁问")}
              disabled={controlling || (!!row && row.phase !== "queued")}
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
              disabled={
                !loaded ||
                pending ||
                !!recovery ||
                state.busy ||
                !draft.text.trim()
              }
            >
              <ArrowUp size={18} />
            </button>
          )}
        </div>
      </form>
    </section>
  );
}
