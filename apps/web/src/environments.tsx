import { IssueView, useResource } from "./issue-view";
import { ConfigReview, useSetting } from "./config-recovery";
import { useLocale } from "./i18n";
import { ChoiceMenu } from "./select";
import { useState } from "react";
import { post } from "./api";
type Preset = { id: string; name: string; command: string };
type Config = {
  main: string;
  presets: Preset[];
  version: string;
  locked: boolean;
};
export async function initialize(cwd: string, command: string) {
  const { id } = await post("terminal", {
    cwd,
    op: "open",
    cols: 90,
    rows: 24,
  });
  await post("terminal", { cwd, op: "write", id, data: command + "\r" });
}
export function Presets({
  cwd,
  choose,
}: {
  cwd: string;
  choose: (cmd: string) => void;
}) {
  const { t: tr } = useLocale();
  const { data, issue: error } = useResource<Config>(cwd, (signal, report) =>
    post("environment", { cwd, op: "read" }, signal, report),
  );
  if (error) return <IssueView issue={error} />;
  if (!data?.presets.length) return null;
  return (
    <div className="choice-field">
      {tr("从开发环境填入")}{" "}
      <ChoiceMenu
        label={tr("从开发环境填入")}
        value=""
        placeholder={tr("选择初始化命令")}
        change={(value) => {
          const p = data.presets.find((item) => item.id === value);
          if (p) choose(p.command);
        }}
        choices={data.presets.map((p) => [p.id, p.name])}
      />
    </div>
  );
}
export function Environments({
  cwd,
  terminal,
  back,
}: {
  cwd: string;
  terminal: () => void;
  back: () => void;
}) {
  const { t: tr } = useLocale();
  const setting = useSetting<Config, Preset>(
    "environment:" + cwd,
    (signal, report) =>
      post("environment", { cwd, op: "read" }, signal, report),
  );
  const { data, draft: entry, edit, review } = setting;
  const [action, ask] = useState<"run" | "remove" | "save">();
  const [saving, wait] = useState(false);
  const busy = saving || review.blocked;
  async function submit() {
    if (!entry || !data || !action || busy) return;
    wait(true);
    setting.report();
    try {
      if (action === "run") {
        await initialize(cwd, entry.command);
        terminal();
      } else
        setting.saved(
          await post("environment", {
            cwd,
            version: data.version,
            op: action,
            ...(action === "remove" ? { id: entry.id } : { preset: entry }),
          }),
        );
      if (action === "run") edit(undefined);
      ask(undefined);
    } catch (e) {
      if (action === "run") setting.report(e);
      else
        setting.failed(e, (current) => {
          const match = current.presets.find((p) => p.id === entry.id);
          return action === "remove"
            ? !match
            : match?.command === entry.command &&
                match.name === entry.name.trim();
        });
      ask(undefined);
    } finally {
      wait(false);
    }
  }
  return (
    <section className="defaultsPanel">
      <ConfigReview state={review}>
        <small>{tr("当前值")}</small>
        <pre>
          {data?.presets.find((row) => row.id === entry?.id)?.command ??
            tr("无")}
        </pre>
      </ConfigReview>
      {data && (
        <>
          <small>
            {tr("共享配置 ·")} {data.main}
          </small>
          {data.locked && (
            <p role="alert">{tr("配置只读，请检查环境文件")}</p>
          )}
          {entry ? (
            action ? (
              <>
                <b>{entry.name}</b>
                {action === "run" && (
                  <>
                    <strong>{tr("在此目录的新终端执行")}</strong>
                    <code>{cwd}</code>
                  </>
                )}
                <pre>{entry.command}</pre>
                <button className="solid" disabled={busy} onClick={submit}>
                  {tr("确认")}
                  {
                    { run: tr("执行"), save: tr("保存"), remove: tr("删除") }[
                      action
                    ]
                  }
                </button>
                <button
                  disabled={busy}
                  onClick={() => {
                    if (action !== "save") edit(undefined);
                    ask(undefined);
                  }}
                >
                  {tr("取消")}
                </button>
              </>
            ) : (
              <>
                <input
                  aria-label={tr("环境名称")}
                  placeholder={tr("环境名称")}
                  maxLength={80}
                  value={entry.name}
                  onChange={(e) => edit({ ...entry, name: e.target.value })}
                />
                <input
                  aria-label={tr("环境命令")}
                  placeholder={tr("单行初始化命令")}
                  maxLength={4000}
                  value={entry.command}
                  onChange={(e) => edit({ ...entry, command: e.target.value })}
                />
                <small>
                  {tr(
                    "仅保存到本机，勿写入凭据。主项目与关联工作树共享，运行前需要确认",
                  )}
                </small>
                <button
                  disabled={
                    busy ||
                    data.locked ||
                    !entry.name.trim() ||
                    !entry.command.trim()
                  }
                  onClick={() => ask("save")}
                >
                  {tr("预览保存")}
                </button>
                <button onClick={() => edit(undefined)}>{tr("取消")}</button>
              </>
            )
          ) : (
            <>
              {data.presets.map((p) => (
                <article key={p.id}>
                  <strong>{p.name}</strong>
                  <pre>{p.command}</pre>
                  <button
                    onClick={() => {
                      edit(p);
                      ask("run");
                    }}
                  >
                    {tr("在当前目录运行")}
                  </button>
                  <button
                    disabled={busy || data.locked}
                    onClick={() => edit(p)}
                  >
                    {tr("编辑")}
                  </button>
                  <button
                    disabled={busy || data.locked}
                    onClick={() => {
                      edit(p);
                      ask("remove");
                    }}
                  >
                    {tr("删除")}
                  </button>
                </article>
              ))}
              <button
                disabled={busy || data.locked}
                onClick={() =>
                  edit({ id: crypto.randomUUID(), name: "", command: "" })
                }
              >
                {tr("新建环境")}
              </button>
            </>
          )}
        </>
      )}
      <button onClick={back} disabled={saving}>
        {tr("返回设置")}
      </button>
    </section>
  );
}
