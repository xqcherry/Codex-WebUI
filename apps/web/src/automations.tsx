import type { AppIssue } from "./issue";
import { IssueView, useIssue } from "./issue-view";
import { usePanels, usePanelData, useSlow } from "./panel-cache";
import { ToolEmpty } from "./tool-panel";
import { useLocale } from "./i18n";
import { ChoiceMenu } from "./select";
import { useState, useEffect } from "react";
import { post } from "./api";
import { displayPath, type Project } from "./dialogs";
type Job = {
  id: string;
  title: string;
  text: string;
  cwd: string;
  next: number;
  minutes: number;
  paused?: boolean;
};
const status = {
  starting: "正在创建会话",
  running: "运行中",
  unknown: "结果待核对，未自动重发",
  completed: "已完成",
  failed: "执行失败",
  interrupted: "已停止",
  unavailable: "未启动，请检查项目、登录和并发任务",
};
type RecordItem = {
  id: string;
  title: string;
  cwd: string;
  threadId?: string;
  read: boolean;
  status: keyof typeof status;
  issue?: AppIssue;
  started: number;
  ended?: number;
};
type View = {
  jobs: Job[];
  history: RecordItem[];
  locked: boolean;
  unread: number;
};
type Request =
  | { op: "create"; job: Job }
  | { op: "edit"; job: Job; expected: Job }
  | { op: "pause" | "resume" | "cancel" | "read"; id: string };
export function Automations({
  projects,
  cwd,
  home,
  rev,
  open,
  add,
}: {
  projects: Project[];
  cwd: string;
  home?: string;
  rev: number;
  open: (path: string, id: string) => void;
  add: () => void;
}) {
  const { t: tr, locale } = useLocale();
  const stamp = (n: number) =>
    new Date(n).toLocaleString(locale, { hour12: false });
  const interval = (n: number) =>
    n ? tr("每隔 ") + n + tr(" 分钟") : tr("仅一次");

  const cache = usePanels();
  const resource = cache.resource<View>("automations", { op: "list" }, rev);
  const [data, set] = usePanelData(resource.peek),
    [error, warn] = useIssue(),
    [busy, wait] = useState(false),
    [nonce, refresh] = useState(0);
  const [readError, readFail, recovered] = useIssue(resource.key);
  const [panel, tab] = useState<"计划" | "收件箱" | "新建">("计划");
  const [editing, setEditing] = useState<Job>();
  const [proposal, preview] = useState<Request>();
  const [path, choose] = useState(
    projects.find((p) => p.cwd === cwd && p.available)?.cwd ||
      projects.find((p) => p.available)?.cwd ||
      "",
  );
  const [name, title] = useState(""),
    [text, edit] = useState(""),
    [time, schedule] = useState(""),
    [minutes, repeat] = useState(0);
  const slow = useSlow(!data && !error && !readError);
  useEffect(() => {
    const c = new AbortController();
    resource
      .read(c.signal, readFail)
      .then((r) => {
        if (!c.signal.aborted && resource.peek() === r) {
          set(r);
          readFail();
        }
      })
      .catch((e) => {
        if (!c.signal.aborted) readFail(e);
      });
    return () => c.abort();
  }, [cache, rev, nonce, recovered]);
  function populate(job?: Job) {
    setEditing(job);
    warn("");
    title(job?.title ?? "");
    edit(job?.text ?? "");
    repeat(job?.minutes ?? 0);
    if (job) choose(job.cwd);
    const date = job?.next ? new Date(job.next) : null;
    schedule(
      date
        ? new Date(date.getTime() - date.getTimezoneOffset() * 60000)
            .toISOString()
            .slice(0, 16)
        : "",
    );
    tab(job ? "新建" : "计划");
  }
  function plan() {
    const next = time ? new Date(time).getTime() : 0;
    if (time && (!Number.isFinite(next) || next <= Date.now())) {
      warn("请选择未来时间，或留空以立即运行");
      return;
    }
    warn("");
    preview({
      ...(editing
        ? { op: "edit" as const, expected: editing }
        : { op: "create" as const }),
      job: {
        id: editing?.id ?? crypto.randomUUID(),
        cwd: path,
        title: name.trim(),
        text: text.trim(),
        next,
        minutes,
      },
    });
  }
  async function submit(req: Request) {
    if (busy) return;
    wait(true);
    warn("");
    try {
      const result = await post("automations", req);
      resource.replace(result);
      set(result);
      preview(undefined);
      if (req.op === "create" || req.op === "edit") {
        setEditing(undefined);
        tab(
          req.job.next || (req.op === "edit" && req.expected.paused)
            ? "计划"
            : "收件箱",
        );
        title("");
        edit("");
        schedule("");
        repeat(0);
      }
    } catch (e) {
      warn(e);
      cache.invalidate("automations");
      refresh((n) => n + 1);
    } finally {
      wait(false);
    }
  }
  const item =
    proposal && !("job" in proposal)
      ? data?.jobs.find((j) => j.id === proposal.id)
      : undefined;
  const active = proposal && "job" in proposal ? proposal.job : item;
  const available = projects.filter((p) => p.available);
  return (
    <section className="defaultsPanel automations">
      <IssueView issue={error ?? readError} />
      {data?.locked && (
        <p role="alert">{tr("调度存储异常，执行已暂停。请核对本机配置")}</p>
      )}
      {proposal ? (
        <>
          <strong>
            {proposal.op === "edit"
              ? tr("确认修改计划")
              : proposal.op === "create"
                ? tr("确认自动化")
                : proposal.op === "cancel"
                  ? tr("取消后续运行")
                  : tr("恢复调度")}{" "}
            · {active?.title}
          </strong>
          {active && (
            <>
              <code>{active.cwd}</code>
              <p>
                {active.next ? stamp(active.next) : tr("立即运行")} ·{" "}
                {interval(active.minutes)}
              </p>
              <pre>{active.text}</pre>
              {proposal.op === "edit" && proposal.expected.paused && (
                <small>{tr("已暂停，保存后仍保持暂停")}</small>
              )}
            </>
          )}
          <p>
            {proposal.op === "cancel"
              ? tr("不会删除历史或停止已开始的轮次")
              : tr(
                  "计划内容保存在本机，客户端服务在线时将通过 CLI 在只读沙箱发起新会话，可能产生模型费用。不会自动批准工具请求。离线错过多次只补一次",
                )}
          </p>
          <button
            className="solid"
            disabled={busy || !active}
            onClick={() => submit(proposal)}
          >
            {proposal.op === "edit"
              ? tr("确认修改")
              : proposal.op === "create"
                ? tr("确认创建")
                : proposal.op === "cancel"
                  ? tr("确认取消")
                  : tr("确认恢复")}
          </button>
          <button disabled={busy} onClick={() => preview(undefined)}>
            {tr("返回")}
          </button>
        </>
      ) : (
        <>
          <div className="settingIndex">
            {(["计划", "收件箱", "新建"] as const).map((name) => (
              <button
                key={name}
                aria-pressed={panel === name}
                disabled={busy}
                onClick={() => {
                  tab(name);
                  warn("");
                }}
              >
                {tr(name === "新建" && editing ? "编辑计划" : name)}
                {name === "收件箱" && !!data?.unread && (
                  <small>{data.unread}</small>
                )}
              </button>
            ))}
          </div>
          {panel === "新建" ? (
            available.length ? (
              <>
                {editing && (
                  <button onClick={() => populate()}>{tr("取消编辑")}</button>
                )}
                <div className="choice-field">
                  {tr("项目")}{" "}
                  <ChoiceMenu
                    label={tr("自动化项目")}
                    value={path}
                    change={choose}
                    disabled={busy}
                    choices={available.map((p) => [
                      p.cwd,
                      displayPath(p.cwd, home),
                    ])}
                  />
                </div>
                <input
                  aria-label={tr("计划名称")}
                  placeholder={tr("计划名称")}
                  maxLength={80}
                  value={name}
                  onChange={(e) => title(e.target.value)}
                />
                <textarea
                  aria-label={tr("自动化指令")}
                  placeholder={tr("例如：检查当前改动并列出尚未覆盖的测试")}
                  maxLength={8000}
                  rows={5}
                  value={text}
                  onChange={(e) => edit(e.target.value)}
                />
                <label>
                  {tr("首次运行（本地时间，留空立即）")}{" "}
                  <input
                    aria-label={tr("首次运行")}
                    type="datetime-local"
                    value={time}
                    onChange={(e) => schedule(e.target.value)}
                  />
                </label>
                <div className="choice-field">
                  {tr("重复")}{" "}
                  <ChoiceMenu
                    label={tr("重复间隔")}
                    value={String(minutes)}
                    change={(value) => repeat(Number(value))}
                    disabled={busy}
                    choices={[
                      ["0", tr("仅一次")],
                      ["15", tr("每 15 分钟")],
                      ["30", tr("每 30 分钟")],
                      ["60", tr("每小时")],
                      ["360", tr("每 6 小时")],
                      ["1440", tr("每天")],
                      ["10080", tr("每周")],
                    ]}
                  />
                </div>
                <button
                  className="solid"
                  disabled={
                    !data ||
                    data.locked ||
                    !name.trim() ||
                    !text.trim() ||
                    !available.some((p) => p.cwd === path)
                  }
                  onClick={plan}
                >
                  {tr("预览计划")}
                </button>
              </>
            ) : (
              <button onClick={add}>{tr("添加项目")}</button>
            )
          ) : !data ? (
            slow && <span role="status">{tr("加载中…")}</span>
          ) : panel === "计划" ? (
            <>
              {!data.jobs.length && (
                <ToolEmpty title={tr("暂无计划。选择「新建」设置只读任务")} />
              )}
              {data.jobs.map((j) => (
                <article key={j.id} data-paused={j.paused}>
                  <strong>
                    {j.title} · {j.paused ? tr("已暂停") : tr("已安排")}
                  </strong>
                  <code>{j.cwd}</code>
                  <small>
                    {interval(j.minutes)} ·{" "}
                    {j.next ? stamp(j.next) : tr("等待调度")}
                  </small>
                  <details>
                    <summary>{tr("查看指令")}</summary>
                    <pre>{j.text}</pre>
                  </details>
                  <div>
                    <button
                      disabled={busy || data.locked}
                      onClick={() => populate(j)}
                    >
                      {tr("编辑计划")}
                    </button>
                    <button
                      disabled={busy}
                      onClick={() =>
                        j.paused
                          ? preview({ op: "resume", id: j.id })
                          : submit({ op: "pause", id: j.id })
                      }
                    >
                      {j.paused ? tr("恢复计划") : tr("暂停计划")}
                    </button>
                    <button
                      disabled={busy}
                      onClick={() => preview({ op: "cancel", id: j.id })}
                    >
                      {tr("取消计划")}
                    </button>
                  </div>
                </article>
              ))}
            </>
          ) : (
            <>
              {!data.history.length && <ToolEmpty title={tr("暂无运行记录")} />}
              {data.history.map((r) => (
                <article key={r.id} data-unread={!r.read && !!r.ended}>
                  <strong>
                    {r.title} · {tr(status[r.status])}
                  </strong>
                  <code>{r.cwd}</code>
                  <small>
                    {stamp(r.started)}
                    {r.ended && " → " + stamp(r.ended)}
                  </small>
                  <div>
                    <IssueView issue={r.issue} />
                    {!r.issue && r.status === "failed" && r.threadId && (
                      <small>{tr("未完成，请打开会话查看详情")}</small>
                    )}
                    {r.threadId && (
                      <button
                        onClick={() => {
                          if (r.ended && !r.read)
                            void submit({ op: "read", id: r.id });
                          open(r.cwd, r.threadId!);
                        }}
                      >
                        {tr("打开会话")}
                      </button>
                    )}
                    {r.ended && !r.read && (
                      <button
                        disabled={busy}
                        onClick={() => submit({ op: "read", id: r.id })}
                      >
                        {tr("标为已读")}
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </>
          )}
        </>
      )}
    </section>
  );
}
