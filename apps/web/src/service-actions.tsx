import { useLocale } from "./i18n";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { ChevronLeft, MoreHorizontal, RefreshCw } from "lucide-react";

export default function ServiceActions({
  back,
  refresh,
  busy,
  label,
  path,
}: {
  back: () => void;
  refresh: () => void;
  busy: boolean;
  label: string;
  path?: string;
}) {
  const { t: tr } = useLocale();
  return (
    <div className="service-actions">
      <button onClick={back}>
        <ChevronLeft />
        {tr("返回设置")}
      </button>
      <Dropdown.Root modal={false}>
        <Dropdown.Trigger disabled={busy} aria-label={tr("更多操作")}>
          <MoreHorizontal />
        </Dropdown.Trigger>
        <Dropdown.Content
          className="settings-project-menu"
          align="end"
          sideOffset={5}
        >
          {path && <div className="config-path">{path}</div>}
          <Dropdown.Item onSelect={refresh}>
            <RefreshCw />
            {tr(label)}
          </Dropdown.Item>
        </Dropdown.Content>
      </Dropdown.Root>
    </div>
  );
}
