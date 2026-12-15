import assert from "node:assert/strict";
import test from "node:test";
import {
  formatPermissionPreset,
  parsePermissionPreset,
} from "../packages/protocol/src/permission-preset.mts";
import {
  capturePermissionPreset,
  nativePermission,
  permissionChoice,
} from "../apps/bff/permissions.mts";

const granular = {
  granular: {
    sandbox_approval: false,
    rules: false,
    skill_approval: false,
    request_permissions: true,
    mcp_elicitations: true,
  },
};
const recipe = { profile: ":read-only", policy: granular, reviewer: "user" };

test("matches the native CLI granular permission preset and the ASCII shell-word grammar", () => {
  assert.equal(
    formatPermissionPreset(recipe),
    '/permissions :read-only --approval-policy=\'{"granular":{"sandbox_approval":false,"rules":false,"skill_approval":false,"request_permissions":true,"mcp_elicitations":true}}\' --reviewer=user',
  );
  assert.deepEqual(
    parsePermissionPreset(formatPermissionPreset(recipe).slice(13)),
    recipe,
  );
  const named = {
    profile: "team's profile",
    policy: "on-request",
    reviewer: "auto_review",
  };
  assert.deepEqual(
    parsePermissionPreset(formatPermissionPreset(named).slice(13)),
    named,
  );
});

test("non-canonical or incomplete settings cannot be applied as a narrower recipe", () => {
  for (const input of [
    ":read-only --reviewer=user",
    ":workspace --approval-policy=never --reviewer=user --reviewer=auto_review",
    ":workspace --approval-policy=never --reviewer=bogus",
    ":workspace --approval-policy=sometimes --reviewer=user",
    ':workspace --approval-policy=\'{"granular":{"sandbox_approval":false}}\' --reviewer=user',
    ":workspace --approval-policy=never --reviewer=user; other",
    "--reviewer --approval-policy=never --reviewer=user",
  ])
    assert.equal(parsePermissionPreset(input), undefined, input);
  assert.throws(() =>
    permissionChoice.parse({ kind: "command", settings: recipe }),
  );
  assert.throws(() =>
    permissionChoice.parse({
      kind: "command",
      settings: recipe,
      confirmed: false,
    }),
  );
});

test("capture uses the exact native settings and recall checks the current profile allowlist", async () => {
  const history = [];
  const call = async (method, params) => {
    history.push([method, params]);
    if (method === "config/read")
      return {
        config: {
          default_permissions: ":read-only",
          approval_policy: granular,
          approvals_reviewer: "user",
        },
      };
    if (method === "permissionProfile/list")
      return {
        data: [{ id: ":read-only", allowed: true, description: null }],
        nextCursor: null,
      };
    throw Error(method);
  };
  const input = await capturePermissionPreset(call, "/isolated/project", {
    kind: "inherit",
  });
  assert.equal(input, formatPermissionPreset(recipe));
  assert(history.every(([, payload]) => payload.cwd === "/isolated/project"));
  assert.deepEqual(
    await nativePermission(call, "/isolated/project", {
      kind: "command",
      settings: recipe,
      confirmed: true,
    }),
    {
      permissions: ":read-only",
      approvalPolicy: granular,
      approvalsReviewer: "user",
    },
  );
  await assert.rejects(
    nativePermission(call, "/isolated/project", {
      kind: "command",
      settings: { ...recipe, profile: ":danger-full-access" },
      confirmed: true,
    }),
    /当前项目不允许/,
  );
});
