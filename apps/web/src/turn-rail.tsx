import { useLocale } from "./i18n";
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { Turn } from "./timeline";

export function TurnRail({
  turns,
  activeId,
  activePrompt,
  scroll,
  seek,
  go,
}: {
  turns?: Turn[];
  activeId?: string;
  activePrompt?: Turn["items"][number];
  scroll: RefObject<HTMLDivElement | null>;
  seek?: { key: string };
  go: (key: string) => void;
}) {
  const { t: tr, locale } = useLocale();
  const marks = useMemo(() => {
    const entries = (turns ?? [])
      .filter((t) => t.id !== activeId)
      .map(
        (t) => [t.id, t.items.find((i) => i.type === "userMessage")] as const,
      );
    if (activeId && activePrompt) entries.push([activeId, activePrompt]);
    return entries.flatMap(([id, item]) =>
      item
        ? [
            {
              id,
              key: id + ":" + item.id,
              summary:
                item.content
                  ?.find((part) => part.text?.trim())
                  ?.text?.trim()
                  .replace(/\s+/g, " ")
                  .slice(0, 72) || tr("附件消息"),
            },
          ]
        : [],
    );
  }, [turns, activeId, activePrompt, tr]);
  const [current, setCurrent] = useState<string>();
  const rail = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = scroll.current;
    if (!el || !marks.length) return;
    const ids = new Set(marks.map((m) => m.id));
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        let matched = marks[0].id;
        if (el.scrollHeight - el.scrollTop - el.clientHeight <= 2) {
          setCurrent(marks.at(-1)?.id);
          return;
        }
        if (el.scrollTop <= 2) {
          setCurrent(matched);
          return;
        }
        const center = el.getBoundingClientRect().top + el.clientHeight / 2 + 2;
        for (const row of el.querySelectorAll<HTMLElement>("[data-row]")) {
          const id = row.dataset.row!.split(":", 1)[0];
          if (!ids.has(id)) continue;
          const top = row.getBoundingClientRect().top;
          if (top <= center) matched = id;
          else break;
        }
        setCurrent(matched);
      });
    };
    const resize = new ResizeObserver(update);
    resize.observe(el);
    if (el.firstElementChild) resize.observe(el.firstElementChild);
    el.addEventListener("scroll", update, { passive: true });
    update();
    return () => {
      resize.disconnect();
      el.removeEventListener("scroll", update);
      cancelAnimationFrame(frame);
    };
  }, [marks, scroll, seek]);

  useLayoutEffect(() => {
    const el = rail.current;
    const mark = el?.querySelector<HTMLButtonElement>('[aria-current="true"]');
    if (!el || !mark) return;
    const top = mark.offsetTop,
      bottom = top + mark.offsetHeight;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (bottom > el.scrollTop + el.clientHeight)
      el.scrollTop = bottom - el.clientHeight;
  }, [current, marks]);

  if (marks.length < 2) return null;
  return (
    <nav className="turn-rail" ref={rail} aria-label={tr("对话快速跳转")}>
      {marks.map((mark, index) => (
        <button
          key={mark.key}
          type="button"
          title={mark.summary}
          aria-label={
            locale === "en"
              ? `Turn ${index + 1}: ${mark.summary}`
              : `第 ${index + 1} 轮：${mark.summary}`
          }
          aria-current={current === mark.id ? "true" : undefined}
          onClick={() => go(mark.key)}
        >
          <span />
        </button>
      ))}
    </nav>
  );
}
