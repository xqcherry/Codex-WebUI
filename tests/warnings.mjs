import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createWarningJournal,
  publicDiagnostic,
} from "../apps/bff/warnings.mts";

const one = "11111111-1111-4111-8111-111111111111";
const two = "22222222-2222-4222-8222-222222222222";

test("warnings retain early real protocol shapes, apply scope, deduplicate and survive a native generation", () => {
  const state = createWarningJournal("/home/fixture/.codex");
  const config = {
    method: "configWarning",
    params: {
      summary: "Error parsing rules; custom rules not applied.",
      details: "Syntax error",
      path: "/home/fixture/.codex/rules/example.rules",
      range: { start: { line: 3 } },
    },
  };
  state.observe(config, 1);
  state.observe(config, 2);
  state.observe(
    {
      method: "guardianWarning",
      params: { message: "Review requested", threadId: one },
    },
    2,
  );
  state.observe(
    {
      method: "warning",
      params: { message: "Different thread", threadId: two },
    },
    2,
  );
  state.observe(
    {
      method: "warning",
      params: { message: "Bad packet", threadId: "malformed" },
    },
    2,
  );
  state.observe(
    {
      method: "configWarning",
      params: {
        summary: "Project settings warning",
        path: "/p/one/.codex/config.toml",
      },
    },
    2,
  );
  state.observe(
    {
      method: "configWarning",
      params: { summary: "Other project", path: "/p/two/.codex/config.toml" },
    },
    2,
  );
  state.observe(
    {
      method: "configWarning",
      params: { summary: "Unknown file", path: "/private/token.txt" },
    },
    2,
  );
  const global = state.read();
  assert.equal(global.rows.length, 1);
  assert.equal(global.rows[0].count, 2);
  assert.equal(global.rows[0].generation, 2);
  assert.equal(global.rows[0].file, "rules/*.rules");
  assert.equal(global.rows[0].line, 3);
  const scoped = state.read({ threadId: one, cwd: "/p/one" });
  assert.equal(scoped.rows.length, 3);
  assert.deepEqual(
    new Set(scoped.rows.map((r) => r.scope)),
    new Set(["global", "project", "thread"]),
  );
  assert(!JSON.stringify(scoped).includes("Different thread"));
  assert(!JSON.stringify(scoped).includes("Other project"));
  assert(!JSON.stringify(scoped).includes("/p/one"));
  const before = global.rows[0].id;
  state.observe(
    { ...config, params: { ...config.params, details: "Updated details" } },
    3,
  );
  assert(
    state
      .read()
      .rows.some((r) => r.details === "Updated details" && r.id !== before),
  );
});

test("native diagnostic text is bounded and scrubbed before it can be copied", () => {
  const input = [
    "Unable to load rules at /home/test/private.rules",
    'Could not read "/home/test/has spaces/config.toml"',
    "Authorization: Bearer must-not-leak",
    "service endpoint https://user:password@example.net/path?private=leak",
    "failed at localhost:38888",
    "1 | my-private-project-code",
    "token = abcxyz",
    "contact@example.net",
    "good useful line",
  ].join("\n");
  const safe = publicDiagnostic(input);
  assert(safe.includes("good useful line"));
  for (const unwanted of [
    "test/private",
    "spaces/config",
    "must-not-leak",
    "password@",
    "private=leak",
    "localhost",
    "my-private-project-code",
    "abcxyz",
    "contact@",
  ])
    assert(!safe.includes(unwanted), unwanted);
  const state = createWarningJournal("/tmp/config");
  state.observe(
    {
      method: "mcpServer/startupStatus/updated",
      params: {
        status: "failed",
        threadId: one,
        name: "fixture",
        error: "unexpected subprocess stdout",
      },
    },
    1,
  );
  const data = state.read({ threadId: one }).rows[0];
  assert.equal(data.details, "fixture");
  assert(!JSON.stringify(data).includes("subprocess"));
});

test("journal is bounded and scoped floods do not evict startup diagnostics", () => {
  const state = createWarningJournal("/tmp/config");
  state.observe(
    { method: "warning", params: { message: "Startup" } },
    1,
  );
  for (let n = 0; n < 300; n++)
    state.observe(
      {
        method: "warning",
        params: { threadId: one, message: "Scoped warning " + n },
      },
      1,
    );
  const view = state.read({ threadId: one });
  assert.equal(view.rows.length, 81);
  assert.equal(view.truncated, true);
  assert.equal(state.read().rows[0].summary, "Startup");
  assert(view.rows.every((r) => r.summary !== "Scoped warning 0"));
});
