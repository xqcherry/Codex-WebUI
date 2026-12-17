import {
  useLayoutEffect,
  useRef,
  type ComponentProps,
  type ReactNode,
} from "react";

export function ChatInput(props: ComponentProps<"textarea">) {
  const input = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const field = input.current!;
    field.style.height = "auto";
    field.style.height = field.scrollHeight + "px";
  }, [props.value]);
  return (
    <textarea
      {...props}
      ref={input}
      rows={1}
      onKeyDown={(e) => {
        if (
          e.key === "Enter" &&
          !e.nativeEvent.isComposing &&
          !e.shiftKey &&
          !e.ctrlKey &&
          !e.metaKey &&
          !e.altKey
        ) {
          e.preventDefault();
          const form = e.currentTarget.form;
          if (form?.querySelector('button[type="submit"]:enabled'))
            form.requestSubmit();
        }
      }}
    />
  );
}

export type ScrollMemory = Map<string, number>;
export function Transcript({
  children,
  label,
  thread,
  memory,
  className,
}: {
  children: ReactNode;
  label: string;
  thread: string;
  memory?: ScrollMemory;
  className: string;
}) {
  const pane = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = pane.current!;
    const saved = memory?.get(thread);
    let follow = saved === undefined;
    el.scrollTop = saved ?? el.scrollHeight;
    const record = () => {
      follow = el.scrollHeight - el.clientHeight - el.scrollTop < 32;
      if (follow) memory?.delete(thread);
      else memory?.set(thread, el.scrollTop);
    };
    const observer = new ResizeObserver(() => {
      if (follow && el.clientHeight) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    observer.observe(el.firstElementChild!);
    el.addEventListener("scroll", record);
    return () => {
      observer.disconnect();
      el.removeEventListener("scroll", record);
    };
  }, [thread, memory]);
  return (
    <section
      ref={pane}
      className={"chat-transcript " + className}
      aria-label={label}
    >
      <div>{children}</div>
    </section>
  );
}
