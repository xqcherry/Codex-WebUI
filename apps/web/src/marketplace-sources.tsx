import { useEffect, useState } from "react";
import { post } from "./api";
import { DirectoryPicker, displayPath } from "./dialogs";
import { useLocale } from "./i18n";

type SourceInfo = {
  kind: "git" | "local";
  source: string;
  ref: string | null;
  sparse: string[];
};
type Source = SourceInfo & {
  name: string;
  id: string;
  managed: boolean;
  inUse: boolean;
};
type Request =
  | { op: "add"; source: string }
  | { op: "add-git"; source: string; ref?: string; sparse?: string[] }
  | { op: "remove" | "upgrade"; id: string };
type Plan = SourceInfo & {
  name: string | null;
  plugins: string[];
  expected: string;
  request: Request;
};

export function MarketplaceSources({
  back,
  home,
  fromSettings,
}: {
  back: () => void;
  home?: string;
  fromSettings?: boolean;
}) {
  const { t } = useLocale();
  const [rows, show] = useState<Source[]>();
  const [path, setPath] = useState("");
  const [picking, pick] = useState(false);
  const [gitForm, showGit] = useState(false);
  const [repository, setRepository] = useState("");
  const [ref, setRef] = useState("");
  const [sparse, setSparse] = useState("");
  const [plan, preview] = useState<Plan>();
  const [error, fail] = useState("");
  const [notice, note] = useState("");
  const [busy, wait] = useState(false);
  const [revision, refresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    post("marketplace-sources", { op: "read" }, controller.signal).then(
      (result: { rows: Source[] }) => {
        if (!controller.signal.aborted) show(result.rows);
      },
      (err: Error) => {
        if (!controller.signal.aborted) fail(err.message);
      },
    );
    return () => controller.abort();
  }, [revision]);

  async function submit(request: Request, expected?: string) {
    if (busy) return;
    wait(true);
    fail("");
    note("");
    try {
      const result = await post("marketplace-sources", {
        ...request,
        expected,
      });
      if (!expected) preview({ ...result, request });
      else if (result.failed) throw new Error(result.failed);
      else {
        note(
          request.op === "remove"
            ? "CLI 已确认移除市场来源"
            : request.op === "upgrade"
              ? result.unchanged
                ? "Git 市场已是最新版本"
                : "CLI 已确认更新 Git 市场"
              : "CLI 已确认登记市场来源",
        );
        preview(undefined);
        setPath("");
        pick(false);
        showGit(false);
        setRepository("");
        setRef("");
        setSparse("");
        refresh((r) => r + 1);
      }
    } catch (err) {
      fail((err as Error).message);
      preview(undefined);
      refresh((r) => r + 1);
    } finally {
      wait(false);
    }
  }

  return (
    <section className="defaultsPanel marketplace-sources">
      <button onClick={back} disabled={busy}>
        {fromSettings ? t("返回设置") : t("返回插件市场")}
      </button>
      <p>
        {t("可登记主目录内的本机市场或 Git 市场。插件安装规则由 CLI 处理")}
      </p>
      {error && (
        <p role="alert" className="error">
          {t(error)}
        </p>
      )}
      {notice && <p role="status">{t(notice)}</p>}
      {plan ? (
        <article className="defaultsPanel" aria-label={t("市场来源预览")}>
          <h3>{plan.name ?? t("Git 市场来源")}</h3>
          <code>{displayPath(plan.source, home)}</code>
          {plan.kind === "git" && (
            <>
              <p>
                {t("Git 引用")}：<code>{plan.ref ?? t("默认分支")}</code>
              </p>
              {plan.sparse.length > 0 && (
                <p>
                  {t("稀疏检出目录")}：<code>{plan.sparse.join(", ")}</code>
                </p>
              )}
            </>
          )}
          {plan.request.op === "add" ? (
            <>
              <p>{t("确认后，CLI 会把此目录登记为用户级市场")}</p>
              {plan.plugins.length > 0 && <p>{plan.plugins.join("、")}</p>}
            </>
          ) : (
            <p>
              {t(
                plan.request.op === "add-git"
                  ? "确认后 CLI 将联系仓库并读取市场名称；预览不会访问仓库"
                  : plan.request.op === "upgrade"
                    ? "确认后 CLI 将检查并更新此市场的本机副本"
                    : plan.kind === "git"
                      ? "删除此市场的本机副本和用户配置，不会更改 Git 仓库"
                      : "只从用户配置移除此市场来源，不会删除原文件夹",
              )}
            </p>
          )}
          <button
            disabled={busy}
            className="solid"
            onClick={() => void submit(plan.request, plan.expected)}
          >
            {t(
              plan.request.op === "remove"
                ? "确认移除来源"
                : plan.request.op === "upgrade"
                  ? "确认更新 Git 市场"
                  : "确认登记来源",
            )}
          </button>
          <button disabled={busy} onClick={() => preview(undefined)}>
            {t("取消")}
          </button>
        </article>
      ) : (
        <>
          <div className="settingIndex">
            <button
              disabled={busy}
              aria-expanded={picking}
              onClick={() => {
                showGit(false);
                pick((value) => !value);
              }}
            >
              {t("选择市场目录")}
            </button>
            <button
              type="button"
              disabled={busy}
              aria-expanded={gitForm}
              onClick={() => {
                pick(false);
                showGit((value) => !value);
              }}
            >
              {t("添加 Git 市场")}
            </button>
            <button
              disabled={busy}
              onClick={() => {
                fail("");
                refresh((r) => r + 1);
              }}
            >
              {t("刷新市场来源")}
            </button>
          </div>
          {picking && !busy && (
            <DirectoryPicker
              choose={(selected) => {
                setPath(selected);
                pick(false);
              }}
            />
          )}
          {gitForm && (
            <form
              className="defaultsPanel"
              onSubmit={(event) => {
                event.preventDefault();
                if (!repository.trim()) return;
                void submit({
                  op: "add-git",
                  source: repository.trim(),
                  ref: ref.trim() || undefined,
                  sparse: sparse
                    .split(/\r?\n/)
                    .map((part) => part.trim())
                    .filter(Boolean),
                });
              }}
            >
              <label>
                {t("Git 仓库地址")}
                <input
                  value={repository}
                  onChange={(event) => setRepository(event.target.value)}
                  disabled={busy}
                  required
                  maxLength={2048}
                  placeholder="https://example.org/org/repo.git"
                />
              </label>
              <label>
                {t("Git 引用")}
                <input
                  value={ref}
                  onChange={(event) => setRef(event.target.value)}
                  disabled={busy}
                  maxLength={250}
                  placeholder={t("默认分支")}
                />
              </label>
              <label>
                {t("稀疏检出目录")}
                <textarea
                  value={sparse}
                  onChange={(event) => setSparse(event.target.value)}
                  disabled={busy}
                  maxLength={32768}
                  placeholder={t("每行一个相对目录，可留空")}
                />
              </label>
              <button type="submit" disabled={busy || !repository.trim()}>
                {t("预览登记 Git 来源")}
              </button>
            </form>
          )}
          {path && !gitForm && (
            <>
              <p>
                {t("已选目录：")}
                {displayPath(path, home)}
              </p>
              <button
                disabled={busy}
                onClick={() => void submit({ op: "add", source: path })}
              >
                {t("预览登记来源")}
              </button>
            </>
          )}
          {rows?.length ? (
            <ul>
              {rows.map((row) => (
                <li key={row.id}>
                  <p>
                    <b>{row.name}</b> ·{" "}
                    <code>{displayPath(row.source, home)}</code>
                    {row.ref && (
                      <>
                        {" "}
                        · <code>{row.ref}</code>
                      </>
                    )}
                  </p>
                  {row.kind === "git" && (
                    <button
                      disabled={busy || row.managed}
                      aria-label={t("预览更新 Git 市场") + " " + row.name}
                      onClick={() => void submit({ op: "upgrade", id: row.id })}
                    >
                      {t("预览更新 Git 市场")}
                    </button>
                  )}
                  <button
                    disabled={busy || row.managed || row.inUse}
                    aria-label={t("预览移除来源") + " " + row.name}
                    onClick={() => void submit({ op: "remove", id: row.id })}
                  >
                    {t("预览移除来源")}
                  </button>
                  {row.managed ? (
                    <small>{t("该市场来源由其他配置层控制")}</small>
                  ) : (
                    row.inUse && (
                      <small>{t("请先卸载或清理引用此来源的用户插件")}</small>
                    )
                  )}
                </li>
              ))}
            </ul>
          ) : rows ? (
            <p>{t("没有显式登记的市场来源")}</p>
          ) : (
            !error && <p role="status">{t("正在读取市场来源…")}</p>
          )}
        </>
      )}
    </section>
  );
}
