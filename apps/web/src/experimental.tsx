import { ToolSearch, ToolEmpty } from "./tool-panel";
import { useEffect, useState } from "react";
import { post } from "./api";
import { useLocale } from "./i18n";

type Feature = {
  name: string;
  displayName: string | null;
  description: string | null;
  enabled: boolean;
  configured: boolean | null;
  managed: boolean;
};
type View = { path: string; version: string; features: Feature[] };
type Preview = {
  path: string;
  expected: string;
  changes: {
    name: string;
    label: string | null;
    from: boolean;
    enabled: boolean;
  }[];
};

export function ExperimentalSettings({ back }: { back: () => void }) {
  const { t: tr } = useLocale();
  const [view, show] = useState<View>();
  const [query, search] = useState("");
  const [draft, setDraft] = useState<Record<string, boolean>>({});
  const [preview, confirm] = useState<Preview>();
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState("");
  const [saved, notify] = useState(false);
  const [revision, reload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    post("experimental-features", { op: "read" }, signal)
      .then((data: View) => {
        if (!signal.aborted) show(data);
      })
      .catch((e: Error) => {
        if (!signal.aborted) fail(e.message);
      });
    return () => controller.abort();
  }, [revision]);
  const pending = Object.entries(draft).map(([name, enabled]) => ({
    name,
    enabled,
  }));
  function refresh() {
    show(undefined);
    confirm(undefined);
    setDraft({});
    fail("");
    reload((n) => n + 1);
  }
  async function save() {
    if (!view || !pending.length || busy) return;
    setBusy(true);
    fail("");
    notify(false);
    try {
      const result = await post("experimental-features", {
        op: "save",
        version: view.version,
        edits: pending,
        expected: preview?.expected,
      });
      if (!preview) confirm(result);
      else {
        refresh();
        notify(true);
      }
    } catch (e) {
      confirm(undefined);
      fail((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const visible =
    view?.features.filter((row) =>
      [row.name, row.displayName, row.description].some((v) =>
        v?.toLowerCase().includes(query.trim().toLowerCase()),
      ),
    ) ?? [];
  const state = (enabled: boolean) => (enabled ? tr("已启用") : tr("已停用"));
  return (
    <section className="defaultsPanel experimental-panel">
      {error && <div role="alert">{tr(error)}</div>}
      {saved && <p role="status">{tr("实验选项已保存并核对")}</p>}
      {preview ? (
        <>
          <strong>{tr("确认实验选项")}</strong>
          <code>{preview.path}</code>
          <ul>
            {preview.changes.map((change) => (
              <li key={change.name}>
                {change.label ?? change.name}：{state(change.from)} →{" "}
                {state(change.enabled)}
              </li>
            ))}
          </ul>
          <p>
            {tr(
              "修改将写入 CLI 用户配置，不会自动重启服务。某些选项需开启新会话或重启 CLI 才完全生效",
            )}
          </p>
          <button className="solid" disabled={busy} onClick={save}>
            {tr("确认保存")}
          </button>
          <button disabled={busy} onClick={() => confirm(undefined)}>
            {tr("返回编辑")}
          </button>
        </>
      ) : (
        <>
          {view ? (
            <>
              <code>{view.path}</code>
              <p>
                {tr(
                  "这里显示 CLI 原生实验菜单中的选项。终端专用选项只影响 CLI",
                )}
              </p>
              {!view.features.length && (
                <p>{tr("当前 CLI 没有可显示的实验选项")}</p>
              )}
              {!!view.features.length && (
                <ToolSearch
                  aria-label={tr("搜索实验选项")}
                  placeholder={tr("搜索实验选项")}
                  value={query}
                  change={search}
                />
              )}
              {query && !visible.length && (
                <ToolEmpty title={tr("没有匹配的选项")} />
              )}
              {[false, true].map((managed) => {
                const rows = visible.filter((row) => row.managed === managed);
                return rows.length ? (
                  <section key={String(managed)}>
                    <strong>
                      {tr(managed ? "策略管理" : "可调整")} · {rows.length}
                    </strong>
                    {rows.map((row) => (
                      <div
                        className="experimental-row"
                        data-changed={draft[row.name] !== undefined}
                        key={row.name}
                      >
                        <input
                          type="checkbox"
                          aria-label={row.displayName ?? row.name}
                          checked={draft[row.name] ?? row.enabled}
                          disabled={row.managed || busy}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setDraft((old) => {
                              const next = { ...old };
                              if (checked === row.enabled)
                                delete next[row.name];
                              else next[row.name] = checked;
                              return next;
                            });
                            notify(false);
                          }}
                        />
                        <div>
                          <b>{row.displayName ?? row.name}</b>
                          <small>
                            {row.name} · {state(row.enabled)}{" "}
                            {draft[row.name] !== undefined &&
                              " → " + state(draft[row.name])}
                          </small>
                          {row.description && <small>{row.description}</small>}
                          {row.managed && (
                            <small>{tr("此选项由 CLI 策略管理")}</small>
                          )}
                          {row.configured !== null &&
                            row.configured !== row.enabled && (
                              <small>{tr("用户配置与当前生效值不同")}</small>
                            )}
                        </div>
                      </div>
                    ))}
                  </section>
                ) : null;
              })}
              <div className="tool-footer sticky-actions">
                <small>
                  {tr("待保存")} · {pending.length}
                </small>
                <button
                  className="solid"
                  disabled={busy || !pending.length}
                  onClick={save}
                >
                  {tr("预览更改")}
                </button>
              </div>
            </>
          ) : (
            !error && <p role="status">{tr("正在读取 CLI 实验选项…")}</p>
          )}
          <button
            disabled={busy}
            onClick={() => {
              notify(false);
              refresh();
            }}
          >
            {tr("重新读取")}
          </button>
          <button disabled={busy} onClick={back}>
            {tr("返回设置")}
          </button>
        </>
      )}
    </section>
  );
}
