// Keep a top-layer panel aligned to the trigger as the visual viewport changes.
export function anchorPopover(
  button: HTMLElement,
  popup: HTMLElement,
  preferredWidth: number,
  preferAbove = true,
  options?: { sheetBelow: number; align: "center" | "end" },
) {
  const viewport = window.visualViewport;
  const place = () => {
    const rect = button.getBoundingClientRect();
    const minY = (viewport?.offsetTop ?? 0) + 8;
    const maxY = minY + (viewport?.height ?? innerHeight) - 16;
    const minX = (viewport?.offsetLeft ?? 0) + 8;
    const width = Math.min(
      preferredWidth,
      (viewport?.width ?? innerWidth) - 16,
    );
    const maxX = minX + (viewport?.width ?? innerWidth) - 16;
    if (options && innerWidth <= options.sheetBelow) {
      popup.dataset.sheet = "true";
      popup.style.width = maxX - minX + "px";
      popup.style.left = minX + "px";
      popup.style.maxHeight = (maxY - minY) * 0.8 + "px";
      popup.style.top = maxY - popup.offsetHeight + "px";
      popup.dataset.positioned = "true";
      return;
    }
    delete popup.dataset.sheet;
    const gap = options ? 10 : 6;
    const above = rect.top - minY - gap;
    const below = maxY - rect.bottom - gap;
    const upward = preferAbove ? above >= Math.min(220, below) : above > below;
    popup.style.width = width + "px";
    popup.style.maxHeight = Math.max(0, upward ? above : below) + "px";
    const center = rect.left + rect.width / 2;
    const left = Math.max(
      minX,
      Math.min(
        options?.align === "center" ? center - width / 2 : rect.right - width,
        maxX - width,
      ),
    );
    popup.style.left = left + "px";
    if (options) {
      popup.dataset.side = upward ? "above" : "below";
      popup.style.setProperty("--anchor-x", center - left + "px");
    }
    popup.style.top =
      (upward ? rect.top - popup.offsetHeight - gap : rect.bottom + gap) + "px";
    popup.dataset.positioned = "true";
  };
  place();
  const resize = new ResizeObserver(place);
  resize.observe(popup);
  resize.observe(button);
  const composer = button.closest(".compose");
  if (composer) resize.observe(composer);
  addEventListener("resize", place);
  document.addEventListener("scroll", place, true);
  viewport?.addEventListener("resize", place);
  viewport?.addEventListener("scroll", place);
  return () => {
    delete popup.dataset.positioned;
    resize.disconnect();
    removeEventListener("resize", place);
    document.removeEventListener("scroll", place, true);
    viewport?.removeEventListener("resize", place);
    viewport?.removeEventListener("scroll", place);
  };
}
