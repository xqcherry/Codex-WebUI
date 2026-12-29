import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { post } from "./api";
import { useSetting } from "./config-recovery";
import { AppError } from "./issue";

type Layout = { theme: string; left: number; right: number };
function snapshot({ theme, left, right }: Layout & { locked?: boolean }) {
  return { theme, left, right, version: JSON.stringify([theme, left, right]) };
}

// Hydration is not a user edit. Only changed fields are compared and saved:
// adjusting the splitter must not overwrite another tab's theme or task limit.
export function useLayoutPreferences(
  layout: Layout,
  restore: (value: Layout) => void,
) {
  const [saving, wait] = useState(false);
  const { data, draft, edit, saved, failed, review } = useSetting<
    ReturnType<typeof snapshot>,
    Layout
  >("layout", async (signal, observe) => {
    const value = await post("preferences", {}, signal, observe);
    if (value.locked) throw new AppError("config.preferencesLocked");
    return snapshot(value);
  });
  const current = snapshot(layout).version;
  const last = useRef(current);
  useLayoutEffect(() => {
    if (!data) return;
    if (last.current !== current) {
      last.current = current;
      edit(current === data.version && !saving ? undefined : layout);
    } else if (!draft && current !== data.version) {
      last.current = data.version;
      restore(data);
    }
  }, [current, data, draft, saving]);
  const save = useEffectEvent(async () => {
    if (!draft || !data || saving || review.blocked || review.issue) return;
    const patch: Partial<Layout> = {};
    const expected: Partial<Layout> = {};
    if (draft.theme !== data.theme) {
      patch.theme = draft.theme;
      expected.theme = data.theme;
    }
    if (draft.left !== data.left) {
      patch.left = draft.left;
      expected.left = data.left;
    }
    if (draft.right !== data.right) {
      patch.right = draft.right;
      expected.right = data.right;
    }
    if (!Object.keys(patch).length) return edit();
    wait(true);
    try {
      const result = await post("preferences", { ...patch, expected });
      saved(snapshot(result));
    } catch (error) {
      failed(error, (value) =>
        (Object.keys(patch) as (keyof Layout)[]).every(
          (k) => value[k] === patch[k],
        ),
      );
    } finally {
      wait(false);
    }
  });
  useEffect(() => {
    if (!draft || saving || review.blocked || review.issue) return;
    const timer = setTimeout(() => void save(), 400);
    return () => clearTimeout(timer);
  }, [draft, saving, review.blocked, review.issue]);
  return review;
}
