import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { MoreHorizontal } from "lucide-react";

export default function ProjectSettingsMenu({
  name,
  pinned,
  canUp,
  canDown,
  action,
}: {
  name: string;
  pinned: boolean;
  canUp: boolean;
  canDown: boolean;
  action: (op: "pin" | "up" | "down" | "remove") => void;
}) {
  return (
    <Dropdown.Root modal={false}>
      <Dropdown.Trigger
        className="settings-project-trigger"
        aria-label={name + "的项目操作"}
      >
        <MoreHorizontal aria-hidden="true" />
      </Dropdown.Trigger>
      <Dropdown.Content
        className="settings-project-menu"
        align="end"
        sideOffset={5}
      >
        <Dropdown.Item onSelect={() => action("pin")}>
          {pinned ? "取消固定" : "固定"}
        </Dropdown.Item>
        <Dropdown.Item disabled={!canUp} onSelect={() => action("up")}>
          上移
        </Dropdown.Item>
        <Dropdown.Item disabled={!canDown} onSelect={() => action("down")}>
          下移
        </Dropdown.Item>
        <Dropdown.Separator />
        <Dropdown.Item
          onSelect={() => {
            if (confirm("移除「" + name + "」的授权？不会删除本机文件。"))
              action("remove");
          }}
        >
          移除授权
        </Dropdown.Item>
      </Dropdown.Content>
    </Dropdown.Root>
  );
}
