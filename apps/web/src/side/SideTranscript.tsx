import {IssueView} from "../issue-view";
import { memo } from "react";
import { MessageSquare } from "lucide-react";
import { Transcript } from "../conversation-pane";
import { Item } from "../messages";
import { useLocale } from "../i18n";
import { type Snapshot, type Source } from "./session";
import type { SideController } from "./controller";

// Draft edits do not change the history snapshot or submission row.
export const SideTranscript = memo(function SideTranscript({
  source,
  state,
  loaded,
  paging,
  loadPrevious,
  row,
}: {
  source: Source;
  state: Snapshot;
  loaded: boolean;
  paging: boolean;
  loadPrevious: () => Promise<void>;
  row: SideController["pending"];
}) {
  const { t: tr } = useLocale();
  const { savedId, parentId } = source;
  const { turns, cursor: nextOlder } = state;
  const echo =
    row && !turns.some((t) => t.key === row.clientId) ? row : undefined;
  return (
    <Transcript
      thread={savedId ?? parentId}
      label={tr("旁问")}
      className="side-history"
    >
      {loaded && !echo && !state.turns.length && (
        <div className="chat-empty">
          <MessageSquare size={24} />
          <b>{tr(savedId ? "已保存旁问" : "临时旁问")}</b>
          <span>{tr("旁问引用主对话上下文，不打断主任务")}</span>
        </div>
      )}
      {nextOlder && (
        <button disabled={paging} onClick={() => void loadPrevious()}>
          {tr("加载更早旁问消息")}
        </button>
      )}
      {turns.map((turn) => (
        <section className="side-turn" key={turn.key}>
          <Item
            item={{
              type: "userMessage",
              content: [
                { type: "text", text: turn.text },
                ...turn.attachments.map((name) => ({ name })),
              ],
            }}
          />
          {turn.answer && (
            <Item item={{ type: "agentMessage", text: turn.answer }} />
          )}
          {turn.issue ? <IssueView issue={turn.issue} /> : turn.status !== "completed" && (
            <small role="status">
              {tr(
                turn.status === "failed"
                  ? "旁问未完成"
                  : turn.status === "interrupted"
                    ? "旁问已停止"
                    : turn.status === "starting"
                      ? "正在启动旁问…"
                      : "正在回答旁问…",
              )}
            </small>
          )}
        </section>
      ))}
      {echo && (
        <section className="side-turn" key={echo.clientId}>
          <Item
            item={{
              type: "userMessage",
              content: [
                { type: "text", text: echo.payload.text },
                ...(echo.payload.files ?? []).map((f) => ({ name: f.name })),
              ],
            }}
          />
          <small role="status">
            {tr(
              echo.phase === "queued"
                ? "等待上一轮旁问结束"
                : echo.phase === "uncertain" || echo.phase === "accepted"
                  ? "提交结果待核对"
                  : "发送中…",
            )}
          </small>
        </section>
      )}
    </Transcript>
  );
});
