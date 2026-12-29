import { IssueView, useResource } from "./issue-view";
import { useLocale } from "./i18n";
import { createContext, useContext, type ReactNode } from "react";
import { post } from "./api";
import { Diff } from "./code";
import { classifyLink, type ResourceLink } from "./resource-link";

export const OpenResource = createContext<
  (link: ResourceLink, trigger: HTMLElement) => void
>(() => {});

export function ResourceAnchor({
  href,
  children,
}: {
  href?: string;
  children?: ReactNode;
}) {
  const open = useContext(OpenResource);
  const link = classifyLink(href ?? "", location.origin);
  if (link.kind === "external")
    return (
      <a href={link.href} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    );
  return (
    <button
      type="button"
      className="resource-link"
      onClick={(e) => open(link, e.currentTarget)}
    >
      {children}
    </button>
  );
}

export type LinkedDiff = {
  cwd: string;
  path: string;
  group: "index" | "work" | "new";
};
export function ResourceDiff({ cwd, path, group }: LinkedDiff) {
  const { t: tr } = useLocale();
  const { data, issue } = useResource<{ text?: string }>(
    JSON.stringify([cwd, path, group]),
    (signal, report) =>
      post("git", { cwd, diff: { path, group } }, signal, report),
  );
  return (
    <section className="preview">
      <b>{path}</b>
      {data?.text ? (
        <Diff text={data.text} />
      ) : issue ? (
        <IssueView issue={issue} />
      ) : (
        <p role="status">
          {data ? tr("没有可显示的差异") : tr("正在读取差异…")}
        </p>
      )}
    </section>
  );
}
