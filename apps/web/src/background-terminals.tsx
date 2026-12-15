import { useEffect, useState } from "react";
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
type Confirmation = { version: string; terminal?: Terminal; count: number };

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
  const [error, fail] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<Confirmation>();
  const [revision, refresh] = useState(0);
  useEffect(() => {
    if (!connected || busy || confirm) return;
    const controller = new AbortController();
    const { signal } = controller;
    let reading = false;
    function load() {
      if (reading || document.hidden) return;
      reading = true;
      post("background-terminals", { op: "list", threadId, cwd }, signal)
        .then((data) => {
          if (!signal.aborted) {
            show(data);
            fail("");
          }
        })
        .catch((e: Error) => {
          if (!signal.aborted) {
            show(undefined);
            fail(e.message);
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
  }, [threadId, cwd, connected, busy, confirm, revision]);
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
      show(undefined);
      fail((e as Error).message);
      // Keep the failed confirmation visible until explicitly refreshed.
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="defaultsPanel background-terminals-panel">
      <p>{tr("只管理此对话中由 CLI 启动的后台终端，不影响独立终端。")}</p>
      {error && <p role="alert">{tr(error)}</p>}
      {!connected && <p role="status">{tr("当前未连接 CLI。")}</p>}
      {confirm ? (
        <>
          <strong>
            {confirm.terminal
              ? tr("确认结束此后台终端")
              : tr("确认结束当前对话的全部后台终端")}
          </strong>
          {confirm.terminal ? (
            <code>{confirm.terminal.command}</code>
          ) : (
            <p>
              {tr("当前列出的后台终端数")}：{confirm.count}
            </p>
          )}
          <button
            className="solid"
            disabled={busy || !!error || !connected}
            onClick={run}
          >
            {tr("确认结束")}
          </button>
          <button
            disabled={busy}
            onClick={() => {
              setConfirm(undefined);
              fail("");
              refresh((n) => n + 1);
            }}
          >
            {tr(error ? "重新读取" : "取消")}
          </button>
        </>
      ) : (
        <>
          {view ? (
            !view.loaded ? (
              <p role="status">{tr("此对话未在本机 CLI 中加载。")}</p>
            ) : !count ? (
              <p role="status">{tr("当前对话没有运行中的后台终端。")}</p>
            ) : (
              <>
                <button
                  className={stop ? "solid" : undefined}
                  disabled={!connected || busy}
                  onClick={() => setConfirm({ count, version: view.version })}
                >
                  {tr("结束全部后台终端")}
                </button>
                {view.terminals.map((terminal) => (
                  <div
                    className="background-terminal-row"
                    key={terminal.processId}
                  >
                    <strong>{terminal.command}</strong>
                    <code>{terminal.cwd}</code>
                    {terminal.output ? (
                      <pre>{terminal.output}</pre>
                    ) : (
                      <small>{tr("原生清单未返回此终端的输出。")}</small>
                    )}
                    <button
                      disabled={!connected || busy}
                      onClick={() =>
                        setConfirm({ count, version: view.version, terminal })
                      }
                    >
                      {tr("结束此后台终端")}
                    </button>
                  </div>
                ))}
              </>
            )
          ) : (
            connected &&
            !error && <p role="status">{tr("正在读取后台终端…")}</p>
          )}
          <button
            disabled={!connected || busy}
            onClick={() => refresh((n) => n + 1)}
          >
            {tr("重新读取")}
          </button>
        </>
      )}
    </section>
  );
}
