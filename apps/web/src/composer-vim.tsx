import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import {
  ComposerVim,
  type Prompt,
} from "../../../packages/protocol/src/composer-vim.mts";
import { post } from "./api";
import { useLocale } from "./i18n";

type Preference = { enabled: boolean; locked: boolean; version: string };

export function useVimPreference(supported: boolean, generation: number) {
  const [config, read] = useState<Preference>();
  const [error, fail] = useState("");
  const [revision, refresh] = useState(0);
  const [override, local] = useState<boolean>();
  const effective = override ?? config?.enabled ?? false;
  useEffect(() => {
    if (!supported) return;
    const controller = new AbortController();
    fail("");
    post("vim-settings", { op: "read" }, controller.signal).then(
      (value) => {
        if (!controller.signal.aborted) read(value);
      },
      (e) => {
        if (!controller.signal.aborted) fail(e.message);
      },
    );
    return () => controller.abort();
  }, [supported, generation, revision]);
  return {
    config,
    error,
    effective,
    toggle: () => local(!effective),
    refresh: () => refresh((n) => n + 1),
    save: async (enabled: boolean) => {
      if (!config) return;
      const result: Preference = await post("vim-settings", {
        op: "save",
        enabled,
        version: config.version,
      });
      // Persistence is for future WebUI tabs and native sessions, not a
      // mode switch in an editor that may already own an unsent draft.
      local((before) => before ?? effective);
      read(result);
    },
  };
}

export function useComposerVim(
  enabled: boolean,
  key: string,
  editor: RefObject<HTMLTextAreaElement | null>,
  apply: (next: Prompt) => void,
) {
  const [machine] = useState(() => new ComposerVim());
  const [state, update] = useState(() => ({
    mode: machine.mode,
    pending: "",
    search: false,
  }));
  const [noMatch, missed] = useState(false);
  const searchEditor = useRef<HTMLInputElement>(null);
  const nextToggle = useRef(false);
  const capture = (input: HTMLTextAreaElement): Prompt => ({
    text: input.value,
    at: input.selectionStart,
  });
  const sync = () =>
    update({
      mode: machine.mode,
      pending: machine.pending,
      search: machine.search !== undefined,
    });
  function resetDraft(cleared = false) {
    machine.resetDraft();
    const input = editor.current;
    if (enabled && !nextToggle.current && input) {
      machine.insert(cleared ? { text: "", at: 0 } : capture(input));
    }
    nextToggle.current = false;
    missed(false);
    sync();
  }
  useLayoutEffect(() => {
    resetDraft();
  }, [enabled, key]);
  useLayoutEffect(() => {
    if (state.search) searchEditor.current?.focus();
  }, [state.search]);
  function keyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (!enabled || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229)
      return false;
    const p = capture(e.currentTarget);
    const normal = machine.mode === "normal";
    const redo = normal && e.ctrlKey && !e.shiftKey && e.key === "r";
    if (e.altKey || e.metaKey || (e.ctrlKey && !redo) || e.key === "Tab")
      return false;
    if (e.shiftKey && /^Arrow/.test(e.key)) return false;
    let next: Prompt | null | undefined;
    if (machine.mode === "replace" && e.key === "Backspace") {
      next = machine.replaceBackspace(p);
    } else if (machine.mode === "replace" && Array.from(e.key).length === 1) {
      next = machine.replaceInput(p, e.key);
    } else if (normal && e.key === "Enter" && e.shiftKey && !machine.pending) {
      next = {
        text:
          p.text.slice(0, p.at) +
          "\n" +
          p.text.slice(e.currentTarget.selectionEnd),
        at: p.at + 1,
      };
    } else if (e.key === "/" && normal && !p.text && !machine.pending) {
      next = machine.insert(p);
      apply(next);
      sync();
      return false; // native slash insertion and completion still take place
    } else if (e.key === "Escape" || normal) {
      // Ignore F-keys and modifier-only events rather than stealing browser shortcuts.
      if (
        normal &&
        !redo &&
        Array.from(e.key).length !== 1 &&
        !/^(Arrow(Left|Right|Up|Down)|Enter|Escape|Insert|Backspace|Delete|Home|End)$/.test(
          e.key,
        )
      )
        return false;
      next = machine.key(redo ? "Ctrl-r" : e.key, p);
    }
    if (next == null) return false;
    missed(false);
    e.preventDefault();
    e.stopPropagation();
    apply(next);
    sync();
    return true;
  }
  function externalInput(previous: string) {
    if (enabled && machine.mode === "normal" && editor.current) {
      const point = capture(editor.current);
      machine.insert({
        text: previous,
        at: Math.max(
          0,
          Math.min(
            previous.length,
            point.at - (point.text.length - previous.length),
          ),
        ),
      });
      sync();
    }
  }
  function switchMode() {
    const input = editor.current;
    if (!enabled || !input) return;
    const p = capture(input);
    apply(machine.mode === "normal" ? machine.insert(p) : machine.escape(p));
    sync();
  }
  function submitSearch(query?: string) {
    const origin = machine.search?.origin;
    if (query === undefined) machine.external();
    const result = query ? machine.submitSearch(query) : undefined;
    if (!query) machine.external();
    missed(!!query && !result);
    sync();
    if (origin) apply(result ?? origin);
  }
  function blur() {
    if (!enabled || state.search) return;
    machine.external();
    sync();
  }
  return {
    enabled,
    ...state,
    noMatch,
    searchEditor,
    keyDown,
    externalInput,
    switchMode,
    submitSearch,
    blur,
    resetDraft,
    startNormal: () => {
      nextToggle.current = true;
    },
  };
}

export function VimControls({
  vim,
}: {
  vim: ReturnType<typeof useComposerVim>;
}) {
  const { t } = useLocale();
  if (!vim.enabled) return null;
  const names = { normal: "普通", insert: "插入", replace: "替换" };
  return (
    <div className="composer-vim">
      <button
        type="button"
        title={t("切换 Vim 编辑模式")}
        onClick={vim.switchMode}
      >
        Vim · {t(names[vim.mode])}
        {vim.pending && <code>{vim.pending}</code>}
      </button>
      {vim.search && (
        <input
          type="search"
          aria-label={t("Vim 草稿搜索")}
          ref={vim.searchEditor}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key !== "Escape" && e.key !== "Enter") return;
            e.preventDefault();
            e.stopPropagation();
            vim.submitSearch(
              e.key === "Enter" ? e.currentTarget.value : undefined,
            );
          }}
        />
      )}
      {vim.noMatch && <small role="status">{t("草稿中没有匹配内容")}</small>}
    </div>
  );
}

export function VimSettingsPanel({
  preference,
  back,
}: {
  preference: ReturnType<typeof useVimPreference>;
  back: () => void;
}) {
  const { t } = useLocale();
  const [value, edit] = useState<boolean>();
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const [saved, note] = useState(false);
  const selected = value ?? preference.config?.enabled ?? false;
  async function save() {
    wait(true);
    fail("");
    note(false);
    try {
      await preference.save(selected);
      edit(undefined);
      note(true);
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <section className="defaultsPanel">
      <button onClick={back}>{t("返回设置")}</button>
      <p>
        {t("默认设置供新标签和 CLI 会话使用。输入 /vim 可临时切换当前标签。")}
      </p>
      {preference.config && (
        <>
          <label>
            <input
              type="checkbox"
              checked={selected}
              disabled={busy || preference.config.locked}
              onChange={(e) => {
                edit(e.target.checked);
                note(false);
              }}
            />
            {t("默认启用 Vim 模式")}
          </label>
          {preference.config.locked && (
            <p>{t("Vim 默认设置受管理员配置覆盖")}</p>
          )}
          <button
            className="solid"
            disabled={
              busy ||
              preference.config.locked ||
              selected === preference.config.enabled
            }
            onClick={() => void save()}
          >
            {t("保存 Vim 默认设置")}
          </button>
        </>
      )}
      {!preference.config && !preference.error && (
        <p role="status">{t("正在读取 Vim 默认设置…")}</p>
      )}
      {(error || preference.error) && (
        <>
          <p role="alert">{t(error || preference.error)}</p>
          <button
            onClick={() => {
              preference.refresh();
              edit(undefined);
              fail("");
            }}
          >
            {t("刷新 Vim 默认设置")}
          </button>
        </>
      )}
      {saved && <p role="status">{t("Vim 默认设置已保存并核对")}</p>}
    </section>
  );
}
