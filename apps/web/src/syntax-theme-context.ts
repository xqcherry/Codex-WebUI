import { createContext } from "react";
import type { SyntaxSelection } from "../../../packages/protocol/src/syntax-theme.mts";

export const SyntaxTheme = createContext<SyntaxSelection | undefined>(
  undefined,
);
