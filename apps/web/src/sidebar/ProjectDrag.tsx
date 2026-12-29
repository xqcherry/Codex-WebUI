import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  KeyboardCode,
  KeyboardSensor,
  pointerWithin,
  useSensors,
  useSensor,
  type CollisionDetection,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
} from "@dnd-kit/sortable";
import { Folder } from "lucide-react";
import { useLocale } from "../i18n";
import { projectMove, type ProjectMove } from "../project-order";

// Measure complete sections. The keyboard sensor aligns their top edges;
// pointer drops instead follow the actual cursor, not the preview's centre.
const collision: CollisionDetection = (args) => {
  if (args.pointerCoordinates) return pointerWithin(args);
  const { collisionRect, droppableRects } = args;
  let distance = Infinity,
    target;
  for (const [id, rect] of droppableRects) {
    const delta = Math.abs(rect.top - collisionRect.top);
    if (delta < distance) {
      distance = delta;
      target = id;
    }
  }
  return target === undefined ? [] : [{ id: target }];
};

export function ProjectDrag({
  items,
  pinned,
  names,
  move,
  children,
}: {
  items: string[];
  pinned: ReadonlySet<string>;
  names: ReadonlyMap<string, string>;
  move: (command: ProjectMove) => void;
  children: (preview?: ProjectMove) => ReactNode;
}) {
  const { t } = useLocale();
  // A sensor can deliver mouseup after the authorized/pinned set changed
  // and React removed the old drag context. Ignore that stale drop.
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 250, tolerance: 6 },
    }),
    useSensor(KeyboardSensor, {
      keyboardCodes: {
        start: [KeyboardCode.Space],
        cancel: [KeyboardCode.Esc],
        end: [KeyboardCode.Space, KeyboardCode.Enter, KeyboardCode.Tab],
      },
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );
  const [active, start] = useState("");
  const [target, over] = useState("");
  const preview = projectMove(items, pinned, active, target);
  function clear() {
    start("");
    over("");
  }
  const name = (id: string | number) => names.get(String(id)) ?? String(id);
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collision}
      accessibility={{
        screenReaderInstructions: {
          draggable: t("按空格开始排序，上下键移动，再按空格放下，Esc 取消"),
        },
        announcements: {
          onDragStart: ({ active }) =>
            t("开始移动项目") + " " + name(active.id),
          onDragOver: ({ active, over }) => {
            const command =
              over &&
              projectMove(items, pinned, String(active.id), String(over.id));
            return command
              ? t(
                  command.position === "before"
                    ? "移到此项之前"
                    : "移到此项之后",
                ) +
                  " " +
                  name(command.anchorCwd)
              : t("保持原位");
          },
          onDragEnd: () => t("结束项目排序"),
          onDragCancel: () => t("已取消排序"),
        },
      }}
      onDragStart={(e) => start(String(e.active.id))}
      onDragOver={(e) => over(String(e.over?.id ?? ""))}
      onDragCancel={clear}
      onDragEnd={(e) => {
        if (!mounted.current) return;
        clear();
        const command =
          e.over &&
          projectMove(items, pinned, String(e.active.id), String(e.over.id));
        if (command) move(command);
      }}
    >
      <SortableContext items={items} strategy={() => null}>
        {children(preview)}
      </SortableContext>
      <DragOverlay dropAnimation={null} style={{ height: "auto" }}>
        {active && (
          <div className="project-ghost">
            <Folder />
            {name(active)}
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}
