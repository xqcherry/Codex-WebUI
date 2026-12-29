export function orderedProjects<T extends { pinned?: boolean }>(
  projects: readonly T[],
) {
  return [
    ...projects.filter((p) => p.pinned),
    ...projects.filter((p) => !p.pinned),
  ];
}

export type ProjectMove = {
  op: "move";
  cwd: string;
  anchorCwd: string;
  position: "before" | "after";
};

export function projectMove(
  items: readonly string[],
  pinned: ReadonlySet<string>,
  cwd: string,
  anchorCwd: string,
): ProjectMove | undefined {
  const from = items.indexOf(cwd),
    to = items.indexOf(anchorCwd);
  if (
    from < 0 ||
    to < 0 ||
    from === to ||
    pinned.has(cwd) !== pinned.has(anchorCwd)
  )
    return;
  return {
    op: "move",
    cwd,
    anchorCwd,
    position: from < to ? "after" : "before",
  };
}
