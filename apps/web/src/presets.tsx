import { usePanels, usePanelData, useSlow } from "./panel-cache";
import { ChevronDown, Plus, Play, Lock, RefreshCw } from "lucide-react";
import { MoreActions } from "./more-actions";
import { ChoiceMenu } from "./select";
import { ToolSearch, ToolEmpty } from "./tool-panel";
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
  const [query, search] = useState("");
  const [category, filter] = useState("");
  const cache = usePanels();
  const resource = cache.resource<View>("presets", { op: "read" });
  const [view, show] = usePanelData(resource.peek);
  const types: Record<string, string> = {
    model: "模型",
    permissions: "权限",
    title: "窗口标题",
    statusline: "CLI 状态栏",
    other: "其他",
  };
  const kind = (row: Row) => {
    const key = /^\/(\w+)/.exec(row.input)?.[1] ?? "";
    return Object.hasOwn(types, key) ? key : "other";
  };
  const visible = slots.filter((slot) => {
    const row = view?.rows.find((r) => r.slot === slot);
    return (
      !!row &&
      (!category || kind(row) === category) &&
      (!query.trim() ||
        (row &&
          [slot, row.label, row.input].some((v) =>
            v?.toLowerCase().includes(query.trim().toLowerCase()),
          )))
    );
  });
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
  const slow = useSlow(!view && !error);
  useEffect(() => {
    const controller = new AbortController();
    resource
      .read()
      .then((data: View) => {
        if (!controller.signal.aborted && resource.peek() === data) show(data);
      })
      .catch((e: Error) => {
        if (!controller.signal.aborted) fail(e.message);
      });
    return () => controller.abort();
  }, [cache, revision]);

  async function save(change: Change, expected?: string) {
    if (!view || busy || (change.preset && !change.preset.input.trim())) return;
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
        resource.replace(result);
        show(result);
        search("");
        filter("");
        setProposal(undefined);
        setForm(undefined);
        inform("预设已保存并核对");
      } else setProposal({ change, preview: result });
    } catch (e) {
      cache.invalidate("presets");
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
    if (!slot) return;
    inform("");
    fail("");
    setForm({
      slot,
      input,
      label: label ? tr(label) : "",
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

  const target = view?.rows.find((row) => row.slot === form?.slot);
  return (
    <section
      className="defaultsPanel preset-panel"
      onKeyDown={(event) => {
        if (
          event.target instanceof HTMLInputElement ||
          (event.target as HTMLElement).closest(
            ".choice-trigger,.choice-popup,.more-actions",
          ) ||
          !visible.includes(event.key) ||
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
          <div className="tool-footer sticky-actions">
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
          <header>
            <strong>{tr(form.chooseSlot ? "新建预设" : "编辑预设")}</strong>
            {!form.chooseSlot && (
              <kbd>
                {tr("预设槽位")} {form.slot}
              </kbd>
            )}
          </header>
          <label className="control-field">
            {tr("预设名称")}
            <input
              autoFocus={form.chooseSlot && !form.input}
              placeholder={tr("例如：代码审查助手")}
              maxLength={120}
              value={form.label}
              disabled={busy}
              onChange={(e) => setForm({ ...form, label: e.target.value })}
            />
          </label>
          {form.chooseSlot && (
            <div
              className="slot-picker"
              role="group"
              aria-label={tr("保存到槽位")}
            >
              <strong>{tr("保存到槽位")}</strong>
              <div>
                {slots.map((slot) => {
                  const row = view?.rows.find((r) => r.slot === slot);
                  const locked = row?.editable === false;
                  const hint = locked
                    ? tr("只读槽位")
                    : row
                      ? tr("已占用")
                      : tr("空槽位");
                  return (
                    <button
                      type="button"
                      key={slot}
                      aria-label={tr("选择槽位") + " " + slot}
                      aria-description={hint}
                      title={row?.label || row?.input || hint}
                      aria-pressed={slot === form.slot}
                      disabled={busy || locked}
                      onClick={() => setForm({ ...form, slot })}
                    >
                      <b>{slot}</b>
                      <small>{locked ? <Lock size={13} /> : hint}</small>
                    </button>
                  );
                })}
              </div>
              {target && (
                <small className="slot-warning">
                  {tr("选择已占用的槽位将覆盖原预设")} ·{" "}
                  {target.label || target.input.slice(0, 100)}
                </small>
              )}
            </div>
          )}
          <label className="control-field">
            {tr("提示语或斜杠命令")}
            <textarea
              autoFocus={!form.chooseSlot || !!form.input}
              aria-label={tr("提示语或斜杠命令")}
              placeholder={tr("输入提示词或斜杠命令…")}
              maxLength={16000}
              rows={5}
              value={form.input}
              disabled={busy}
              onChange={(e) => setForm({ ...form, input: e.target.value })}
            />
          </label>
          <div className="tool-footer sticky-actions">
            <small aria-hidden>{form.input.length} / 16000</small>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setForm(undefined);
                fail("");
              }}
            >
              {tr("取消")}
            </button>
            <button className="solid" disabled={busy || !form.input.trim()}>
              {tr("预览变更")}
            </button>
          </div>
        </form>
      ) : (
        <>
          {view && (
            <>
              <div className="preset-toolbar">
                <small title={view.path}>
                  {tr("已使用")} {view.rows.length} / 10
                </small>
                <button
                  title={tr("重新读取")}
                  aria-label={tr("重新读取")}
                  disabled={busy}
                  onClick={() => {
                    fail("");
                    inform("");
                    cache.invalidate("presets");
                    refresh((n) => n + 1);
                  }}
                >
                  <RefreshCw size={16} />
                </button>
                <button
                  className="solid"
                  disabled={busy || !writable.length}
                  onClick={() => capture("", "")}
                >
                  <Plus size={16} />
                  {tr("新建预设")}
                </button>
              </div>
              <details className="preset-sources">
                <summary>
                  {tr("从当前设置生成")}
                  <ChevronDown size={15} />
                </summary>
                <div className="preset-capture">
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
                </div>
              </details>
              {layoutBlocked && (
                <p>{tr("当前布局含未识别的字段，已保留原布局")}</p>
              )}
              <div className="preset-filter">
                <ToolSearch
                  value={query}
                  change={search}
                  aria-label={tr("搜索预设")}
                  placeholder={tr("搜索预设")}
                />
                <ChoiceMenu
                  label={tr("预设类型")}
                  value={category}
                  change={filter}
                  choices={[
                    ["", tr("全部")],
                    ...Object.entries(types).map(
                      ([key, label]): [string, string] => [key, tr(label)],
                    ),
                  ]}
                />
              </div>
              {!visible.length && (
                <ToolEmpty
                  title={tr(view.rows.length ? "没有匹配的预设" : "暂无预设")}
                  hint={tr(
                    "点击运行或按槽位数字，使用当前会话的发送与命令规则",
                  )}
                />
              )}
              <ol className="preset-slots">
                {visible.map((slot, index) => {
                  const row = view.rows.find((r) => r.slot === slot)!;
                  return (
                    <li key={slot}>
                      <kbd>{slot}</kbd>
                      <div className="preset-summary" title={row.input}>
                        <b>{row.label || tr(types[kind(row)])}</b>
                        {row.label && <small>{tr(types[kind(row)])}</small>}
                        <p>{row.input}</p>
                      </div>
                      <button
                        autoFocus={!query && !category && index === 0}
                        disabled={busy}
                        aria-label={tr("运行槽位") + " " + slot}
                        title={tr("运行预设")}
                        onClick={() => execute(row)}
                      >
                        <Play size={16} />
                      </button>
                      {row.editable ? (
                        <MoreActions
                          label={tr("管理槽位") + " " + slot}
                          disabled={busy}
                        >
                          <button
                            aria-label={tr("编辑槽位") + " " + slot}
                            onClick={() => {
                              inform("");
                              fail("");
                              setForm({
                                slot,
                                input: row.input,
                                label: row.label ?? "",
                              });
                            }}
                          >
                            {tr("编辑")}
                          </button>
                          <button
                            className="destructive"
                            aria-label={tr("删除槽位") + " " + slot}
                            onClick={() => void save({ slot, preset: null })}
                          >
                            {tr("删除")}
                          </button>
                        </MoreActions>
                      ) : (
                        <Lock size={15} aria-label={tr("只读槽位")} />
                      )}
                    </li>
                  );
                })}
              </ol>
              {!!visible.length && (
                <small>
                  {tr("点击运行或按槽位数字，使用当前会话的发送与命令规则")}
                </small>
              )}
            </>
          )}
          {slow && <p role="status">{tr("正在读取预设…")}</p>}
          {!view && error && (
            <button
              onClick={() => {
                fail("");
                cache.invalidate("presets");
                refresh((n) => n + 1);
              }}
            >
              {tr("重新读取")}
            </button>
          )}
        </>
      )}
    </section>
  );
}
