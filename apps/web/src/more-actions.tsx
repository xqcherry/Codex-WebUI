import { Ellipsis } from "lucide-react";
import { useId, useRef, type ReactNode } from "react";
import { useLocale } from "./i18n";

export function MoreActions({
  label,
  children,
  disabled,
}: {
  label?: string;
  children: ReactNode;
  disabled?: boolean;
}) {
  const { t: tr } = useLocale();
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        type="button"
        ref={trigger}
        popoverTarget={id}
        disabled={disabled}
        aria-label={label ?? tr("更多操作")}
        title={tr("更多操作")}
      >
        <Ellipsis size={17} />
      </button>
      <div
        popover="auto"
        id={id}
        className="more-actions"
        onBeforeToggle={(e) => {
          if (e.newState !== "open" || !trigger.current) return;
          const rect = trigger.current.getBoundingClientRect();
          const menu = e.currentTarget;
          const top = window.visualViewport?.offsetTop ?? 0;
          const bottom = top + (window.visualViewport?.height ?? innerHeight);
          const above = rect.top - top > bottom - rect.bottom;
          menu.style.left = Math.max(8, rect.right - 210) + "px";
          menu.style.top = above ? "auto" : rect.bottom + 5 + "px";
          menu.style.bottom = above
            ? innerHeight - rect.top + 5 + "px"
            : "auto";
          menu.style.maxHeight =
            Math.max(36, (above ? rect.top - top : bottom - rect.bottom) - 12) +
            "px";
        }}
        onToggle={(e) => {
          if (e.newState === "open")
            e.currentTarget.querySelector("button")?.focus();
        }}
        onClick={(e) => {
          if ((e.target as Element).closest("button"))
            e.currentTarget.hidePopover();
        }}
        onKeyDown={(e) => {
          if (!["ArrowDown", "ArrowUp"].includes(e.key)) return;
          e.preventDefault();
          const buttons = Array.from(
            e.currentTarget.querySelectorAll("button:not(:disabled)"),
          ) as HTMLButtonElement[];
          buttons[
            (buttons.indexOf(document.activeElement as HTMLButtonElement) +
              (e.key === "ArrowDown" ? 1 : -1) +
              buttons.length) %
              buttons.length
          ]?.focus();
        }}
      >
        {children}
      </div>
    </>
  );
}
