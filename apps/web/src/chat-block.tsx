import {
  memo,
  Suspense,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  CodeXml,
  Expand,
  Info,
  Lightbulb,
  TriangleAlert,
  X,
} from "lucide-react";
import { Code, CopyButton } from "./code";
import { useLocale } from "./i18n";
import { ChatBoundary, chatChunk } from "./chat-boundary";
import {
  parseVisual,
  sampleGraph,
  type Example,
  type Visual,
} from "./chat-schema";
import "./chat-visuals.css";

const Chart = chatChunk(() => import("./chat-chart"));
const Diagram = chatChunk(() => import("./chat-diagram"));
const media = matchMedia("(prefers-color-scheme: dark)");
function dark() {
  const theme = document.documentElement.dataset.theme;
  return theme === "dark" || (theme !== "light" && media.matches);
}
function watchTheme(refresh: () => void) {
  const observer = new MutationObserver(refresh);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
  media.addEventListener("change", refresh);
  return () => {
    observer.disconnect();
    media.removeEventListener("change", refresh);
  };
}

function Experiment({
  original,
  value,
  onChange,
  dark,
  reset,
}: {
  original: Example;
  value: Example;
  onChange: (value: Example) => void;
  dark: boolean;
  reset: () => void;
}) {
  const { t: tr, locale } = useLocale();
  const compound = value.kind === "compoundInterest";
  const graph = useMemo(
    () =>
      sampleGraph(
        value,
        compound ? tr("期末金额") : "y",
        locale === "en" ? "y" : "年",
      ),
    [value, locale],
  );
  const principalMax =
    original.kind === "compoundInterest"
      ? Math.min(1e9, Math.max(1000, original.principal * 3))
      : 0;
  const format = (n: number) =>
    n.toLocaleString(locale, { maximumFractionDigits: 3 });
  function slider(
    label: string,
    n: number,
    min: number,
    max: number,
    step: number,
    change: (n: number) => void,
    suffix = "",
  ) {
    return (
      <label className="experiment-param">
        <span>{label}</span>
        <input
          type="range"
          aria-label={label}
          min={min}
          max={max}
          step={step}
          value={n}
          aria-valuetext={format(n) + suffix}
          onChange={(e) => change(e.target.valueAsNumber)}
        />
        <output>
          {format(n)}
          {suffix}
        </output>
      </label>
    );
  }
  return (
    <div className="chat-experiment">
      <div className="experiment-readout">
        <output aria-live="polite">
          {compound ? (
            <>
              <small>{tr("期末金额")}</small>
              <strong>{format(graph.series[0].values.at(-1) as number)}</strong>
            </>
          ) : value.kind === "linear" ? (
            "y = " +
            format(value.slope) +
            "x " +
            (value.intercept < 0 ? "− " : "+ ") +
            format(Math.abs(value.intercept))
          ) : (
            <>
              y = x<sup>{value.exponent}</sup>
            </>
          )}
        </output>
        <button type="button" onClick={reset}>
          {tr("恢复默认")}
        </button>
      </div>
      <Chart data={graph} dark={dark} />
      {compound ? (
        <>
          {slider(
            tr("本金"),
            value.principal,
            0,
            principalMax,
            1,
            (principal) => onChange({ ...value, principal }),
          )}
          {slider(
            tr("年利率"),
            value.rate,
            -100,
            100,
            0.1,
            (rate) => onChange({ ...value, rate }),
            "%",
          )}
          {slider(tr("年数"), value.years, 0, 100, 1, (years) =>
            onChange({ ...value, years }),
          )}
        </>
      ) : value.kind === "linear" ? (
        <>
          {slider(tr("斜率"), value.slope, -100, 100, 0.1, (slope) =>
            onChange({ ...value, slope }),
          )}
          {slider(tr("截距"), value.intercept, -1000, 1000, 1, (intercept) =>
            onChange({ ...value, intercept }),
          )}
        </>
      ) : (
        slider(tr("指数"), value.exponent, 1, 12, 1, (exponent) =>
          onChange({ ...value, exponent }),
        )
      )}
    </div>
  );
}

function Content({
  block,
  expanded,
  example,
  setExample,
}: {
  block: Visual;
  expanded: boolean;
  example?: Example;
  setExample: (x?: Example) => void;
}) {
  const { t: tr } = useLocale();
  const isDark = useSyncExternalStore(watchTheme, dark);
  switch (block.language) {
    case "chart":
      return <Chart data={block.data} dark={isDark} />;
    case "interactive":
      return (
        <Experiment
          original={block.data}
          value={example ?? block.data}
          dark={isDark}
          onChange={setExample}
          reset={() => setExample()}
        />
      );
    case "mermaid":
    case "diagram":
      return (
        <Diagram
          graph={block.language === "mermaid" ? block.data.body : block.data}
          expanded={expanded}
          dark={isDark}
        />
      );
    case "comparison": {
      const { columns, rows } = block.data;
      return (
        <table className="chat-comparison">
          <thead>
            <tr>
              <th scope="col">{tr("对比项")}</th>
              {columns.map((c, i) => (
                <th scope="col" key={i}>
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i}>
                <th scope="row">{row.label}</th>
                {row.values.map((value, j) => (
                  <td key={j} data-column={columns[j]}>
                    {value}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      );
    }
    case "steps":
    case "timeline":
      return (
        <ol className={"chat-" + block.language}>
          {block.data.items.map((item, i) => (
            <li key={i}>
              <strong>{item.label}</strong>
              <div>{item.text}</div>
            </li>
          ))}
        </ol>
      );
    case "metrics":
      return (
        <dl className="chat-metrics">
          {block.data.items.map((m, i) => (
            <div key={i}>
              <dt>{m.label}</dt>
              <dd>
                {m.value} <span>{m.unit}</span>
              </dd>
            </div>
          ))}
        </dl>
      );
    case "callout": {
      const Icon = { tip: Lightbulb, note: Info, warning: TriangleAlert }[
        block.data.kind
      ];
      return (
        <div className="chat-note" data-kind={block.data.kind}>
          <Icon aria-hidden />
          <span>{block.data.text}</span>
        </div>
      );
    }
  }
}

function VisualPanel({ block, source }: { block: Visual; source: string }) {
  const { t: tr } = useLocale();
  const [showCode, toggleCode] = useState(false);
  const [expanded, expand] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const [example, setExample] = useState<Example>();
  const label =
    block.data.title ??
    (block.language === "mermaid" ? tr("关系示意图") : tr("可视化"));
  const body = (expanded: boolean) => (
    <Suspense
      fallback={
        <span className="rendering" role="status">
          {tr("正在绘图…")}
        </span>
      }
    >
      <Content {...{ block, example, setExample, expanded }} />
    </Suspense>
  );
  return (
    <figure className="chat-visual" data-component={block.language}>
      <figcaption>
        <strong>{label}</strong>
        <button
          type="button"
          title={tr("查看源码")}
          aria-label={tr("查看源码")}
          aria-pressed={showCode}
          onClick={() => toggleCode(!showCode)}
        >
          <CodeXml />
        </button>
        <CopyButton text={source} label="复制源码" />
        <button
          type="button"
          title={tr("放大查看")}
          aria-label={tr("放大查看")}
          onClick={() => {
            expand(true);
            dialog.current?.showModal();
          }}
        >
          <Expand />
        </button>
      </figcaption>
      {showCode ? (
        <Code
          language={block.language === "mermaid" ? "mermaid" : "json"}
          text={source}
        />
      ) : (
        body(false)
      )}
      <dialog
        className="chat-expanded"
        ref={dialog}
        aria-label={label}
        onClose={() => expand(false)}
      >
        <div>
          <strong>{label}</strong>
          <button
            type="button"
            aria-label={tr("关闭")}
            onClick={() => dialog.current?.close()}
          >
            <X />
          </button>
        </div>
        {expanded && body(true)}
      </dialog>
    </figure>
  );
}

export default memo(function ChatBlock({
  language,
  source,
}: {
  language: string;
  source: string;
}) {
  const { t: tr } = useLocale();
  const block = useMemo(() => {
    try {
      return parseVisual(language, source);
    } catch {
      return null;
    }
  }, [language, source]);
  const raw = (
    <Code language={language === "mermaid" ? language : "json"} text={source} />
  );
  if (!block)
    return (
      <div className="visual-error">
        <small>{tr("内容格式不匹配，已显示原文")}</small>
        {raw}
      </div>
    );
  return (
    <ChatBoundary fallback={raw}>
      <VisualPanel block={block} source={source} />
    </ChatBoundary>
  );
});
