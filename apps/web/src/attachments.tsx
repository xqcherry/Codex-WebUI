import { useState, useRef, useEffect } from "react";
import { Paperclip, X, Sparkles } from "lucide-react";
import { post } from "./api";
type Skill = { id: string; name: string; description: string; scope: string };
export type Extras = { files?: File[]; skill?: Skill };
export async function encodeFiles(files: File[] = []) {
  for (const file of files) {
    if (/^image\/(png|jpeg|webp)$/.test(file.type)) {
      const image = await createImageBitmap(file).catch(() => {
        throw Error(file.name + " 无法解码，请更换图片");
      });
      image.close();
    }
  }
  return Promise.all(
    files.map(
      (file) =>
        new Promise<{ name: string; type: string; data: string }>(
          (resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () =>
              resolve({
                name: file.name,
                type: file.type,
                data: String(reader.result).split(",")[1],
              });
            reader.onerror = () => reject(Error("读取附件失败"));
            reader.readAsDataURL(file);
          },
        ),
    ),
  );
}
export function attach(
  extras: Extras,
  added: File[],
  update: (v: Extras) => void,
  fail: (s: string) => void,
) {
  const files = [...(extras.files ?? []), ...added];
  if (
    files.length > 8 ||
    files.some((f) => !f.size || f.size > 10485760) ||
    files.reduce((sum, f) => sum + f.size, 0) > 26214400
  )
    return fail("最多 8 个非空附件，每个不超过 10 MiB，合计不超过 25 MiB");
  update({ ...extras, files });
  fail("");
}
function Thumbnail({ file }: { file: File }) {
  const [url, show] = useState("");
  useEffect(() => {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return;
    const reader = new FileReader();
    reader.onload = () => show(String(reader.result));
    reader.readAsDataURL(file);
    return () => {
      reader.abort();
      show("");
    };
  }, [file]);
  return url ? (
    <img
      alt=""
      width="30"
      height="30"
      style={{ objectFit: "cover", borderRadius: 4 }}
      src={url}
    />
  ) : null;
}
export function Picker({
  extras,
  update,
  busy,
  open,
  fail,
}: {
  extras: Extras;
  update: (v: Extras) => void;
  busy: boolean;
  open: () => void;
  fail: (s: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        disabled={busy}
        title="添加图片或 UTF-8 文本"
        onClick={() => input.current?.click()}
      >
        <Paperclip />
      </button>
      <input
        type="file"
        hidden
        multiple
        ref={input}
        onChange={(e) => {
          attach(extras, Array.from(e.target.files ?? []), update, fail);
          e.target.value = "";
        }}
      />
      <button disabled={busy} title="Skills 与 MCP" onClick={open}>
        <Sparkles />
      </button>
    </>
  );
}
export function Chips({
  extras,
  update,
  busy,
}: {
  extras: Extras;
  update: (v: Extras) => void;
  busy: boolean;
}) {
  return (
    <div className="chips">
      {extras.skill && (
        <button
          disabled={busy}
          onClick={() => update({ ...extras, skill: undefined })}
        >
          {extras.skill.name}
          <X />
        </button>
      )}
      {extras.files?.map((file, i) => (
        <button
          key={i}
          title="移除附件"
          disabled={busy}
          onClick={() =>
            update({
              ...extras,
              files: extras.files?.filter((_, n) => n !== i),
            })
          }
        >
          <Thumbnail file={file} />
          <span>{file.name}</span>
          <small>
            {file.type || "自动识别"} · {Math.ceil(file.size / 1024)} KB
          </small>
          <X />
        </button>
      ))}
      {!!extras.files?.length && (
        <small>图片及文本内容将随消息发送给模型</small>
      )}
    </div>
  );
}
const labels: Record<string, string> = {
  configured: "已配置",
  disabled: "已禁用",
  starting: "启动中",
  ready: "已就绪",
  failed: "失败",
  cancelled: "已取消",
};
export function Integrations({
  cwd,
  id,
  select,
}: {
  cwd: string;
  id: string;
  select: (s: Skill) => void;
}) {
  const [data, set] = useState<{
      skills: Skill[];
      servers: { name: string; status: string }[];
    }>(),
    [err, error] = useState(""),
    [query, search] = useState("");
  useEffect(() => {
    post("integrations", { cwd, threadId: id || undefined })
      .then(set)
      .catch((e) => error(e.message));
  }, [cwd, id]);
  if (!data) return <p>{err || "正在读取本机配置…"}</p>;
  return (
    <>
      <h4>MCP 服务</h4>
      {data.servers.map((s) => (
        <div key={s.name}>
          {s.name} · {labels[s.status] || s.status}
        </div>
      ))}
      {!data.servers.length && <small>暂无已知服务</small>}
      <h4>本地 Skills · {data.skills.length}</h4>
      <input
        placeholder="搜索技能"
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      {data.skills
        .filter((s) =>
          (s.name + " " + s.description)
            .toLowerCase()
            .includes(query.toLowerCase()),
        )
        .map((s) => (
          <button key={s.id} className="skill" onClick={() => select(s)}>
            <b>
              {s.name} · {s.scope}
            </b>
            {s.description}
          </button>
        ))}
    </>
  );
}
