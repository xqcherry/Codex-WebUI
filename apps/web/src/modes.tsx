import { ListChecks } from "lucide-react";
import { useLocale } from "./i18n";

export function PlanToggle({
  active,
  disabledReason,
  onToggle,
}: {
  active: boolean;
  disabledReason?: string;
  onToggle: () => void;
}) {
  const { t: tr } = useLocale();
  return (
    <button
      type="button"
      className="plan-toggle"
      aria-label={tr("Plan 模式")}
      aria-pressed={active}
      disabled={!!disabledReason}
      aria-description={disabledReason}
      title={disabledReason || tr(active ? "退出 Plan 模式" : "进入 Plan 模式")}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onToggle}
    >
      <ListChecks aria-hidden />
      <span>Plan</span>
    </button>
  );
}
