import { githubDark } from "./syntax-theme-context.ts";
import type {
  SyntaxPalette,
  SyntaxSelection,
} from "../../../packages/protocol/src/syntax-theme.mts";
import { createHighlighterCore } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import light from "@shikijs/themes/github-light";
import dark from "@shikijs/themes/github-dark";
const highlighter = createHighlighterCore({
  themes: [light, dark],
  langs: [],
  engine: createJavaScriptRegexEngine(),
});
const languages = {
  javascript: () => import("@shikijs/langs/javascript"),
  typescript: () => import("@shikijs/langs/typescript"),
  tsx: () => import("@shikijs/langs/tsx"),
  jsx: () => import("@shikijs/langs/jsx"),
  python: () => import("@shikijs/langs/python"),
  shellscript: () => import("@shikijs/langs/shellscript"),
  rust: () => import("@shikijs/langs/rust"),
  go: () => import("@shikijs/langs/go"),
  java: () => import("@shikijs/langs/java"),
  css: () => import("@shikijs/langs/css"),
  html: () => import("@shikijs/langs/html"),
  json: () => import("@shikijs/langs/json"),
  yaml: () => import("@shikijs/langs/yaml"),
  toml: () => import("@shikijs/langs/toml"),
  sql: () => import("@shikijs/langs/sql"),
};
const aliases = new Map(
  Object.entries({
    ts: "typescript",
    mts: "typescript",
    js: "javascript",
    mjs: "javascript",
    py: "python",
    sh: "shellscript",
    bash: "shellscript",
    rs: "rust",
    yml: "yaml",
  }),
);
function register(
  palette: SyntaxPalette,
  name: string,
  type: "light" | "dark",
) {
  return {
    name,
    type,
    colors: {
      "editor.foreground":
        palette.fg ?? (type === "light" ? "#1e2634" : "#edf1f8"),
      ...(palette.bg ? { "editor.background": palette.bg } : {}),
    },
    settings: palette.settings,
  };
}

export async function highlight(
  text: string,
  language: string,
  selection?: SyntaxSelection,
) {
  const lang = aliases.get(language) ?? language;
  if (!Object.hasOwn(languages, lang)) return;
  const engine = await highlighter;
  if (!engine.getLoadedLanguages().includes(lang))
    await engine.loadLanguage(languages[lang as keyof typeof languages]());
  if (selection === githubDark)
    return engine.codeToTokens(text,{lang,theme:dark.name!}).tokens;
  if (selection && selection.name !== null && selection.palette.bg) {
    const name = "codex-" + selection.fingerprint;
    const rgb = selection.palette.bg
      .slice(1)
      .match(/.{2}/g)
      ?.map((value) => parseInt(value, 16));
    const type =
      rgb && rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722 > 145
        ? "light"
        : "dark";
    if (!engine.getLoadedThemes().includes(name))
      await engine.loadTheme(register(selection.palette, name, type));
    return engine.codeToTokens(text, { lang, theme: name }).tokens;
  }
  const names = selection
    ? {
        light: "codex-light-" + selection.fingerprint,
        dark: "codex-dark-" + selection.fingerprint,
      }
    : { light: light.name!, dark: dark.name! };
  if (selection) {
    for (const kind of ["light", "dark"] as const)
      if (!engine.getLoadedThemes().includes(names[kind]))
        await engine.loadTheme(
          register(
            selection.name === null ? selection[kind] : selection.palette,
            names[kind],
            kind,
          ),
        );
  }
  return engine.codeToTokens(text, { lang, themes: names }).tokens;
}
