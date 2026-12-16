import { useEffect, useState } from "react";
import { post } from "./api";
import { useLocale } from "./i18n";

type Keymap = {
  version: string;
  groups: {
    context: string;
    actions: {
      action: string;
      value: string[] | null;
      local: string[] | null;
      locked: boolean;
    }[];
  }[];
};

export function KeymapPanel({ back }: { back?: () => void }) {
  const { t } = useLocale();
  const [data, setData] = useState<Keymap>();
  const [context, setContext] = useState("composer");
  const [action, setAction] = useState("submit");
  const [draft, edit] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [revision, refresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    post("keymap", { op: "read" }, controller.signal)
      .then((value: Keymap) => {
        if (!controller.signal.aborted) setData(value);
      })
      .catch((err: Error) => {
        if (!controller.signal.aborted) setError(err.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [revision]);

  const group = data?.groups.find((group) => group.context === context);
  const row = group?.actions.find((row) => row.action === action);
  const value = draft ?? row?.local?.join("\n") ?? "";
  const lines = value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const reset = () => {
    edit(undefined);
    setError("");
    setNotice("");
  };
  async function save(bindings: string[] | null) {
    if (!data || !row || row.locked || loading || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      setData(
        await post("keymap", {
          op: "save",
          context,
          action,
          bindings,
          version: data.version,
        }),
      );
      edit(undefined);
      setNotice("CLI 快捷键已保存并核对");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const disabled = busy || loading;
  return (
    <section className="defaultsPanel cliKeymap">
      {back && <button onClick={back}>{t("返回设置")}</button>}
      <p>
        {t("在这里修改新开的 CLI 终端会话。浏览器快捷键和当前会话不会改变。")}
      </p>
      {group && row && (
        <>
          <label>
            {t("快捷键场景")}
            <select
              aria-label={t("快捷键场景")}
              value={context}
              disabled={disabled}
              onChange={(event) => {
                const next = data?.groups.find(
                  (group) => group.context === event.target.value,
                );
                if (!next) return;
                setContext(next.context);
                setAction(next.actions[0].action);
                reset();
              }}
            >
              {data?.groups.map((group) => (
                <option key={group.context}>{group.context}</option>
              ))}
            </select>
          </label>
          <label>
            {t("快捷键动作")}
            <select
              aria-label={t("快捷键动作")}
              value={action}
              disabled={disabled}
              onChange={(event) => {
                setAction(event.target.value);
                reset();
              }}
            >
              {group.actions.map((row) => (
                <option key={row.action}>{row.action}</option>
              ))}
            </select>
          </label>
          <p className="keymapValue">
            <code>
              {context}.{action}
            </code>
            {" · "}
            {row.locked
              ? t("该快捷键由其他配置层控制")
              : row.local === null
                ? t("继承全局或内置快捷键")
                : row.local.length === 0
                  ? t("已取消绑定")
                  : t("已配置")}
            {row.value?.length ? (
              <span>
                {" "}
                ·{" "}
                {row.value.map((key, i) => (
                  <kbd key={i + ":" + key}>{key}</kbd>
                ))}
              </span>
            ) : null}
          </p>
          <label className="keymapInput">
            {t("按键绑定（每行一种）")}
            <textarea
              aria-label={t("按键绑定（每行一种）")}
              value={value}
              rows={3}
              maxLength={1296}
              spellCheck={false}
              placeholder="f12&#10;ctrl-x ctrl-s"
              disabled={disabled || row.locked}
              onChange={(event) => {
                edit(event.target.value);
                setNotice("");
                setError("");
              }}
            />
          </label>
          <p className="keymapHint">
            {t(
              "如 ctrl-a、shift-enter 或 ctrl-x ctrl-s；空白输入不会取消绑定。",
            )}
          </p>
          <div className="keymapButtons">
            <button
              className="solid"
              disabled={
                disabled ||
                row.locked ||
                !lines.length ||
                lines.length > 16 ||
                lines.some((line) => line.length > 80) ||
                JSON.stringify(lines) === JSON.stringify(row.local)
              }
              onClick={() => void save(lines)}
            >
              {t("保存绑定")}
            </button>
            <button
              disabled={disabled || row.locked || row.local?.length === 0}
              onClick={() => void save([])}
            >
              {t("取消绑定")}
            </button>
            <button
              disabled={disabled || row.locked || row.local === null}
              onClick={() => void save(null)}
            >
              {t("移除覆盖")}
            </button>
          </div>
        </>
      )}
      {(loading || busy) && (
        <p role="status">
          {t(loading ? "正在读取 CLI 快捷键…" : "正在用 CLI 校验快捷键…")}
        </p>
      )}
      {notice && <p role="status">{t(notice)}</p>}
      {error && (
        <p className="error" role="alert">
          {t(error)}
        </p>
      )}
      <button
        disabled={disabled}
        onClick={() => {
          reset();
          setLoading(true);
          refresh((value) => value + 1);
        }}
      >
        {t("重新读取 CLI 快捷键")}
      </button>
    </section>
  );
}
