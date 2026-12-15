import { useState } from "react";
import { Check, Image, Type } from "lucide-react";

export type Model = {
  model: string;
  label: string;
  default: boolean;
  images: boolean;
  efforts: string[];
};
export function ModelPicker({
  models,
  model,
  effort,
  disabled,
  apply,
}: {
  models: Model[];
  model: string;
  effort: string;
  disabled: boolean;
  apply: (model: string, effort: string) => void;
}) {
  const [choice, pick] = useState(model);
  const [level, set] = useState(effort);
  const available = models.find((m) =>
    choice ? m.model === choice : m.default,
  );
  const [query, search] = useState("");
  const options = models.filter((m) =>
    (m.label + " " + m.model)
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  function choose(id: string) {
    pick(id);
    set("");
  }
  return (
    <section className="model-picker">
      <input
        aria-label="搜索模型"
        type="search"
        placeholder="按名称或模型 ID 搜索"
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      <div className="models" role="group" aria-label="本机可用模型">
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
                {m.default ? " · 默认" : ""}
              </small>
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
      <p>推理强度</p>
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
      {disabled && <p role="status">当前轮次正在执行，结束后可切换模型。</p>}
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
