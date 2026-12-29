import {runLabels, runPhase} from "../execution";
import { useSortable } from "@dnd-kit/sortable";
import { ProjectDrag } from "./ProjectDrag";
import type { ProjectMove } from "../project-order";
import {
  memo,
  useRef,
  useLayoutEffect,
  type RefObject,
  useState,
  useMemo,
  useEffect,
  type ComponentProps,
  type ReactNode,
} from "react";
import {
  ChevronRight,
  GripVertical,
  Folder,
  FolderPlus,
  Pin,

  SquarePen,
  Star,
} from "lucide-react";
import { useLocale } from "../i18n";
import { displayPath, type Project } from "../dialogs";
import { TooltipButton, TooltipGroup } from "../tooltip-button";
import { PlanIcon } from "../plan-role";
import { groupThreads, pageSize, projectPage } from "./model/navigation";
import type { Thread, FetchState } from "./model/types";
type Select = (cwd: string, id?: string) => void;
type ThreadState = {
  id: string;
  label: (thread: Thread) => string;
  showMenu: (
    trigger: HTMLElement,
    id: string,
    path: string,
    name: string,
    x?: number,
    y?: number,
  ) => void;
  pins: ReadonlySet<string>;
  waiting: string[];
  running: Record<string, Parameters<typeof runPhase>[0]>;
  ended: Map<string, string>;
};
type RowActions = { select: Select; showMenu: ThreadState["showMenu"] };

const ThreadRow = memo(function ThreadRow({
  t,
  title,
  active,
  pinned,
  status,
  actions,
  starred,
  draft,
}: {
  t: Thread;
  title: string;
  active: boolean;
  pinned: boolean;
  status?: string;
  actions: RefObject<RowActions>;
  starred: boolean;
  draft: boolean;
}) {
  const { t: tr, locale } = useLocale();
  return (
    <TooltipButton
      className={"thread " + (active ? "active" : "")}
      tooltip={title}
      aria-current={active ? "page" : undefined}
      onContextMenu={(e) => {
        e.preventDefault();
        actions.current.showMenu(
          e.currentTarget,
          t.id,
          t.cwd,
          title,
          e.clientX,
          e.clientY,
        );
      }}
      onKeyDown={(e) => {
        if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
          e.preventDefault();
          actions.current.showMenu(e.currentTarget, t.id, t.cwd, title);
        }
      }}
      onClick={() => actions.current.select(t.cwd, t.id)}
    >
      <span>
        {pinned && <Pin className="thread-pin" aria-label={tr("已置顶")} />}
        {starred && <Star className="favorite" aria-label={tr("已收藏")} />}
        {draft && <b className="draft">{tr("草稿")}</b>}
        <PlanIcon role={t.planRole} nativeTitle={false} />
        <span className="thread-title">{title}</span>
      </span>
      <small>
        {status ??
          new Date(t.updatedAt).toLocaleDateString(locale, {
            month: "numeric",
            day: "numeric",
          })}
      </small>
    </TooltipButton>
  );
});

function FavoritesSection({ children }: { children: ReactNode }) {
  const { t: tr } = useLocale();
  return (
    <section className="favorites">
      <small>{tr("收藏 · 本次连接")}</small>
      {children}
    </section>
  );
}
function ProjectHeader({
  handle,
  path,
  home,
  expanded,
  pinned,
  draft,
  name,
  activity,
  toggle,
  select,
}: {
  handle?: ReactNode;
  path: string;
  home?: string;
  expanded: boolean;
  pinned: boolean;
  draft: boolean;
  name?: string;
  activity?: string;
  toggle: (path: string) => void;
  select: Select;
}) {
  const { t: tr } = useLocale();
  return (
    <div className="folder">
      <TooltipButton
        tooltip={displayPath(path, home)} aria-description={displayPath(path, home)}
        aria-expanded={expanded}
        onClick={() => toggle(path)}
      >
        <ChevronRight className="disclosure" aria-hidden="true" />
        {pinned ? <Pin /> : <Folder />}
        <span>
          {draft && <b className="draft">{tr("草稿")}</b>}
          {name}
        </span>
        {!expanded && activity && (
          <small className="project-activity">{tr(activity)}</small>
        )}
      </TooltipButton>
      {handle}
      <button title={tr("新建项目对话")} onClick={() => select(path)}>
        <SquarePen />
      </button>
    </div>
  );
}
function ProjectGroup({
  enabled,
  saving,
  indicator,
  threads,
  row,
  ...header
}: ComponentProps<typeof ProjectHeader> & {
  enabled: boolean;
  saving: boolean;
  indicator?: "before" | "after";
  threads?: Thread[];
  row: (thread: Thread) => ReactNode;
}) {
  const { t } = useLocale();
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, isDragging } =
    useSortable({
      id: header.path,
      disabled: {
        draggable: !enabled || saving,
        droppable: !enabled || saving,
      },
      animateLayoutChanges: () => false,
    });
  return (
    <section
      ref={setNodeRef}
      className="project-group"
      data-insert={indicator}
      data-dragging={isDragging || undefined}
    >
      <ProjectHeader
        {...header}
        handle={
          enabled && (
            <button
              ref={setActivatorNodeRef}
              className="project-grip"
              {...attributes}
              {...listeners}
              aria-roledescription={t("排序手柄")}
              aria-label={t("移动项目") + " " + header.name}
            >
              <GripVertical aria-hidden="true" />
            </button>
          )
        }
      />
      {header.expanded && threads?.map(row)}
    </section>
  );
}
export function SidebarNavigation({
  archive,
  projects,
  paths,
  projectNames,
  home,
  projectActivity,
  expandedPaths,
  toggle,
  list,
  stars,
  hasDraft,
  select,
  add,
  thread,
  issues, pinsFailed,
  retryPins,
  projectsState,
  savingOrder,
  moveProject,
  threadsState,
  retry,
  cursor,
  loadingMore,
  more,
}: {
  archive: boolean;
  projects: Project[];
  paths: string[];
  projectNames: Map<string, string>;
  home?: string;
  projectActivity: Map<string, string>;
  expandedPaths: string[];
  toggle: (path: string) => void;
  list: Thread[];
  stars: string[];
  hasDraft: (key: string) => boolean;
  select: Select;
  add: () => void;
  thread: ThreadState;
  issues: React.ReactNode; pinsFailed: boolean;
  retryPins: () => void;
  projectsState: FetchState;
  savingOrder: boolean;
  moveProject: (command: ProjectMove) => void;
  threadsState: FetchState;
  retry: () => void;
  cursor: string;
  loadingMore: boolean;
  more: (cursor: string) => void;
}) {
  const { t: tr, locale } = useLocale();
  const { groups, favorites } = useMemo(
    () => groupThreads(list, stars, thread.pins),
    [list, stars, thread.pins],
  );
  const [pathQuery, filterPaths] = useState("");
  const [pathPage, goToPage] = useState(0);
  const { query, visible, currentPage, lastPage } = useMemo(
    () => projectPage(paths, pathQuery, pathPage),
    [paths, pathQuery, pathPage],
  );
  const pinned = useMemo(
    () => new Set(projects.filter((p) => p.pinned).map((p) => p.cwd)),
    [projects],
  );
  const sortable = useMemo(() => {
    if (query) return [];
    const registered = new Set(projects.map((p) => p.cwd));
    return visible.filter((path) => registered.has(path));
  }, [projects, visible, query]);
  const identity = JSON.stringify(
    sortable.map((path) => [path, pinned.has(path)]).sort(),
  );
  const expanded = useMemo(() => new Set(expandedPaths), [expandedPaths]);
  useEffect(() => {
    goToPage(0);
    filterPaths("");
  }, [archive]);

  // App callbacks close over drafts and selection. Keep them current without
  // repainting every row on each streaming delta or editor keystroke.
  const actions = useRef({ select, showMenu: thread.showMenu });
  useLayoutEffect(() => {
    actions.current = { select, showMenu: thread.showMenu };
  }, [select, thread.showMenu]);
  const starred = useMemo(() => new Set(stars), [stars]);
  const row = (t: Thread) => (
    <ThreadRow
      key={t.id}
      t={t}
      title={thread.label(t)}
      active={thread.id === t.id}
      pinned={thread.pins.has(t.id)}
      actions={actions}
      status={
        thread.waiting.includes(t.id)
          ? tr("待处理")
          : thread.running[t.id]
            ? tr(runLabels[runPhase(thread.running[t.id])])
            : thread.ended.get(t.id)
      }
      starred={starred.has(t.id)}
      draft={hasDraft(t.id)}
    />
  );
  return (
    <>
      <div className="bar project-heading">
        <small>
          {archive ? tr("已归档") : locale === "en" ? "Projects" : "项目"}
        </small>
        <button title={tr("添加项目")} onClick={add}>
          <FolderPlus />
        </button>
      </div>
      {paths.length > pageSize && (
        <div className="project-filter">
          <input
            type="search"
            aria-label={tr("筛选项目路径")}
            placeholder={tr("筛选项目路径")}
            value={pathQuery}
            onChange={(e) => {
              filterPaths(e.target.value);
              goToPage(0);
            }}
          />
          {lastPage > 0 && (
            <>
              <button
                title={tr("上一页项目")}
                disabled={!currentPage}
                onClick={() => goToPage(currentPage - 1)}
              >
                ‹
              </button>
              <small>
                {currentPage + 1}/{lastPage + 1}
              </small>
              <button
                title={tr("下一页项目")}
                disabled={currentPage === lastPage}
                onClick={() => goToPage(currentPage + 1)}
              >
                ›
              </button>
            </>
          )}
        </div>
      )}
      <TooltipGroup><nav key={currentPage + ":" + query}>{issues}
        {projectsState === "error" || threadsState === "error" ? (
          <div className="nav-state" role="alert">
            <span>
              {projectsState === "error" && threadsState === "error"
                ? tr("项目和对话未能更新")
                : projectsState === "error"
                  ? tr("项目列表未能更新")
                  : tr("对话列表未能更新")}
            </span>
            <button onClick={retry}>

              {tr("重新读取项目和对话")}
            </button>
          </div>
        ) : projectsState === "loading" || threadsState === "loading" ? (
          <div className="nav-state" role="status">
            {tr("正在读取项目和对话…")}
          </div>
        ) : archive && !list.length && !cursor ? (
          <div className="nav-state" role="status">
            {tr("暂无已归档对话")}
          </div>
        ) : !paths.length && !cursor ? (
          <div className="nav-state">
            <span>{tr("添加项目后，可以在这里查看和继续对话")}</span>
            <button onClick={add}>
              <FolderPlus />
              {tr("选择本机目录")}
            </button>
          </div>
        ) : null}
        {pinsFailed && !archive && (
          <div className="nav-state" role="alert">
            <span>{tr("置顶对话未能更新")}</span>
            <button onClick={retryPins}>{tr("重新读取置顶对话")}</button>
          </div>
        )}
        {!visible.length && query && (
          <small role="status">{tr("没有匹配的项目")}</small>
        )}
        {favorites.length > 0 && (
          <FavoritesSection>{favorites.map(row)}</FavoritesSection>
        )}
        <ProjectDrag
          key={identity}
          items={sortable}
          pinned={pinned}
          names={projectNames}
          move={moveProject}
        >
          {(preview) =>
            visible.map((path) => (
              <ProjectGroup
                key={path}
                enabled={sortable.includes(path)}
                saving={savingOrder}
                indicator={
                  preview?.anchorCwd === path ? preview.position : undefined
                }
                threads={groups.get(path)}
                row={row}
                path={path}
                home={home}
                name={projectNames.get(path)}
                draft={hasDraft("draft:" + path)}
                activity={projectActivity.get(path)}
                pinned={pinned.has(path)}
                expanded={expanded.has(path)}
                toggle={toggle}
                select={select}
              />
            ))
          }
        </ProjectDrag>
        {cursor && (
          <button disabled={loadingMore} onClick={() => more(cursor)}>
            {loadingMore ? tr("正在加载…") : tr("加载更多")}
          </button>
        )}
      </nav></TooltipGroup>
    </>
  );
}
