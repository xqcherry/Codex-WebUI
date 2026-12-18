import { useEffect, useState } from "react";
import type { Diagram } from "./chat-schema";
import { useLocale } from "./i18n";

type Drawing = { svg: string; width: number; height: number };
const drawings = new Map<string, Drawing>();

// Replaying a page must not start a worker per historical diagram at once.
const waiting = new Set<() => void>();
let running = 0;
function draw(
  source: string,
  dark: boolean,
  key: string,
  ready: (value: Drawing | null) => void,
) {
  let worker: Worker | undefined;
  let timer: ReturnType<typeof setTimeout>;
  function stop() {
    waiting.delete(start);
    if (!worker) return;
    clearTimeout(timer);
    worker.terminate();
    worker = undefined;
    running--;
    queueMicrotask(pump);
  }
  function finish(drawing: Drawing | null) {
    stop();
    if (drawing) {
      drawings.set(key, drawing);
      if (drawings.size > 12) drawings.delete(drawings.keys().next().value!);
    }
    ready(drawing);
  }
  function start() {
    const cached = drawings.get(key);
    if (cached) return ready(cached);
    try {
      worker = new Worker(
        new URL("./chat-diagram.worker.ts", import.meta.url),
        { type: "module" },
      );
      running++;
      timer = setTimeout(() => finish(null), 6000);
      worker.onmessage = (event) => finish(event.data);
      worker.onerror = (event) => {
        event.preventDefault();
        finish(null);
      };
      worker.postMessage({ source, dark });
    } catch {
      finish(null);
    }
  }
  waiting.add(start);
  pump();
  return stop;
}
function pump() {
  while (running < 2 && waiting.size) {
    const job = waiting.values().next().value!;
    waiting.delete(job);
    job();
  }
}

function sourceFor(graph: Diagram) {
  // Generate our own identifiers. Only label text comes from the data.
  const ids = new Map(graph.nodes.map((n, i) => [n.id, "n" + i]));
  const quote = (text: string) =>
    '"' +
    text
      .replace(/[\r\n]/g, " ")
      .replace(/["#<>|{}@%\\]/g, (c) => "#" + c.charCodeAt(0) + ";") +
    '"';
  return [
    "flowchart TD",
    ...graph.nodes.map((n) => ids.get(n.id) + "[" + quote(n.label) + "]"),
    ...graph.edges.map(
      (e) =>
        ids.get(e.from) +
        " -->" +
        (e.label ? "|" + quote(e.label) + "|" : "") +
        " " +
        ids.get(e.to),
    ),
  ].join("\n");
}
export default function DiagramView({
  graph,
  dark,
  expanded,
}: {
  graph: Diagram | string;
  dark: boolean;
  expanded: boolean;
}) {
  const { t: tr } = useLocale();
  const source = typeof graph === "string" ? graph : sourceFor(graph);
  const key = (dark ? "dark:" : "light:") + source;
  const [result, setResult] = useState<{
    key: string;
    drawing: Drawing | null;
  }>();
  const drawing = result?.key === key ? result.drawing : drawings.get(key);
  useEffect(() => {
    return draw(source, dark, key, (drawing) => setResult({ key, drawing }));
  }, [key, source, dark]);
  if (drawing === null) throw Error("Diagram unavailable");
  const nodes =
    typeof graph === "string"
      ? null
      : new Map(graph.nodes.map((n) => [n.id, n.label]));
  return (
    <>
      <div className="diagram-viewport">
        {drawing ? (
          <img
            alt={tr("关系示意图")}
            width={drawing.width}
            height={drawing.height}
            style={{
              width: expanded
                ? Math.max(720, drawing.width)
                : Math.min(760, Math.max(280, drawing.width)),
            }}
            src={
              "data:image/svg+xml;charset=utf-8," +
              encodeURIComponent(drawing.svg)
            }
          />
        ) : (
          <span role="status" className="rendering">
            {tr("正在绘图…")}
          </span>
        )}
      </div>
      {typeof graph !== "string" && (
        <details>
          <summary>{tr("查看关系")}</summary>
          <ul>
            {graph.edges.map((e, i) => (
              <li key={i}>
                {nodes?.get(e.from)} → {nodes?.get(e.to)}
                {e.label ? " · " + e.label : ""}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
