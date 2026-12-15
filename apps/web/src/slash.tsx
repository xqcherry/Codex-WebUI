import { useState, type KeyboardEvent } from "react";

const registry = [
  { name: "model", label: "模型与推理强度" },
  { name: "status", label: "账户和连接状态" },
  { name: "diff", label: "本轮变更" },
] as const;
type Command = (typeof registry)[number]["name"];

export function useSlash(
  text: string,
  draft: string,
  execute: (name: Command) => void,
) {
  const [cursor, setCursor] = useState({ draft, index: 0 });
  const query = text.slice(1).toLowerCase();
  const matches = /^\/[^\s/]*$/u.test(text)
    ? registry.filter(
        ({ name, label }) => name.startsWith(query) || label.includes(query),
      )
    : [];
  const index = cursor.draft === draft ? cursor.index : 0;
  const active = matches[index];
  const reset = () => setCursor({ draft, index: 0 });
  function choose(name: Command) {
    reset();
    execute(name);
  }
  function keydown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (!active || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey)
      return false;
    switch (e.key) {
      case "ArrowDown":
      case "ArrowUp":
        setCursor({
          draft,
          index:
            (index + (e.key === "ArrowDown" ? 1 : -1) + matches.length) %
            matches.length,
        });
        break;
      case "Escape":
        setCursor({ draft, index: -1 });
        break;
      case "Tab":
      case "Enter":
        choose(active.name);
        break;
      default:
        return false;
    }
    e.preventDefault();
    e.stopPropagation();
    return true;
  }
  return {
    reset,
    keydown,
    reserved: matches.length > 0,
    run: active ? () => choose(active.name) : undefined,
    menu: active && (
      <div
        className="slash"
        role="listbox"
        aria-label="斜杠命令"
        id="slash-list"
      >
        {matches.map(({ name, label }, i) => (
          <button
            key={name}
            id={"slash-" + name}
            role="option"
            tabIndex={-1}
            aria-selected={index === i}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => choose(name)}
          >
            /{name}
            <small>{label}</small>
          </button>
        ))}
      </div>
    ),
    selected: active && "slash-" + active.name,
  };
}
