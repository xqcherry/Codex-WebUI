// A closed vocabulary. Model data is never an ECharts option, a script, or HTML.
import { z } from "zod";

const label = z.string().trim().min(1).max(160);
const title = label.optional();
const text = z.string().trim().min(1).max(3000);
const unit = z.string().max(32).optional();
const number = z.number().finite().min(-1e100).max(1e100);
const point = z.tuple([number, number]);
const series = z.strictObject({
  name: label,
  values: z.array(number).min(1).max(500),
});
const chart = z
  .strictObject({
    type: z.enum(["line", "bar", "pie", "radar"]),
    title,
    unit,
    labels: z.array(label).min(1).max(500),
    series: z.array(series).min(1).max(10),
  })
  .refine(
    ({ type, labels, series }) =>
      series.every((s) => s.values.length === labels.length) &&
      (type !== "pie" ||
        (series.length === 1 &&
          labels.length <= 32 &&
          series[0].values.every((v) => v >= 0))) &&
      (type !== "radar" || (labels.length >= 3 && labels.length <= 16)),
  );
const scatter = z.strictObject({
  type: z.literal("scatter"),
  title,
  unit,
  series: z
    .array(
      z.strictObject({ name: label, values: z.array(point).min(1).max(500) }),
    )
    .min(1)
    .max(10),
});
const ordered = z.strictObject({
  title,
  items: z.array(z.strictObject({ label, text })).min(1).max(50),
});
const comparison = z
  .strictObject({
    title,
    columns: z.array(label).min(2).max(8),
    rows: z
      .array(z.strictObject({ label, values: z.array(text).min(2).max(8) }))
      .min(1)
      .max(40),
  })
  .refine((x) => x.rows.every((r) => r.values.length === x.columns.length));
const metrics = z.strictObject({
  title,
  items: z
    .array(z.strictObject({ label, value: z.union([label, number]), unit }))
    .min(1)
    .max(12),
});
const callout = z.strictObject({
  title,
  kind: z.enum(["note", "tip", "warning"]),
  text,
});
const id = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,31}$/);
const diagram = z
  .strictObject({
    title,
    nodes: z.array(z.strictObject({ id, label })).min(1).max(60),
    edges: z
      .array(z.strictObject({ from: id, to: id, label: label.optional() }))
      .min(1)
      .max(100),
  })
  .refine(({ nodes, edges }) => {
    const ids = new Set(nodes.map((n) => n.id));
    return (
      ids.size === nodes.length &&
      edges.every((e) => ids.has(e.from) && ids.has(e.to))
    );
  });
const interactive = z.discriminatedUnion("kind", [
  z.strictObject({
    title,
    kind: z.literal("compoundInterest"),
    principal: z.number().min(0).max(1e9),
    rate: z.number().min(-100).max(100),
    years: z.number().int().min(0).max(100),
  }),
  z.strictObject({
    title,
    kind: z.literal("linear"),
    slope: z.number().min(-100).max(100),
    intercept: z.number().min(-1000).max(1000),
  }),
  z.strictObject({
    title,
    kind: z.literal("power"),
    exponent: z.number().int().min(1).max(12),
  }),
]);
export type Graph = z.infer<typeof chart> | z.infer<typeof scatter>;
export type Example = z.infer<typeof interactive>;
export type Diagram = z.infer<typeof diagram>;

export function parseVisual(language: string, source: string) {
  if (source.length > 64_000) throw Error("Size limit");
  if (language === "mermaid") {
    const body = source.trim();
    if (
      body.length > 12000 ||
      body.split(/[;\n]/).length > 150 ||
      !/^(graph|flowchart|stateDiagram(?:-v2)?|sequenceDiagram)\b/.test(body) ||
      /%%\{|(?:^|[;\n])\s*(?:click|links?|classDef|style|linkStyle)\s|@\{|<\/?[a-z]+[\s/>]|(?:https?|javascript|data):|url\s*\(/i.test(
        body,
      )
    )
      throw Error("Unsupported diagram");
    return { language, data: { title: undefined, body } } as const;
  }
  const json = JSON.parse(source);
  switch (language) {
    case "chart":
      return { language, data: z.union([chart, scatter]).parse(json) } as const;
    case "comparison":
      return { language, data: comparison.parse(json) } as const;
    case "timeline":
    case "steps":
      return { language, data: ordered.parse(json) } as const;
    case "metrics":
      return { language, data: metrics.parse(json) } as const;
    case "callout":
      return { language, data: callout.parse(json) } as const;
    case "interactive":
      return { language, data: interactive.parse(json) } as const;
    case "diagram":
      return { language, data: diagram.parse(json) } as const;
    default:
      throw Error("Unknown component");
  }
}
export type Visual = ReturnType<typeof parseVisual>;

export function sampleGraph(x: Example, name: string, unit?: string): Graph {
  const compound = x.kind === "compoundInterest";
  const xs = compound
    ? Array.from({ length: x.years + 1 }, (_, i) => i)
    : Array.from({ length: 81 }, (_, i) => (i - 40) / 8);
  const values = xs.map((t) => {
    switch (x.kind) {
      case "compoundInterest":
        return Number((x.principal * (1 + x.rate / 100) ** t).toFixed(2));
      case "linear":
        return Number((x.slope * t + x.intercept).toFixed(5));
      case "power":
        return Number((t ** x.exponent).toPrecision(7));
    }
  });
  return {
    type: "line",
    labels: xs.map((t) => String(t) + (compound ? (unit ?? "") : "")),
    series: [{ name, values }],
  };
}
