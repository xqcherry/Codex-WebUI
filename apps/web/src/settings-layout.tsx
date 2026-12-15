import { useLocale } from "./i18n";
import {
  lazy,
  Suspense,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ChevronRight, Folder, Lock, Pin } from "lucide-react";
import { type Project } from "./dialogs";

const ProjectSettingsMenu = lazy(() => import("./settings-project-menu"));

const categories = [
  ["account", "账号与模型"],
  ["appearance", "外观与交互"],
  ["desktop", "通知与桌面"],
  ["projects", "项目与权限"],
  ["extensions", "技能与扩展"],
  ["network", "网络与代理"],
  ["diagnostics", "本机诊断"],
  ["updates", "关于与更新"],
] as const;
export type SettingsCategory = (typeof categories)[number][0];
export type OpenSetting = (page: string) => void;

export function SettingsSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="settings-section">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

export function SettingRow({
  label,
  description,
  children,
}: {
  label: ReactNode;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <div className="setting-row">
      <span className="setting-label">
        {label}
        {description && <small>{description}</small>}
      </span>
      <div className="setting-value">{children}</div>
    </div>
  );
}

export function SettingLink({
  label,
  description,
  value,
  action,
}: {
  label: string;
  description?: string;
  value?: string;
  action: () => void;
}) {
  const { t: tr } = useLocale();
  return (
    <button
      className="setting-row setting-link"
      type="button"
      aria-label={tr(label)}
      onClick={action}
    >
      <span className="setting-label">
        {tr(label)}
        {description && <small>{description}</small>}
      </span>
      <span className="setting-value">
        {value && <small>{value}</small>}
        <ChevronRight aria-hidden="true" />
      </span>
    </button>
  );
}

export function SettingsLayout({
  category,
  choose,
  overview,
  render,
  lock,
  network = false,
}: {
  category: SettingsCategory;
  choose: (category: SettingsCategory) => void;
  overview: (category: SettingsCategory, open: OpenSetting) => ReactNode;
  render: (page: string, back: () => void) => ReactNode;
  lock: () => void;
  network?: boolean;
}) {
  const { t: tr } = useLocale();
  const id = useId();
  const [page, setPage] = useState("");
  const body = useRef<HTMLDivElement>(null);
  const rail = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const positions = useRef<Partial<Record<SettingsCategory, number>>>({});
  const opener = useRef<string | null>(null);
  const backToRow = useRef(false);
  const title = categories.find(([value]) => value === category)![1];
  function remember() {
    if (!page && body.current)
      positions.current[category] = body.current.scrollTop;
  }
  function open(next: string) {
    remember();
    const active = document.activeElement;
    opener.current =
      active instanceof HTMLButtonElement
        ? active.getAttribute("aria-label")
        : null;
    setPage(next);
  }
  function back() {
    backToRow.current = true;
    setPage("");
  }
  useLayoutEffect(() => {
    const area = body.current;
    if (!area) return;
    area.scrollTop = page ? 0 : (positions.current[category] ?? 0);
    if (backToRow.current) {
      backToRow.current = false;
      const button = [...area.querySelectorAll("button[aria-label]")].find(
        (el) => el.getAttribute("aria-label") === opener.current,
      );
      if (button instanceof HTMLElement) button.focus({ preventScroll: true });
      else heading.current?.focus({ preventScroll: true });
    } else if (page) {
      heading.current?.focus({ preventScroll: true });
    }
    const active = rail.current?.querySelector('[aria-current="page"]');
    if (active && rail.current!.scrollWidth > rail.current!.clientWidth)
      active.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [category, page]);

  return (
    <div className="settings-layout">
      <aside className="settings-nav" aria-label={tr("设置导航")}>
        <div
          className="settings-categories"
          role="navigation"
          aria-label={tr("设置分类")}
          ref={rail}
        >
          {categories
            .filter(([value]) => value !== "network" || network)
            .map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-controls={id}
                aria-current={category === value ? "page" : undefined}
                onClick={() => {
                  remember();
                  choose(value);
                  setPage("");
                }}
              >
                {tr(label)}
              </button>
            ))}
        </div>
        <button className="settings-lock" type="button" onClick={lock}>
          <Lock aria-hidden="true" />
          {tr("锁定并断开")}
        </button>
      </aside>
      <div
        className="settings-content"
        ref={body}
        id={id}
        role="region"
        aria-labelledby={id + "-title"}
      >
        <h2 ref={heading} id={id + "-title"} tabIndex={-1}>
          {tr(page || title)}
        </h2>
        {page ? render(page, back) : overview(category, open)}
      </div>
    </div>
  );
}

export function AuthorizedProjects({
  projects,
  names,
  action,
  add,
}: {
  projects: Project[];
  names: ReadonlyMap<string, string>;
  add: () => void;
  action: (path: string, op: string) => Promise<void>;
}) {
  const { t: tr } = useLocale();
  const ordered = [
    ...projects.filter((p) => p.pinned),
    ...projects.filter((p) => !p.pinned),
  ];
  return (
    <section className="settings-section">
      <div className="settings-section-heading">
        <h3>
          {tr("已授权项目")} <small>{projects.length}</small>
        </h3>
        <button type="button" aria-label={tr("添加项目")} onClick={add}>
          {tr("添加项目")}
        </button>
      </div>
      {!projects.length && (
        <p>{tr("添加项目后，可以在这里固定、排序或移除授权。")}</p>
      )}
      <ul className="settings-projects">
        {ordered.map((p, index) => {
          const name = names.get(p.cwd) || p.cwd.split("/").at(-1) || p.cwd;
          return (
            <li key={p.cwd} className="setting-row">
              <Folder aria-hidden="true" />
              <span className="project-name">{name}</span>
              {p.pinned && <Pin role="img" aria-label={tr("已固定")} />}
              {!p.available && <small>{tr("目录已失效")}</small>}
              <Suspense fallback={null}>
                <ProjectSettingsMenu
                  name={name}
                  pinned={p.pinned}
                  canUp={ordered
                    .slice(0, index)
                    .some((x) => x.pinned === p.pinned)}
                  canDown={ordered
                    .slice(index + 1)
                    .some((x) => x.pinned === p.pinned)}
                  action={(op) => void action(p.cwd, op)}
                />
              </Suspense>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
