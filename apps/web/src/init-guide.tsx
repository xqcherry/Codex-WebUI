import { ToolSteps } from "./tool-panel";
import { useEffect, useState } from "react";
import { post } from "./api";
import { useLocale } from "./i18n";

type View = {
  path: string;
  exists?: boolean;
  overridden?: boolean;
  markdown?: string;
  expected?: string;
};
export function InitGuide({
  cwd,
  threadId,
  busy,
  canStart,
  receipt,
  uncertainty,
  start,
  openThread,
  openInstructions,
}: {
  cwd: string;
  threadId?: string;
  busy: boolean;
  canStart: boolean;
  receipt?: boolean;
  uncertainty?: { threadId?: string };
  start: (reconcile?: boolean) => void;
  openThread: (threadId: string) => void;
  openInstructions: () => void;
}) {
  const { t: tr } = useLocale();
  const [data, show] = useState<View>();
  const [error, fail] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [revision, refresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    post(
      "init-guide",
      threadId ? { op: "preview", cwd, threadId } : { op: "read", cwd },
      controller.signal,
    )
      .then((result) => {
        if (!controller.signal.aborted) show(result);
      })
      .catch((e: Error) => {
        if (!controller.signal.aborted) fail(e.message);
      });
    return () => controller.abort();
  }, [cwd, threadId, revision]);

  async function create() {
    if (!threadId || !data?.expected || saving || saved) return;
    setSaving(true);
    fail("");
    try {
      await post("init-guide", {
        op: "create",
        cwd,
        threadId,
        expected: data.expected,
      });
      setSaved(true);
    } catch (e) {
      fail((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="defaultsPanel init-guide">
      <ToolSteps
        labels={["检查项目", "生成草稿", "预览确认", "创建完成"]}
        step={saved ? 3 : threadId ? 2 : busy || receipt || uncertainty ? 1 : 0}
      />
      {busy && <progress aria-label={tr("正在生成…")} />}
      {data?.path && <code>{data.path}</code>}
      {error && <p role="alert">{tr(error)}</p>}
      {!data && !error && <p role="status">{tr("正在检查项目指令…")}</p>}
      {threadId ? (
        <>
          {data?.markdown && (
            <>
              <p>
                {tr(
                  "这是原生轮次生成的草稿。确认后仅新建 AGENTS.md，不覆盖现有文件",
                )}
              </p>
              <pre className="init-guide-preview">{data.markdown}</pre>
              {!saved && (
                <button className="solid" disabled={saving} onClick={create}>
                  {tr("创建 AGENTS.md")}
                </button>
              )}
            </>
          )}
          {saved && <p role="status">{tr("已创建 AGENTS.md")}</p>}
        </>
      ) : (
        <>
          <p>
            {tr(
              "在同项目的新只读对话中生成 AGENTS.md 草稿，不发送原对话的草稿或附件",
            )}
          </p>
          {data?.exists && (
            <p role="status">{tr("项目已有 AGENTS.md，未修改原文件")}</p>
          )}
          {data?.overridden && (
            <p>{tr("项目已有 AGENTS.override.md，生成不会修改它")}</p>
          )}
          {receipt && (
            <button disabled={busy} onClick={() => start(true)}>
              {tr("核对生成回执")}
            </button>
          )}
          {uncertainty && (
            <>
              <p role="status">{tr("生成结果待核对，未重复提交")}</p>
              {uncertainty.threadId && (
                <button onClick={() => openThread(uncertainty.threadId!)}>
                  {tr("查看可能已启动的会话")}
                </button>
              )}
            </>
          )}
          {!data?.exists && !receipt && !uncertainty && (
            <button
              className="solid"
              disabled={!data || busy || !canStart}
              onClick={() => start()}
            >
              {tr("启动只读生成")}
            </button>
          )}
        </>
      )}
      <footer className="tool-footer">
        <button onClick={openInstructions}>{tr("查看项目指令")}</button>
        {!saved && (
          <button
            disabled={saving || busy}
            onClick={() => {
              show(undefined);
              fail("");
              refresh((n) => n + 1);
            }}
          >
            {tr("重新读取")}
          </button>
        )}
      </footer>
    </section>
  );
}
