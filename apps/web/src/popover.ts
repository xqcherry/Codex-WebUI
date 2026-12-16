// Keep a top-layer panel aligned to the trigger as the visual viewport changes.
export function anchorPopover(
  button: HTMLElement,
  popup: HTMLElement,
  preferredWidth: number,
  preferAbove = true,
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
    const above = rect.top - minY - 6;
    const below = maxY - rect.bottom - 6;
    const upward = preferAbove ? above >= Math.min(220, below) : above > below;
    popup.style.width = width + "px";
    popup.style.maxHeight = Math.max(0, upward ? above : below) + "px";
    popup.style.left =
      Math.max(minX, Math.min(rect.right - width, maxX - width)) + "px";
    popup.style.top =
      (upward ? rect.top - popup.offsetHeight - 6 : rect.bottom + 6) + "px";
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
