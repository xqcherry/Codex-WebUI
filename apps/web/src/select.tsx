import { useId, useLayoutEffect, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";

export function ChoiceMenu({
  label,
  value,
  choices,
  change,
}: {
  label: string;
  value: string;
  choices: [string, string][];
  change: (value: string) => void;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const [open, show] = useState(false);
  const index = Math.max(
    0,
    choices.findIndex(([key]) => key === value),
  );
  const selected = choices[index][1];
  function close() {
    show(false);
    trigger.current?.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    const button = trigger.current,
      menu = popup.current;
    if (!open || !button || !menu) return;
    const position = () => {
      const rect = button.getBoundingClientRect();
      const viewport = window.visualViewport;
      const top = (viewport?.offsetTop ?? 0) + 8;
      const bottom = top + (viewport?.height ?? innerHeight) - 16;
      const below = bottom - rect.bottom,
        above = rect.top - top;
      const flip = below < 180 && above > below;
      menu.style.maxHeight =
        Math.min(300, Math.max(48, (flip ? above : below) - 5)) + "px";
      menu.style.left =
        Math.max(8, Math.min(rect.left, innerWidth - menu.offsetWidth - 8)) +
        "px";
      menu.style.top =
        (flip ? rect.top - menu.offsetHeight - 4 : rect.bottom + 4) + "px";
    };
    position();
    menu.querySelector<HTMLElement>("[aria-selected=true]")?.focus();
    const outside = (e: Event) => {
      if (
        !button.contains(e.target as Node) &&
        !menu.contains(e.target as Node)
      )
        show(false);
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    document.addEventListener("scroll", position, true);
    window.addEventListener("resize", position);
    window.visualViewport?.addEventListener("resize", position);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
      document.removeEventListener("scroll", position, true);
      window.removeEventListener("resize", position);
      window.visualViewport?.removeEventListener("resize", position);
    };
  }, [open]);
  return (
    <>
      <button
        ref={trigger}
        className="choice-trigger"
        aria-haspopup="listbox"
        aria-label={label}
        aria-description={selected}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        title={selected}
        onClick={() => show(!open)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            show(true);
          }
        }}
      >
        <span>{selected}</span>
        <ChevronDown />
      </button>
      {open && (
        <div
          className="choice-popup"
          ref={popup}
          role="listbox"
          aria-label={label}
          id={id}
          onKeyDown={(e) => {
            if (e.key === "Tab" || e.key === "Escape") {
              if (e.key === "Escape") e.preventDefault();
              e.stopPropagation();
              close();
              return;
            }
            const rows = Array.from(e.currentTarget.querySelectorAll("button"));
            const i = rows.indexOf(e.target as HTMLButtonElement);
            if (["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) {
              e.preventDefault();
              rows[
                e.key === "Home"
                  ? 0
                  : e.key === "End"
                    ? rows.length - 1
                    : (i + (e.key === "ArrowUp" ? -1 : 1) + rows.length) %
                      rows.length
              ].focus();
            }
          }}
        >
          {choices.map(([key, name], i) => (
            <button
              key={key}
              tabIndex={-1}
              role="option"
              aria-selected={index === i}
              onClick={() => {
                change(key);
                close();
              }}
            >
              {name}
              {index === i && <Check />}
            </button>
          ))}
        </div>
      )}
    </>
  );
}
