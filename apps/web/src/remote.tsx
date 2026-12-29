import { AppError } from "./issue";
import { IssueView, useIssue, useResource } from "./issue-view";
import { useLocale } from "./i18n";
import { useState } from "react";
import { ArrowDown, ArrowUp, CloudDownload, RefreshCw } from "lucide-react";
import { post } from "./api";
import { ChoiceMenu } from "./select";
type Remote = {
  name: string;
  source?: { url: string };
  push?: { url: string };
  expected: string;
  branch: string;
};
type Targets = {
  local: string;
  head: string;
  remotes: Remote[];
  current?: string;
};
const labels = { fetch: "获取", pull: "拉取", push: "推送" };
type Op = keyof typeof labels;

export function RemoteSync({
  cwd,
  refresh,
}: {
  cwd: string;
  refresh: () => void;
}) {
  const { t: tr } = useLocale();
  const [name, choose] = useState(""),
    [branch, edit] = useState("");
  const [op, select] = useState<Op>(),
    [sending, wait] = useState(false);
  const [error, fail] = useIssue(cwd),
    [result, report] = useState("");
  const {
    data: targets,
    issue,
    pending,
  } = useResource<Targets>(
    op ? JSON.stringify([cwd, op]) : undefined,
    async (signal, observe) => {
      const data: Targets = await post("git/remotes", { cwd }, signal, observe);
      signal.throwIfAborted();
      const remotes = data.remotes.filter((r) =>
        op === "push" ? r.push : r.source,
      );
      const initial =
        remotes.find((r) => r.name === data.current) ??
        remotes.find((r) => r.name === "origin") ??
        remotes[0];
      if (!initial) throw new AppError("git.noRemote");
      chooseTarget(initial);
      return { ...data, remotes };
    },
  );
  const busy = sending || pending;
  const remote = targets?.remotes.find((r) => r.name === name);
  function chooseTarget(item: Remote) {
    choose(item.name);
    edit(item.branch);
  }
  function open(action: Op) {
    fail();
    report("");
    select(action);
  }
  async function submit() {
    if (!op || !remote || busy) return;
    wait(true);
    fail("");
    const target = name + "/" + branch;
    try {
      const { head } = await post("git/sync", {
        cwd,
        op,
        remote: name,
        branch,
        expected: remote.expected,
      });
      report(
        tr(labels[op]) +
          " " +
          tr("完成 · ") +
          target +
          " · " +
          head.slice(0, 10),
      );
    } catch (e) {
      fail(e);
    } finally {
      wait(false);
      select(undefined);
      refresh();
    }
  }
  return (
    <section aria-label={tr("远端同步")} className="git-actions">
      {!op ? (
        <div className="git-buttons">
          <button onClick={() => open("fetch")}>
            <CloudDownload />
            {tr("获取")}
          </button>
          <button onClick={() => open("pull")}>
            <ArrowDown />
            {tr("拉取")}
          </button>
          <button onClick={() => open("push")}>
            <ArrowUp />
            {tr("推送")}
          </button>
        </div>
      ) : targets && remote ? (
        <div>
          <strong>
            {targets.local} · {targets.head.slice(0, 10)}
          </strong>
          <fieldset disabled={busy}>
            <ChoiceMenu
              label={tr("远端")}
              value={name}
              choices={targets.remotes.map((r) => [r.name, r.name])}
              change={(value) =>
                chooseTarget(targets.remotes.find((r) => r.name === value)!)
              }
            />
            <input
              aria-label={tr("远端分支")}
              value={branch}
              onChange={(e) => edit(e.target.value)}
              required
              maxLength={256}
            />
          </fieldset>
          <code>{(op === "push" ? remote.push : remote.source)?.url}</code>
          <p>
            {op === "push"
              ? tr("将本地提交推送到 ") +
                name +
                "/" +
                branch +
                tr("，不强制覆盖")
              : op === "pull"
                ? tr("获取 ") +
                  name +
                  "/" +
                  branch +
                  tr(" 并快进当前分支；分叉时停止")
                : tr("仅更新 ") + name + "/" + branch + tr("，不改动工作区")}
          </p>
          <div className="git-buttons">
            <button
              onClick={submit}
              disabled={busy || !branch.trim()}
              className="solid"
            >
              {tr("确认")} {tr(labels[op])}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => select(undefined)}
            >
              {tr("取消")}
            </button>
          </div>
        </div>
      ) : null}
      {op && !targets && (
        <button type="button" onClick={() => select(undefined)}>
          {tr("取消")}
        </button>
      )}
      {busy && !issue && (
        <small role="status">
          <RefreshCw />
          {op && targets
            ? tr("正在") +
              " " +
              tr(labels[op]) +
              " " +
              name +
              "/" +
              branch +
              "…"
            : tr("正在读取远端…")}
        </small>
      )}
      <IssueView issue={error ?? issue} />
      {result && <small role="status">{result}</small>}
    </section>
  );
}
