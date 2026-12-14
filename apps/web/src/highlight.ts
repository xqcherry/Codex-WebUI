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
export async function highlight(text: string, language: string) {
  const lang = aliases.get(language) ?? language;
  if (!Object.hasOwn(languages, lang)) return;
  const engine = await highlighter;
  if (!engine.getLoadedLanguages().includes(lang))
    await engine.loadLanguage(languages[lang as keyof typeof languages]());
  return engine.codeToTokens(text, {
    lang,
    themes: { light: light.name!, dark: dark.name! },
  }).tokens;
}
