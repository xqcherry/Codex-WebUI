import {
  ArrowUp,
  ArrowDown,
  X,
  PanelBottom,
  PanelsTopLeft,
} from "lucide-react";
import { ChoiceMenu } from "./select";
import { useEffect, useState } from "react";
import {
  defaultTitle,
  titleFields,
  titleField,
  type TitleField,
} from "../../../packages/protocol/src/title-items.mts";
import {
  defaultStatusColors,
  defaultStatusLine,
  statusFields,
  type StatusField,
} from "../../../packages/protocol/src/status-line-items.mts";
import { post } from "./api";
import { useLocale } from "./i18n";

type Config = {
  fields: string[];
  version: string;
  locked: boolean;
  colors?: boolean;
  colorsLocked?: boolean;
  configured?: boolean;
  hostname?: string;
};
type Override = { fields?: string[]; colors?: boolean };
type Values = Partial<Record<TitleField | StatusField, string>>;
type Surface = "window-title" | "status-line";
type Resolved = { scope: string; value?: Config; error?: string };
const fallback = "Codex · Local";
function fieldLabel(kind: Surface, key: string) {
  const fields: Readonly<Record<string, string>> =
    kind === "status-line" ? statusFields : titleFields;
  return Object.hasOwn(fields, key) ? fields[key] : key;
}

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

export function useSurfacePreference(
  kind: Surface,
  enabled: boolean,
  cwd: string | undefined,
  generation: number,
) {
  const [loaded, read] = useState<Resolved>();
  const [revision, retry] = useState(0);
  const [temporary, override] = useState<Override>();
  const [draftFields, previewFields] = useState<string[]>();
  const scope = JSON.stringify([cwd, generation, enabled]);
  useEffect(() => {
    override(undefined);
    previewFields(undefined);
  }, [generation]);
  useEffect(() => {
    if (!enabled) return;
    let pending: AbortController | undefined;
    function load() {
      pending?.abort();
      const controller = new AbortController();
      pending = controller;
      post(kind, { op: "read", cwd }, controller.signal).then(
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
  }, [kind, scope, cwd, enabled, revision]);
  const state = loaded?.scope === scope ? loaded.value : undefined;
  const error = loaded?.scope === scope ? loaded.error : undefined;
  const effective = temporary?.fields ?? state?.fields;
  const requested = [...(effective ?? []), ...(draftFields ?? [])];
  return {
    kind,
    state,
    error,
    effective,
    requested,
    temporary,
    override,
    previewFields,
    colors: temporary?.colors ?? state?.colors ?? defaultStatusColors,
    readAgain: () => {
      read(undefined);
      retry((n) => n + 1);
    },
    save: async (fields: string[], version: string, colors?: boolean) => {
      const value: Config = await post(kind, {
        op: "save",
        cwd,
        fields,
        version,
        ...(kind === "status-line" ? { colors } : {}),
      });
      read({ scope, value });
      override(undefined);
      retry((n) => n + 1);
    },
  };
}

export function useWindowTitle(
  enabled: boolean,
  cwd: string | undefined,
  generation: number,
  activity: number,
  pending: number,
  values: Values,
  additional: string[],
) {
  const preference = useSurfacePreference(
    "window-title",
    enabled,
    cwd,
    generation,
  );
  const { effective } = preference;
  const requested = [...preference.requested, ...additional];
  const [branch, setBranch] = useState<{ cwd: string; value: string }>();
  const [limits, setLimits] = useState<{
    primary?: string;
    secondary?: string;
  }>();
  const branchInLayout = requested.includes("git-branch");
  const limitsWanted = requested.some(
    (key) => key === "five-hour-limit" || key === "weekly-limit",
  );
  useEffect(() => {
    // The project switcher also shows the branch outside customized layouts.
    if (!cwd || !enabled) return;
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
  }, [cwd, branchInLayout, enabled, activity]);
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
  return { ...preference, live };
}

type Controller = ReturnType<typeof useSurfacePreference> & { live: Values };

export function StatusLine({
  fields,
  values,
  colors,
  preview = false,
}: {
  fields: string[];
  values: Values;
  colors: boolean;
  preview?: boolean;
}) {
  const { t } = useLocale();
  const rendered = fields.filter(
    (field) =>
      Object.hasOwn(statusFields, field) && !!values[field as StatusField],
  );
  if (!rendered.length) return null;
  return (
    <ul
      className="native-statusline"
      data-colors={colors || undefined}
      aria-label={t(preview ? "状态栏预览" : "CLI 状态栏")}
    >
      {rendered.map((field) => (
        <li
          key={field}
          data-field={field}
          title={t(fieldLabel("status-line", field))}
        >
          {values[field as StatusField]}
        </li>
      ))}
    </ul>
  );
}

export function WindowTitleEditor({
  control,
  cancel,
  back,
}: {
  control: Controller;
  cancel: () => void;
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
  const status = control.kind === "status-line";
  const catalog = status ? statusFields : titleFields;
  const label = (key: string) => fieldLabel(control.kind, key);
  const [draft, edit] = useState<{
    fields: string[];
    version: string;
    colors?: boolean;
  }>();
  const [busy, wait] = useState(false);
  const [errorSave, fail] = useState("");
  const [saved, confirm] = useState(false);
  const fields = draft?.fields ?? state?.fields ?? [];
  useEffect(() => {
    previewFields(draft?.fields ?? state?.fields);
    return () => previewFields(undefined);
  }, [draft, state, previewFields]);
  const colors = draft?.colors ?? state?.colors ?? defaultStatusColors;
  const changed =
    !!state &&
    (JSON.stringify(fields) !== JSON.stringify(state.fields) ||
      (status && colors !== state.colors));
  const remaining = Object.entries(catalog).filter(
    ([key]) => !fields.includes(key),
  );
  const addLabel = t(status ? "添加状态栏字段" : "添加标题字段");
  const disabled = busy || !!state?.locked || !state;
  function choose(next: string[], nextColors = colors) {
    if (!state) return;
    edit({
      fields: next,
      colors: nextColors,
      version: draft?.version ?? state.version,
    });
    fail("");
    confirm(false);
  }
  function move(idx: number, dir: number) {
    const next = [...fields];
    [next[idx], next[idx + dir]] = [next[idx + dir], next[idx]];
    choose(next);
  }
  async function commit() {
    if (!draft || busy || !state) return;
    fail("");
    confirm(false);
    wait(true);
    try {
      await save(draft.fields, draft.version, draft.colors);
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
      {temporary && (
        <p>
          {t(
            status
              ? "当前标签正在使用临时状态栏设置"
              : "当前标签正在使用临时标题设置",
          )}{" "}
          <button onClick={() => override(undefined)}>
            {t(status ? "使用已保存的状态栏设置" : "使用已保存的标题设置")}
          </button>
        </p>
      )}
      {state && (
        <>
          <div className="surface-preview">
            <small>
              {status ? <PanelBottom /> : <PanelsTopLeft />}
              {t(status ? "状态栏预览" : "标题预览")}
              {changed && <span>{t("未保存")}</span>}
            </small>
            {!fields.length ? (
              <small>{t("尚未选择字段")}</small>
            ) : status ? (
              !fields.some(
                (key) =>
                  Object.hasOwn(statusFields, key) && live[key as StatusField],
              ) ? (
                <small>{t("当前没有可显示的值")}</small>
              ) : (
                <StatusLine
                  fields={fields}
                  values={live}
                  colors={colors}
                  preview
                />
              )
            ) : (
              <p aria-label={t("标题预览")}>
                <code>{formatTitle(fields, live)}</code>
              </p>
            )}
          </div>
          <div className="field-options">
            <small>
              {t("已选字段")} · {fields.length} / {Object.keys(catalog).length}
            </small>
            <ChoiceMenu
              label={addLabel}
              placeholder={remaining.length ? addLabel : t("已添加所有字段")}
              value=""
              disabled={disabled}
              choices={remaining.map(([key, name]) => [key, t(name)] as const)}
              change={(key) => choose([...fields, key])}
            />
          </div>
          <ol aria-label={t(status ? "已选状态栏字段" : "已选标题字段")}>
            {fields.map((key, idx) => (
              <li key={key} data-field={key}>
                <span>
                  <b>{idx + 1}</b>
                  {t(label(key))}
                </span>
                <div className="titleMove">
                  <button
                    aria-label={t("上移") + " " + t(label(key))}
                    disabled={disabled || idx === 0}
                    onClick={() => move(idx, -1)}
                  >
                    <ArrowUp size={16} />
                  </button>
                  <button
                    aria-label={t("下移") + " " + t(label(key))}
                    disabled={disabled || idx === fields.length - 1}
                    onClick={() => move(idx, 1)}
                  >
                    <ArrowDown size={16} />
                  </button>
                  <button
                    aria-label={t("移除") + " " + t(label(key))}
                    disabled={disabled}
                    onClick={() =>
                      choose(fields.filter((item) => item !== key))
                    }
                  >
                    <X size={16} />
                  </button>
                </div>
              </li>
            ))}
          </ol>
          {status && (
            <label className="color-option">
              <input
                className="panel-switch"
                type="checkbox"
                checked={colors}
                disabled={busy || !!state.colorsLocked}
                onChange={(e) => choose(fields, e.target.checked)}
              />{" "}
              {t("使用主题颜色")}
            </label>
          )}
          <small>
            {t(
              status
                ? "暂不可用的字段会保留在设置中，状态栏中暂不显示"
                : "暂不可用的字段会保留在设置中，标题中暂不显示",
            )}
          </small>
          {(state.locked || state.colorsLocked) && (
            <p role="status">
              {t(
                status
                  ? "状态栏配置受项目或管理员设置覆盖"
                  : "标题配置受项目或管理员设置覆盖",
              )}
            </p>
          )}
          <div className="tool-footer sticky-actions">
            <button
              disabled={disabled}
              onClick={() =>
                choose([...(status ? defaultStatusLine : defaultTitle)])
              }
            >
              {t("恢复默认字段")}
            </button>
            <button disabled={busy} onClick={cancel}>
              {t("取消")}
            </button>
            <button
              className="solid"
              disabled={busy || !changed}
              onClick={() => void commit()}
            >
              {t(status ? "保存状态栏" : "保存标题字段")}
            </button>
          </div>
        </>
      )}
      {!state && !error && (
        <p role="status">
          {t(status ? "正在读取状态栏配置…" : "正在读取标题配置…")}
        </p>
      )}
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
            {t(status ? "刷新状态栏配置" : "刷新标题配置")}
          </button>
        </>
      )}
      {back && (
        <button onClick={back} disabled={busy}>
          {t("返回设置")}
        </button>
      )}
      {saved && (
        <p role="status">
          {t(status ? "状态栏已保存并核对" : "标题字段已保存并核对")}
        </p>
      )}
    </section>
  );
}
