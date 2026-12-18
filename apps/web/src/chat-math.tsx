import { memo, useLayoutEffect, useRef } from "react";
import katex from "katex";
import "katex/dist/katex.min.css";

export default memo(function Formula({
  value,
  display,
}: {
  value: string;
  display: boolean;
}) {
  const box = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (!box.current) return;
    try {
      if (value.length > 6000) throw Error();
      katex.render(value, box.current, {
        displayMode: display,
        trust: false,
        throwOnError: true,
        strict: "ignore",
        maxSize: 12,
        maxExpand: 300,
      });
    } catch {
      box.current.textContent = value;
    }
  }, [value, display]);
  return (
    <span className={display ? "chat-equation" : "chat-inline"} ref={box} />
  );
});
