import { createContext } from "react";
import type { SyntaxSelection } from "../../../packages/protocol/src/syntax-theme.mts";

export const SyntaxTheme = createContext<SyntaxSelection | undefined>(
  undefined,
);

// Reserved browser-only choice; never sent to the CLI.
export const githubDark: SyntaxSelection = {
  name: "webui/github-dark",
  fingerprint: "webui/github-dark",
  palette: { bg: "#24292e", fg: "#e1e4e8", settings: [] },
};
