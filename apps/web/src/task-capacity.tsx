import { useEffect, useState } from "react";
import { post } from "./api";
import { useLocale } from "./i18n";
import { ChoiceMenu } from "./select";
import { SettingRow, SettingsSection } from "./settings-layout";

export function TaskCapacity() {
  const { t } = useLocale();
  const [limit, setLimit] = useState<number>();
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  function apply(value: number) {
    setLimit(value);
    setDraft(value ? String(value) : null);
  }

  useEffect(() => {
    const controller = new AbortController();
    post("preferences", {}, controller.signal)
      .then((prefs) => {
        if (prefs.locked) setError("偏好版本不兼容或文件损坏，已保留原件");
        else apply(prefs.maxConcurrentTasks ?? 0);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, []);

  async function save(value: number) {
    setError("");
    if (value === limit) return apply(value);
    setSaving(true);
    try {
      const prefs = await post("preferences", { maxConcurrentTasks: value });
      apply(prefs.maxConcurrentTasks);
    } catch (e) {
      setError(e instanceof Error ? e.message : "操作失败");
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
        description={t("包括对话、旁问、摘要和自动任务。")}
      >
        <ChoiceMenu
          label="最大并发任务数"
          disabled={saving || limit === undefined}
          value={draft === null ? "off" : "custom"}
          choices={[
            ["off", t("不限制")],
            ["custom", t("自定义")],
          ]}
          change={(mode) => {
            if (mode === "off") void save(0);
            else if (draft === null) setDraft("3");
          }}
        />
      </SettingRow>
      {draft !== null && (
        <SettingRow
          label={t("并发上限")}
          description={t("降低上限不会中断正在运行的任务。")}
        >
          <input
            aria-label={t("并发上限")}
            inputMode="numeric"
            style={{ width: "8ch", minWidth: 0 }}
            disabled={saving}
            value={draft}
            aria-invalid={!valid}
            onChange={(e) => {
              setDraft(e.target.value);
              setError("");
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
        <p role="alert">{t("请输入 1 至 9007199254740991 之间的整数。")}</p>
      )}
      {error && <p role="alert">{t(error)}</p>}
    </SettingsSection>
  );
}
