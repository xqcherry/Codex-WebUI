import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { post } from "./api";
import { Check, Image, Type, ChevronDown } from "lucide-react";

export type Model = {
  model: string;
  label: string;
  description?: string;
  defaultEffort?: string;
  default: boolean;
  images: boolean;
  efforts: string[];
};
type Defaults = { provider?: string; model?: string; effort?: string };

export function useModelDefaults(
  cwd: string,
  generation: number,
  open: boolean,
) {
  const [state, set] = useState<{ cwd: string; defaults: Defaults }>();
  useEffect(() => {
    const controller = new AbortController();
    post("model-defaults", cwd ? { cwd } : {}, controller.signal)
      .then((defaults) => {
        if (!controller.signal.aborted) set({ cwd, defaults });
      })
      .catch(() => {
        if (!controller.signal.aborted) set(undefined);
      });
    return () => controller.abort();
  }, [cwd, generation, open]);
  return state?.cwd === cwd ? state.defaults : undefined;
}

type Selection = {
  models: Model[];
  model: string;
  effort: string;
  defaults?: Defaults;
};
const effortLabels: Record<string, string> = {
  none: "无",
  minimal: "极低",
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "极高",
  max: "最高",
};
const labelEffort = (effort?: string) =>
  effort ? (effortLabels[effort] ?? effort) : "默认";

function effectiveModel(models: Model[], model: string, defaults?: Defaults) {
  const selected = model || defaults?.model;
  return models.find((m) => (selected ? m.model === selected : m.default));
}

export function ModelControl({
  shortcut,
  models,
  model,
  effort,
  defaults,
  disabled,
  apply,
  request,
  settings,
}: Selection & {
  shortcut?: string;
  disabled: boolean;
  apply: (model: string, effort: string) => void;
  request?: { query: string };
  settings?: boolean;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const previous = useRef(request);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const match = effectiveModel(models, model, defaults);
  const name = match?.label || model || defaults?.model || "CLI 默认";
  const level =
    effort ||
    (!model || model === defaults?.model ? defaults?.effort : undefined) ||
    match?.defaultEffort;
  useEffect(() => {
    if (request && request !== previous.current) {
      setQuery(request.query);
      panel.current?.showPopover();
    }
    previous.current = request;
  }, [request]);
  useLayoutEffect(() => {
    const button = trigger.current,
      popup = panel.current;
    if (!open || !button || !popup) return;
    const viewport = window.visualViewport;
    const place = () => {
      const rect = button.getBoundingClientRect();
      const minY = (viewport?.offsetTop ?? 0) + 8;
      const maxY = minY + (viewport?.height ?? innerHeight) - 16;
      const minX = (viewport?.offsetLeft ?? 0) + 8;
      const width = Math.min(360, (viewport?.width ?? innerWidth) - 16);
      const maxX = minX + (viewport?.width ?? innerWidth) - 16;
      const above = rect.top - minY - 6;
      const below = maxY - rect.bottom - 6;
      const upward = !settings ? above >= Math.min(220, below) : above > below;
      popup.style.width = width + "px";
      popup.style.maxHeight = Math.max(0, upward ? above : below) + "px";
      popup.style.left =
        Math.max(minX, Math.min(rect.right - width, maxX - width)) + "px";
      popup.style.top =
        (upward ? rect.top - popup.offsetHeight - 6 : rect.bottom + 6) + "px";
      popup.dataset.positioned = "true";
    };
    place();
    popup.querySelector("input")?.focus({ preventScroll: true });
    const resize = new ResizeObserver(place);
    resize.observe(popup);
    resize.observe(button);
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
  }, [open, settings]);

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={
          "model-control" + (settings ? " model-settings-control" : "")
        }
        aria-label="模型与推理强度"
        title={
          name + " · " + labelEffort(level) + (shortcut ? " · " + shortcut : "")
        }
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={id}
        popoverTarget={id}
        onClick={() => {
          if (!open) setQuery("");
        }}
      >
        <span>{settings ? "模型与推理强度" : name}</span>
        <small>
          {settings ? name + " · " + labelEffort(level) : labelEffort(level)}
        </small>
        <ChevronDown />
      </button>
      <div
        id={id}
        ref={panel}
        popover="auto"
        className="model-popover"
        role="dialog"
        aria-label="模型与推理强度"
        onToggle={(e) => setOpen(e.currentTarget.matches(":popover-open"))}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.preventDefault();
          e.stopPropagation();
          panel.current?.hidePopover();
          trigger.current?.focus({ preventScroll: true });
        }}
      >
        {open && (
          <ModelPicker
            {...{
              models,
              model,
              defaults,
              effort,
              disabled,
              apply,
              query,
              setQuery,
            }}
          />
        )}
      </div>
    </>
  );
}

function ModelPicker({
  models,
  model,
  defaults,
  effort,
  disabled,
  apply,
  query,
  setQuery,
}: Selection & {
  disabled: boolean;
  apply: (model: string, effort: string) => void;
  query: string;
  setQuery: (query: string) => void;
}) {
  const available = effectiveModel(models, model, defaults);
  const entries = available?.efforts ?? [];
  const effectiveEffort =
    effort ||
    (!model || model === defaults?.model ? defaults?.effort : undefined) ||
    available?.defaultEffort;
  const index = Math.max(0, entries.indexOf(effectiveEffort ?? ""));
  const normalized = query.trim().toLowerCase();
  const options = models.filter((m) =>
    [m.label, m.model, m.description]
      .join(" ")
      .toLowerCase()
      .includes(normalized),
  );
  return (
    <section className="model-picker">
      <input
        aria-label="搜索模型"
        type="search"
        placeholder="搜索模型"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (!e.nativeEvent.isComposing && e.key === "ArrowDown") {
            e.preventDefault();
            e.currentTarget.nextElementSibling
              ?.querySelector<HTMLButtonElement>("button:not(:disabled)")
              ?.focus();
          }
        }}
      />
      <div
        className="models"
        role="group"
        aria-label="本机可用模型"
        onKeyDown={(e) => {
          if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
          e.preventDefault();
          const buttons = [
            ...e.currentTarget.querySelectorAll<HTMLButtonElement>(
              "button:not(:disabled)",
            ),
          ];
          const index = buttons.indexOf(e.target as HTMLButtonElement);
          if (index === 0 && e.key === "ArrowUp")
            (
              e.currentTarget.previousElementSibling as HTMLInputElement
            )?.focus();
          else buttons[index + (e.key === "ArrowDown" ? 1 : -1)]?.focus();
        }}
      >
        {!normalized && (
          <button
            type="button"
            disabled={disabled}
            aria-pressed={!model}
            onClick={() => apply("", "")}
          >
            使用 CLI 默认配置{!model && <Check />}
          </button>
        )}
        {options.map((m) => (
          <button
            type="button"
            key={m.model}
            disabled={disabled}
            aria-pressed={m.model === model}
            aria-label={m.label}
            title={m.description || m.model}
            onClick={() => {
              if (m.model !== model) apply(m.model, "");
            }}
          >
            {m.images ? <Image /> : <Type />}
            <b>{m.label}</b>
            {m.model === model && <Check />}
          </button>
        ))}
        {!options.length && (
          <p>{models.length ? "没有匹配的模型" : "暂时无法读取模型目录"}</p>
        )}
      </div>
      {entries.length > 0 && (
        <div className="model-effort">
          <div className="model-effort-heading">
            <strong>推理强度</strong>
            <span>{labelEffort(effectiveEffort)}</span>
            {effort && (
              <button
                type="button"
                disabled={disabled}
                onClick={() => apply(model, "")}
              >
                恢复默认
              </button>
            )}
          </div>
          {entries.length > 1 && (
            <input
              aria-label="推理强度"
              aria-valuetext={
                entries.includes(effectiveEffort ?? "")
                  ? labelEffort(effectiveEffort)
                  : "默认"
              }
              type="range"
              min={0}
              max={entries.length - 1}
              step={1}
              value={index}
              disabled={disabled}
              onChange={(e) =>
                apply(model, entries[e.currentTarget.valueAsNumber])
              }
            />
          )}
          <div className="model-effort-marks">
            {entries.map((v) => (
              <button
                key={v}
                type="button"
                disabled={disabled}
                aria-pressed={v === effectiveEffort}
                onClick={() => apply(model, v)}
              >
                {labelEffort(v)}
              </button>
            ))}
          </div>
        </div>
      )}
      {disabled && <p role="status">任务执行结束后可更改。</p>}
    </section>
  );
}
