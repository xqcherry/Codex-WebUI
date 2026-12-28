import { useEffect, useState } from "react";
import { usePanelData, usePanels, useSlow } from "./panel-cache";
import {
  builtinProfiles,
  type PendingPermission,
  type Permission,
} from "./turn-options";
import type { PermissionPreset } from "../../../packages/protocol/src/permission-preset.mts";

type Profiles = {
  profiles: { id: string; description: string | null; allowed: boolean }[];
  choices?: Partial<Record<Permission["kind"], boolean>>;
};

export function useProfileResource(cwd: string, preset?: PermissionPreset) {
  const cache = usePanels();
  const resource = cache.resource<Profiles>("permission-profiles", {
    cwd,
    preset,
  });
  useEffect(() => {
    if (!cwd) return;
    if (window.requestIdleCallback) {
      const handle = window.requestIdleCallback(resource.warm);
      return () => window.cancelIdleCallback(handle);
    }
    const timer = setTimeout(resource.warm, 250);
    return () => clearTimeout(timer);
  }, [cache, resource.key, cwd]);
  return resource;
}

export function useProfiles(
  resource: ReturnType<typeof useProfileResource>,
  enabled: boolean,
) {
  const cache = usePanels();
  const [data, update] = usePanelData(resource.peek);
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  const loading = useSlow(enabled && !resource.fresh() && !error);
  useEffect(() => {
    setError("");
    if (!enabled) return;
    let active = true;
    let expiry: ReturnType<typeof setTimeout>;
    resource
      .read()
      .then((result) => {
        if (!active) return;
        update(result);
        expiry = setTimeout(
          () => retry((n) => n + 1),
          resource.remaining() + 1,
        );
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
      clearTimeout(expiry);
    };
  }, [cache, resource.key, enabled, attempt]);

  function permitted(
    p: PendingPermission | { kind: "inherit" | keyof typeof builtinProfiles },
  ) {
    if (
      !enabled ||
      !resource.fresh() ||
      !data ||
      data.choices?.[p.kind] === false
    )
      return false;
    if (p.kind === "inherit") return true;
    const id =
      p.kind === "command"
        ? p.settings.profile
        : p.kind === "profile"
          ? p.id
          : builtinProfiles[p.kind];
    return data.profiles.some(
      (profile) => profile.id === id && profile.allowed,
    );
  }
  return { data, error, loading, permitted, retry: () => retry((n) => n + 1) };
}
