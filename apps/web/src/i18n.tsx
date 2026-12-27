import {
  createContext,
  useContext,
  useLayoutEffect,
  useState,
  type ReactNode,
} from "react";
import { english } from "./english";
import { capabilityReasons } from "../../../packages/protocol/src/native-capabilities.mts";

type Locale = "en" | "zh-CN";
const key = "webui-language";
const reasons = Object.values(capabilityReasons);
function translate(source: string) {
  if (!source) return "";
  const id = source.trim();
  if (Object.hasOwn(english, id)) return source.replace(id, () => english[id]);
  const capacity = /^已达到最大并发任务数（(\d+)），请等待其他任务结束或调整并发设置。$/.exec(id);
  if (capacity)
    return `Concurrent task limit (${capacity[1]}) reached. Wait for another task to finish or change the limit in Settings.`;
  const reason = reasons.find((s) => id.startsWith(s + " · "));
  return reason ? source.replace(reason, english[reason]) : source;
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
