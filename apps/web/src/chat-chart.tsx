import { memo, useLayoutEffect, useRef, useState } from "react";
import { init, use, type EChartsCoreOption } from "echarts/core";
import {
  BarChart,
  LineChart,
  PieChart,
  RadarChart,
  ScatterChart,
} from "echarts/charts";
import {
  GridComponent,
  LegendComponent,
  TooltipComponent,
  RadarComponent,
} from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import type { Graph } from "./chat-schema";
import { useLocale } from "./i18n";

use([
  BarChart,
  LineChart,
  PieChart,
  RadarChart,
  ScatterChart,
  GridComponent,
  LegendComponent,
  TooltipComponent,
  RadarComponent,
  CanvasRenderer,
]);

function options(data: Graph, dark: boolean): EChartsCoreOption {
  const text = dark ? "#d8d8da" : "#4c515b";
  const line = dark ? "#414448" : "#e5e7e9";
  const scatter = data.type === "scatter";
  const base = {
    animation: false,
    backgroundColor: "transparent",
    color: dark
      ? ["#67d2ba", "#a4b9ff", "#ffc27b", "#ee92ae", "#98cee9", "#bca0dd"]
      : ["#148574", "#506ec4", "#c17921", "#bc5577", "#2584a6", "#8861be"],
    textStyle: { color: text, fontFamily: "system-ui, sans-serif" },
    tooltip: {
      trigger: data.type === "bar" || data.type === "line" ? "axis" : "item",
      renderMode: "richText",
      confine: true,
    },
    legend: {
      type: "scroll",
      bottom: 0,
      left: "center",
      textStyle: { color: text },
      pageTextStyle: { color: text },
      pageIconColor: text,
      show: data.series.length > 1 || data.type === "pie",
    },
  };
  if (data.type === "pie")
    return {
      ...base,
      series: [
        {
          type: "pie",
          stillShowZeroSum: false,
          radius: ["38%", "66%"],
          center: ["50%", "44%"],
          label: { show: false },
          data: data.labels.map((name, i) => ({
            name,
            value: data.series[0].values[i],
          })),
        },
      ],
    };
  if (data.type === "radar") {
    // The schema has one unit. Scaling each axis by its own maximum would
    // draw every single-series comparison as a regular polygon.
    const values = data.series.flatMap((series) => series.values);
    const min = Math.min(0, ...values);
    const max = Math.max(0, ...values);
    return {
      ...base,
      radar: {
        radius: "58%",
        axisName: { color: text, width: 66, overflow: "truncate" },
        splitArea: { show: false },
        splitLine: { lineStyle: { color: line } },
        indicator: data.labels.map((name) => ({
          name,
          min,
          max: max === min ? 1 : max,
        })),
      },
      series: [
        {
          type: "radar",
          data: data.series.map((s) => ({ name: s.name, value: s.values })),
        },
      ],
    };
  }
  const axis = {
    axisLabel: { color: text, hideOverlap: true },
    axisLine: { lineStyle: { color: line } },
    axisTick: { show: false },
    splitLine: { lineStyle: { color: line } },
  };
  return {
    ...base,
    grid: {
      left: 10,
      right: 18,
      top: 22,
      bottom: data.series.length > 1 ? 42 : 10,
      containLabel: true,
    },
    xAxis: {
      ...axis,
      ...(scatter
        ? { type: "value" }
        : {
            type: "category",
            data: data.labels,
            boundaryGap: data.type === "bar",
            splitLine: { show: false },
          }),
    },
    yAxis: { ...axis, type: "value" },
    series: data.series.map((s) => ({
      name: s.name,
      type: data.type,
      data: s.values,
      showSymbol: s.values.length <= 20,
      symbolSize: 7,
      barMaxWidth: 50,
      barMinHeight: 0,
    })),
  };
}

export default memo(function Chart({
  data,
  dark,
}: {
  data: Graph;
  dark: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { t: tr } = useLocale();
  const [open, setOpen] = useState(false);
  const instance = useRef<ReturnType<typeof init>>(undefined);
  useLayoutEffect(() => {
    const node = ref.current!;
    const chart = init(node, undefined, { renderer: "canvas" });
    instance.current = chart;
    const resize = new ResizeObserver(() => {
      if (node.clientWidth && node.clientHeight) chart.resize();
    });
    resize.observe(node);
    return () => {
      resize.disconnect();
      instance.current = undefined;
      chart.dispose();
    };
  }, []);
  useLayoutEffect(() => {
    instance.current?.setOption(options(data, dark), { notMerge: true });
  }, [data, dark]);
  return (
    <>
      {data.unit && (
        <small className="chart-unit">
          {tr("单位")} · {data.unit}
        </small>
      )}
      <div
        className="chat-chart"
        ref={ref}
        role="img"
        aria-label={data.title || data.series.map((s) => s.name).join(", ")}
      />
      <details
        className="chart-values"
        onToggle={(e) => setOpen(e.currentTarget.open)}
      >
        <summary>{tr("查看数据")}</summary>
        {open && (
          <table>
            <thead>
              <tr>
                {data.type !== "scatter" && <th scope="col">{tr("类别")}</th>}
                {data.series.map((s, i) => (
                  <th key={i} scope="col">
                    {s.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Array.from(
                {
                  length: Math.max(...data.series.map((s) => s.values.length)),
                },
                (_, i) => (
                  <tr key={i}>
                    {data.type !== "scatter" && (
                      <th scope="row">{data.labels[i]}</th>
                    )}
                    {data.series.map((s, n) => (
                      <td key={n}>{s.values[i]?.toString() ?? "—"}</td>
                    ))}
                  </tr>
                ),
              )}
            </tbody>
          </table>
        )}
      </details>
    </>
  );
});
