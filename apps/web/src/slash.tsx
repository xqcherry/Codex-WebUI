import { released } from "./release-scope";
import { useLocale } from "./i18n";
import { useLayoutEffect, useState, type KeyboardEvent } from "react";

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
    .filter((c) => (c.available !== false || !!c.disabledReason) && score(c) < Infinity)
    .sort((a, b) => score(a) - score(b));
}

export function useSlash(
  text: string,
  draft: string,
  commands: AppCommand[],
  clear: () => void,
) {
  const { t: tr } = useLocale();
  const [cursor, setCursor] = useState({ draft, index: 0 });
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
        commands.filter((c) => released(c.name)),
        query,
      ).filter((c) => !argument || (c.argument && c.name === query))
    : [];
  const index = cursor.draft === draft ? cursor.index : 0;
  const active = matches[index];
  const reset = () => setCursor({ draft, index: 0 });
  useLayoutEffect(() => {
    if (active)
      document
        .getElementById("slash-" + active.name)
        ?.scrollIntoView({ block: "nearest" });
  }, [active?.name, draft]);
  function choose(command: AppCommand) {
    if (command.available === false) return;
    reset();
    if (!command.inlineSubmission || !argument) clear();
    command.run(argument);
  }
  function keydown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (!parsed || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey)
      return false;
    if (e.key === "Escape" && index >= 0) {
      setCursor({ draft, index: -1 });
    } else if (active && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      setCursor({
        draft,
        index:
          (index + (e.key === "ArrowDown" ? 1 : -1) + matches.length) %
          matches.length,
      });
    } else if (active && (e.key === "Tab" || e.key === "Enter")) {
      choose(active);
    } else return false;
    e.preventDefault();
    e.stopPropagation();
    return true;
  }
  return {
    reset,
    keydown,
    reserved: !!parsed || !!deferred,
    run: active && active.available !== false ? () => choose(active) : undefined,
    menu:
      (parsed || deferred) &&
      index >= 0 &&
      (matches.length ? (
        <div
          className="slash"
          role="listbox"
          aria-label={tr("斜杠命令")}
          id="slash-list"
        >
          {matches.map((command, i) => (
            <button
              key={command.name}
              id={"slash-" + command.name}
              role="option"
              disabled={command.available === false}
              tabIndex={-1}
              aria-selected={index === i}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(command)}
            >
              /{command.name}
              {command.argument && <span>[{command.argument}]</span>}
              <small>{command.disabledReason || tr(command.label)}</small>
            </button>
          ))}
        </div>
      ) : (
        <small className="slash-hint" role="status">
          {tr("命令或参数不可用。输入 / 查看列表，普通消息请在 / 前加空格")}
        </small>
      )),
    selected: active && "slash-" + active.name,
  };
}
