import { useEffect, useState } from "react";
export function usePanels(left: boolean) {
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
        aria-label={side === "left" ? "侧栏宽度" : "面板宽度"}
        tabIndex={0}
        aria-valuenow={sizes[side]}
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId))
            update(side === "left" ? e.clientX : width - e.clientX);
        }}
        onKeyDown={(e) => {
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
