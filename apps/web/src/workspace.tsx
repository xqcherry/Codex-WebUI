import { runPhase } from "./execution";
import type { AppIssue } from "./issue";
import { IssueView, useIssue } from "./issue-view";
import { released } from "./release-scope";
import { useLocale } from "./i18n";
import { ChoiceMenu } from "./select";
import {
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  type ReactNode,
} from "react";
import { RotateCcw, Monitor, Sun, Moon } from "lucide-react";

import { SettingLink, SettingRow, SettingsSection } from "./settings-layout";

export type MenuTarget = {
  id: string;
  cwd: string;
  name: string;
  x: number;
  y: number;
  trigger: HTMLElement;
};
export type Command = {
  label: string;
  icon: ReactNode;
  run: () => void;
  disabled?: boolean;
};

export function ThreadMenu({
  target,
  commands,
  close,
}: {
  target: MenuTarget;
  commands: Command[];
  close: () => void;
}) {
  const { t: tr } = useLocale();
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    el.style.left =
      Math.max(8, Math.min(target.x, innerWidth - el.offsetWidth - 8)) + "px";
    el.style.top =
      Math.max(8, Math.min(target.y, innerHeight - el.offsetHeight - 8)) + "px";
    el.querySelector("button")?.focus({ preventScroll: true });
    const outside = (e: Event) => {
      if (!el.contains(e.target as Node)) close();
    };
    const dismiss = () => close();
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", dismiss);
    window.addEventListener("blur", dismiss);
    window.addEventListener("scroll", outside, true);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("blur", dismiss);
      window.removeEventListener("scroll", outside, true);
    };
  }, [target, close]);
  return (
    <div
      ref={ref}
      role="menu"
      className="thread-menu"
      aria-label={tr("对话操作")}
      onKeyDown={(e) => {
        const buttons = Array.from(
          ref.current!.querySelectorAll<HTMLButtonElement>("button:enabled"),
        );
        const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
        if (e.key === "Escape" || e.key === "Tab") {
          e.stopPropagation();
          close();
          target.trigger.focus({ preventScroll: true });
          return;
        }
        if (!["Home", "End", "ArrowUp", "ArrowDown"].includes(e.key)) return;
        e.preventDefault();
        buttons[
          e.key === "Home"
            ? 0
            : e.key === "End"
              ? buttons.length - 1
              : (i + (e.key === "ArrowUp" ? -1 : 1) + buttons.length) %
                buttons.length
        ]?.focus();
      }}
    >
      <small>{target.name}</small>
      {commands.map((c) => (
        <button
          role="menuitem"
          tabIndex={-1}
          disabled={c.disabled}
          key={c.label}
          onClick={() => {
            close();
            target.trigger.focus({ preventScroll: true });
            c.run();
          }}
        >
          {c.icon}
          {tr(c.label)}
        </button>
      ))}
    </div>
  );
}

export function Appearance({
  bindings,
  theme,
  setTheme,
  compact,
  toggle,
  focused,
  focus,
  help,
}: {
  theme: string;
  bindings: Bindings;
  setTheme: (v: string) => void;
  compact: boolean;
  toggle: () => void;
  focused: boolean;
  focus: () => void;
  help: () => void;
}) {
  const { t: tr, locale, setLocale } = useLocale();
  return (
    <>
      <SettingsSection title={tr("界面")}>
        <SettingRow label={tr("语言")}>
          <ChoiceMenu
            label={tr("语言")}
            value={locale}
            choices={[
              ["en", "English"],
              ["zh-CN", "简体中文"],
            ]}
            change={(v) => setLocale(v === "zh-CN" ? "zh-CN" : "en")}
          />
        </SettingRow>
        <SettingRow label={tr("主题")} description={tr("选择应用的配色")}>
          <div className="theme-segments" role="group" aria-label={tr("主题")}>
            {(
              [
                ["system", tr("跟随系统"), Monitor],
                ["light", tr("浅色"), Sun],
                ["dark", tr("深色"), Moon],
              ] as const
            ).map(([value, title, Icon]) => (
              <button
                key={value}
                aria-pressed={theme === value}
                onClick={() => setTheme(value)}
              >
                <Icon aria-hidden="true" />
                {title}
              </button>
            ))}
          </div>
        </SettingRow>
        <SettingRow
          label={tr("紧凑模式")}
          description={tr("减少消息之间的间距")}
        >
          <button
            className="settings-switch"
            role="switch"
            aria-label={tr("紧凑模式")}
            aria-checked={compact}
            onClick={toggle}
          />
        </SettingRow>
        <SettingRow
          label={tr("专注模式")}
          description={tr("隐藏两侧面板，专注当前对话")}
        >
          <button
            className="settings-switch"
            role="switch"
            aria-label={tr("专注模式")}
            aria-checked={focused}
            onClick={focus}
          />
        </SettingRow>
      </SettingsSection>
      <SettingsSection title={tr("操作")}>
        <SettingLink
          label={tr("快捷键")}
          description={tr("查看或调整常用操作")}
          value={bindings.help && shortcutText(bindings.help)}
          action={help}
        />
      </SettingsSection>
    </>
  );
}

const initialKeys = {
  resume: "k",
  find: "f",
  new: "shift+o",
  focus: "shift+f",
  model: "shift+m",
  help: "/",
};
type Bindings = typeof initialKeys;
const choices = [
  "",
  ...Object.values(initialKeys),
  "shift+k",
  "shift+y",
  "shift+u",
  "shift+e",
  "shift+l",
  "shift+g",
];
const storageKey = "webui.shortcuts.v1";
function bindings() {
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey) ?? "null");
    const keys = Object.keys(initialKeys);
    if (
      !raw ||
      Object.keys(raw).length !== keys.length ||
      !keys.every((k) => choices.includes(raw[k]))
    )
      return initialKeys;
    const used = Object.values(raw).filter(Boolean);
    if (new Set(used).size !== used.length) return initialKeys;
    return raw as Bindings;
  } catch {
    return initialKeys;
  }
}
export function shortcutText(key: string) {
  return key
    ? (/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘ " : "Ctrl ") +
        key.toUpperCase().replace("SHIFT+", "Shift ")
    : "未绑定";
}
export function useBindings() {
  const [keys, set] = useState(bindings);
  const [error, warn] = useIssue();
  useEffect(() => {
    const update = (e: StorageEvent) => {
      if (e.key === storageKey || !e.key) set(bindings());
    };
    window.addEventListener("storage", update);
    return () => window.removeEventListener("storage", update);
  }, []);
  function save(next: Bindings) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      set(next);
      warn("");
    } catch {
      warn("浏览器拒绝保存快捷键，设置未更改");
    }
  }
  return { keys, save, error };
}
export function Shortcuts({
  keys,
  save,
  error,
}: ReturnType<typeof useBindings>) {
  const { t: tr } = useLocale();
  const labels = {
    resume: "搜索与命令",
    find: "对话内查找",
    new: "新对话",
    focus: "切换专注模式",
    model: "模型与推理强度",
    help: "快捷键帮助",
  };
  const [query, filter] = useState("");
  const names = Object.keys(labels) as (keyof Bindings)[];
  const owner = (value: string) =>
    names.find((k) => !!value && keys[k] === value);
  const normalize = (text: string) => text.toLowerCase().replace(/[\s+]/g, "");
  const matches = (label: string, chord: string) =>
    normalize(label + " " + chord).includes(normalize(query));
  const caps = (chord: string) =>
    chord
      .split(" ")
      .map((key, i) =>
        key === "/" ? <span key={i}> / </span> : <kbd key={i}>{key}</kbd>,
      );
  const common = names.filter(
    (k) => released(k) && matches(tr(labels[k]), tr(shortcutText(keys[k]))),
  );
  const groups = [
    [
      "对话",
      [
        ["发送或追加指导", "Enter"],
        ["消息换行", "Shift Enter"],
        ...(released("history")
          ? [
              ["较早的输入", "Ctrl ↑"],
              ["较新的输入或还原草稿", "Ctrl ↓"],
            ]
          : []),
        ["打开对话菜单", "Shift F10"],
      ],
    ],
    [
      "面板与终端",
      [
        ["显示或隐藏项目终端", tr("Ctrl 反引号")],
        ["终端搜索 / 复制 / 粘贴", "Ctrl Shift F / C / V"],
        ["调整分隔条宽度", "← →"],
        [released("focus") ? "关闭浮层或退出专注" : "关闭", "Esc"],
      ],
    ],
  ] as const;
  return (
    <section className="shortcuts">
      <header>
        <input
          type="search"
          aria-label={tr("搜索快捷键")}
          placeholder={tr("搜索快捷键")}
          value={query}
          onChange={(e) => filter(e.target.value)}
        />
        <button onClick={() => save(initialKeys)} title={tr("恢复默认快捷键")}>
          <RotateCcw />
          {tr("恢复默认")}
        </button>
      </header>
      <IssueView issue={error} />
      {!!common.length && <h3>{tr("常用")}</h3>}
      {common.map((k) => {
        const conflict = owner(initialKeys[k]);
        return (
          <div key={k}>
            <span>{tr(labels[k])}</span>
            {keys[k] !== initialKeys[k] && (
              <button
                className="reset-binding"
                disabled={!!conflict}
                title={
                  conflict
                    ? tr("已分配给") + " " + tr(labels[conflict])
                    : tr("恢复默认")
                }
                aria-label={tr("恢复默认") + " " + tr(labels[k])}
                onClick={() => save({ ...keys, [k]: initialKeys[k] })}
              >
                <RotateCcw />
              </button>
            )}
            <ChoiceMenu
              label={tr(labels[k]) + " " + tr("快捷键")}
              value={keys[k]}
              renderValue={caps}
              blockedHint={(key) => tr(labels[owner(key)!])}
              change={(value) => save({ ...keys, [k]: value })}
              choices={choices
                .filter((key) => !owner(key) || released(owner(key)!))
                .map((key) => [
                  key,
                  tr(shortcutText(key)),
                  !!key && keys[k] !== key && !!owner(key),
                ])}
            />
          </div>
        );
      })}
      {groups.map(([title, rows]) => {
        const visible = rows.filter(([label, chord]) =>
          matches(tr(label), chord),
        );
        return visible.length ? (
          <section key={title}>
            <h3>{tr(title)}</h3>
            {visible.map(([label, chord]) => (
              <div key={label}>
                <span>{tr(label)}</span>
                <span>{caps(chord)}</span>
              </div>
            ))}
          </section>
        ) : null;
      })}
      {!common.length &&
        !groups.some(([, rows]) =>
          rows.some(([label, chord]) => matches(tr(label), chord)),
        ) && <p role="status">{tr("未找到快捷键")}</p>}
    </section>
  );
}

export type Task = {
  issue?: AppIssue;
  receipt?: string;
  subagentRoot?: string;
  threadId: string;
  cwd: string;
  status?: string;
  title?: string;
};
export function outcome(status?: string) {
  switch (status) {
    case "completed":
      return "已完成";
    case "failed":
      return "执行失败";
    case "interrupted":
      return "已中断";
    default:
      return "已结束";
  }
}
export function TaskList({
  running,
  waiting,
  finished,
  names,
  open,
  clear,
  center,
}: {
  running: Task[];
  waiting: string[];
  finished: Task[];
  names: Map<string, string>;
  open: (cwd: string, id: string) => void;
  clear: () => void;
  center: () => void;
}) {
  const { t: tr } = useLocale();
  function item(task: Task, state: string) {
    return (
      <button
        className="task"
        key={task.threadId}
        onClick={() => open(task.cwd, task.threadId)}
      >
        <span>
          {task.subagentRoot && tr("子代理") + " · "}
          {names.get(task.threadId) || task.title || tr("新对话")}
          <small title={task.cwd}>{task.cwd}</small>
        </span>
        <strong data-waiting={waiting.includes(task.threadId)}>
          {tr(state)}
        </strong>
      </button>
    );
  }
  const active = new Map(running.map((t) => [t.threadId, t]));
  const ended = [
    ...new Map(
      finished
        .filter((t) => !active.has(t.threadId))
        .map((t) => [t.threadId, t]),
    ).values(),
  ].reverse();
  const pending = [...active.values()].filter((t) =>
    waiting.includes(t.threadId),
  );
  const other = [...active.values()].filter(
    (t) => !waiting.includes(t.threadId),
  );
  function group(title: string, rows: Task[], state?: string) {
    if (!rows.length) return null;
    return (
      <section>
        <div className="bar">
          <h3>
            {tr(title)} · {rows.length}
          </h3>
          {!state && <button onClick={clear}>{tr("全部标为已读")}</button>}
        </div>
        {rows.map((t) => item(t, state ?? outcome(t.status)))}
      </section>
    );
  }
  return (
    <section className="tasks">
      {group("待处理", pending, "待处理")}
      {group(
        "执行失败",
        other.filter((t) => runPhase(t) === "failed"),
        "执行失败",
      )}
      {group(
        "正在重试",
        other.filter((t) => runPhase(t) === "retrying"),
        "正在重试",
      )}
      {group(
        "执行中",
        other.filter((t) => runPhase(t) === "working"),
        "执行中",
      )}
      {group("未读结果", ended)}
      {!active.size && !ended.length && (
        <p role="status">{tr("当前没有运行中的任务或未读结果")}</p>
      )}
      {released("agents") && (
        <button className="task-center-link" onClick={center}>
          {tr("查看全部任务")} →
        </button>
      )}
    </section>
  );
}
