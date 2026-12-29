import { IssueView, useIssue } from "./issue-view";
import { ImportWizard, type Operation, type Source } from "./import-wizard";
import { useState } from "react";
import { post } from "./api";
import { useLocale } from "./i18n";

type Row = { marketplace: string; plugin: string };
type Plan = Row & { destination: string; expected: string };

export function PluginImport({
  back,
  installed,
}: {
  back: () => void;
  installed: () => void;
}) {
  const { t: tr } = useLocale();
  const [migrationSource, source] = useState<Source>("claude-code");
  const [rows, list] = useState<Row[]>();
  const [plan, preview] = useState<Plan>();
  const [pending, wait] = useState<Operation>();
  const busy = !!pending;
  const [done, receipt] = useState("");
  const [error, fail] = useIssue();

  async function request(op: Operation, row?: Row) {
    if (busy) return;
    wait(op);
    fail("");
    receipt("");
    try {
      if (op === "scan") {
        list(undefined);
        list((await post("plugin-import", { op, migrationSource })).rows);
      } else if (op === "preview" && row) {
        preview({
          ...row,
          ...(await post("plugin-import", { op, migrationSource, ...row })),
        });
      } else if (op === "apply" && plan) {
        preview(undefined);
        list(undefined);
        const { marketplace, plugin, expected } = plan;
        receipt(
          (
            await post("plugin-import", {
              op,
              migrationSource,
              marketplace,
              plugin,
              expected,
            })
          ).id,
        );
      }
    } catch (e) {
      fail(e);
    } finally {
      wait(undefined);
    }
  }

  return (
    <section className="defaultsPanel project-import">
      <ImportWizard
        source={migrationSource}
        change={(value) => {
          source(value);
          list(undefined);
          receipt("");
          fail("");
        }}
        target="$CODEX_HOME"
        count={rows?.length}
        preview={!!plan}
        done={!!done}
        pending={pending}
        action="扫描用户插件"
        scan={() => void request("scan")}
      />
      <div className="import-intro">
        <p>
          {tr(
            "从用户目录发现插件。此操作安装到当前 Codex 用户，不读取项目插件配置",
          )}
        </p>
      </div>
      <IssueView issue={error} />
      {!plan &&
        rows?.map((row) => (
          <article
            className="service-row"
            key={row.plugin + "@" + row.marketplace}
          >
            <span>
              <strong>{row.plugin}</strong> · <code>{row.marketplace}</code>
            </span>
            <button
              disabled={busy}
              onClick={() => void request("preview", row)}
            >
              {tr("预览安装")}
            </button>
          </article>
        ))}
      {!plan && rows?.length === 0 && (
        <p role="status">{tr("没有可迁移的用户插件")}</p>
      )}
      {plan && (
        <section aria-label={tr("插件安装预览")}>
          <p>
            <strong>{plan.plugin}</strong> · <code>{plan.marketplace}</code>
          </p>
          <p>
            {tr("安装到")} <code>{plan.destination}</code>
          </p>
          <p>
            {tr(
              "CLI 将从此市场安装并启用所选插件，可能需要联网，也会影响其他项目",
            )}
          </p>
          <div className="session-status-actions import-actions">
            <button disabled={busy} onClick={() => preview(undefined)}>
              {tr("取消预览")}
            </button>
            <button
              disabled={busy}
              className="solid"
              onClick={() => void request("apply")}
            >
              {tr("确认安装并启用")}
            </button>
          </div>
        </section>
      )}
      {done && (
        <p role="status">
          <code>{done}</code> · {tr("CLI 已确认安装并启用")}
        </p>
      )}
      <div className="session-status-actions import-actions">
        <button disabled={busy} onClick={back}>
          {tr("返回设置")}
        </button>
        {(done || error) && (
          <button disabled={busy} onClick={installed}>
            {tr("查看已安装扩展")}
          </button>
        )}
      </div>
    </section>
  );
}
