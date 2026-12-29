import type { AppIssue, IssueCode } from "./issues.mts";

export function issueText(issue: AppIssue, catalog: Record<IssueCode, string>) {
  const template = catalog[issue.code] ?? catalog["operation.unrecognized"];
  if (
    issue.recovery === "reconcile" &&
    (issue.code === "runtime.timeout" || issue.code === "runtime.exited")
  )
    return template + " · " + catalog["operation.unknown"];
  if (issue.source === "runtime" && issue.params) {
    const { version, component } = issue.params;
    return (
      (version ? "Codex CLI " + version + " · " : "") +
      template +
      (component ? " " + component : "")
    );
  }
  if (issue.code !== "operation.capacity") return template;
  return issue.params?.limit
    ? template.replace("{limit}", String(issue.params.limit))
    : catalog["operation.busy"];
}
