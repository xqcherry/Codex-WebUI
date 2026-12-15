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

// Keep keyboard navigation inside the visible drawer. Modal dialogs use
// the browser's own focus management and always take precedence.
export function useDrawer(drawer: "left" | "right" | null) {
  useEffect(() => {
    if (!drawer) return;
    const panel = document.querySelector<HTMLElement>(
      '[data-panel="' + drawer + '"]',
    );
    if (!panel) return;
    const previous = document.activeElement;
    const selector =
      'button:not(:disabled),input:not(:disabled),select:not(:disabled),summary,[tabindex="0"]';
    const controls = () =>
      Array.from(panel.querySelectorAll<HTMLElement>(selector)).filter(
        (e) => e.getClientRects().length > 0,
      );
    panel.querySelector<HTMLElement>("button")?.focus();
    function key(e: KeyboardEvent) {
      if (e.key !== "Tab" || document.querySelector("dialog[open]")) return;
      const all = controls();
      const idx = all.indexOf(document.activeElement as HTMLElement);
      if (idx < 0 || (e.shiftKey ? idx === 0 : idx === all.length - 1)) {
        e.preventDefault();
        all.at(e.shiftKey ? -1 : 0)?.focus();
      }
    }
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
