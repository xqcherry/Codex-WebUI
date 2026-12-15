import { useCallback, useEffect, useState } from "react";
import type {
  SyntaxSelection,
  SyntaxThemeView,
} from "../../../packages/protocol/src/syntax-theme.mts";
import { post } from "./api";
import { Code } from "./code";
import { useLocale } from "./i18n";

const adaptive = "";

export function useSyntaxTheme(enabled: boolean, generation: number) {
  const [state, set] = useState<SyntaxThemeView>();
  const [preview, previewing] = useState<SyntaxSelection>();
  const [error, fail] = useState("");
  const [revision, refresh] = useState(0);
  const reload = useCallback(() => refresh((i) => i + 1), []);
  useEffect(() => {
    previewing(undefined);
    fail("");
    if (!enabled) {
      set(undefined);
      return;
    }
    const controller = new AbortController();
    post("syntax-theme", { op: "read" }, controller.signal).then(
      (value) => {
        if (!controller.signal.aborted) set(value);
      },
      (e) => {
        if (!controller.signal.aborted) fail(e.message);
      },
    );
    return () => controller.abort();
  }, [enabled, generation, revision]);
  return {
    state,
    preview,
    previewing,
    error,
    effective: enabled ? (preview ?? state?.current) : undefined,
    update: (value: SyntaxThemeView) => {
      set(value);
      previewing(undefined);
    },
    reload,
  };
}
type ThemeControl = ReturnType<typeof useSyntaxTheme>;
const example = [
  "// Syntax theme preview",
  'const label = "Codex";',
  "function welcome(name: string) {",
  "  return name.length > 0 ? label : null;",
  "}",
].join("\n");

export function SyntaxThemePicker({
  control,
  back,
}: {
  control: ThemeControl;
  back?: () => void;
}) {
  const { t } = useLocale();
  const { state, preview, previewing, error, update, reload } = control;
  const [choice, choose] = useState<string>();
  const [filter, search] = useState("");
  const [busy, wait] = useState(false);
  const [saved, note] = useState(false);
  const [failure, fail] = useState("");
  const current = state?.current.name ?? adaptive;
  useEffect(() => reload(), [reload]);
  useEffect(() => () => previewing(undefined), [previewing]);
  useEffect(() => {
    if (!state || choice === undefined) return;
    const controller = new AbortController();
    previewing(undefined);
    fail("");
    post(
      "syntax-theme",
      { op: "preview", name: choice || null, version: state.version },
      controller.signal,
    ).then(
      (value) => {
        if (!controller.signal.aborted) previewing(value);
      },
      (e) => {
        if (!controller.signal.aborted) fail(e.message);
      },
    );
    return () => controller.abort();
  }, [state, choice, previewing]);

  async function save() {
    if (
      !state ||
      !preview ||
      (preview.name ?? adaptive) !== choice ||
      busy ||
      state.locked
    )
      return;
    wait(true);
    fail("");
    try {
      const next = await post("syntax-theme", {
        op: "save",
        name: preview.name,
        version: state.version,
        fingerprint: preview.fingerprint,
      });
      choose(undefined);
      update(next);
      note(true);
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }

  const choices =
    state?.choices.filter(({ name }) =>
      name.toLowerCase().includes(filter.trim().toLowerCase()),
    ) ?? [];
  return (
    <section className="defaultsPanel syntaxThemePicker">
      {back && (
        <button onClick={back} disabled={busy}>
          {t("返回设置")}
        </button>
      )}
      <p>
        {t("只改变代码语法配色，不切换应用深浅色。确认后与 CLI 共用设置。")}
      </p>
      {state && (
        <>
          <p>
            {t("已保存的语法主题")} ·{" "}
            <strong>{state.configured ?? t("自动选择")}</strong>
          </p>
          {state.configured && !state.current.name && (
            <p role="status">{t("已保存的主题不可用，正在使用自动配色。")}</p>
          )}
          <input
            type="search"
            value={filter}
            onChange={(e) => search(e.target.value)}
            aria-label={t("搜索语法主题")}
          />
          <select
            aria-label={t("选择语法主题")}
            size={7}
            value={choice ?? current}
            disabled={busy}
            onChange={(e) => {
              choose(e.target.value);
              note(false);
            }}
          >
            <option value={adaptive}>{t("自动选择")}</option>
            {choices.map(({ name, custom }) => (
              <option key={name} value={name}>
                {custom ? name + " · " + t("自定义") : name}
              </option>
            ))}
          </select>
          <Code text={example} language="typescript" />
          {state.locked && <p role="status">{t("语法主题受管理员配置覆盖")}</p>}
          <div className="session-status-actions">
            {state.configured !== null && (
              <button
                disabled={busy}
                onClick={() => {
                  choose(adaptive);
                  note(false);
                }}
              >
                {t("预览自动配色")}
              </button>
            )}
            {choice !== undefined && (
              <button
                onClick={() => {
                  choose(undefined);
                  previewing(undefined);
                  fail("");
                }}
                disabled={busy}
              >
                {t("取消预览")}
              </button>
            )}
            <button
              className="solid"
              disabled={
                busy ||
                state.locked ||
                !preview ||
                preview.name === state.configured ||
                (preview.name ?? adaptive) !== choice
              }
              onClick={() => void save()}
            >
              {t("保存语法主题")}
            </button>
          </div>
        </>
      )}
      {!state && !error && <p role="status">{t("正在读取语法主题…")}</p>}
      {(failure || error) && (
        <>
          <p role="alert">{t(failure || error)}</p>
          <button
            disabled={busy}
            onClick={() => {
              choose(undefined);
              fail("");
              reload();
            }}
          >
            {t("刷新语法主题")}
          </button>
        </>
      )}
      {saved && <p role="status">{t("语法主题已保存并核对")}</p>}
    </section>
  );
}
