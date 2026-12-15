export type SyntaxPalette = {
  fg: string | null;
  bg: string | null;
  settings: {
    scope: string;
    settings: { foreground?: string; fontStyle?: string };
  }[];
};
export type SyntaxSelection =
  | { name: string; fingerprint: string; palette: SyntaxPalette }
  | {
      name: null;
      fingerprint: string;
      light: SyntaxPalette;
      dark: SyntaxPalette;
    };
export type SyntaxThemeView = {
  configured: string | null;
  current: SyntaxSelection;
  choices: { name: string; custom: boolean; fingerprint: string }[];
  locked: boolean;
  version: string;
};
