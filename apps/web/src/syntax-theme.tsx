import { AppError } from "./issue";
import { ConfigReview, useSetting } from "./config-recovery";
import { IssueView, useIssue } from "./issue-view";
import { ToolSearch } from "./tool-panel";
import { githubDark } from "./syntax-theme-context";
import { useEffect, useState } from "react";
import type {
  SyntaxSelection,
  SyntaxThemeView,
} from "../../../packages/protocol/src/syntax-theme.mts";
import { post } from "./api";
import { Code } from "./code";
import { useLocale } from "./i18n";

const adaptive = "";
const localKey = "webui-code-theme";
const featured = [
  [
    "",
    "自动选择",
    "linear-gradient(115deg,#eff1f5 50%,#1e1e2e 50%)",
    "#80869a",
  ],
  ["github", "GitHub Light", "#fff", "#d73a49"],
  [githubDark.name!, "GitHub Dark", "#24292e", "#79b8ff"],
  ["dracula", "Dracula", "#282a36", "#ff79c6"],
  ["nord", "Nord", "#2e3440", "#88c0d0"],
  ["monokai-extended", "Monokai", "#222", "#a6e22e"],
];
const examples = {
  JavaScript:
    'const greet = name => "Hello, " + name;\nconsole.log(greet("Codex"));',
  Python:
    'def greet(name):\n    return f"Hello, {name}"\nprint(greet("Codex"))',
  Go: 'func greet(name string) string {\n    return "Hello, " + name\n}',
};

export function useSyntaxTheme(enabled: boolean, generation: number) {
  const [local, setLocal] = useState(() => {
    try {
      return localStorage.getItem(localKey) === githubDark.name;
    } catch {
      return false;
    }
  });
  function persistLocal(value: boolean) {
    if (value === local) return;
    try {
      if (value) localStorage.setItem(localKey, githubDark.name!);
      else localStorage.removeItem(localKey);
      setLocal(value);
    } catch {
      throw new AppError("config.themeStorage");
    }
  }
  const setting = useSetting<SyntaxThemeView, string>(
    "syntax-theme",
    (signal, report) => post("syntax-theme", { op: "read" }, signal, report),
    { enabled, generation },
  );
  const state = setting.data;
  const [preview, previewing] = useState<SyntaxSelection>();
  useEffect(() => previewing(undefined), [enabled, generation]);
  return {
    state,
    setting,
    preview,
    previewing,
    local,
    persistLocal,
    effective: enabled
      ? (preview ?? (local ? githubDark : state?.current))
      : undefined,
    update: (value: SyntaxThemeView) => {
      setting.saved(value);
      previewing(undefined);
    },
  };
}
type ThemeControl = ReturnType<typeof useSyntaxTheme>;
export function SyntaxThemePicker({
  control,
  back,
}: {
  control: ThemeControl;
  back?: () => void;
}) {
  const { t } = useLocale();
  const { state, preview, previewing, update, setting } = control;
  const { draft: choice, edit: choose, refresh: reload, review } = setting;
  const [filter, search] = useState("");
  const [saving, wait] = useState(false);
  const busy = saving || review.blocked;
  const [saved, note] = useState(false);
  const [failure, fail, recovered] = useIssue(choice);
  const [lang, language] = useState<keyof typeof examples>("JavaScript");
  const current = control.local
    ? githubDark.name!
    : (state?.current.name ?? adaptive);
  const localChoice = choice === githubDark.name;
  const onlyBrowser =
    localChoice ||
    (control.local && choice === (state?.current.name ?? adaptive));
  useEffect(() => reload(), [reload]);
  useEffect(() => () => previewing(undefined), [previewing]);
  useEffect(() => {
    if (!state || choice === undefined || review.blocked) return;
    const controller = new AbortController();
    previewing(undefined);
    fail("");
    if (choice === githubDark.name) {
      previewing(githubDark);
      return;
    }
    post(
      "syntax-theme",
      { op: "preview", name: choice || null, version: state.version },
      controller.signal,
      fail,
    ).then(
      (value) => {
        if (!controller.signal.aborted) previewing(value);
      },
      (e) => {
        if (!controller.signal.aborted) setting.failed(e);
      },
    );
    return () => controller.abort();
  }, [state, choice, previewing, review.blocked, recovered]);

  async function save() {
    if (
      !state ||
      !preview ||
      (preview.name ?? adaptive) !== choice ||
      busy ||
      (state.locked && !onlyBrowser)
    )
      return;
    wait(true);
    fail("");
    try {
      if (onlyBrowser) {
        control.persistLocal(localChoice);
        previewing(undefined);
        choose(undefined);
        note(true);
        return;
      }
      const next = await post("syntax-theme", {
        op: "save",
        name: preview.name,
        version: state.version,
        fingerprint: preview.fingerprint,
      });
      update(next);
      control.persistLocal(false);
      note(true);
    } catch (e) {
      setting.failed(
        e,
        (actual) =>
          actual.current.fingerprint === preview.fingerprint &&
          actual.configured === preview.name,
      );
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
        <button onClick={back} disabled={saving}>
          {t("返回设置")}
        </button>
      )}
      <p>
        {t(
          "代码块配色独立于页面。GitHub Dark 仅保存在本浏览器，其余选项与 CLI 共用",
        )}
      </p>
      {state && (
        <>
          <p>
            {t("已保存的语法主题")} ·{" "}
            <strong>
              {control.local
                ? "GitHub Dark · " + t("仅当前浏览器")
                : (state.configured ?? t("自动选择"))}
            </strong>
          </p>
          {state.configured && !state.current.name && (
            <p role="status">{t("已保存的主题不可用，正在使用自动配色")}</p>
          )}
          <div className="theme-cards">
            {featured.map(([key, label, bg, color]) => (
              <button
                key={key}
                aria-pressed={(choice ?? current) === key}
                disabled={
                  busy ||
                  (!!key &&
                    key !== githubDark.name &&
                    !state.choices.some((row) => row.name === key))
                }
                onClick={() => {
                  choose(key);
                  note(false);
                  search("");
                }}
              >
                <span aria-hidden style={{ background: bg, color }}>
                  Aa <i>{"{ }"}</i>
                </span>
                {t(label)}
              </button>
            ))}
          </div>
          <div
            className="settingIndex"
            role="group"
            aria-label={t("代码预览语言")}
          >
            {(Object.keys(examples) as (keyof typeof examples)[]).map((key) => (
              <button
                key={key}
                aria-pressed={key === lang}
                onClick={() => language(key)}
              >
                {key}
              </button>
            ))}
          </div>
          <Code text={examples[lang]} language={lang.toLowerCase()} />
          <ToolSearch
            value={filter}
            change={search}
            aria-label={t("搜索语法主题")}
            placeholder={t("搜索语法主题")}
          />
          <select
            aria-label={t("选择语法主题")}
            size={4}
            value={choice ?? current}
            disabled={busy}
            onChange={(e) => {
              choose(e.target.value);
              note(false);
            }}
          >
            <option value={adaptive}>{t("自动选择")}</option>
            {"github dark".includes(filter.trim().toLowerCase()) && <option value={githubDark.name!}>GitHub Dark · {t("仅当前浏览器")}</option>}
            {choices.map(({ name, custom }) => (
              <option key={name} value={name}>
                {custom ? name + " · " + t("自定义") : name}
              </option>
            ))}
          </select>

          {state.locked && <p role="status">{t("语法主题受管理员配置覆盖")}</p>}
          <div className="tool-footer sticky-actions">
            {(control.local || state.configured !== null) && (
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
                (state.locked && !onlyBrowser) ||
                !preview ||
                (choice === current &&
                  !(choice === adaptive && state.configured !== null)) ||
                (preview.name ?? adaptive) !== choice
              }
              onClick={() => void save()}
            >
              {t("保存语法主题")}
            </button>
          </div>
        </>
      )}
      {!state && !review.issue && <p role="status">{t("正在读取语法主题…")}</p>}
      <ConfigReview state={review}>
        {state && (
          <small>
            {t("当前值")}：{state.current.name ?? t("自动选择")}
          </small>
        )}
      </ConfigReview>
      {!review.issue && <IssueView issue={failure} />}
      {saved && <p role="status">{t("语法主题已保存并核对")}</p>}
    </section>
  );
}
