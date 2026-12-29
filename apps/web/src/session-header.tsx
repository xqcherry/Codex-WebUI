import {
  Activity,
  ChevronRight,
  Folder,
  Minimize2,
  Monitor,
  MoreHorizontal,
  PanelLeft,
  PanelRight,

  Terminal,
} from "lucide-react";
import { PlanIcon, type PlanRole } from "./plan-role";
import { useLocale } from "./i18n";
import { released } from "./release-scope";

type Props = {
  navigation: "exit" | "open" | null;
  onNavigate: () => void;
  cwd: string;
  project: string;
  title: string;
  role?: PlanRole;
  menuOpen: boolean;
  onMenu?: (target: HTMLElement, x?: number, y?: number) => void;
  environment?: "Worktree" | "Local";
  onEnvironment: () => void;
  username: string;
  connection: string;
  pending: number;
  failed: number;
  retrying: number;
  unread: number;
  running: number;
  onTasks: () => void;
  shell?: boolean;
  onShell: () => void;

  right: boolean;
  onChanges: () => void;
};

export function SessionHeader({
  navigation,
  onNavigate,
  cwd,
  project,
  title,
  role,
  menuOpen,
  onMenu,
  environment,
  onEnvironment,
  username,
  connection,
  pending,
  failed,
  retrying,
  unread,
  running,
  onTasks,
  shell,
  onShell,

  right,
  onChanges,
}: Props) {
  const { t: tr } = useLocale();
  const activity = pending
    ? pending + tr(" 待处理")
    : failed ? tr("执行失败") + " · " + failed
    : unread
      ? unread + tr(" 未读")
      : retrying ? tr("正在重试") + " · " + retrying
      : running
        ? running + tr(" 执行中")
        : "";
  return (
    <header className="session-header">
      <div className="session-row">
        <div className="session-identity">
          {navigation === "exit" && (
            <button title={tr("退出专注模式")} onClick={onNavigate}>
              <Minimize2 />
            </button>
          )}
          {navigation === "open" && (
            <button
              title={tr("展开侧栏")}
              data-opener="left"
              onClick={onNavigate}
            >
              <PanelLeft />
            </button>
          )}
          {cwd && (
            <span className="crumb" title={cwd}>
              <Folder />
              <span>{project}</span>
              <ChevronRight />
            </span>
          )}
          <strong title={title}>
            <PlanIcon role={role} />
            <span>{title}</span>
          </strong>
          {onMenu && (
            <button
              title={tr("对话操作")}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={(e) => onMenu(e.currentTarget)}
              onContextMenu={(e) => {
                e.preventDefault();
                onMenu(e.currentTarget, e.clientX, e.clientY);
              }}
            >
              <MoreHorizontal />
            </button>
          )}
        </div>
        <div className="session-status">
          {environment ? (
            <button
              className="treeToggle"
              aria-label={tr("工作树与环境") + " · " + environment}
              title={tr("工作树与环境")}
              aria-haspopup="dialog"
              onClick={onEnvironment}
            >
              <Monitor />
              <span>{environment}</span>
            </button>
          ) : (
            <small
              title={username + tr(" · 会话和执行在本机，推理需要联网")}
              role="status"
              aria-label={connection}
              data-local={connection === "Local"}
            >
              <Monitor />
              <span>{connection}</span>
            </small>
          )}
          {released("tasks") && activity && (
            <button
              className={pending ? "attention" : "task-count"}
              title={tr("任务动态")}
              aria-label={activity}
              onClick={onTasks}
            >
              <Activity />
              <span>{activity}</span>
            </button>
          )}
        </div>
        <div className="session-actions">
          {shell !== undefined && (
            <button
              title={tr("项目终端")}
              aria-expanded={shell}
              aria-keyshortcuts="Control+Backquote"
              onClick={onShell}
            >
              <Terminal />
            </button>
          )}

          <button
            title={tr("变更")}
            data-opener="right"
            aria-expanded={right}
            onClick={onChanges}
          >
            <PanelRight />
          </button>
        </div>
      </div>
    </header>
  );
}
