import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  rm,
  symlink,
} from "node:fs/promises";
import { codexLauncher } from "../apps/bff/compat.mts";

test("native CLI: global and project defaults, stale preview, inherited settings, restore and restricted policy", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "webui-config-"));
  const cwd = join(root, "repo"),
    home = join(root, ".codex"),
    untrusted = join(root, "untrusted");
  const bin = await codexLauncher();
  for (const key of Object.keys(process.env))
    if (!["PATH", "LANG"].includes(key)) delete process.env[key];
  Object.assign(process.env, { HOME: root, CODEX_HOME: home, CODEX_BIN: bin });
  await mkdir(home, { mode: 0o700 });
  for (const p of [cwd, untrusted]) execFileSync("git", ["init", "-q", p]);
  const path = join(home, "config.toml");
  const raw =
    'sandbox_mode = "workspace-write"\napproval_policy = "on-request"\n# keep\n[projects."' +
    cwd +
    '"]\ntrust_level = "trusted"\n[example]\nsecret = "not-for-browser"\n';
  await writeFile(path, raw, { mode: 0o600 });
  const { change, resolveProject } = await import("../apps/bff/projects.mts");
  const { defaults, defaultsRequest } =
    await import("../apps/bff/defaults.mts");
  const { connectNative } = await import("../apps/bff/native.mts");
  const { catalog } = await import("../apps/bff/models.mts");
  const n = await connectNative();
  t.after(async () => {
    n.stop();
    await rm(root, { recursive: true, force: true });
  });
  const post = (a) => defaults(n, defaultsRequest.parse(a));
  const read = (cwd) => post({ op: "read", cwd });
  const preview = async (cwd, patch) => {
    const { version } = await read(cwd);
    const a = { cwd, version, op: patch ? "save" : "restore", patch };
    if (!patch) delete a.patch;
    const { expected } = await post(a);
    return () => post({ ...a, expected });
  };
  await assert.rejects(read(cwd), /确认/);
  for (const p of [cwd, untrusted])
    await change(p, "add", await resolveProject(p));
  assert(!JSON.stringify(await read()).includes("not-for-browser"));
  const m = (await catalog(n)).find((m) => m.efforts.includes("low"));
  assert(m);
  const patch = { model: m.model, model_reasoning_effort: "low" };
  await assert.rejects(preview(undefined, { model: "unlisted" }), /模型/);
  const save = await preview(undefined, patch);
  assert.equal(await readFile(path, "utf8"), raw);
  await save();
  assert.equal((await read(cwd)).current.model, m.model);
  await assert.rejects(save(), /变化/);
  const project = await preview(cwd, {
    ...patch,
    sandbox_mode: "read-only",
    approval_policy: "deny-requests",
  });
  await project();
  const state = await read(cwd);
  assert.equal(state.current.sandbox_mode, "read-only");
  assert.equal(state.current.approval_policy, "deny-requests");
  const thread = await n.call("thread/start", {
    cwd,
    approvalsReviewer: "user",
    ephemeral: true,
  });
  assert.equal(thread.model, m.model);
  assert.equal(thread.reasoningEffort, "low");
  assert.equal(thread.sandbox.type, "readOnly");
  assert.equal(thread.approvalPolicy.granular.sandbox_approval, false);
  assert.equal((await read()).current.sandbox_mode, "workspace-write");
  assert.throws(() =>
    defaultsRequest.parse({
      op: "save",
      cwd,
      version: state.version,
      patch: { sandbox_mode: "danger-full-access" },
    }),
  );
  await (
    await preview(cwd)
  )();
  assert.equal((await read(cwd)).current.sandbox_mode, "read-only");
  assert.equal((await read(cwd)).layer.model, "");
  await (
    await preview(undefined)
  )();
  assert.equal(await readFile(path, "utf8"), raw);
  await mkdir(join(untrusted, ".codex"));
  await assert.rejects(preview(untrusted, patch), /未启用/);
  await rm(join(untrusted, ".codex"), { recursive: true });
  await symlink(home, join(untrusted, ".codex"));
  await assert.rejects(read(untrusted), /链接/);
  assert.equal(await readFile(path, "utf8"), raw);
  const named =
    'default_permissions = ":workspace" # original default\n' +
    raw +
    '\n[permissions.fixture]\nextends = ":read-only"\ndescription = "Fixture profile"\n';
  await writeFile(path, named);
  assert((await read()).profiles.some((p) => p.id === "fixture" && p.allowed));
  await assert.rejects(
    preview(undefined, { default_permissions: "not-a-profile" }),
    /不允许/,
  );
  const saveNamed = await preview(undefined, {
    default_permissions: "fixture",
    approvals_reviewer: "auto_review",
  });
  assert.equal(await readFile(path, "utf8"), named);
  await saveNamed();
  assert.equal((await read()).current.default_permissions, "fixture");
  assert.equal((await read()).current.approvals_reviewer, "auto_review");
  const native = await n.call("thread/start", { ephemeral: true, cwd: home });
  assert.equal(native.activePermissionProfile.id, "fixture");
  assert.equal(native.sandbox.type, "readOnly");
  assert.equal(native.approvalsReviewer, "auto_review");

  await (
    await preview(cwd, {
      default_permissions: ":workspace",
      approvals_reviewer: "user",
    })
  )();
  const overridden = await n.call("thread/start", { ephemeral: true, cwd });
  assert.equal(overridden.activePermissionProfile.id, ":workspace");
  assert.equal(overridden.approvalsReviewer, "user");
  await (
    await preview(cwd, { default_permissions: null, approvals_reviewer: null })
  )();
  const inherited = await read(cwd);
  assert.equal(inherited.layer.default_permissions, "");
  assert.equal(inherited.layer.approvals_reviewer, "");
  assert.equal(inherited.current.default_permissions, "fixture");
  assert.equal(inherited.current.approvals_reviewer, "auto_review");
  // Exercise the real file transaction when native readback contradicts the preview.
  const original = await readFile(path, "utf8");
  const set = {
    op: "save",
    version: (await read()).version,
    patch: { default_permissions: ":workspace" },
  };
  const { expected } = await post(set);
  let checked = false;
  const contradictory = {
    ...n,
    async call(method, params) {
      const actual = await n.call(method, params);
      if (
        method === "config/read" &&
        actual.config.default_permissions === ":workspace"
      ) {
        checked = true;
        return {
          ...actual,
          config: { ...actual.config, default_permissions: "fixture" },
        };
      }
      return actual;
    },
  };
  await assert.rejects(
    defaults(contradictory, defaultsRequest.parse({ ...set, expected })),
    /已恢复原件/,
  );
  assert(checked);
  assert.equal(await readFile(path, "utf8"), original);
  assert.match(await readFile(path, "utf8"), /# original default/);
});
