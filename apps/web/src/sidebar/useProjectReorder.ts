import { useState, useEffect, useRef, useCallback } from "react";
import { post } from "../api";
import type { Project } from "../dialogs";
import type { ProjectMove } from "../project-order";
import type { FetchState } from "./model/types";

export function useProjectReorder(
  refresh: number,
  revision: number,
  report: (error: unknown) => void,
  observe: import("../recovery").RecoveryObserver,
) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [state, setState] = useState<FetchState>("loading");
  const [saving, setSaving] = useState(false);
  const version = useRef(0);
  const writing = useRef(false);
  const replace = useCallback((rows: Project[]) => {
    version.current++;
    setProjects(rows);
    setState("ready");
  }, []);
  // A pending drop owns the displayed order until its response. Revalidate
  // afterwards so a concurrent update on a different client is not missed.
  useEffect(() => {
    if (saving) return;
    const n = ++version.current;
    const controller = new AbortController();
    post("projects", {}, controller.signal, observe)
      .then((rows) => {
        if (n === version.current) replace(rows);
      })
      .catch((error) => {
        if (n === version.current && !controller.signal.aborted)
          { report(error); setState("error"); }
      });
    return () => controller.abort();
  }, [refresh, revision, saving, replace]);

  async function move(command: ProjectMove) {
    if (writing.current) return;
    const source = projects.find((p) => p.cwd === command.cwd);
    const anchor = projects.find((p) => p.cwd === command.anchorCwd);
    if (!source || !anchor || source.pinned !== anchor.pinned) return;
    const next = projects.filter((p) => p !== source);
    next.splice(
      next.indexOf(anchor) + Number(command.position === "after"),
      0,
      source,
    );
    writing.current = true;
    const n = ++version.current;
    setSaving(true);
    setProjects(next);
    try {
      const rows = await post("project", command);
      if (version.current === n) replace(rows);
    } catch (error) {
      if (version.current === n) setProjects(projects);
      report(error);
    } finally {
      writing.current = false;
      setSaving(false);
    }
  }
  return { projects, replace, state, setState, saving, move };
}
