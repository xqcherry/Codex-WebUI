import { orderedProjects } from "../../project-order.ts";

type ProjectPath = { cwd: string; pinned?: boolean };
type ThreadPath = { id: string; cwd: string };

export function projectPaths(
  projects: readonly ProjectPath[],
  threads: readonly ThreadPath[],
) {
  return [
    ...new Set([
      ...orderedProjects(projects).map((p) => p.cwd),
      ...threads.map((t) => t.cwd),
    ]),
  ];
}

export function groupThreads<T extends ThreadPath>(
  list: readonly T[],
  stars: readonly string[],
  pinned: ReadonlySet<string> = new Set(),
) {
  const groups = new Map<string, T[]>();
  const favorites: T[] = [];
  const starred = new Set(stars);
  for (const thread of list) {
    if (starred.has(thread.id) && !pinned.has(thread.id)) {
      favorites.push(thread);
      continue;
    }
    const rows = groups.get(thread.cwd);
    if (rows) rows.push(thread);
    else groups.set(thread.cwd, [thread]);
  }
  return { groups, favorites };
}

export const pageSize = 50;

export function projectPage(paths: string[], filter: string, page: number) {
  const query = paths.length > pageSize ? filter.trim().toLowerCase() : "";
  const matched = query
    ? paths.filter((path) => path.toLowerCase().includes(query))
    : paths;
  const lastPage = Math.max(0, Math.ceil(matched.length / pageSize) - 1);
  const currentPage = Math.min(lastPage, page);
  const visible = matched.slice(
    currentPage * pageSize,
    (currentPage + 1) * pageSize,
  );
  return { query, visible, currentPage, lastPage };
}

export const base = (p: string) => p.split("/").pop();

export function resolveProjectNames(paths: string[]) {
  const byName = new Map<string, number>();
  for (const path of paths) {
    const name = base(path) || path;
    byName.set(name, (byName.get(name) ?? 0) + 1);
  }
  return new Map(
    paths.map((path) => {
      const name = base(path) || path;
      const parent = path.split("/").at(-2) || "/";
      return [path, byName.get(name)! > 1 ? name + " · " + parent : name];
    }),
  );
}

// The cursor and page depth always belong to the unmodified list response.
export function mergePinned<T extends ThreadPath>(
  loaded: T[],
  summaries: readonly T[],
  fallback: readonly T[] = [],
) {
  if (!summaries.length && !fallback.length) return loaded;
  const byId = new Map(loaded.map((t) => [t.id, t]));
  const ordered: T[] = [];
  const seen = new Set<string>();
  for (const summary of summaries) {
    if (seen.has(summary.id)) continue;
    seen.add(summary.id);
    ordered.push(byId.get(summary.id) ?? summary);
    byId.delete(summary.id);
  }
  for (const t of fallback) {
    if (!seen.has(t.id) && !byId.has(t.id)) byId.set(t.id, t);
  }
  return ordered.concat([...byId.values()]);
}
