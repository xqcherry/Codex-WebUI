import { useEffect, useState } from "react";
import { post } from "./api";
import { useLocale } from "./i18n";
import { ChoiceMenu } from "./select";

const labels = {
  inherit: "恢复 CLI 默认布局",
  dense: "紧凑布局",
  comfortable: "宽松布局",
} as const;
type Layout = Exclude<keyof typeof labels, "inherit">;
type PickerView = {
  preferred: Layout | null;
  effective: Layout;
  locked: boolean;
  version: string;
};

function usePicker(available: boolean) {
  const [view, setView] = useState<PickerView>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(available);
  const [revision, refresh] = useState(0);
  useEffect(() => {
    if (!available) return;
    const controller = new AbortController();
    post("session-picker", { op: "read" }, controller.signal)
      .then(
        (data) => {
          if (!controller.signal.aborted) setView(data);
        },
        (error: Error) => {
          if (!controller.signal.aborted) setError(error.message);
        },
      )
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [available, revision]);
  return { view, setView, error, setError, busy, setBusy, refresh };
}

export function usePickerLayout(available: boolean) {
  const { view } = usePicker(available);
  return available ? (view?.effective ?? "dense") : "comfortable";
}

export function SessionPickerSettings({ back }: { back: () => void }) {
  const { t } = useLocale();
  const { view, setView, error, setError, busy, setBusy, refresh } =
    usePicker(true);
  const [draft, setDraft] = useState<keyof typeof labels>();
  const [saved, setSaved] = useState(false);
  const active = view?.preferred ?? "inherit";
  const selected = draft ?? active;
  async function save() {
    if (!view || view.locked || busy || selected === active) return;
    setBusy(true);
    setSaved(false);
    setError("");
    try {
      setView(
        await post("session-picker", {
          op: "save",
          layout: selected === "inherit" ? null : selected,
          version: view.version,
        }),
      );
      setDraft(undefined);
      setSaved(true);
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="defaultsPanel">
      <button onClick={back}>{t("返回设置")}</button>
      <p>{t("此设置与 Codex CLI 共用，应用于网页的对话搜索和恢复列表。")}</p>
      {view && (
        <>
          <p>
            {t("CLI 全局实际值")}：<b>{t(labels[view.effective])}</b>
          </p>
          {view.locked && <p>{t("会话布局由其他配置层控制")}</p>}
          <ChoiceMenu
            label={t("会话列表布局")}
            value={selected}
            choices={Object.entries(labels).map(([key, label]) => [
              key,
              t(label),
            ])}
            disabled={busy || view.locked}
            change={(value) => {
              if (Object.hasOwn(labels, value))
                setDraft(value as keyof typeof labels);
              setSaved(false);
              setError("");
            }}
          />
          <button
            className="solid"
            disabled={busy || view.locked || selected === active}
            onClick={() => void save()}
          >
            {t("保存会话布局")}
          </button>
        </>
      )}
      {!view && busy && <p role="status">{t("正在读取 CLI 配置…")}</p>}
      {error && (
        <p role="alert" className="error">
          {t(error)}
        </p>
      )}
      {saved && <p role="status">{t("会话布局已保存并核对")}</p>}
      <button
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setView(undefined);
          setDraft(undefined);
          setSaved(false);
          setError("");
          refresh((value) => value + 1);
        }}
      >
        {t("重新读取会话布局")}
      </button>
    </section>
  );
}
