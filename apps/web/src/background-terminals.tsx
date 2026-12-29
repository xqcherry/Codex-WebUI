import { IssueView, useIssue } from "./issue-view";
import { ToolEmpty } from "./tool-panel";
import { SquareTerminal } from "lucide-react";
import { useEffect, useState, useRef } from "react";
import { post } from "./api";
import { useLocale } from "./i18n";

type Terminal = {
  processId: string;
  itemId: string;
  command: string;
  cwd: string;
  output?: string;
};
type Snapshot = { loaded: boolean; version: string; terminals: Terminal[] };
type Confirmation = { version: string; terminal?: Terminal };

export function BackgroundTerminalsPanel({
  cwd,
  threadId,
  stop,
  connected,
}: {
  cwd: string;
  threadId: string;
  stop: boolean;
  connected: boolean;
}) {
  const { t: tr } = useLocale();
  const [view, show] = useState<Snapshot>();
  const [error, fail, recovered] = useIssue(threadId);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<Confirmation>();
  const initialStop = useRef(stop);
  useEffect(() => {
    if (!connected || busy || confirm) return;
    const controller = new AbortController();
    const { signal } = controller;
    let reading = false;
    function load() {
      if (reading || document.hidden) return;
      reading = true;
      post("background-terminals", { op: "list", threadId, cwd }, signal, fail)
        .then((data) => {
          if (!signal.aborted) {
            show(data);
            if (initialStop.current && data.loaded && data.terminals.length)
              setConfirm({ version: data.version });
            initialStop.current = false;
            fail("");
          }
        })
        .catch((e: Error) => {
          if (!signal.aborted) {
            clearInterval(timer);
            fail(e);
          }
        })
        .finally(() => {
          reading = false;
        });
    }
    load();
    const timer = setInterval(load, 4000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [threadId, cwd, connected, busy, confirm, recovered]);
  const count = view?.terminals.length ?? 0;
  async function run() {
    if (!confirm || busy || !connected) return;
    setBusy(true);
    fail("");
    try {
      const terminal = confirm.terminal;
      show(
        await post("background-terminals", {
          cwd,
          threadId,
          version: confirm.version,
          ...(terminal
            ? {
                op: "terminate",
                processId: terminal.processId,
                itemId: terminal.itemId,
              }
            : { op: "clean" }),
        }),
      );
      setConfirm(undefined);
    } catch (e) {
      fail(e);
      // Do not resend a stop command. Closing the confirmation resumes the list.
    } finally {
      setBusy(false);
    }
  }
  const rows = confirm?.terminal ? [confirm.terminal] : (view?.terminals ?? []);
  const disabled = busy || !!error || !connected;
  return (
    <section className="background-terminals-panel">
      <header>
        <SquareTerminal aria-hidden />
        <b>
          {confirm
            ? confirm.terminal
              ? tr("确认结束此后台终端")
              : tr("确认结束当前对话的全部后台终端")
            : tr("当前列出的后台终端数")}
          {view?.loaded && " · " + rows.length}
        </b>
      </header>
      <small>{tr("只管理此对话中由 CLI 启动的后台终端，不影响独立终端")}</small>
      <IssueView issue={error} />
      {!connected && <div role="status">{tr("当前未连接 CLI")}</div>}
      {!view || !view.loaded || !count ? (
        connected &&
        (!error || view) && (
          <ToolEmpty
            title={
              !view
                ? tr("正在读取后台终端…")
                : !view.loaded
                  ? tr("此对话未在本机 CLI 中加载")
                  : tr("当前对话没有运行中的后台终端")
            }
          />
        )
      ) : (
        <>
          <div className="tool-body">
            {rows.map((terminal) => (
              <article
                className="background-terminal-row"
                key={terminal.itemId}
              >
                <header>
                  <small>
                    #{terminal.processId} · {terminal.cwd}
                  </small>
                  {!confirm && (
                    <button
                      disabled={disabled}
                      onClick={() =>
                        setConfirm({ version: view.version, terminal })
                      }
                    >
                      {tr("结束此后台终端")}
                    </button>
                  )}
                </header>
                <code>{terminal.command}</code>
                {!confirm &&
                  (terminal.output ? (
                    <pre>{terminal.output}</pre>
                  ) : (
                    <small>{tr("原生清单未返回此终端的输出")}</small>
                  ))}
              </article>
            ))}
          </div>
          <footer className="tool-footer">
            {confirm ? (
              <>
                <button
                  disabled={busy}
                  onClick={() => {
                    setConfirm(undefined);
                    fail("");
                  }}
                >
                  {tr("取消")}
                </button>
                <button className="solid" disabled={disabled} onClick={run}>
                  {tr("确认结束")}
                </button>
              </>
            ) : (
              <button
                disabled={disabled}
                onClick={() => setConfirm({ version: view.version })}
              >
                {tr("结束全部后台终端")}
              </button>
            )}
          </footer>
        </>
      )}
    </section>
  );
}
