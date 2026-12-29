import { useResource } from "./issue-view";
import { ConfigReview, useSetting } from "./config-recovery";
import { useState } from "react";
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

export function usePickerLayout(available: boolean) {
  const { data } = useResource<PickerView>(
    "session-picker",
    (signal, report) => post("session-picker", { op: "read" }, signal, report),
    0,
    { enabled: available },
  );
  return available ? (data?.effective ?? "dense") : "comfortable";
}

export function SessionPickerSettings({ back }: { back: () => void }) {
  const { t } = useLocale();
  const setting = useSetting<PickerView, keyof typeof labels>(
    "session-picker",
    (signal, report) => post("session-picker", { op: "read" }, signal, report),
  );
  const { data: view, draft, edit: setDraft, review } = setting;
  const [saving, setBusy] = useState(false);
  const busy = saving || review.blocked;
  const [saved, setSaved] = useState(false);
  const active = view?.preferred ?? "inherit";
  const selected = draft ?? active;
  async function save() {
    if (!view || view.locked || busy || selected === active) return;
    setBusy(true);
    setSaved(false);
    setting.report();
    try {
      setting.saved(
        await post("session-picker", {
          op: "save",
          layout: selected === "inherit" ? null : selected,
          version: view.version,
        }),
      );
      setSaved(true);
    } catch (error) {
      setting.failed(
        error,
        (actual) => (actual.preferred ?? "inherit") === selected,
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="defaultsPanel">
      <button onClick={back}>{t("返回设置")}</button>
      <p>{t("此设置与 Codex CLI 共用，应用于网页的对话搜索和恢复列表")}</p>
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
              setting.report();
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
      {!view && !review.issue && <p role="status">{t("正在读取 CLI 配置…")}</p>}
      <ConfigReview state={review}>
        {t("当前值")}：{t(labels[active])} · {t("草稿值")}：
        {t(labels[selected])}
      </ConfigReview>
      {saved && <p role="status">{t("会话布局已保存并核对")}</p>}
    </section>
  );
}
