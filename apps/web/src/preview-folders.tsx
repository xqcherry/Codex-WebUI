import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Folder, FolderPlus, LockKeyhole } from "lucide-react";
import { post } from "./api";
import { useLocale } from "./i18n";
import { SettingRow, SettingsSection } from "./settings-layout";

type Folders = { roots: string[]; locked: boolean };

// The first click only resolves a path. Never add a model-suggested directory
// until the user has seen its canonical name and confirmed the scope.
export function PreviewGrant({
  folder,
  granted,
}: {
  folder?: string;
  granted: (folders: Folders) => void;
}) {
  const { t: tr } = useLocale();
  const [value, edit] = useState(folder ?? "");
  const [proposal, confirm] = useState<{ cwd: string; key: string }>();
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const form = useRef<HTMLFormElement>(null);
  const returnFocus = useRef(false);
  useLayoutEffect(() => {
    if (busy || !returnFocus.current) return;
    returnFocus.current = false;
    const el = form.current;
    if (
      !el ||
      (document.activeElement !== document.body &&
        !el.contains(document.activeElement))
    )
      return;
    // Read the scope first. Holding Enter must never confirm a new grant.
    el.querySelector<HTMLElement>(
      proposal ? '[role="status"]' : "input,button:enabled",
    )?.focus();
  }, [busy, proposal]);

  async function submit() {
    if (busy || !value) return;
    returnFocus.current = true;
    wait(true);
    fail("");
    try {
      if (!proposal) {
        confirm(await post("preview-roots", { op: "resolve", cwd: value }));
      } else {
        const result = await post("preview-roots", { op: "add", ...proposal });
        confirm(undefined);
        if (!folder) edit("");
        granted(result);
      }
    } catch (e) {
      confirm(undefined);
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }

  return (
    <form
      ref={form}
      className="preview-grant"
      aria-busy={busy}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {proposal || folder ? (
        <div className="grant-path">
          <Folder aria-hidden />
          <bdi dir="ltr">{proposal?.cwd ?? folder}</bdi>
        </div>
      ) : (
        <input
          aria-label={tr("只读目录绝对路径")}
          autoComplete="off"
          spellCheck={false}
          disabled={busy}
          placeholder={tr("请输入绝对路径")}
          value={value}
          onChange={(e) => {
            edit(e.target.value);
            fail("");
          }}
        />
      )}
      {proposal && (
        <small role="status" tabIndex={-1}>
          {tr(
            "此实例的所有已配对设备都能预览该目录及子目录中的普通文件。不会添加为项目，也不授予编辑或下载权限",
          )}
        </small>
      )}
      {error && <small role="alert">{tr(error)}</small>}
      <button
        type="submit"
        className={proposal ? "solid" : undefined}
        disabled={!value || busy}
      >
        {proposal ? <LockKeyhole aria-hidden /> : <FolderPlus aria-hidden />}
        {proposal
          ? tr("确认只读授权")
          : folder
            ? tr("允许只读访问")
            : tr("添加只读目录")}
      </button>
      {proposal && (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            returnFocus.current = true;
            confirm(undefined);
          }}
        >
          {tr("取消")}
        </button>
      )}
    </form>
  );
}

export function PreviewFolders({ changed }: { changed: () => void }) {
  const { t: tr } = useLocale();
  const [folders, show] = useState<Folders>();
  const [error, fail] = useState("");
  const [removing, remove] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    post("preview-roots", { op: "list" }, signal).then(
      (result) => {
        if (!signal.aborted) show(result);
      },
      (e) => {
        if (!signal.aborted) fail(e.message);
      },
    );
    return () => controller.abort();
  }, []);
  function update(next: Folders) {
    show(next);
    fail("");
    changed();
  }
  async function revoke(cwd: string) {
    remove(cwd);
    try {
      update(await post("preview-roots", { op: "remove", cwd }));
    } catch (e) {
      fail((e as Error).message);
    } finally {
      remove("");
    }
  }
  return (
    <SettingsSection title={tr("只读预览目录")}>
      <p>{tr("通过对话中的文件链接查看项目外的文件。请只授权需要的目录")}</p>
      {error && <p role="alert">{tr(error)}</p>}
      {folders?.locked && (
        <p role="alert">{tr("设置已被外部修改或版本不兼容，已保留原件")}</p>
      )}
      {folders?.roots.map((root) => (
        <SettingRow
          key={root}
          label={
            <bdi dir="ltr" className="grant-path">
              {root}
            </bdi>
          }
        >
          <button
            disabled={!!removing || folders.locked}
            onClick={() => revoke(root)}
          >
            {tr("撤销授权")}
          </button>
        </SettingRow>
      ))}
      {folders && !folders.locked && <PreviewGrant granted={update} />}
    </SettingsSection>
  );
}
