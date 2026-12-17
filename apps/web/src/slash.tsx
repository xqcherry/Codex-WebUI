import { released } from "./release-scope";
import { useLocale } from "./i18n";
import { Fragment, useLayoutEffect, useState, type KeyboardEvent } from "react";

export type AppCommand = {
  name: string;
  label: string;
  argument?: string;
  inlineSubmission?: boolean;
  shortcut?: string;
  available?: boolean;
  disabledReason?: string;
  run: (argument?: string, source?: "preset") => void;
};

function parseCommand(text: string, commands: AppCommand[]) {
  const inline = /^\/([\p{L}\d_-]+)[ \t]+([\s\S]*)$/u.exec(text);
  const acceptsInline =
    inline &&
    commands.some(
      (command) =>
        command.inlineSubmission && command.name === inline[1].toLowerCase(),
    );
  return acceptsInline
    ? inline
    : /^\/([\p{L}\d_-]*)(?:[ \t]+([^\r\n]*))?$/u.exec(text);
}

export function exactCommand(text: string, commands: AppCommand[]) {
  const match = parseCommand(text, commands);
  if (!match) return;
  const argument = match[2]?.trim() || "";
  const command = commands.find(
    (candidate) =>
      candidate.name === match[1].toLowerCase() &&
      candidate.available !== false &&
      (!argument || candidate.argument),
  );
  return command && { command, argument };
}

export function matchCommands(commands: AppCommand[], text: string) {
  const query = text.trim().toLowerCase();
  function score({ name, label }: AppCommand) {
    if (!query || name === query || label === query) return 0;
    if (name.startsWith(query) || label.startsWith(query)) return 1;
    const value = name + " " + label.toLowerCase();
    if (value.includes(query)) return 2;
    // Short ASCII queries must not trigger unrelated commands by scattered letters.
    if (/^[a-z]{1,2}$/.test(query)) return Infinity;
    let position = 0;
    for (const char of query) {
      const next = value.indexOf(char, position);
      if (next < 0) return Infinity;
      position = next + 1;
    }
    return 3;
  }
  return commands
    .filter(
      (c) =>
        (c.available !== false || !!c.disabledReason) && score(c) < Infinity,
    )
    .sort((a, b) => score(a) - score(b));
}

const groups = [
  [
    "会话工具",
    "new resume rename fork clear copy find history templates export recap compact archive delete",
  ],
  ["模型与执行", "model fast permissions plan goal review diff"],
  ["任务与代理", "agents tasks subagents side btw ps stop automations"],
  [
    "项目与扩展",
    "project worktree pwd cwd init import skills mcp hooks plugins experimental memories",
  ],
  ["外观与交互", "title statusline theme focus density window"],
  ["设置与帮助", "status usage warnings config presets help logout"],
] as const;
const groupOf = new Map(
  groups.flatMap(([, names], index) =>
    names.split(" ").map((name) => [name, index] as const),
  ),
);
const group = (name: string) => groupOf.get(name) ?? groups.length - 1;
const order = new Map(
  Array.from(groupOf.keys(), (name, index) => [name, index]),
);

export function useSlash(
  text: string,
  draft: string,
  commands: AppCommand[],
  clear: () => void,
) {
  const { t: tr } = useLocale();
  // A command may become unavailable between renders. Keep identity, not a row number.
  const [cursor, setCursor] = useState<{
    draft: string;
    name?: string;
    closed?: boolean;
  }>({ draft });
  // Most commands remain single-line. Only a command that explicitly submits
  // its argument as a prompt may preserve line breaks from pasted text.
  // Reserve deferred names even with multiline arguments: never send them as chat.
  const name = /^\/([\w-]+)(?=\s|$)/.exec(text)?.[1].toLowerCase();
  const deferred =
    name && !released(name) && commands.some((c) => c.name === name);
  const parsed = deferred ? null : parseCommand(text, commands);
  const query = parsed?.[1].toLowerCase() ?? "";
  const argument = parsed?.[2]?.trim() || "";
  const matches = parsed
    ? matchCommands(
        commands
          .filter((c) => released(c.name))
          .map((c) =>
            c.available === false && !c.disabledReason
              ? { ...c, disabledReason: tr("暂不可用") }
              : c,
          ),
        query,
      ).filter((c) => !argument || (c.argument && c.name === query))
    : [];
  if (!query)
    matches.sort(
      (a, b) =>
        (order.get(a.name) ?? Infinity) - (order.get(b.name) ?? Infinity),
    );
  const closed = cursor.draft === draft && cursor.closed;
  const explicit = cursor.draft === draft && cursor.name;
  const index = closed
    ? -1
    : explicit
      ? matches.findIndex((c) => c.name === explicit)
      : 0;
  const active = matches[index];
  const reset = () => setCursor({ draft });
  const direct =
    !!active &&
    (explicit ||
      !query ||
      active.name.startsWith(query) ||
      active.label.toLowerCase().includes(query));
  const reserved = !!parsed || !!deferred || /^\/[\p{L}\d_-]+\s/u.test(text);
  useLayoutEffect(() => {
    if (active)
      document
        .getElementById("slash-" + active.name)
        ?.scrollIntoView({ block: "nearest" });
  }, [active?.name, draft, query]);
  function choose(command: AppCommand) {
    if (command.available === false) return;
    reset();
    if (!command.inlineSubmission || !argument) clear();
    command.run(argument);
  }
  function keydown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (
      !reserved ||
      closed ||
      e.shiftKey ||
      e.metaKey ||
      e.ctrlKey ||
      e.altKey ||
      e.nativeEvent.isComposing
    )
      return false;
    if (e.key === "Escape") setCursor({ draft, closed: true });
    else if (matches.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      const direction = e.key === "ArrowDown" ? 1 : -1;
      let next = index;
      for (let n = 0; n < matches.length; n++) {
        next = (next + direction + matches.length) % matches.length;
        if (matches[next].available !== false) {
          setCursor({ draft, name: matches[next].name });
          break;
        }
      }
    } else if (e.key === "Enter" || e.key === "Tab") {
      if (!active && e.key === "Tab") return false;
      if (active && !e.repeat && (direct || e.key === "Tab")) choose(active);
    } else return false;
    e.preventDefault();
    e.stopPropagation();
    return true;
  }
  return {
    reset,
    keydown,
    reserved,
    run:
      direct && active && active.available !== false
        ? () => choose(active)
        : undefined,
    menu:
      reserved &&
      !closed &&
      (matches.length ? (
        <div
          className="slash"
          role="listbox"
          aria-label={tr("斜杠命令")}
          id="slash-list"
        >
          {matches.map((command, i) => (
            <Fragment key={command.name}>
              {!query &&
                (!i || group(matches[i - 1].name) !== group(command.name)) && (
                  <div role="presentation" className="slash-group">
                    {tr(groups[group(command.name)][0])}
                  </div>
                )}
              <button
                id={"slash-" + command.name}
                role="option"
                disabled={command.available === false}
                tabIndex={-1}
                aria-selected={index === i}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(command)}
              >
                <b>/{command.name}</b>
                <small>
                  {command.label}
                  {command.argument && <span> · {command.argument}</span>}
                  {command.available === false && (
                    <span className="slash-hint">
                      {" "}
                      · {command.disabledReason}
                    </span>
                  )}
                </small>
                {command.shortcut && <kbd>{command.shortcut}</kbd>}
              </button>
            </Fragment>
          ))}
          {active && !direct && (
            <small className="slash-confirm">
              {tr("模糊匹配，请按 Tab 或点选命令")}
            </small>
          )}
        </div>
      ) : (
        <small className="slash-hint" role="status">
          {tr("命令或参数不可用。输入 / 查看列表，普通消息请在 / 前加空格")}
        </small>
      )),
    selected: active && "slash-" + active.name,
  };
}
