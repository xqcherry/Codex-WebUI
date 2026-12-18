import { useState, useRef } from "react";
import { BriefcaseBusiness, MessageCircle } from "lucide-react";
import { post } from "./api";
import { useLocale } from "./i18n";
import { ChoiceMenu } from "./select";
import { SettingsSection, SettingRow } from "./settings-layout";

type Mode = "chat" | "work";
type Preferences = {
  enabled: boolean;
  visuals: boolean;
  verbosity: "adaptive" | "concise" | "detailed";
  lastMode: Mode;
  locked: boolean;
};
type Patch = Partial<Preferences> & { threadId?: string };
type Update = { preferences: Preferences; threadId?: string };

export function useChatMode(
  id: string,
  fromHistory: Mode | undefined,
  fail: (message: string) => void,
) {
  const [preferences, setPreferences] = useState<Preferences>();
  const [choices, setChoices] = useState<Record<string, Mode>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  // Events are ordered across tabs. A slow POST response must not undo a
  // newer setting already delivered through the event stream.
  const updates = useRef(0);
  function receive({ preferences, threadId }: Update) {
    updates.current++;
    setPreferences(preferences);
    if (threadId)
      setChoices((old) => ({ ...old, [threadId]: preferences.lastMode }));
  }
  function sync(prefs: Preferences) {
    updates.current++;
    setPreferences(prefs);
    setChoices({});
  }
  async function save(patch: Patch) {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      const seen = updates.current;
      const saved = await post("chat-mode", patch);
      if (updates.current === seen) receive(saved);
    } catch (e) {
      if (patch.lastMode) fail((e as Error).message);
      else setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }
  const mode = preferences?.enabled
    ? (choices[id] ?? fromHistory ?? preferences.lastMode)
    : undefined;
  return { preferences, mode, saving, error, save, receive, sync };
}
type Control = ReturnType<typeof useChatMode>;

export function ChatSettings({
  control,
  available,
}: {
  control: Control;
  available: boolean;
}) {
  const { t: tr } = useLocale();
  const { preferences: p, saving, save } = control;
  if (!p) return null;
  const disabled = saving || p.locked;
  return (
    <SettingsSection title={tr("回答风格")}>
      <SettingRow
        label={tr("聊天模式")}
        description={
          p.locked
            ? tr("偏好版本不兼容或文件损坏，已保留原件")
            : !available
              ? tr("当前 CLI 不支持聊天表达上下文")
              : tr("在输入框切换聊天和工作，仅调整回答方式，不改变工具权限")
        }
      >
        <button
          className="settings-switch chat-mode-switch"
          role="switch"
          aria-label={tr("聊天模式")}
          aria-checked={p.enabled}
          disabled={disabled || (!available && !p.enabled)}
          onClick={() => save({ enabled: !p.enabled })}
        />
      </SettingRow>
      {p.enabled && (
        <>
          <SettingRow
            label={tr("回答详细程度")}
            description={tr("仅用于聊天，不改变模型推理强度")}
          >
            <ChoiceMenu
              label={tr("回答详细程度")}
              value={p.verbosity}
              choices={[
                ["adaptive", tr("自适应")],
                ["concise", tr("简洁")],
                ["detailed", tr("详细")],
              ]}
              disabled={disabled}
              change={(verbosity) =>
                save({ verbosity: verbosity as Preferences["verbosity"] })
              }
            />
          </SettingRow>
          <SettingRow
            label={tr("视觉辅助")}
            description={tr("让 Codex 按需使用公式、图表和交互演示")}
          >
            <button
              className="settings-switch"
              role="switch"
              aria-label={tr("视觉辅助")}
              aria-checked={p.visuals}
              disabled={disabled}
              onClick={() => save({ visuals: !p.visuals })}
            />
          </SettingRow>
        </>
      )}
      {control.error && <p role="alert">{tr(control.error)}</p>}
    </SettingsSection>
  );
}

export function ChatSelector({
  control,
  threadId,
  disabled,
  available,
}: {
  control: Control;
  threadId: string;
  disabled: boolean;
  available: boolean;
}) {
  const { t: tr } = useLocale();
  const { mode, save, saving } = control;
  if (!mode) return null;
  const Icon = mode === "chat" ? MessageCircle : BriefcaseBusiness;
  return (
    <div className="expression-selector" data-mode={mode}>
      <ChoiceMenu
        label={tr("表达模式")}
        value={mode}
        renderValue={(text) => (
          <>
            <Icon aria-hidden />
            <span>{text}</span>
          </>
        )}
        choices={[
          ["chat", tr("聊天"), !available],
          ["work", tr("工作")],
        ]}
        blockedHint={() => tr("当前 CLI 不支持聊天表达上下文")}
        disabled={disabled || saving}
        change={(choice) =>
          save({ lastMode: choice as Mode, threadId: threadId || undefined })
        }
      />
    </div>
  );
}
