import { Check, Folder, Terminal, Box, ScanSearch } from "lucide-react";
import { ToolSteps } from "./tool-panel";
import { useLocale } from "./i18n";

const providers = { "claude-code": "Claude Code", cursor: "Cursor" };
export type Source = keyof typeof providers;
export type Operation = "scan" | "preview" | "apply";

export function ImportWizard({
  source,
  change,
  target,
  action,
  scan,
  pending,
  count,
  preview,
  done,
}: {
  source: Source;
  change?: (value: Source) => void;
  target: string;
  action: string;
  scan: () => void;
  pending?: Operation;
  count?: number;
  preview: boolean;
  done: boolean;
}) {
  const { t } = useLocale();
  const step = done
    ? 4
    : pending === "apply" || preview || pending === "preview"
      ? 3
      : pending === "scan"
        ? 1
        : count !== undefined
          ? 2
          : 0;
  return (
    <>
      <ToolSteps
        labels={["选择来源", "扫描内容", "选择内容", "预览确认", "完成迁移"]}
        step={step}
      />
      {!preview && change && (
        <div
          className="import-providers"
          role="group"
          aria-label={t("迁移来源")}
        >
          {(["claude-code", "cursor"] as const).map((key) => {
            const Icon = key === "cursor" ? Box : Terminal;
            return (
              <button
                type="button"
                key={key}
                aria-pressed={source === key}
                disabled={!!pending}
                onClick={() => {
                  if (key !== source) change(key);
                }}
              >
                <Icon size={18} />
                {providers[key]}
                <span>{source === key && <Check size={13} />}</span>
              </button>
            );
          })}
        </div>
      )}
      <div className="import-target">
        <Folder size={17} aria-hidden />
        <div>
          <small>
            {preview || !change ? providers[source] + " → " : ""}
            {t("目标位置")}
          </small>
          <code>{target}</code>
        </div>
        {!preview && (
          <button
            type="button"
            className="solid"
            disabled={!!pending}
            onClick={scan}
          >
            <ScanSearch size={16} />
            {t(action)}
          </button>
        )}
      </div>
      {pending ? (
        <div role="status" className="import-progress">
          {t(
            pending === "scan"
              ? "正在扫描"
              : pending === "preview"
                ? "正在生成预览…"
                : "正在写入…",
          )}
          <progress />
        </div>
      ) : !preview && !done && count !== undefined ? (
        <strong className="import-count">
          {t("扫描结果")} · {count}
        </strong>
      ) : null}
    </>
  );
}
