import { released } from "./release-scope";
import { useLocale } from "./i18n";
import {
  useEffect,
  useLayoutEffect,
  useState,
  type KeyboardEvent,
} from "react";
import { File, Folder, Sparkles } from "lucide-react";
import { post } from "./api";
import type { Extras } from "./attachments";

import { skillOrigin, skillSearchText } from "./skill-origin";

type Skill = NonNullable<Extras["skill"]>;
type Entry = { name: string; dir?: boolean; skill?: Skill };
type Token = {
  key: string;
  start: number;
  end: number;
  kind: string;
  value: string;
};

export function pathReference(path: string) {
  return (
    "@" +
    (/^[\p{L}\p{N}_./-]+$/u.test(path) ? path : JSON.stringify(path)) +
    " "
  );
}

export function useReferences(
  key: string,
  cwd: string,
  text: string,
  enabled: boolean,
  replace: (start: number, end: number, value: string, skill?: Skill) => void,
) {
  const { t: tr } = useLocale();
  const [token, setToken] = useState<Token>();
  const [index, pick] = useState(0);
  const [response, setResponse] = useState<{
    source: string;
    entries: Entry[];
    error?: string;
  }>();
  function track(input: HTMLTextAreaElement) {
    const end = input.selectionStart;
    const match = input.value
      .slice(0, end)
      .match(/(?:^|\s)([@$])([^\s"@$]*)$/u);
    if (
      !match ||
      (!released("skills") && match[1] === "$") ||
      !enabled ||
      end !== input.selectionEnd ||
      /\S/.test(input.value.charAt(end))
    ) {
      setToken(undefined);
      return;
    }
    const [, kind, value] = match;
    if (
      token?.key === key &&
      token.end === end &&
      token.kind === kind &&
      token.value === value
    )
      return;
    pick(0);
    setToken({ key, kind, value, start: end - 1 - value.length, end });
  }
  const current =
    enabled &&
    token?.key === key &&
    text.slice(token.start, token.end) === token.kind + token.value
      ? token
      : undefined;
  const skills = current?.kind === "$";
  const value = current?.value ?? "";
  const prefix = skills ? "" : value.slice(0, value.lastIndexOf("/") + 1);
  const source = current ? JSON.stringify([key, cwd, skills, prefix]) : "";
  useEffect(() => {
    if (!source) {
      setResponse(undefined);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const data = skills
          ? await post("integrations", { cwd }, controller.signal)
          : await post(
              "files",
              { cwd, mode: "list", path: prefix.slice(0, -1) },
              controller.signal,
            );
        const entries: Entry[] = skills
          ? data.skills.map((skill: Skill) => ({ name: skill.name, skill }))
          : data.entries;
        if (!controller.signal.aborted) setResponse({ source, entries });
      } catch (e) {
        if (!controller.signal.aborted)
          setResponse({ source, entries: [], error: (e as Error).message });
      }
    }, 90);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [source, skills, cwd, prefix]);
  const data = response?.source === source ? response : undefined;
  const query = value.slice(prefix.length).toLowerCase();
  const rows =
    data?.entries
      .filter((e) =>
        (e.skill
          ? skillSearchText(e.skill, tr)
          : e.name.toLowerCase()
        ).includes(query),
      )
      .slice(0, 50) ?? [];
  const active = rows[index];
  const selected = active ? "ref-" + index : undefined;
  useLayoutEffect(() => {
    if (selected)
      document.getElementById(selected)?.scrollIntoView({ block: "nearest" });
  }, [selected, source]);
  function choose(entry: Entry, descend = false) {
    if (!current) return;
    const path = prefix + entry.name + (entry.dir ? "/" : "");
    const drill = descend && entry.dir && !/\s/.test(path);
    const insert = entry.skill ? "" : drill ? "@" + path : pathReference(path);
    replace(current.start, current.end, insert, entry.skill);
    pick(0);
    setToken(
      drill
        ? { ...current, value: path, end: current.start + insert.length }
        : undefined,
    );
  }
  function keydown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (
      !current ||
      event.shiftKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey
    )
      return false;
    if (event.key === "Escape") setToken(undefined);
    else if (active && (event.key === "ArrowUp" || event.key === "ArrowDown"))
      pick(
        (index + (event.key === "ArrowUp" ? -1 : 1) + rows.length) %
          rows.length,
      );
    else if (active && (event.key === "Enter" || event.key === "Tab"))
      choose(active, event.key === "Tab");
    else if (event.key !== "Enter") return false;
    event.preventDefault();
    event.stopPropagation();
    return true;
  }
  return {
    track,
    keyDown: keydown,
    selected,
    menu:
      current &&
      (active ? (
        <div
          className="slash references"
          id="references"
          role="listbox"
          aria-label={skills ? tr("技能补全") : tr("路径补全")}
        >
          {rows.map((entry, i) => (
            <button
              key={entry.skill?.id ?? entry.name}
              role="option"
              aria-selected={i === index}
              id={"ref-" + i}
              tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(entry)}
            >
              {entry.skill ? <Sparkles /> : entry.dir ? <Folder /> : <File />}
              <span>{entry.name}</span>
              <small>
                {entry.skill
                  ? skillOrigin(entry.skill, tr)
                  : entry.dir
                    ? tr("目录 · Tab 展开")
                    : tr("文件")}
              </small>
            </button>
          ))}
        </div>
      ) : (
        <small className="slash-hint" role="status">
          {tr(data?.error || "") ||
            (data ? tr("没有匹配项 · Esc 关闭") : tr("正在读取…"))}
        </small>
      )),
  };
}
