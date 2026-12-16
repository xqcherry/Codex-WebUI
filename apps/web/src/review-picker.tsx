import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Check, ChevronDown, Search } from "lucide-react";
import { anchorPopover } from "./popover";
import { useLocale } from "./i18n";

type Item = { key: string; name: string; detail: string; id: string };

export function ReviewPicker({
  label,
  placeholder,
  search,
  items,
  value,
  disabled,
  change,
  children,
}: {
  label: string;
  placeholder: string;
  search: string;
  items: Item[];
  value: string;
  disabled: boolean;
  change: (key: string) => void;
  children?: ReactNode;
}) {
  const { t } = useLocale();
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const [open, show] = useState(false);
  const [query, filter] = useState("");
  const [index, highlight] = useState(0);
  const selected = items.find((item) => item.key === value);
  const needle = query.trim().toLowerCase();
  const rows = items.filter((item) =>
    [item.name, item.id, item.detail].some((s) =>
      s.toLowerCase().includes(needle),
    ),
  );
  const active = rows[index] ? index : 0;

  useLayoutEffect(() => {
    if (!open) return;
    const button = trigger.current!,
      panel = popup.current!;
    const cleanup = anchorPopover(
      button,
      panel,
      Math.max(260, button.offsetWidth),
      false,
    );
    panel.querySelector("input")?.focus({ preventScroll: true });
    return cleanup;
  }, [open]);

  useLayoutEffect(() => {
    if (open)
      document
        .getElementById(id + active)
        ?.scrollIntoView({ block: "nearest" });
  }, [open, active, query, id]);

  function close() {
    popup.current?.hidePopover();
    trigger.current?.focus({ preventScroll: true });
  }
  function choose(item: Item) {
    close();
    change(item.key);
  }
  return (
    <>
      <button
        type="button"
        ref={trigger}
        disabled={disabled}
        className="review-trigger"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={selected?.name}
        popoverTarget={id + "-popup"}
        onClick={() => {
          filter("");
          highlight(
            Math.max(
              0,
              items.findIndex((i) => i.key === value),
            ),
          );
        }}
      >
        <span>{selected?.name || placeholder}</span>
        {selected?.id && <code>{selected.id.slice(0, 9)}</code>}
        <ChevronDown />
      </button>
      <div
        ref={popup}
        id={id + "-popup"}
        className="choice-popup review-picker"
        popover="auto"
        onBlur={(e) => {
          if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget))
            e.currentTarget.hidePopover();
        }}
        onToggle={(e) => show(e.currentTarget.matches(":popover-open"))}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            close();
          }
        }}
      >
        {open && (
          <>
            <label>
              <Search />
              <input
                type="search"
                role="combobox"
                aria-expanded="true"
                aria-controls={id}
                aria-activedescendant={rows.length ? id + active : undefined}
                aria-label={search}
                placeholder={search}
                value={query}
                onChange={(e) => {
                  filter(e.target.value);
                  highlight(0);
                }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === "Enter") {
                    e.preventDefault();
                    if (rows[active]) choose(rows[active]);
                  } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                    e.preventDefault();
                    if (rows.length)
                      highlight(
                        (active +
                          (e.key === "ArrowDown" ? 1 : -1) +
                          rows.length) %
                          rows.length,
                      );
                  }
                }}
              />
            </label>
            <div id={id} role="listbox" aria-label={label}>
              {rows.map((item, i) => (
                <button
                  type="button"
                  role="option"
                  id={id + i}
                  key={item.key}
                  tabIndex={-1}
                  aria-selected={value === item.key}
                  data-highlight={active === i}
                  title={item.name + " " + item.id}
                  onClick={() => choose(item)}
                >
                  <span>
                    {item.name}
                    <small>{item.detail}</small>
                  </span>
                  {value === item.key && <Check />}
                </button>
              ))}
            </div>
            {!rows.length && <small role="status">{t("没有匹配的结果")}</small>}
            {children}
          </>
        )}
      </div>
    </>
  );
}
