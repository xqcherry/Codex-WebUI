import { useEffect, useState } from "react";
import { post } from "./api";
import { DirectoryPicker, displayPath } from "./dialogs";
import { useLocale } from "./i18n";

type Source = {
  name: string;
  source: string;
  id: string;
  managed: boolean;
  inUse: boolean;
};
type Request = { op: "add"; source: string } | { op: "remove"; id: string };
type Plan = {
  name: string;
  source: string;
  plugins: string[];
  expected: string;
  request: Request;
};

export function MarketplaceSources({
  back,
  home,
}: {
  back: () => void;
  home?: string;
}) {
  const { t } = useLocale();
  const [rows, show] = useState<Source[]>();
  const [path, setPath] = useState("");
  const [picking, pick] = useState(false);
  const [plan, preview] = useState<Plan>();
  const [error, fail] = useState("");
  const [notice, note] = useState<"add" | "remove">();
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
    note(undefined);
    try {
      const result = await post("marketplace-sources", {
        ...request,
        expected,
      });
      if (!expected) preview({ ...result, request });
      else {
        note(result.changed);
        preview(undefined);
        setPath("");
        pick(false);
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
        {t("返回插件市场")}
      </button>
      <p>{t("登记主目录内现有的本机市场。插件安装规则仍由 CLI 处理。")}</p>
      {error && (
        <p role="alert" className="error">
          {t(error)}
        </p>
      )}
      {notice && (
        <p role="status">
          {t(
            notice === "add"
              ? "CLI 已确认登记市场来源"
              : "CLI 已确认移除市场来源",
          )}
        </p>
      )}
      {plan ? (
        <article className="defaultsPanel" aria-label={t("市场来源预览")}>
          <h3>{plan.name}</h3>
          <code>{displayPath(plan.source, home)}</code>
          {plan.request.op === "add" ? (
            <>
              <p>{t("确认后，CLI 会把此目录登记为用户级市场。")}</p>
              {plan.plugins.length > 0 && <p>{plan.plugins.join("、")}</p>}
            </>
          ) : (
            <p>{t("只从用户配置移除此市场来源，不会删除原文件夹。")}</p>
          )}
          <button
            disabled={busy}
            className="solid"
            onClick={() => void submit(plan.request, plan.expected)}
          >
            {t(plan.request.op === "add" ? "确认登记来源" : "确认移除来源")}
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
              onClick={() => pick((value) => !value)}
            >
              {t("选择市场目录")}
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
          {path && (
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
                  </p>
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
            <p>{t("没有显式登记的本机市场来源")}</p>
          ) : (
            !error && <p role="status">{t("正在读取市场来源…")}</p>
          )}
        </>
      )}
    </section>
  );
}
