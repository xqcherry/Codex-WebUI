type Action = {
  type: string;
  id: string;
  commandActions?: { type: string }[];
  status?: string;
  exitCode?: number;
  tool?: string;
  server?: string;
};
export function actionKind(item: Action) {
  if (item.type === "webSearch") return "search";
  if (item.type === "fileChange") return "change";
  if (item.type === "commandExecution") {
    const actions = item.commandActions;
    if (
      actions?.length &&
      actions.every((a) => a.type === "read" || a.type === "listFiles")
    )
      return "read";
    if (actions?.some((a) => a.type === "search")) return "search";
    return "command";
  }
  if (item.type === "mcpToolCall") return "mcp";
}
export const actionLabels = {
  read: "读取文件",
  change: "文件变更",
  search: "搜索",
  command: "运行命令",
  mcp: "调用工具",
};
export function grouped<T extends Action>(
  items: T[],
  pending?: (item: T) => boolean,
  chat = false,
) {
  const result: (
    T | { type: "activityGroup"; id: string; children: T[]; title: string }
  )[] = [];
  let last = "",
    group: T[] = [];
  for (const item of items) {
    const kind = actionKind(item);
    const key =
      kind && item.status === "completed" && !item.exitCode && !pending?.(item)
        ? chat && kind !== "change"
          ? "operations"
          : JSON.stringify([kind, item.type, item.server, item.tool])
        : "";
    if (kind && key && key === last) {
      group.push(item);
      if (group.length === 2)
        result[result.length - 1] = {
          type: "activityGroup",
          id: group[0].id,
          children: group,
          title: key === "operations" ? "已完成操作" : actionLabels[kind],
        };
    } else {
      group = [item];
      result.push(item);
    }
    last = key;
  }
  return result;
}
