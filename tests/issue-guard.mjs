// Contract guard: ordinary translated labels may move, but must never
// determine error recovery. Inspect JSX and strings (including a11y labels),
// not just the visible children of a button.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import test from "node:test";
import ts from "typescript";

const reread =
  /^(?:重新(?:读取|加载|获取|搜索|扫描|核对|同步|请求|拉取|绘制)|重读|刷新|重载|再读一次|再试一次|读取最新|reload|re-?read|refresh|resync|re-?fetch|load again|try again)(?:$|[\s…·:：]|列表|数据|内容|设置|配置|页面|状态)/iu;
// These fields are content, not exceptions. Only upstream adapters may
// interpret native error prose, with structured fields taking precedence.
const content = new Set([
  "activity.tsx:s.message",
  "import-memory.mts:row.message",
  "git.mts:a.message",
  "workflow.mts:a.message",
  "warnings.mts:data.message",
]);
const errorName =
  /(?:error|failure|issue|notice|fault|reason|warning|problem|message|err)$/i;

function scan(file, source) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const name = basename(file);
  const web = /\.tsx?$/.test(name);
  const violations = [];
  const report = (node, reason) => {
    const line = tree.getLineAndCharacterOfPosition(node.getStart()).line + 1;
    violations.push(file + ":" + line + " " + reason);
  };
  function visit(node) {
    if (
      ts.isPropertyAccessExpression(node) ||
      ts.isElementAccessExpression(node)
    ) {
      const key = ts.isPropertyAccessExpression(node)
        ? node.name.text
        : node.argumentExpression.text;
      if (
        key === "message" &&
        name !== "network-error.mts" &&
        !content.has(name + ":" + node.getText().replace("?.", "."))
      )
        report(node, "read AppIssue.code instead of exception text");
      if (
        key === "reload" &&
        /(?:^|\.)location$/.test(node.expression.getText())
      )
        report(node, "do not reload the workspace on an error");
    }
    if (
      name !== "network-error.mts" &&
      ts.isBindingElement(node) &&
      (node.propertyName ?? node.name).getText() === "message" &&
      ts.isObjectBindingPattern(node.parent)
    )
      report(node, "do not unpack exception text");
    if (
      name !== "network-error.mts" &&
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression)
    ) {
      const method = node.expression.name.text;
      const owner = node.expression.expression;
      if (
        (["includes", "match", "search", "startsWith", "endsWith"].includes(
          method,
        ) &&
          errorName.test(owner.getText())) ||
        (method === "test" &&
          node.arguments[0] &&
          errorName.test(node.arguments[0].getText()))
      )
        report(node, "do not match exception prose");
    }
    if (
      ts.isBinaryExpression(node) &&
      ["==", "!=", "===", "!=="].includes(node.operatorToken.getText())
    ) {
      const { left, right } = node;
      for (const [value, match] of [
        [left, right],
        [right, left],
      ])
        if (
          errorName.test(value.getText()) &&
          ts.isStringLiteralLike(match) &&
          /\p{Script=Han}/u.test(match.text)
        )
          report(node, "do not compare translated errors");
    }
    if (
      web &&
      (ts.isStringLiteralLike(node) ||
        ts.isJsxText(node) ||
        (name === "english.ts" &&
          ts.isIdentifier(node) &&
          ts.isPropertyAssignment(node.parent)))
    ) {
      const text = node.text.trim();
      const event =
        name === "main.tsx" &&
        text === "refresh" &&
        (ts.isArrayLiteralExpression(node.parent) ||
          ts.isBinaryExpression(node.parent));
      if (
        !event &&
        reread.test(text) &&
        !/^(刷新 Git 状态|Refresh Git status|Reload to use the new version|Reload the CLI after installing an update\..*)$/.test(
          text,
        )
      )
        report(node, "generic reload affordance: " + text);
      if (/^(重试|Retry)$/i.test(text))
        report(node, "name the specific action, not a generic retry");
    }
    if (
      ts.isJsxElement(node) &&
      node.openingElement.tagName.getText() === "button" &&
      /<(?:RefreshCw|RotateCw|RefreshCcw|ReloadIcon)\b/.test(node.getText()) &&
      !/刷新 Git 状态|重新生成摘要/.test(node.getText())
    )
      report(node, "generic icon-only reload control");
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return violations;
}

test("guard recognizes hidden controls, aliases and locale-driven decisions", () => {
  for (const text of [
    'if (err?.message === "gone") return;',
    'if (notice === "执行失败") return;',
    'const x = e["message"]',
    "const {message: detail} = error;",
    'if (failure.includes("已变化")) return;',
    "if (/cannot read/i.test(error)) return;",
    '<button title={tr("重新读取")} />',
    '<button aria-label="Refresh" />',
    "<button>重新搜索</button>",
    "<button>再试一次</button>",
    '<button aria-label="Retry" />',
    '<button title="Refetch" />',
    "<button><RefreshCw /></button>",
    "window.location.reload()",
  ])
    assert(scan("example.tsx", text).length, text);
  assert.deepEqual(
    scan("example.tsx", 'if (error.issue.code === "thread.missing") return;'),
    [],
  );
});

test("business modules use issues rather than localized exception strings or generic reload controls", () => {
  const violations = [];
  for (const root of ["apps/bff/", "apps/web/src/"]) {
    for (const name of readdirSync(root, { recursive: true })) {
      if (!/\.(?:tsx?|mts)$/.test(name)) continue;
      const file = root + name;
      violations.push(...scan(file, readFileSync(file, "utf8")));
    }
  }
  assert.deepEqual(violations, []);
});
