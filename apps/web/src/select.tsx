import { useLocale } from "./i18n";
import {
  type ReactNode,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Check, ChevronDown } from "lucide-react";

type Choice = readonly [value: string, label: string, disabled?: boolean];

export function ChoiceMenu({
  label,
  value,
  choices,
  change,
  disabled = false,
  placeholder = "请选择",
  renderValue,
  blockedHint,
}: {
  label: string;
  value: string;
  choices: readonly Choice[];
  change: (value: string) => void;
  disabled?: boolean;
  placeholder?: string;
  renderValue?: (text: string) => ReactNode;
  blockedHint?: (key: string) => string;
}) {
  const { t: tr } = useLocale();
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const [open, show] = useState(false);
  const preferLast = useRef(false);
  const typing = useRef({ text: "", time: 0 });
  const selected =
    choices.find(([key]) => key === value)?.[1] ?? tr(placeholder);
  const unavailable = disabled || !choices.some(([, , blocked]) => !blocked);
  function rows() {
    return Array.from(
      popup.current?.querySelectorAll<HTMLButtonElement>(
        "button:not(:disabled)",
      ) ?? [],
    );
  }
  function close() {
    popup.current?.hidePopover();
    trigger.current?.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    const button = trigger.current;
    const menu = popup.current;
    if (!open || !button || !menu) return;
    const place = () => {
      const rect = button.getBoundingClientRect();
      const viewport = window.visualViewport;
      const x = (viewport?.offsetLeft ?? 0) + 8;
      const y = (viewport?.offsetTop ?? 0) + 8;
      const w = (viewport?.width ?? innerWidth) - 16;
      const bottom = y + (viewport?.height ?? innerHeight) - 16;
      if (rect.bottom <= y || rect.top >= bottom) {
        menu.hidePopover();
        return;
      }
      const below = bottom - rect.bottom - 4;
      const above = rect.top - y - 4;
      const flip = below < Math.min(220, above);
      menu.style.width =
        Math.max(0, Math.min(w, Math.max(220, Math.min(400, rect.width)))) +
        "px";
      menu.style.maxHeight =
        Math.max(0, Math.min(320, flip ? above : below)) + "px";
      menu.style.left =
        Math.max(x, Math.min(rect.left, x + w - menu.offsetWidth)) + "px";
      menu.style.top =
        (flip ? rect.top - menu.offsetHeight - 4 : rect.bottom + 4) + "px";
      menu.dataset.positioned = "true";
    };
    place();
    const options = rows();
    (
      options.find((el) => el.getAttribute("aria-selected") === "true") ??
      options.at(preferLast.current ? -1 : 0)
    )?.focus();
    typing.current = { text: "", time: 0 };
    preferLast.current = false;
    const resize = new ResizeObserver(place);
    resize.observe(menu);
    resize.observe(button);
    document.addEventListener("scroll", place, true);
    addEventListener("resize", place);
    window.visualViewport?.addEventListener("resize", place);
    window.visualViewport?.addEventListener("scroll", place);
    return () => {
      delete menu.dataset.positioned;
      resize.disconnect();
      document.removeEventListener("scroll", place, true);
      removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("scroll", place);
    };
  }, [open]);
  useLayoutEffect(() => {
    if (unavailable) popup.current?.hidePopover();
  }, [unavailable]);
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="choice-trigger"
        aria-haspopup="listbox"
        aria-label={tr(label)}
        aria-description={selected}
        aria-expanded={open}
        aria-controls={id}
        disabled={unavailable}
        popoverTarget={id}
        title={selected}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            preferLast.current = e.key === "ArrowUp";
            popup.current?.showPopover();
          }
        }}
      >
        <span>{renderValue ? renderValue(selected) : selected}</span>
        <ChevronDown aria-hidden="true" />
      </button>
      <div
        className="choice-popup"
        ref={popup}
        popover="auto"
        role="listbox"
        aria-label={tr(label)}
        id={id}
        onToggle={(e) => show(e.currentTarget.matches(":popover-open"))}
        onKeyDown={(e) => {
          if (e.key === "Tab" || e.key === "Escape") {
            if (e.key === "Escape") e.preventDefault();
            e.stopPropagation();
            close();
            return;
          }
          const options = rows();
          if (!options.length) return;
          const i = options.indexOf(e.target as HTMLButtonElement);
          if (["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) {
            e.preventDefault();
            options[
              e.key === "Home"
                ? 0
                : e.key === "End"
                  ? options.length - 1
                  : i < 0
                    ? 0
                    : (i + (e.key === "ArrowUp" ? -1 : 1) + options.length) %
                      options.length
            ].focus();
            return;
          }
          if (
            e.key.length !== 1 ||
            e.key === " " ||
            e.ctrlKey ||
            e.metaKey ||
            e.altKey ||
            e.nativeEvent.isComposing
          )
            return;
          const now = performance.now();
          const key = e.key.toLocaleLowerCase();
          const text =
            now - typing.current.time <= 650 ? typing.current.text + key : key;
          typing.current = { text, time: now };
          const prefix = [...text].every((c) => c === key) ? key : text;
          const order = [...options.slice(i + 1), ...options.slice(0, i + 1)];
          const match = order.find((option) =>
            option.textContent?.toLocaleLowerCase().startsWith(prefix),
          );
          if (match) {
            e.preventDefault();
            match.focus();
          }
        }}
      >
        {open &&
          choices.map(([key, name, blocked]) => (
            <button
              key={key}
              type="button"
              tabIndex={-1}
              role="option"
              aria-selected={key === value}
              data-choice-value={key}
              disabled={blocked}
              onClick={() => {
                close();
                change(key);
              }}
            >
              {name}
              {blocked && blockedHint && <small>{blockedHint(key)}</small>}
              {key === value && <Check aria-hidden="true" />}
            </button>
          ))}
      </div>
    </>
  );
}
