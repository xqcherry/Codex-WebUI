import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyLink,
  resolveResource,
} from "../apps/web/src/resource-link.ts";

const origin = "http://127.0.0.1:43101";
const classify = (href) => classifyLink(href, origin);

test("resource URLs preserve local file paths and line ranges", () => {
  assert.deepEqual(classify("./src/a.ts#L5-L8"), {
    kind: "file",
    path: "src/a.ts",
    lines: { start: 5, end: 8 },
  });
  assert.deepEqual(classify("main.ts:2:10"), {
    kind: "file",
    path: "main.ts",
    lines: { start: 2, end: 2 },
  });
  assert.equal(
    classify("file://localhost/home/me/src/a%20b.ts").path,
    "/home/me/src/a b.ts",
  );
  assert.equal(
    classify("sandbox:/home/me/result.json").path,
    "/home/me/result.json",
  );
  assert.equal(
    classify("/api/v1/files?path=one%2520two.json").path,
    "one%20two.json",
  );
  assert.equal(
    classify(origin + "/api/v1/git?path=main.ts&group=work").kind,
    "diff",
  );
  assert.equal(classify("https://example.org/src/main.ts").kind, "external");
});

test("no arbitrary internal routes, path traversal, or unregistered roots", () => {
  for (const href of [
    "javascript:alert(1)",
    "file://remote/secret",
    "sandbox://remote/file",
    "/api/v1/settings?path=public",
    "./%2e%2e/secret",
    "file:///home/me/%00data",
    "%zz",
    "/api/v1/files?mode=list&path=folder",
  ])
    assert.equal(classify(href).kind, "error", href);
  const roots = ["/home/me/work", "/home/me/work/sub", "/home/me/other"];
  assert.deepEqual(
    resolveResource(
      classify("~/work/sub/README.md"),
      roots[0],
      roots,
      "/home/me",
    ),
    { cwd: roots[1], path: "README.md" },
  );
  assert.deepEqual(
    resolveResource(
      classify("file:///home/me/other/result.json"),
      roots[0],
      roots,
    ),
    { cwd: roots[2], path: "result.json" },
  );
  assert.equal(
    resolveResource(
      classify("file:///home/me/work-backup/private"),
      roots[0],
      roots,
    ),
    undefined,
  );
});
