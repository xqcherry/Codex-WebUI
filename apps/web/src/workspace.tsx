import { useLayoutEffect, useRef, type ReactNode } from "react";
import {
  Monitor,
  Sun,
  Moon,
  AlignJustify,
  Maximize2,
  Keyboard,
  Check,
} from "lucide-react";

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
      aria-label="对话操作"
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
          {c.label}
        </button>
      ))}
    </div>
  );
}

export function Appearance({
  theme,
  setTheme,
  compact,
  toggle,
  focus,
  help,
}: {
  theme: string;
  setTheme: (v: string) => void;
  compact: boolean;
  toggle: () => void;
  focus: () => void;
  help: () => void;
}) {
  return (
    <section className="appearance" aria-label="外观">
      <div className="theme-row">
        外观
        <div role="group" aria-label="主题">
          {(
            [
              ["system", "跟随系统", Monitor],
              ["light", "浅色", Sun],
              ["dark", "深色", Moon],
            ] as const
          ).map(([value, title, Icon]) => (
            <button
              key={value}
              aria-pressed={theme === value}
              onClick={() => setTheme(value)}
            >
              <Icon />
              {title}
            </button>
          ))}
        </div>
      </div>
      <button aria-pressed={compact} onClick={toggle}>
        <AlignJustify />
        紧凑模式{compact && <Check />}
      </button>
      <button onClick={focus}>
        <Maximize2 />
        专注模式<kbd>Ctrl ⇧ F</kbd>
      </button>
      <button onClick={help}>
        <Keyboard />
        快捷键<kbd>Ctrl /</kbd>
      </button>
    </section>
  );
}

export function Shortcuts() {
  return (
    <section className="shortcuts">
      {[
        ["搜索与命令", "Ctrl K"],
        ["对话内查找", "Ctrl F"],
        ["新对话", "Ctrl Shift O"],
        ["切换专注模式", "Ctrl Shift F"],
        ["模型与推理强度", "Ctrl Shift M"],
        ["显示或隐藏项目终端", "Ctrl 反引号"],
        ["终端搜索 / 复制 / 粘贴", "Ctrl Shift F / C / V"],
        ["快捷键帮助", "Ctrl /"],
        ["发送或追加指导", "Enter"],
        ["消息换行", "Shift Enter"],
        ["较早的输入", "Ctrl ↑"],
        ["较新的输入或还原草稿", "Ctrl ↓"],
        ["打开对话菜单", "Shift F10"],
        ["调整分隔条宽度", "← →"],
        ["关闭浮层或退出专注", "Esc"],
      ].map(([action, keys]) => (
        <div key={action}>
          {action}
          <span>
            {keys.split(" ").map((key) => (
              <kbd key={key}>{key}</kbd>
            ))}
          </span>
        </div>
      ))}
      <p>macOS 可用 ⌘ 代替 Ctrl。对话菜单和分隔条快捷键需先聚焦对应控件。</p>
    </section>
  );
}

export type Task = {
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
}: {
  running: Task[];
  waiting: string[];
  finished: Task[];
  names: Map<string, string>;
  open: (cwd: string, id: string) => void;
  clear: () => void;
}) {
  function item(task: Task, state: string) {
    return (
      <button
        className="task"
        key={task.threadId}
        onClick={() => open(task.cwd, task.threadId)}
      >
        <span>
          {names.get(task.threadId) || task.title || "新对话"}
          <small>{task.cwd}</small>
        </span>
        <strong data-waiting={state === "待处理"}>{state}</strong>
      </button>
    );
  }
  const ended = finished.filter(
    (t) => !running.some((r) => r.threadId === t.threadId),
  );
  return (
    <section className="tasks">
      {running.length > 0 && <small>当前任务 · {running.length}</small>}
      {running
        .filter((t) => waiting.includes(t.threadId))
        .map((t) => item(t, "待处理"))}
      {running
        .filter((t) => !waiting.includes(t.threadId))
        .map((t) => item(t, "执行中"))}
      {ended.length > 0 && (
        <>
          <div className="bar">
            <small>未读结果 · {ended.length}</small>
            <button onClick={clear}>全部标为已读</button>
          </div>
          {ended
            .slice()
            .reverse()
            .map((t) => item(t, outcome(t.status)))}
        </>
      )}
      {!running.length && !ended.length && (
        <p role="status">当前没有运行中的任务或未读结果。</p>
      )}
    </section>
  );
}
