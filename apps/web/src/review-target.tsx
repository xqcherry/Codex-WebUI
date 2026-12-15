import { useEffect, useState } from "react";
import { post } from "./api";
import type { Commit, Refs } from "./branches";
import { useLocale } from "./i18n";
import { ChoiceMenu } from "./select";

export type ReviewSelection =
  | { type: "baseBranch"; ref: string; tip: string; head: string }
  | { type: "commit"; sha: string };

type ReviewMode = "uncommitted" | "baseBranch" | "commit" | "custom";

export function ReviewPanel({
  cwd,
  initial,
  disabled,
  start,
}: {
  cwd: string;
  initial: string;
  disabled: boolean;
  start: (text?: string, target?: ReviewSelection) => void;
}) {
  const { t: tr } = useLocale();
  const [mode, setMode] = useState<ReviewMode>(
    initial ? "custom" : "uncommitted",
  );
  const [text, setText] = useState(initial);
  const [data, setData] = useState<Refs>();
  const [error, fail] = useState("");
  const [revision, refresh] = useState(0);
  const [ref, setRef] = useState("");
  const [sha, setSha] = useState("");
  const gitMode = mode === "baseBranch" || mode === "commit";
  const [skip, setSkip] = useState(0);
  const [commits, setCommits] = useState<Commit[]>([]);
  const [more, setMore] = useState(false);
  const [reading, setReading] = useState(false);

  useEffect(() => {
    if (!gitMode || !cwd) return;
    const controller = new AbortController();
    const { signal } = controller;
    setData(undefined);
    fail("");
    setRef("");
    setSha("");
    setSkip(0);
    setCommits([]);
    setMore(false);
    post("git/branches", { cwd }, signal)
      .then((result) => {
        if (!signal.aborted) setData(result);
      })
      .catch((e: Error) => {
        if (!signal.aborted) fail(e.message);
      });
    return () => controller.abort();
  }, [cwd, gitMode, revision]);

  const selected = data?.refs.find((r) => r.ref === ref);
  const tip = mode === "commit" ? (ref ? selected?.id : data?.head) : undefined;
  useEffect(() => {
    if (!tip) return;
    const controller = new AbortController();
    const { signal } = controller;
    fail("");
    setReading(true);
    post("git/history", { cwd, tip, skip }, signal)
      .then(({ commits, more }) => {
        if (signal.aborted) return;
        setCommits((old) => [...old.slice(0, skip), ...commits]);
        setMore(more);
      })
      .catch((e: Error) => {
        if (!signal.aborted) fail(e.message);
      })
      .finally(() => {
        if (!signal.aborted) setReading(false);
      });
    return () => controller.abort();
  }, [cwd, tip, skip, ref]);

  const target: ReviewSelection | undefined =
    mode === "baseBranch" && selected && data?.head
      ? {
          type: "baseBranch",
          ref: selected.ref,
          tip: selected.id,
          head: data.head,
        }
      : mode === "commit" && /^[a-f0-9]{40}$/.test(sha)
        ? { type: "commit", sha }
        : undefined;
  const canStart =
    !disabled &&
    (gitMode ? !!target && !!data : mode !== "custom" || !!text.trim());
  function clearCommit() {
    setSha("");
    setSkip(0);
    setCommits([]);
    setMore(false);
    setReading(false);
  }

  return (
    <form
      className="defaultsPanel"
      onSubmit={(e) => {
        e.preventDefault();
        if (canStart)
          start(mode === "custom" ? text.trim() : undefined, target);
      }}
    >
      <code>{cwd}</code>
      <p>{tr("将在独立只读会话中启动 CLI 审查。")}</p>
      <ChoiceMenu
        label={tr("审查目标")}
        value={mode}
        change={(value) => {
          setMode(value as ReviewMode);
          setRef("");
          fail("");
          clearCommit();
        }}
        choices={[
          ["uncommitted", tr("未提交改动")],
          ["baseBranch", tr("对比基准分支")],
          ["commit", tr("指定提交")],
          ["custom", tr("自定义审查要求")],
        ]}
      />
      {mode === "custom" && (
        <textarea
          aria-label={tr("审查要求")}
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={4}
          maxLength={8000}
        />
      )}
      {gitMode && (
        <>
          <div className="review-target-actions">
            <ChoiceMenu
              label={tr(mode === "baseBranch" ? "基准分支" : "提交来源分支")}
              value={ref}
              disabled={!data || disabled}
              change={(value) => {
                setRef(value);
                fail("");
                clearCommit();
              }}
              choices={[
                ["", tr(mode === "commit" ? "当前 HEAD" : "选择分支")],
                ...(data?.refs.map(
                  (r) => [r.ref, r.name + " · " + r.id.slice(0, 9)] as const,
                ) ?? []),
              ]}
            />
            <button type="button" onClick={() => refresh((n) => n + 1)}>
              {tr("重新读取")}
            </button>
          </div>
          {!data && !error && (
            <small role="status">{tr("正在读取 Git 分支…")}</small>
          )}
          {mode === "commit" && (
            <>
              <ChoiceMenu
                label={tr("选择提交")}
                value={sha}
                change={setSha}
                disabled={!commits.length || disabled}
                choices={[
                  ["", tr("选择提交")],
                  ...commits.map(
                    (commit) =>
                      [
                        commit.id,
                        commit.id.slice(0, 9) + " · " + commit.subject,
                      ] as const,
                  ),
                ]}
              />
              {more && (
                <button
                  type="button"
                  disabled={reading}
                  onClick={() => setSkip(commits.length)}
                >
                  {tr("加载更多提交")}
                </button>
              )}
              {reading && <small role="status">{tr("正在读取提交…")}</small>}
              <label>
                {tr("完整提交 ID")}
                <input
                  aria-label={tr("完整提交 ID")}
                  value={sha}
                  maxLength={40}
                  onChange={(e) => setSha(e.target.value.trim().toLowerCase())}
                />
              </label>
            </>
          )}
          {error && <small role="alert">{tr(error)}</small>}
        </>
      )}
      <button className="solid" disabled={!canStart}>
        {tr("开始审查")}
      </button>
    </form>
  );
}
