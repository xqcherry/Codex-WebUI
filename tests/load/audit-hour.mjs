// Read one existing log. No server, test launch, sleeps or follow mode.
// A log pass is necessary but not sufficient: check unit exit/journal separately.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

export function auditHour(text) {
  const lines = text.trimEnd().split("\n");
  const starts = lines.filter((line) => line.startsWith("warm-up:"));
  assert.deepEqual(
    starts,
    ["warm-up: 30s; measured run: 3600s"],
    "expected one hour run, not concatenated logs",
  );
  const samples = [];
  let latency;
  let complete = false;
  let warm = false;
  for (const line of lines) {
    if (line === starts[0]) warm = true;
    if (line === "3600s soak passed") {
      assert(
        !complete && latency && samples.length === 7,
        "premature or duplicate pass marker",
      );
      complete = true;
    }
    if (!line.startsWith("{")) continue;
    const row = JSON.parse(line);
    if ("deltaPaintP95" in row) {
      assert(!latency && samples.length === 7, "unexpected paint summary");
      assert(
        Number.isSafeInteger(row.deltaSamples) && row.deltaSamples >= 3600,
        "too few deltas",
      );
      assert(
        Number.isFinite(row.deltaPaintP95) &&
          row.deltaPaintP95 >= 0 &&
          row.deltaPaintP95 <= 150,
        "paint P95",
      );
      latency = row;
    }
    if (!("elapsed" in row)) continue;
    const last = samples.at(-1);
    assert(
      warm && samples.length < 7 && row.elapsed === samples.length * 600,
      "missing or duplicate sample",
    );
    assert(
      Number.isSafeInteger(row.measuredMs) &&
        row.measuredMs >= row.elapsed * 1000 &&
        row.measuredMs > (last?.measuredMs ?? -1),
      "measured time",
    );
    assert(
      Array.isArray(row.tabs) &&
        Array.isArray(row.ticks) &&
        row.tabs.length === 3 &&
        row.ticks.length === 3,
      "expected three tabs",
    );
    assert(
      [row.bff, ...row.tabs].every((v) => Number.isSafeInteger(v) && v > 0),
      "invalid heap",
    );
    assert.equal(
      row.browser,
      row.tabs.reduce((n, v) => n + v, 0),
      "browser total",
    );
    assert(
      row.ticks.every(
        (v, i) => Number.isSafeInteger(v) && v > (last?.ticks[i] ?? 0),
      ),
      "stalled task",
    );
    samples.push(row);
  }
  const latest = samples.at(-1);
  const report = {
    samples: samples.length,
    minutes: latest?.elapsed / 60,
    measuredMs: latest?.measuredMs,
    ticks: latest?.ticks,
    complete,
  };
  if (samples.length === 7) {
    for (const key of ["browser", "bff"]) {
      const first = samples[0][key];
      const growth = latest[key] / first - 1;
      report[key + "GrowthPercent"] = Number((100 * growth).toFixed(3));
      assert(latest[key] * 5 <= first * 6, key + " heap growth exceeds 20%");
    }
  }
  if (latency) report.deltaPaintP95 = latency.deltaPaintP95;
  return report;
}

if (import.meta.main) {
  const report = auditHour(
    readFileSync(process.argv[2] ?? "release/contracts/hour.log", "utf8"),
  );
  console.log(JSON.stringify(report));
  if (!report.complete) process.exitCode = 2;
}
