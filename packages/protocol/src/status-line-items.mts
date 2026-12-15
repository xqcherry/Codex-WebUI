import { titleFields } from "./title-items.mts";

// Codex CLI 0.177.4 StatusLineItem; unavailable runtime values are omitted.
const { "app-name": _app, activity: _activity, ...shared } = titleFields;
export const statusFields = {
  ...shared,
  hostname: "主机名称",
  "pull-request-number": "拉取请求编号",
  "branch-changes": "分支改动",
  permissions: "权限配置",
  "approval-mode": "审批方式",
  "context-window-size": "上下文窗口大小",
  "raw-output": "原始输出",
  "workspace-headline": "工作区通知",
  profile: "CLI 配置档",
  provider: "模型提供商",
} as const;
export type StatusField = keyof typeof statusFields;
const aliases: Readonly<Record<string, StatusField>> = {
  "model-name": "model",
  project: "project-name",
  "project-root": "project-name",
  status: "run-state",
  approval: "approval-mode",
  "context-usage": "context-used",
  "session-id": "thread-id",
  "model-provider": "provider",
};
export const defaultStatusLine: readonly StatusField[] = [
  "model-with-reasoning",
  "current-dir",
  "thread-name",
];
export const defaultStatusColors = true;

export function statusField(id: string): StatusField | undefined {
  if (Object.hasOwn(statusFields, id)) return id as StatusField;
  if (Object.hasOwn(aliases, id)) return aliases[id];
}
export function statusArguments(arg: string) {
  const fields: StatusField[] = [];
  let colors: boolean | undefined;
  let clear = false;
  let positional = false;
  for (const token of arg.trim().split(/\s+/)) {
    if (!positional && token === "--") {
      positional = true;
    } else if (!positional && token === "--clear") {
      if (clear) return undefined;
      clear = true;
    } else if (
      !positional &&
      (token === "--colors" || token === "--no-colors")
    ) {
      const next = token === "--colors";
      if (colors !== undefined && colors !== next) return undefined;
      colors = next;
    } else {
      const field = statusField(token);
      if (!field) return undefined;
      if (!fields.includes(field)) fields.push(field);
    }
  }
  if (
    (clear && fields.length) ||
    (!clear && !fields.length && colors === undefined)
  )
    return undefined;
  return { fields: clear || fields.length ? fields : undefined, colors };
}
