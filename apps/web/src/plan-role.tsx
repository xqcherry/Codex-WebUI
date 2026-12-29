import { ClipboardList, Hammer } from "lucide-react";
import { useLocale } from "./i18n";

export type PlanRole = "source" | "implementation" | "both";

export function PlanIcon({
  role,
  nativeTitle = true,
}: { role?: PlanRole; nativeTitle?: boolean }) {
  const { t } = useLocale();
  if (!role) return null;
  const Icon = role === "source" ? ClipboardList : Hammer;
  const label = t(role === "source" ? "计划会话" : role === "both" ? "实施会话（也是计划来源）" : "实施会话");
  return (
    <span className="plan-role" title={nativeTitle ? label : undefined} role="img" aria-label={label}>
      <Icon aria-hidden="true" />
    </span>
  );
}
