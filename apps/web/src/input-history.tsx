import { ToolEmpty, ToolSearch } from "./tool-panel";
import { CornerDownLeft } from "lucide-react";
import { useLocale } from "./i18n";
import {
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
  type KeyboardEvent,
} from "react";

// Only confirmed text from this tab. Never reconstruct input from native
// userMessage items: those may include expanded files and skill instructions.
export function useInputHistory(
  key: string,
  text: string,
  restore: (text: string, start: number, end: number) => void,
) {
  const [entries, update] = useState<{ id: string; value: string }[]>([]);
  const cursor = useRef<
    | {
        key: string;
        index: number;
        original: string;
        start: number;
        end: number;
      }
    | undefined
  >(undefined);
  function reset() {
    cursor.current = undefined;
  }
  useLayoutEffect(reset, [key]);
  const rows = entries.filter((row) => row.id === key);
  function record(id: string, value: string) {
    if (cursor.current?.key === id) reset();
    update((old) =>
      [
        { id, value },
        ...old.filter((row) => row.id !== id || row.value !== value),
      ].slice(0, 50),
    );
  }
  function keyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (
      e.shiftKey ||
      e.altKey ||
      !rows.length ||
      !["ArrowUp", "ArrowDown"].includes(e.key)
    )
      return false;
    if (!e.ctrlKey && !e.metaKey && (text || e.key !== "ArrowUp")) return false;
    const input = e.currentTarget;
    const state = cursor.current ?? {
      key,
      index: -1,
      original: text,
      start: input.selectionStart,
      end: input.selectionEnd,
    };
    if (state.index === -1 && e.key === "ArrowDown") return false;
    const index = Math.min(
      rows.length - 1,
      state.index + (e.key === "ArrowUp" ? 1 : -1),
    );
    e.preventDefault();
    e.stopPropagation();
    if (index < 0) {
      reset();
      restore(state.original, state.start, state.end);
    } else {
      cursor.current = { ...state, index };
      const value = rows[index].value;
      restore(value, value.length, value.length);
    }
    return true;
  }
  return { record, reset, keyDown, rows };
}

export function InputHistory({
  rows,
  insert,
}: {
  rows: { value: string }[];
  insert: (value: string) => void;
}) {
  const { t: tr } = useLocale();
  const [filter, set] = useState("");
  const matches = rows.filter((row) =>
    row.value.toLowerCase().includes(filter.trim().toLowerCase()),
  );
  return (
    <section
      className="input-history"
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        const targets = Array.from(
          e.currentTarget.querySelectorAll<HTMLElement>("input,.history-item"),
        );
        const index = targets.indexOf(e.target as HTMLElement);
        if (index < 0) return;
        if (e.key === "Enter" && index === 0 && matches.length) {
          e.preventDefault();
          insert(matches[0].value);
        }
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          targets[
            (index + (e.key === "ArrowDown" ? 1 : -1) + targets.length) %
              targets.length
          ].focus();
        }
      }}
    >
      <ToolSearch
        autoFocus
        aria-label={tr("搜索已发送的输入")}
        placeholder={tr("搜索当前对话已发送的文字")}
        value={filter}
        change={set}
      />
      <small>{tr("仅本标签页 · 点击插入文字，不重复添加附件或技能")}</small>
      {!matches.length ? (
        <ToolEmpty title={tr("没有匹配的输入")} />
      ) : (
        <div className="tool-body">
          {matches.map(({ value }, i) => (
            <button
              className="history-item"
              key={i}
              onClick={() => insert(value)}
            >
              <span>{value}</span>
              <CornerDownLeft />
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

export function useComposerHeight(
  editor: RefObject<HTMLTextAreaElement | null>,
  text: string,
  archived: boolean,
) {
  useLayoutEffect(() => {
    const input = editor.current;
    if (!input || CSS.supports("field-sizing", "content")) return;
    const measure = () => {
      const top = input.scrollTop;
      input.style.height = "auto";
      input.style.height = input.scrollHeight + "px";
      input.scrollTop = top;
    };
    measure();
    let width = input.clientWidth;
    const observer = new ResizeObserver(() => {
      if (width === input.clientWidth) return;
      width = input.clientWidth;
      measure();
    });
    observer.observe(input);
    return () => observer.disconnect();
  }, [editor, text, archived]);
}
