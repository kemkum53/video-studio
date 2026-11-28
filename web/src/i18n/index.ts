// UI language. English is the source of truth (en.ts); every other language must
// provide the same keys, which the type checker enforces.
//
//   t("projects.title")                    -> "Projects"
//   t("projects.versions", { n: 3 })       -> "3 versions"   (plural keys: see below)
//   fmtNumber(1.5, 1)                      -> "1.5" / "1,5"
//
// Plurals: a key whose English value contains "{n|one|other}" picks the form by n,
// e.g. "{n} {n|version|versions}". Languages without plural forms repeat the word.
import { useSyncExternalStore } from "react";
import { en, type MessageKey } from "./en";
import { tr } from "./tr";

export type Lang = "en" | "tr";
export type { MessageKey };

const DICTS: Record<Lang, Record<MessageKey, string>> = { en, tr };
export const LANGS: { id: Lang; label: string }[] = [
  { id: "en", label: "English" },
  { id: "tr", label: "Türkçe" },
];

const KEY = "studio.lang";

function initial(): Lang {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === "en" || saved === "tr") return saved;
  } catch {
    // Storage unavailable: fall back to the browser language.
  }
  return navigator.language.toLowerCase().startsWith("tr") ? "tr" : "en";
}

let lang: Lang = initial();
const listeners = new Set<() => void>();
document.documentElement.lang = lang;

export function getLang(): Lang {
  return lang;
}

export function setLang(next: Lang): void {
  if (next === lang) return;
  lang = next;
  document.documentElement.lang = next;
  try {
    localStorage.setItem(KEY, next);
  } catch {
    // Not persisted; still applies for this session.
  }
  for (const fn of listeners) fn();
}

// Re-renders the caller when the language changes.
export function useLang(): Lang {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => lang,
  );
}

export function locale(): string {
  return lang === "tr" ? "tr-TR" : "en-US";
}

type Vars = Record<string, string | number>;

export function t(key: MessageKey, vars?: Vars): string {
  const raw = DICTS[lang][key] ?? en[key] ?? key;
  if (!vars) return raw;
  return raw.replace(/\{(\w+)(?:\|([^|}]*)\|([^}]*))?\}/g, (whole, name: string, one?: string, other?: string) => {
    const v = vars[name];
    if (v === undefined) return whole;
    if (one !== undefined) return Number(v) === 1 ? one : (other ?? one);
    return typeof v === "number" ? fmtNumber(v) : v;
  });
}

export function fmtNumber(n: number, maxDigits = 2, minDigits = 0): string {
  return n.toLocaleString(locale(), { minimumFractionDigits: minDigits, maximumFractionDigits: maxDigits });
}
