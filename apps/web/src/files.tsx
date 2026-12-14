import { Code } from "./code";
import { useState, useEffect } from "react";
import { Folder, File, ArrowLeft } from "lucide-react";
import { post } from "./api";
export function Files({ cwd }: { cwd: string }) {
  const [path, set] = useState(""),
    [dir, D] = useState(true),
    [result, R] = useState<any>({});
  function go(p: string, folder: boolean) {
    R({});
    set(p);
    D(folder);
  }
  useEffect(() => {
    let active = true;
    post("files", { cwd, path, mode: dir ? "list" : "preview" })
      .then((data) => {
        if (active) R(data);
      })
      .catch((e) => {
        if (active) R({ error: e.message });
      });
    return () => {
      active = false;
    };
  }, [cwd, path, dir]);
  return (
    <div style={{ overflowWrap: "anywhere" }}>
      {path && (
        <button
          onClick={() => go(path.split("/").slice(0, -1).join("/"), true)}
        >
          <ArrowLeft />
          {path}
        </button>
      )}
      {result.error ||
        result.entries?.map((e: any) => (
          <button
            key={e.name}
            onClick={() => go([path, e.name].filter(Boolean).join("/"), e.dir)}
          >
            {e.dir ? <Folder /> : <File />}
            {e.name}
          </button>
        ))}
      {result.entries?.length === 0 && <small>空目录</small>}
      {result.binary && <small>二进制文件</small>}
      {result.truncated && <small>仅显示前 1 MiB</small>}
      {result.text !== undefined && (
        <Code text={result.text} language={path.split(".").pop() || ""} />
      )}
    </div>
  );
}
