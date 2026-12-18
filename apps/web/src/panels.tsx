import { useLocale } from "./i18n";
import { useEffect, useState } from "react";
export function usePanels(left: boolean) {
  const { t: tr } = useLocale();
  const [width, set] = useState(innerWidth);
  useEffect(() => {
    const resize = () => set(innerWidth);
    addEventListener("resize", resize);
    return () => removeEventListener("resize", resize);
  }, []);
  function clamp(side: string, w: number) {
    return side === "left"
      ? Math.min(380, Math.max(208, w))
      : Math.min(640, Math.max(320, w));
  }
  const [sizes, change] = useState({
    left: clamp("left", +localStorage.leftWidth || 264),
    right: clamp("right", +localStorage.rightWidth || 400),
  });
  const narrow = width < Math.max(760, 560 + sizes.left);
  const overlay = width < 560 + sizes.right + (left ? sizes.left : 0);
  function handle(side: "left" | "right") {
    const update = (w: number) => {
      const size = Math.round(clamp(side, w));
      change((old) => ({ ...old, [side]: size }));
      localStorage.setItem(side + "Width", String(size));
    };
    return (
      <div
        className="grip"
        role="separator"
        aria-orientation="vertical"
        aria-label={side === "left" ? tr("侧栏宽度") : tr("面板宽度")}
        tabIndex={0}
        aria-valuemin={clamp(side, 0)}
        aria-valuemax={clamp(side, Infinity)}
        aria-valuenow={sizes[side]}
        aria-valuetext={sizes[side] + tr(" 像素")}
        onDoubleClick={() => update(side === "left" ? 264 : 400)}
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId))
            update(side === "left" ? e.clientX : width - e.clientX);
        }}
        onKeyDown={(e) => {
          if (["Home", "End", "ArrowLeft", "ArrowRight"].includes(e.key))
            e.preventDefault();
          if (e.key === "Home" || e.key === "End")
            update(e.key === "Home" ? 0 : Infinity);
          if (["ArrowLeft", "ArrowRight"].includes(e.key))
            update(
              sizes[side] +
                (e.key === "ArrowLeft" ? -10 : 10) * (side === "left" ? 1 : -1),
            );
        }}
      />
    );
  }
  return { sizes, handle, narrow, overlay, restoreSizes: change };
}

// Even showModal() can send Tab to the browser chrome after the last field.
// Keep native tab order between controls, wrapping only at the boundaries.
export function cycleTab(
  panel: HTMLElement,
  event: Pick<
    KeyboardEvent,
    "key" | "shiftKey" | "defaultPrevented" | "preventDefault"
  >,
) {
  if (event.key !== "Tab" || event.defaultPrevented) return;
  const controls = Array.from(
    panel.querySelectorAll<HTMLElement>(
      'button,input,textarea,select,summary,a[href],[tabindex],[contenteditable="true"]',
    ),
  ).filter(
    (el) =>
      el.tabIndex >= 0 &&
      !el.matches(":disabled") &&
      !el.closest("[inert]") &&
      el.getClientRects().length > 0,
  );
  const active = document.activeElement;
  const edge = controls.at(event.shiftKey ? 0 : -1);
  // Programmatically focused headings and notices are not Tab stops.
  if (active && panel.contains(active) && edge && active !== edge) {
    const next = event.shiftKey
      ? Node.DOCUMENT_POSITION_PRECEDING
      : Node.DOCUMENT_POSITION_FOLLOWING;
    if (active.compareDocumentPosition(edge) & next) return;
  }
  event.preventDefault();
  controls.at(event.shiftKey ? -1 : 0)?.focus();
}

// The visible modal takes precedence over a drawer underneath it.
export function useDrawer(drawer: "left" | "right" | null) {
  useEffect(() => {
    if (!drawer) return;
    const panel = document.querySelector<HTMLElement>(
      '[data-panel="' + drawer + '"]',
    );
    if (!panel) return;
    const previous = document.activeElement;
    panel.focus({ preventScroll: true });
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || document.querySelector("dialog[open]")) return;
      cycleTab(panel, e);
    };
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("keydown", key);
      const target =
        previous instanceof HTMLElement &&
        previous.isConnected &&
        previous !== document.body
          ? previous
          : document.querySelector<HTMLElement>(
              '[data-opener="' + drawer + '"]',
            );
      if (!document.querySelector("dialog[open]"))
        target?.focus({ preventScroll: true });
    };
  }, [drawer]);
}
