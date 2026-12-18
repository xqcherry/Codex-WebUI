import { createPortal } from "react-dom";
import { createContext, useContext, useRef, useEffect, useState } from "react";
import { X } from "lucide-react";
import { useLocale } from "./i18n";
import { classifyLink, resolveResource } from "./resource-link";
import { post } from "./api";

export const ChatProject = createContext("");

export function ChatImage({ src, alt }: { src: string; alt: string }) {
  const { t: tr } = useLocale();
  const dialog = useRef<HTMLDialogElement>(null);
  const [failed, setFailed] = useState(false);
  if (failed)
    return (
      <span>
        {alt} · {tr("图片不可用")}
      </span>
    );
  return (
    <>
      <button
        type="button"
        className="chat-image"
        aria-label={tr("查看图片") + " · " + alt}
        onClick={() => dialog.current?.showModal()}
      >
        <img src={src} alt={alt} onError={() => setFailed(true)} />
      </button>
      {createPortal(
        <dialog className="chat-lightbox" ref={dialog} aria-label={alt}>
          <button
            aria-label={tr("关闭")}
            onClick={() => dialog.current?.close()}
          >
            <X />
          </button>
          <img src={src} alt={alt} loading="lazy" />
        </dialog>,
        document.body,
      )}
    </>
  );
}

// Never fetch an arbitrary Markdown URL. The only preview route rechecks
// project identity, file size, links and raster signatures on the server.
export function ProjectImage({ src, alt }: { src?: string; alt?: string }) {
  const { t: tr } = useLocale();
  const cwd = useContext(ChatProject);
  const link = classifyLink(src ?? "", location.origin);
  const path =
    link.kind === "file" && cwd
      ? resolveResource(link, cwd, [cwd])?.path
      : undefined;
  const supported = path && /\.(png|jpe?g|gif|webp)$/i.test(path);
  const [loaded, setLoaded] = useState<{
    path: string;
    cwd: string;
    image?: string;
  }>();
  useEffect(() => {
    if (!supported) return;
    const controller = new AbortController();
    const { signal } = controller;
    post("files", { cwd, path, mode: "preview" }, signal).then(
      (r) => {
        if (!signal.aborted) setLoaded({ path, cwd, image: r.image });
      },
      () => {
        if (!signal.aborted) setLoaded({ path, cwd });
      },
    );
    return () => controller.abort();
  }, [path, cwd]);
  if (!supported) return <span>{alt}</span>;
  if (!loaded || loaded.path !== path || loaded.cwd !== cwd)
    return <span>{alt || path}</span>;
  if (!loaded.image)
    return (
      <span>
        {alt || path} · {tr("图片不可用")}
      </span>
    );
  return <ChatImage src={loaded.image} alt={alt || path} />;
}
