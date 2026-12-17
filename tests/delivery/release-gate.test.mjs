import assert from "node:assert/strict";
import test from "node:test";
import { assess, identify, manifestPaths } from "./release-gate.mjs";

const revision = "a".repeat(40);
const label = "v2.0.2-48-g" + revision;
const build = "Version: 2.0.3\nCommit: " + label;
const digest = "b".repeat(64);
const app = "/tmp/installed/candidate";
const logPath = "/tmp/soak.log";
const manifest = [
  "BUILD.txt",
  "package.json",
  "apps/bff/main.mts",
  "apps/web/dist/index.html",
]
  .map((path) => digest + "  ./" + path)
  .join("\n");
const online = [
  build,
  "Manifest SHA-256: " + digest,
  "Real provider run: dedicated profile, default provider, read-only, no approvals",
  "First browser reply confirmed in native history",
  "Reload, resume and contextual follow-up confirmed on the same thread",
  "Both replies visible from history after the second reload",
  "exit=0",
].join("\n");

function reportData(samples = 13) {
  const lines = [
    "candidate: " + app,
    build,
    "manifest: " + digest + "  " + app + "/SHA256SUMS",
    JSON.stringify({
      inputP95: 30,
      panelP95: 50,
      cachedP95: 60,
      historyRequestP95: 100,
    }),
    "warm-up: 30s; measured run: 7200s",
  ];
  for (let index = 0; index < samples; ++index) {
    lines.push(
      JSON.stringify({
        elapsed: index * 600,
        measuredMs: 1000 + index * 600000,
        tabs: [100, 100, 100],
        browser: 300,
        bff: 100,
        ticks: Array(3).fill(index * 600 + 1),
        reconnects: [0, 0, 0],
        drift: 0,
      }),
    );
  }
  if (samples === 13)
    lines.push(
      JSON.stringify({
        deltaPaintP95: 50,
        deltaSamples: 7201,
      }),
      "7200s soak passed",
      "exit=0",
    );
  const unit = {
    argv: [
      "/usr/bin/env",
      "/runner/tests/load/candidate.sh",
      app,
      "/bin/chrome",
      logPath,
      "7200",
    ],
    invocation: "c".repeat(32),
    result: "success",
    active: "active",
    sub: "exited",
    startUs: 1000000,
    exitUs: 7202000000,
    pid: 0,
    code: 1,
    status: 0,
  };
  return {
    build,
    digest,
    app,
    logPath,
    log: lines.join("\n"),
    logModifiedUs: 7201990000,
    unit,
    receipt: online,
    target: revision,
    targetVersion: "2.0.3",
  };
}

test("full commit identity survives a tag; refuses dirty and incomplete version evidence", () => {
  assert.equal(identify(build).commit, revision);
  assert.equal(identify(build.replace(label, revision)).commit, revision);
  for (const invalid of [
    build + "-dirty",
    build.replace(label, "v2.0.3"),
    build + "\nCommit: " + label,
  ])
    assert.throws(() => identify(invalid));
  assert.equal(manifestPaths(manifest).size, 4);
  assert.throws(() =>
    manifestPaths(manifest + "\n" + digest + "  ./../outside"),
  );
  assert.throws(() => manifestPaths(manifest.replace("BUILD.txt", "other")));
  assert.throws(() =>
    manifestPaths(manifest + "\n" + digest + "  ./BUILD.txt"),
  );
});

test("only matching package, complete soak, normal unit exit and valid online receipt pass", () => {
  const good = reportData();
  assert.equal(
    assess(good).ready,
    true,
    "synthetic unit test, not delivery acceptance",
  );
  for (const change of [
    { target: "d".repeat(40) },
    { targetVersion: "2.0.4" },
    { receipt: undefined },
    { receipt: online.replace(digest, "d".repeat(64)) },
    { receipt: online.replace("exit=0", "exit=1") },
    {
      receipt: online.replace(
        "Real provider run:",
        "Web chat harness passed with fixture responses only:",
      ),
    },
    { log: good.log.replace(digest, "d".repeat(64)) },
    { logPath: "/tmp/unrelated.log" },
    { log: reportData(7).log },
    { logModifiedUs: 999999 },
    { logModifiedUs: good.unit.exitUs + 50000 },
    { unit: { ...good.unit, argv: [...good.unit.argv.slice(0, -1), "15"] } },
    { unit: { ...good.unit, pid: 42, sub: "running", code: 0, exitUs: 0 } },
    { unit: { ...good.unit, status: 1 } },
    { unit: { ...good.unit, result: "timeout" } },
  ])
    assert.equal(
      assess({ ...good, ...change }).ready,
      false,
      JSON.stringify(change),
    );
});

test("short gate requires the exact package, duration and successful exit", () => {
  const log = [
    "candidate: " + app,
    build,
    "manifest: " + digest + "  " + app + "/SHA256SUMS",
    "verified candidate manifest; duration=15s, projects=1000",
    "short run passed; not a 2h soak",
    "exit=0",
  ].join("\n");
  const data = {
    short: true,
    app,
    log,
    digest,
    build,
    target: revision,
    targetVersion: "2.0.3",
  };
  assert.equal(assess(data).ready, true);
  const stopped = log.replace(
    "exit=0",
    "停止接收任务，运行中：0，待处理：0\nexit=0",
  );
  assert.equal(assess({ ...data, log: stopped }).ready, true);
  for (const change of [
    { log: stopped.replace("运行中：0", "运行中：1") },
    { target: "c".repeat(40) },
    { digest: "0".repeat(64) },
    { log: log.replace("15s", "2s") },
    { log: log.replace("exit=0", "exit=1") },
  ])
    assert.equal(assess({ ...data, ...change }).ready, false);
});
