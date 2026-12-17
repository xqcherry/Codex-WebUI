import { Search, X, Inbox } from "lucide-react";
import { type ComponentProps, type ReactNode, useRef } from "react";
import { useLocale } from "./i18n";

const panels: Record<string, string> = {
  工作树与环境: "worktree-dialog",
  任务工作树: "worktree-dialog",
  复制到剪贴板: "copy-dialog",
  输入历史: "history-dialog",
  对话内查找: "find-dialog",
  "导出 Markdown": "export-dialog",
  会话摘要: "recap-dialog",
  搜索: "finder-dialog",
  后台终端: "background-dialog",
};
export function toolDialog(modal: string) {
  return Object.hasOwn(panels, modal)
    ? "tool-dialog " + panels[modal]
    : undefined;
}

export function ToolSearch({
  value,
  change,
  ...props
}: Omit<ComponentProps<"input">, "onChange" | "value"> & {
  value: string;
  change: (v: string) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const { t } = useLocale();
  return (
    <div className="tool-search">
      <Search aria-hidden />
      <input
        {...props}
        ref={ref}
        type="search"
        value={value}
        onChange={(e) => change(e.currentTarget.value)}
      />
      {value && (
        <button
          type="button"
          aria-label={t("清空搜索")}
          onClick={() => {
            change("");
            ref.current?.focus();
          }}
        >
          <X />
        </button>
      )}
    </div>
  );
}

export function ToolEmpty({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children?: ReactNode;
}) {
  return (
    <div className="tool-empty">
      <Inbox aria-hidden />
      <b role="status">{title}</b>
      {hint && <span>{hint}</span>}
      {children}
    </div>
  );
}
