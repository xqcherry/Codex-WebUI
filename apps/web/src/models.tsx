import { useEffect, useState } from "react";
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
export function ModelControl({
  shortcut,
  models,
  model,
  effort,
  defaults,
  open,
}: Selection & { open: () => void; shortcut: string }) {
  const selected = model || defaults?.model;
  const match = models.find((m) =>
    selected ? m.model === selected : m.default,
  );
  const name = match?.label || selected || "CLI 默认";
  const level =
    effort ||
    (!model || model === defaults?.model ? defaults?.effort : undefined) ||
    "默认";
  return (
    <button
      className="model-control"
      aria-label="模型与推理强度"
      title={name + " · " + level + (shortcut ? " · " + shortcut : "")}
      aria-haspopup="dialog"
      onClick={open}
    >
      <span>{name}</span>
      {(selected || match || effort) && <small>{level}</small>}
      <ChevronDown />
    </button>
  );
}

export function ModelPicker({
  initialQuery = "",
  models,
  defaults,
  model,
  effort,
  disabled,
  apply,
}: Selection & {
  disabled: boolean;
  initialQuery?: string;
  apply: (model: string, effort: string) => void;
}) {
  const [choice, pick] = useState(model);
  const [level, set] = useState(effort);
  const selected = choice || defaults?.model;
  const available = models.find((m) =>
    selected ? m.model === selected : m.default,
  );
  const [query, search] = useState(initialQuery);
  const options = models.filter((m) =>
    (m.label + " " + m.model + " " + (m.description || ""))
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  function choose(id: string) {
    if (id === choice) return;
    pick(id);
    set("");
  }
  return (
    <section className="model-picker">
      <p>
        CLI 配置 ·{" "}
        {defaults
          ? [defaults.model || "默认模型", defaults.effort || "默认强度"].join(
              " / ",
            )
          : "暂不可用"}
      </p>
      <input
        aria-label="搜索模型"
        type="search"
        placeholder="搜索名称、模型 ID 或说明"
        value={query}
        onChange={(e) => search(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "ArrowDown" || e.key === "Enter") {
            e.preventDefault();
            e.currentTarget.nextElementSibling
              ?.querySelector<HTMLButtonElement>("button")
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
          const buttons = Array.from(
            e.currentTarget.querySelectorAll("button"),
          );
          const index = buttons.indexOf(e.target as HTMLButtonElement);
          if (index === 0 && e.key === "ArrowUp")
            (
              e.currentTarget.previousElementSibling as HTMLInputElement
            )?.focus();
          else buttons[index + (e.key === "ArrowDown" ? 1 : -1)]?.focus();
        }}
      >
        {!query && (
          <button aria-pressed={!choice} onClick={() => choose("")}>
            使用 CLI 默认配置{!choice && <Check />}
          </button>
        )}
        {options.map((m) => (
          <button
            key={m.model}
            aria-pressed={m.model === choice}
            onClick={() => choose(m.model)}
          >
            {m.images ? <Image /> : <Type />}
            <div>
              <b>{m.label}</b>
              <small>
                {m.model} · {m.images ? "文本和图片" : "仅文本"}
                {m.default ? " · 目录默认" : ""}
              </small>
              {m.description && <small>{m.description}</small>}
            </div>
            {m.model === choice && <Check />}
          </button>
        ))}
        {!options.length && (
          <p>
            {!models.length
              ? "暂时无法读取本机模型目录，可使用 CLI 默认配置。"
              : "没有匹配的模型"}
          </p>
        )}
      </div>
      <p>
        推理强度 · {available?.label || selected || "CLI 默认"}
        {available?.defaultEffort &&
          "（模型默认 " + available.defaultEffort + "）"}
      </p>
      {choice && !available && (
        <p role="alert">当前模型已不可用，请重新选择。</p>
      )}
      {level && !available?.efforts.includes(level) && (
        <p role="alert">当前强度不可用，请重新选择。</p>
      )}
      <div className="levels" role="group" aria-label="可用推理强度">
        <button aria-pressed={!level} onClick={() => set("")}>
          默认
        </button>
        {available?.efforts.map((v) => (
          <button key={v} aria-pressed={v === level} onClick={() => set(v)}>
            {v}
          </button>
        ))}
      </div>
      {disabled && <p role="status">正在提交或执行任务，结束后可应用更改。</p>}
      <button
        className="solid"
        disabled={
          disabled ||
          (!!choice && !available) ||
          (!!level && !available?.efforts.includes(level))
        }
        onClick={() => apply(choice, level)}
      >
        应用到输入框
      </button>
    </section>
  );
}
