import {
  createContext,
  useContext,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";

type Dismiss = () => void;
const ActiveTip = createContext<RefObject<Dismiss | null> | null>(null);

export function TooltipGroup({ children }: { children: ReactNode }) {
  const active = useRef<Dismiss | null>(null);
  return <ActiveTip value={active}>{children}</ActiveTip>;
}

type TooltipButtonProps = Omit<ComponentProps<"button">, "title"> & {
  tooltip: string;
};

export function TooltipButton({ tooltip, ...props }: TooltipButtonProps) {
  const active = useContext(ActiveTip);
  const tip = useRef<HTMLDivElement>(null);
  const id = useId();
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [visible, setVisible] = useState(false);

  function hide() {
    setAnchor(null);
    setVisible(false);
  }

  useLayoutEffect(() => {
    if (!anchor) return;
    if (active) {
      active.current?.();
      active.current = hide;
    }
    const controller = new AbortController();
    const options = { capture: true, signal: controller.signal };
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape" || e.key === "ContextMenu" ||
          (e.shiftKey && e.key === "F10")) hide();
    }, options);
    window.addEventListener("pointerdown", hide, options);
    window.addEventListener("contextmenu", hide, options);
    window.addEventListener("scroll", hide, options);
    window.addEventListener("resize", hide, options);
    return () => {
      if (active?.current === hide) active.current = null;
      controller.abort();
    };
  }, [anchor, active]);

  useLayoutEffect(() => {
    if (!anchor || visible) return;
    const timer = window.setTimeout(() => setVisible(true), 300);
    return () => clearTimeout(timer);
  }, [anchor, visible]);

  useLayoutEffect(() => {
    const el = tip.current;
    if (!anchor || !el) return;
    const rect = anchor.getBoundingClientRect();
    el.style.left =
      Math.max(8, Math.min(rect.left, innerWidth - el.offsetWidth - 8)) + "px";
    el.style.top =
      (rect.bottom + el.offsetHeight + 14 <= innerHeight
        ? rect.bottom + 6
        : Math.max(8, rect.top - el.offsetHeight - 6)) + "px";
  }, [anchor, visible, tooltip]);

  const describedBy = props["aria-describedby"];
  const describe = visible && props["aria-description"] === tooltip;
  return (
    <>
      <button
        {...props}
        aria-describedby={
          describe ? [describedBy, id].filter(Boolean).join(" ") : describedBy
        }
        onPointerEnter={(e) => {
          if (e.pointerType === "mouse" && !e.currentTarget.disabled)
            setAnchor(e.currentTarget);
          props.onPointerEnter?.(e);
        }}
        onPointerLeave={(e) => {
          hide();
          props.onPointerLeave?.(e);
        }}
        onFocus={(e) => {
          if (e.currentTarget.matches(":focus-visible")) {
            setAnchor(e.currentTarget);
            setVisible(true);
          }
          props.onFocus?.(e);
        }}
        onBlur={(e) => {
          hide();
          props.onBlur?.(e);
        }}
      />
      {visible && anchor &&
        createPortal(
          <div ref={tip} role="tooltip" id={id} className="tooltip">
            {tooltip}
          </div>,
          document.body,
        )}
    </>
  );
}
