import { useEffect, useState } from "react";
import { post } from "./api";
import { useLocale } from "./i18n";

type Preset = { input: string; label: string | null };
type Row = Preset & { slot: string; editable: boolean };
type View = { path: string; version: string; rows: Row[] };
type Change = { slot: string; preset: Preset | null };
type Preview = {
  expected: string;
  path: string;
  before: Preset | null;
  after: Preset | null;
};
const slots = "1234567890".split("");

export function Presets({
  run,
  modelInput,
  permissionInput,
  titleInput,
  statusLineInput,
  layoutBlocked,
}: {
  run: (input: string) => string | void;
  modelInput?: string;
  permissionInput?: () => Promise<string>;
  titleInput?: string;
  statusLineInput?: string;
  layoutBlocked?: boolean;
}) {
  const { t: tr } = useLocale();
  const [view, show] = useState<View>();
  const [form, setForm] = useState<{
    slot: string;
    input: string;
    label: string;
    chooseSlot?: boolean;
  }>();
  const [proposal, setProposal] = useState<{
    change: Change;
    preview: Preview;
  }>();
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState("");
  const [notice, inform] = useState("");
  const [revision, refresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    post("presets", { op: "read" }, controller.signal)
      .then((data: View) => {
        if (!controller.signal.aborted) show(data);
      })
      .catch((e: Error) => {
        if (!controller.signal.aborted) fail(e.message);
      });
    return () => controller.abort();
  }, [revision]);

  async function save(change: Change, expected?: string) {
    if (!view || busy) return;
    setBusy(true);
    fail("");
    inform("");
    try {
      const result = await post("presets", {
        op: "save",
        version: view.version,
        ...change,
        expected,
      });
      if (expected) {
        show(result);
        setProposal(undefined);
        setForm(undefined);
        inform("预设已保存并核对");
      } else setProposal({ change, preview: result });
    } catch (e) {
      fail((e as Error).message);
      setProposal(undefined);
    } finally {
      setBusy(false);
    }
  }

  function execute(row: Row) {
    fail(run(row.input) ?? "");
  }
  const writable = slots.filter(
    (slot) => view?.rows.find((row) => row.slot === slot)?.editable !== false,
  );
  function capture(input: string, label: string) {
    const slot =
      writable.find((id) => !view?.rows.some((row) => row.slot === id)) ??
      writable[0];
    if (!input || !slot) return;
    fail("");
    setForm({
      slot,
      input,
      label: tr(label),
      chooseSlot: true,
    });
  }
  async function capturePermissions() {
    if (!permissionInput || busy) return;
    setBusy(true);
    fail("");
    try {
      capture(await permissionInput(), "当前权限设置");
    } catch (e) {
      fail((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="defaultsPanel preset-panel"
      onKeyDown={(event) => {
        if (
          form ||
          proposal ||
          busy ||
          event.repeat ||
          event.nativeEvent.isComposing ||
          event.altKey ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          !/^[0-9]$/.test(event.key)
        )
          return;
        const row = view?.rows.find((entry) => entry.slot === event.key);
        if (row) {
          event.preventDefault();
          execute(row);
        }
      }}
    >
      {error && <p role="alert">{tr(error)}</p>}
      {notice && <p role="status">{tr(notice)}</p>}
      {proposal ? (
        <>
          <b>
            {tr("确认预设变更")} · {proposal.change.slot}
          </b>
          <code>{proposal.preview.path}</code>
          {proposal.preview.before && (
            <>
              <b>
                {tr("原预设")} {proposal.preview.before.label}
              </b>
              <pre>{proposal.preview.before.input}</pre>
            </>
          )}
          {proposal.preview.after ? (
            <>
              <b>
                {tr("新预设")} {proposal.preview.after.label}
              </b>
              <pre>{proposal.preview.after.input}</pre>
            </>
          ) : (
            <p>{tr("从 CLI 用户配置中删除此槽位？")}</p>
          )}
          <div className="session-status-actions">
            <button
              className="solid"
              disabled={busy}
              onClick={() =>
                void save(proposal.change, proposal.preview.expected)
              }
            >
              {tr("确认保存")}
            </button>
            <button disabled={busy} onClick={() => setProposal(undefined)}>
              {tr("取消")}
            </button>
          </div>
        </>
      ) : form ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void save({
              slot: form.slot,
              preset: { input: form.input, label: form.label.trim() || null },
            });
          }}
        >
          <b>
            {tr("预设槽位")} {form.slot}
          </b>
          {form.chooseSlot && (
            <label>
              {tr("保存到槽位")}
              <select
                aria-label={tr("保存到槽位")}
                value={form.slot}
                disabled={busy}
                onChange={(event) =>
                  setForm({ ...form, slot: event.currentTarget.value })
                }
              >
                {writable.map((slot) => (
                  <option key={slot} value={slot}>
                    {slot}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            {tr("预设名称")}
            <input
              maxLength={120}
              value={form.label}
              disabled={busy}
              onChange={(event) =>
                setForm({ ...form, label: event.currentTarget.value })
              }
            />
          </label>
          <label>
            {tr("提示语或斜杠命令")}
            <textarea
              autoFocus
              aria-label={tr("提示语或斜杠命令")}
              maxLength={16000}
              rows={4}
              value={form.input}
              disabled={busy}
              onChange={(event) =>
                setForm({ ...form, input: event.currentTarget.value })
              }
            />
          </label>
          <div className="session-status-actions">
            <button className="solid" disabled={busy || !form.input.trim()}>
              {tr("预览变更")}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setForm(undefined)}
            >
              {tr("取消")}
            </button>
          </div>
        </form>
      ) : (
        <>
          {view && (
            <>
              <code>{view.path}</code>
              <p>
                {tr("点击运行或按槽位数字，使用当前会话的发送与命令规则。")}
              </p>
              <button
                disabled={!modelInput || !writable.length || busy}
                onClick={() =>
                  modelInput && capture(modelInput, "当前模型设置")
                }
              >
                {tr("从当前模型设置生成")}
              </button>
              <button
                disabled={!permissionInput || !writable.length || busy}
                onClick={() => void capturePermissions()}
              >
                {tr("从当前权限设置生成")}
              </button>
              <button
                disabled={!titleInput || !writable.length || busy}
                onClick={() =>
                  titleInput && capture(titleInput, "当前窗口标题")
                }
              >
                {tr("从当前窗口标题生成")}
              </button>
              <button
                disabled={!statusLineInput || !writable.length || busy}
                onClick={() =>
                  statusLineInput && capture(statusLineInput, "当前状态栏")
                }
              >
                {tr("从当前状态栏生成")}
              </button>
              {layoutBlocked && (
                <p>{tr("当前布局含未识别的字段，已保留原布局。")}</p>
              )}
              <ol className="preset-slots">
                {slots.map((slot, index) => {
                  const row = view.rows.find((entry) => entry.slot === slot);
                  return (
                    <li key={slot}>
                      <b>{slot}</b>
                      <span title={row?.input}>
                        {row ? row.label || row.input : tr("空槽位")}
                      </span>
                      {row && (
                        <button
                          autoFocus={index === 0}
                          disabled={busy}
                          aria-label={tr("运行槽位") + " " + slot}
                          onClick={() => execute(row)}
                        >
                          {tr("运行预设")}
                        </button>
                      )}
                      {row?.editable !== false && (
                        <button
                          autoFocus={!row && index === 0}
                          disabled={busy}
                          aria-label={tr("编辑槽位") + " " + slot}
                          onClick={() =>
                            setForm({
                              slot,
                              input: row?.input ?? "",
                              label: row?.label ?? "",
                            })
                          }
                        >
                          {row ? tr("编辑") : tr("新建")}
                        </button>
                      )}
                      {row?.editable && (
                        <button
                          disabled={busy}
                          aria-label={tr("删除槽位") + " " + slot}
                          onClick={() => void save({ slot, preset: null })}
                        >
                          {tr("删除")}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ol>
            </>
          )}
          {!view && !error && <p role="status">{tr("正在读取预设…")}</p>}
          <button
            disabled={busy}
            onClick={() => {
              show(undefined);
              fail("");
              inform("");
              refresh((n) => n + 1);
            }}
          >
            {tr("重新读取")}
          </button>
        </>
      )}
    </section>
  );
}
