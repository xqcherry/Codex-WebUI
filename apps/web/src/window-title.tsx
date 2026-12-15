import { useEffect, useState } from "react";
import {
  defaultTitle,
  titleFields,
  titleField,
  type TitleField,
} from "../../../packages/protocol/src/title-items.mts";
import { post } from "./api";
import { useLocale } from "./i18n";

type Config = { fields: string[]; version: string; locked: boolean };
type Values = Partial<Record<TitleField, string>>;
type Resolved = { scope: string; value?: Config; error?: string };
const fallback = "Codex · Local";
const label = (key: string) => {
  const known = titleField(key);
  return known ? titleFields[known] : key;
};

export function formatTitle(fields: readonly string[], values: Values) {
  let last = "";
  let title = "";
  for (const name of fields) {
    const field = titleField(name);
    if (!field) continue;
    const value = values[field]
      ?.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (value) {
      title +=
        (last
          ? last === "activity" || field === "activity"
            ? " "
            : " | "
          : "") + Array.from(value).slice(0, 120).join("");
      last = field;
    }
  }
  return title || fallback;
}

export function useWindowTitle(
  enabled: boolean,
  cwd: string | undefined,
  generation: number,
  activity: number,
  pending: number,
  values: Values,
) {
  const [loaded, read] = useState<Resolved>();
  const [revision, retry] = useState(0);
  const [temporary, override] = useState<TitleField[]>();
  const [draftFields, previewFields] = useState<string[]>();
  const [branch, setBranch] = useState<{ cwd: string; value: string }>();
  const [limits, setLimits] = useState<{
    primary?: string;
    secondary?: string;
  }>();
  const scope = JSON.stringify([cwd, generation, enabled]);
  useEffect(() => {
    if (!enabled) return;
    let pending: AbortController | undefined;
    function load() {
      pending?.abort();
      const controller = new AbortController();
      pending = controller;
      post("window-title", { op: "read", cwd }, controller.signal).then(
        (value) => {
          if (!controller.signal.aborted) read({ scope, value });
        },
        (e) => {
          if (!controller.signal.aborted) read({ scope, error: e.message });
        },
      );
    }
    load();
    addEventListener("focus", load);
    return () => {
      removeEventListener("focus", load);
      pending?.abort();
    };
  }, [scope, cwd, enabled, revision]);
  const state = loaded?.scope === scope ? loaded.value : undefined;
  const error = loaded?.scope === scope ? loaded.error : undefined;
  const effective = temporary ?? state?.fields;
  const requested = [...(effective ?? []), ...(draftFields ?? [])];
  const branchWanted = requested.includes("git-branch");
  const limitsWanted = requested.some(
    (key) => key === "five-hour-limit" || key === "weekly-limit",
  );
  useEffect(() => {
    if (!cwd || !branchWanted || !enabled) return;
    const controller = new AbortController();
    post("title-branch", { cwd }, controller.signal).then(
      ({ branch }) => {
        if (!controller.signal.aborted) setBranch({ cwd, value: branch });
      },
      () => {
        if (!controller.signal.aborted) setBranch(undefined);
      },
    );
    return () => controller.abort();
  }, [cwd, branchWanted, enabled, activity]);
  useEffect(() => {
    if (!limitsWanted || !enabled) return;
    const controller = new AbortController();
    const remaining = (value: unknown) =>
      typeof value === "number" && Number.isFinite(value)
        ? Math.round(Math.max(0, Math.min(100, 100 - value))) + "%"
        : undefined;
    const load = () =>
      post("limits", {}, controller.signal).then(
        ({ primary, secondary }) => {
          if (!controller.signal.aborted)
            setLimits({
              primary: remaining(primary?.usedPercent),
              secondary: remaining(secondary?.usedPercent),
            });
        },
        () => {
          if (!controller.signal.aborted) setLimits(undefined);
        },
      );
    void load();
    const timer = setInterval(load, 60000);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [enabled, limitsWanted, generation]);
  const live = {
    ...values,
    "git-branch": branch && branch.cwd === cwd ? branch.value : undefined,
    "five-hour-limit": limits?.primary,
    "weekly-limit": limits?.secondary,
  };
  const currentTitle =
    enabled && effective
      ? formatTitle(effective, live)
      : (pending ? "(" + pending + ") " : "") + fallback;
  useEffect(() => {
    document.title = currentTitle;
    return () => {
      document.title = fallback;
    };
  }, [currentTitle]);
  return {
    state,
    error,
    live,
    temporary,
    override,
    previewFields,
    readAgain: () => {
      read(undefined);
      retry((n) => n + 1);
    },
    save: async (fields: string[], version: string) => {
      const value: Config = await post("window-title", {
        op: "save",
        cwd,
        fields,
        version,
      });
      read({ scope, value });
      override(undefined);
      retry((n) => n + 1);
    },
  };
}

type Controller = ReturnType<typeof useWindowTitle>;
export function WindowTitleEditor({
  control,
  back,
}: {
  control: Controller;
  back?: () => void;
}) {
  const { t } = useLocale();
  const {
    state,
    error,
    live,
    temporary,
    readAgain,
    save,
    override,
    previewFields,
  } = control;
  const [draft, edit] = useState<{ fields: string[]; version: string }>();
  const [busy, wait] = useState(false);
  const [errorSave, fail] = useState("");
  const [saved, confirm] = useState(false);
  const fields = draft?.fields ?? state?.fields ?? [];
  useEffect(() => {
    previewFields(draft?.fields ?? state?.fields);
    return () => previewFields(undefined);
  }, [draft, state, previewFields]);
  const changed =
    !!state && JSON.stringify(fields) !== JSON.stringify(state.fields);
  const disabled = busy || !!state?.locked || !state;
  function choose(next: string[]) {
    if (!state) return;
    edit({ fields: next, version: draft?.version ?? state.version });
    fail("");
    confirm(false);
  }
  function move(idx: number, dir: number) {
    const next = [...fields];
    [next[idx], next[idx + dir]] = [next[idx + dir], next[idx]];
    choose(next);
  }
  async function commit() {
    if (!draft || disabled) return;
    fail("");
    confirm(false);
    wait(true);
    try {
      await save(draft.fields, draft.version);
      edit(undefined);
      confirm(true);
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <section className="defaultsPanel titleEditor">
      {back && (
        <button onClick={back} disabled={busy}>
          {t("返回设置")}
        </button>
      )}
      <p>
        {t(
          "设置浏览器标签和独立窗口的标题，不改变会话名称。保存后与 CLI 共用设置。",
        )}
      </p>
      {temporary && (
        <p>
          {t("当前标签正在使用临时标题设置。")}{" "}
          <button onClick={() => override(undefined)}>
            {t("使用已保存的标题设置")}
          </button>
        </p>
      )}
      {state && (
        <>
          <p aria-label={t("标题预览")}>
            <code>{formatTitle(fields, live)}</code>
          </p>
          <ol aria-label={t("已选标题字段")}>
            {fields.map((key, idx) => (
              <li key={key}>
                <span>
                  {t(label(key))} <code>{key}</code>
                </span>
                <div className="titleMove">
                  <button
                    aria-label={t("上移") + " " + t(label(key))}
                    disabled={disabled || idx === 0}
                    onClick={() => move(idx, -1)}
                  >
                    ↑
                  </button>
                  <button
                    aria-label={t("下移") + " " + t(label(key))}
                    disabled={disabled || idx === fields.length - 1}
                    onClick={() => move(idx, 1)}
                  >
                    ↓
                  </button>
                  <button
                    aria-label={t("移除") + " " + t(label(key))}
                    disabled={disabled}
                    onClick={() =>
                      choose(fields.filter((item) => item !== key))
                    }
                  >
                    ×
                  </button>
                </div>
              </li>
            ))}
          </ol>
          <label>
            {t("添加标题字段")}
            <select
              aria-label={t("添加标题字段")}
              value=""
              disabled={disabled}
              onChange={(e) => choose([...fields, e.target.value])}
            >
              <option value="" disabled>
                {t("选择字段")}
              </option>
              {Object.entries(titleFields)
                .filter(([key]) => !fields.includes(key))
                .map(([key, name]) => (
                  <option key={key} value={key}>
                    {t(name)} · {key}
                  </option>
                ))}
            </select>
          </label>
          <p>{t("暂不可用的字段会保留在设置中，标题中暂不显示。")}</p>
          {state.locked && (
            <p role="status">{t("标题配置受项目或管理员设置覆盖")}</p>
          )}
          <div className="session-status-actions">
            <button
              disabled={disabled}
              onClick={() => choose([...defaultTitle])}
            >
              {t("恢复默认字段")}
            </button>
            <button
              disabled={disabled || !changed}
              onClick={() => void commit()}
            >
              {t("保存标题字段")}
            </button>
          </div>
        </>
      )}
      {!state && !error && <p role="status">{t("正在读取标题配置…")}</p>}
      {(errorSave || error) && (
        <>
          <p role="alert">{t(errorSave || error || "")}</p>
          <button
            disabled={busy}
            onClick={() => {
              readAgain();
              edit(undefined);
              fail("");
            }}
          >
            {t("刷新标题配置")}
          </button>
        </>
      )}
      {saved && <p role="status">{t("标题字段已保存并核对")}</p>}
    </section>
  );
}
