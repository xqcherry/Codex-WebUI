import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import { createPortal } from "react-dom";

export function ProjectButton({
  path,
  ...props
}: ComponentProps<"button"> & { path: string }) {
  const button = useRef<HTMLButtonElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const id = useId();
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [visible, setVisible] = useState(false);

  function hide() {
    setHover(false);
    setFocus(false);
    setVisible(false);
  }

  useEffect(() => {
    if (!hover && !focus) return;
    const timer = window.setTimeout(() => setVisible(true), focus ? 0 : 300);
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") hide();
    }
    window.addEventListener("keydown", escape);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", escape);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, [hover, focus]);

  useLayoutEffect(() => {
    const el = tip.current;
    if (!el) return;
    const rect = button.current!.getBoundingClientRect();
    el.style.left =
      Math.max(8, Math.min(rect.left, innerWidth - el.offsetWidth - 8)) + "px";
    el.style.top =
      (rect.bottom + el.offsetHeight + 14 <= innerHeight
        ? rect.bottom + 6
        : Math.max(8, rect.top - el.offsetHeight - 6)) + "px";
  }, [visible, path]);

  return (
    <>
      <button
        {...props}
        ref={button}
        aria-description={path}
        aria-describedby={visible ? id : undefined}
        onPointerEnter={(e) => {
          if (e.pointerType === "mouse") setHover(true);
        }}
        onPointerLeave={() => {
          setHover(false);
          if (!focus) setVisible(false);
        }}
        onFocus={(e) => setFocus(e.currentTarget.matches(":focus-visible"))}
        onBlur={hide}
        onPointerDown={hide}
      />
      {visible &&
        createPortal(
          <div ref={tip} role="tooltip" id={id} className="project-tip">
            {path}
          </div>,
          document.body,
        )}
    </>
  );
}
