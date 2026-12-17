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
  生成项目指令: "manage-dialog",
  预览项目指令: "manage-dialog",
  项目迁移: "manage-dialog",
  用户设置迁移: "manage-dialog",
  项目记忆迁移: "manage-dialog",
  用户插件迁移: "manage-dialog",
  历史会话迁移: "manage-dialog",
  "Hooks 与扩展": "manage-dialog",
  "插件市场": "manage-dialog",
  "管理市场来源": "manage-dialog",
  "实验选项": "manage-dialog",
  "本机记忆": "manage-dialog",
  "窗口标题": "manage-dialog",
  "CLI 状态栏": "manage-dialog",
  "预设": "manage-dialog",
  "自动化与收件箱": "manage-dialog",
  "永久删除对话": "manage-dialog",
  "语法主题": "manage-dialog",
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

export function ToolSteps({
  labels,
  step,
}: {
  labels: string[];
  step: number;
}) {
  const { t } = useLocale();
  return (
    <ol className="tool-steps">
      {labels.map((label, i) => (
        <li
          key={label}
          aria-current={step === i ? "step" : undefined}
          data-done={i < step}
        >
          <span>{i + 1}</span>
          {t(label)}
        </li>
      ))}
    </ol>
  );
}
