export type LineRange = { start: number; end: number };
type Group = "index" | "work" | "new";
export type ResourceLink =
  | { kind: "external"; href: string }
  | { kind: "file"; path: string; cwd?: string; lines?: LineRange }
  | { kind: "diff"; path: string; cwd?: string; group: Group }
  | { kind: "error"; message: string };

const invalid = (message = "链接格式无效或不受支持"): ResourceLink => ({
  kind: "error",
  message,
});

function lineRange(first: string, last?: string): LineRange | undefined {
  const start = Number(first),
    end = last ? Number(last) : start;
  return Number.isSafeInteger(start) &&
    start > 0 &&
    Number.isSafeInteger(end) &&
    end >= start
    ? { start, end }
    : undefined;
}

function filePath(raw: string, fragment = "") {
  let path = decodeURIComponent(raw);
  const suffix = /:(\d+)(?::\d+)?$/.exec(path);
  const hash = /^#L(\d+)(?:-L?(\d+))?$/i.exec(fragment);
  const lines = hash
    ? lineRange(hash[1], hash[2])
    : suffix
      ? lineRange(suffix[1])
      : undefined;
  if (suffix) path = path.slice(0, suffix.index);
  path = path.replace(/^(?:\.\/)+/, "");
  if (
    !path ||
    path.length > 4096 ||
    /[\x00-\x1f\\]/.test(path) ||
    path.split("/").includes("..")
  )
    throw new Error("invalid path");
  return { path, lines };
}

export function classifyLink(raw: string, origin: string): ResourceLink {
  const href = raw.trim();
  if (!href || href.length > 8192 || /^\/\//.test(href) || href.startsWith("#"))
    return invalid();
  try {
    if (/^mailto:/i.test(href)) return { kind: "external", href };
    let local = href;
    if (/^https?:/i.test(href)) {
      const url = new URL(href);
      if (url.origin !== origin || !url.pathname.startsWith("/api/"))
        return { kind: "external", href: url.href };
      local = url.pathname + url.search + url.hash;
    } else if (/^file:/i.test(href)) {
      // Never pass a file URI to the browser, or interpret a remote file host.
      const file = /^file:\/\/(?:localhost)?(\/[^/].*)$/i.exec(href);
      if (!file) return invalid();
      local = file[1];
    } else if (/^sandbox:/i.test(href)) {
      local = href.slice("sandbox:".length);
      if (!local.startsWith("/") || local.startsWith("//")) return invalid();
    } else if (
      /^[a-z][a-z\d+.-]*:/i.test(href) &&
      !/^[^:/]+:\d+(?::\d+)?(?:#.*)?$/i.test(href)
    ) {
      return invalid();
    }
    if (/^\/?api(?:\/|$)/i.test(local)) {
      const url = new URL(local.startsWith("/") ? local : "/" + local, origin);
      const params = url.searchParams;
      const path = params.get("path");
      const cwd = params.get("cwd") || undefined;
      if (
        path &&
        url.pathname === "/api/v1/files" &&
        [null, "preview"].includes(params.get("mode"))
      ) {
        const link = filePath(encodeURIComponent(path), url.hash);
        return { kind: "file", ...link, cwd };
      }
      const group = params.get("group");
      if (
        path &&
        url.pathname === "/api/v1/git" &&
        (group === "index" || group === "work" || group === "new")
      ) {
        const link = filePath(encodeURIComponent(path));
        return { kind: "diff", path: link.path, cwd, group };
      }
      return invalid("此接口不是可查看的文件或变更链接");
    }
    const hash = local.indexOf("#");
    return {
      kind: "file",
      ...filePath(
        hash < 0 ? local : local.slice(0, hash),
        hash < 0 ? "" : local.slice(hash),
      ),
    };
  } catch {
    return invalid();
  }
}

export function resolveResource(
  link: Extract<ResourceLink, { path: string }>,
  cwd: string,
  projects: string[],
  home?: string,
) {
  const path =
    link.path.startsWith("~/") && home ? home + link.path.slice(1) : link.path;
  const root = path.startsWith("/")
    ? projects
        .filter((project) => path.startsWith(project + "/"))
        .sort((a, b) => b.length - a.length)[0]
    : link.cwd || cwd;
  if (!root || !projects.includes(root) || (link.cwd && root !== link.cwd))
    return;
  return {
    cwd: root,
    path: path.startsWith("/") ? path.slice(root.length + 1) : path,
  };
}

// Only link unambiguous path-shaped code; never rewrite a code fence or nested link.
type Node = { type: string; value?: string; url?: string; children?: Node[] };
export function inlineFiles() {
  function visit(node: Node) {
    if (node.type === "link" || node.type === "linkReference") return;
    node.children?.forEach((child, index) => {
      if (child.type !== "inlineCode") return visit(child);
      const raw = child.value ?? "";
      if (
        !raw ||
        raw.length > 4096 ||
        !/^(?:(?:~|\.)?\/)?(?:[\p{L}\p{N}_.@-]+\/)*[\p{L}\p{N}_.@-]+(?::\d+(?::\d+)?|#L\d+(?:-L?\d+)?)?$/u.test(
          raw,
        )
      )
        return;
      const name = raw.split(/[:#]/)[0];
      if (
        !/(?:^|\/)(?:Makefile|Dockerfile|LICENSE|README)$|\.(?:tsx?|jsx?|[cm][jt]s|py|go|rs|java|cpp|c|h|cs|rb|php|sh|css|html?|vue|svelte|mdx?|txt|jsonl?|ya?ml|xml|toml|ini|conf|sql|csv|log|pdf|png|jpe?g|gif|webp|svg|zip)$/i.test(
          name,
        ) &&
        !name.includes("/")
      )
        return;
      if (
        !name.includes(".") &&
        !/(?:^|\/)(?:Makefile|Dockerfile|LICENSE|README)$/.test(name)
      )
        return;
      if (classifyLink(raw, "").kind === "file")
        node.children![index] = { type: "link", url: raw, children: [child] };
    });
  }
  return visit;
}
