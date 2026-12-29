import { IssueView, useIssue, useResource } from "./issue-view";
import { useLocale } from "./i18n";
import { useState } from "react";
import { GitMerge } from "lucide-react";
import { post } from "./api";
import { ChoiceMenu } from "./select";
import { Diff } from "./code";

const labels = {
  stash: "储藏修改",
  apply: "应用储藏",
  pop: "弹出储藏",
  drop: "删除储藏",
  "cherry-pick": "转移最新提交",
  merge: "合并",
  rebase: "变基",
  continue: "继续操作",
  abort: "中止操作",
  resolve: "解决冲突",
  restore: "恢复文件",
  undo: "撤销上次提交",
};
type Action = keyof typeof labels;
type Summary = {
  refs: { ref: string; id: string; name: string; remote: boolean }[];
  head?: string;
  branch?: string;
  current: string;
  conflicts: string[];
  modified: string[];
  stashes: { ref: string; title: string }[];
  name?: string;
  email?: string;
};
type Plan = {
  head: string;
  branch?: string;
  expected: string;
  impact: string;
  paths: string[];
  patch?: string;
  content?: string;
};
type Request = {
  op: Action;
  target?: string;
  message?: string;
  includeNew?: boolean;
  resolution?: string;
};
export function Workflow({
  cwd,
  refresh,
  revision,
}: {
  cwd: string;
  revision: number;
  refresh: () => void;
}) {
  const { t: tr } = useLocale();
  const [open, toggle] = useState(false),
    [writing, wait] = useState(false),
    [error, fail] = useIssue(cwd),
    [notice, report] = useState("");
  const [plan, review] = useState<Plan>(),
    [request, choose] = useState<Request>();
  const [branch, pick] = useState(""),
    [stash, select] = useState(""),
    [file, selectFile] = useState(""),
    [message, note] = useState(""),
    [includeNew, include] = useState(false);
  const [name, author] = useState(""),
    [email, address] = useState(""),
    [text, edit] = useState("");
  const [group, switchGroup] = useState("stash");
  const {
    data: info,
    issue,
    pending,
  } = useResource<Summary>(
    cwd,
    async (signal, observe) => {
      const data: Summary = await post(
        "git/workflow",
        { cwd },
        signal,
        observe,
      );
      signal.throwIfAborted();
      author((old) => old || data.name || "");
      address((old) => old || data.email || "");
      pick((old) =>
        data.refs.some((r) => r.ref === old)
          ? old
          : (data.refs.find((r) => r.id !== data.head)?.ref ?? ""),
      );
      selectFile((old) =>
        data.modified.includes(old) ? old : (data.modified[0] ?? ""),
      );
      select((old) =>
        data.stashes.some((s) => s.ref === old)
          ? old
          : (data.stashes[0]?.ref ?? ""),
      );
      return data;
    },
    revision,
    { enabled: open && !plan && !writing },
  );
  const busy = writing || (open && pending && !plan);
  const ready = info && !info.current && !info.conflicts.length;
  const branches = info?.refs.filter((r) => r.id !== info.head) ?? [];
  const identity =
    request &&
    ["merge", "rebase", "cherry-pick", "continue", "stash"].includes(
      request.op,
    );
  async function preview(action: Request) {
    if (busy) return;
    wait(true);
    fail("");
    report("");
    try {
      const data: Plan = await post("git/operation", { cwd, ...action });
      choose(action);
      review(data);
      edit(data.content ?? "");
    } catch (e) {
      fail(e);
    } finally {
      wait(false);
    }
  }
  async function apply() {
    if (!request || !plan || busy) return;
    wait(true);
    fail("");
    try {
      const result = await post("git/operation", {
        cwd,
        ...request,
        expected: plan.expected,
        ...(identity ? { name, email } : {}),
        text: request.resolution === "manual" ? text : undefined,
      });
      report(
        result.conflicts?.length
          ? tr("发生冲突 · ") + result.conflicts.length + tr(" 个文件待处理")
          : tr(labels[request.op]) + " " + tr("完成"),
      );
      review(undefined);
      choose(undefined);
      note("");
      include(false);
      edit("");
      refresh();
    } catch (e) {
      fail(e);
    } finally {
      wait(false);
    }
  }
  return (
    <section className="git-actions workflow" aria-label={tr("Git 操作")}>
      <div className="git-buttons">
        <button
          disabled={busy}
          aria-expanded={open}
          onClick={() => {
            toggle(!open);
            if (!open && !plan) fail();
          }}
        >
          <GitMerge />
          {tr("储藏、合并与恢复")}
        </button>
      </div>
      {open && (
        <>
          {notice && <p role="status">{tr(notice)}</p>}
          {busy && !issue && <small role="status">{tr("正在核对仓库…")}</small>}
          <IssueView issue={error ?? issue} />
          {plan && request ? (
            <fieldset disabled={busy}>
              <strong>
                {plan.branch ?? tr("分离 HEAD")} · {plan.head.slice(0, 10)}
              </strong>
              <p>{plan.impact}</p>
              {!!plan.paths.length && (
                <details open>
                  <summary>
                    {tr("影响范围 ·")} {plan.paths.length} {tr("个文件")}
                  </summary>
                  <ul>
                    {plan.paths.map((p) => (
                      <li key={p}>{p}</li>
                    ))}
                  </ul>
                </details>
              )}
              {plan.patch && <Diff text={plan.patch} />}
              {request.resolution === "manual" ? (
                <textarea
                  className="file-editor"
                  aria-label={tr("冲突处理结果")}
                  spellCheck={false}
                  value={text}
                  onChange={(e) => edit(e.target.value)}
                />
              ) : (
                plan.content !== undefined && <pre>{plan.content}</pre>
              )}
              {identity && (
                <>
                  <small>{tr("本次操作的 Git 身份 · 不修改用户配置")}</small>
                  <input
                    aria-label={tr("Git 用户名")}
                    placeholder={tr("姓名")}
                    maxLength={128}
                    value={name}
                    onChange={(e) => author(e.target.value)}
                  />
                  <input
                    aria-label={tr("Git 邮箱")}
                    placeholder={tr("邮箱")}
                    maxLength={254}
                    value={email}
                    onChange={(e) => address(e.target.value)}
                  />
                </>
              )}
              <div className="git-buttons">
                <button
                  disabled={!!identity && (!name.trim() || !email.trim())}
                  className="solid"
                  onClick={apply}
                >
                  {tr("确认")} {tr(labels[request.op])}
                </button>
                <button
                  onClick={() => {
                    review(undefined);
                    choose(undefined);
                    fail("");
                    edit("");
                  }}
                >
                  {tr("返回")}
                </button>
              </div>
            </fieldset>
          ) : (
            info && (
              <fieldset disabled={busy || !!issue}>
                {ready && (
                  <>
                    <div className="workflow-groups">
                      {[
                        ["stash", "储藏"],
                        ["merge", "整合"],
                        ["restore", "恢复"],
                      ].map(([key, label]) => (
                        <button
                          key={key}
                          aria-pressed={group === key}
                          onClick={() => {
                            switchGroup(key);
                            report("");
                            fail("");
                          }}
                        >
                          {tr(label)}
                        </button>
                      ))}
                    </div>
                    {group === "stash" && (
                      <>
                        <input
                          placeholder={tr("储藏说明（可选）")}
                          aria-label={tr("储藏说明")}
                          maxLength={256}
                          value={message}
                          onChange={(e) => note(e.target.value)}
                        />
                        <label>
                          <input
                            className="panel-check"
                            type="checkbox"
                            checked={includeNew}
                            onChange={(e) => include(e.target.checked)}
                          />
                          {tr("包含未跟踪文件")}
                        </label>
                        <button
                          onClick={() =>
                            preview({ op: "stash", message, includeNew })
                          }
                        >
                          {tr("储藏修改")}
                        </button>
                        {!!info.stashes.length && (
                          <>
                            <small>{tr("储藏记录")}</small>
                            <ChoiceMenu
                              label={tr("储藏记录")}
                              value={stash}
                              choices={info.stashes.map((s) => [
                                s.ref,
                                s.ref + " · " + s.title,
                              ])}
                              change={select}
                            />
                            <div className="git-buttons">
                              {(["apply", "pop", "drop"] as const).map((op) => (
                                <button
                                  key={op}
                                  onClick={() => preview({ op, target: stash })}
                                >
                                  {tr(labels[op])}
                                </button>
                              ))}
                            </div>
                          </>
                        )}
                      </>
                    )}
                    {group === "merge" &&
                      (branches.length ? (
                        <>
                          <strong>
                            {tr("整合到")} {info.branch}
                          </strong>
                          <small>{tr("来源分支")}</small>
                          <ChoiceMenu
                            label={tr("来源分支")}
                            value={branch}
                            choices={branches.map((r) => [
                              r.ref,
                              (r.remote ? tr("远端 · ") : "") + r.name,
                            ])}
                            change={pick}
                          />
                          <div className="git-buttons">
                            {(["merge", "rebase", "cherry-pick"] as const).map(
                              (op) => (
                                <button
                                  key={op}
                                  onClick={() =>
                                    preview({ op, target: branch })
                                  }
                                >
                                  {tr(labels[op])}
                                </button>
                              ),
                            )}
                          </div>
                        </>
                      ) : (
                        <small>{tr("没有可整合的其他分支")}</small>
                      ))}
                    {group === "restore" && (
                      <>
                        <strong>{tr("恢复与撤销")}</strong>
                        {!!info.modified.length && (
                          <>
                            <ChoiceMenu
                              label={tr("请选择文件")}
                              value={file}
                              choices={info.modified.map((p) => [p, p])}
                              change={selectFile}
                            />
                            <button
                              onClick={() =>
                                preview({ op: "restore", target: file })
                              }
                            >
                              {tr("恢复文件")}
                            </button>
                          </>
                        )}
                        <button onClick={() => preview({ op: "undo" })}>
                          {tr("撤销上次提交")}
                        </button>
                      </>
                    )}
                  </>
                )}
                {info.current === "other" && (
                  <p role="alert">{tr("仓库存在其他未结束的 Git 操作")}</p>
                )}
                {info.current === "rebase" && (
                  <p>{tr("变基中：当前方为新基线，另一方为正在重放的提交")}</p>
                )}
                {info.conflicts.map((target) => (
                  <div key={target}>
                    <strong>
                      {tr("冲突 ·")} {target}
                    </strong>
                    <div className="git-buttons">
                      {Object.entries({
                        manual: tr("手动合并"),
                        ours: tr("保留当前方"),
                        theirs: tr("保留另一方"),
                        working: tr("使用磁盘内容"),
                      }).map(([resolution, label]) => (
                        <button
                          key={resolution}
                          onClick={() =>
                            preview({ op: "resolve", target, resolution })
                          }
                        >
                          {tr(label)}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
                {["merge", "rebase", "cherry-pick"].includes(info.current) && (
                  <div className="git-buttons">
                    <button
                      disabled={!!info.conflicts.length}
                      onClick={() => preview({ op: "continue" })}
                    >
                      {tr("继续操作")}
                    </button>
                    <button onClick={() => preview({ op: "abort" })}>
                      {tr("中止操作")}
                    </button>
                  </div>
                )}
              </fieldset>
            )
          )}
        </>
      )}
    </section>
  );
}
