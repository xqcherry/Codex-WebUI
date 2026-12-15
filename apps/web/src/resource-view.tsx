import { useLocale } from "./i18n";
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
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
  const [data, setData] = useState<{ text?: string; error?: string }>();
  useEffect(() => {
    const abort = new AbortController();
    post("git", { cwd, diff: { path, group } }, abort.signal).then(
      (result) => {
        if (!abort.signal.aborted) setData(result);
      },
      (e) => {
        if (!abort.signal.aborted) setData({ error: e.message });
      },
    );
    return () => abort.abort();
  }, [cwd, path, group]);
  return (
    <section className="preview">
      <b>{path}</b>
      {data?.text ? (
        <Diff text={data.text} />
      ) : data?.error ? (
        <p role="alert">{tr(data.error)}</p>
      ) : (
        <p role="status">
          {data ? tr("没有可显示的差异") : tr("正在读取差异…")}
        </p>
      )}
    </section>
  );
}
