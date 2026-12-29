import { ConfigReview, useSetting } from "./config-recovery";
import { useState } from "react";
import { post } from "./api";
import { useLocale } from "./i18n";
import { ChoiceMenu } from "./select";
import { SettingRow, SettingsSection } from "./settings-layout";

export function TaskCapacity() {
  const { t } = useLocale();
  type Capacity = {
    maxConcurrentTasks: number;
    version: string;
    locked: boolean;
  };
  const capacity = (prefs: Capacity) => ({
    ...prefs,
    version: String(prefs.maxConcurrentTasks ?? 0),
  });
  const setting = useSetting<Capacity, string>(
    "task-capacity",
    async (signal, report) =>
      capacity(await post("preferences", {}, signal, report)),
  );
  const { data, review } = setting;
  const limit = data?.maxConcurrentTasks;
  const draft = setting.draft ?? (limit ? String(limit) : null);
  const [busy, setSaving] = useState(false);
  const saving = busy || review.blocked || data?.locked;
  async function save(value: number) {
    if (saving || limit === undefined) return;
    if (value === limit) return setting.edit();
    setting.report();
    setSaving(true);
    try {
      const prefs = capacity(
        await post("preferences", {
          maxConcurrentTasks: value,
          expectedLimit: limit,
        }),
      );
      setting.saved(prefs);
    } catch (e) {
      setting.failed(e, (current) => current.maxConcurrentTasks === value);
    } finally {
      setSaving(false);
    }
  }

  const value = Number(draft);
  const valid =
    /^\d+$/.test(draft ?? "") && Number.isSafeInteger(value) && value > 0;
  return (
    <SettingsSection title={t("任务执行")}>
      <SettingRow
        label={t("最大并发任务数")}
        description={t("包括对话、旁问、摘要和自动任务")}
      >
        <ChoiceMenu
          label={t("最大并发任务数")}
          disabled={saving || limit === undefined}
          value={draft === null ? "off" : "custom"}
          choices={[
            ["off", t("不限制")],
            ["custom", t("自定义")],
          ]}
          change={(mode) => {
            if (mode === "off") void save(0);
            else if (draft === null) setting.edit("3");
          }}
        />
      </SettingRow>
      {draft !== null && (
        <SettingRow
          label={t("并发上限")}
          description={t("降低上限不会中断正在运行的任务")}
        >
          <input
            aria-label={t("并发上限")}
            inputMode="numeric"
            style={{ width: "8ch", minWidth: 0 }}
            disabled={saving}
            value={draft}
            aria-invalid={!valid}
            onChange={(e) => {
              setting.edit(e.target.value);
            }}
          />
          <button
            type="button"
            disabled={saving || !valid || limit === value}
            onClick={() => void save(value)}
          >
            {t("保存")}
          </button>
        </SettingRow>
      )}
      {draft !== null && !valid && (
        <p role="alert">{t("请输入 1 至 9007199254740991 之间的整数")}</p>
      )}
      {data?.locked && (
        <small role="alert">{t("偏好版本不兼容或文件损坏，已保留原件")}</small>
      )}
      <ConfigReview state={review}>
        <small>
          {t("当前值")}：{limit || t("不限制")}
        </small>
      </ConfigReview>
    </SettingsSection>
  );
}
