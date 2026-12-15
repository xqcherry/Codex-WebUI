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
  status: "starting" | "running" | "completed" | "interrupted" | "failed";
};
type Snapshot = { turns: SideTurn[]; busy: boolean; canStop: boolean };
const empty: Snapshot = { turns: [], busy: false, canStop: false };

export function SidePanel({
  parentId,
  cwd,
  model,
  effort,
  draft,
  update,
  close,
}: {
  parentId: string;
  cwd: string;
  model?: string;
  effort?: string;
  draft: SideDraft;
  update: (change: (draft: SideDraft) => SideDraft) => void;
  close: () => void;
}) {
  const { t: tr } = useLocale();
  const [state, show] = useState(empty);
  const [loaded, markLoaded] = useState(false);
  const [pending, waiting] = useState(false);
  const [error, fail] = useState("");
  const [confirm, ask] = useState(false);
  const [revision, refresh] = useState(0);
  const working = useRef(false);
  const version = useRef(0);
  function accept(next: Snapshot) {
    show(next);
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
          { op: "read", parentId, cwd },
          controller.signal,
        );
        if (controller.signal.aborted || current !== version.current) return;
        again = next.busy;
        accept(next);
        if (first) markLoaded(true);
      } catch (e) {
        if (!controller.signal.aborted && current === version.current) {
          fail((e as Error).message);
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
  }, [parentId, cwd, revision]);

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
        model,
        effort,
        key,
        text: value.text,
        files,
      });
      accept(next);
    } catch (e) {
      fail((e as Error).message);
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
      accept(await post("side", { op, parentId, cwd }));
      if (op === "discard") {
        update(() => emptySideDraft);
        ask(false);
      }
    } catch (e) {
      fail((e as Error).message);
    } finally {
      working.current = false;
      waiting(false);
      refresh((n) => n + 1);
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
    <section className="defaultsPanel side-panel">
      <p>
        {tr(
          "临时旁问引用主对话，在独立只读会话中作答，不接管主任务，也不写入主对话。",
        )}
      </p>
      <div className="session-status-actions">
        <button onClick={close}>{tr("返回主对话")}</button>
        {state.canStop && (
          <button disabled={pending} onClick={() => void control("stop")}>
            {tr("停止旁问")}
          </button>
        )}
        {!!state.turns.length && !state.busy && !confirm && (
          <button disabled={pending} onClick={() => ask(true)}>
            {tr("结束临时旁问")}
          </button>
        )}
      </div>
      {confirm && (
        <div className="session-status-actions">
          <span>{tr("结束后会清空此处的旁问和草稿。")}</span>
          <button disabled={pending} onClick={() => ask(false)}>
            {tr("取消")}
          </button>
          <button disabled={pending} onClick={() => void control("discard")}>
            {tr("确认结束旁问")}
          </button>
        </div>
      )}
      {state.turns.map((turn) => (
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
          {turn.status !== "completed" && (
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
          )}
        </section>
      ))}
      {error && <p role="alert">{tr(error)}</p>}
      {!loaded && (
        <button
          disabled={pending}
          onClick={() => {
            fail("");
            refresh((n) => n + 1);
          }}
        >
          {tr("重新核对")}
        </button>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <textarea
          aria-label={tr("旁问消息")}
          autoFocus
          rows={3}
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
        <div className="session-status-actions">
          <label>
            {tr("添加图片或 UTF-8 文本")}
            <input
              type="file"
              multiple
              disabled={pending}
              onChange={(e) => {
                add(Array.from(e.target.files ?? []));
                e.currentTarget.value = "";
              }}
            />
          </label>
          <button
            className="solid"
            disabled={!loaded || pending || state.busy || !draft.text.trim()}
          >
            {tr("发送旁问")}
          </button>
        </div>
      </form>
    </section>
  );
}
