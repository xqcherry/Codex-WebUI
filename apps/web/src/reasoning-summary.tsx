import { useEffect, useState } from "react";
import { post } from "./api";
import { useLocale } from "./i18n";
import { ChoiceMenu } from "./select";

const labels = {
  inherit: "沿用模型默认",
  auto: "自动选择",
  concise: "简洁",
  detailed: "详细",
  none: "不请求摘要",
} as const;
type Style = Exclude<keyof typeof labels, "inherit"> | null;
type SummaryConfig = {
  localStyle: Style;
  globalStyle: Style;
  effectiveStyle: Style;
  overridden: boolean;
  locked: boolean;
  version: string;
};

export function ReasoningSummaryPanel({
  cwd,
  back,
}: {
  cwd?: string;
  back: () => void;
}) {
  const { t } = useLocale();
  const [result, show] = useState<SummaryConfig>();
  const [choice, choose] = useState<keyof typeof labels>();
  const [revision, refresh] = useState(0);
  const [busy, wait] = useState(true);
  const [error, fail] = useState("");
  const [saved, confirm] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    post("reasoning-summary", { op: "read", cwd }, controller.signal)
      .then((view) => {
        if (!controller.signal.aborted) show(view);
      })
      .catch((err: Error) => {
        if (!controller.signal.aborted) fail(err.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) wait(false);
      });
    return () => controller.abort();
  }, [cwd, revision]);

  const current = result?.localStyle ?? "inherit";
  const next = choice ?? current;
  async function save() {
    if (!result || result.locked || busy || next === current) return;
    wait(true);
    fail("");
    confirm(false);
    try {
      show(
        await post("reasoning-summary", {
          op: "save",
          cwd,
          style: next === "inherit" ? null : next,
          version: result.version,
        }),
      );
      choose(undefined);
      confirm(true);
    } catch (err) {
      fail((err as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <section className="defaultsPanel reasoningSummary">
      <button onClick={back}>{t("返回设置")}</button>
      <p>
        {t(
          "此设置供新对话使用，不会修改已开始的运行。实际是否返回摘要由模型决定。",
        )}
      </p>
      {result && (
        <>
          <p>
            {t("CLI 全局实际值")}：
            <b>{t(labels[result.globalStyle ?? "inherit"])}</b>
          </p>
          {cwd && (
            <p>
              {t("当前项目实际值")}：
              <b>{t(labels[result.effectiveStyle ?? "inherit"])}</b>
              {result.overridden && <> · {t("由项目或其他配置层覆盖")}</>}
            </p>
          )}
          {result.locked && <p>{t("用户推理摘要设置由其他配置层控制")}</p>}
          <ChoiceMenu
            label={t("用户推理摘要默认值")}
            value={next}
            disabled={busy || result.locked}
            choices={Object.entries(labels).map(([key, label]) => [
              key,
              t(label),
            ])}
            change={(key) => {
              if (Object.hasOwn(labels, key))
                choose(key as keyof typeof labels);
              fail("");
              confirm(false);
            }}
          />
          <button
            className="solid"
            disabled={busy || result.locked || current === next}
            onClick={() => void save()}
          >
            {t("保存推理摘要设置")}
          </button>
        </>
      )}
      {busy && !result && <p role="status">{t("正在读取 CLI 配置…")}</p>}
      {error && (
        <p role="alert" className="error">
          {t(error)}
        </p>
      )}
      {saved && <p role="status">{t("推理摘要设置已保存并核对")}</p>}
      <button
        disabled={busy}
        onClick={() => {
          wait(true);
          choose(undefined);
          fail("");
          confirm(false);
          refresh((v) => v + 1);
        }}
      >
        {t("重新读取推理摘要设置")}
      </button>
    </section>
  );
}
