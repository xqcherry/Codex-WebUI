import { useEffect, useState } from "react";
import { post } from "./api";
import type { Commit, Refs } from "./branches";
import { useLocale } from "./i18n";
import { ReviewPicker } from "./review-picker";
import {
  FileDiff,
  GitCompare,
  GitCommitHorizontal,
  MessageSquareText,
  Folder,
  LockKeyhole,
  RefreshCw,
} from "lucide-react";

export type ReviewSelection =
  | { type: "baseBranch"; ref: string; tip: string; head: string }
  | { type: "commit"; sha: string };

type ReviewMode = "uncommitted" | "baseBranch" | "commit" | "custom";

export function ReviewPanel({
  cancel,
  cwd,
  initial,
  disabled,
  start,
}: {
  cancel: () => void;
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
    clearCommit();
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

  const modes = [
    [
      "uncommitted",
      FileDiff,
      tr("未提交改动"),
      tr("检查已暂存、未暂存和未跟踪的文件"),
    ],
    [
      "baseBranch",
      GitCompare,
      tr("对比基准分支"),
      tr("检查当前分支相对于基准分支的改动"),
    ],
    [
      "commit",
      GitCommitHorizontal,
      tr("指定提交"),
      tr("只检查一次提交引入的改动"),
    ],
    [
      "custom",
      MessageSquareText,
      tr("自定义审查要求"),
      tr("指定审查范围或需要重点检查的问题"),
    ],
  ] as const;
  const invalid = !!sha && !target;
  const branchLabel = tr(mode === "baseBranch" ? "基准分支" : "提交来源分支");
  const branches = (data?.refs ?? []).map((r) => ({
    key: r.ref,
    name: r.name,
    id: r.id,
    detail: tr(r.remote ? "远程分支" : "本地分支") + " · " + r.id.slice(0, 9),
  }));
  if (mode === "commit")
    branches.unshift({
      key: "",
      name: tr("当前 HEAD"),
      id: data?.head ?? "",
      detail: data?.branch || "HEAD",
    });

  return (
    <form
      className="review-panel"
      onSubmit={(e) => {
        e.preventDefault();
        if (canStart)
          start(mode === "custom" ? text.trim() : undefined, target);
      }}
    >
      <div className="review-body">
        <div className="review-project" title={cwd}>
          <Folder />
          <span>{cwd.split(/[\\/]/).filter(Boolean).at(-1) || cwd}</span>
        </div>
        <div role="radiogroup" aria-label={tr("审查目标")}>
          {modes.map(([key, Icon, name, hint]) => (
            <div key={key} className="review-mode" data-current={mode === key}>
              <label>
                <input
                  type="radio"
                  name="review-mode"
                  value={key}
                  checked={mode === key}
                  aria-label={name}
                  onChange={() => {
                    setMode(key);
                    setRef("");
                    fail("");
                    clearCommit();
                  }}
                />
                <Icon />
                <span>
                  {name}
                  <small>{hint}</small>
                </span>
              </label>
              {mode === key && mode === "custom" && (
                <div className="review-prompt">
                  <textarea
                    autoFocus
                    aria-label={tr("审查要求")}
                    placeholder={tr("描述你希望重点审查的内容…")}
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    rows={4}
                    maxLength={8000}
                  />
                  <small>{text.length} / 8000</small>
                </div>
              )}
              {mode === key && gitMode && (
                <div className="review-fields">
                  <span>{branchLabel}</span>
                  <div className="review-branch">
                    <ReviewPicker
                      label={branchLabel}
                      placeholder={tr("选择分支")}
                      search={tr("搜索分支或 SHA…")}
                      items={branches}
                      value={ref}
                      disabled={!data || disabled}
                      change={(value) => {
                        if (value === ref) return;
                        setRef(value);
                        fail("");
                        clearCommit();
                      }}
                    />
                    <button
                      type="button"
                      title={tr("重新读取")}
                      disabled={disabled}
                      onClick={() => {
                        setRef("");
                        refresh((n) => n + 1);
                      }}
                    >
                      <RefreshCw />
                    </button>
                  </div>
                  {!data && !error && (
                    <small role="status">{tr("正在读取 Git 分支…")}</small>
                  )}
                  {mode === "commit" && (
                    <>
                      <ReviewPicker
                        label={tr("选择提交")}
                        placeholder={tr("选择提交")}
                        search={tr("搜索已加载的提交或 SHA…")}
                        value={sha}
                        change={setSha}
                        disabled={!commits.length || disabled}
                        items={commits.map((c) => ({
                          key: c.id,
                          id: c.id,
                          name: c.subject || c.id.slice(0, 9),
                          detail: [
                            c.id.slice(0, 9),
                            c.author,
                            c.date.slice(0, 10),
                          ].join(" · "),
                        }))}
                      >
                        {more && (
                          <button
                            type="button"
                            disabled={reading}
                            onClick={() => setSkip(commits.length)}
                          >
                            {tr("加载更多提交")}
                          </button>
                        )}
                      </ReviewPicker>
                      {reading && (
                        <small role="status">{tr("正在读取提交…")}</small>
                      )}
                      <label>
                        {tr("完整提交 ID")}
                        <input
                          aria-label={tr("完整提交 ID")}
                          placeholder={tr("或粘贴完整 SHA")}
                          value={sha}
                          aria-invalid={invalid}
                          autoComplete="off"
                          spellCheck={false}
                          onChange={(e) =>
                            setSha(e.target.value.trim().toLowerCase())
                          }
                        />
                      </label>
                      {invalid && (
                        <small role="alert">
                          {tr("请输入 40 位十六进制提交 ID")}
                        </small>
                      )}
                    </>
                  )}
                  {data && !data.head && (
                    <small role="status">{tr("当前分支暂无提交")}</small>
                  )}
                  {error && <small role="alert">{tr(error)}</small>}
                </div>
              )}
            </div>
          ))}
        </div>
        <small className="review-note">
          <LockKeyhole />
          {tr("将在独立只读会话中启动 CLI 审查")}
        </small>
      </div>
      <div className="review-actions">
        <button type="button" onClick={cancel}>
          {tr("取消")}
        </button>
        <button type="submit" className="solid" disabled={!canStart}>
          {tr("开始审查")}
        </button>
      </div>
    </form>
  );
}
