import test from "node:test";
import assert from "node:assert/strict";
import { auditHour } from "./load/audit-hour.mjs";

const log = (options = {}) => {
  const { count = 7, p95 = 150, end = true, edit = () => {} } = options;
  const lines = ["warm-up: 30s; measured run: 3600s"];
  for (let i = 0; i < count; i++) {
    const row = {
      elapsed: 600 * i,
      measuredMs: 600000 * i,
      bff: i ? 120 : 100,
      browser: 300,
      tabs: [100, 100, 100],
      ticks: [i + 1, i + 2, i + 3],
    };
    edit(row, i);
    lines.push(JSON.stringify(row));
  }
  if (end)
    lines.push(
      JSON.stringify({ deltaSamples: 3600, deltaPaintP95: p95 }),
      "3600s soak passed",
    );
  return lines.join("\n");
};
test("partial logs never prove completion", () => {
  for (const count of [1, 5, 7])
    assert.equal(auditHour(log({ count, end: false })).complete, false);
  const full = auditHour(log());
  assert.equal(full.complete, true);
  assert.equal(full.bffGrowthPercent, 20);
  assert.equal(full.deltaPaintP95, 150);
});
test("reject combined runs, missing samples, stalled streams and out-of-budget metrics", () => {
  assert.throws(() => auditHour(log() + "\n" + log()), /concatenated/);
  assert.throws(() => auditHour(log({ count: 6 })), /paint summary/);
  assert.throws(() => auditHour(log({ p95: 151 })), /paint P95/);
  for (const edit of [
    (r) => (r.elapsed -= 600),
    (r) => r.measuredMs--,
    (r) => r.bff++,
    (r) => r.ticks[2]--,
    (r) => r.browser++,
    (r) => {
      r.tabs[1] += 61;
      r.browser += 61;
    },
  ])
    assert.throws(() =>
      auditHour(
        log({
          edit: (r, i) => {
            if (i === 6) edit(r);
          },
        }),
      ),
    );
});
