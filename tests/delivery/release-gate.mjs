// Local read-only release preflight. Never starts, stops, tags, or publishes.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { auditDelivery } from "../load/audit-hour.mjs";

const buildLine = (text, prefix) => {
  const matches = text.split("\n").filter((line) => line.startsWith(prefix));
  if (matches.length !== 1)
    throw new Error("missing or ambiguous " + prefix.trim());
  return matches[0].slice(prefix.length);
};

export function identify(build) {
  const version = buildLine(build, "Version: ");
  const label = buildLine(build, "Commit: ");
  const commit = /^(?:[0-9a-f]{40}|.+-g[0-9a-f]{40})$/.test(label)
    ? label.slice(-40)
    : null;
  if (!/^\d+\.\d+\.\d+$/.test(version) || !commit)
    throw new Error(
      "candidate identity must contain a version and full clean commit",
    );
  return { version, label, commit };
}

const same = (text, prefix, value) => buildLine(text, prefix) === value;
const loadAv = (unit) => Array.isArray(unit?.argv) && unit.argv.slice(-5);
function onlineComplete(receipt, identity, digest) {
  if (typeof receipt !== "string") return false;
  const lines = receipt.trimEnd().split("\n");
  return (
    [
      "Version: " + identity.version,
      "Commit: " + identity.label,
      "Manifest SHA-256: " + digest,
      "Real provider run: dedicated profile, default provider, read-only, no approvals",
      "First browser reply confirmed in native history",
      "Reload, resume and contextual follow-up confirmed on the same thread",
      "Both replies visible from history after the second reload",
      "exit=0",
    ].every((line, index) => lines[index] === line) && lines.length === 8
  );
}

export function assess({
  build,
  digest,
  app,
  logPath,
  log,
  logModifiedUs,
  unit,
  receipt,
  target,
  targetVersion,
  short = false,
}) {
  const identity = identify(build);
  const gates = {};
  gates.revision =
    target === identity.commit && targetVersion === identity.version;
  gates.loadIdentity =
    same(log, "candidate: ", app) &&
    same(log, "Version: ", identity.version) &&
    same(log, "Commit: ", identity.label) &&
    same(log, "manifest: ", digest + "  " + join(app, "SHA256SUMS"));
  if (short) {
    gates.shortRun =
      log
        .split("\n")
        .includes("verified candidate manifest; duration=15s, projects=1000") &&
      /\nshort run passed; not a 2h soak\n(?:停止接收任务，运行中：0，待处理：0\n)?exit=0$/.test(
        log.trimEnd(),
      );
    return {
      ready: Object.values(gates).every(Boolean),
      candidate: {
        version: identity.version,
        commit: identity.commit,
        manifest: digest,
      },
      target,
      gates,
    };
  }
  const argv = loadAv(unit);
  gates.loadInvocation =
    !!argv &&
    argv.length === 5 &&
    typeof argv[0] === "string" &&
    argv[0].endsWith("/tests/load/candidate.sh") &&
    argv[1] === app &&
    argv[3] === logPath &&
    argv[4] === "7200" &&
    unit.startUs > 0 &&
    logModifiedUs >= unit.startUs &&
    (!unit.exitUs || logModifiedUs <= unit.exitUs + 1000);
  // systemd: status 0 of a currently running main process is NOT an exit.
  gates.loadExited =
    unit?.result === "success" &&
    unit?.active === "active" &&
    unit?.sub === "exited" &&
    unit?.pid === 0 &&
    unit?.exitUs > unit?.startUs &&
    unit?.code === 1 &&
    unit?.status === 0;
  const soak = auditDelivery(log);
  gates.loadAudit = soak.complete;
  gates.onlineReceipt = onlineComplete(receipt, identity, digest);
  return {
    ready: Object.values(gates).every(Boolean),
    candidate: {
      version: identity.version,
      commit: identity.commit,
      manifest: digest,
    },
    target,
    gates,
    load: {
      invocation: unit?.invocation ?? null,
      substate: unit?.sub ?? null,
      minutes: soak.minutes ?? null,
      samples: soak.samples,
    },
  };
}

function jsonBus(args) {
  return JSON.parse(
    execFileSync("busctl", ["--user", "--json=short", ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 5000,
    }),
  ).data;
}
function readUnit(name) {
  const service = "org.freedesktop.systemd1";
  const [object] = jsonBus([
    "call",
    service,
    "/org/freedesktop/systemd1",
    service + ".Manager",
    "GetUnit",
    "s",
    name,
  ]);
  const prop = (type, key) =>
    jsonBus(["get-property", service, object, service + "." + type, key]);
  const invocation = () =>
    Buffer.from(prop("Unit", "InvocationID")).toString("hex");
  const before = invocation();
  const exec = prop("Service", "ExecStart");
  if (exec.length !== 1 || exec[0][2] !== false)
    throw new Error("expected one mandatory soak ExecStart");
  const row = exec[0];
  const result = {
    argv: row[1],
    startUs: row[3],
    exitUs: row[5],
    invocation: before,
    active: prop("Unit", "ActiveState"),
    sub: prop("Unit", "SubState"),
    result: prop("Service", "Result"),
    pid: prop("Service", "MainPID"),
    code: prop("Service", "ExecMainCode"),
    status: prop("Service", "ExecMainStatus"),
  };
  if (
    !/^[0-9a-f]{32}$/.test(before) ||
    /^0+$/.test(before) ||
    before !== invocation()
  )
    throw new Error("unit invocation unavailable or changed");
  return result;
}

export function manifestPaths(text) {
  const seen = new Set();
  for (const line of text.trimEnd().split("\n")) {
    const path = /^[a-f0-9]{64}  \.\/(.+)$/.exec(line)?.[1];
    if (
      !path ||
      seen.has(path) ||
      path.split("/").some((part) => !part || part === "." || part === "..") ||
      /[\x00-\x1f\\]/.test(path)
    )
      throw new Error("invalid or duplicate candidate manifest entry");
    seen.add(path);
  }
  for (const critical of [
    "BUILD.txt",
    "package.json",
    "apps/bff/main.mts",
    "apps/web/dist/index.html",
  ])
    if (!seen.has(critical))
      throw new Error("candidate manifest omits " + critical);
  return seen;
}

function main([wanted, root, file, name, online]) {
  if (
    !wanted ||
    !root ||
    !file ||
    process.argv.length > 7 ||
    (name !== undefined && !/^[a-zA-Z0-9_.-]+\.service$/.test(name)) ||
    !/^[0-9a-f]{40}$/.test(wanted)
  )
    throw new Error(
      "Usage: node tests/delivery/release-gate.mjs FULL_COMMIT INSTALLED_PACKAGE SHORT_LOG (optional extended audit: SOAK_LOG UNIT.service ONLINE_RECEIPT instead)",
    );
  const git = (args) =>
    execFileSync("git", args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 5000,
    }).trim();
  const target = git(["rev-parse", "--verify", wanted + "^{commit}"]);
  const targetVersion = JSON.parse(
    git(["show", target + ":package.json"]),
  ).version;
  const app = realpathSync(root);
  const logPath = realpathSync(file);
  if (!statSync(logPath).isFile()) throw new Error("expected regular test log");
  const manifest = readFileSync(join(app, "SHA256SUMS"), "utf8");
  manifestPaths(manifest);
  execFileSync("sha256sum", ["--strict", "--quiet", "-c", "SHA256SUMS"], {
    cwd: app,
    stdio: "pipe",
    timeout: 40000,
  });
  const build = readFileSync(join(app, "BUILD.txt"), "utf8");
  if (
    JSON.parse(readFileSync(join(app, "package.json"), "utf8")).version !==
    identify(build).version
  )
    throw new Error("candidate package version does not match build identity");
  if (readFileSync(join(app, "SHA256SUMS"), "utf8") !== manifest)
    throw new Error("candidate manifest changed during verification");
  const digest = createHash("sha256").update(manifest).digest("hex");
  const log = readFileSync(logPath, "utf8");
  const logModifiedUs = Number(
    statSync(logPath, { bigint: true }).mtimeNs / 1000n,
  );
  const unit = name ? readUnit(name) : undefined;
  const receipt = online ? readFileSync(online, "utf8") : undefined;
  const report = assess({
    short: !name,
    build,
    digest,
    app,
    logPath,
    log,
    logModifiedUs,
    unit,
    receipt,
    target,
    targetVersion,
  });
  console.log(JSON.stringify(report, null, 2));
  if (!report.ready) process.exitCode = 2;
}

if (import.meta.main) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error("Release preflight error: " + (error?.code ?? error.message));
    process.exitCode = 1;
  }
}
