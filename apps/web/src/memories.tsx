import { ConfigReview, useSetting } from "./config-recovery";
import { useState } from "react";
import { post } from "./api";
import { useLocale } from "./i18n";

type State = {
  enabled: boolean;
  use: boolean;
  generate: boolean;
  locked: boolean[];
  sources: ("default" | "managed" | "user")[];
  version: string;
  archived: boolean;
  reset?: true;
  threadUpdated?: boolean;
};

export function Memories({
  threadId,
  back,
}: {
  threadId?: string;
  back?: () => void;
}) {
  const { t } = useLocale();
  const setting = useSetting<State, Pick<State, "use" | "generate">>(
    "memories:" + (threadId ?? ""),
    (signal, report) =>
      post("memories", { op: "read", threadId }, signal, report),
  );
  const { data: state, draft, review } = setting;
  const { use, generate } = draft ?? state ?? { use: false, generate: false };
  const [saving, setBusy] = useState(false);
  const busy = saving || review.blocked;
  const [confirmation, confirm] = useState<"enable" | "reset">();
  const [message, note] = useState("");
  const source = (i: number) =>
    t(
      state?.sources?.[i] === "managed"
        ? "策略管理"
        : state?.sources?.[i] === "user"
          ? "用户配置"
          : "CLI 默认",
    );
  async function apply(op: "enable" | "save" | "reset") {
    if (!state || busy) return;
    setBusy(true);
    setting.report();
    note("");
    try {
      const value: State = await post("memories", {
        op,
        threadId,
        version: state.version,
        ...(op === "save" ? { use, generate } : {}),
      });
      setting.saved(value);
      confirm(undefined);
      note(
        value.reset
          ? "本机记忆已清空"
          : value.threadUpdated === false
            ? "默认设置已保存，但 CLI 未确认更新当前会话"
            : "记忆设置已保存",
      );
    } catch (e) {
      setting.failed(
        e,
        op === "save"
          ? (actual) => actual.use === use && actual.generate === generate
          : undefined,
      );
      confirm(undefined);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="defaultsPanel memory-settings">
      {state && (
        <header>
          <b>
            {t("本机记忆")} · {t(state.enabled ? "已启用" : "已停用")}
          </b>
          <small>
            {t("配置来源")} · {source(0)}
          </small>
        </header>
      )}
      {back && (
        <button disabled={saving} onClick={back}>
          {t("返回设置")}
        </button>
      )}
      <p>{t("这些设置影响使用此本机 Codex 配置的会话，不会删除聊天历史")}</p>
      {state && !state.enabled && (
        <>
          <p>{t("CLI 尚未启用本机记忆。启用后对新会话生效")}</p>
          <button
            disabled={busy || !!confirmation || state.locked[0]}
            onClick={() => confirm("enable")}
          >
            {t("启用本机记忆")}
          </button>
        </>
      )}
      {state?.enabled && (
        <>
          <article>
            <label>
              <input
                type="checkbox"
                checked={use}
                disabled={busy || !!confirmation || state.locked[1]}
                onChange={(e) =>
                  setting.edit({ use: e.target.checked, generate })
                }
              />{" "}
              {t("使用记忆")}
            </label>
            <p>{t("从下一次新建会话起使用已有记忆")}</p>
            <small>{source(1)}</small>
          </article>
          <article>
            <label>
              <input
                type="checkbox"
                checked={generate}
                disabled={busy || !!confirmation || state.locked[2]}
                onChange={(e) =>
                  setting.edit({ use, generate: e.target.checked })
                }
              />{" "}
              {t("生成记忆")}
            </label>
            <p>
              {t(
                threadId && !state.archived
                  ? "影响当前和后续会话"
                  : "影响后续会话，不更改已有会话",
              )}
            </p>
            <small>{source(2)}</small>
          </article>
          <div className="session-status-actions">
            <button
              className="solid"
              disabled={
                busy ||
                !!confirmation ||
                (use === state.use && generate === state.generate)
              }
              onClick={() => void apply("save")}
            >
              {t("保存记忆设置")}
            </button>
            <button
              className="deleteThreadButton"
              disabled={busy || !!confirmation}
              onClick={() => confirm("reset")}
            >
              {t("清空本机记忆")}
            </button>
          </div>
        </>
      )}
      {state?.locked.some(Boolean) && (
        <p>{t("部分记忆设置受项目或管理员配置覆盖")}</p>
      )}
      {confirmation && (
        <section className="memory-confirm">
          <p>
            {t(
              confirmation === "reset"
                ? "将清空此 Codex 配置下所有项目的本机记忆文件和摘要（包括已导入的记忆），保留聊天历史。此操作不可撤销"
                : "将为此本机 Codex 配置启用记忆，新会话会使用 CLI 的记忆设置",
            )}
          </p>
          <div className="session-status-actions">
            <button disabled={busy} onClick={() => confirm(undefined)}>
              {t("取消")}
            </button>
            <button
              disabled={busy}
              className={
                confirmation === "reset" ? "deleteThreadButton" : "solid"
              }
              onClick={() => void apply(confirmation)}
            >
              {t(
                confirmation === "reset"
                  ? "确认清空本机记忆"
                  : "确认启用本机记忆",
              )}
            </button>
          </div>
        </section>
      )}
      <ConfigReview state={review}>
        {state && (
          <small>
            {t("当前值")}：
            {[state.use, state.generate]
              .map((v) => t(v ? "已启用" : "已停用"))
              .join(" · ")}
          </small>
        )}
      </ConfigReview>
      {!state && !review.issue && <p role="status">{t("正在读取记忆设置…")}</p>}
      {message && <p role="status">{t(message)}</p>}
    </section>
  );
}
