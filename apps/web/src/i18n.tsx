import {
  createContext,
  useContext,
  useLayoutEffect,
  useState,
  type ReactNode,
} from "react";
import { english } from "./english";

type Locale = "en" | "zh-CN";
const key = "webui-language";
function translate(source: string) {
  if (!source) return "";
  const id = source.trim();
  return Object.hasOwn(english, id)
    ? source.replace(id, () => english[id])
    : source;
}
const context = createContext<{
  locale: Locale;
  setLocale: (next: Locale) => void;
  t: (source: string) => string;
} | null>(null);

export function LocaleProvider({ children }: { children: ReactNode }) {
  const [locale, update] = useState<Locale>(() =>
    localStorage.getItem(key) === "zh-CN" ? "zh-CN" : "en",
  );
  useLayoutEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  function setLocale(next: Locale) {
    update(next);
    try {
      localStorage.setItem(key, next);
    } catch {
      /* Keep the selection for this tab. */
    }
  }
  return (
    <context.Provider
      value={{ locale, setLocale, t: locale === "en" ? translate : (s) => s }}
    >
      {children}
    </context.Provider>
  );
}
export function useLocale() {
  const value = useContext(context);
  if (!value) throw Error("Missing LocaleProvider");
  return value;
}
