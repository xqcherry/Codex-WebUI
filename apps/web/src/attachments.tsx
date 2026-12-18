import { released } from "./release-scope";
import { useLocale } from "./i18n";
import { useState, useRef, useEffect } from "react";
import { Paperclip, X, Sparkles } from "lucide-react";
import { post } from "./api";
import { skillOrigin, skillSearchText } from "./skill-origin";

type Skill = {
  id: string;
  name: string;
  description: string;
  scope: string;
  pluginId?: string | null;
};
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
            reader.onabort = () => reject(Error("附件读取已取消"));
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
export function Thumbnail({ file }: { file: File }) {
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
  const { t: tr } = useLocale();
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        disabled={busy}
        title={tr("添加图片或 UTF-8 文本")}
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
      {released("skills") && (
        <button disabled={busy} title={tr("Skills 与 MCP")} onClick={open}>
          <Sparkles />
        </button>
      )}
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
  const { t: tr } = useLocale();
  return (
    <div className="chips">
      {extras.skill && (
        <button
          disabled={busy}
          title={skillOrigin(extras.skill, tr)}
          onClick={() => update({ ...extras, skill: undefined })}
        >
          {extras.skill.name}
          <X />
        </button>
      )}
      {extras.files?.map((file, i) => (
        <button type="button"
          key={i}
          title={tr("移除附件")}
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
            {file.type || tr("自动识别")} · {Math.ceil(file.size / 1024)} KB
          </small>
          <X />
        </button>
      ))}
      {!!extras.files?.length && (
        <small>{tr("图片及文本内容将随消息发送给模型")}</small>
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
  initialQuery = "",
  cwd,
  id,
  select,
}: {
  cwd: string;
  id: string;
  initialQuery?: string;
  select: (s: Skill) => void;
}) {
  const { t: tr } = useLocale();
  const [data, set] = useState<{
      skills: Skill[];
      servers: { name: string; status: string }[];
    }>(),
    [err, error] = useState(""),
    [query, search] = useState(initialQuery),
    [attempt, retry] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    set(undefined);
    error("");
    post("integrations", { cwd, threadId: id || undefined }, ctrl.signal)
      .then((res) => {
        if (!ctrl.signal.aborted) set(res);
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) error(e.message);
      });
    return () => ctrl.abort();
  }, [cwd, id, attempt]);
  if (!data)
    return err ? (
      <div role="alert">
        {tr(err)}
        <button onClick={() => retry((n) => n + 1)}>{tr("重新读取")}</button>
      </div>
    ) : (
      <p role="status">{tr("正在读取本机配置…")}</p>
    );
  const term = query.trim().toLowerCase();
  const matches = data.skills.filter((s) =>
    skillSearchText(s, tr).includes(term),
  );
  const servers = data.servers.filter((s) =>
    s.name.toLowerCase().includes(term),
  );
  return (
    <section className="integrations">
      <input
        type="search"
        aria-label={tr("搜索技能与服务")}
        placeholder={tr("搜索技能、说明或 MCP 服务")}
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      <h4>
        {tr("MCP 服务 ·")} {servers.length}
      </h4>
      {servers.map((s) => (
        <div className="service-row" key={s.name}>
          <span>{s.name}</span>
          <small data-state={s.status}>
            {Object.hasOwn(labels, s.status)
              ? tr(labels[s.status])
              : tr("状态未知")}
          </small>
        </div>
      ))}
      {!servers.length && (
        <small>{term ? tr("没有匹配的服务") : tr("暂无已知服务")}</small>
      )}
      <h4>
        {tr("本地 Skills ·")} {matches.length}
      </h4>
      {!matches.length && (
        <small>{term ? tr("没有匹配的技能") : tr("暂无本地技能")}</small>
      )}
      {matches.map((s) => (
        <button key={s.id} className="skill" onClick={() => select(s)}>
          <b>
            {s.name} · {skillOrigin(s, tr)}
          </b>
          {s.description}
        </button>
      ))}
    </section>
  );
}
